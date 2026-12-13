import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CrmApiClient } from 'src/infrastructure/crm/crm-api.client';
import { OoredooFmsClient } from 'src/infrastructure/ooredoo-fms/ooredoo-fms.client';

export type DirectoryOption = {
  id: string;
  label: string;
  email?: string | null;
};

export type LinkedCrmUser = DirectoryOption & {
  team_id: string | null;
  team_label: string | null;
};

/** CRM / FMS staff directories for admin user create dropdowns. */
@Injectable()
export class AdminDirectoryService {
  constructor(
    private readonly crm: CrmApiClient,
    private readonly fms: OoredooFmsClient,
  ) {}

  async crmTeams(): Promise<{ items: DirectoryOption[] }> {
    const items: DirectoryOption[] = [];
    for (let page = 1; page <= 20; page++) {
      const res = await this.crm.listTeams(page, 50);
      if (!res.ok) {
        throw new ServiceUnavailableException(
          `CRM teams failed (HTTP ${res.status})`,
        );
      }
      const batch = res.data?.content ?? [];
      for (const team of batch) {
        if (!team?.id) continue;
        items.push({
          id: String(team.id),
          label: String(team.name ?? team.id).trim() || String(team.id),
        });
      }
      if (batch.length < 50) break;
    }
    items.sort((a, b) => a.label.localeCompare(b.label));
    return { items };
  }

  async crmUsers(teamId: string): Promise<{ items: DirectoryOption[] }> {
    if (!teamId?.trim()) {
      throw new BadRequestException('Choose a CRM team');
    }
    const items: DirectoryOption[] = [];
    for (let page = 1; page <= 20; page++) {
      const res = await this.crm.listTeamUsers(teamId.trim(), page, 100);
      if (!res.ok) {
        throw new ServiceUnavailableException(
          `CRM team users failed (HTTP ${res.status})`,
        );
      }
      const batch = res.data?.content ?? [];
      for (const user of batch) {
        if (!user?.id) continue;
        const name = [user.first_name, user.last_name]
          .filter(Boolean)
          .join(' ')
          .trim();
        const email =
          typeof (user as { email?: string }).email === 'string'
            ? String((user as { email?: string }).email).trim()
            : '';
        items.push({
          id: String(user.id),
          label: name || email || String(user.id),
          email: email || null,
        });
      }
      if (batch.length < 100) break;
    }
    items.sort((a, b) => a.label.localeCompare(b.label));
    return { items };
  }

  /** The CRM person and FMS person already stored on an account, with names. */
  async linkedAccount(
    crmUserId?: string,
    fmsUserId?: string,
  ): Promise<{ crm: LinkedCrmUser | null; fms: DirectoryOption | null }> {
    const crmId = crmUserId?.trim() ?? '';
    const fmsId = fmsUserId?.trim() ?? '';
    const [crm, fms] = await Promise.all([
      crmId && !crmId.startsWith('ooredoo-') ? this.crmAccount(crmId) : null,
      fmsId ? this.fmsAccount(fmsId) : null,
    ]);
    return { crm, fms };
  }

  private async crmAccount(id: string): Promise<LinkedCrmUser | null> {
    if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) return null;
    const res = await this.crm.request<{
      id?: string;
      first_name?: string;
      last_name?: string;
      email_address?: string;
      teams?: { id?: string; name?: string }[];
    }>('GET', `/users/${encodeURIComponent(id)}`);
    if (!res.ok || !res.data?.id) return null;
    const name = [res.data.first_name, res.data.last_name]
      .filter(Boolean)
      .join(' ')
      .trim();
    const team = res.data.teams?.find((item) => item?.id);
    return {
      id: String(res.data.id),
      label: name || res.data.email_address || String(res.data.id),
      email: res.data.email_address ?? null,
      team_id: team?.id ? String(team.id) : null,
      team_label: team?.name?.trim() || null,
    };
  }

  private async fmsAccount(id: string): Promise<DirectoryOption | null> {
    if (!/^\d{1,12}$/.test(id)) return null;
    try {
      const { items } = await this.fmsUsers();
      const found = items.find((item) => item.id === id);
      if (found) return found;
    } catch {
      // The Assign-to-User list can miss someone who is already linked.
    }
    return { id, label: `FMS user ${id}`, email: null };
  }

  async fmsUsers(): Promise<{ items: DirectoryOption[] }> {
    if (!this.fms.enabled()) {
      throw new ServiceUnavailableException(
        'Ooredoo FMS is not enabled (set OOREDOO_FMS_ENABLED=true)',
      );
    }
    const assignees = await this.fms.listDirectoryAssignees();
    const items = assignees
      .map((row) => ({
        id: String(row.id),
        label: row.email?.trim() || `FMS user ${row.id}`,
        email: row.email?.trim() || null,
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
    return { items };
  }
}
