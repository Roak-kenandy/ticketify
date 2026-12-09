import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TechnicianStockService } from './technician-stock.service';
import { ACCESS } from 'src/auth/access/access.fixtures';

const cable = {
  id: 'cable',
  code: 'CABLE_2CORE',
  name: '2 Core Cable',
  consumption_uom: 'Meter',
  conversion_factor: new Prisma.Decimal(1000),
  serialized: false,
  allow_decimal: true,
  active: true,
};
const ont = {
  ...cable,
  id: 'ont',
  code: 'ONT_DUAL_BAND',
  name: 'Dual band ONT',
  consumption_uom: 'Unit',
  conversion_factor: new Prisma.Decimal(1),
  serialized: true,
  allow_decimal: false,
};

type Unit = {
  serial_number: string;
  item_id: string;
  status: string;
  technician_user_id: string | null;
};

type Moved = {
  holder: string;
  from?: string | null;
  item_id: string;
  quantity: number;
  type?: 'ISSUE' | 'RETURN' | 'REMOVE';
};

const USERS: Record<string, { name: string; role: string }> = {
  'tech-1': { name: 'Ali', role: 'Technician' },
  'sup-1': { name: 'Hassan', role: 'Supervisor' },
};

function build({
  units = [] as Unit[],
  moved = [] as Moved[],
  consumed = [] as { holder?: string; item_id: string; consumed: number }[],
} = {}) {
  const movements: Record<string, unknown>[] = [];
  const groupBy = jest.fn(async () =>
    moved.map((row) => ({
      technician_user_id: row.holder,
      counterparty_user_id: row.from ?? null,
      item_id: row.item_id,
      type: row.type ?? 'ISSUE',
      condition: row.type === 'RETURN' ? 'GOOD' : null,
      _sum: { quantity: new Prisma.Decimal(row.quantity) },
      _max: { created_at: new Date('2026-10-01T05:00:00Z') },
    })),
  );
  const queryRaw = jest.fn(async (strings: TemplateStringsArray) =>
    strings.join('').includes('pg_advisory_xact_lock')
      ? [{}]
      : consumed.map(({ holder, ...row }) => ({ technician_user_id: holder ?? 'tech-1', ...row })),
  );
  const movementRows = () =>
    movements.map((movement, index) => ({ id: `m${index}`, created_at: new Date(), ...movement }));
  const findFirst = jest.fn(async ({ where }: { where?: { batch_id?: string } }) => {
    const id = where?.batch_id ?? '';
    if (!id.startsWith('tkb:') && !id.startsWith('hld:') && !id.startsWith('rmv:slip')) return null;
    return movements.some((movement) => movement.batch_id === id) ? { id: 'saved' } : null;
  });
  const findMany = jest.fn(async ({ where }: { where?: { batch_id?: string } } = {}) => {
    const rows = movementRows();
    return where?.batch_id ? rows.filter((row) => row['batch_id'] === where.batch_id) : rows;
  });
  const audit = { log: jest.fn().mockResolvedValue(true) };
  const tx = {
    $queryRaw: queryRaw,
    technicianStockMovement: {
      groupBy,
      create: jest.fn(async ({ data }) => movements.push(data)),
      createMany: jest.fn(async ({ data }) => movements.push(...data)),
      findFirst,
      findMany,
    },
    serialUnit: {
      findMany: jest.fn(async ({ where }) =>
        units.filter((unit) => {
          if (where?.serial_number?.in) return where.serial_number.in.includes(unit.serial_number);
          if (where?.technician_user_id) {
            return unit.technician_user_id === where.technician_user_id && (!where.status || unit.status === where.status);
          }
          return false;
        }),
      ),
      upsert: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(async ({ where }: { where: { serial_number: { in: string[] } } }) => ({
        count: where.serial_number.in.length,
      })),
    },
    inventoryItem: {
      findMany: jest.fn(async ({ where }: { where?: { id?: { in?: string[] } } }) =>
        [cable, ont].filter((item) => !where?.id?.in || where.id.in.includes(item.id)),
      ),
    },
    integrationAuditLog: {
      findMany: jest.fn(async () =>
        audit.log.mock.calls
          .map((call: [{ new_state?: unknown }]) => ({ new_state: call[0]?.new_state ?? null }))
          .filter((row) => row.new_state),
      ),
    },
    stockRequest: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    ticketInventoryConsumption: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const prisma = {
    ...tx,
    technicianStockMovement: {
      ...tx.technicianStockMovement,
      findFirst,
      findMany,
    },
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const user = USERS[where.id];
        return user
          ? { id: where.id, name: user.name, email: `${where.id}@example.com`, is_active: true, role: { name: user.role, field_technician: user.role === 'Technician', stock_holder: user.role === 'Supervisor' } }
          : null;
      }),
    },
    $transaction: jest.fn(async (fn: (client: unknown) => Promise<unknown>) => {
      const mark = movements.length;
      try {
        return await fn(tx);
      } catch (error) {
        movements.splice(mark);
        throw error;
      }
    }),
  };
  const items = {
    findActive: jest.fn(async (id: string) => ({ cable, ont })[id as 'cable' | 'ont']),
  };
  const service = new TechnicianStockService(prisma as never, audit as never, items as never);
  return { service, movements, tx, audit };
}

const staff = { id: 'inv-1', access: ACCESS.inventory };
const supervisor = { id: 'sup-1', access: ACCESS.supervisor };
const slip = (holder: string, lines: unknown[], extra: Record<string, unknown> = {}) => ({
  technician_user_id: holder,
  idempotency_key: 'slip123456',
  lines,
  ...extra,
});

describe('TechnicianStockService', () => {
  it('requires a serial number for every ONT issued', async () => {
    const { service } = build();
    await expect(
      service.issue(staff, slip('sup-1', [{ item_id: 'ont', quantity: 2 }]) as never),
    ).rejects.toThrow(/serial number of every unit/);
  });

  it('lets a supervisor take stock only for themselves', async () => {
    const { service } = build();
    await expect(
      service.issue(supervisor, slip('sup-2', [{ item_id: 'cable', quantity: 1 }]) as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets a supervisor return only their own stock', async () => {
    const { service } = build();
    await expect(
      service.returnStock(supervisor, slip('tech-1', [{ item_id: 'cable', quantity: 1, condition: 'GOOD' }]) as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('issues from the store to supervisors only', async () => {
    const { service } = build();
    await expect(
      service.issue(staff, slip('tech-1', [{ item_id: 'cable', quantity: 5 }]) as never),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('issues one row per ONT serial to the supervisor and converts rolls to metres', async () => {
    const { service, movements, tx, audit } = build();
    await service.issue(
      staff,
      slip('sup-1', [
        { item_id: 'ont', serial_numbers: [' hwtc 0001 ', 'HWTC0002'] },
        { item_id: 'cable', quantity: 2, unit: 'STOCK' },
      ]) as never,
    );
    expect(movements.map((m) => [m.item_id, String(m.quantity), m.serial_number ?? null, m.counterparty_user_id])).toEqual([
      ['ont', '1', 'HWTC0001', null],
      ['ont', '1', 'HWTC0002', null],
      ['cable', '2000', null, null],
    ]);
    expect(tx.serialUnit.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ status: 'WITH_SUPERVISOR', technician_user_id: 'sup-1' }) }),
    );
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'STOCK_ISSUED' }));
  });

  it('closes the supervisor request the slip fulfils', async () => {
    const { service, tx } = build();
    tx.stockRequest.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      service.issue(staff, slip('sup-1', [{ item_id: 'cable', quantity: 5 }], { request_id: 'req-1' }) as never),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.stockRequest.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'req-1', status: 'OPEN', requested_by_user_id: 'sup-1' } }),
    );
  });

  it('refuses to issue an ONT that someone already holds', async () => {
    const { service } = build({
      units: [{ serial_number: 'HWTC0001', item_id: 'ont', status: 'WITH_TECHNICIAN', technician_user_id: 'tech-9' }],
    });
    await expect(
      service.issue(staff, slip('sup-1', [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }]) as never),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('hands a supervisor ONT to a technician by its exact serial', async () => {
    const { service, movements, tx, audit } = build({
      units: [{ serial_number: 'HWTC0001', item_id: 'ont', status: 'WITH_SUPERVISOR', technician_user_id: 'sup-1' }],
    });
    await service.handOut(supervisor, slip('tech-1', [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }]) as never);
    expect(movements).toEqual([
      expect.objectContaining({
        type: 'ISSUE',
        technician_user_id: 'tech-1',
        counterparty_user_id: 'sup-1',
        serial_number: 'HWTC0001',
      }),
    ]);
    expect(tx.serialUnit.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'WITH_TECHNICIAN', technician_user_id: 'tech-1' }) }),
    );
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'STOCK_HANDED_OUT' }));
  });

  it('refuses to hand out an ONT the supervisor does not hold', async () => {
    const { service } = build({
      units: [{ serial_number: 'HWTC0001', item_id: 'ont', status: 'WITH_SUPERVISOR', technician_user_id: 'sup-2' }],
    });
    await expect(
      service.handOut(supervisor, slip('tech-1', [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }]) as never),
    ).rejects.toThrow(/not in your stock/);
  });

  it('limits bulk hand-outs to what the supervisor still holds', async () => {
    const { service } = build({
      moved: [
        { holder: 'sup-1', item_id: 'cable', quantity: 1000 },
        { holder: 'tech-1', from: 'sup-1', item_id: 'cable', quantity: 900 },
        { holder: 'tech-1', from: 'sup-1', item_id: 'cable', quantity: 50, type: 'RETURN' },
      ],
    });
    await expect(
      service.handOut(supervisor, slip('tech-1', [{ item_id: 'cable', quantity: 200 }]) as never),
    ).rejects.toThrow(/you only hold 150 Meter/);
  });

  it('records an ONT the technician already has without taking it from the supervisor', async () => {
    const { service, movements, tx, audit } = build();
    await service.recordHeld(supervisor, slip('tech-1', [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }], { notes: 'On the van' }) as never);
    expect(movements).toEqual([
      expect.objectContaining({
        type: 'ISSUE',
        technician_user_id: 'tech-1',
        counterparty_user_id: null,
        serial_number: 'HWTC0001',
        notes: 'Already held by the technician. On the van',
      }),
    ]);
    expect(tx.serialUnit.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ status: 'WITH_TECHNICIAN', technician_user_id: 'tech-1' }) }),
    );
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'STOCK_RECORDED' }));
  });

  it('refuses to record a serial someone already holds', async () => {
    const { service } = build({
      units: [{ serial_number: 'HWTC0001', item_id: 'ont', status: 'WITH_SUPERVISOR', technician_user_id: 'sup-1' }],
    });
    await expect(
      service.recordHeld(supervisor, slip('tech-1', [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }]) as never),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('only supervisors record stock a technician already holds', async () => {
    const { service } = build();
    await expect(
      service.recordHeld(staff, slip('tech-1', [{ item_id: 'cable', quantity: 1 }]) as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('only supervisors hand out stock', async () => {
    const { service } = build();
    await expect(
      service.handOut(staff, slip('tech-1', [{ item_id: 'cable', quantity: 1 }]) as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('takes unused items back from a technician into the supervisor stock', async () => {
    const { service, movements, tx } = build({
      units: [{ serial_number: 'HWTC0001', item_id: 'ont', status: 'WITH_TECHNICIAN', technician_user_id: 'tech-1' }],
    });
    await service.takeBack(supervisor, slip('tech-1', [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }]) as never);
    expect(movements[0]).toEqual(
      expect.objectContaining({ type: 'RETURN', condition: 'GOOD', technician_user_id: 'tech-1', counterparty_user_id: 'sup-1' }),
    );
    expect(tx.serialUnit.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'WITH_SUPERVISOR', technician_user_id: 'sup-1' } }),
    );
  });

  it('does not take back more than the technician holds', async () => {
    const { service } = build({
      moved: [{ holder: 'tech-1', from: 'sup-1', item_id: 'cable', quantity: 100 }],
      consumed: [{ item_id: 'cable', consumed: 70 }],
    });
    await expect(
      service.returnStock(staff, slip('tech-1', [{ item_id: 'cable', quantity: 40, condition: 'GOOD' }]) as never),
    ).rejects.toThrow(/only holds 30 Meter/);
  });

  it('balances supervisor and technician stock separately', async () => {
    const { service } = build({
      moved: [
        { holder: 'sup-1', item_id: 'cable', quantity: 1000 },
        { holder: 'tech-1', from: 'sup-1', item_id: 'cable', quantity: 300 },
      ],
      consumed: [{ item_id: 'cable', consumed: 120 }],
    });
    const totals = await service.totals();
    expect(totals.find((row) => row.technician_user_id === 'sup-1')).toMatchObject({
      issued: 1000,
      handed_out: 300,
      in_hand: 700,
    });
    expect(totals.find((row) => row.technician_user_id === 'tech-1')).toMatchObject({
      issued: 300,
      consumed: 120,
      in_hand: 180,
    });
  });

  it('blocks a ticket from using more than was issued, or an ONT issued to someone else', async () => {
    const { service, tx } = build({
      moved: [{ holder: 'tech-1', from: 'sup-1', item_id: 'cable', quantity: 50 }],
      units: [{ serial_number: 'HWTC0009', item_id: 'ont', status: 'WITH_TECHNICIAN', technician_user_id: 'tech-2' }],
    });
    await expect(
      service.assertCanDraw(tx as never, 'tech-1', [{ item: cable, quantity: 60, serial: null }]),
    ).rejects.toThrow(/only have 50 Meter issued/);
    await expect(
      service.assertCanDraw(tx as never, 'tech-1', [{ item: ont, quantity: 1, serial: 'HWTC0009' }]),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.assertCanDraw(tx as never, 'tech-1', [{ item: cable, quantity: 50, serial: null }]),
    ).resolves.toBeUndefined();
  });

  const removal = (holder: string | undefined, lines: unknown[]) => ({
    technician_user_id: holder,
    reason: 'Typed the wrong item',
    idempotency_key: 'remove1234',
    lines,
  });

  it('lets a supervisor remove only their own unused stock, and deletes the serial', async () => {
    const { service, movements, tx, audit } = build({
      moved: [{ holder: 'sup-1', item_id: 'cable', quantity: 10 }],
      units: [{ serial_number: 'HWTC0001', item_id: 'ont', status: 'WITH_SUPERVISOR', technician_user_id: 'sup-1' }],
    });
    await expect(
      service.remove(supervisor, removal('sup-2', [{ item_id: 'cable', quantity: 1 }]) as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await service.remove(supervisor, removal('sup-1', [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }]) as never);
    expect(movements).toEqual([
      expect.objectContaining({ type: 'REMOVE', technician_user_id: 'sup-1', serial_number: 'HWTC0001', notes: 'Typed the wrong item' }),
    ]);
    expect(tx.serialUnit.deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ status: 'WITH_SUPERVISOR', technician_user_id: 'sup-1' }) }),
    );
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'STOCK_REMOVED' }));
  });

  it('lets a supervisor remove stock directly from a technician', async () => {
    const { service, movements, tx } = build({
      moved: [{ holder: 'tech-1', from: 'sup-1', item_id: 'cable', quantity: 8 }],
      units: [{ serial_number: 'HWTC0001', item_id: 'ont', status: 'WITH_TECHNICIAN', technician_user_id: 'tech-1' }],
    });
    await service.remove(supervisor, removal('tech-1', [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }]) as never);
    expect(movements).toEqual([
      expect.objectContaining({ type: 'REMOVE', technician_user_id: 'tech-1', serial_number: 'HWTC0001', notes: 'Typed the wrong item' }),
    ]);
    expect(tx.serialUnit.deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ status: 'WITH_TECHNICIAN', technician_user_id: 'tech-1' }) }),
    );
  });

  it('lets the store remove a supervisor issue, and refuses stock a technician still holds', async () => {
    const { service, movements } = build({
      moved: [{ holder: 'sup-1', item_id: 'cable', quantity: 8 }],
    });
    await service.remove(staff, removal('sup-1', [{ item_id: 'cable', quantity: 3 }]) as never);
    expect(movements).toEqual([
      expect.objectContaining({ type: 'REMOVE', technician_user_id: 'sup-1', quantity: new Prisma.Decimal(3) }),
    ]);
    await expect(
      service.remove(staff, removal('tech-1', [{ item_id: 'cable', quantity: 1 }]) as never),
    ).rejects.toThrow(/Take it back/);
  });

  it('lets the store delete a serial that is already back in the store without moving a balance', async () => {
    const { service, movements, tx } = build({
      units: [{ serial_number: 'HWTC0001', item_id: 'ont', status: 'RETURNED', technician_user_id: null }],
    });
    await service.remove(staff, removal(undefined, [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }]) as never);
    expect(movements).toEqual([
      expect.objectContaining({ type: 'REMOVE', quantity: new Prisma.Decimal(0), serial_number: 'HWTC0001' }),
    ]);
    expect(tx.serialUnit.deleteMany).toHaveBeenCalled();
    await expect(
      service.remove(supervisor, removal(undefined, [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }]) as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses to remove a serial that is still on a ticket', async () => {
    const { service, tx } = build({
      units: [{ serial_number: 'HWTC0001', item_id: 'ont', status: 'WITH_SUPERVISOR', technician_user_id: 'sup-1' }],
    });
    tx.ticketInventoryConsumption.findFirst.mockResolvedValueOnce({
      serial_number: 'HWTC0001',
      sr_number: '0641',
      crm_ticket_id: 't1',
    });
    await expect(
      service.remove(supervisor, removal('sup-1', [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }]) as never),
    ).rejects.toThrow(/Reverse that line/);
  });

  it('drops removed stock out of the balance', async () => {
    const { service } = build({
      moved: [
        { holder: 'sup-1', item_id: 'cable', quantity: 10 },
        { holder: 'sup-1', item_id: 'cable', quantity: 4, type: 'REMOVE' },
      ],
    });
    const totals = await service.totals({ technicianIds: ['sup-1'] });
    expect(totals[0]).toMatchObject({ removed: 4, in_hand: 6 });
  });

  const reconcile = (extra: Record<string, unknown> = {}) =>
    slip('tech-1', [], {
      take_back: [{ item_id: 'cable', quantity: 4 }, { item_id: 'ont', serial_numbers: ['HWTC0001'] }],
      record: [{ item_id: 'ont', serial_numbers: ['HWTC0003'] }],
      notes: 'On the van',
      ...extra,
    });

  it('takes stock back and records what the technician already has in one confirm', async () => {
    const { service, movements, tx, audit } = build({
      moved: [{ holder: 'tech-1', from: 'sup-1', item_id: 'cable', quantity: 12 }],
      units: [
        { serial_number: 'HWTC0001', item_id: 'ont', status: 'WITH_TECHNICIAN', technician_user_id: 'tech-1' },
        { serial_number: 'HWTC0002', item_id: 'ont', status: 'WITH_TECHNICIAN', technician_user_id: 'tech-1' },
      ],
    });
    const result = await service.reconcile(supervisor, reconcile() as never);
    expect(movements.map((row) => [row.batch_id, row.type, row.counterparty_user_id, String(row.quantity), row.serial_number ?? null])).toEqual([
      ['tkb:slip123456', 'RETURN', 'sup-1', '4', null],
      ['tkb:slip123456', 'RETURN', 'sup-1', '1', 'HWTC0001'],
      ['hld:slip123456', 'ISSUE', null, '1', 'HWTC0003'],
    ]);
    expect(movements[2]).toEqual(expect.objectContaining({ notes: 'Already held by the technician. On the van' }));
    expect(tx.serialUnit.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'WITH_SUPERVISOR', technician_user_id: 'sup-1' } }),
    );
    expect(tx.serialUnit.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ create: expect.objectContaining({ status: 'WITH_TECHNICIAN', serial_number: 'HWTC0003' }) }),
    );
    expect(result.replayed).toBe(false);
    expect(result.taken_back?.lines).toEqual([
      expect.objectContaining({ item_name: '2 Core Cable', quantity: 4, serial_number: null }),
      expect.objectContaining({ serial_number: 'HWTC0001' }),
    ]);
    expect(result.recorded?.lines).toEqual([expect.objectContaining({ serial_number: 'HWTC0003' })]);
    expect(result.unchanged).toEqual([
      expect.objectContaining({ serial_number: 'HWTC0002' }),
      expect.objectContaining({ item_id: 'cable', quantity: 8, serial_number: null }),
    ]);
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'STOCK_TAKEN_BACK', idempotency_key: 'tkb:slip123456' }), tx);
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'STOCK_RECORDED', idempotency_key: 'hld:slip123456' }), tx);
  });

  it('returns the saved adjustment when the same key is sent again', async () => {
    const { service, movements, audit } = build({
      moved: [{ holder: 'tech-1', from: 'sup-1', item_id: 'cable', quantity: 12 }],
      units: [{ serial_number: 'HWTC0001', item_id: 'ont', status: 'WITH_TECHNICIAN', technician_user_id: 'tech-1' }],
    });
    const body = slip('tech-1', [], {
      take_back: [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }],
      record: [{ item_id: 'cable', quantity: 2 }],
    });
    await service.reconcile(supervisor, body as never);
    const again = await service.reconcile(supervisor, {
      ...body,
      record: [{ item_id: 'cable', quantity: 9 }],
    } as never);
    expect(again.replayed).toBe(true);
    expect(again.taken_back?.lines).toEqual([expect.objectContaining({ serial_number: 'HWTC0001' })]);
    expect(again.recorded?.lines).toEqual([expect.objectContaining({ quantity: 2 })]);
    expect(movements).toHaveLength(2);
    expect(audit.log).toHaveBeenCalledTimes(2);
  });

  it('does not add the other half when a key was already used', async () => {
    const { service, movements } = build({
      units: [{ serial_number: 'HWTC0001', item_id: 'ont', status: 'WITH_TECHNICIAN', technician_user_id: 'tech-1' }],
    });
    await service.reconcile(supervisor, slip('tech-1', [], {
      take_back: [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }],
    }) as never);
    const again = await service.reconcile(supervisor, slip('tech-1', [], {
      take_back: [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }],
      record: [{ item_id: 'cable', quantity: 5 }],
    }) as never);
    expect(again.replayed).toBe(true);
    expect(again.recorded).toBeNull();
    expect(movements.some((row) => row.batch_id === 'hld:slip123456')).toBe(false);
  });

  it('saves neither side when recording a serial someone already holds', async () => {
    const { service, movements } = build({
      moved: [{ holder: 'tech-1', from: 'sup-1', item_id: 'cable', quantity: 12 }],
      units: [
        { serial_number: 'HWTC0001', item_id: 'ont', status: 'WITH_TECHNICIAN', technician_user_id: 'tech-1' },
        { serial_number: 'HWTC0003', item_id: 'ont', status: 'WITH_SUPERVISOR', technician_user_id: 'sup-1' },
      ],
    });
    await expect(service.reconcile(supervisor, reconcile() as never)).rejects.toBeInstanceOf(ConflictException);
    expect(movements).toEqual([]);
  });

  it('rolls both sides back when the audit write fails', async () => {
    const { service, movements, audit } = build({
      moved: [{ holder: 'tech-1', from: 'sup-1', item_id: 'cable', quantity: 12 }],
      units: [{ serial_number: 'HWTC0001', item_id: 'ont', status: 'WITH_TECHNICIAN', technician_user_id: 'tech-1' }],
    });
    audit.log.mockRejectedValueOnce(new Error('audit down'));
    await expect(service.reconcile(supervisor, reconcile() as never)).rejects.toThrow('audit down');
    expect(movements).toEqual([]);
  });

  it('refuses a serial that is both taken back and recorded, and a quantity above what is held', async () => {
    const { service } = build({
      moved: [{ holder: 'tech-1', from: 'sup-1', item_id: 'cable', quantity: 12 }],
      units: [{ serial_number: 'HWTC0001', item_id: 'ont', status: 'WITH_TECHNICIAN', technician_user_id: 'tech-1' }],
    });
    await expect(
      service.reconcile(supervisor, slip('tech-1', [], {
        take_back: [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }],
        record: [{ item_id: 'ont', serial_numbers: ['HWTC0001'] }],
      }) as never),
    ).rejects.toThrow(/cannot be taken back and recorded/);
    await expect(
      service.reconcile(supervisor, slip('tech-1', [], {
        take_back: [{ item_id: 'cable', quantity: 40 }],
      }) as never),
    ).rejects.toThrow(/only holds 12 Meter/);
  });

  it('only supervisors can adjust a technician', async () => {
    const { service } = build();
    await expect(
      service.reconcile(staff, slip('tech-1', [], { record: [{ item_id: 'cable', quantity: 1 }] }) as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.reconcile(supervisor, slip('tech-1', []) as never)).rejects.toThrow(/Choose something/);
  });

  it('removes a wrong quantity and records another item in the same confirm', async () => {
    const { service, movements, tx, audit } = build({
      moved: [{ holder: 'tech-1', from: 'sup-1', item_id: 'cable', quantity: 12 }],
      units: [{ serial_number: 'HWTC0001', item_id: 'ont', status: 'WITH_TECHNICIAN', technician_user_id: 'tech-1' }],
    });
    const result = await service.reconcile(supervisor, slip('tech-1', [], {
      remove: [{ item_id: 'cable', quantity: 2 }],
      record: [{ item_id: 'ont', serial_numbers: ['HWTC0009'] }],
      reason: 'Counted twice',
    }) as never);
    expect(movements.map((row) => [row.batch_id, row.type, String(row.quantity), row.serial_number ?? null])).toEqual([
      ['rmv:slip123456', 'REMOVE', '2', null],
      ['hld:slip123456', 'ISSUE', '1', 'HWTC0009'],
    ]);
    expect(movements[0]).toEqual(expect.objectContaining({ notes: 'Counted twice' }));
    expect(result.removed?.lines).toEqual([expect.objectContaining({ quantity: 2 })]);
    expect(result.unchanged).toEqual(expect.arrayContaining([
      expect.objectContaining({ serial_number: 'HWTC0001' }),
      expect.objectContaining({ item_id: 'cable', quantity: 10 }),
    ]));
    expect(tx.serialUnit.deleteMany).not.toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'STOCK_REMOVED', idempotency_key: 'rmv:slip123456' }), tx);
  });

  it('refuses a removal without a reason, or a take-back and removal that together exceed what they hold', async () => {
    const { service } = build({
      moved: [{ holder: 'tech-1', from: 'sup-1', item_id: 'cable', quantity: 12 }],
    });
    await expect(
      service.reconcile(supervisor, slip('tech-1', [], { remove: [{ item_id: 'cable', quantity: 2 }] }) as never),
    ).rejects.toThrow(/reason/);
    await expect(
      service.reconcile(supervisor, slip('tech-1', [], {
        take_back: [{ item_id: 'cable', quantity: 8 }],
        remove: [{ item_id: 'cable', quantity: 8 }],
        reason: 'Too many',
      }) as never),
    ).rejects.toThrow(/only holds 12 Meter/);
  });
});
