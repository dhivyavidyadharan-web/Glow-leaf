import ExcelJS from "exceljs";

/** Builds an .xlsx buffer from plain objects (tests only). */
export async function adapterBuffer(creators: object[], invitations: object[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of [["Creators", creators], ["Invitations", invitations]] as const) {
    const ws = wb.addWorksheet(name);
    const headers = [...new Set(rows.flatMap((o) => Object.keys(o)))];
    ws.addRow(headers);
    for (const o of rows) ws.addRow(headers.map((h) => (o as Record<string, ExcelJS.CellValue>)[h] ?? null));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
