import { BadRequestException } from '@nestjs/common';
import { Workbook } from 'exceljs';
import { normalizeSerial, SERIAL_PATTERN } from './serial';

const MAX_ROWS = 500;
const ONT_NAME = /\bONT\b/i;

export type OntSheetRow = { row: number; itemCode: string; serialRaw: string };

export type OntCatalogItem = {
  id: string;
  code: string;
  name: string;
  category: string | null;
  serialized: boolean;
  active: boolean;
};

export type OntKnownUnit = {
  serial_number: string;
  item_id: string;
  status: string;
  holder_name: string | null;
};

export type OntPreviewRow = {
  row: number;
  item_code: string;
  item_id: string | null;
  item_name: string | null;
  serial: string | null;
  ok: boolean;
  error: string | null;
};

/** Blank workbook a supervisor fills: one ONT serial per row. */
export async function ontIssueTemplate(): Promise<Buffer> {
  const book = new Workbook();
  const sheet = book.addWorksheet('ONTs');
  sheet.columns = [
    { header: 'Item code', key: 'code', width: 24 },
    { header: 'Serial number', key: 'serial', width: 28 },
  ];
  sheet.getRow(1).font = { bold: true };
  sheet.addRow({ code: 'ONT_OOREDOO', serial: '48575443EXAMPLE1' });
  const help = book.addWorksheet('How to fill');
  help.getColumn(1).width = 88;
  [
    'One row per ONT. Delete the example row on the ONTs sheet before you upload.',
    'Item code is the code shown under the item name on the Stock page, such as ONT_OOREDOO.',
    'Serial number is the PON SN on the box, such as 48575443686AEC86.',
    'A new serial is added to your stock. A serial that someone already holds is rejected.',
    'Upload the file again after you fix any row the preview marks as a problem.',
  ].forEach((line, index) => {
    help.getCell(index + 1, 1).value = line;
  });
  const out = await book.xlsx.writeBuffer();
  return Buffer.from(out);
}

/** Reads the ONTs sheet. The example row in the template is ignored. */
export async function readOntWorkbook(buffer: Buffer): Promise<OntSheetRow[]> {
  const book = new Workbook();
  try {
    await book.xlsx.load(buffer as unknown as Parameters<Workbook['xlsx']['load']>[0]);
  } catch {
    throw new BadRequestException('That file is not an Excel workbook. Download the template and fill that in.');
  }
  const sheet = book.getWorksheet('ONTs') ?? book.worksheets[0];
  if (!sheet) throw new BadRequestException('The workbook has no sheet to read.');
  const header = sheet.getRow(1);
  const codeCol = columnOf(header, /item|code|model/) ?? 1;
  const serialCol = columnOf(header, /serial|pon|sn/) ?? 2;
  const rows: OntSheetRow[] = [];
  sheet.eachRow((excelRow, rowNumber) => {
    if (rowNumber === 1 && looksLikeHeader(excelRow)) return;
    const itemCode = cellText(excelRow.getCell(codeCol).value);
    const serialRaw = cellText(excelRow.getCell(serialCol).value);
    if (!itemCode && !serialRaw) return;
    if (itemCode.toUpperCase() === 'ONT_OOREDOO' && normalizeSerial(serialRaw) === '48575443EXAMPLE1') return;
    rows.push({ row: rowNumber, itemCode, serialRaw });
  });
  if (!rows.length) {
    throw new BadRequestException('The file has no ONT rows. Add one serial per row, then upload it again.');
  }
  if (rows.length > MAX_ROWS) {
    throw new BadRequestException(`A file can hold ${MAX_ROWS} ONTs. Split this one and upload each part.`);
  }
  return rows;
}

export function classifyOntIssueRows(
  rows: OntSheetRow[],
  items: OntCatalogItem[],
  units: OntKnownUnit[],
): OntPreviewRow[] {
  const byCode = new Map(items.filter((item) => item.active).map((item) => [item.code.toUpperCase(), item]));
  const bySerial = new Map(units.map((unit) => [unit.serial_number.toUpperCase(), unit]));
  const seen = new Map<string, number>();
  return rows.map((entry) => {
    const serial = normalizeSerial(entry.serialRaw);
    const code = entry.itemCode.trim();
    const fail = (error: string, item?: OntCatalogItem | null): OntPreviewRow => ({
      row: entry.row,
      item_code: code,
      item_id: item?.id ?? null,
      item_name: item?.name ?? null,
      serial,
      ok: false,
      error,
    });
    if (!code) return fail('Enter the item code.');
    if (!serial) return fail('Enter the serial number.');
    const item = byCode.get(code.toUpperCase()) ?? null;
    if (!item) return fail(`No item with code ${code} is in the inventory.`);
    if (!ONT_NAME.test(item.name) && !ONT_NAME.test(item.category ?? '')) {
      return fail(`${item.name} is not an ONT. This upload is only for ONTs.`, item);
    }
    if (!item.serialized) return fail(`${item.name} is not tracked by serial number.`, item);
    if (!SERIAL_PATTERN.test(serial)) return fail(`${serial} is not a valid ONT serial number.`, item);
    const first = seen.get(serial);
    if (first) return fail(`This serial is already on row ${first}.`, item);
    seen.set(serial, entry.row);
    const held = bySerial.get(serial.toUpperCase());
    if (held && !(held.status === 'RETURNED' && held.item_id === item.id)) {
      return fail(heldMessage(held, item), item);
    }
    return {
      row: entry.row,
      item_code: item.code,
      item_id: item.id,
      item_name: item.name,
      serial,
      ok: true,
      error: null,
    };
  });
}

function heldMessage(unit: OntKnownUnit, item: OntCatalogItem): string {
  const who = unit.holder_name ?? 'someone';
  if (unit.item_id !== item.id && unit.status !== 'RETURNED') {
    return `${unit.serial_number} is already registered as a different item.`;
  }
  switch (unit.status) {
    case 'WITH_SUPERVISOR':
      return `${unit.serial_number} is already issued to ${who}.`;
    case 'WITH_TECHNICIAN':
      return `${unit.serial_number} is already with ${who}.`;
    case 'CONSUMED':
      return `${unit.serial_number} is already installed on a ticket.`;
    case 'FAULTY':
      return `${unit.serial_number} was returned as faulty and cannot be issued.`;
    default:
      return `${unit.serial_number} is registered as a different item.`;
  }
}

function looksLikeHeader(row: { getCell(index: number): { value: unknown } }): boolean {
  const text = [1, 2, 3].map((index) => cellText(row.getCell(index).value)).join(' ');
  return /serial/i.test(text) && /item|code|model/i.test(text);
}

function columnOf(row: { getCell(index: number): { value: unknown } }, pattern: RegExp): number | null {
  for (let index = 1; index <= 6; index += 1) {
    if (pattern.test(cellText(row.getCell(index).value))) return index;
  }
  return null;
}

function cellText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (typeof value === 'object' && value && 'text' in value) return String((value as { text: unknown }).text ?? '').trim();
  if (typeof value === 'object' && value && 'result' in value) return cellText((value as { result: unknown }).result);
  return '';
}
