/**
 * Builds test-data/Glowleaf_Mock_Roster.xlsx: 12 creators with followers, engagement and budget per reel.
 *   npm run make:mock
 */
import ExcelJS from "exceljs";
import fs from "node:fs";
import path from "node:path";
import { mockCreators, mockInvitations } from "../src/lib/mockRoster";

const OUT = path.resolve(process.cwd(), "test-data");
fs.mkdirSync(OUT, { recursive: true });

const wb = new ExcelJS.Workbook();

const cs = wb.addWorksheet("Creators");
const cCols = ["creator_id", "name", "email", "niche", "platform", "followers", "engagement_rate", "avg_reel_views", "standard_fee", "max_fee"];
cs.columns = cCols.map((c) => ({ header: c, key: c, width: c === "email" ? 26 : 16 }));
cs.getRow(1).font = { bold: true };
for (const c of mockCreators()) cs.addRow({ ...c, engagement_rate: c.engagement_rate / 100 }); // stored as a real Excel percentage
cs.getColumn("engagement_rate").numFmt = "0.0%";
cs.getColumn("followers").numFmt = "#,##0";
cs.getColumn("standard_fee").numFmt = "#,##0";
cs.getColumn("max_fee").numFmt = "#,##0";

const is = wb.addWorksheet("Invitations");
const iCols = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"];
is.columns = iCols.map((c) => ({ header: c, key: c, width: c === "campaign" || c === "deliverables" || c === "manager_email" ? 32 : 16 }));
is.getRow(1).font = { bold: true };
for (const i of mockInvitations()) is.addRow({ ...i, post_deadline: new Date(Date.UTC(2027, 0, 20)) });
is.getColumn("post_deadline").numFmt = "yyyy-mm-dd";

await wb.xlsx.writeFile(path.join(OUT, "Glowleaf_Mock_Roster.xlsx"));
console.log("wrote test-data/Glowleaf_Mock_Roster.xlsx (12 creators, 12 invitations)");
