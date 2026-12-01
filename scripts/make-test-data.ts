/**
 * Generates the Excel files in test-data/. Run: npm run make:test-data
 * Edit the emails in CREATORS (or in the generated valid_roster.xlsx) before a real demo.
 */
import ExcelJS from "exceljs";
import path from "node:path";
import fs from "node:fs";

const OUT = path.resolve(process.cwd(), "test-data");
const MANAGER = "manager@example.com";

type Row = Record<string, string | number | Date | null>;

const CREATOR_COLS = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"];
const INVITE_COLS = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"];

const CREATORS: Row[] = [
  { creator_id: "C001", name: "Riya Sharma", email: "riya@example.com", standard_fee: 10000, max_fee: 15000, niche: "skincare" },
  { creator_id: "C002", name: "Arjun Mehta", email: "arjun@example.com", standard_fee: 10000, max_fee: 15000, niche: "skincare" },
  { creator_id: "C003", name: "Priya Nair", email: "priya@example.com", standard_fee: 12000, max_fee: 16000, niche: "skincare" },
  { creator_id: "C004", name: "Kabir Singh", email: "kabir@example.com", standard_fee: 8000, max_fee: 12000, niche: "skincare" },
  { creator_id: "C005", name: "Ananya Iyer", email: "ananya@example.com", standard_fee: 9000, max_fee: 13000, niche: "skincare" },
  { creator_id: "C006", name: "Dev Patel", email: "dev@example.com", standard_fee: 10000, max_fee: 14000, niche: "skincare" },
];

const CAMPAIGN = "Monsoon Glow Serum launch";
const EVENT_DATE = new Date(Date.UTC(2027, 0, 20));
const DELIVERABLES = "1 Instagram Reel + 2 Stories";

const INVITES: Row[] = CREATORS.map((c, i) => ({
  invite_id: `INV-00${i + 1}`,
  creator_id: c.creator_id,
  campaign: CAMPAIGN,
  post_deadline: EVENT_DATE,
  deliverables: DELIVERABLES,
  manager_email: MANAGER,
}));

function clone(rows: Row[]): Row[] {
  return rows.map((r) => ({ ...r }));
}

async function write(file: string, sheets: { name: string; cols: string[]; rows: Row[] }[]) {
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    ws.columns = s.cols.map((c) => ({ header: c, key: c, width: c === "deliverables" || c === "campaign" ? 32 : 18 }));
    ws.getRow(1).font = { bold: true };
    for (const r of s.rows) ws.addRow(r);
    const dateCol = s.cols.indexOf("post_deadline");
    if (dateCol >= 0) ws.getColumn(dateCol + 1).numFmt = "yyyy-mm-dd";
  }
  await wb.xlsx.writeFile(path.join(OUT, file));
  console.log("wrote", file);
}

const creatorsSheet = (rows: Row[]) => ({ name: "Creators", cols: CREATOR_COLS, rows });
const invitesSheet = (rows: Row[]) => ({ name: "Invitations", cols: INVITE_COLS, rows });

async function main() {
  fs.mkdirSync(OUT, { recursive: true });

  await write("valid_roster.xlsx", [creatorsSheet(CREATORS), invitesSheet(INVITES)]);

  await write("broken_missing_sheet.xlsx", [creatorsSheet(CREATORS)]);

  const unknown = clone(INVITES);
  unknown.push({ ...unknown[0], invite_id: "INV-007", creator_id: "C009" });
  await write("broken_unknown_creator.xlsx", [creatorsSheet(CREATORS), invitesSheet(unknown)]);

  const noEmail = clone(CREATORS);
  noEmail[1].email = null;
  await write("broken_missing_creator_email.xlsx", [creatorsSheet(noEmail), invitesSheet(INVITES)]);

  const noManager = clone(INVITES);
  noManager[2].manager_email = null;
  await write("broken_missing_manager_email.xlsx", [creatorsSheet(CREATORS), invitesSheet(noManager)]);

  const fees = clone(CREATORS);
  fees[0].standard_fee = 18000; // > max_fee 15000
  fees[2].standard_fee = "TBD"; // text fee
  const dupInvites = clone(INVITES);
  dupInvites[3].invite_id = "INV-002"; // duplicate invite id
  await write("broken_fee_problems.xlsx", [creatorsSheet(fees), invitesSheet(dupInvites)]);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
