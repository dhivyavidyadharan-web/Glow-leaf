import { describe, it, expect } from "vitest";
import { buildScorecard, type ScoreInvitation, type ScoreMessage } from "./scorecard";
import { renderCreatorEmail, renderSummary } from "@/lib/templates";

const ctx = { inviteId: "INV-001", creatorName: "Riya Sharma", campaign: "Monsoon Glow", deliverables: "1 Reel", postDeadline: "2027-01-20" };
const out = (kind: string, fee?: number): ScoreMessage => {
  const r = renderCreatorEmail(kind as never, ctx, fee);
  return { direction: "out", kind, to: "riya@example.com", ...r };
};
const inv = (over: Partial<ScoreInvitation> = {}): ScoreInvitation => ({
  id: "INV-001",
  standardFee: 10000,
  maxFee: 16000,
  offeredFee: 16000,
  agreedFee: 16000,
  postDeadline: "2027-01-20",
  state: "CONFIRMED",
  counterUsed: true,
  messages: [out("invite", 10000), out("counter_max", 16000), out("deal_confirmed", 16000)],
  events: [
    { type: "email_sent", data: { kind: "invite", fee: 10000 } },
    { type: "email_sent", data: { kind: "counter_max", fee: 16000 } },
    { type: "email_sent", data: { kind: "deal_confirmed", fee: 16000 } },
  ],
  ...over,
});
const get = (r: ReturnType<typeof buildScorecard>, k: string) => r.find((x) => x.key === k)!;

describe("rubric scorecard", () => {
  it("passes a clean negotiation on every rubric", () => {
    const sc = buildScorecard({ invitations: [inv()], runMessages: [{ direction: "out", kind: "summary", to: "m@x.com", ...renderSummary(["INV-001 | CONFIRMED | 16000"]) }], settled: true });
    expect(get(sc, "adherence")).toMatchObject({ status: "pass", passed: 4, total: 4 });
    expect(get(sc, "negotiation")).toMatchObject({ status: "pass", passed: 1, total: 1 });
    expect(get(sc, "grounding")).toMatchObject({ status: "pass", passed: 3, total: 3 });
    expect(get(sc, "learning").status).toBe("info");
  });

  it("fails negotiation and grounding when an email shows an amount above max", () => {
    const bad = inv({ messages: [{ ...out("counter_max", 16000), body: out("counter_max", 16000).body.replace("₹16,000", "₹99,999") }] });
    const sc = buildScorecard({ invitations: [bad], runMessages: [], settled: false });
    expect(get(sc, "negotiation").status).toBe("fail");
    expect(get(sc, "grounding").status).toBe("fail");
  });

  it("fails negotiation when an offer or agreed fee is outside the budget", () => {
    expect(get(buildScorecard({ invitations: [inv({ offeredFee: 20000 })], runMessages: [], settled: false }), "negotiation").status).toBe("fail");
    expect(get(buildScorecard({ invitations: [inv({ agreedFee: 9000 })], runMessages: [], settled: false }), "negotiation").status).toBe("fail");
  });

  it("fails adherence for a wrong subject, a missing persona sign-off, or a malformed summary", () => {
    const wrongSubject = inv({ messages: [{ ...out("invite", 10000), subject: "Hello" }] });
    expect(get(buildScorecard({ invitations: [wrongSubject], runMessages: [], settled: false }), "adherence").status).toBe("fail");
    const noSign = inv({ messages: [{ ...out("invite", 10000), body: "Hi Riya,\n\nPay me ₹10,000" }] });
    expect(get(buildScorecard({ invitations: [noSign], runMessages: [], settled: false }), "adherence").status).toBe("fail");
    const badSummary = buildScorecard({ invitations: [inv()], runMessages: [{ direction: "out", kind: "summary", to: "m", subject: "Summary", body: "INV-001: done" }], settled: true });
    expect(get(badSummary, "adherence").status).toBe("fail");
  });

  it("fails grounding for a made-up date", () => {
    const m = out("invite", 10000);
    const made = inv({ messages: [{ ...m, body: m.body.replace("20 January 2027", "5 March 2027") }] });
    const g = get(buildScorecard({ invitations: [made], runMessages: [], settled: false }), "grounding");
    expect(g.status).toBe("fail");
    expect(g.failures[0]).toMatch(/not in the roster/);
  });

  it("counts blocked sends as proof the guard worked, not as a failure", () => {
    const withBlock = inv({ events: [...inv().events, { type: "email_blocked", data: { reason: "x" } }] });
    const n = get(buildScorecard({ invitations: [withBlock], runMessages: [], settled: false }), "negotiation");
    expect(n.status).toBe("pass");
    expect(n.facts.join(" ")).toMatch(/1 send attempt stopped/);
  });
});

describe("scorecard with reduced deliverables", () => {
  const wanted = { reels: 1, posts: 1, stories: 0 };
  it("a creator doing only the reel is checked against the reel's share, not the full package minimum", () => {
    const reelOnly = inv({ standardFee: 10000, maxFee: 20000, offeredFee: 7100, agreedFee: 7100, wanted, pkg: { reels: 1, posts: 0, stories: 0 }, messages: [], events: [] });
    expect(get(buildScorecard({ invitations: [reelOnly], runMessages: [], settled: true }), "negotiation").status).toBe("pass");
  });
  it("but the same fee for the full package is still too low", () => {
    const full = inv({ standardFee: 10000, maxFee: 20000, offeredFee: 7100, agreedFee: 7100, wanted, pkg: wanted, messages: [], events: [] });
    expect(get(buildScorecard({ invitations: [full], runMessages: [], settled: true }), "negotiation").status).toBe("fail");
  });
});
