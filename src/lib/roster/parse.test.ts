import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import fs from "node:fs";
import path from "node:path";
import { parseRoster, type ParseResult, type RosterErrorCode } from "./parse";

const DATA = path.resolve(import.meta.dirname, "../../../test-data");
const file = (n: string) => fs.readFileSync(path.join(DATA, n));

type Cell = string | number | Date | null | { text: string; hyperlink: string };
const CH = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"];
const IH = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"];
const C1: Cell[] = ["C001", "Riya Sharma", "riya@example.com", "skincare", 10000, 15000];
const D = new Date(Date.UTC(2027, 0, 20));
const I1: Cell[] = ["INV-001", "C001", "Monsoon Glow", "1 Reel", D, "manager@example.com"];
const I2: Cell[] = ["INV-002", "C002", "Monsoon Glow", "1 Reel", D, "manager@example.com"];

async function book(sheets: { name: string; rows: Cell[][] }[]) {
  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    for (const r of s.rows) ws.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const simple = async (creators: Cell[][], invites: Cell[][], names = ["Creators", "Invitations"]) =>
  parseRoster(await book([{ name: names[0], rows: [CH, ...creators] }, { name: names[1], rows: [IH, ...invites] }]));

const codes = (r: ParseResult): RosterErrorCode[] => {
  if (r.ok) throw new Error("expected failure");
  return r.errors.map((e) => e.code);
};
const okOf = (r: ParseResult) => {
  if (!r.ok) throw new Error(r.errors.map((e) => e.message).join(" | "));
  return r;
};

describe("reference files", () => {
  it("accepts valid_roster.xlsx", async () => {
    const r = okOf(await parseRoster(file("valid_roster.xlsx")));
    expect(r.creators).toHaveLength(6);
    expect(r.invitations).toHaveLength(6);
    expect(r.invitations[0]).toMatchObject({ inviteId: "INV-001", postDeadline: "2027-01-20", campaign: "Monsoon Glow Serum launch" });
    expect(r.creators[0].niche).toBe("skincare");
  });
  it("missing sheet", async () => {
    const r = await parseRoster(file("broken_missing_sheet.xlsx"));
    expect(codes(r)).toEqual(["MISSING_SHEET"]);
    if (!r.ok) expect(r.errors[0].message).toMatch(/no "Invitations" sheet/);
  });
  it("unknown creator, with the stable error shape", async () => {
    const r = await parseRoster(file("broken_unknown_creator.xlsx"));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors[0]).toEqual({
        code: "UNKNOWN_CREATOR",
        sheet: "Invitations",
        row: 8,
        message: "Invitation INV-007 references creator C009 who is not in the Creators sheet.",
      });
    }
  });
  it("missing creator email", async () => expect(codes(await parseRoster(file("broken_missing_creator_email.xlsx")))).toContain("MISSING_CREATOR_EMAIL"));
  it("missing manager email still reports the other managers", async () => {
    const r = await parseRoster(file("broken_missing_manager_email.xlsx"));
    expect(codes(r)).toContain("MISSING_MANAGER_EMAIL");
    if (!r.ok) expect(r.managerEmails).toEqual(["manager@example.com"]);
  });
  it("reports fee order, bad fee text and duplicate invite id together", async () => {
    const c = codes(await parseRoster(file("broken_fee_problems.xlsx")));
    expect(c).toEqual(expect.arrayContaining(["FEE_ORDER", "INVALID_FEE", "DUPLICATE_INVITE_ID"]));
  });
});

describe("edge cases", () => {
  it("unreadable and empty files never throw", async () => {
    expect(codes(await parseRoster(Buffer.from("not excel")))).toEqual(["UNREADABLE_FILE"]);
    expect(codes(await parseRoster(Buffer.alloc(0)))).toEqual(["UNREADABLE_FILE"]);
  });
  it("optional columns may be absent; blanks become null", async () => {
    const wb = await book([
      { name: "Creators", rows: [["creator_id", "name", "email", "standard_fee", "max_fee"], ["C001", "Riya", "r@example.com", 1000, 2000]] },
      { name: "Invitations", rows: [["invite_id", "creator_id", "manager_email"], ["INV-001", "C001", "m@example.com"]] },
    ]);
    const r = okOf(await parseRoster(wb));
    expect(r.invitations[0]).toMatchObject({ campaign: null, deliverables: null, postDeadline: null });
    expect(r.creators[0].niche).toBeNull();
  });
  it("missing required column", async () => {
    const wb = await book([
      { name: "Creators", rows: [["creator_id", "name", "email", "standard_fee"], ["C001", "Riya", "r@example.com", 1]] },
      { name: "Invitations", rows: [IH, I1] },
    ]);
    expect(codes(await parseRoster(wb))).toEqual(["MISSING_COLUMN"]);
  });
  it("matches sheet and header variations", async () => {
    const wb = await book([
      { name: "  creators ", rows: [["Creator ID", "Name", "Email Address", "Standard Fee (INR)", "Max Fee"], ["C001", "Riya", "r@example.com", 1000, 2000]] },
      { name: "INVITATIONS", rows: [["Invite ID", "Creator ID", "Manager Email", "Post Deadline"], ["INV-001", "C001", "m@example.com", "20/01/2027"]] },
    ]);
    expect(okOf(await parseRoster(wb)).invitations[0].postDeadline).toBe("2027-01-20");
  });
  it("keeps an unparseable post_deadline as text instead of rejecting", async () => {
    const r = okOf(await simple([C1], [["INV-001", "C001", "Camp", "Reel", "next friday", "m@example.com"]]));
    expect(r.invitations[0].postDeadline).toBe("next friday");
  });
  it("collects many errors at once and skips blank rows", async () => {
    const r = await simple(
      [C1, [null, null, null, null, null, null], ["C002", "Arjun", "", "x", -5, 100], ["C003", "Kabir", "k@example.com", "x", "TBD", 100]],
      [I1, ["INV-001", "C001", "Camp", "Reel", D, "m@example.com"], ["INV-003", "C404", "Camp", "Reel", D, "bad"]],
    );
    expect(codes(r)).toEqual(
      expect.arrayContaining(["MISSING_CREATOR_EMAIL", "NEGATIVE_FEE", "INVALID_FEE", "DUPLICATE_INVITE_ID", "UNKNOWN_CREATOR", "INVALID_MANAGER_EMAIL"]),
    );
  });
  it("fee text notations", async () => {
    const r = okOf(
      await simple(
        [["C001", "Riya", "r@example.com", "x", "10,000", "₹15,000"], ["C002", "Arjun", "a@example.com", "x", "12000/-", "1,00,000"]],
        [I1, I2],
      ),
    );
    expect(r.creators.map((c) => [c.standardFee, c.maxFee])).toEqual([[10000, 15000], [12000, 100000]]);
  });
  it("standard_fee equal to max_fee is allowed; a creator invited twice is allowed", async () => {
    okOf(await simple([["C001", "Riya", "r@example.com", "x", 15000, 15000]], [I1, ["INV-009", "C001", "Camp2", "Reel", D, "m@example.com"]]));
  });
  it("rejects an empty Invitations sheet and duplicate creator ids", async () => {
    expect(codes(await simple([C1], []))).toEqual(["EMPTY_INVITATIONS"]);
    expect(codes(await simple([C1, C1], [I1]))).toContain("DUPLICATE_CREATOR_ID");
  });
  it("reads hyperlinked emails and lower-cases", async () => {
    const r = okOf(await simple([["C001", "Riya", { text: "Riya@Example.com", hyperlink: "mailto:x" }, "x", 1000, 2000]], [I1]));
    expect(r.creators[0].email).toBe("riya@example.com");
  });
  it("enforces the 100-invitation cap", async () => {
    const cs = Array.from({ length: 101 }, (_, i) => [`C${i}`, "N", `c${i}@example.com`, "x", 1, 2] as Cell[]);
    const is = cs.map((c, i) => [`INV-${i}`, c[0], "Camp", "Reel", D, "m@example.com"] as Cell[]);
    expect(codes(await simple(cs, is))).toEqual(["TOO_MANY_INVITATIONS"]);
  });
});
