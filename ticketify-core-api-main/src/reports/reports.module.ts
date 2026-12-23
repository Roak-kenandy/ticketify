import { Module } from '@nestjs/common';
import { ReportsService } from './reports.service';
import { ReportsController } from './reports.controller';
import { FinanceReportService } from './finance-report.service';
import { MasterReportService } from './master-report.service';
import { OoredooMasterReportService } from './ooredoo-master-report.service';
import { AuthModule } from 'src/auth/auth.module';
import { CrmMongoService } from './crm-mongo.service';
import { PaymentsModule } from 'src/payments/payments.module';

@Module({
  imports: [AuthModule, PaymentsModule],
  controllers: [ReportsController],
  providers: [
    ReportsService,
    FinanceReportService,
    MasterReportService,
    OoredooMasterReportService,
    CrmMongoService,
  ],
})
export class ReportsModule {}
