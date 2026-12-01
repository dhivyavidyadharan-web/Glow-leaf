import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import { parseBasicRoster } from "./basic";
import { parseCampaignSettings, type CampaignSettings } from "./campaign";

const NOW = new Date("2026-12-01T10:00:00Z");
const good = { name: "Monsoon Glow", go_live: "2027-01-20", budget: 120000, reels: 1, posts: 1, stories: 0, manager_email: "manager@example.com" };

async function sheet(rows: (string | number | null)[][], name = "Sheet1") {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(name);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const settings = (over: Record<string, unknown> = {}): CampaignSettings => {
  const r = parseCampaignSettings({ ...good, ...over }, NOW);
  if (!r.ok) throw new Error(r.errors.map((e) => e.message).join("; "));
  return r.settings;
};

describe("campaign settings", () => {
  it("reads the campaign and sets the cutoff 4 days before go-live", () => {
    const s = settings();
    expect(s).toMatchObject({ name: "Monsoon Glow", goLive: "2027-01-20", budget: 120000, deliverables: { reels: 1, posts: 1, stories: 0 }, managerEmail: "manager@example.com" });
    expect(s.cutoffAt.toISOString()).toBe("2027-01-16T00:00:00.000Z");
  });
  it("refuses a campaign that goes live too soon to confirm anyone", () => {
    const r = parseCampaignSettings({ ...good, go_live: "2026-12-04" }, NOW);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[0]).toMatchObject({ code: "WINDOW_CLOSED" });
  });
  it("reports every problem at once, in plain words", () => {
    const r = parseCampaignSettings({ go_live: "soon", budget: "lots", manager_email: "nope", reels: 0, posts: 0, stories: 0 }, NOW);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.code).sort()).toEqual(["INVALID_BUDGET", "INVALID_GO_LIVE", "MISSING_MANAGER_EMAIL", "NO_DELIVERABLES"]);
  });
  it("defaults to one reel if nothing is chosen", () => {
    expect(settings({ reels: undefined, posts: undefined, stories: undefined }).deliverables).toEqual({ reels: 1, posts: 0, stories: 0 });
  });
});

describe("a very basic creator sheet", () => {
  it("needs only names and emails; fees come from the budget", async () => {
    const buf = await sheet([["Name", "Email"], ["Riya Sharma", "riya@example.com"], ["Arjun Mehta", "arjun@example.com"], ["Priya Nair", "priya@example.com"], ["Kabir Singh", "kabir@example.com"]]);
    const r = await parseBasicRoster(buf, settings());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // 120,000 / 4 creators = 30,000 most per creator; first offer is 70% = 21,000
    expect(r.creators.map((c) => [c.standardFee, c.maxFee])).toEqual(Array(4).fill([21000, 30000]));
    expect(r.invitations[0]).toMatchObject({ inviteId: "INV-001", campaign: "Monsoon Glow", deliverables: "1 Reel + 1 Static post", postDeadline: "2027-01-20", managerEmail: "manager@example.com" });
    expect(r.creators[0].creatorId).toBe("C001");
  });

  it("uses the first sheet, finds headers loosely, and keeps optional extras", async () => {
    const buf = await sheet([["Influencer", "Email Address", "Sector", "Followers", "Engagement"], ["Riya", "riya@example.com", "skincare", "120k", "4.8%"]], "My list");
    const r = await parseBasicRoster(buf, settings());
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.creators[0]).toMatchObject({ name: "Riya", niche: "skincare", followers: 120000, engagementRate: 4.8 });
  });

  it("a fee column in the sheet wins over the derived one", async () => {
    const buf = await sheet([["Name", "Email", "Rate"], ["Riya", "riya@example.com", 15000], ["Arjun", "arjun@example.com", null]]);
    const r = await parseBasicRoster(buf, settings({ budget: 100000 }));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.creators[0].standardFee).toBe(15000);
      expect(r.creators[0].maxFee).toBe(50000); // equal share of the budget
      expect(r.creators[1]).toMatchObject({ standardFee: 35000, maxFee: 50000 });
    }
  });

  it("the most to pay one creator can be set by the manager", async () => {
    const buf = await sheet([["Name", "Email"], ["Riya", "riya@example.com"]]);
    const r = await parseBasicRoster(buf, settings({ max_per_creator: 40000, budget: 500000 }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.creators[0]).toMatchObject({ standardFee: 28000, maxFee: 40000 });
  });

  it("rejects the whole file with clear errors and still returns who to notify", async () => {
    const buf = await sheet([["Name", "Email"], ["Riya", "not-an-email"], ["", "x@example.com"], ["Dev", "dev@example.com"], ["Dev 2", "dev@example.com"]]);
    const r = await parseBasicRoster(buf, settings());
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.map((e) => e.code)).toEqual(expect.arrayContaining(["INVALID_CREATOR_EMAIL", "MISSING_FIELD", "DUPLICATE_CREATOR_ID"]));
      expect(r.managerEmails).toEqual(["manager@example.com"]);
    }
  });

  it("a sheet without name and email columns, or a budget too small, is explained", async () => {
    const noCols = await parseBasicRoster(await sheet([["Foo", "Bar"], ["a", "b"]]), settings());
    expect(noCols.ok).toBe(false);
    const tiny = await parseBasicRoster(await sheet([["Name", "Email"], ["Riya", "r@example.com"], ["Arjun", "a@example.com"]]), settings({ budget: 600 }));
    expect(tiny.ok).toBe(false);
    if (!tiny.ok) expect(tiny.errors[0].code).toBe("INVALID_BUDGET");
  });

  it("never crashes on a file that is not Excel", async () => {
    const r = await parseBasicRoster(Buffer.from("hello"), settings());
    expect(r.ok).toBe(false);
  });
});
