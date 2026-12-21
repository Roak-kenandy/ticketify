import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from 'src/infrastructure/config/prisma/prisma.service';
import { addTaxToSubtotal, parseGstRate } from 'src/finance/tax.util';

export type ChargeLineInput = { code: string; quantity: number };

export type ResolvedChargeLine = {
  code: string;
  label: string;
  unit_amount_mvr: string;
  quantity: number;
  line_total_mvr: string;
};

/** Generic device charge. The technician picks a specific ONT type instead. */
const GENERIC_ONT_CODE = 'ONT';

@Injectable()
export class ChargeCatalogService {
  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
  ) {}

  gstRate(): number {
    return parseGstRate(this.config.get<string>('TICKETIFY_GST_RATE'));
  }

  async catalogWithMeta() {
    const [items, ontCharges] = await Promise.all([
      this.prisma.chargeCatalogItem.findMany({
        where: { active: true },
        orderBy: { label: 'asc' },
      }),
      this.ontChargeItems(),
    ]);
    const listed = items
      .filter(item => item.code !== GENERIC_ONT_CODE || ontCharges.length === 0)
      .map(i => ({
        code: i.code,
        label: i.label,
        amount_mvr: i.amount_mvr.toString(),
        quantity_enabled: true,
      }));
    return {
      currency: 'MVR',
      gst_rate: this.gstRate(),
      items: [...listed, ...ontCharges].sort((a, b) =>
        a.label.localeCompare(b.label),
      ),
    };
  }

  async resolveLines(items: ChargeLineInput[]): Promise<{
    lines: ResolvedChargeLine[];
    subtotal_mvr: number;
    tax_mvr: number;
    total_mvr: number;
    gst_rate: number;
  }> {
    if (!items?.length) {
      throw new BadRequestException('Select at least one charge item');
    }

    const codes = items.map(i => i.code);
    const [catalog, ontCharges] = await Promise.all([
      this.prisma.chargeCatalogItem.findMany({
        where: { code: { in: codes }, active: true },
      }),
      this.ontChargeItems(),
    ]);
    const byCode = new Map(catalog.map(c => [c.code, c]));
    const ontByCode = new Map(ontCharges.map(item => [item.code, item]));

    const lines: ResolvedChargeLine[] = [];
    let subtotalRaw = 0;

    for (const input of items) {
      const qty = Math.max(1, Math.floor(Number(input.quantity) || 1));
      const ont = ontByCode.get(input.code);
      const row = byCode.get(input.code);
      // A pending invoice created before the ONT types existed still resends
      // with the generic ONT code. New invoices use the type the technician picked.
      if (!ont && !row) {
        throw new BadRequestException(`Unknown charge code: ${input.code}`);
      }
      const unit = Number(ont?.amount_mvr ?? row!.amount_mvr);
      const lineTotal = unit * qty;
      subtotalRaw += lineTotal;
      lines.push({
        code: ont?.code ?? row!.code,
        label: ont?.label ?? row!.label,
        unit_amount_mvr: ont?.amount_mvr ?? row!.amount_mvr.toString(),
        quantity: qty,
        line_total_mvr: lineTotal.toFixed(2),
      });
    }

    const gst_rate = this.gstRate();
    const { subtotal, tax, total } = addTaxToSubtotal(subtotalRaw, gst_rate);

    return {
      lines,
      subtotal_mvr: subtotal,
      tax_mvr: tax,
      total_mvr: total,
      gst_rate,
    };
  }

  formatLinesForSms(lines: ResolvedChargeLine[]): string {
    return lines
      .map(l => `${l.label} x${l.quantity} (${l.line_total_mvr} MVR)`)
      .join('; ');
  }

  /**
   * One charge per ONT the platform stocks. The price is the existing ONT charge,
   * so finance sees the model and the amount stays the same.
   */
  private async ontChargeItems(): Promise<
    Array<{
      code: string;
      label: string;
      amount_mvr: string;
      quantity_enabled: true;
    }>
  > {
    const price = await this.prisma.chargeCatalogItem.findUnique({
      where: { code: GENERIC_ONT_CODE },
    });
    if (!price) return [];
    const onts = await this.prisma.inventoryItem.findMany({
      where: {
        active: true,
        serialized: true,
        OR: [
          { category: { contains: 'ONT', mode: 'insensitive' } },
          { code: { startsWith: 'ONT' } },
        ],
      },
      orderBy: { name: 'asc' },
      select: { code: true, name: true },
    });
    const amount = price.amount_mvr.toString();
    return onts.map(ont => ({
      code: ont.code,
      label: ont.name,
      amount_mvr: amount,
      quantity_enabled: true as const,
    }));
  }
}
