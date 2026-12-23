import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { undoublePersonName } from './person-name';
import {
  FmsAddressCard,
  FmsAddressForm,
  FmsAssignUserOption,
  FmsInstallationSerialForm,
  FmsSimChangeForm,
  FmsSelectOption,
  FmsTicketAttachment,
  FmsTicketDetail,
  FmsTicketEditOptions,
  FmsTicketSummary,
  FMS_MEDIANET_QUEUES,
} from './ooredoo-fms.types';

/** FMS sometimes omits the current priority from the Change dropdown. */
const KNOWN_PRIORITIES: FmsSelectOption[] = [
  { id: '1', label: 'Very Urgent' },
  { id: '2', label: 'Urgent' },
  { id: '3', label: 'Regular' },
  { id: '4', label: 'Low' },
];

const DEFAULT_BASE = 'https://www.ooredoo.mv/webapps/FMS/public';
/** Detail HTML is reused across ticket + INCA snapshot + closure. */
const DETAIL_CACHE_MS = 120_000;
/** Raw ticket_info HTML kept briefly for CSRF / Change options. */
const HTML_CACHE_MS = 90_000;
/** Cap in-memory ticket details (20+ techs open many tickets). */
const MAX_DETAIL_CACHE = 120;
/** My Tickets list (DataTables JSON) — keep warm and serve stale while refreshing. */
const LIST_CACHE_MS = 120_000;
/** Serve expired list for this long while a background refresh runs. */
const LIST_STALE_MS = 10 * 60_000;
/** Prefetch My Tickets so field polls rarely hit a cold list download. */
const LIST_PREFETCH_MS = 90_000;
/** DataTables page size for /tickets/tickets_assigned/data. */
const LIST_PAGE_SIZE = 100;

/** True when the FMS assignee is one of this technician's known emails. */
export function assigneeMatches(
  assignee: string | null | undefined,
  emails: Iterable<string | null | undefined>,
): boolean {
  const who = assignee?.trim().toLowerCase();
  if (!who) return false;
  for (const email of emails) {
    if (email && email.trim().toLowerCase() === who) return true;
  }
  return false;
}

/** Puts the mPro login on an FMS note. The comment form has no author field of its own. */
export function signFmsComment(comment: string, email?: string | null): string {
  const who = email?.trim().toLowerCase();
  const text = comment.trim();
  if (!who || !text || text.toLowerCase().startsWith(who)) return text;
  return `${who}: ${text}`;
}

/** When FMS stamps the shared login, the mPro email at the start of the note is the author. */
export function fmsCommentAuthor(
  user: string | null | undefined,
  comment: string,
  integrationEmail: string,
): string | null {
  const written = comment.match(/^(\S+@\S+?):/);
  if (
    written &&
    user?.trim().toLowerCase() === integrationEmail.trim().toLowerCase()
  ) {
    return written[1].toLowerCase();
  }
  return user?.trim() || null;
}

@Injectable()
export class OoredooFmsClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OoredooFmsClient.name);
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly maxConcurrent: number;
  private cookies = new Map<string, string>();
  private loginAt = 0;
  /** One login at a time — stops the stampede that was timing out the API. */
  private loginInflight: Promise<void> | null = null;
  /** Coalesce concurrent My Tickets downloads. */
  private listInflight: Promise<FmsTicketSummary[]> | null = null;
  /** Coalesce concurrent ticket_info fetches per id. */
  private readonly detailInflight = new Map<string, Promise<FmsTicketDetail>>();
  private readonly detailCache = new Map<
    string,
    { at: number; value: FmsTicketDetail }
  >();
  private readonly htmlCache = new Map<
    string,
    { at: number; html: string; session: string }
  >();
  private listCache: { at: number; summaries: FmsTicketSummary[] } | null =
    null;
  private activeRequests = 0;
  private readonly waiting: Array<() => void> = [];
  private listPrefetchTimer: ReturnType<typeof setInterval> | null = null;
  private readonly fieldPppoeCache = new Map<
    string,
    {
      at: number;
      value: { username: string | null; password: string | null };
    }
  >();

  constructor(private config: ConfigService) {
    this.baseUrl = (
      this.config.get<string>('OOREDOO_FMS_BASE_URL') ?? DEFAULT_BASE
    ).replace(/\/$/, '');
    this.timeoutMs = Number(this.config.get('OOREDOO_FMS_TIMEOUT_MS') ?? 30000);
    // Keep FMS polite under 20+ techs — raise only if Ooredoo confirms headroom.
    this.maxConcurrent = Math.max(
      1,
      Number(this.config.get('OOREDOO_FMS_MAX_CONCURRENT') ?? 4),
    );
  }

  onModuleInit() {
    if (!this.enabled()) return;
    this.listPrefetchTimer = setInterval(() => {
      void this.listAssignedSummaries({ fresh: true }).catch((error) => {
        this.logger.warn(`FMS list prefetch: ${error}`);
      });
    }, LIST_PREFETCH_MS);
    // Warm once shortly after boot so the first tech is not the cold miss.
    setTimeout(() => {
      void this.listAssignedSummaries({ fresh: true }).catch((error) => {
        this.logger.warn(`FMS list warm-up: ${error}`);
      });
    }, 5_000);
  }

  onModuleDestroy() {
    if (this.listPrefetchTimer) {
      clearInterval(this.listPrefetchTimer);
      this.listPrefetchTimer = null;
    }
  }

  enabled(): boolean {
    return this.config.get('OOREDOO_FMS_ENABLED') === 'true';
  }

  /** FMS user id for an mPro login, when that email is on the Assign-to-User list. */
  private async fmsUserIdForEmail(
    email?: string | null,
  ): Promise<string | null> {
    const wanted = email?.trim().toLowerCase();
    if (!wanted || wanted === this.integrationEmail()) return null;
    try {
      const people = await this.listDirectoryAssignees();
      return (
        people.find((person) => person.email?.toLowerCase() === wanted)?.id ??
        null
      );
    } catch {
      return null;
    }
  }

  /** Shared integration login — like CRM_API_KEY, not the technician on the ticket. */
  integrationEmail(): string {
    return (this.config.get<string>('OOREDOO_FMS_EMAIL') ?? '')
      .trim()
      .toLowerCase();
  }

  medianetQueues() {
    return FMS_MEDIANET_QUEUES;
  }

  async ensureSession(): Promise<void> {
    if (!this.enabled()) {
      throw new ServiceUnavailableException('Ooredoo FMS integration is off');
    }
    if (this.hasSession() && Date.now() - this.loginAt < 50 * 60_000) {
      return;
    }
    await this.login();
  }

  async login(): Promise<void> {
    if (this.loginInflight) {
      return this.loginInflight;
    }
    this.loginInflight = this.doLogin().finally(() => {
      this.loginInflight = null;
    });
    return this.loginInflight;
  }

  private async doLogin(): Promise<void> {
    const email = this.config.get<string>('OOREDOO_FMS_EMAIL')?.trim();
    const password = this.config.get<string>('OOREDOO_FMS_PASSWORD');
    if (!email || !password) {
      throw new ServiceUnavailableException(
        'OOREDOO_FMS_EMAIL / OOREDOO_FMS_PASSWORD are not set',
      );
    }

    // Isolate login cookies so concurrent tech requests keep the old jar until
    // auth succeeds (GET /login otherwise clobbers the shared session mid-flight).
    const previousCookies = new Map(this.cookies);
    const previousLoginAt = this.loginAt;
    this.cookies = new Map();

    try {
      const loginPage = await this.request('GET', '/login', {
        redirect: 'manual',
        duringLogin: true,
      });
      const page =
        loginPage.status >= 300 && loginPage.status < 400 && loginPage.location
          ? await this.request('GET', loginPage.location, {
              redirect: 'manual',
              duringLogin: true,
            })
          : loginPage;

      const token = this.csrfFrom(page.body) || this.cookies.get('XSRF-TOKEN');
      if (!token) {
        throw new ServiceUnavailableException(
          'FMS login page had no CSRF token',
        );
      }

      const body = new URLSearchParams({
        _token: decodeURIComponent(token),
        email,
        password,
      });
      const res = await this.request('POST', '/login', {
        body,
        form: true,
        redirect: 'manual',
        duringLogin: true,
      });
      if (this.isLoginRedirect(res) || this.isLoginHtml(res.body)) {
        throw new ServiceUnavailableException(
          'FMS login rejected — check OOREDOO_FMS_EMAIL / OOREDOO_FMS_PASSWORD (quote passwords that contain #)',
        );
      }
      if (res.status >= 300 && res.status < 400 && res.location) {
        const landing = res.location.replace(
          /^http:\/\/www\.ooredoo\.mv\//i,
          'https://www.ooredoo.mv/',
        );
        const home = await this.request('GET', landing, {
          redirect: 'manual',
          duringLogin: true,
        });
        if (this.isLoginRedirect(home) || this.isLoginHtml(home.body)) {
          throw new ServiceUnavailableException(
            'FMS login did not establish an authenticated session',
          );
        }
      } else if (res.status !== 200) {
        throw new ServiceUnavailableException(
          `FMS login failed (HTTP ${res.status})`,
        );
      }
      if (!this.hasSession()) {
        throw new ServiceUnavailableException(
          'FMS login did not return a session cookie',
        );
      }
      this.loginAt = Date.now();
      // Ticket pages carry the previous session's security token.
      this.htmlCache.clear();
      this.logger.log(
        `FMS session established as ${email} (cookies: ${[...this.cookies.keys()].join(',')})`,
      );
    } catch (error) {
      this.cookies = previousCookies;
      this.loginAt = previousLoginAt;
      throw error;
    }
  }

  async getTicket(
    ticketId: string,
    opts?: { fresh?: boolean },
  ): Promise<FmsTicketDetail> {
    const cached = this.detailCache.get(ticketId);
    if (!opts?.fresh && cached && Date.now() - cached.at < DETAIL_CACHE_MS) {
      return cached.value;
    }
    const inflight = this.detailInflight.get(ticketId);
    if (inflight && !opts?.fresh) {
      return inflight;
    }
    // Stale-while-revalidate: return last good detail while a refresh runs.
    if (!opts?.fresh && cached) {
      if (!this.detailInflight.has(ticketId)) {
        const refresh = this.fetchTicketDetail(ticketId).finally(() => {
          this.detailInflight.delete(ticketId);
        });
        this.detailInflight.set(ticketId, refresh);
        void refresh.catch((error) => {
          this.logger.warn(`FMS detail refresh ${ticketId}: ${error}`);
        });
      }
      return cached.value;
    }
    const pending = this.fetchTicketDetail(ticketId).finally(() => {
      this.detailInflight.delete(ticketId);
    });
    this.detailInflight.set(ticketId, pending);
    return pending;
  }

  /**
   * Field Support account block. Account Number is the PPPoE username and
   * Initial Password is the PPPoE password. The regular ticket page has no password.
   */
  async fieldPppoe(
    ticketId: string,
  ): Promise<{ username: string | null; password: string | null }> {
    const empty = { username: null, password: null };
    if (!this.enabled()) return empty;
    const cached = this.fieldPppoeCache.get(ticketId);
    if (cached && Date.now() - cached.at < 60_000) return cached.value;
    const res = await this.fetchAuthedHtml(
      `/field/ticket_info_field/${encodeURIComponent(ticketId)}`,
      { timeoutMs: Math.max(this.timeoutMs, 45_000) },
    );
    const value = this.fieldPppoeFromHtml(res.body);
    this.fieldPppoeCache.set(ticketId, { at: Date.now(), value });
    return value;
  }

  private fieldPppoeFromHtml(html: string): {
    username: string | null;
    password: string | null;
  } {
    return {
      username: this.labeledValue(html, 'Account Number'),
      password: this.labeledValue(html, 'Initial Password'),
    };
  }

  private async fetchTicketDetail(ticketId: string): Promise<FmsTicketDetail> {
    await this.ensureSession();
    const res = await this.fetchAuthedHtml(
      `/tickets/ticket_info/${encodeURIComponent(ticketId)}`,
      { timeoutMs: Math.max(this.timeoutMs, 45_000) },
    );
    this.rememberHtml(ticketId, res.body);
    const detail = this.parseTicketDetail(ticketId, res.body);
    this.rememberDetail(ticketId, detail);
    return detail;
  }

  /**
   * My Tickets via FMS DataTables JSON (open + queue + closed).
   * Do NOT fetch ticket_info for every id (300+ × ~10s times out the field list).
   */
  async listAssignedSummaries(opts?: {
    fresh?: boolean;
  }): Promise<FmsTicketSummary[]> {
    const now = Date.now();
    if (
      !opts?.fresh &&
      this.listCache &&
      now - this.listCache.at < LIST_CACHE_MS
    ) {
      return this.listCache.summaries;
    }
    // Stale-while-revalidate: serve expired list immediately, refresh in bg.
    if (
      !opts?.fresh &&
      this.listCache &&
      now - this.listCache.at < LIST_STALE_MS
    ) {
      if (!this.listInflight) {
        this.listInflight = this.fetchAssignedSummaries().finally(() => {
          this.listInflight = null;
        });
      }
      return this.listCache.summaries;
    }
    if (this.listInflight && !opts?.fresh) {
      return this.listInflight;
    }
    this.listInflight = this.fetchAssignedSummaries().finally(() => {
      this.listInflight = null;
    });
    return this.listInflight;
  }

  private async fetchAssignedSummaries(): Promise<FmsTicketSummary[]> {
    await this.ensureSession();
    const started = Date.now();
    try {
      const summaries = await this.fetchAssignedSummariesFromDataTables();
      this.listCache = { at: Date.now(), summaries };
      this.logger.log(
        `FMS My Tickets (data): ${summaries.length} row(s) in ${Date.now() - started}ms`,
      );
      return summaries;
    } catch (error) {
      this.logger.warn(
        `FMS My Tickets data API failed, falling back to HTML: ${error}`,
      );
    }
    // Legacy path — FMS used to embed full tables in the HTML shell.
    const res = await this.fetchAuthedHtml('/tickets/tickets_assigned', {
      timeoutMs: Math.max(this.timeoutMs, 90_000),
    });
    const summaries = this.parseAssignedSummaries(res.body);
    this.listCache = { at: Date.now(), summaries };
    this.logger.log(
      `FMS My Tickets (html): ${summaries.length} row(s) in ${Date.now() - started}ms (${Math.round(res.body.length / 1024)}KB)`,
    );
    return summaries;
  }

  private async fetchAssignedSummariesFromDataTables(): Promise<
    FmsTicketSummary[]
  > {
    const tabs: Array<'open' | 'queue' | 'closed'> = [
      'open',
      'queue',
      'closed',
    ];
    const byId = new Map<string, FmsTicketSummary>();
    for (const tab of tabs) {
      const rows = await this.fetchAssignedDataTable(tab);
      for (const summary of rows) {
        const existing = byId.get(summary.id);
        // Prefer a non-closed row when the same id appears in multiple tabs.
        if (
          !existing ||
          (existing.status === 'Fault Resolved' &&
            summary.status !== 'Fault Resolved')
        ) {
          byId.set(summary.id, summary);
        }
      }
    }
    return [...byId.values()];
  }

  private async fetchAssignedDataTable(
    tab: 'open' | 'queue' | 'closed',
  ): Promise<FmsTicketSummary[]> {
    const out: FmsTicketSummary[] = [];
    let start = 0;
    let total = Infinity;
    let page = 0;
    let authRetries = 1;
    while (start < total && page < 30) {
      page += 1;
      const qs = new URLSearchParams({
        draw: String(page),
        start: String(start),
        length: String(LIST_PAGE_SIZE),
        tab,
        'search[value]': '',
        'order[0][column]': '8',
        'order[0][dir]': 'desc',
      });
      const res = await this.request(
        'GET',
        `/tickets/tickets_assigned/data?${qs}`,
        {
          redirect: 'manual',
          timeoutMs: Math.max(this.timeoutMs, 45_000),
          ajax: true,
        },
      );
      if (this.isLoginRedirect(res) || this.isLoginHtml(res.body)) {
        if (authRetries <= 0) {
          throw new ServiceUnavailableException(
            `FMS auth failed for tickets_assigned/data (${tab})`,
          );
        }
        authRetries -= 1;
        await this.login();
        page -= 1;
        continue;
      }
      if (res.status !== 200) {
        throw new ServiceUnavailableException(
          `FMS tickets_assigned/data (${tab}) failed (HTTP ${res.status})`,
        );
      }
      let payload: {
        recordsTotal?: number;
        recordsFiltered?: number;
        data?: unknown[];
      };
      try {
        payload = JSON.parse(res.body) as typeof payload;
      } catch {
        throw new ServiceUnavailableException(
          `FMS tickets_assigned/data (${tab}) returned non-JSON`,
        );
      }
      const data = Array.isArray(payload.data) ? payload.data : [];
      total =
        Number(payload.recordsFiltered ?? payload.recordsTotal ?? data.length) ||
        0;
      for (const row of data) {
        if (!Array.isArray(row)) continue;
        const summary = this.summaryFromDataTableRow(
          row.map((cell) => String(cell ?? '')),
          tab,
        );
        if (summary) out.push(summary);
      }
      if (data.length === 0) break;
      start += data.length;
      // FMS may return fewer rows than requested (e.g. pageLength 50) — keep
      // paging until start covers recordsFiltered, not until a short page.
      if (start >= total) break;
    }
    return out;
  }

  /**
   * Parse one DataTables row from /tickets/tickets_assigned/data.
   * Columns (open/queue/closed): aging|badge, id link, account, date, status,
   * queue, category, sub-category, updated, assignee, queue-aging|badge.
   */
  summaryFromDataTableRow(
    cells: string[],
    tab: 'open' | 'queue' | 'closed',
  ): FmsTicketSummary | null {
    const joined = cells.join('\n');
    const id = joined.match(/tickets\/ticket_info\/(\d{3,12})/i)?.[1];
    if (!id) return null;
    const text = cells.map((c) =>
      this.stripHtml(c).replace(/\s+/g, ' ').trim(),
    );
    const account = (text[2] || '').replace(/\s+/g, '') || null;
    const created = text[3] || null;
    const statusRaw = text[4] || '';
    const queue = text[5] || null;
    const category = text[6] || null;
    const subCategory = text[7] || null;
    const assignee =
      text.find((t) => t.includes('@'))?.trim().toLowerCase() || null;
    const closed =
      tab === 'closed' ||
      /close/i.test(statusRaw) ||
      /closed/i.test(text[0] || '');
    return {
      id,
      queue,
      status: closed ? 'Fault Resolved' : statusRaw || 'Open',
      assignee_email: assignee,
      account_number: account,
      serial_number: null,
      customer_name: account,
      description: subCategory || category,
      created_at: created,
      updated_at: text[8] || null,
      priority: statusRaw || null,
      category,
      sub_category: subCategory,
    };
  }

  /**
   * GET HTML while following non-login redirects and re-authing once if needed.
   * FMS often 302s (trailing slash / https) — `redirect:manual` alone was
   * treating those as failures and returning an empty ticket list.
   */
  private async fetchAuthedHtml(
    path: string,
    opts?: { timeoutMs?: number; retries?: number },
  ): Promise<{ status: number; body: string; url: string }> {
    const timeoutMs = opts?.timeoutMs ?? this.timeoutMs;
    let retries = opts?.retries ?? 1;
    let next: string = path;
    for (let hop = 0; hop < 6; hop++) {
      const res = await this.request('GET', next, {
        redirect: 'manual',
        timeoutMs,
      });
      if (this.isLoginRedirect(res) || this.isLoginHtml(res.body)) {
        if (retries <= 0) {
          throw new ServiceUnavailableException(
            `FMS auth failed for ${path}`,
          );
        }
        retries -= 1;
        await this.login();
        next = path;
        continue;
      }
      if (res.status >= 300 && res.status < 400 && res.location) {
        this.logger.debug(
          `FMS redirect ${res.status} ${next} → ${res.location}`,
        );
        next = res.location;
        continue;
      }
      if (res.status !== 200) {
        throw new ServiceUnavailableException(
          `FMS ${path} failed (HTTP ${res.status})`,
        );
      }
      if (this.isLoginHtml(res.body)) {
        if (retries <= 0) {
          throw new ServiceUnavailableException(
            `FMS auth failed for ${path}`,
          );
        }
        retries -= 1;
        await this.login();
        next = path;
        continue;
      }
      return res;
    }
    throw new ServiceUnavailableException(
      `FMS ${path} exceeded redirect limit`,
    );
  }

  async listAssignedIds(opts?: { fresh?: boolean }): Promise<string[]> {
    const summaries = await this.listAssignedSummaries(opts);
    return summaries.map((s) => s.id);
  }

  /** @deprecated Prefer listAssignedSummaries — kept for callers that need details. */
  async listAssigned(): Promise<FmsTicketDetail[]> {
    const ids = await this.listAssignedIds();
    // Cap enrichment — full parallel fetch of hundreds of tickets times out.
    return this.getTicketsParallel(ids.slice(0, 20), 4);
  }

  async getTicketsParallel(
    ids: string[],
    concurrency = 4,
  ): Promise<FmsTicketDetail[]> {
    const details: FmsTicketDetail[] = [];
    let index = 0;
    const workers = Array.from(
      { length: Math.min(concurrency, Math.max(ids.length, 1)) },
      async () => {
        while (index < ids.length) {
          const id = ids[index++];
          try {
            details.push(await this.getTicket(id));
          } catch (error) {
            this.logger.warn(`FMS ticket ${id} skipped: ${error}`);
          }
        }
      },
    );
    await Promise.all(workers);
    return details;
  }

  parseAssignedIds(html: string): string[] {
    return this.parseAssignedSummaries(html).map((s) => s.id);
  }

  parseAssignedSummaries(html: string): FmsTicketSummary[] {
    const out: FmsTicketSummary[] = [];
    const seen = new Set<string>();
    const rowRe =
      /<tr[^>]*>[\s\S]*?tickets\/ticket_info\/(\d{3,12})[\s\S]*?<\/tr>/gi;
    let match: RegExpExecArray | null;
    while ((match = rowRe.exec(html))) {
      const id = match[1];
      if (seen.has(id)) continue;
      seen.add(id);
      const row = match[0];
      const cells = this.rowCells(row);
      const aging = cells.get('Aging') || cells.get('Queue Aging') || '';
      const closed = /closed/i.test(aging) || /close/i.test(cells.get('Priority') || '');
      const categories = [...row.matchAll(/data-label=["']Category["'][^>]*>([\s\S]*?)<\/td>/gi)]
        .map((m) => this.stripHtml(m[1]))
        .filter(Boolean);
      out.push({
        id,
        queue: cells.get('Queue') || null,
        status: closed ? 'Fault Resolved' : 'Open',
        // "Name" column is assignee (Cloudflare-obfuscated); read from raw row HTML.
        assignee_email: this.emailFromHtml(row),
        account_number: cells.get('Account ID') || null,
        serial_number: null,
        customer_name: cells.get('Account ID') || null,
        // List card body uses sub-category; keep main category separate.
        description: categories[1] || categories[0] || null,
        created_at: cells.get('Date') || null,
        priority: cells.get('Priority') || null,
        category: categories[0] || null,
        sub_category: categories[1] || null,
      });
    }
    return out;
  }

  private rowCells(rowHtml: string): Map<string, string> {
    const map = new Map<string, string>();
    const re = /data-label=["']([^"']+)["'][^>]*>([\s\S]*?)<\/td>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(rowHtml))) {
      const label = m[1].trim();
      const value = this.stripHtml(m[2]).replace(/\s+/g, ' ').trim();
      // Keep first value for duplicate labels (Category appears twice).
      if (!map.has(label)) map.set(label, value);
    }
    return map;
  }

  private emailFromHtml(html: string): string | null {
    const cf = html.match(/data-cfemail=["']([a-f0-9]+)["']/i);
    if (cf?.[1]) return this.decodeCfEmail(cf[1]);
    const plain = this.stripHtml(html);
    return plain.includes('@') ? plain.split(/\s+/)[0] : null;
  }

  toSummary(detail: FmsTicketDetail): FmsTicketSummary {
    return {
      id: detail.id,
      queue: detail.queue,
      status: detail.status,
      assignee_email: detail.assignee_email,
      account_number: detail.account_number,
      serial_number: detail.serial_number,
      customer_name: detail.customer_name,
      description: detail.description,
      created_at: detail.created_at,
    };
  }

  async assignUser(
    ticketId: string,
    userId: string,
    comment: string,
  ): Promise<void> {
    const res = await this.postCsrfForm(ticketId, '/tickets/post_user_assign', {
      ticket_id: ticketId,
      user_id: userId,
      comment,
    });
    this.invalidateTicket(ticketId, { list: true });
    if (
      res.status !== 302 &&
      res.status !== 200 &&
      !this.isLoginRedirect(res)
    ) {
      throw new ServiceUnavailableException(
        `FMS assign failed (HTTP ${res.status})`,
      );
    }
  }

  async addComment(
    ticketId: string,
    comment: string,
    authorEmail?: string | null,
  ): Promise<void> {
    const author = await this.fmsUserIdForEmail(authorEmail);
    const fields: Record<string, string> = {
      ticket_id: ticketId,
      comment: signFmsComment(comment, authorEmail),
      comment_type: 'internal',
    };
    // comment_info has no user field. FMS otherwise stamps the shared login.
    if (author) fields.user_id = author;
    const res = await this.postCsrfForm(
      ticketId,
      '/tickets/comment_info',
      fields,
    );
    // Comments do not change the My Tickets table — keep the warm list cache.
    this.invalidateTicket(ticketId);
    if (
      res.status !== 302 &&
      res.status !== 200 &&
      !this.isLoginRedirect(res)
    ) {
      throw new ServiceUnavailableException(
        `FMS comment failed (HTTP ${res.status})`,
      );
    }
  }

  async changeStatus(
    ticketId: string,
    ticketStatus: number,
    closingSubComment: string,
    comment: string,
  ): Promise<void> {
    const res = await this.postCsrfForm(
      ticketId,
      '/tickets/Change_Ticket_Status',
      {
        ticket_id: ticketId,
        ticket_status: String(ticketStatus),
        ticket_sub_comment: closingSubComment,
        comment,
      },
    );
    this.invalidateTicket(ticketId, { list: true });
    if (
      res.status !== 302 &&
      res.status !== 200 &&
      !this.isLoginRedirect(res)
    ) {
      throw new ServiceUnavailableException(
        `FMS status change failed (HTTP ${res.status})`,
      );
    }
  }

  async assignableUsers(ticketId: string): Promise<FmsAssignUserOption[]> {
    const html = await this.ticketInfoHtml(ticketId);
    return this.parseAssignUsers(html);
  }

  private assigneeDirectoryCache: {
    at: number;
    items: FmsAssignUserOption[];
  } | null = null;

  /**
   * Login email plus the FMS directory email for this user id. They differ when
   * mPro login is a personal address and FMS still has the work address.
   */
  async emailsForUser(
    ooredooUserId: string | null | undefined,
    loginEmail?: string | null,
  ): Promise<string[]> {
    const emails = new Set<string>();
    const login = loginEmail?.trim().toLowerCase();
    if (login) emails.add(login);
    const id = ooredooUserId?.trim();
    if (!id) return [...emails];
    try {
      const people = await this.listDirectoryAssignees();
      const found = people
        .find((person) => person.id === id)
        ?.email?.trim()
        .toLowerCase();
      if (found) emails.add(found);
    } catch (error) {
      this.logger.warn(`FMS user ${id} email: ${error}`);
    }
    return [...emails];
  }

  /**
   * Global-ish Assign-to-User list for admin create dropdowns.
   * FMS only exposes assignees on a ticket page — use any MediaNet ticket.
   */
  async listDirectoryAssignees(): Promise<FmsAssignUserOption[]> {
    const cached = this.assigneeDirectoryCache;
    if (cached && Date.now() - cached.at < 5 * 60_000) {
      return cached.items;
    }
    const summaries = await this.listAssignedSummaries();
    const ticketId = summaries[0]?.id;
    if (!ticketId) {
      throw new ServiceUnavailableException(
        'No FMS tickets available to load the Assign-to-User list',
      );
    }
    const items = await this.assignableUsers(ticketId);
    this.assigneeDirectoryCache = { at: Date.now(), items };
    return items;
  }

  /** Options for the FMS Change popups on this ticket (status set is type-dependent). */
  async getEditOptions(ticketId: string): Promise<FmsTicketEditOptions> {
    const html = await this.ticketInfoHtml(ticketId);
    const priorities = this.mergeOptions(
      this.parseSelectOptions(html, 'priority_id'),
      KNOWN_PRIORITIES,
    );
    return {
      ticket_id: ticketId,
      priorities,
      statuses: this.parseSelectOptions(html, 'ticket_status'),
      status_sub_comments: this.parseSelectOptions(html, 'ticket_sub_comment'),
      queues: this.parseSelectOptions(html, 'que_id'),
      queue_subcats: this.parseSelectOptions(html, 't_subcat'),
      categories: this.parseSelectOptions(html, 'category').filter(
        (opt) => opt.id !== '0',
      ),
      assignees: this.parseAssignUsers(html),
    };
  }

  async listSubCategories(
    categoryId: string,
  ): Promise<FmsSelectOption[]> {
    await this.ensureSession();
    // JSON endpoint — Accept is still HTML-safe; FMS returns application/json.
    const res = await this.request(
      'GET',
      `/get/sub_category/${encodeURIComponent(categoryId)}`,
      {
        redirect: 'manual',
        timeoutMs: Math.max(this.timeoutMs, 30_000),
      },
    );
    if (this.isLoginRedirect(res) || this.isLoginHtml(res.body)) {
      await this.login();
      return this.listSubCategories(categoryId);
    }
    if (res.status !== 200) {
      throw new ServiceUnavailableException(
        `FMS sub-categories failed (HTTP ${res.status})`,
      );
    }
    try {
      const data = JSON.parse(res.body) as Array<{
        subcategory_id?: number | string;
        name?: string;
      }>;
      if (!Array.isArray(data)) return [];
      return data
        .map((row) => ({
          id: String(row.subcategory_id ?? ''),
          label: String(row.name ?? '').trim(),
        }))
        .filter((row) => row.id && row.label);
    } catch {
      throw new ServiceUnavailableException(
        'FMS sub-categories response was not JSON',
      );
    }
  }

  async setPriority(
    ticketId: string,
    priorityId: string,
    comment: string,
  ): Promise<void> {
    await this.postTicketForm('/tickets/priority_info', {
      ticket_id: ticketId,
      priority_id: priorityId,
      comment,
    });
  }

  async setQueue(
    ticketId: string,
    queueId: string,
    queueSubcatId: string,
    comment: string,
  ): Promise<void> {
    await this.postTicketForm('/tickets/que_info', {
      ticket_id: ticketId,
      que_id: queueId,
      t_subcat: queueSubcatId,
      comment,
    });
  }

  async setCategory(
    ticketId: string,
    categoryId: string,
    subCategoryId: string,
    comment: string,
  ): Promise<void> {
    await this.postTicketForm('/tickets/category_info', {
      ticket_id: ticketId,
      category: categoryId,
      sub_category: subCategoryId,
      comment,
    });
  }

  async getAddressForm(ticketId: string): Promise<FmsAddressForm> {
    const html = await this.ticketInfoHtml(ticketId);
    return this.parseAddressForm(ticketId, html);
  }

  async listIslands(atollId: string): Promise<FmsSelectOption[]> {
    await this.ensureSession();
    const res = await this.request(
      'GET',
      `/get/bscs_island/${encodeURIComponent(atollId)}`,
      { redirect: 'manual', timeoutMs: Math.max(this.timeoutMs, 30_000) },
    );
    if (this.isLoginRedirect(res) || this.isLoginHtml(res.body)) {
      await this.login();
      return this.listIslands(atollId);
    }
    if (res.status !== 200) {
      throw new ServiceUnavailableException(
        `FMS islands failed (HTTP ${res.status})`,
      );
    }
    try {
      const data = JSON.parse(res.body) as Array<{
        country_code?: string;
        country_description?: string;
      }>;
      if (!Array.isArray(data)) return [];
      return data
        .map((row) => ({
          id: String(row.country_code ?? '').trim(),
          label: String(row.country_description ?? '').trim(),
        }))
        .filter((row) => row.id && row.id !== '0' && row.label);
    } catch {
      throw new ServiceUnavailableException('FMS islands response was not JSON');
    }
  }

  /**
   * Relocation destination address. Identity fields (name/mobile/email) are always
   * taken from the current FMS form — callers cannot clear or replace them.
   */
  async updateInstallationAddress(
    ticketId: string,
    address: {
      address1: string;
      address2?: string;
      street: string;
      company?: string;
      zip?: string;
      country_id: string;
      atoll_id: string;
      island_id: string;
    },
  ): Promise<void> {
    const form = await this.getAddressForm(ticketId);
    if (!form.can_edit) {
      throw new ServiceUnavailableException(
        'Address updates are only available on Relocation tickets',
      );
    }
    if (!form.account_id) {
      throw new ServiceUnavailableException(
        'FMS ticket is missing account id for address update',
      );
    }
    if (!form.firstname.trim() || !form.mobile.trim()) {
      throw new ServiceUnavailableException(
        'FMS customer name/mobile is missing — cannot update address safely',
      );
    }
    const res = await this.postCsrfForm(
      ticketId,
      '/tickets/post_new_installation_address',
      {
        ticket_id: ticketId,
        account_id: form.account_id,
        contract_type: form.contract_type || 'postpaid',
        firstname: form.firstname,
        middlename: form.middlename,
        lastname: form.lastname,
        mobile: form.mobile,
        phone_home: form.phone_home,
        phone_work: form.phone_work,
        email: form.email,
        address1: address.address1.trim(),
        address2: (address.address2 ?? '').trim(),
        street: address.street.trim(),
        company: (address.company ?? form.company ?? '').trim(),
        zip: (address.zip ?? form.zip ?? '').trim(),
        country: address.country_id.trim(),
        atoll: address.atoll_id.trim(),
        island: address.island_id.trim(),
      },
      Math.max(this.timeoutMs, 60_000),
    );
    this.invalidateTicket(ticketId, { list: true });
    if (
      res.status !== 302 &&
      res.status !== 200 &&
      !this.isLoginRedirect(res)
    ) {
      throw new ServiceUnavailableException(
        `FMS address update failed (HTTP ${res.status})`,
      );
    }
  }

  /**
   * Replace the fiber ONT serial on the customer account.
   * FMS calls this SIM number change: sim_type FIBER, new_sim_serial is the ONT.
   */
  async changeSimSerial(
    ticketId: string,
    newSerial: string,
    comment: string,
  ): Promise<void> {
    const detail = await this.getTicket(ticketId, { fresh: true });
    const accountId = (detail.account_number ?? '').replace(/\D/g, '');
    if (!accountId) {
      throw new ServiceUnavailableException(
        'FMS ticket has no account number, so the serial cannot be changed',
      );
    }
    const page = await this.fetchAuthedHtml(
      `/customers/account_info/${encodeURIComponent(accountId)}`,
      { timeoutMs: Math.max(this.timeoutMs, 45_000) },
    );
    const form = this.parseSimChangeForm(page.body);
    if (
      !form?.account_id ||
      !form.customer_id ||
      !form.internal_customer_id ||
      !form.token
    ) {
      throw new ServiceUnavailableException(
        'FMS account page has no serial-change form',
      );
    }
    const serial = newSerial.replace(/\s+/g, '').toUpperCase();
    if (
      form.old_sim_serial &&
      form.old_sim_serial.replace(/\s+/g, '').toUpperCase() === serial
    ) {
      throw new BadRequestException(
        'The new serial is the same as the one already on the account',
      );
    }
    await this.ensureSession();
    const body = new URLSearchParams({
      _token: form.token,
      account_id: form.account_id,
      old_sim_serial: form.old_sim_serial,
      customer_id: form.customer_id,
      internal_customer_id: form.internal_customer_id,
      user: form.user,
      sim_type: 'FIBER',
      new_sim_serial: serial,
      comment,
    });
    const res = await this.request('POST', '/customers/sim_num_change', {
      body,
      form: true,
      redirect: 'manual',
      timeoutMs: Math.max(this.timeoutMs, 60_000),
    });
    this.invalidateTicket(ticketId);
    if (this.isLoginRedirect(res) || this.isLoginHtml(res.body)) {
      throw new ServiceUnavailableException('FMS session expired during serial change');
    }
    if (res.status !== 302 && res.status !== 200) {
      throw new ServiceUnavailableException(
        `FMS serial change failed (HTTP ${res.status})`,
      );
    }
  }

  /**
   * First ONT serial on an installation (new connection).
   * FMS field portal posts the contract customer to field/assign_sim_serial.
   * A later serial change stays on customers/sim_num_change.
   */
  async assignInstallationSerial(
    ticketId: string,
    newSerial: string,
  ): Promise<void> {
    const html = await this.ticketInfoHtml(ticketId);
    const form = this.parseInstallationSerialForm(html);
    if (!form?.ticket_id) {
      throw new ServiceUnavailableException(
        'FMS installation ticket has no serial form',
      );
    }
    if (!form.firstname.trim() || !form.mobile.trim()) {
      throw new ServiceUnavailableException(
        'FMS customer name or mobile is missing, so the serial cannot be added',
      );
    }
    const serial = newSerial.replace(/\s+/g, '').toUpperCase();
    const res = await this.postCsrfForm(
      ticketId,
      '/field/assign_sim_serial',
      {
        firstname: form.firstname,
        middlename: form.middlename,
        lastname: form.lastname,
        mobile: form.mobile,
        phone_home: form.phone_home,
        phone_work: form.phone_work,
        email: form.email,
        address1: form.address1,
        address2: form.address2,
        street: form.street,
        company: form.company,
        zip: form.zip,
        storage_medium_type: form.storage_medium_type || '1',
        storage_medium: serial,
        contract_type: form.contract_type || 'postpaid',
        ticket_id: form.ticket_id || ticketId,
      },
      Math.max(this.timeoutMs, 60_000),
    );
    this.invalidateTicket(ticketId, { list: true });
    if (this.isLoginRedirect(res) || this.isLoginHtml(res.body)) {
      throw new ServiceUnavailableException(
        'FMS session expired during serial add',
      );
    }
    if (res.status !== 302 && res.status !== 200) {
      throw new ServiceUnavailableException(
        `FMS serial add failed (HTTP ${res.status})`,
      );
    }
  }

  /** Fetch an FMS-hosted attachment using the tech2 session (for mPro proxy). */
  async downloadAttachment(
    fileUrl: string,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    await this.ensureSession();
    return this.limited(async () => {
      const url = fileUrl.startsWith('http')
        ? fileUrl
        : `${this.baseUrl.replace(/\/public$/, '')}${fileUrl.startsWith('/') ? '' : '/'}${fileUrl}`;
      const headers: Record<string, string> = {
        Accept: '*/*',
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      };
      const cookie = [...this.cookies.entries()]
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
      if (cookie) headers.Cookie = cookie;
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(),
        Math.max(this.timeoutMs, 60_000),
      );
      try {
        const res = await fetch(url, {
          method: 'GET',
          headers,
          redirect: 'follow',
          signal: controller.signal,
        });
        this.captureCookiesFromResponse(res);
        if (res.status !== 200) {
          throw new ServiceUnavailableException(
            `FMS attachment download failed (HTTP ${res.status})`,
          );
        }
        const buffer = Buffer.from(await res.arrayBuffer());
        const contentType =
          res.headers.get('content-type') || 'application/octet-stream';
        return { buffer, contentType };
      } finally {
        clearTimeout(timer);
      }
    });
  }

  async uploadTicketAttachment(
    ticketId: string,
    file: {
      buffer: Buffer;
      mimetype?: string;
      originalname?: string;
    },
    comment: string,
    authorEmail?: string | null,
  ): Promise<void> {
    const blob = new Blob([new Uint8Array(file.buffer)], {
      type: file.mimetype || 'application/octet-stream',
    });
    let refreshed = false;
    for (;;) {
      await this.ensureSession();
      const token = await this.csrfForTicket(ticketId);
      const form = new FormData();
      form.append('_token', token);
      form.append('ticket_id', ticketId);
      form.append('comment', signFmsComment(comment, authorEmail));
      form.append('comment_type', 'internal');
      form.append('document', blob, file.originalname || 'photo.jpg');

      const status = await this.limited(async () => {
        const url = `${this.baseUrl}/tickets/post_ticket_attachment`;
        const headers: Record<string, string> = {
          Accept:
            'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        };
        const cookie = [...this.cookies.entries()]
          .map(([k, v]) => `${k}=${v}`)
          .join('; ');
        if (cookie) headers.Cookie = cookie;

        const controller = new AbortController();
        const timer = setTimeout(
          () => controller.abort(),
          Math.max(this.timeoutMs, 90_000),
        );
        try {
          const res = await fetch(url, {
            method: 'POST',
            headers,
            body: form,
            redirect: 'manual',
            signal: controller.signal,
          });
          this.captureCookiesFromResponse(res);
          return {
            status: res.status,
            url: res.url,
            location: res.headers.get('location'),
          };
        } finally {
          clearTimeout(timer);
        }
      });
      if (status.status === 419 && !refreshed) {
        refreshed = true;
        this.logger.warn(
          `FMS rejected the security token for ticket ${ticketId} (attachment); refreshing the ticket page`,
        );
        this.htmlCache.delete(ticketId);
        continue;
      }
      this.invalidateTicket(ticketId);
      if (
        status.status !== 302 &&
        status.status !== 200 &&
        !this.isLoginRedirect(status)
      ) {
        throw new ServiceUnavailableException(
          `FMS attachment upload failed (HTTP ${status.status})`,
        );
      }
      return;
    }
  }

  private async ticketInfoHtml(ticketId: string): Promise<string> {
    const cached = this.cachedHtml(ticketId);
    if (cached) return cached;
    await this.ensureSession();
    const res = await this.fetchAuthedHtml(
      `/tickets/ticket_info/${encodeURIComponent(ticketId)}`,
      { timeoutMs: Math.max(this.timeoutMs, 45_000) },
    );
    this.rememberHtml(ticketId, res.body);
    // Keep detail cache in sync when HTML is fetched for options/CSRF.
    try {
      this.rememberDetail(ticketId, this.parseTicketDetail(ticketId, res.body));
    } catch {
      /* parse best-effort */
    }
    return res.body;
  }

  private async postTicketForm(
    path: string,
    fields: Record<string, string>,
  ): Promise<void> {
    const ticketId = fields.ticket_id;
    const res = await this.postCsrfForm(ticketId, path, fields);
    this.invalidateTicket(ticketId, { list: true });
    if (
      res.status !== 302 &&
      res.status !== 200 &&
      !this.isLoginRedirect(res)
    ) {
      throw new ServiceUnavailableException(
        `FMS ${path} failed (HTTP ${res.status})`,
      );
    }
  }

  private parseSelectOptions(html: string, name: string): FmsSelectOption[] {
    const re = new RegExp(
      `<select[^>]*name=["']${name}["'][^>]*>([\\s\\S]*?)</select>`,
      'i',
    );
    const block = html.match(re)?.[1];
    if (!block) return [];
    const out: FmsSelectOption[] = [];
    const optionRe =
      /<option[^>]*value=["']([^"']*)["'][^>]*>([\s\S]*?)<\/option>/gi;
    let m: RegExpExecArray | null;
    while ((m = optionRe.exec(block))) {
      const id = m[1]?.trim();
      const label = this.stripHtml(m[2]).replace(/\s+/g, ' ').trim();
      if (!id || !label) continue;
      out.push({ id, label });
    }
    return out;
  }

  private mergeOptions(
    primary: FmsSelectOption[],
    extras: FmsSelectOption[],
  ): FmsSelectOption[] {
    const byId = new Map<string, FmsSelectOption>();
    for (const opt of [...extras, ...primary]) {
      byId.set(opt.id, opt);
    }
    return [...byId.values()].sort(
      (a, b) => Number(a.id) - Number(b.id) || a.label.localeCompare(b.label),
    );
  }

  private async csrfForTicket(ticketId: string): Promise<string> {
    // The form token lives in the ticket page. The XSRF cookie is not that value,
    // and posting it is what FMS rejects with HTTP 419 once the page cache is cold.
    const cached = this.cachedHtml(ticketId);
    const html = cached ?? (await this.ticketInfoHtml(ticketId));
    const fromHtml = this.csrfFrom(html);
    if (fromHtml) return decodeURIComponent(fromHtml);
    const cookieToken = this.cookies.get('XSRF-TOKEN');
    if (cookieToken) return decodeURIComponent(cookieToken);
    throw new ServiceUnavailableException('FMS page had no CSRF token');
  }

  /** Drop ticket detail/HTML; optionally age the list so SWR refreshes without a cold miss. */
  private invalidateTicket(ticketId: string, opts?: { list?: boolean }) {
    this.detailCache.delete(ticketId);
    this.htmlCache.delete(ticketId);
    if (opts?.list) {
      this.markListStale();
    }
  }

  private markListStale() {
    if (!this.listCache) return;
    // Expire fresh TTL but keep the payload for stale-while-revalidate.
    this.listCache = {
      at: Date.now() - LIST_CACHE_MS - 1,
      summaries: this.listCache.summaries,
    };
  }

  private rememberHtml(ticketId: string, html: string) {
    if (this.htmlCache.size >= MAX_DETAIL_CACHE) {
      const oldest = this.htmlCache.keys().next().value;
      if (oldest !== undefined) this.htmlCache.delete(oldest);
    }
    this.htmlCache.set(ticketId, {
      at: Date.now(),
      html,
      session: this.sessionStamp(),
    });
  }

  /** FMS session the cached ticket page was read with. A new login must not reuse it. */
  private sessionStamp(): string {
    return this.cookies.get('fms_session') ?? '';
  }

  private cachedHtml(ticketId: string): string | null {
    const cached = this.htmlCache.get(ticketId);
    if (!cached) return null;
    if (cached.session !== this.sessionStamp()) return null;
    if (Date.now() - cached.at >= HTML_CACHE_MS) return null;
    return cached.html;
  }

  /**
   * Post a ticket form. A stale security token comes back as HTTP 419.
   * Refresh that ticket's page once, and sign in again only if FMS still rejects it.
   */
  private async postCsrfForm(
    ticketId: string,
    path: string,
    fields: Record<string, string>,
    timeoutMs?: number,
  ) {
    const send = async () => {
      await this.ensureSession();
      const token = await this.csrfForTicket(ticketId);
      return this.request('POST', path, {
        body: new URLSearchParams({ _token: token, ...fields }),
        form: true,
        redirect: 'manual',
        timeoutMs,
      });
    };
    let res = await send();
    if (res.status !== 419) return res;
    this.logger.warn(
      `FMS rejected the security token for ticket ${ticketId} (${path}); refreshing the ticket page`,
    );
    this.htmlCache.delete(ticketId);
    res = await send();
    if (res.status !== 419) return res;
    this.logger.warn(
      `FMS still rejected the security token for ticket ${ticketId}; signing in again`,
    );
    await this.login();
    return send();
  }

  private rememberDetail(ticketId: string, detail: FmsTicketDetail) {
    if (this.detailCache.size >= MAX_DETAIL_CACHE) {
      const oldest = this.detailCache.keys().next().value;
      if (oldest !== undefined) this.detailCache.delete(oldest);
    }
    this.detailCache.set(ticketId, { at: Date.now(), value: detail });
  }

  private async limited<T>(task: () => Promise<T>): Promise<T> {
    while (this.activeRequests >= this.maxConcurrent) {
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    this.activeRequests += 1;
    try {
      return await task();
    } finally {
      this.activeRequests -= 1;
      this.waiting.shift()?.();
    }
  }

  private hasSession(): boolean {
    for (const name of this.cookies.keys()) {
      if (/session/i.test(name) || name === 'fms_session') return true;
    }
    return this.cookies.size > 0 && this.loginAt > 0;
  }

  private isLoginRedirect(res: {
    status: number;
    url: string;
    location?: string | null;
  }): boolean {
    // Only the Location header matters. `res.url` is often still `/login`
    // when we POST with redirect:manual — that was falsely rejecting good logins.
    if (res.status === 302 || res.status === 301 || res.status === 303) {
      return /\/login(?:\?|$)/i.test(res.location || '');
    }
    return false;
  }

  /** FMS sometimes returns HTTP 200 with the login form instead of a 302. */
  private isLoginHtml(body: string): boolean {
    return (
      /name=["']password["']/i.test(body) &&
      /name=["']email["']/i.test(body) &&
      /\/login/i.test(body)
    );
  }

  private csrfFrom(html: string): string | null {
    const meta = html.match(
      /<meta\s+name=["']csrf-token["']\s+content=["']([^"']+)["']/i,
    );
    if (meta?.[1]) return meta[1];
    const input = html.match(/name=["']_token["']\s+value=["']([^"']+)["']/i);
    return input?.[1] ?? null;
  }

  private parseAssignUsers(html: string): FmsAssignUserOption[] {
    const modal = html.match(
      /id=["']Assign_user_Modal["'][\s\S]*?<\/form>/i,
    )?.[0];
    if (!modal) return [];
    const out: FmsAssignUserOption[] = [];
    const seen = new Set<string>();
    const optionRe =
      /<option\s+value=["'](\d+)["'][^>]*>([\s\S]*?)<\/option>/gi;
    let m: RegExpExecArray | null;
    while ((m = optionRe.exec(modal))) {
      const id = m[1];
      if (seen.has(id)) continue;
      const inner = m[2];
      const cf = inner.match(/data-cfemail=["']([a-f0-9]+)["']/i);
      const email = (cf ? this.decodeCfEmail(cf[1]) : this.stripHtml(inner))
        .replace(/\s+/g, ' ')
        .trim();
      if (!email.includes('@')) continue;
      seen.add(id);
      out.push({ id, email });
    }
    return out;
  }

  private parseTicketDetail(ticketId: string, html: string): FmsTicketDetail {
    const field = (label: string) => this.labeledValue(html, label);
    const customer = this.addressCard(this.customerDetailsBlock(html));
    const installation = this.addressCard(this.installationAddressBlock(html));
    const comments: FmsTicketDetail['comments'] = [];
    const commentBlock = html.match(
      /id=["']internalcommentlink1["'][\s\S]*?<\/tbody>/i,
    )?.[0];
    if (commentBlock) {
      const rowRe =
        /<tr[^>]*>[\s\S]*?data-label=["']User["'][^>]*>([\s\S]*?)<\/td>[\s\S]*?data-label=["']Comment["'][^>]*>([\s\S]*?)<\/td>[\s\S]*?data-label=["']Date["'][^>]*>([\s\S]*?)<\/td>/gi;
      let row: RegExpExecArray | null;
      while ((row = rowRe.exec(commentBlock))) {
        comments.push({
          user: this.textWithEmails(row[1]),
          comment: this.textWithEmails(row[2]),
          at: this.stripHtml(row[3]),
        });
      }
    }

    return {
      id: field('Ticket ID') || ticketId,
      type: field('Ticket Type') || this.afterTitle(html, 'Ticket Type:'),
      category: field('Ticket Category'),
      sub_category: field('Ticket Sub Category'),
      priority: field('Priority')?.split('|')[0]?.trim() ?? null,
      status: field('TT - Status')?.split('|')[0]?.trim() ?? null,
      queue: field('Queue')?.split('|')[0]?.trim() ?? null,
      partner: field('Partner'),
      region: field('Assigned Region'),
      assignee_email: this.assigneeEmail(html),
      account_number: this.accountNumber(html) || field('Account Number'),
      serial_number: field('Serial Number'),
      customer_name:
        undoublePersonName(
          customer.name || installation.name || field('Name'),
        ) || null,
      customer_contact:
        customer.contact ||
        field('Customer Contact') ||
        installation.contact ||
        field('Contact'),
      salesforce_id: field('Salesforce Ticket ID'),
      description:
        field('Description') || this.namedControl(html, 'problem_description'),
      created_at: field('Ticket Creation Date'),
      customer,
      installation,
      address_line_1: installation.address,
      address_line_2: installation.address_2,
      street: installation.street,
      atoll: installation.atoll,
      comments,
      attachments: this.parseAttachments(html),
    };
  }

  private parseAttachments(html: string): FmsTicketAttachment[] {
    const section = html.match(
      /id=["']ticket_attachments["'][\s\S]*?<tbody>([\s\S]*?)<\/tbody>/i,
    )?.[1];
    if (!section) return [];
    const out: FmsTicketAttachment[] = [];
    const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let row: RegExpExecArray | null;
    let index = 0;
    while ((row = rowRe.exec(section))) {
      const cells = [
        ...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi),
      ].map((c) => c[1]);
      if (cells.length < 3) continue;
      const user = this.stripHtml(cells[0] ?? '');
      const comment = this.stripHtml(cells[1] ?? '');
      const fileHtml = cells[2] ?? '';
      const href = fileHtml.match(/href=["']([^"']+)["']/i)?.[1] ?? null;
      const fileName =
        this.stripHtml(fileHtml) ||
        (href ? href.split('/').pop() || null : null);
      const at = this.stripHtml(cells[3] ?? '') || null;
      if (!comment && !fileName && !href) continue;
      const absUrl = href
        ? href.startsWith('http')
          ? href
          : `${this.baseUrl.replace(/\/public$/, '')}${href.startsWith('/') ? '' : '/'}${href}`
        : null;
      out.push({
        id: `fmsfile_${index++}_${Buffer.from(
          `${fileName ?? ''}|${at ?? ''}|${comment ?? ''}`,
        )
          .toString('base64url')
          .slice(0, 24)}`,
        user: user || null,
        comment: comment || null,
        file_name: fileName,
        file_url: absUrl,
        at,
      });
    }
    return out;
  }

  /**
   * The postpaid contract form on an installation ticket.
   * Its customer fields are what field/assign_sim_serial expects.
   */
  parseInstallationSerialForm(
    html: string,
  ): FmsInstallationSerialForm | null {
    const form = html.match(
      /<form[^>]*id=["']RegisterValidation["'][^>]*>([\s\S]*?)<\/form>/i,
    )?.[1];
    if (!form || !/storage_medium/i.test(form)) return null;
    const inputVal = (name: string) => {
      const tag = form.match(
        new RegExp(`<input\\b[^>]*name=["']${name}["'][^>]*>`, 'i'),
      )?.[0];
      return tag?.match(/value=["']([^"']*)["']/i)?.[1] ?? '';
    };
    const typeBlock = form.match(
      /<select[^>]*name=["']storage_medium_type["'][^>]*>([\s\S]*?)<\/select>/i,
    )?.[1];
    const fiber = typeBlock?.match(
      /<option[^>]*value=["']([^"']+)["'][^>]*>\s*Fiber\s*<\/option>/i,
    )?.[1];
    return {
      firstname: inputVal('firstname'),
      middlename: inputVal('middlename'),
      lastname: inputVal('lastname'),
      mobile: inputVal('mobile'),
      phone_home: inputVal('phone_home'),
      phone_work: inputVal('phone_work'),
      email: inputVal('email'),
      address1: inputVal('address1'),
      address2: inputVal('address2'),
      street: inputVal('street'),
      company: inputVal('company'),
      zip: inputVal('zip'),
      storage_medium_type: fiber || '1',
      contract_type: inputVal('contract_type') || 'postpaid',
      ticket_id: inputVal('ticket_id'),
    };
  }

  /** The customers/sim_num_change form on the account page. */
  parseSimChangeForm(html: string): FmsSimChangeForm | null {
    const form = html.match(
      /<form[^>]*action=["'][^"']*sim_num_change["'][^>]*>([\s\S]*?)<\/form>/i,
    )?.[1];
    if (!form) return null;
    const read = (name: string) => {
      const tag = form.match(
        new RegExp(`<input[^>]*name=["']${name}["'][^>]*>`, 'i'),
      )?.[0];
      return tag?.match(/value=["']([^"']*)["']/i)?.[1]?.trim() ?? '';
    };
    const token = read('_token') || this.csrfFrom(html) || '';
    return {
      account_id: read('account_id'),
      old_sim_serial: read('old_sim_serial'),
      customer_id: read('customer_id'),
      internal_customer_id: read('internal_customer_id'),
      user: read('user'),
      token,
    };
  }

  private parseAddressForm(ticketId: string, html: string): FmsAddressForm {
    const detail = this.parseTicketDetail(ticketId, html);
    const canEdit = /relocat/i.test(
      `${detail.category ?? ''} ${detail.type ?? ''} ${detail.sub_category ?? ''}`,
    );
    const newForm =
      html.match(
        /<form[^>]*action=["'][^"']*post_new_installation_address["'][^>]*>([\s\S]*?)<\/form>/i,
      )?.[1] ?? '';
    const inputVal = (name: string) => {
      const tag = newForm.match(
        new RegExp(`<input[^>]*name=["']${name}["'][^>]*>`, 'i'),
      )?.[0];
      return tag?.match(/value=["']([^"']*)["']/i)?.[1] ?? '';
    };
    const countries = this.parseSelectOptions(newForm, 'country').filter(
      (opt) => opt.id && opt.id !== '0',
    );
    const atolls = this.parseSelectOptions(newForm, 'atoll').filter(
      (opt) => opt.id && opt.id !== '0',
    );
    const selectedVal = (name: string) => {
      const block = newForm.match(
        new RegExp(
          `<select[^>]*name=["']${name}["'][^>]*>([\\s\\S]*?)<\\/select>`,
          'i',
        ),
      )?.[1];
      if (!block) return inputVal(name);
      return (
        block.match(/<option[^>]*selected[^>]*value=["']([^"']*)["']/i)?.[1] ??
        block.match(/<option[^>]*value=["']([^"']*)["'][^>]*selected/i)?.[1] ??
        inputVal(name)
      );
    };
    const maldives =
      selectedVal('country') ||
      countries.find((c) => /maldiv/i.test(c.label))?.id ||
      '130';
    return {
      ticket_id: ticketId,
      can_edit: canEdit,
      account_id: inputVal('account_id') || detail.account_number || null,
      contract_type: inputVal('contract_type') || 'postpaid',
      firstname: inputVal('firstname'),
      lastname: inputVal('lastname'),
      middlename: inputVal('middlename'),
      mobile: inputVal('mobile') || detail.customer_contact || '',
      email: inputVal('email'),
      phone_home: inputVal('phone_home'),
      phone_work: inputVal('phone_work'),
      address1: detail.address_line_1 || inputVal('address1'),
      address2: detail.address_line_2 || inputVal('address2'),
      street: detail.street || inputVal('street'),
      company: inputVal('company'),
      zip: inputVal('zip'),
      country_id: maldives,
      atoll_id: selectedVal('atoll'),
      island_id: selectedVal('island'),
      atolls,
      countries: countries.length
        ? countries
        : [{ id: '130', label: 'Maldives' }],
    };
  }

  private addressCard(block: string | null): FmsAddressCard {
    const read = (label: string) =>
      block ? this.labeledValue(block, label) : null;
    return {
      name: undoublePersonName(read('Name')) || null,
      national_id: read('National ID / PP'),
      contact: read('Contact'),
      address: read('Address'),
      address_2: read('Address 2'),
      zip: read('Zip'),
      atoll: read('Atoll') || read('Island'),
      street: read('Street'),
    };
  }

  /** The account holder's card, before the installation card. */
  private customerDetailsBlock(html: string): string | null {
    const match = html.match(
      /Customer Details[\s\S]*?(?=Customer Installation Address|Installation Address Details|Ticket Details)/i,
    );
    return match?.[0] ?? null;
  }

  /** Prefer the read-only "Customer Installation Address" card over editable forms. */
  private installationAddressBlock(html: string): string | null {
    const match = html.match(
      /Customer Installation Address[\s\S]*?(?=Installation Address Details|Ticket Details|<hr|$)/i,
    );
    return match?.[0] ?? null;
  }

  private assigneeEmail(html: string): string | null {
    const block = html.match(
      /Currently Assigned to[\s\S]{0,400}?data-cfemail=["']([a-f0-9]+)["']/i,
    );
    if (block?.[1]) {
      return this.decodeCfEmail(block[1]);
    }
    const plain = this.labeledValue(html, 'Currently Assigned to');
    if (!plain || /^-\s*none/i.test(plain) || plain === '-') {
      return null;
    }
    const email = plain.split('|')[0]?.trim();
    return email?.includes('@') ? email : null;
  }

  /** Account Number is often a link to account_info/{id}, not a plain paragraph. */
  private accountNumber(html: string): string | null {
    const labelAt = html.search(/>\s*Account Number\s*<\/p>/i);
    const window = labelAt >= 0 ? html.slice(labelAt, labelAt + 800) : html;
    return window.match(/customers\/account_info\/(\d{4,12})/i)?.[1] ?? null;
  }

  private labeledValue(html: string, label: string): string | null {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(
      `>\\s*${escaped}\\s*<\\/p>[\\s\\S]*?<p[^>]*>\\s*([\\s\\S]*?)\\s*<\\/p>`,
      'i',
    );
    const m = html.match(re);
    if (!m?.[1]) return null;
    const text = this.stripHtml(m[1]).replace(/\s+/g, ' ').trim();
    return text && text !== '-' ? text : null;
  }

  private afterTitle(html: string, prefix: string): string | null {
    const re = new RegExp(
      `${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*([^<]+)`,
      'i',
    );
    const m = html.match(re);
    return m?.[1]?.trim() || null;
  }

  private namedControl(html: string, name: string): string | null {
    const re = new RegExp(`name=["']${name}["'][^>]*>([\\s\\S]*?)<\\/p>`, 'i');
    const m = html.match(re);
    return m?.[1] ? this.stripHtml(m[1]) : null;
  }

  /** Comment cells hide addresses behind Cloudflare email protection. */
  private textWithEmails(html: string): string {
    const decoded = html.replace(
      /<a[^>]*data-cfemail=["']([a-f0-9]+)["'][^>]*>[\s\S]*?<\/a>/gi,
      (_, hex: string) => this.decodeCfEmail(hex),
    );
    return this.stripHtml(decoded);
  }

  private stripHtml(value: string): string {
    return value
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&#039;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&nbsp;/g, ' ')
      .replace(/\[email&#160;protected\]/gi, '')
      .trim();
  }

  private decodeCfEmail(hex: string): string {
    const key = parseInt(hex.slice(0, 2), 16);
    let out = '';
    for (let i = 2; i < hex.length; i += 2) {
      out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
    }
    return out;
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    opts: {
      body?: URLSearchParams;
      form?: boolean;
      redirect?: RequestRedirect;
      timeoutMs?: number;
      /** Login flow owns the cookie jar — do not wait on loginInflight. */
      duringLogin?: boolean;
      /** DataTables / JSON endpoints expect XHR headers. */
      ajax?: boolean;
    } = {},
  ): Promise<{
    status: number;
    body: string;
    url: string;
    location: string | null;
  }> {
    if (!opts.duringLogin && this.loginInflight) {
      await this.loginInflight;
    }
    // Login must not take a concurrency slot — callers may already hold one
    // while awaiting re-auth (would deadlock at maxConcurrent).
    if (opts.duringLogin) {
      return this.rawRequest(method, path, opts);
    }
    return this.limited(() => this.rawRequest(method, path, opts));
  }

  private async rawRequest(
    method: 'GET' | 'POST',
    path: string,
    opts: {
      body?: URLSearchParams;
      form?: boolean;
      redirect?: RequestRedirect;
      timeoutMs?: number;
      ajax?: boolean;
    } = {},
  ): Promise<{
    status: number;
    body: string;
    url: string;
    location: string | null;
  }> {
    const url = path.startsWith('http') ? path : `${this.baseUrl}${path}`;
    const headers: Record<string, string> = {
      Accept: opts.ajax
        ? 'application/json, text/javascript, */*; q=0.01'
        : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      // Let Node decompress gzip — large FMS payloads are compressed.
      'Accept-Encoding': 'gzip, deflate, br',
      // Browser-like UA — FMS/Cloudflare was flaky with a custom bot UA.
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    };
    if (opts.ajax) {
      headers['X-Requested-With'] = 'XMLHttpRequest';
      headers.Referer = `${this.baseUrl}/tickets/tickets_assigned`;
    }
    const cookie = [...this.cookies.entries()]
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
    if (cookie) headers.Cookie = cookie;
    if (opts.form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
    }

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      opts.timeoutMs ?? this.timeoutMs,
    );
    try {
      const res = await fetch(url, {
        method,
        headers,
        body: opts.body,
        redirect: opts.redirect ?? 'manual',
        signal: controller.signal,
      });
      this.captureCookiesFromResponse(res);
      const body = await res.text();
      return {
        status: res.status,
        body,
        url: res.url,
        location: res.headers.get('location'),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private captureCookiesFromResponse(res: Response) {
    const fromHelper =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : [];
    if (fromHelper.length) {
      this.captureCookies(fromHelper);
      return;
    }
    // Node/undici sometimes only exposes a single joined header.
    const single = res.headers.get('set-cookie');
    if (single) {
      this.captureCookies(single.split(/,(?=\s*[^;=]+=)/));
    }
  }

  private captureCookies(setCookies: string[]) {
    for (const raw of setCookies) {
      const part = raw.split(';')[0];
      const eq = part.indexOf('=');
      if (eq <= 0) continue;
      const name = part.slice(0, eq).trim();
      const value = part.slice(eq + 1).trim();
      if (!name) continue;
      this.cookies.set(name, value);
    }
  }
}
