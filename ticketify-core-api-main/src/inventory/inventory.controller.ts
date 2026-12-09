import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseBoolPipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { JwtGuard } from 'src/auth/guard';
import {
  TicketAccessGuard,
  TicketScope,
} from 'src/infrastructure/security/ticket-access.guard';
import {
  InventoryAdjustmentDto,
  InventoryDeclarationDto,
  InventoryItemDto,
  InventoryItemUpdateDto,
  InventoryReversalDto,
} from './dto/inventory.dto';
import { InventoryItemsService } from './inventory-items.service';
import {
  InventoryActor,
  TicketInventoryService,
} from './ticket-inventory.service';
import {
  InventoryReportQuery,
  InventoryReportService,
} from './inventory-report.service';
import { ontIssueTemplate } from './ont-bulk';
import {
  StockHandoverDto,
  StockIssueDto,
  StockReconcileDto,
  StockRemoveDto,
  StockRequestDto,
  StockReturnDto,
} from './dto/stock.dto';
import { displayDate, ReportColumn, ReportMeta, toCsv, toExcel } from './report-format';
import { StockReportQuery, StockReportService } from './stock-report.service';
import { StockRequestService } from './stock-request.service';
import { TechnicianStockService } from './technician-stock.service';
import { Access } from 'src/auth/access/access';
import { CONSUMPTION_EDIT, CONSUMPTION_VIEW, HOLDER_EDIT, ITEMS_EDIT, ITEMS_VIEW, STOCK_MINE, STOCK_REQUESTS_EDIT, STOCK_REQUESTS_VIEW, STOCK_VIEW, STORE_EDIT, TICKET_INVENTORY_EDIT, TICKET_INVENTORY_VIEW } from 'src/auth/access/requirements';

type AuthedRequest = { user: InventoryActor };

@Controller('inventory')
export class InventoryController {
  constructor(
    private readonly items: InventoryItemsService,
    private readonly tickets: TicketInventoryService,
    private readonly report: InventoryReportService,
    private readonly stock: TechnicianStockService,
    private readonly stockReport: StockReportService,
    private readonly stockRequests: StockRequestService,
  ) {}

  @UseGuards(JwtGuard)
  @Access(ITEMS_VIEW)
  @Get('items')
  listItems(
    @Query('include_inactive', new ParseBoolPipe({ optional: true }))
    includeInactive?: boolean,
  ) {
    return this.items.list(Boolean(includeInactive));
  }

  @UseGuards(JwtGuard)
  @Access(ITEMS_VIEW)
  @Get('items/:id')
  getItem(@Param('id') id: string) {
    return this.items.get(id);
  }

  @UseGuards(JwtGuard)
  @Access(ITEMS_EDIT)
  @Post('items')
  createItem(@Req() req: AuthedRequest, @Body() body: InventoryItemDto) {
    return this.items.create(body, req.user.id);
  }

  @UseGuards(JwtGuard)
  @Access(ITEMS_EDIT)
  @Patch('items/:id')
  updateItem(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: InventoryItemUpdateDto,
  ) {
    return this.items.update(id, body, req.user.id);
  }

  @UseGuards(JwtGuard, TicketAccessGuard)
  @TicketScope('crmTicketId')
  @Access(TICKET_INVENTORY_VIEW)
  @Get('tickets/:crmTicketId')
  ticketInventory(
    @Req() req: AuthedRequest,
    @Param('crmTicketId') crmTicketId: string,
  ) {
    return this.tickets.view(crmTicketId, req.user);
  }

  @UseGuards(JwtGuard, TicketAccessGuard)
  @TicketScope('crmTicketId')
  @Access(TICKET_INVENTORY_EDIT)
  @Post('tickets/:crmTicketId/declaration')
  declare(
    @Req() req: AuthedRequest,
    @Param('crmTicketId') crmTicketId: string,
    @Body() body: InventoryDeclarationDto,
  ) {
    return this.tickets.declare(crmTicketId, req.user, body);
  }

  /** Ticket access is checked in the service once the line's ticket is known. */
  @UseGuards(JwtGuard)
  @Access(TICKET_INVENTORY_EDIT)
  @Post('consumptions/:id/reverse')
  reverse(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: InventoryReversalDto,
  ) {
    return this.tickets.reverse(id, req.user, body.reason);
  }

  @UseGuards(JwtGuard)
  @Access(CONSUMPTION_EDIT)
  @Post('consumptions/:id/adjust')
  adjust(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
    @Body() body: InventoryAdjustmentDto,
  ) {
    return this.tickets.adjust(id, req.user, body.quantity, body.reason);
  }

  @UseGuards(JwtGuard)
  @Access(CONSUMPTION_VIEW)
  @Get('report/filters')
  reportFilters() {
    return this.report.filterOptions();
  }

  @UseGuards(JwtGuard)
  @Access(CONSUMPTION_VIEW)
  @Get('report')
  async reportRows(@Query() query: InventoryReportQuery) {
    const rows = await this.report.list(query);
    return { rows, summary: this.report.summarize(rows) };
  }

  @UseGuards(JwtGuard)
  @Access(CONSUMPTION_VIEW)
  @Get('report/export')
  async exportReport(
    @Query() query: InventoryReportQuery & { format?: string },
    @Res() res: Response,
  ) {
    const rows = await this.report.list(query);
    const stamp = new Date().toISOString().slice(0, 10);
    if (query.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="inventory-consumption-${stamp}.csv"`,
      );
      res.send(this.report.toCsv(rows));
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="inventory-consumption-${stamp}.xls"`,
    );
    res.send(this.report.toExcel(rows));
  }

  /** The caller's own issued stock; the field app only offers these items. */
  @UseGuards(JwtGuard)
  @Access(STOCK_MINE)
  @Get('stock/mine')
  myStock(@Req() req: AuthedRequest) {
    return this.stock.mine(req.user);
  }

  @UseGuards(JwtGuard)
  @Access(STOCK_VIEW)
  @Get('stock/technicians')
  stockTechnicians() {
    return this.stock.technicians();
  }

  /** Store → supervisor. */
  @UseGuards(JwtGuard)
  @Access(STORE_EDIT)
  @Post('stock/issue')
  issueStock(@Req() req: AuthedRequest, @Body() body: StockIssueDto) {
    return this.stock.issue(req.user, body);
  }

  /** Blank workbook for issuing many ONTs at once. */
  @UseGuards(JwtGuard)
  @Access(STORE_EDIT)
  @Get('stock/issue/ont-template')
  async downloadOntIssueTemplate(@Res() res: Response) {
    const body = await ontIssueTemplate();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="ont-issue-template.xlsx"');
    res.send(body);
  }

  /** Reads an ONT workbook and reports which rows can be issued. Nothing is saved. */
  @UseGuards(JwtGuard)
  @Access(STORE_EDIT)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024, files: 1 } }))
  @Post('stock/issue/ont-file')
  previewOntIssue(@UploadedFile() file?: Express.Multer.File) {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Choose the Excel file.');
    }
    const name = file.originalname?.toLowerCase() ?? '';
    if (!name.endsWith('.xlsx')) {
      throw new BadRequestException('Upload the Excel file as .xlsx. Download the template if you need a blank one.');
    }
    return this.stock.previewOntIssue(file.buffer);
  }

  /** Supervisor or technician → store. */
  @UseGuards(JwtGuard)
  @Access(STORE_EDIT)
  @Post('stock/return')
  returnStock(@Req() req: AuthedRequest, @Body() body: StockReturnDto) {
    return this.stock.returnStock(req.user, body);
  }

  /** Supervisor → technician. */
  @UseGuards(JwtGuard)
  @Access(HOLDER_EDIT)
  @Post('stock/handout')
  handOutStock(@Req() req: AuthedRequest, @Body() body: StockHandoverDto) {
    return this.stock.handOut(req.user, body);
  }

  /** Items a technician already has, recorded onto their stock without taking them from the supervisor. */
  @UseGuards(JwtGuard)
  @Access(HOLDER_EDIT)
  @Post('stock/record-held')
  recordHeldStock(@Req() req: AuthedRequest, @Body() body: StockHandoverDto) {
    return this.stock.recordHeld(req.user, body);
  }

  /** Technician → supervisor (unused, good items). */
  @UseGuards(JwtGuard)
  @Access(HOLDER_EDIT)
  @Post('stock/take-back')
  takeBackStock(@Req() req: AuthedRequest, @Body() body: StockHandoverDto) {
    return this.stock.takeBack(req.user, body);
  }

  /**
   * Take unused good items back onto the supervisor and record items the technician
   * already has, in one transaction. The two slips, audits, and report meanings stay separate.
   */
  @UseGuards(JwtGuard)
  @Access(HOLDER_EDIT)
  @Post('stock/reconcile')
  reconcileStock(@Req() req: AuthedRequest, @Body() body: StockReconcileDto) {
    return this.stock.reconcile(req.user, body);
  }

  /** Wrong entry: a supervisor removes their own unused stock or a technician's. The store can also remove a supervisor's unused issue, or a serial already in the store. */
  @UseGuards(JwtGuard)
  @Access([...STORE_EDIT, ...HOLDER_EDIT])
  @Post('stock/remove')
  removeStock(@Req() req: AuthedRequest, @Body() body: StockRemoveDto) {
    return this.stock.remove(req.user, body);
  }

  @UseGuards(JwtGuard)
  @Access(STOCK_REQUESTS_VIEW)
  @Get('stock/requests')
  stockRequestList(@Req() req: AuthedRequest, @Query('status') status?: string) {
    return this.stockRequests.list(req.user, status);
  }

  @UseGuards(JwtGuard)
  @Access(STOCK_REQUESTS_VIEW)
  @Get('stock/requests/alerts')
  stockRequestAlerts(@Req() req: AuthedRequest) {
    return this.stockRequests.alerts(req.user);
  }

  @UseGuards(JwtGuard)
  @Access(HOLDER_EDIT)
  @Post('stock/requests')
  createStockRequest(@Req() req: AuthedRequest, @Body() body: StockRequestDto) {
    return this.stockRequests.create(req.user, body);
  }

  @UseGuards(JwtGuard)
  @Access(STOCK_REQUESTS_EDIT)
  @Post('stock/requests/:id/cancel')
  cancelStockRequest(@Req() req: AuthedRequest, @Param('id') id: string) {
    return this.stockRequests.cancel(req.user, id);
  }

  @UseGuards(JwtGuard)
  @Access(STOCK_VIEW)
  @Get('stock/summary')
  stockSummary(@Query() query: StockReportQuery) {
    return this.stockReport.summary(query);
  }

  @UseGuards(JwtGuard)
  @Access(STOCK_VIEW)
  @Get('stock/summary/export')
  async exportStockSummary(
    @Query() query: StockReportQuery & { format?: string },
    @Res() res: Response,
  ) {
    const [{ rows }, meta] = await Promise.all([
      this.stockReport.summary(query),
      this.stockReport.exportMeta('Technician stock', query, 'in hand is the balance right now'),
    ]);
    sendSheet(res, query.format, 'technician-stock', 'Technician stock', this.stockReport.summaryColumns, rows, meta);
  }

  @UseGuards(JwtGuard)
  @Access(STOCK_VIEW)
  @Get('stock/movements')
  stockMovements(@Query() query: StockReportQuery) {
    return this.stockReport.movements(query);
  }

  @UseGuards(JwtGuard)
  @Access(STOCK_VIEW)
  @Get('stock/movements/export')
  async exportStockMovements(
    @Query() query: StockReportQuery & { format?: string },
    @Res() res: Response,
  ) {
    const [rows, meta] = await Promise.all([
      this.stockReport.movements(query),
      this.stockReport.exportMeta('Stock issues and returns', query, 'by date / time of each issue or return'),
    ]);
    sendSheet(res, query.format, 'stock-issues-returns', 'Issues and returns', this.stockReport.movementColumns, rows, meta);
  }

  @UseGuards(JwtGuard)
  @Access(STOCK_VIEW)
  @Get('stock/log')
  stockLog(@Query() query: StockReportQuery) {
    return this.stockReport.log(query);
  }

  @UseGuards(JwtGuard)
  @Access(STOCK_VIEW)
  @Get('stock/log/export')
  async exportStockLog(
    @Query() query: StockReportQuery & { format?: string },
    @Res() res: Response,
  ) {
    const [entries, meta] = await Promise.all([
      this.stockReport.log(query),
      this.stockReport.exportMeta('Stock issue log', query, 'by date / time of each slip'),
    ]);
    sendSheet(res, query.format, 'stock-issue-log', 'Issue log', this.stockReport.logColumns, this.stockReport.logRows(entries), meta);
  }

  @UseGuards(JwtGuard)
  @Access(STOCK_VIEW)
  @Get('stock/serials')
  stockSerials(@Query() query: StockReportQuery) {
    return this.stockReport.serials(query);
  }
}

function sendSheet<Row>(
  res: Response,
  format: string | undefined,
  fileName: string,
  sheetName: string,
  columns: ReportColumn<Row>[],
  rows: Row[],
  meta: ReportMeta = [],
) {
  const stamp = displayDate(new Date()).replace(' ', '-').replace(':', '');
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}-${stamp}.csv"`);
    res.send(toCsv(columns, rows, meta));
    return;
  }
  res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}-${stamp}.xls"`);
  res.send(toExcel(sheetName, columns, rows, meta));
}
