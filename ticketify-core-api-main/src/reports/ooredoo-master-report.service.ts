import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { FmsTicketSummary } from 'src/infrastructure/ooredoo-fms/ooredoo-fms.types';
import { OoredooFmsClient } from 'src/infrastructure/ooredoo-fms/ooredoo-fms.client';

/** Ooredoo master-report row, built from the FMS ticket list. */
export type OoredooMasterRow = {
  open_aging: string;
  closed_aging: string;
  status: string;
  priority: string;
  team_name: string;
  ticket_type: string;
  current_assignee: string;
  user_id: string;
  ticket_no: string;
  customer_name: string;
  description: string;
  address: string;
  atoll: string;
  island: string;
  email: string;
  mobile: string;
  serial_number: string;
  closure_date: string;
  closing_comment: string;
};

@Injectable()
export class OoredooMasterReportService {
  constructor(private readonly fms: OoredooFmsClient) {}

  async list(query: {
    startDate?: string;
    endDate?: string;
    location?: string;
    type?: string;
    ticketNo?: string;
  }): Promise<OoredooMasterRow[]> {
    if (!this.fms.enabled()) {
      throw new ServiceUnavailableException('Ooredoo FMS is not configured');
    }
    const range = dateRange(query.startDate, query.endDate);
    const summaries = await this.fms.listAssignedSummaries();
    const matched = summaries.filter((ticket) => {
      const created = dayStamp(ticket.created_at);
      return Boolean(created && created >= range.start && created <= range.end);
    });
    return matched
      .map((summary) => toOoredooMasterRow(summary))
      .filter((row) => matchesOoredoo(row, query))
      .sort((a, b) => b.open_aging.localeCompare(a.open_aging));
  }

  toExcel(rows: OoredooMasterRow[]): string {
    const headers = [
      'Created',
      'Closed Aging',
      'Account',
      'Ticket',
      'Description',
      'Status',
      'Queue',
      'Category',
      'Assignee',
      'Closure Date',
    ];
    const header = headers.map((cell) => excelCell(cell)).join('');
    const body = rows
      .map((row) => {
        const values = [
          row.open_aging,
          row.closed_aging,
          row.user_id,
          row.ticket_no,
          row.description,
          row.status,
          row.team_name,
          row.ticket_type,
          row.current_assignee,
          row.closure_date,
        ];
        return `<Row>${values.map((value) => excelCell(value)).join('')}</Row>`;
      })
      .join('');
    return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
<Worksheet ss:Name="Ooredoo report">
<Table>
<Row>${header}</Row>
${body}
</Table>
</Worksheet>
</Workbook>`;
  }
}

export function toOoredooMasterRow(summary: FmsTicketSummary): OoredooMasterRow {
  const status = text(summary.status);
  const created = text(summary.created_at);
  const closed = isClosedStatus(status);
  const closure = closed ? text(summary.updated_at) : '';
  return {
    open_aging: created,
    closed_aging: closed ? agingDays(created, closure) : '',
    status,
    priority: '',
    team_name: text(summary.queue),
    ticket_type: text(summary.category),
    current_assignee: text(summary.assignee_email),
    user_id: text(summary.account_number),
    ticket_no: text(summary.id),
    customer_name: '',
    description: text(summary.sub_category || summary.description),
    address: '',
    atoll: '',
    island: '',
    email: '',
    mobile: '',
    serial_number: '',
    closure_date: closure,
    closing_comment: '',
  };
}

export function matchesOoredoo(
  row: OoredooMasterRow,
  query: { location?: string; type?: string; ticketNo?: string },
): boolean {
  const ticketNo = query.ticketNo?.trim().toLowerCase();
  if (ticketNo && !row.ticket_no.toLowerCase().includes(ticketNo)) {
    return false;
  }
  const location = query.location?.trim().toLowerCase();
  if (location && location !== 'all') {
    const queue = row.team_name.toLowerCase();
    if (location === 'male') {
      if (
        !queue.includes('male') ||
        queue.includes('hulhumale') ||
        queue.includes('hulhumalé')
      ) {
        return false;
      }
    }
    if (
      location === 'hulhumale' &&
      !queue.includes('hulhumale') &&
      !queue.includes('hulhumalé')
    ) {
      return false;
    }
    if (location === 'feydhoo' && !queue.includes('feydhoo')) {
      return false;
    }
  }
  const type = query.type?.trim().toLowerCase();
  if (!type || type === 'all') return true;
  if (type === 'closed') return isClosedStatus(row.status);
  const category = `${row.ticket_type} ${row.description}`.toLowerCase();
  if (type === 'fault') return category.includes('fault') || category.includes('los');
  if (type === 'installation') return category.includes('install');
  if (type === 'relocation') return category.includes('relocat');
  return true;
}

function dateRange(startDate?: string, endDate?: string) {
  const start = dayStamp(startDate);
  const end = dayStamp(endDate);
  if (!start || !end) {
    throw new BadRequestException('Start date and end date are required');
  }
  if (start > end) {
    throw new BadRequestException('Start date must be before the end date');
  }
  return { start, end };
}

function dayStamp(value?: string | null): string | null {
  const match = value?.match(/^(\d{4}-\d{2}-\d{2})/);
  return match?.[1] ?? null;
}

function isClosedStatus(status: string): boolean {
  return /fault\s*resolved|cancelled|canceled|closed|\bclose\b/i.test(status);
}

function agingDays(created: string, closed: string): string {
  const start = Date.parse(created.replace(' ', 'T'));
  const end = Date.parse(closed.replace(' ', 'T'));
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return '';
  return String(Math.round((end - start) / 86_400_000));
}

function text(value: unknown): string {
  if (value == null) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function excelCell(value: string): string {
  return `<Cell><Data ss:Type="String">${escapeXml(value)}</Data></Cell>`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
