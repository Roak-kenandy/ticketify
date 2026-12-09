import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  InventoryItem,
  Prisma,
  SerialUnitStatus,
  StockMovementType,
  StockReturnCondition,
} from '@prisma/client';
import { PrismaService } from 'src/infrastructure/config/prisma/prisma.service';
import { IntegrationAuditService } from 'src/infrastructure/audit/integration-audit.service';
import { can, UserAccess } from 'src/auth/access/access';
import { InventoryItemsService } from './inventory-items.service';
import { classifyOntIssueRows, readOntWorkbook } from './ont-bulk';
import { normalizeSerial, SERIAL_PATTERN } from './serial';
import { round2 } from './report-format';
import {
  StockHandoverDto,
  StockIssueDto,
  StockLineDto,
  StockReconcileDto,
  StockRemoveDto,
  StockReturnDto,
  StockReturnLineDto,
} from './dto/stock.dto';

type Db = PrismaService | Prisma.TransactionClient;

export type StockActor = { id: string; access?: UserAccess };

export type HolderKind = 'SUPERVISOR' | 'TECHNICIAN';

type Holder = { id: string; name: string; kind: HolderKind };

export type StockTotals = {
  technician_user_id: string;
  item_id: string;
  /** Received from the store, or from a supervisor for technicians. */
  issued: number;
  returned_good: number;
  returned_faulty: number;
  /** Supervisors: handed to technicians, and good items technicians gave back. */
  handed_out: number;
  taken_back: number;
  /** Wrong entries taken off this holder's balance. A zero-quantity store deletion is not counted. */
  removed: number;
  consumed: number;
  in_hand: number;
  last_issued_at: Date | null;
  last_returned_at: Date | null;
  last_used_at: Date | null;
};

export type StockFilter = {
  technicianIds?: string[];
  itemIds?: string[];
  from?: Date | null;
  to?: Date | null;
};

/** A ticket line about to be drawn from the technician's stock. */
export type StockDraw = {
  item: Pick<InventoryItem, 'id' | 'name' | 'serialized' | 'consumption_uom'>;
  quantity: number;
  serial: string | null;
};

type PreparedLine = {
  item: InventoryItem;
  quantity: number;
  serials: string[];
  condition?: StockReturnCondition;
};

type MovementBase = {
  batch_id: string;
  type: StockMovementType;
  technician_user_id: string;
  counterparty_user_id: string | null;
  condition?: StockReturnCondition;
  reference: string | null;
  notes: string | null;
  performed_by_user_id: string;
};

const HELD_STATUS: Record<HolderKind, SerialUnitStatus> = {
  SUPERVISOR: 'WITH_SUPERVISOR',
  TECHNICIAN: 'WITH_TECHNICIAN',
};

const HELD_STATUSES: SerialUnitStatus[] = ['WITH_SUPERVISOR', 'WITH_TECHNICIAN'];

const ITEM_VIEW_SELECT = {
  id: true,
  code: true,
  name: true,
  category: true,
  consumption_uom: true,
  serialized: true,
  allow_decimal: true,
  remarks_required: true,
  active: true,
} as const;

const SERIAL_STATUS_TEXT: Record<SerialUnitStatus, string> = {
  WITH_SUPERVISOR: 'is already with a supervisor. Use "Record return" to take it back first',
  WITH_TECHNICIAN: 'is already with a technician. Use "Record return" to take it back first',
  CONSUMED: 'is already installed on a service request',
  RETURNED: 'is in the store',
  FAULTY: 'was returned as faulty',
};

type HolderFlags = { stock_holder?: boolean; field_technician?: boolean };

/** Holders come from role capabilities: stock holders (supervisors) first, then field technicians. */
export function holderKind(flags: HolderFlags | null | undefined): HolderKind | null {
  if (flags?.stock_holder) return 'SUPERVISOR';
  if (flags?.field_technician) return 'TECHNICIAN';
  return null;
}

const HOLDER_ROLE_SELECT = { select: { name: true, stock_holder: true, field_technician: true } } as const;

@Injectable()
export class TechnicianStockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: IntegrationAuditService,
    private readonly items: InventoryItemsService,
  ) {}

  /** Active supervisors and technicians: everyone who can hold stock. */
  async technicians() {
    const users = await this.prisma.user.findMany({
      where: { is_active: true },
      select: { id: true, name: true, email: true, role: HOLDER_ROLE_SELECT },
      orderBy: { name: 'asc' },
    });
    return users.flatMap((user) => {
      const kind = holderKind(user.role);
      return kind
        ? [{ id: user.id, name: user.name?.trim() || user.email, email: user.email, role: user.role?.name ?? null, kind }]
        : [];
    });
  }

  /**
   * Received / handed out / returned / consumed per holder and item. Without a
   * period the figures are all-time, so in_hand is the current balance.
   */
  async totals(filter: StockFilter = {}, db: Db = this.prisma): Promise<StockTotals[]> {
    const createdAt = dateRange(filter.from, filter.to);
    const holderIds = filter.technicianIds?.length ? new Set(filter.technicianIds) : null;
    const movements = await db.technicianStockMovement.groupBy({
      by: ['technician_user_id', 'counterparty_user_id', 'item_id', 'type', 'condition'],
      where: {
        ...(holderIds
          ? {
              OR: [
                { technician_user_id: { in: [...holderIds] } },
                { counterparty_user_id: { in: [...holderIds] } },
              ],
            }
          : {}),
        ...(filter.itemIds?.length ? { item_id: { in: filter.itemIds } } : {}),
        ...(createdAt ? { created_at: createdAt } : {}),
      },
      _sum: { quantity: true },
      _max: { created_at: true },
    });

    const conditions: Prisma.Sql[] = [Prisma.sql`c.stock_tracked = true`, Prisma.sql`c.status = 'POSTED'`];
    if (holderIds) {
      conditions.push(Prisma.sql`c.technician_user_id IN (${Prisma.join([...holderIds])})`);
    }
    if (filter.itemIds?.length) {
      conditions.push(Prisma.sql`c.item_id IN (${Prisma.join(filter.itemIds)})`);
    }
    if (filter.from) conditions.push(Prisma.sql`c.posted_at >= ${filter.from}`);
    if (filter.to) conditions.push(Prisma.sql`c.posted_at <= ${filter.to}`);
    const consumed = await db.$queryRaw<
      { technician_user_id: string; item_id: string; consumed: number; last_used_at: Date | null }[]
    >`
      SELECT c.technician_user_id, c.item_id,
             COALESCE(SUM(c.quantity + COALESCE(a.delta, 0)), 0)::float8 AS consumed,
             MAX(c.posted_at) AS last_used_at
      FROM ticket_inventory_consumptions c
      LEFT JOIN (
        SELECT consumption_id, SUM(quantity_delta) AS delta
        FROM inventory_adjustments GROUP BY consumption_id
      ) a ON a.consumption_id = c.id
      WHERE ${Prisma.join(conditions, ' AND ')}
      GROUP BY c.technician_user_id, c.item_id`;

    const rows = new Map<string, StockTotals>();
    const row = (holderId: string, itemId: string) => {
      const key = `${holderId}|${itemId}`;
      let entry = rows.get(key);
      if (!entry) {
        entry = {
          technician_user_id: holderId,
          item_id: itemId,
          issued: 0,
          returned_good: 0,
          returned_faulty: 0,
          handed_out: 0,
          taken_back: 0,
          removed: 0,
          consumed: 0,
          in_hand: 0,
          last_issued_at: null,
          last_returned_at: null,
          last_used_at: null,
        };
        rows.set(key, entry);
      }
      return entry;
    };
    const tracked = (id: string | null | undefined): id is string => Boolean(id) && (!holderIds || holderIds.has(id!));
    for (const movement of movements) {
      const quantity = Number(movement._sum.quantity ?? 0);
      const at = movement._max.created_at;
      if (tracked(movement.technician_user_id)) {
        const entry = row(movement.technician_user_id, movement.item_id);
        if (movement.type === 'ISSUE') {
          entry.issued = round2(entry.issued + quantity);
          entry.last_issued_at = latest(entry.last_issued_at, at);
        } else if (movement.type === 'REMOVE') {
          entry.removed = round2(entry.removed + quantity);
        } else {
          if (movement.condition === 'FAULTY') entry.returned_faulty = round2(entry.returned_faulty + quantity);
          else entry.returned_good = round2(entry.returned_good + quantity);
          entry.last_returned_at = latest(entry.last_returned_at, at);
        }
      }
      if (tracked(movement.counterparty_user_id)) {
        const entry = row(movement.counterparty_user_id, movement.item_id);
        if (movement.type === 'ISSUE') entry.handed_out = round2(entry.handed_out + quantity);
        else entry.taken_back = round2(entry.taken_back + quantity);
      }
    }
    for (const line of consumed) {
      const entry = row(line.technician_user_id, line.item_id);
      entry.consumed = round2(Number(line.consumed));
      entry.last_used_at = line.last_used_at;
    }
    for (const entry of rows.values()) {
      entry.in_hand = round2(
        entry.issued +
          entry.taken_back -
          entry.handed_out -
          entry.returned_good -
          entry.returned_faulty -
          entry.removed -
          entry.consumed,
      );
    }
    return [...rows.values()];
  }

  /** What the caller holds right now; the field app only offers these items. */
  async mine(actor: StockActor) {
    const [totals, units] = await Promise.all([
      this.totals({ technicianIds: [actor.id] }),
      this.prisma.serialUnit.findMany({
        where: { technician_user_id: actor.id, status: { in: HELD_STATUSES } },
        orderBy: { issued_at: 'asc' },
        select: { serial_number: true, item_id: true, issued_at: true },
      }),
    ]);
    const held = totals.filter((entry) => entry.in_hand > 0);
    const items = await this.prisma.inventoryItem.findMany({
      where: { id: { in: held.map((entry) => entry.item_id) } },
      select: ITEM_VIEW_SELECT,
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
    });
    return {
      /** SUPERVISOR = hands stock out to technicians. */
      holder: holderKind(actor.access),
      /** Inventory team and managers record from the full catalog. */
      restricted: !this.isInventoryTeam(actor),
      items: items.map((item) => {
        const entry = held.find((candidate) => candidate.item_id === item.id)!;
        return {
          item,
          issued: entry.issued,
          consumed: entry.consumed,
          returned: round2(entry.returned_good + entry.returned_faulty),
          handed_out: entry.handed_out,
          taken_back: entry.taken_back,
          in_hand: entry.in_hand,
          serials: units
            .filter((unit) => unit.item_id === item.id)
            .map((unit) => ({ serial_number: unit.serial_number, issued_at: unit.issued_at })),
        };
      }),
    };
  }

  /** Store → supervisor. Optionally closes the supervisor's stock request. */
  async issue(actor: StockActor, dto: StockIssueDto) {
    this.assertOwnStock(actor, dto.technician_user_id, 'You can only take stock for yourself.');
    const supervisor = await this.findHolder(dto.technician_user_id, 'SUPERVISOR');
    const batchId = `iss:${dto.idempotency_key}`;
    if (await this.batchExists(batchId)) {
      return this.batch(batchId);
    }
    const lines = await this.prepare(dto.lines);

    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, [supervisor.id]);
      if (dto.request_id) {
        const closed = await tx.stockRequest.updateMany({
          where: { id: dto.request_id, status: 'OPEN', requested_by_user_id: supervisor.id },
          data: { status: 'FULFILLED', fulfilled_batch_id: batchId, closed_by_user_id: actor.id, closed_at: new Date() },
        });
        if (!closed.count) {
          throw new ConflictException(`This request is no longer open, or was not raised by ${supervisor.name}.`);
        }
      }
      await this.assertInStore(tx, lines);
      await this.writeMovements(tx, this.base(actor, batchId, 'ISSUE', supervisor.id, null, dto), lines);
      for (const serial of lines.flatMap((line) => line.serials)) {
        const line = lines.find((candidate) => candidate.serials.includes(serial))!;
        await tx.serialUnit.upsert({
          where: { serial_number: serial },
          create: {
            serial_number: serial,
            item_id: line.item.id,
            status: HELD_STATUS.SUPERVISOR,
            technician_user_id: supervisor.id,
          },
          update: {
            status: HELD_STATUS.SUPERVISOR,
            technician_user_id: supervisor.id,
            consumption_id: null,
            issued_at: new Date(),
          },
        });
      }
    });

    await this.logSlip('STOCK_ISSUED', actor, supervisor.id, batchId, lines, dto.reference, dto.request_id);
    return this.batch(batchId);
  }

  /**
   * Checks an Excel file of ONT serials before they are issued. Nothing is written.
   * Confirming still goes through issue(), so the slip, quantities, and audit stay the same.
   */
  async previewOntIssue(buffer: Buffer) {
    const sheet = await readOntWorkbook(buffer);
    const serials = [
      ...new Set(sheet.map((row) => normalizeSerial(row.serialRaw)).filter((serial): serial is string => Boolean(serial))),
    ];
    const [items, units] = await Promise.all([
      this.prisma.inventoryItem.findMany({
        where: { active: true },
        select: { id: true, code: true, name: true, category: true, serialized: true, active: true },
      }),
      serials.length
        ? this.prisma.serialUnit.findMany({
            where: { serial_number: { in: serials } },
            select: { serial_number: true, item_id: true, status: true, technician_user_id: true },
          })
        : Promise.resolve([]),
    ]);
    const holderIds = [...new Set(units.map((unit) => unit.technician_user_id).filter((id): id is string => Boolean(id)))];
    const holders = holderIds.length
      ? await this.prisma.user.findMany({ where: { id: { in: holderIds } }, select: { id: true, name: true } })
      : [];
    const names = new Map(holders.map((holder) => [holder.id, holder.name]));
    const rows = classifyOntIssueRows(
      sheet,
      items,
      units.map((unit) => ({
        serial_number: unit.serial_number,
        item_id: unit.item_id,
        status: unit.status,
        holder_name: unit.technician_user_id ? names.get(unit.technician_user_id) ?? null : null,
      })),
    );
    return {
      rows,
      valid: rows.filter((row) => row.ok).length,
      invalid: rows.filter((row) => !row.ok).length,
    };
  }

  /** Any holder → store (good or faulty). A supervisor can only return their own stock. */
  async returnStock(actor: StockActor, dto: StockReturnDto) {
    this.assertOwnStock(actor, dto.technician_user_id, 'You can only return your own stock to the store.');
    const holder = await this.findHolder(dto.technician_user_id);
    const batchId = `ret:${dto.idempotency_key}`;
    if (await this.batchExists(batchId)) {
      return this.batch(batchId);
    }
    const lines = await this.prepare(dto.lines);

    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, [holder.id]);
      await this.assertHolds(tx, holder, lines, {
        holds: `${holder.name} only holds`,
        missing: `is not held by ${holder.name}`,
      });
      for (const line of lines) {
        await this.writeMovements(
          tx,
          { ...this.base(actor, batchId, 'RETURN', holder.id, null, dto), condition: line.condition },
          [line],
        );
        if (line.serials.length) {
          await tx.serialUnit.updateMany({
            where: { serial_number: { in: line.serials } },
            data: { status: line.condition === 'FAULTY' ? 'FAULTY' : 'RETURNED', technician_user_id: null },
          });
        }
      }
    });

    await this.logSlip('STOCK_RETURNED', actor, holder.id, batchId, lines, dto.reference);
    return this.batch(batchId);
  }

  /** Supervisor → technician, from the supervisor's own stock. */
  async handOut(actor: StockActor, dto: StockHandoverDto) {
    const supervisor = await this.actingSupervisor(actor);
    const technician = await this.findHolder(dto.technician_user_id, 'TECHNICIAN');
    const batchId = `hnd:${dto.idempotency_key}`;
    if (await this.batchExists(batchId)) {
      return this.batch(batchId);
    }
    const lines = await this.prepare(dto.lines);

    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, [supervisor.id, technician.id]);
      await this.assertHolds(tx, supervisor, lines, { holds: 'you only hold', missing: 'is not in your stock' });
      await this.writeMovements(tx, this.base(actor, batchId, 'ISSUE', technician.id, supervisor.id, dto), lines);
      const serials = lines.flatMap((line) => line.serials);
      if (serials.length) {
        await tx.serialUnit.updateMany({
          where: { serial_number: { in: serials } },
          data: { status: HELD_STATUS.TECHNICIAN, technician_user_id: technician.id, issued_at: new Date() },
        });
      }
    });

    await this.logSlip('STOCK_HANDED_OUT', actor, technician.id, batchId, lines, dto.reference);
    return this.batch(batchId);
  }

  /**
   * Records items a technician already has. Nothing is taken from the supervisor's stock.
   * A serial already held, installed, or returned as faulty is refused.
   */
  async recordHeld(actor: StockActor, dto: StockHandoverDto) {
    const supervisor = await this.actingSupervisor(actor);
    const technician = await this.findHolder(dto.technician_user_id, 'TECHNICIAN');
    const batchId = `hld:${dto.idempotency_key}`;
    if (await this.batchExists(batchId)) {
      return this.batch(batchId);
    }
    const lines = await this.prepare(dto.lines);
    const extra = dto.notes?.trim();
    const notes = extra ? `Already held by the technician. ${extra}` : 'Already held by the technician.';

    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, [technician.id, supervisor.id]);
      await this.assertInStore(tx, lines);
      await this.writeMovements(
        tx,
        this.base(actor, batchId, 'ISSUE', technician.id, null, { reference: dto.reference, notes }),
        lines,
      );
      for (const serial of lines.flatMap((line) => line.serials)) {
        const line = lines.find((candidate) => candidate.serials.includes(serial))!;
        await tx.serialUnit.upsert({
          where: { serial_number: serial },
          create: {
            serial_number: serial,
            item_id: line.item.id,
            status: HELD_STATUS.TECHNICIAN,
            technician_user_id: technician.id,
          },
          update: {
            status: HELD_STATUS.TECHNICIAN,
            technician_user_id: technician.id,
            consumption_id: null,
            issued_at: new Date(),
          },
        });
      }
    });

    await this.logSlip('STOCK_RECORDED', actor, technician.id, batchId, lines, dto.reference);
    return this.batch(batchId);
  }

  /** Technician → supervisor: unused, good items go back into the supervisor's stock. */
  async takeBack(actor: StockActor, dto: StockHandoverDto) {
    const supervisor = await this.actingSupervisor(actor);
    const technician = await this.findHolder(dto.technician_user_id, 'TECHNICIAN');
    const batchId = `tkb:${dto.idempotency_key}`;
    if (await this.batchExists(batchId)) {
      return this.batch(batchId);
    }
    const lines = await this.prepare(dto.lines);

    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, [supervisor.id, technician.id]);
      await this.assertHolds(tx, technician, lines, {
        holds: `${technician.name} only holds`,
        missing: `is not held by ${technician.name}`,
      });
      await this.writeMovements(
        tx,
        { ...this.base(actor, batchId, 'RETURN', technician.id, supervisor.id, dto), condition: 'GOOD' },
        lines,
      );
      const serials = lines.flatMap((line) => line.serials);
      if (serials.length) {
        await tx.serialUnit.updateMany({
          where: { serial_number: { in: serials } },
          data: { status: HELD_STATUS.SUPERVISOR, technician_user_id: supervisor.id },
        });
      }
    });

    await this.logSlip('STOCK_TAKEN_BACK', actor, technician.id, batchId, lines, dto.reference);
    return this.batch(batchId);
  }

  /**
   * One confirm: unused good items move back to the supervisor, and unrecorded items are
   * added on the technician. Both slips commit together, or neither does. A repeated key
   * returns the saved result and writes nothing.
   */
  async reconcile(actor: StockActor, dto: StockReconcileDto): Promise<ReconcileResult> {
    const supervisor = await this.actingSupervisor(actor);
    const technician = await this.findHolder(dto.technician_user_id, 'TECHNICIAN');
    const takeLines = dto.take_back?.length ? await this.prepare(dto.take_back) : [];
    const recordLines = dto.record?.length ? await this.prepare(dto.record) : [];
    const removeLines = dto.remove?.length ? await this.prepare(dto.remove) : [];
    if (!takeLines.length && !recordLines.length && !removeLines.length) {
      throw new BadRequestException('Choose something to take back, record, or remove.');
    }
    const reason = dto.reason?.trim() ?? '';
    if (removeLines.length && reason.length < 3) {
      throw new BadRequestException('Enter a reason for removing this stock.');
    }
    const takenSerials = new Set(takeLines.flatMap((line) => line.serials));
    const removedSerials = new Set(removeLines.flatMap((line) => line.serials));
    for (const serial of recordLines.flatMap((line) => line.serials)) {
      if (takenSerials.has(serial)) {
        throw new BadRequestException(`Serial ${serial} cannot be taken back and recorded.`);
      }
      if (removedSerials.has(serial)) {
        throw new BadRequestException(`Serial ${serial} cannot be removed and recorded.`);
      }
    }
    for (const serial of removedSerials) {
      if (takenSerials.has(serial)) {
        throw new BadRequestException(`Serial ${serial} cannot be taken back and removed.`);
      }
    }
    const takeId = takeLines.length ? `tkb:${dto.idempotency_key}` : null;
    const holdId = recordLines.length ? `hld:${dto.idempotency_key}` : null;
    const removeId = removeLines.length ? `rmv:${dto.idempotency_key}` : null;
    const extra = dto.notes?.trim();
    const recordNotes = extra ? `Already held by the technician. ${extra}` : 'Already held by the technician.';

    return this.prisma.$transaction(async (tx) => {
      await this.lock(tx, [technician.id, supervisor.id]);
      const saved = await this.savedReconcile(tx, takeId, holdId, removeId);
      if (saved) return saved;

      const leaving = mergeLines([...takeLines, ...removeLines]);
      if (leaving.length) {
        await this.assertHolds(tx, technician, leaving, {
          holds: `${technician.name} only holds`,
          missing: `is not held by ${technician.name}`,
        });
      }
      if (removeLines.length) {
        await this.assertNotPosted(tx, removeLines.flatMap((line) => line.serials));
      }
      if (recordLines.length) {
        await this.assertInStore(tx, recordLines);
      }
      const unchanged = await this.unchangedAfterTakeBack(tx, technician.id, leaving);

      if (takeId) {
        await this.writeMovements(
          tx,
          { ...this.base(actor, takeId, 'RETURN', technician.id, supervisor.id, dto), condition: 'GOOD' },
          takeLines,
        );
        const serials = takeLines.flatMap((line) => line.serials);
        if (serials.length) {
          await tx.serialUnit.updateMany({
            where: { serial_number: { in: serials } },
            data: { status: HELD_STATUS.SUPERVISOR, technician_user_id: supervisor.id },
          });
        }
      }
      if (removeId) {
        const serials = removeLines.flatMap((line) => line.serials);
        await this.writeMovements(tx, this.base(actor, removeId, 'REMOVE', technician.id, null, { notes: reason }), removeLines);
        if (serials.length) {
          const removed = await tx.serialUnit.deleteMany({
            where: {
              serial_number: { in: serials },
              status: HELD_STATUS.TECHNICIAN,
              technician_user_id: technician.id,
            },
          });
          if (removed.count !== serials.length) {
            throw new ConflictException('This stock changed. Refresh and try again.');
          }
        }
      }
      if (holdId) {
        await this.writeMovements(
          tx,
          this.base(actor, holdId, 'ISSUE', technician.id, null, { reference: dto.reference, notes: recordNotes }),
          recordLines,
        );
        for (const serial of recordLines.flatMap((line) => line.serials)) {
          const line = recordLines.find((candidate) => candidate.serials.includes(serial))!;
          await tx.serialUnit.upsert({
            where: { serial_number: serial },
            create: {
              serial_number: serial,
              item_id: line.item.id,
              status: HELD_STATUS.TECHNICIAN,
              technician_user_id: technician.id,
            },
            update: {
              status: HELD_STATUS.TECHNICIAN,
              technician_user_id: technician.id,
              consumption_id: null,
              issued_at: new Date(),
            },
          });
        }
      }

      const result: ReconcileResult = {
        replayed: false,
        taken_back: takeId ? { batch_id: takeId, lines: slipLines(takeLines) } : null,
        recorded: holdId ? { batch_id: holdId, lines: slipLines(recordLines) } : null,
        removed: removeId ? { batch_id: removeId, lines: slipLines(removeLines) } : null,
        unchanged,
      };
      if (takeId) {
        const logged = await this.logSlip(
          'STOCK_TAKEN_BACK',
          actor,
          technician.id,
          takeId,
          takeLines,
          dto.reference,
          undefined,
          tx,
          { unchanged },
        );
        if (!logged) throw new ConflictException('This adjustment was already recorded.');
      }
      if (holdId) {
        const logged = await this.logSlip(
          'STOCK_RECORDED',
          actor,
          technician.id,
          holdId,
          recordLines,
          dto.reference,
          undefined,
          tx,
          { unchanged },
        );
        if (!logged) throw new ConflictException('This adjustment was already recorded.');
      }
      if (removeId) {
        const logged = await this.logSlip(
          'STOCK_REMOVED',
          actor,
          technician.id,
          removeId,
          removeLines,
          undefined,
          undefined,
          tx,
          { unchanged },
        );
        if (!logged) throw new ConflictException('This adjustment was already recorded.');
      }
      return result;
    });
  }

  /**
   * Deletes a wrong entry. A supervisor can remove stock they hold, or stock a technician holds.
   * The store can remove a supervisor's unused issue, or a serial already back in the store.
   * A serial on a ticket stays until that line is reversed. The store still takes a technician's
   * stock back before deleting it.
   */
  async remove(actor: StockActor, dto: StockRemoveDto) {
    const reason = dto.reason?.trim() ?? '';
    if (reason.length < 3) {
      throw new BadRequestException('Enter a reason for removing this stock.');
    }
    const asHolder = holderKind(actor.access) === 'SUPERVISOR';
    const asStore = Boolean(actor.access?.store || actor.access?.full) && !asHolder;
    if (!asHolder && !asStore) {
      throw new ForbiddenException('You cannot remove stock.');
    }
    const batchId = `rmv:${dto.idempotency_key}`;
    if (await this.batchExists(batchId)) {
      return this.batch(batchId);
    }
    const lines = await this.prepare(dto.lines);

    if (!dto.technician_user_id) {
      if (!asStore) {
        throw new ForbiddenException('You can only remove stock you hold.');
      }
      await this.prisma.$transaction(async (tx) => {
        await this.removeStoreSerials(tx, actor, batchId, lines, reason);
      });
      await this.logSlip('STOCK_REMOVED', actor, actor.id, batchId, lines, undefined);
      return this.batch(batchId);
    }

    if (asHolder && dto.technician_user_id !== actor.id) {
      const target = await this.findHolder(dto.technician_user_id).catch(() => null);
      if (!target || target.kind !== 'TECHNICIAN') {
        throw new ForbiddenException('You can only remove your own stock.');
      }
      return this.removeHeld(actor, batchId, target, lines, reason);
    }
    const holder = await this.findHolder(dto.technician_user_id);
    if (!asHolder && holder.kind !== 'SUPERVISOR') {
      throw new BadRequestException('This stock is with a technician. Take it back before removing it.');
    }
    return this.removeHeld(actor, batchId, holder, lines, reason);
  }

  /** Takes unused stock off a supervisor or a technician and deletes those serials. */
  private async removeHeld(
    actor: StockActor,
    batchId: string,
    holder: Holder,
    lines: PreparedLine[],
    reason: string,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, [holder.id]);
      await this.assertHolds(tx, holder, lines, {
        holds: `${holder.name} only holds`,
        missing: `is not held by ${holder.name}`,
      });
      const serials = lines.flatMap((line) => line.serials);
      await this.assertNotPosted(tx, serials);
      await this.writeMovements(tx, this.base(actor, batchId, 'REMOVE', holder.id, null, { notes: reason }), lines);
      if (serials.length) {
        const removed = await tx.serialUnit.deleteMany({
          where: {
            serial_number: { in: serials },
            status: HELD_STATUS[holder.kind],
            technician_user_id: holder.id,
          },
        });
        if (removed.count !== serials.length) {
          throw new ConflictException('This stock changed. Refresh and try again.');
        }
      }
    });

    await this.logSlip('STOCK_REMOVED', actor, holder.id, batchId, lines, undefined);
    return this.batch(batchId);
  }

  /**
   * Called inside the ticket-posting transaction: the technician may only record
   * what they were handed and still hold.
   */
  async assertCanDraw(tx: Prisma.TransactionClient, technicianId: string, draws: StockDraw[]) {
    await this.lock(tx, [technicianId]);
    const bulk = draws.filter((draw) => !draw.item.serialized);
    if (bulk.length) {
      const totals = await this.totals(
        { technicianIds: [technicianId], itemIds: [...new Set(bulk.map((draw) => draw.item.id))] },
        tx,
      );
      const requested = new Map<string, number>();
      for (const draw of bulk) {
        requested.set(draw.item.id, round2((requested.get(draw.item.id) ?? 0) + draw.quantity));
      }
      for (const [itemId, quantity] of requested) {
        const draw = bulk.find((candidate) => candidate.item.id === itemId)!;
        const inHand = Math.max(0, totals.find((entry) => entry.item_id === itemId)?.in_hand ?? 0);
        if (quantity > inHand) {
          throw new BadRequestException(
            inHand > 0
              ? `${draw.item.name}: you only have ${inHand} ${draw.item.consumption_uom} issued. Ask your supervisor for more.`
              : `${draw.item.name} has not been issued to you. Ask your supervisor to hand it to you first.`,
          );
        }
      }
    }
    const serialDraws = draws.filter((draw) => draw.item.serialized && draw.serial);
    if (serialDraws.length) {
      const units = await tx.serialUnit.findMany({
        where: { serial_number: { in: serialDraws.map((draw) => draw.serial!) } },
      });
      for (const draw of serialDraws) {
        const unit = units.find((candidate) => candidate.serial_number === draw.serial);
        if (!unit || unit.status !== 'WITH_TECHNICIAN' || unit.technician_user_id !== technicianId) {
          throw new BadRequestException(
            `Serial ${draw.serial} is not issued to you. Pick one of your issued ${draw.item.name} serials, or ask your supervisor to hand it to you.`,
          );
        }
        if (unit.item_id !== draw.item.id) {
          throw new BadRequestException(`Serial ${draw.serial} is not a ${draw.item.name}.`);
        }
      }
    }
  }

  /** True when the serial is issued to this technician and not yet installed. */
  async holdsSerial(technicianId: string, serial: string): Promise<boolean> {
    const unit = await this.prisma.serialUnit.findUnique({ where: { serial_number: serial } });
    return unit?.status === 'WITH_TECHNICIAN' && unit.technician_user_id === technicianId;
  }

  /** Whoever holds a serial right now (supervisor or technician, not yet installed). */
  async holderOf(tx: Prisma.TransactionClient, serial: string): Promise<string | null> {
    const unit = await tx.serialUnit.findUnique({
      where: { serial_number: serial },
      select: { status: true, technician_user_id: true },
    });
    return unit && HELD_STATUSES.includes(unit.status) ? unit.technician_user_id : null;
  }

  markConsumed(tx: Prisma.TransactionClient, serial: string, consumptionId: string) {
    return tx.serialUnit.update({
      where: { serial_number: serial },
      data: { status: 'CONSUMED', consumption_id: consumptionId },
    });
  }

  /** A reversed ticket line puts the serial back with whoever held it. */
  async releaseConsumption(tx: Prisma.TransactionClient, consumptionId: string) {
    const unit = await tx.serialUnit.findUnique({
      where: { consumption_id: consumptionId },
      select: { technician_user_id: true },
    });
    if (!unit) return;
    const holder = unit.technician_user_id
      ? await tx.user.findUnique({ where: { id: unit.technician_user_id }, select: { role: HOLDER_ROLE_SELECT } })
      : null;
    await tx.serialUnit.updateMany({
      where: { consumption_id: consumptionId, status: 'CONSUMED' },
      data: {
        status: holderKind(holder?.role) === 'SUPERVISOR' ? HELD_STATUS.SUPERVISOR : HELD_STATUS.TECHNICIAN,
        consumption_id: null,
      },
    });
  }

  /** Can correct consumption and see everyone's stock, not just their own. */
  isInventoryTeam(actor: StockActor) {
    return can(actor.access, 'inventory_consumption', 'EDIT');
  }

  async batch(batchId: string) {
    const movements = await this.prisma.technicianStockMovement.findMany({
      where: { batch_id: batchId },
      orderBy: { created_at: 'asc' },
    });
    if (!movements.length) {
      throw new NotFoundException('Stock slip not found');
    }
    return {
      batch_id: batchId,
      type: movements[0].type,
      technician_user_id: movements[0].technician_user_id,
      counterparty_user_id: movements[0].counterparty_user_id,
      created_at: movements[0].created_at,
      lines: movements.map((movement) => ({
        item_id: movement.item_id,
        item_name: movement.item_name,
        quantity: Number(movement.quantity),
        uom: movement.uom,
        serial_number: movement.serial_number,
        condition: movement.condition,
      })),
    };
  }

  private base(
    actor: StockActor,
    batchId: string,
    type: StockMovementType,
    holderId: string,
    counterpartyId: string | null,
    dto: { reference?: string; notes?: string },
  ): MovementBase {
    return {
      batch_id: batchId,
      type,
      technician_user_id: holderId,
      counterparty_user_id: counterpartyId,
      reference: dto.reference?.trim() || null,
      notes: dto.notes?.trim() || null,
      performed_by_user_id: actor.id,
    };
  }

  private async writeMovements(tx: Prisma.TransactionClient, base: MovementBase, lines: PreparedLine[]) {
    for (const line of lines) {
      const row = { ...base, item_id: line.item.id, item_name: line.item.name, uom: line.item.consumption_uom };
      if (line.item.serialized) {
        await tx.technicianStockMovement.createMany({
          data: line.serials.map((serial) => ({ ...row, quantity: new Prisma.Decimal(1), serial_number: serial })),
        });
      } else {
        await tx.technicianStockMovement.create({ data: { ...row, quantity: new Prisma.Decimal(line.quantity) } });
      }
    }
  }

  /** New serials, or serials back in the store in good condition. */
  private async assertInStore(tx: Prisma.TransactionClient, lines: PreparedLine[]) {
    const serials = lines.flatMap((line) => line.serials);
    if (!serials.length) return;
    const [existing, installed] = await Promise.all([
      tx.serialUnit.findMany({ where: { serial_number: { in: serials } } }),
      tx.ticketInventoryConsumption.findFirst({
        where: {
          status: 'POSTED',
          OR: serials.map((serial) => ({ serial_number: { equals: serial, mode: 'insensitive' as const } })),
        },
        select: { serial_number: true, sr_number: true, crm_ticket_id: true },
      }),
    ]);
    if (installed) {
      throw new ConflictException(
        `Serial ${installed.serial_number} is already installed on SR ${installed.sr_number ?? installed.crm_ticket_id}.`,
      );
    }
    for (const unit of existing) {
      const line = lines.find((candidate) => candidate.serials.includes(unit.serial_number))!;
      if (unit.status !== 'RETURNED') {
        throw new ConflictException(`Serial ${unit.serial_number} ${SERIAL_STATUS_TEXT[unit.status]}.`);
      }
      if (unit.item_id !== line.item.id) {
        throw new ConflictException(`Serial ${unit.serial_number} belongs to a different item.`);
      }
    }
  }

  /** A serial already recorded on a ticket stays until that line is reversed. */
  private async assertNotPosted(
    tx: Prisma.TransactionClient,
    serials: string[],
  ) {
    if (!serials.length) return;
    const installed = await tx.ticketInventoryConsumption.findFirst({
      where: {
        status: 'POSTED',
        OR: serials.map((serial) => ({ serial_number: { equals: serial, mode: 'insensitive' as const } })),
      },
      select: { serial_number: true, sr_number: true, crm_ticket_id: true },
    });
    if (installed) {
      throw new ConflictException(this.postedSerialMessage(installed));
    }
  }

  private postedSerialMessage(installed: { serial_number: string | null; sr_number: string | null; crm_ticket_id: string }) {
    const ticket = installed.sr_number ?? installed.crm_ticket_id;
    return `Serial ${installed.serial_number} is on ticket ${ticket}. Reverse that line before removing it.`;
  }

  /** Serials that are already back in the store. Quantity items have no store balance to delete. */
  private async removeStoreSerials(
    tx: Prisma.TransactionClient,
    actor: StockActor,
    batchId: string,
    lines: PreparedLine[],
    reason: string,
  ) {
    if (lines.some((line) => !line.item.serialized)) {
      throw new BadRequestException('Choose the supervisor who still holds that item.');
    }
    const serials = lines.flatMap((line) => line.serials);
    const units = await tx.serialUnit.findMany({ where: { serial_number: { in: serials } } });
    for (const serial of serials) {
      const unit = units.find((candidate) => candidate.serial_number === serial);
      const line = lines.find((candidate) => candidate.serials.includes(serial))!;
      if (!unit) {
        throw new BadRequestException(`Serial ${serial} is not in the store.`);
      }
      if (unit.status !== 'RETURNED' && unit.status !== 'FAULTY') {
        throw new BadRequestException(
          unit.status === 'CONSUMED'
            ? `Serial ${serial} is on a ticket. Reverse that line before removing it.`
            : unit.status === 'WITH_TECHNICIAN'
              ? `Serial ${serial} is with a technician. Take it back before removing it.`
              : `Serial ${serial} is still with a supervisor. Remove it from their stock.`,
        );
      }
      if (unit.item_id !== line.item.id) {
        throw new BadRequestException(`Serial ${serial} is not a ${line.item.name}.`);
      }
    }
    await this.assertNotPosted(tx, serials);
    const removed = await tx.serialUnit.deleteMany({
      where: { serial_number: { in: serials }, status: { in: ['RETURNED', 'FAULTY'] } },
    });
    if (removed.count !== serials.length) {
      throw new ConflictException('This stock changed. Refresh and try again.');
    }
    for (const line of lines) {
      await tx.technicianStockMovement.createMany({
        data: line.serials.map((serial) => ({
          batch_id: batchId,
          type: 'REMOVE' as const,
          technician_user_id: actor.id,
          counterparty_user_id: null,
          item_id: line.item.id,
          item_name: line.item.name,
          quantity: new Prisma.Decimal(0),
          uom: line.item.consumption_uom,
          serial_number: serial,
          reference: null,
          notes: reason,
          performed_by_user_id: actor.id,
        })),
      });
    }
  }

  /** The holder has every listed serial and enough of each bulk item. */
  private async assertHolds(
    tx: Prisma.TransactionClient,
    holder: Holder,
    lines: PreparedLine[],
    text: { holds: string; missing: string },
  ) {
    const bulk = lines.filter((line) => !line.item.serialized);
    if (bulk.length) {
      const totals = await this.totals(
        { technicianIds: [holder.id], itemIds: [...new Set(bulk.map((line) => line.item.id))] },
        tx,
      );
      const requested = new Map<string, number>();
      for (const line of bulk) {
        requested.set(line.item.id, round2((requested.get(line.item.id) ?? 0) + line.quantity));
      }
      for (const [itemId, quantity] of requested) {
        const line = bulk.find((candidate) => candidate.item.id === itemId)!;
        const inHand = Math.max(0, totals.find((entry) => entry.item_id === itemId)?.in_hand ?? 0);
        if (quantity > inHand) {
          throw new BadRequestException(`${line.item.name}: ${text.holds} ${inHand} ${line.item.consumption_uom}.`);
        }
      }
    }
    const serials = lines.flatMap((line) => line.serials);
    if (!serials.length) return;
    const units = await tx.serialUnit.findMany({ where: { serial_number: { in: serials } } });
    for (const serial of serials) {
      const unit = units.find((candidate) => candidate.serial_number === serial);
      if (!unit || !HELD_STATUSES.includes(unit.status) || unit.technician_user_id !== holder.id) {
        throw new BadRequestException(`Serial ${serial} ${text.missing}.`);
      }
      const line = lines.find((candidate) => candidate.serials.includes(serial))!;
      if (unit.item_id !== line.item.id) {
        throw new BadRequestException(`Serial ${serial} is not a ${line.item.name}.`);
      }
    }
  }

  private async prepare(lines: (StockLineDto | StockReturnLineDto)[]): Promise<PreparedLine[]> {
    const prepared: PreparedLine[] = [];
    const seenSerials = new Set<string>();
    for (const line of lines) {
      const item = await this.items.findActive(line.item_id);
      const condition = 'condition' in line ? line.condition : undefined;
      if (item.serialized) {
        const serials = (line.serial_numbers ?? []).map((value) => normalizeSerial(value)).filter(
          (value): value is string => Boolean(value),
        );
        if (!serials.length) {
          throw new BadRequestException(`${item.name}: enter the serial number of every unit.`);
        }
        for (const serial of serials) {
          if (!SERIAL_PATTERN.test(serial)) {
            throw new BadRequestException(`${item.name}: "${serial}" is not a valid serial number.`);
          }
          if (seenSerials.has(serial)) {
            throw new BadRequestException(`Serial ${serial} is listed twice.`);
          }
          seenSerials.add(serial);
        }
        prepared.push({ item, quantity: serials.length, serials, condition });
        continue;
      }
      if (line.serial_numbers?.length) {
        throw new BadRequestException(`${item.name} is not tracked by serial number.`);
      }
      const factor = line.unit === 'STOCK' ? Number(item.conversion_factor) || 1 : 1;
      const quantity = round2((line.quantity ?? 0) * factor);
      if (!(quantity > 0)) {
        throw new BadRequestException(`${item.name}: enter a quantity greater than zero.`);
      }
      if (!item.allow_decimal && !Number.isInteger(quantity)) {
        throw new BadRequestException(`${item.name} is counted in whole ${item.consumption_uom.toLowerCase()}s.`);
      }
      prepared.push({ item, quantity, serials: [], condition });
    }
    return prepared;
  }

  private async findHolder(id: string, kind?: HolderKind): Promise<Holder> {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, name: true, email: true, is_active: true, role: HOLDER_ROLE_SELECT },
    });
    const found = user?.is_active ? holderKind(user.role) : null;
    if (!user || !found || (kind && found !== kind)) {
      throw new NotFoundException(
        kind === 'SUPERVISOR'
          ? 'Supervisor not found or inactive. The store issues stock to supervisors, who hand it to technicians.'
          : kind === 'TECHNICIAN'
            ? 'Technician not found or inactive'
            : 'Supervisor or technician not found or inactive',
      );
    }
    return { id: user.id, name: user.name?.trim() || user.email, kind: found };
  }

  /** Supervisors take and return stock for themselves. The inventory team can move anyone's. */
  private assertOwnStock(actor: StockActor, holderId: string, message: string) {
    if (holderKind(actor.access) === 'SUPERVISOR' && holderId !== actor.id) {
      throw new ForbiddenException(message);
    }
  }

  private async actingSupervisor(actor: StockActor): Promise<Holder> {
    if (holderKind(actor.access) !== 'SUPERVISOR') {
      throw new ForbiddenException('Only supervisors hand stock to technicians.');
    }
    return this.findHolder(actor.id, 'SUPERVISOR');
  }

  private async batchExists(batchId: string) {
    const found = await this.prisma.technicianStockMovement.findFirst({
      where: { batch_id: batchId },
      select: { id: true },
    });
    return Boolean(found);
  }

  /** Serializes stock changes per holder so two posts cannot overdraw; sorted to avoid deadlocks. */
  private async lock(tx: Prisma.TransactionClient, holderIds: string[]) {
    for (const id of [...new Set(holderIds)].sort()) {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`stock:${id}`}))::text`;
    }
  }

  /** Holdings that stay with the technician after the take-back lines, before anything new is recorded. */
  private async unchangedAfterTakeBack(
    tx: Prisma.TransactionClient,
    technicianId: string,
    takeLines: PreparedLine[],
  ): Promise<ReconcileLine[]> {
    const [units, totals] = await Promise.all([
      tx.serialUnit.findMany({
        where: { technician_user_id: technicianId, status: 'WITH_TECHNICIAN' },
        select: { serial_number: true, item_id: true },
      }),
      this.totals({ technicianIds: [technicianId] }, tx),
    ]);
    const itemIds = [
      ...new Set([
        ...units.map((unit) => unit.item_id),
        ...totals.filter((entry) => entry.technician_user_id === technicianId).map((entry) => entry.item_id),
      ]),
    ];
    const items = itemIds.length
      ? await tx.inventoryItem.findMany({
          where: { id: { in: itemIds } },
          select: { id: true, name: true, consumption_uom: true, serialized: true },
        })
      : [];
    const itemOf = new Map(items.map((item) => [item.id, item]));
    const takenSerials = new Set(takeLines.flatMap((line) => line.serials));
    const takenQty = new Map<string, number>();
    for (const line of takeLines) {
      if (!line.item.serialized) {
        takenQty.set(line.item.id, round2((takenQty.get(line.item.id) ?? 0) + line.quantity));
      }
    }
    const unchanged: ReconcileLine[] = [];
    for (const unit of units) {
      if (takenSerials.has(unit.serial_number)) continue;
      const item = itemOf.get(unit.item_id);
      unchanged.push({
        item_id: unit.item_id,
        item_name: item?.name ?? unit.item_id,
        quantity: 1,
        uom: item?.consumption_uom ?? 'Unit',
        serial_number: unit.serial_number,
      });
    }
    for (const entry of totals) {
      if (entry.technician_user_id !== technicianId || !(entry.in_hand > 0)) continue;
      const item = itemOf.get(entry.item_id);
      if (!item || item.serialized) continue;
      const left = round2(entry.in_hand - (takenQty.get(entry.item_id) ?? 0));
      if (!(left > 0)) continue;
      unchanged.push({
        item_id: entry.item_id,
        item_name: item.name,
        quantity: left,
        uom: item.consumption_uom,
        serial_number: null,
      });
    }
    return unchanged;
  }

  /** A key already stored for either side of this confirm. Nothing new is written. */
  private async savedReconcile(
    db: Db,
    takeId: string | null,
    holdId: string | null,
    removeId: string | null,
  ): Promise<ReconcileResult | null> {
    const [takeHit, holdHit, removeHit] = await Promise.all([
      takeId
        ? db.technicianStockMovement.findFirst({ where: { batch_id: takeId }, select: { id: true } })
        : null,
      holdId
        ? db.technicianStockMovement.findFirst({ where: { batch_id: holdId }, select: { id: true } })
        : null,
      removeId
        ? db.technicianStockMovement.findFirst({ where: { batch_id: removeId }, select: { id: true } })
        : null,
    ]);
    if (!takeHit && !holdHit && !removeHit) return null;
    const keys = [takeId, holdId, removeId].filter((key): key is string => Boolean(key));
    const audits = await db.integrationAuditLog.findMany({
      where: { idempotency_key: { in: keys } },
      select: { new_state: true },
    });
    const unchanged = audits
      .map((row) => (row.new_state as { unchanged?: ReconcileLine[] } | null)?.unchanged)
      .find((lines): lines is ReconcileLine[] => Array.isArray(lines));
    return {
      replayed: true,
      taken_back: await this.readSlip(db, takeHit ? takeId : null),
      recorded: await this.readSlip(db, holdHit ? holdId : null),
      removed: await this.readSlip(db, removeHit ? removeId : null),
      unchanged: unchanged ?? [],
    };
  }

  private async readSlip(db: Db, batchId: string | null): Promise<ReconcileSlip | null> {
    if (!batchId) return null;
    const movements = await db.technicianStockMovement.findMany({
      where: { batch_id: batchId },
      orderBy: { created_at: 'asc' },
    });
    if (!movements.length) return null;
    return {
      batch_id: batchId,
      lines: movements.map((movement) => ({
        item_id: movement.item_id,
        item_name: movement.item_name,
        quantity: Number(movement.quantity),
        uom: movement.uom,
        serial_number: movement.serial_number,
      })),
    };
  }

  private logSlip(
    action: string,
    actor: StockActor,
    holderId: string,
    batchId: string,
    lines: PreparedLine[],
    reference?: string,
    requestId?: string,
    tx?: Prisma.TransactionClient,
    extra?: Record<string, unknown>,
  ) {
    return this.audit.log(
      {
        entity_type: 'technician_stock',
        entity_id: holderId,
        action,
        actor_user_id: actor.id,
        new_state: {
          reference: reference?.trim() || null,
          request_id: requestId ?? null,
          lines: lines.map((line) => ({
            item_code: line.item.code,
            quantity: line.quantity,
            uom: line.item.consumption_uom,
            serial_numbers: line.serials,
            condition: line.condition ?? null,
          })),
          ...extra,
        },
        idempotency_key: batchId,
      },
      ...(tx ? [tx] : []),
    );
  }
}

export type ReconcileLine = {
  item_id: string;
  item_name: string;
  quantity: number;
  uom: string;
  serial_number: string | null;
};

type ReconcileSlip = { batch_id: string; lines: ReconcileLine[] };

export type ReconcileResult = {
  replayed: boolean;
  taken_back: ReconcileSlip | null;
  recorded: ReconcileSlip | null;
  removed: ReconcileSlip | null;
  unchanged: ReconcileLine[];
};

function mergeLines(lines: PreparedLine[]): PreparedLine[] {
  const merged = new Map<string, PreparedLine>();
  for (const line of lines) {
    const existing = merged.get(line.item.id);
    if (!existing) {
      merged.set(line.item.id, { ...line, serials: [...line.serials] });
      continue;
    }
    existing.quantity = round2(existing.quantity + line.quantity);
    existing.serials = [...existing.serials, ...line.serials];
  }
  return [...merged.values()];
}

function slipLines(lines: PreparedLine[]): ReconcileLine[] {
  return lines.flatMap((line) =>
    line.item.serialized
      ? line.serials.map((serial) => ({
          item_id: line.item.id,
          item_name: line.item.name,
          quantity: 1,
          uom: line.item.consumption_uom,
          serial_number: serial,
        }))
      : [
          {
            item_id: line.item.id,
            item_name: line.item.name,
            quantity: line.quantity,
            uom: line.item.consumption_uom,
            serial_number: null,
          },
        ],
  );
}

function dateRange(from?: Date | null, to?: Date | null) {
  if (!from && !to) return null;
  return { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
}

function latest(current: Date | null, next: Date | null | undefined): Date | null {
  if (!next) return current;
  return !current || next > current ? next : current;
}
