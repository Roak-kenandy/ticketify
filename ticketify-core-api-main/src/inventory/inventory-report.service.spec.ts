import { InventoryReportService } from './inventory-report.service';

function line(overrides: Record<string, unknown> = {}) {
  return {
    id: 'line-1',
    posted_at: new Date('2026-12-23T05:58:00.000Z'),
    crm_ticket_id: '176863',
    sr_number: '06442516',
    technician_user_id: 'tech-1',
    department: 'Medianet',
    item_id: 'item-1',
    item_name: '2core Cable Roll 1 meter',
    quantity: 5,
    uom: 'Meter',
    serial_number: null,
    service_type: "MediaNet Male'",
    area: 'MALE',
    customer_name: 'Customer',
    remarks: null,
    status: 'POSTED',
    stock_tracked: true,
    item: { code: 'CABLE_2CORE' },
    adjustments: [],
    ...overrides,
  };
}

function setup(lines: unknown[]) {
  const prisma = {
    ticketInventoryConsumption: {
      findMany: jest.fn().mockResolvedValue(lines),
    },
    user: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'tech-1', name: 'Hussain Akram', email: 'hussain@example.com' },
      ]),
    },
    provisioningTransaction: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const crm = {
    getServiceRequest: jest.fn(),
    request: jest.fn(),
  };
  const fms = {
    getTicket: jest.fn(),
  };
  const service = new InventoryReportService(
    prisma as never,
    crm as never,
    fms as never,
  );
  return { service, crm, fms };
}

describe('InventoryReportService', () => {
  it('shows the FMS ticket id and Ooredoo account number', async () => {
    const { service, fms, crm } = setup([line()]);
    fms.getTicket.mockResolvedValue({ account_number: 'ACC-9001' });

    const [row] = await service.list({});

    expect(row.sr_number).toBe('176863');
    expect(row.customer_id).toBe('ACC-9001');
    expect(fms.getTicket).toHaveBeenCalledWith('176863');
    expect(crm.getServiceRequest).not.toHaveBeenCalled();
  });

  it('keeps the Medianet SR and uses the CRM customer code', async () => {
    const { service, crm, fms } = setup([
      line({
        crm_ticket_id: 'f0f94591-638e-4ec7-8bb0-8b10a03a5a98',
        sr_number: 'S42598',
        department: "Male' Access Network",
      }),
    ]);
    crm.getServiceRequest.mockResolvedValue({
      ok: true,
      data: { contact: { id: 'contact-1', code: '7467003216078424' } },
    });

    const [row] = await service.list({});

    expect(row.sr_number).toBe('S42598');
    expect(row.customer_id).toBe('7467003216078424');
    expect(fms.getTicket).not.toHaveBeenCalled();
  });

  it('exports Customer ID next to the SR', async () => {
    const { service, fms } = setup([line()]);
    fms.getTicket.mockResolvedValue({ account_number: 'ACC-9001' });
    const rows = await service.list({});
    const csv = service.toCsv(rows);

    expect(csv).toContain('SR ID,Customer ID,Technician');
    expect(csv).toContain('176863,ACC-9001,Hussain Akram');
  });
});
