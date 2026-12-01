import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/lib/db/schema";
import type { Db } from "@/lib/db";
import { heuristicClassifier } from "@/lib/classify";
import { DEFAULT_TIMERS } from "@/lib/machine/types";
import { FakeMailProvider } from "@/lib/mail/fake";
import { parseRoster } from "@/lib/roster/parse";
import { adapterBuffer } from "@/lib/testHelpers";
import { buildMock } from "@/lib/mockRoster";
import { autoplayStep } from "./autoplay";
import type { Deps } from "./deps";
import { PERSONAS, nextReply } from "./personas";
import { createRun, fileHash, getInsights, getRunView, managerDecision, simulateReply } from "./runs";
import { runTick } from "./tick";

let db: Db;
let provider: FakeMailProvider;
let deps: Deps;

beforeEach(async () => {
  const d = drizzle(new PGlite(), { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as Db;
  provider = new FakeMailProvider();
  deps = { provider, classify: heuristicClassifier, timers: DEFAULT_TIMERS, maxExchanges: 5, fromAddress: "glowleaf98@gmail.com", now: () => new Date() };
});

async function startMock() {
  const mock = buildMock();
  const buf = await adapterBuffer(mock.creators, mock.invitations);
  const parsed = await parseRoster(buf);
  if (!parsed.ok) throw new Error(parsed.errors.map((e) => e.message).join("; "));
  return createRun(db, deps, { ...parsed, filename: "mock.xlsx", hash: fileHash(buf) });
}

async function playToEnd(runId: string) {
  for (let i = 0; i < 40; i++) if ((await autoplayStep(db, deps, runId)).done) return;
  throw new Error("the campaign did not finish");
}

const get = async (runId: string, n: number) => (await getRunView(db, runId))!.invitations.find((i) => i.id === `INV-${String(n).padStart(3, "0")}`)!;

describe("the agent runs the whole campaign by itself", () => {
  it("reads the mock Excel file, emails everyone, negotiates, escalates and reports once, with no human", async () => {
    const file = fs.readFileSync(path.resolve(import.meta.dirname, "../../../test-data/Glowleaf_Mock_Roster.xlsx"));
    const parsed = await parseRoster(file);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    // the audience data in the sheet is read (an Excel percentage 0.048 becomes 4.8)
    expect(parsed.creators[0]).toMatchObject({ platform: "Instagram", followers: 185000, engagementRate: 4.8, avgReelViews: 62000, standardFee: 10000, maxFee: 14000 });

    const runId = await createRun(db, deps, { ...parsed, filename: "Glowleaf_Mock_Roster.xlsx", hash: fileHash(file) });
    await playToEnd(runId);

    const v = (await getRunView(db, runId))!;
    const out = Object.fromEntries(v.invitations.map((i) => [i.id, `${i.state}${i.agreedFee ? ":" + i.agreedFee : ""}`]));
    expect(out).toEqual({
      "INV-001": "CONFIRMED:10000", // said yes
      "INV-002": "CONFIRMED:10000", // asked for 10,000 (the midpoint), restated, then agreed
      "INV-003": "DECLINED", // asked far above the max, countered once at the max, still wanted more
      "INV-004": "ESCALATED", // exclusivity
      "INV-005": "NO_RESPONSE", // never replied: one reminder, then closed
      "INV-006": "DECLINED", // vague twice
      "INV-007": "DECLINED", // not interested
      "INV-008": "DECLINED", // asked to be removed
      "INV-009": "ESCALATED", // kept negotiating: cutoff after 5 replies
      "INV-010": "ESCALATED", // ad reuse
      "INV-011": "CONFIRMED:13000", // "sounds good"
      "INV-012": "CONFIRMED:8500", // asked below standard: standard restated, then agreed
    });
    expect(v.run.status).toBe("COMPLETED");

    // exactly one summary, in the exact format
    const summaries = provider.sent.filter((m) => m.subject === "Creator outreach summary");
    expect(summaries).toHaveLength(1);
    expect(summaries[0].body.split("\n")).toHaveLength(12);

    // the budget and all rubrics hold on everything that was really sent
    expect(v.scorecard.filter((s) => s.status === "fail").map((s) => [s.key, s.failures])).toEqual([]);
    expect(v.scorecard.find((s) => s.key === "negotiation")).toMatchObject({ passed: 12, total: 12 });

    // the invitations are personalised, only with facts from the sheet
    const invite = provider.sent.find((m) => m.subject === "[INV-001] Collaboration with Glowleaf")!;
    expect(invite.body).toContain("4.8% engagement");
    expect(invite.body).toContain("skincare content on Instagram");
    expect(invite.body).not.toContain("185");
  });

  it("after five creator replies without a deal, a human gets a summary of the whole conversation", async () => {
    const runId = await startMock();
    await playToEnd(runId);

    const row = await get(runId, 9);
    expect(row.state).toBe("ESCALATED");
    expect(row.replyCount).toBe(5);

    const mail = provider.sent.find((m) => m.subject === "ESCALATION [INV-009]")!;
    expect(mail.to).toBe("glowleaf98@gmail.com");
    expect(mail.body).toMatch(/went back and forth several times/);
    expect(mail.body).toContain("Creator replies so far: 5");
    expect(mail.body).toContain("Summary of the conversation:");
    expect(mail.body).toMatch(/1\. Agent: Sent the invitation at the standard fee of ₹11,000/);
    expect(mail.body).toMatch(/Creator: "Could you do ₹/);
    expect(mail.body).toMatch(/Agent: Restated ₹/);
    expect(mail.body).toMatch(/approved maximum ₹15,500/);
    // sent exactly once, and the creator only got a neutral holding reply
    expect(provider.sent.filter((m) => m.subject === "ESCALATION [INV-009]")).toHaveLength(1);
    expect(row.messages.filter((m) => m.direction === "out" && m.kind === "holding")).toHaveLength(1);
  });

  it("a human can offer a fee inside the budget and leave feedback; the agent carries on and closes it", async () => {
    const runId = await startMock();
    await playToEnd(runId);

    // above the approved max is refused; the budget cannot be overridden from here
    const tooHigh = await managerDecision(db, deps, runId, "INV-004", { action: "offer", fee: 99999 });
    expect(tooHigh.ok).toBe(false);
    const tooLow = await managerDecision(db, deps, runId, "INV-004", { action: "offer", fee: 100 });
    expect(tooLow.ok).toBe(false);
    // only escalated invitations wait for a human
    expect((await managerDecision(db, deps, runId, "INV-001", { action: "close" })).ok).toBe(false);

    const ok = await managerDecision(db, deps, runId, "INV-004", { action: "offer", fee: 9500, note: "Exclusivity is fine for 1 month. Offer a bit more." });
    expect(ok.ok).toBe(true);
    let row = await get(runId, 4);
    expect(row.state).toBe("PENDING");
    expect(row.offeredFee).toBe(9500);
    const restate = row.messages.filter((m) => m.direction === "out" && m.kind === "restate_fee");
    expect(restate).toHaveLength(1);
    expect(restate[0].body).toContain("₹9,500");

    // the creator says yes; the agent closes the deal at the fee the human chose
    await simulateReply(db, deps, runId, "INV-004", "Yes, that works for me");
    await runTick(db, deps, { runId });
    row = await get(runId, 4);
    expect(row.state).toBe("CONFIRMED");
    expect(row.agreedFee).toBe(9500);

    // closing another one is a human decision too
    expect((await managerDecision(db, deps, runId, "INV-010", { action: "close", note: "Not worth it" })).ok).toBe(true);
    expect((await get(runId, 10)).state).toBe("DECLINED");

    // the report was already sent once and is never sent again
    await runTick(db, deps);
    await runTick(db, deps);
    expect(provider.sent.filter((m) => m.subject === "Creator outreach summary")).toHaveLength(1);

    // feedback is kept for the manager's insights
    const ins = await getInsights(db);
    expect(ins.feedback.map((f) => f.note)).toEqual(expect.arrayContaining(["Not worth it", "Exclusivity is fine for 1 month. Offer a bit more."]));
    expect(ins.escalations.long_negotiation).toBeGreaterThanOrEqual(1);
  });

  it("the simulated creators cover every scenario and never break the budget", () => {
    expect(PERSONAS.length).toBeGreaterThanOrEqual(12);
    for (const p of PERSONAS) {
      const script = p.script({ standardFee: 10000, maxFee: 14000 });
      expect(nextReply(p, { standardFee: 10000, maxFee: 14000 }, script.length)).toBeNull();
    }
  });
});
