import { Module } from '@nestjs/common';
import { AuthModule } from 'src/auth/auth.module';
import { CrmApiModule } from 'src/infrastructure/crm/crm-api.module';
import { OoredooFmsModule } from 'src/infrastructure/ooredoo-fms/ooredoo-fms.module';
import { InventoryController } from './inventory.controller';
import { InventoryItemsService } from './inventory-items.service';
import { InventoryCustomerIdBackfillService } from './inventory-customer-id.backfill';
import { InventoryReportService } from './inventory-report.service';
import { TicketInventoryService } from './ticket-inventory.service';
import { TicketSnapshotService } from './ticket-snapshot.service';
import { TechnicianStockService } from './technician-stock.service';
import { StockReportService } from './stock-report.service';
import { StockRequestService } from './stock-request.service';

@Module({
  imports: [CrmApiModule, AuthModule, OoredooFmsModule],
  controllers: [InventoryController],
  providers: [
    InventoryItemsService,
    TicketInventoryService,
    InventoryReportService,
    InventoryCustomerIdBackfillService,
    TicketSnapshotService,
    TechnicianStockService,
    StockReportService,
    StockRequestService,
  ],
  exports: [TicketInventoryService, TicketSnapshotService, TechnicianStockService],
})
export class InventoryModule {}
