import { Injectable } from '@nestjs/common';
import { Prisma, SerialUnitStatus, StockMovementType } from '@prisma/client';
import { PrismaService } from 'src/infrastructure/config/prisma/prisma.service';
import { normalizeSerial } from './serial';
import { TechnicianStockService } from './technician-stock.service';
import {
  displayDate,
  displayDateOrBlank,
  parseDate,
  ReportColumn,
  ReportMeta,
  round2,
  splitList,
} from './report-format';

export type StockReportQuery = {
  /** Empty = all time; in_hand is always the current balance. */
  from?: string;
  to?: string;
  technician_ids?: string;
  item_ids?: string;
  type?: string;
  status?: string;
  search?: string;
};

export type StockSummaryRow = {
  technician_user_id: string;
  technician_name: string;
  item_id: string;
  item_code: string;
  item_name: string;
  uom: string;
  serialized: boolean;
  issued: number;
  handed_out: number;
  taken_back: number;
  consumed: number;
  returned_good: number;
  returned_faulty: number;
  in_hand: number;
  last_issued_at: Date | null;
  last_used_at: Date | null;
  last_returned_at: Date | null;
};

export type StockMovementRow = {
  id: string;
  created_at: Date;
  batch_id: string;
  type: 'Issue' | 'Return' | 'Remove';
  technician_user_id: string;
  technician_name: string;
  /** Issue: who handed it over; return: who received it. "Store" when not a supervisor. */
  counterparty_name: string;
  item_code: string;
  item_name: string;
  quantity: number;
  uom: string;
  serial_number: string | null;
  condition: 'Good' | 'Faulty' | null;
  reference: string | null;
  notes: string | null;
  performed_by_name: string;
};

export type StockLogKind = 'STORE_ISSUE' | 'HANDOUT' | 'ALREADY_HELD' | 'TAKE_BACK' | 'STORE_RETURN' | 'REMOVED';

export const STOCK_LOG_LABEL: Record<StockLogKind, string> = {
  STORE_ISSUE: 'Issued by store',
  HANDOUT: 'Handed to technician',
  ALREADY_HELD: 'Already held',
  TAKE_BACK: 'Taken back by supervisor',
  STORE_RETURN: 'Returned to store',
  REMOVED: 'Removed',
};

export type StockLogLine = {
  item_code: string;
  item_name: string;
  uom: string;
  quantity: number;
  serials: string[];
  faulty: number;
};

/** One slip: everything that changed hands together, and the request it answered. */
export type StockLogEntry = {
  batch_id: string;
  at: Date;
  kind: StockLogKind;
  kind_label: string;
  from_name: string;
  to_name: string;
  performed_by_name: string;
  reference: string | null;
  notes: string | null;
  lines: StockLogLine[];
  request: {
    id: string;
    requested_by_name: string;
    requested_at: Date;
    notes: string | null;
    lines: { item_name: string; quantity: number; uom: string }[];
  } | null;
};

/** Export: one row per item on a slip. */
type StockLogExportRow = Omit<StockLogEntry, 'lines'> & StockLogLine;

const MAX_ROWS = 10_000;
const MAX_SERIALS = 2_000;

const SUMMARY_COLUMNS: ReportColumn<StockSummaryRow>[] = [
  { header: 'Holder', value: (row) => row.technician_name },
  { header: 'Item code', value: (row) => row.item_code },
  { header: 'Item', value: (row) => row.item_name },
  { header: 'UOM', value: (row) => row.uom },
  { header: 'Received', value: (row) => row.issued },
  { header: 'Handed to technicians', value: (row) => row.handed_out },
  { header: 'Taken back from technicians', value: (row) => row.taken_back },
  { header: 'Consumed on tickets', value: (row) => row.consumed },
  { header: 'Returned (good)', value: (row) => row.returned_good },
  { header: 'Returned (faulty)', value: (row) => row.returned_faulty },
  { header: 'In hand now', value: (row) => row.in_hand },
  { header: 'Last issued (date / time)', value: (row) => displayDateOrBlank(row.last_issued_at) },
  { header: 'Last used on a ticket (date / time)', value: (row) => displayDateOrBlank(row.last_used_at) },
  { header: 'Last returned (date / time)', value: (row) => displayDateOrBlank(row.last_returned_at) },
];

const MOVEMENT_COLUMNS: ReportColumn<StockMovementRow>[] = [
  { header: 'Date / time', value: (row) => displayDate(row.created_at) },
  { header: 'Type', value: (row) => row.type },
  { header: 'Holder', value: (row) => row.technician_name },
  { header: 'From / to', value: (row) => row.counterparty_name },
  { header: 'Item code', value: (row) => row.item_code },
  { header: 'Item', value: (row) => row.item_name },
  { header: 'Quantity', value: (row) => row.quantity },
  { header: 'UOM', value: (row) => row.uom },
  { header: 'Serial number', value: (row) => row.serial_number },
  { header: 'Condition', value: (row) => row.condition },
  { header: 'Reference', value: (row) => row.reference },
  { header: 'Notes', value: (row) => row.notes },
  { header: 'Recorded by', value: (row) => row.performed_by_name },
];

const LOG_COLUMNS: ReportColumn<StockLogExportRow>[] = [
  { header: 'Date / time', value: (row) => displayDate(row.at) },
  { header: 'Action', value: (row) => row.kind_label },
  { header: 'From', value: (row) => row.from_name },
  { header: 'To', value: (row) => row.to_name },
  { header: 'Item code', value: (row) => row.item_code },
  { header: 'Item', value: (row) => row.item_name },
  { header: 'Quantity', value: (row) => row.quantity },
  { header: 'UOM', value: (row) => row.uom },
  { header: 'Faulty', value: (row) => row.faulty || null },
  { header: 'Serial numbers', value: (row) => row.serials.join(', ') },
  { header: 'Requested by', value: (row) => row.request?.requested_by_name ?? null },
  { header: 'Requested (date / time)', value: (row) => (row.request ? displayDate(row.request.requested_at) : null) },
  { header: 'Request note', value: (row) => row.request?.notes ?? null },
  { header: 'Recorded by', value: (row) => row.performed_by_name },
  { header: 'Reference', value: (row) => row.reference },
  { header: 'Notes', value: (row) => row.notes },
];

function logKind(type: StockMovementType, counterparty: string | null, batchId = ''): StockLogKind {
  if (type === 'REMOVE') return 'REMOVED';
  if (type === 'ISSUE' && !counterparty && batchId.startsWith('hld:')) return 'ALREADY_HELD';
  if (type === 'ISSUE') return counterparty ? 'HANDOUT' : 'STORE_ISSUE';
  return counterparty ? 'TAKE_BACK' : 'STORE_RETURN';
}

/** A store serial deletion is stored as quantity 0 so nobody's balance moves. Show it as one unit. */
function shownQuantity(type: StockMovementType, quantity: number) {
  return type === 'REMOVE' && quantity === 0 ? 1 : quantity;
}

@Injectable()
export class StockReportService {
  readonly summaryColumns = SUMMARY_COLUMNS;
  readonly movementColumns = MOVEMENT_COLUMNS;
  readonly logColumns = LOG_COLUMNS;

  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: TechnicianStockService,
  ) {}

  async summary(query: StockReportQuery) {
    const technicianIds = splitList(query.technician_ids);
    const itemIds = splitList(query.item_ids);
    const from = parseDate(query.from);
    const to = parseDate(query.to, true);
    const [period, current] = await Promise.all([
      from || to ? this.stock.totals({ technicianIds, itemIds, from, to }) : null,
      this.stock.totals({ technicianIds, itemIds }),
    ]);
    const balances = new Map(current.map((entry) => [`${entry.technician_user_id}|${entry.item_id}`, entry]));
    const figures = new Map((period ?? current).map((entry) => [`${entry.technician_user_id}|${entry.item_id}`, entry]));
    const keys = [...new Set([...balances.keys(), ...figures.keys()])];

    const [names, items] = await Promise.all([
      this.userNames(keys.map((key) => key.split('|')[0])),
      this.prisma.inventoryItem.findMany({
        where: { id: { in: [...new Set(keys.map((key) => key.split('|')[1]))] } },
        select: { id: true, code: true, name: true, consumption_uom: true, serialized: true },
      }),
    ]);
    const itemById = new Map(items.map((item) => [item.id, item]));

    const rows: StockSummaryRow[] = keys
      .map((key) => {
        const [technicianId, itemId] = key.split('|');
        const item = itemById.get(itemId);
        const shown = figures.get(key);
        return {
          technician_user_id: technicianId,
          technician_name: names.get(technicianId) ?? 'Unknown user',
          item_id: itemId,
          item_code: item?.code ?? '',
          item_name: item?.name ?? 'Unknown item',
          uom: item?.consumption_uom ?? '',
          serialized: Boolean(item?.serialized),
          issued: shown?.issued ?? 0,
          handed_out: shown?.handed_out ?? 0,
          taken_back: shown?.taken_back ?? 0,
          consumed: shown?.consumed ?? 0,
          returned_good: shown?.returned_good ?? 0,
          returned_faulty: shown?.returned_faulty ?? 0,
          in_hand: balances.get(key)?.in_hand ?? 0,
          last_issued_at: shown?.last_issued_at ?? null,
          last_used_at: shown?.last_used_at ?? null,
          last_returned_at: shown?.last_returned_at ?? null,
        };
      })
      .filter(
        (row) =>
          row.issued ||
          row.handed_out ||
          row.taken_back ||
          row.consumed ||
          row.returned_good ||
          row.returned_faulty ||
          row.in_hand,
      )
      .sort(
        (a, b) =>
          a.technician_name.localeCompare(b.technician_name) || a.item_name.localeCompare(b.item_name),
      );

    const byItem = new Map<
      string,
      Omit<
        StockSummaryRow,
        | 'technician_user_id'
        | 'technician_name'
        | 'handed_out'
        | 'taken_back'
        | 'last_issued_at'
        | 'last_used_at'
        | 'last_returned_at'
      > & { technicians: number }
    >();
    for (const row of rows) {
      const entry = byItem.get(row.item_id) ?? {
        item_id: row.item_id,
        item_code: row.item_code,
        item_name: row.item_name,
        uom: row.uom,
        serialized: row.serialized,
        issued: 0,
        consumed: 0,
        returned_good: 0,
        returned_faulty: 0,
        in_hand: 0,
        technicians: 0,
      };
      // Hand-outs reappear as a technician's "issued" and take-backs as their "returned",
      // so netting them leaves only what left / came back to the store.
      entry.issued = round2(entry.issued + row.issued - row.handed_out);
      entry.consumed = round2(entry.consumed + row.consumed);
      entry.returned_good = round2(entry.returned_good + row.returned_good - row.taken_back);
      entry.returned_faulty = round2(entry.returned_faulty + row.returned_faulty);
      entry.in_hand = round2(entry.in_hand + row.in_hand);
      if (row.in_hand > 0) entry.technicians += 1;
      byItem.set(row.item_id, entry);
    }

    return {
      period: { from, to },
      rows,
      by_item: [...byItem.values()].sort((a, b) => a.item_name.localeCompare(b.item_name)),
      totals: {
        technicians: new Set(rows.map((row) => row.technician_user_id)).size,
        technicians_holding: new Set(rows.filter((row) => row.in_hand > 0).map((row) => row.technician_user_id)).size,
        items: byItem.size,
        overdrawn: rows.filter((row) => row.in_hand < 0).length,
      },
    };
  }

  async movements(query: StockReportQuery): Promise<StockMovementRow[]> {
    const where: Prisma.TechnicianStockMovementWhereInput[] = [];
    const from = parseDate(query.from);
    const to = parseDate(query.to, true);
    if (from || to) where.push({ created_at: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } });
    const technicianIds = splitList(query.technician_ids);
    if (technicianIds.length) {
      where.push({
        OR: [{ technician_user_id: { in: technicianIds } }, { counterparty_user_id: { in: technicianIds } }],
      });
    }
    const itemIds = splitList(query.item_ids);
    if (itemIds.length) where.push({ item_id: { in: itemIds } });
    const type = query.type?.trim().toUpperCase();
    if (type === 'ISSUE' || type === 'RETURN' || type === 'REMOVE') where.push({ type: type as StockMovementType });
    const search = query.search?.trim();
    if (search) {
      where.push({
        OR: [
          { serial_number: { contains: normalizeSerial(search) ?? search, mode: 'insensitive' } },
          { reference: { contains: search, mode: 'insensitive' } },
          { item_name: { contains: search, mode: 'insensitive' } },
        ],
      });
    }
    const movements = await this.prisma.technicianStockMovement.findMany({
      where: { AND: where },
      orderBy: { created_at: 'desc' },
      take: MAX_ROWS,
      include: { item: { select: { code: true } } },
    });
    const names = await this.userNames(
      movements.flatMap((movement) => [
        movement.technician_user_id,
        movement.performed_by_user_id,
        movement.counterparty_user_id ?? '',
      ]),
    );
    return movements.map((movement) => ({
      id: movement.id,
      created_at: movement.created_at,
      batch_id: movement.batch_id,
      type: movement.type === 'ISSUE' ? 'Issue' : movement.type === 'REMOVE' ? 'Remove' : 'Return',
      technician_user_id: movement.technician_user_id,
      technician_name: names.get(movement.technician_user_id) ?? 'Unknown user',
      counterparty_name: movement.batch_id.startsWith('hld:')
        ? 'Already held'
        : movement.counterparty_user_id
          ? names.get(movement.counterparty_user_id) ?? 'Unknown user'
          : 'Store',
      item_code: movement.item.code,
      item_name: movement.item_name,
      quantity: shownQuantity(movement.type, Number(movement.quantity)),
      uom: movement.uom,
      serial_number: movement.serial_number,
      condition: movement.condition === 'FAULTY' ? 'Faulty' : movement.condition === 'GOOD' ? 'Good' : null,
      reference: movement.reference,
      notes: movement.notes,
      performed_by_name: names.get(movement.performed_by_user_id) ?? 'Unknown user',
    }));
  }

  /**
   * Who gave what to whom, one entry per slip, newest first, with the supervisor
   * request it fulfilled. `type` filters by StockLogKind.
   */
  async log(query: StockReportQuery): Promise<StockLogEntry[]> {
    const where: Prisma.TechnicianStockMovementWhereInput[] = [];
    const from = parseDate(query.from);
    const to = parseDate(query.to, true);
    if (from || to) where.push({ created_at: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } });
    const holderIds = splitList(query.technician_ids);
    if (holderIds.length) {
      where.push({ OR: [{ technician_user_id: { in: holderIds } }, { counterparty_user_id: { in: holderIds } }] });
    }
    const itemIds = splitList(query.item_ids);
    if (itemIds.length) where.push({ item_id: { in: itemIds } });
    const kind = query.type?.trim().toUpperCase() as StockLogKind | undefined;
    if (kind === 'REMOVED') {
      where.push({ type: 'REMOVE' });
    } else if (kind === 'ALREADY_HELD') {
      where.push({ type: 'ISSUE', counterparty_user_id: null, batch_id: { startsWith: 'hld:' } });
    } else if (kind === 'STORE_ISSUE') {
      where.push({ type: 'ISSUE', counterparty_user_id: null, NOT: { batch_id: { startsWith: 'hld:' } } });
    } else if (kind && kind in STOCK_LOG_LABEL) {
      where.push({
        type: kind === 'HANDOUT' ? 'ISSUE' : 'RETURN',
        counterparty_user_id: kind === 'STORE_RETURN' ? null : { not: null },
      });
    }
    const search = query.search?.trim();
    if (search) {
      where.push({
        OR: [
          { serial_number: { contains: normalizeSerial(search) ?? search, mode: 'insensitive' } },
          { reference: { contains: search, mode: 'insensitive' } },
          { item_name: { contains: search, mode: 'insensitive' } },
        ],
      });
    }

    const movements = await this.prisma.technicianStockMovement.findMany({
      where: { AND: where },
      orderBy: [{ created_at: 'desc' }, { item_name: 'asc' }],
      take: MAX_ROWS,
      include: { item: { select: { code: true } } },
    });
    const batchIds = [...new Set(movements.map((movement) => movement.batch_id))];
    const requests = batchIds.length
      ? await this.prisma.stockRequest.findMany({ where: { fulfilled_batch_id: { in: batchIds } } })
      : [];
    const names = await this.userNames([
      ...movements.flatMap((movement) => [
        movement.technician_user_id,
        movement.performed_by_user_id,
        movement.counterparty_user_id ?? '',
      ]),
      ...requests.map((request) => request.requested_by_user_id),
    ]);
    const nameOf = (id: string | null) => (id ? names.get(id) ?? 'Unknown user' : 'Store');
    const requestByBatch = new Map(requests.map((request) => [request.fulfilled_batch_id, request]));

    const entries = new Map<string, StockLogEntry>();
    for (const movement of movements) {
      let entry = entries.get(movement.batch_id);
      if (!entry) {
        const kindOf = logKind(movement.type, movement.counterparty_user_id, movement.batch_id);
        const holder = nameOf(movement.technician_user_id);
        const other = kindOf === 'ALREADY_HELD' ? 'Already held' : nameOf(movement.counterparty_user_id);
        const request = requestByBatch.get(movement.batch_id);
        const storeDeletion = movement.type === 'REMOVE' && Number(movement.quantity) === 0;
        entry = {
          batch_id: movement.batch_id,
          at: movement.created_at,
          kind: kindOf,
          kind_label: STOCK_LOG_LABEL[kindOf],
          from_name: movement.type === 'REMOVE' ? (storeDeletion ? 'Store' : holder) : movement.type === 'ISSUE' ? other : holder,
          to_name: movement.type === 'REMOVE' ? 'Removed' : movement.type === 'ISSUE' ? holder : other,
          performed_by_name: nameOf(movement.performed_by_user_id),
          reference: movement.reference,
          notes: movement.notes,
          lines: [],
          request: request
            ? {
                id: request.id,
                requested_by_name: nameOf(request.requested_by_user_id),
                requested_at: request.created_at,
                notes: request.notes,
                lines: (request.lines as { item_name: string; quantity: number; uom: string }[]).map((line) => ({
                  item_name: line.item_name,
                  quantity: Number(line.quantity),
                  uom: line.uom,
                })),
              }
            : null,
        };
        entries.set(movement.batch_id, entry);
      }
      let line = entry.lines.find((existing) => existing.item_code === movement.item.code);
      if (!line) {
        line = {
          item_code: movement.item.code,
          item_name: movement.item_name,
          uom: movement.uom,
          quantity: 0,
          serials: [],
          faulty: 0,
        };
        entry.lines.push(line);
      }
      const quantity = shownQuantity(movement.type, Number(movement.quantity));
      line.quantity = round2(line.quantity + quantity);
      if (movement.condition === 'FAULTY') line.faulty = round2(line.faulty + quantity);
      if (movement.serial_number) line.serials.push(movement.serial_number);
    }
    for (const entry of entries.values()) entry.lines.forEach((line) => line.serials.sort());
    return [...entries.values()];
  }

  logRows(entries: StockLogEntry[]): StockLogExportRow[] {
    return entries.flatMap(({ lines, ...entry }) => lines.map((line) => ({ ...entry, ...line })));
  }

  /** Where every serialized unit is: with whom, or on which SR it was installed. */
  async serials(query: StockReportQuery) {
    const where: Prisma.SerialUnitWhereInput[] = [];
    const search = query.search?.trim();
    if (search) where.push({ serial_number: { contains: normalizeSerial(search) ?? search, mode: 'insensitive' } });
    const status = query.status?.trim().toUpperCase();
    if (status && status in SerialUnitStatus) where.push({ status: status as SerialUnitStatus });
    const technicianIds = splitList(query.technician_ids);
    if (technicianIds.length) where.push({ technician_user_id: { in: technicianIds } });
    const itemIds = splitList(query.item_ids);
    if (itemIds.length) where.push({ item_id: { in: itemIds } });

    const units = await this.prisma.serialUnit.findMany({
      where: { AND: where },
      orderBy: { updated_at: 'desc' },
      take: MAX_SERIALS,
      include: { item: { select: { code: true, name: true } } },
    });
    const consumptionIds = units.map((unit) => unit.consumption_id).filter((id): id is string => Boolean(id));
    const [consumptions, lastIssue] = await Promise.all([
      this.prisma.ticketInventoryConsumption.findMany({
        where: { id: { in: consumptionIds } },
        select: { id: true, crm_ticket_id: true, sr_number: true, technician_user_id: true, posted_at: true },
      }),
      this.prisma.technicianStockMovement.findMany({
        where: { type: 'ISSUE', serial_number: { in: units.map((unit) => unit.serial_number) } },
        orderBy: { created_at: 'desc' },
        distinct: ['serial_number'],
        select: { serial_number: true, technician_user_id: true },
      }),
    ]);
    const consumptionById = new Map(consumptions.map((line) => [line.id, line]));
    const issuedTo = new Map(lastIssue.map((movement) => [movement.serial_number, movement.technician_user_id]));
    const names = await this.userNames([
      ...units.map((unit) => unit.technician_user_id ?? ''),
      ...consumptions.map((line) => line.technician_user_id),
      ...lastIssue.map((movement) => movement.technician_user_id),
    ]);
    return units.map((unit) => {
      const consumption = unit.consumption_id ? consumptionById.get(unit.consumption_id) : undefined;
      const lastHolder = issuedTo.get(unit.serial_number);
      return {
        serial_number: unit.serial_number,
        item_id: unit.item_id,
        item_code: unit.item.code,
        item_name: unit.item.name,
        status: unit.status,
        technician_user_id: unit.technician_user_id,
        technician_name: unit.technician_user_id ? names.get(unit.technician_user_id) ?? 'Unknown user' : null,
        last_issued_to: lastHolder ? names.get(lastHolder) ?? 'Unknown user' : null,
        crm_ticket_id: consumption?.crm_ticket_id ?? null,
        sr_number: consumption?.sr_number ?? null,
        installed_at: consumption?.posted_at ?? null,
        issued_at: unit.issued_at,
        updated_at: unit.updated_at,
      };
    });
  }

  /** Title, period, filters and generation time printed above an exported table. */
  async exportMeta(title: string, query: StockReportQuery, periodNote: string): Promise<ReportMeta> {
    const from = parseDate(query.from);
    const to = parseDate(query.to, true);
    const technicianIds = splitList(query.technician_ids);
    const itemIds = splitList(query.item_ids);
    const [names, items] = await Promise.all([
      this.userNames(technicianIds),
      itemIds.length
        ? this.prisma.inventoryItem.findMany({ where: { id: { in: itemIds } }, select: { name: true } })
        : Promise.resolve([]),
    ]);
    const period =
      from || to
        ? `${from ? displayDate(from).slice(0, 10) : 'Beginning'} to ${to ? displayDate(to).slice(0, 10) : 'today'}`
        : 'All time';
    return [
      ['Report', title],
      ['Period', `${period} (${periodNote})`],
      ['Technicians', technicianIds.length ? [...names.values()].join(', ') : 'All technicians'],
      ['Items', items.length ? items.map((item) => item.name).join(', ') : 'All items'],
      ['Generated', `${displayDate(new Date())} (Maldives time)`],
    ];
  }

  private async userNames(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return new Map();
    const users = await this.prisma.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, name: true, email: true },
    });
    return new Map(users.map((user) => [user.id, user.name?.trim() || user.email]));
  }
}
