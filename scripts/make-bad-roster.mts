/**
 * Makes test-data/Bad_Basic_Roster.xlsx: a creators sheet with several problems, to show that a bad file is rejected
 * and nothing is sent to anyone.   npm run make:bad
 */
import ExcelJS from "exceljs";
import path from "node:path";
import fs from "node:fs";

const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet("Creators");
ws.columns = ["Name", "Email", "Rate"].map((h) => ({ header: h, key: h, width: 28 }));
ws.getRow(1).font = { bold: true };
ws.addRow({ Name: "Riya Sharma", Email: "riya@example.com", Rate: 20000 });
ws.addRow({ Name: "", Email: "no-name@example.com", Rate: 15000 }); // missing name
ws.addRow({ Name: "Arjun Mehta", Email: "arjun-at-example", Rate: 18000 }); // not an email
ws.addRow({ Name: "Dev Patel", Email: "riya@example.com", Rate: "TBD" }); // repeated email and a rate that is not a number

const out = path.resolve(process.cwd(), "test-data", "Bad_Basic_Roster.xlsx");
fs.mkdirSync(path.dirname(out), { recursive: true });
await wb.xlsx.writeFile(out);
console.log("Wrote", out);
