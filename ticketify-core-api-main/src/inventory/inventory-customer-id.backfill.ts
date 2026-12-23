import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from 'src/infrastructure/config/prisma/prisma.service';
import { TicketSnapshotService } from './ticket-snapshot.service';

const BACKFILL_CONCURRENCY = 2;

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
    const tickets = await this.prisma.ticketInventoryConsumption.findMany({
      where: { customer_id: null },
      distinct: ['crm_ticket_id'],
      select: { crm_ticket_id: true },
    });
    if (!tickets.length) return;
    this.logger.log(
      `Filling customer ID on ${tickets.length} consumption ticket(s)`,
    );
    let filled = 0;
    await this.mapLimit(
      tickets.map((row) => row.crm_ticket_id),
      BACKFILL_CONCURRENCY,
      async (crmTicketId) => {
        const customerId = await this.snapshots.customerIdForTicket(crmTicketId);
        if (!customerId) return;
        const result = await this.prisma.ticketInventoryConsumption.updateMany({
          where: { crm_ticket_id: crmTicketId, customer_id: null },
          data: { customer_id: customerId },
        });
        if (result.count) filled += 1;
      },
    );
    this.logger.log(`Customer ID backfill updated ${filled} ticket(s)`);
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
