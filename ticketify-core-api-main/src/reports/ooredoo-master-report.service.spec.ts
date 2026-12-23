import { FmsTicketSummary } from 'src/infrastructure/ooredoo-fms/ooredoo-fms.types';
import {
  matchesOoredoo,
  OoredooMasterReportService,
  toOoredooMasterRow,
} from './ooredoo-master-report.service';

const summary: FmsTicketSummary = {
  id: '178582',
  queue: "MediaNet Male'",
  status: 'Open',
  assignee_email: 'mohamed.hanoo@medianet.com.mv',
  account_number: '40108549',
  serial_number: null,
  customer_name: null,
  description: 'Survey Pending',
  created_at: '2026-12-01 09:00:00',
  updated_at: '2026-12-03 15:00:00',
  category: 'Installation | Change',
  sub_category: 'Survey Pending',
};

describe('Ooredoo master report rows', () => {
  it('maps a list ticket without opening the ticket page', () => {
    const row = toOoredooMasterRow(summary);
    expect(row.ticket_no).toBe('178582');
    expect(row.user_id).toBe('40108549');
    expect(row.team_name).toBe("MediaNet Male'");
    expect(row.ticket_type).toBe('Installation | Change');
    expect(row.description).toBe('Survey Pending');
    expect(row.current_assignee).toBe('mohamed.hanoo@medianet.com.mv');
    expect(row.open_aging).toBe('2026-12-01 09:00:00');
    expect(row.closed_aging).toBe('');
    expect(row.closure_date).toBe('');
  });

  it('counts closed aging from the list update time', () => {
    const row = toOoredooMasterRow({
      ...summary,
      status: 'Fault Resolved',
    });
    expect(row.closure_date).toBe('2026-12-03 15:00:00');
    expect(row.closed_aging).toBe('2');
  });

  it('keeps Malé separate from Hulhumalé and matches installation', () => {
    const row = toOoredooMasterRow(summary);
    expect(matchesOoredoo(row, { location: 'male', type: 'installation' })).toBe(
      true,
    );
    expect(matchesOoredoo(row, { location: 'hulhumale' })).toBe(false);
    expect(matchesOoredoo(row, { type: 'fault' })).toBe(false);
  });

  it('loads the date range from the FMS ticket list', async () => {
    const fms = {
      enabled: () => true,
      listAssignedSummaries: jest.fn().mockResolvedValue([
        summary,
        {
          ...summary,
          id: '170001',
          created_at: '2026-11-01 09:00:00',
        },
      ]),
      getTicket: jest.fn(),
    };
    const service = new OoredooMasterReportService(fms as never);
    const rows = await service.list({
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].ticket_no).toBe('178582');
    expect(fms.getTicket).not.toHaveBeenCalled();
  });
});
