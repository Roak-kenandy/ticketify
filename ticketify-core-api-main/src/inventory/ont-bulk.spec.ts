import { classifyOntIssueRows, ontIssueTemplate, readOntWorkbook } from './ont-bulk';

const ont = {
  id: 'ont',
  code: 'ONT_OOREDOO',
  name: 'ONT (ooredoo)',
  category: 'ONT',
  serialized: true,
  active: true,
};
const cable = {
  id: 'cable',
  code: 'PIGTAIL_LC',
  name: 'Pigtail (LC)',
  category: 'Cable',
  serialized: false,
  active: true,
};

describe('ONT issue workbook', () => {
  it('reads serials and skips the template example', async () => {
    const file = await ontIssueTemplate();
    const book = await import('exceljs').then(({ Workbook }) => {
      const workbook = new Workbook();
      return workbook.xlsx.load(file).then(() => workbook);
    });
    book.getWorksheet('ONTs')!.addRow(['ONT_OOREDOO', '485754431B9718A0']);
    book.getWorksheet('ONTs')!.addRow(['MISSING', '']);
    const buffer = Buffer.from(await book.xlsx.writeBuffer());
    const rows = await readOntWorkbook(buffer);
    expect(rows.map((row) => [row.itemCode, row.serialRaw])).toEqual([
      ['ONT_OOREDOO', '485754431B9718A0'],
      ['MISSING', ''],
    ]);
  });

  it('marks duplicates, unknown items, non-ONTs, and serials already held', () => {
    const rows = classifyOntIssueRows(
      [
        { row: 2, itemCode: 'ONT_OOREDOO', serialRaw: '485754431B9718A0' },
        { row: 3, itemCode: 'ONT_OOREDOO', serialRaw: '485754431B9718A0' },
        { row: 4, itemCode: 'NO_SUCH', serialRaw: '48575443AAAAAAAA' },
        { row: 5, itemCode: 'PIGTAIL_LC', serialRaw: '48575443BBBBBBBB' },
        { row: 6, itemCode: 'ONT_OOREDOO', serialRaw: 'HWTC00AAAAAA' },
        { row: 7, itemCode: 'ONT_OOREDOO', serialRaw: '' },
      ],
      [ont, cable],
      [
        {
          serial_number: '485754431B9718A0',
          item_id: 'ont',
          status: 'WITH_TECHNICIAN',
          holder_name: 'Ali',
        },
      ],
    );
    expect(rows.map((row) => row.ok)).toEqual([false, false, false, false, true, false]);
    expect(rows[0].error).toMatch(/already with Ali/);
    expect(rows[1].error).toMatch(/row 2/);
    expect(rows[2].error).toMatch(/No item with code NO_SUCH/);
    expect(rows[3].error).toMatch(/not an ONT/);
    expect(rows[4]).toMatchObject({ ok: true, serial: '4857544300AAAAAA' });
    expect(rows[5].error).toMatch(/serial number/);
  });
});
