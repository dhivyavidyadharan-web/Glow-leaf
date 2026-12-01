/**
 * Makes a one-creator sheet for a live test where YOU play the creator, from your own inbox.
 *   npm run make:live -- you@example.com "Your Name" 30000
 * The third value is what you say you charge (default 30000).
 */
import ExcelJS from "exceljs";
import path from "node:path";
import fs from "node:fs";

const [email, name = "Test Creator", rate = "30000"] = process.argv.slice(2);
if (!email || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) {
  console.error('Give the email you will reply from, e.g. npm run make:live -- you@gmail.com "Your Name" 30000');
  process.exit(1);
}

const wb = new ExcelJS.Workbook();
const ws = wb.addWorksheet("Creators");
ws.columns = ["Name", "Email", "Niche", "Rate"].map((h) => ({ header: h, key: h, width: 26 }));
ws.getRow(1).font = { bold: true };
ws.addRow({ Name: name, Email: email, Niche: "skincare", Rate: Number(rate) });

const out = path.resolve(process.cwd(), "test-data", "Live_Test_Roster.xlsx");
fs.mkdirSync(path.dirname(out), { recursive: true });
await wb.xlsx.writeFile(out);
console.log(`Wrote ${out}\n  ${name} <${email}> charges ₹${Number(rate).toLocaleString("en-IN")}`);
