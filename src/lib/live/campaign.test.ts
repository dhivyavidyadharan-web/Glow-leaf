import { describe, it, expect, beforeEach } from "vitest";
import ExcelJS from "exceljs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/lib/db/schema";
import type { Db } from "@/lib/db";
import { heuristicClassifier } from "@/lib/classify";
import { cleanAck, verifyLabel } from "@/lib/classify/verify";
import { extractDeliverables } from "@/lib/classify/heuristic";
import { DEFAULT_TIMERS } from "@/lib/machine/types";
import { FakeMailProvider } from "@/lib/mail/fake";
import { parseBasicRoster } from "@/lib/roster/basic";
import { parseCampaignSettings } from "@/lib/roster/campaign";
import { STYLES, chooseStyle, getTacticStats, summariseTactics } from "@/lib/learning/tactics";
import type { Deps } from "./deps";
import { advanceRun, createRun, fileHash, getInsights, getRunView, simulateReply } from "./runs";
import { runTick } from "./tick";

let db: Db;
let provider: FakeMailProvider;
let deps: Deps;
const DAY = 1440;

beforeEach(async () => {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as Db;
  provider = new FakeMailProvider();
  deps = { provider, classify: heuristicClassifier, timers: DEFAULT_TIMERS, maxExchanges: 5, fromAddress: "glowleaf98@gmail.com", now: () => new Date() };
});

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

async function campaign(opts: { creators?: number; budget?: number; maxPerCreator?: number; goLiveDays?: number; reels?: number; posts?: number } = {}) {
  const n = opts.creators ?? 4;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet1");
  ws.addRow(["Name", "Email"]);
  for (let i = 1; i <= n; i++) ws.addRow([`Creator ${i}`, `creator${i}@example.com`]);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const s = parseCampaignSettings(
    { name: "Monsoon Glow", go_live: inDays(opts.goLiveDays ?? 20), budget: opts.budget ?? 200000, max_per_creator: opts.maxPerCreator, reels: opts.reels ?? 1, posts: opts.posts ?? 1, stories: 0, manager_email: "manager@example.com" },
    new Date(),
  );
  if (!s.ok) throw new Error(s.errors.map((e) => e.message).join("; "));
  const parsed = await parseBasicRoster(buf, s.settings);
  if (!parsed.ok) throw new Error(parsed.errors.map((e) => e.message).join("; "));
  const runId = await createRun(db, deps, { ...parsed, filename: "basic.xlsx", hash: fileHash(buf), settings: s.settings });
  await runTick(db, deps, { runId });
  return runId;
}

const inv = async (runId: string, n: number) => (await getRunView(db, runId))!.invitations.find((i) => i.id === `INV-${String(n).padStart(3, "0")}`)!;
const mailsFor = (n: number, kind?: string) => provider.sent.filter((m) => m.subject === `[INV-${String(n).padStart(3, "0")}] Collaboration with Glowleaf` && (!kind || m.body.includes(kind)));
const say = async (runId: string, n: number, text: string) => {
  await simulateReply(db, deps, runId, `INV-${String(n).padStart(3, "0")}`, text);
  await runTick(db, deps, { runId });
};

describe("a campaign set up from the dashboard", () => {
  it("emails every creator the campaign's deliverables and a fee worked out from the budget", async () => {
    const runId = await campaign({ creators: 4, budget: 120000 });
    const v = (await getRunView(db, runId))!;
    expect(v.run.timing).toBe("campaign");
    expect(v.invitations).toHaveLength(4);
    // 120,000 / 4 = 30,000 most per creator, first offer 70% = 21,000
    expect(v.invitations[0]).toMatchObject({ standardFee: 21000, maxFee: 30000, state: "PENDING" });
    const first = provider.sent.find((m) => m.subject.startsWith("[INV-001]"))!;
    expect(first.body).toContain("1 Reel + 1 Static post");
    expect(first.body).toContain("₹21,000");
  });
});

describe("days, reminders and the go-live cutoff", () => {
  it("reminds after 1 day of silence, again after 2 more days, and never more than twice", async () => {
    const runId = await campaign({ creators: 2 });
    await advanceRun(db, runId, DAY - 10);
    await runTick(db, deps, { runId });
    expect(mailsFor(1, "gentle reminder")).toHaveLength(0); // not yet a full day
    await advanceRun(db, runId, 20);
    await runTick(db, deps, { runId });
    expect(mailsFor(1).length + mailsFor(2).length).toBeGreaterThan(2);
    const reminders = () => provider.sent.filter((m) => /reminder|check in|finalising/i.test(m.body)).length;
    expect(reminders()).toBe(2); // one each
    await advanceRun(db, runId, DAY); // day 2: the 2-day gap is not over
    await runTick(db, deps, { runId });
    expect(reminders()).toBe(2);
    await advanceRun(db, runId, DAY + 10); // day 3+: second reminder
    await runTick(db, deps, { runId });
    expect(reminders()).toBe(4);
    await advanceRun(db, runId, 5 * DAY); // plenty of silence: still only two each
    await runTick(db, deps, { runId });
    expect(reminders()).toBe(4);
  });

  it("keeps talking for days, and closes everyone 4 days before go-live", async () => {
    const runId = await campaign({ creators: 2, goLiveDays: 10 });
    await advanceRun(db, runId, 5 * DAY); // day 5: still 1 day before the cutoff
    await runTick(db, deps, { runId });
    expect((await inv(runId, 1)).state).toBe("PENDING");
    await advanceRun(db, runId, 2 * DAY); // past go-live minus 4 days
    await runTick(db, deps, { runId });
    const v = (await getRunView(db, runId))!;
    expect(v.invitations.every((i) => i.state === "NO_RESPONSE")).toBe(true);
    expect(v.run.status).toBe("COMPLETED");
    // campaigns are summarised on the dashboard; the manager is only emailed when a person has to step in
    expect(provider.sent.filter((m) => m.subject === "Creator outreach summary")).toHaveLength(0);
    expect(provider.sent.filter((m) => m.to.includes("manager@example.com"))).toHaveLength(0);
  });

  it("answers a creator who replies on day 3, and keeps negotiating well beyond five messages", async () => {
    const runId = await campaign({ creators: 2, budget: 100000 }); // cap 50,000, first offer 35,000
    await advanceRun(db, runId, 3 * DAY);
    await runTick(db, deps, { runId });
    const asks = ["I'd do it for ₹38,000", "Could you do ₹40,000?", "How about ₹42,000?", "₹44,000 please", "Could you do ₹46,000?", "₹48,000 and I'm in?", "Sure, ₹48,000 is fine, yes"];
    for (const a of asks.slice(0, -1)) await say(runId, 1, a);
    expect((await inv(runId, 1)).state).toBe("PENDING"); // six replies in, no human pulled in
    expect((await inv(runId, 1)).replyCount).toBe(6);
    await say(runId, 1, asks[asks.length - 1]);
    expect(await inv(runId, 1)).toMatchObject({ state: "CONFIRMED", agreedFee: 48000 });
  });

  it("a reply in the middle of a negotiation restarts the silence clock", async () => {
    const runId = await campaign({ creators: 1, budget: 100000 });
    await advanceRun(db, runId, 5 * DAY);
    await say(runId, 1, "I'd do it for ₹60,000"); // above the 100,000 cap? no: cap is 100,000, so this is within the limit
    const reminders = () => provider.sent.filter((m) => /gentle reminder|check in as we are finalising/i.test(m.body)).length;
    const before = reminders();
    await advanceRun(db, runId, DAY - 30);
    await runTick(db, deps, { runId });
    expect(reminders()).toBe(before); // not silent long enough since our last email
    await advanceRun(db, runId, 60);
    await runTick(db, deps, { runId });
    expect(reminders()).toBe(before + 1); // now a mid-conversation nudge
  });
});

describe("the campaign budget is a hard ceiling", () => {
  it("shrinks what the next creator can be offered as the budget gets used", async () => {
    // total 60,000; one creator can get at most 40,000; first offer 28,000
    const runId = await campaign({ creators: 3, budget: 60000, maxPerCreator: 40000 });
    await say(runId, 1, "Yes, count me in!"); // 28,000 committed, 32,000 left
    await say(runId, 2, "My rate is ₹40,000");
    // asking 40,000 is within the creator's own limit but above what is left, so the best offer is the 32,000 that remains
    expect((await inv(runId, 2)).offeredFee).toBe(32000);
    expect(mailsFor(2, "₹32,000").length).toBeGreaterThan(0);
    expect(provider.sent.some((m) => m.subject === "[INV-002] Collaboration with Glowleaf" && m.body.includes("₹40,000"))).toBe(false);
    await say(runId, 2, "ok");
    expect(await inv(runId, 2)).toMatchObject({ state: "CONFIRMED", agreedFee: 32000 });
    // nothing is left: the next creator cannot be confirmed, so a person decides
    await say(runId, 3, "Yes, count me in!");
    const third = await inv(runId, 3);
    expect(third.state).toBe("ESCALATED");
    expect(third.agreedFee).toBeNull();
    expect(provider.sent.find((m) => m.subject === "ESCALATION [INV-003]")!.body).toMatch(/campaign budget that is left/);
    // and the total never goes past the budget
    const v = (await getRunView(db, runId))!;
    expect(v.invitations.reduce((a, i) => a + (i.agreedFee ?? 0), 0)).toBeLessThanOrEqual(60000);
  });
});

describe("deliverables are negotiated too", () => {
  it("a creator who offers only the reel gets a fee for the reel, and the deal records what they will deliver", async () => {
    const runId = await campaign({ creators: 2, budget: 100000 }); // reel + post; cap 50,000, first offer 35,000
    await say(runId, 1, "I can do only the reel");
    // 60 of 85 value units: first offer 35,000 x 60/85 = 24,700
    const afterScope = await inv(runId, 1);
    expect(afterScope.state).toBe("PENDING");
    expect(afterScope.offeredFee).toBe(24700);
    const restate = provider.sent.filter((m) => m.subject.startsWith("[INV-001]")).at(-1)!;
    expect(restate.body).toContain("1 Reel");
    expect(restate.body).not.toContain("Static post");
    await say(runId, 1, "yes");
    const done = await inv(runId, 1);
    expect(done).toMatchObject({ state: "CONFIRMED", agreedFee: 24700, agreedPackage: { reels: 1, posts: 0, stories: 0 } });
  });

  it("asking the full-package price for only the reel is countered at the reel's share of the maximum", async () => {
    const runId = await campaign({ creators: 2, budget: 100000 });
    await say(runId, 1, "I can do only the reel for ₹50,000");
    // scaled maximum: 50,000 x 60/85 = 35,300
    expect((await inv(runId, 1)).offeredFee).toBe(35300);
  });
});

describe("learning from the email replies", () => {
  it("tries every style, then leans toward the one that has gotten deals", () => {
    const kind = "counter_max";
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) seen.add(chooseStyle(kind, `seed-${i}`, {}));
    expect([...seen].sort()).toEqual([...STYLES[kind]].sort()); // nothing tried yet: it rotates through all of them

    const tried = Object.fromEntries(STYLES[kind].map((s) => [`${kind}:${s}`, { sent: 10, replied: 5, won: 1 }]));
    tried[`${kind}:scope`] = { sent: 10, replied: 9, won: 8 };
    const picks = Array.from({ length: 60 }, (_, i) => chooseStyle(kind, `s${i}`, tried));
    const share = picks.filter((p) => p === "scope").length / picks.length;
    expect(share).toBeGreaterThan(0.6); // mostly the winner
    expect(share).toBeLessThan(1); // but it still explores
  });

  it("is deterministic, so the same email is always worded the same way", () => {
    expect(chooseStyle("invite", "abc", {})).toBe(chooseStyle("invite", "abc", {}));
    expect(chooseStyle("nothing", "abc", {})).toBe("");
  });

  it("records the style of every email and reports replies and deals per style", async () => {
    const runId = await campaign({ creators: 6, budget: 300000 });
    for (let n = 1; n <= 3; n++) await say(runId, n, "Yes, count me in!");
    const stats = await getTacticStats(db);
    const inviteKeys = Object.keys(stats).filter((k) => k.startsWith("invite:"));
    expect(inviteKeys.length).toBeGreaterThan(0);
    expect(Object.values(stats).reduce((a, s) => a + s.sent, 0)).toBeGreaterThanOrEqual(6);
    const table = summariseTactics(stats);
    expect(table.every((r) => r.label && r.dealRate >= 0 && r.dealRate <= 100)).toBe(true);
    const insights = await getInsights(db);
    expect(insights.tactics.length).toBeGreaterThan(0);
  });

  it("changes only the wording: whatever style is used, the fee and the limits are the same", async () => {
    const runId = await campaign({ creators: 3, budget: 90000 }); // cap 30,000, first offer 21,000
    await say(runId, 1, "My rate is ₹80,000");
    const row = await inv(runId, 1);
    expect(row.offeredFee).toBe(30000);
    for (const m of row.messages.filter((x) => x.direction === "out")) expect(m.body.match(/₹[\d,]+/g)?.every((x) => Number(x.replace(/[₹,]/g, "")) <= 30000)).toBe(true);
  });
});

describe("the safe personal line and deliverable reading", () => {
  it("only uses an acknowledgement that has no numbers, prices or promises", () => {
    expect(cleanAck("Thanks so much for the quick reply")).toBe("Thanks so much for the quick reply.");
    for (const bad of ["We can do 12000 for you", "That is ₹5,000 less", "We promise to pay on time", "I guarantee a great result", "You will get a free hamper", "Call 9876543210", "<b>hi</b>", "x".repeat(200)]) {
      expect(cleanAck(bad)).toBeNull();
    }
    expect(cleanAck("")).toBeNull();
  });

  it("reads what the creator will deliver only when they clearly say it", () => {
    expect(extractDeliverables("I can do only the reel")).toEqual({ reels: 1, posts: 0, stories: 0 });
    expect(extractDeliverables("just 1 reel and 2 stories")).toEqual({ reels: 1, posts: 0, stories: 2 });
    expect(extractDeliverables("I will do a reel and a static post")).toEqual({ reels: 1, posts: 1, stories: 0 });
    expect(extractDeliverables("I love making reels, sounds good")).toBeNull();
    expect(extractDeliverables("Yes, count me in!")).toBeNull();
  });
});

describe("a price per reel is not a refusal to do the rest", () => {
  it("is never read as the creator limiting their deliverables", () => {
    for (const text of ["Hi, I only do for 50000 per reel", "My rate is 50000 per reel", "I charge ₹50,000 for a reel", "40k for a reel, 10k each story", "50000 a reel"]) {
      expect(extractDeliverables(text), text).toBeNull();
    }
    expect(extractDeliverables("I can do only the reel")).toEqual({ reels: 1, posts: 0, stories: 0 });
    expect(extractDeliverables("I can do just a reel, no static posts")).toEqual({ reels: 1, posts: 0, stories: 0 });
  });

  it("the model's reading is ignored unless the reply really limits the deliverables", () => {
    const base = { intent: "counter" as const, fee: 50000, opt_out: false, escalation: null, confidence: 0.95, deliverables: { reels: 1, posts: 0, stories: 0 }, ack: null };
    expect(verifyLabel(base, "Hi, I only do for 50000 per reel").deliverables).toBeNull();
    expect(verifyLabel(base, "I can do only the reel for 50000").deliverables).toEqual({ reels: 1, posts: 0, stories: 0 });
  });

  it("so a creator quoting more per reel is countered at the maximum for the FULL package", async () => {
    const runId = await campaign({ creators: 2, budget: 60000 }); // cap 30,000 for reel + post
    await say(runId, 1, "Hi, I only do for 50000 per reel");
    const row = await inv(runId, 1);
    expect(row.offeredFee).toBe(30000);
    expect(row.pkg).toEqual({ reels: 1, posts: 1, stories: 0 });
    const last = provider.sent.filter((m) => m.subject.startsWith("[INV-001]")).at(-1)!;
    expect(last.body).toContain("1 Reel + 1 Static post");
    expect(last.body).toContain("₹30,000");
  });
});
