import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';

const dir = dirname(fileURLToPath(import.meta.url));
await mkdir(dir, { recursive: true });

async function save(name, fill) {
  const workbook = new ExcelJS.Workbook();
  await fill(workbook);
  await workbook.xlsx.writeFile(join(dir, name));
}

await save('simple.xlsx', async (workbook) => {
  const sheet = workbook.addWorksheet('כמויות');
  sheet.addRow(['מספר סעיף', 'תיאור', 'יחידה', 'כמות']);
  sheet.addRow(['1.1', 'שקע חשמל', 'יח', 12]);
  sheet.addRow(['1.2', 'נקודת מאור', 'יח', 8]);
});

await save('multi-sheet.xlsx', async (workbook) => {
  const first = workbook.addWorksheet('קומה 1');
  first.addRow(['תיאור', 'יחידה', 'כמות', 'קומה']);
  first.addRow(['שקע חשמל', 'יח', 6, '1']);
  const second = workbook.addWorksheet('קומה 2');
  second.addRow(['Description', 'Unit', 'Quantity', 'Floor']);
  second.addRow(['שקע כפול', 'pcs', 4, '2']);
});

await save('chapters.xlsx', async (workbook) => {
  const sheet = workbook.addWorksheet('פרקים');
  sheet.addRow(['פרק', 'תת פרק', 'מספר סעיף', 'תיאור', 'יחידה', 'כמות', 'מבנה', 'קומה', 'הערות']);
  sheet.addRow(['חשמל', 'שקעים', '3.1', 'בית תקע', 'יח', 10, 'א', '1', '']);
  sheet.addRow(['חשמל', 'שקעים', '3.2', 'שקע מוגן מים', 'יח', 2, 'א', '1', 'רטוב']);
});

await save('synonyms.xlsx', async (workbook) => {
  const sheet = workbook.addWorksheet('שמות');
  sheet.addRow(['תיאור', 'יחידה', 'כמות']);
  sheet.addRow(['בית תקע', 'יח', 4]);
  sheet.addRow(['שקע חשמל', 'יחידה', 3]);
  sheet.addRow(['שקע חד פאזי', 'יח', 2]);
  sheet.addRow(['נקודת שקע', 'יח', 1]);
  sheet.addRow(['שקע כפול', 'יח', 5]);
});

await save('wrong-unit.xlsx', async (workbook) => {
  const sheet = workbook.addWorksheet('יחידות');
  sheet.addRow(['תיאור', 'יחידה', 'כמות']);
  sheet.addRow(['שקע חשמל', 'מטר', 15]);
});

await save('missing-items.xlsx', async (workbook) => {
  const sheet = workbook.addWorksheet('חלקי');
  sheet.addRow(['תיאור', 'יחידה', 'כמות']);
  sheet.addRow(['שקע חשמל', 'יח', 10]);
});

await save('summary-formulas.xlsx', async (workbook) => {
  const sheet = workbook.addWorksheet('סיכומים');
  sheet.mergeCells('A1:D1');
  sheet.getCell('A1').value = 'כתב יועץ';
  sheet.addRow(['מספר סעיף', 'תיאור', 'יחידה', 'כמות']);
  sheet.addRow(['1', 'שקע חשמל', 'יח', 7]);
  sheet.addRow(['2', 'שקע כפול', 'יח', 3]);
  sheet.addRow(['', 'סיכום', '', { formula: 'SUM(D3:D4)', result: 10 }]);
});

await save('typical-floors.xlsx', async (workbook) => {
  const sheet = workbook.addWorksheet('טיפוסית');
  sheet.addRow(['תיאור', 'יחידה', 'כמות', 'קומה', 'הערות']);
  sheet.addRow(['נקודת שקע', 'יח', 464, '1-8', 'קומה טיפוסית כפול 8']);
});

await writeFile(join(dir, 'list.csv'), 'מספר,תיאור,יחידה,כמות\n1,שקע חשמל,יח,5\n', 'utf8');
