import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from 'src/infrastructure/config/prisma/prisma.service';
import { TicketSnapshotService } from './ticket-snapshot.service';

export function newestTicketsFirst(
  lines: { crm_ticket_id: string; posted_at: Date }[],
): string[] {
  const latest = new Map<string, number>();
  for (const line of lines) {
    const at = line.posted_at.getTime();
    const previous = latest.get(line.crm_ticket_id);
    if (previous === undefined || at > previous) {
      latest.set(line.crm_ticket_id, at);
    }
  }
  return [...latest.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([ticketId]) => ticketId);
}

const BACKFILL_CONCURRENCY = 3;

/** Fills customer_id on older consumption rows without blocking the report. */
@Injectable()
export class InventoryCustomerIdBackfillService implements OnModuleInit {
  private readonly logger = new Logger(InventoryCustomerIdBackfillService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly snapshots: TicketSnapshotService,
  ) {}

  onModuleInit() {
    void this.run().catch((error) => {
      this.logger.warn(
        `Customer ID backfill stopped: ${error instanceof Error ? error.message : error}`,
      );
    });
  }

  async run(): Promise<void> {
    const lines = await this.prisma.ticketInventoryConsumption.findMany({
      where: { customer_id: null },
      select: { crm_ticket_id: true, posted_at: true },
    });
    const tickets = newestTicketsFirst(lines);
    if (!tickets.length) return;
    this.logger.log(
      `Filling customer ID on ${tickets.length} consumption ticket(s), newest first`,
    );
    let filled = 0;
    let seen = 0;
    await this.mapLimit(tickets, BACKFILL_CONCURRENCY, async (crmTicketId) => {
      seen += 1;
      const customerId = await this.snapshots.customerIdForTicket(crmTicketId);
      if (customerId) {
        const result = await this.prisma.ticketInventoryConsumption.updateMany({
          where: { crm_ticket_id: crmTicketId, customer_id: null },
          data: { customer_id: customerId },
        });
        if (result.count) filled += 1;
      }
      if (seen % 25 === 0 || seen === tickets.length) {
        this.logger.log(
          `Customer ID backfill ${seen}/${tickets.length}, stored ${filled}`,
        );
      }
    });
  }

  private async mapLimit(
    items: string[],
    limit: number,
    fn: (item: string) => Promise<void>,
  ): Promise<void> {
    let index = 0;
    const workers = Array.from(
      { length: Math.min(limit, items.length) },
      async () => {
        while (index < items.length) {
          const current = items[index];
          index += 1;
          await fn(current);
        }
      },
    );
    await Promise.all(workers);
  }
}
