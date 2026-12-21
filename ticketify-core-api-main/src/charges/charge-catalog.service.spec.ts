import { Prisma } from '@prisma/client';
import { ChargeCatalogService } from './charge-catalog.service';

const ontPrice = {
  code: 'ONT',
  label: 'ONT charge',
  amount_mvr: new Prisma.Decimal('500.00'),
  active: true,
};

const relocation = {
  code: 'RELOCATION',
  label: 'Relocation charge',
  amount_mvr: new Prisma.Decimal('250.00'),
  active: true,
};

function service(onts: Array<{ code: string; name: string }>) {
  const prisma = {
    chargeCatalogItem: {
      findMany: jest.fn(async ({ where }: { where?: { code?: { in: string[] }; active?: boolean } }) => {
        const rows = [ontPrice, relocation];
        if (where?.code?.in) {
          return rows.filter(row => where.code!.in.includes(row.code));
        }
        return rows.filter(row => row.active);
      }),
      findUnique: jest.fn(async ({ where }: { where: { code: string } }) =>
        where.code === 'ONT' ? ontPrice : null,
      ),
    },
    inventoryItem: {
      findMany: jest.fn(async () => onts),
    },
  };
  const config = { get: () => '0.08' };
  return new ChargeCatalogService(prisma as never, config as never);
}

describe('ChargeCatalogService ONT types', () => {
  const onts = [
    { code: 'ONT_DUAL_BAND', name: 'ONT Dual Band with Adapter' },
    { code: 'ONT_10G_DUAL_BAND', name: 'ONT 10G Dual Band with Adapter' },
    { code: 'ONT_OOREDOO', name: 'ONT (ooredoo)' },
  ];

  it('lists each platform ONT at the ONT charge price and hides the generic ONT charge', async () => {
    const catalog = await service(onts).catalogWithMeta();
    expect(catalog.items.map(item => item.code)).toEqual([
      'ONT_OOREDOO',
      'ONT_10G_DUAL_BAND',
      'ONT_DUAL_BAND',
      'RELOCATION',
    ]);
    expect(catalog.items.filter(item => item.code.startsWith('ONT_'))).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'ONT_DUAL_BAND',
          label: 'ONT Dual Band with Adapter',
          amount_mvr: '500',
        }),
      ]),
    );
    expect(catalog.items.some(item => item.code === 'ONT')).toBe(false);
  });

  it('stores the chosen ONT type on the invoice line', async () => {
    const resolved = await service(onts).resolveLines([
      { code: 'ONT_DUAL_BAND', quantity: 1 },
    ]);
    expect(resolved.lines).toEqual([
      {
        code: 'ONT_DUAL_BAND',
        label: 'ONT Dual Band with Adapter',
        unit_amount_mvr: '500',
        quantity: 1,
        line_total_mvr: '500.00',
      },
    ]);
  });

  it('still resolves a pending invoice that used the generic ONT charge', async () => {
    const resolved = await service(onts).resolveLines([{ code: 'ONT', quantity: 1 }]);
    expect(resolved.lines[0]).toMatchObject({
      code: 'ONT',
      label: 'ONT charge',
      unit_amount_mvr: '500',
    });
  });
});
