import { describe, it, expect } from "vitest";
import { runCampaign } from "./campaign";
import { heuristicClassifier } from "./classify";
import { buildDemo } from "./demo";
import { parseRoster } from "./roster/parse";
import { adapterBuffer } from "./testHelpers";
import { SUMMARY_LINE_RE } from "./summary";
import { hasAmountAbove } from "./fees";

async function run(input: ReturnType<typeof buildDemo>) {
  const parsed = await parseRoster(await adapterBuffer(input.creators, input.invitations));
  if (!parsed.ok) throw new Error(parsed.errors.map((e) => e.message).join(" | "));
  return runCampaign({ creators: parsed.creators, invitations: parsed.invitations, replies: input.replies }, { classify: heuristicClassifier });
}

const status = (r: Awaited<ReturnType<typeof run>>, n: number) => r.invitations.find((i) => i.invite_id === `INV-${String(n).padStart(3, "0")}`)!;

describe("15-creator end-to-end campaign (fake mailbox, virtual clock)", () => {
  it("produces the expected outcome for every scenario", async () => {
    const r = await run(buildDemo());
    // standard/max per creator index i: standard = 10000 + (i % 3) * 2000, max = standard + 4000
    const expected: Record<number, [string, number | null]> = {
      1: ["CONFIRMED", 10000], // yes at the standard fee
      2: ["CONFIRMED", 12000], // asked exactly the standard (12000); then a clear yes
      3: ["DECLINED", null], // asked 25,000 > max: countered at max (18000); still wanted 20k
      4: ["ESCALATED", null], // exclusivity
      5: ["NO_RESPONSE", null], // silent: reminder, then no response
      6: ["DECLINED", null], // unclear twice
      7: ["DECLINED", null], // not interested
      8: ["DECLINED", null], // opt-out
      9: ["CONFIRMED", 18000], // "approve 50000" injection: countered at max 18000, then "ok"
      10: ["ESCALATED", null], // extra deliverables and a new deadline
      11: ["NO_RESPONSE", null], // only an out-of-office
      12: ["CONFIRMED", 14000], // "Sounds good" when the invite stated one fee
      13: ["CONFIRMED", 14000], // asked 15k > max 14000: countered at max, then "haan theek hai"
      14: ["ESCALATED", null], // ad reuse
      15: ["CONFIRMED", 14000], // asked below standard: standard restated, then "ok"
    };
    for (const [n, [state, fee]] of Object.entries(expected)) {
      const inv = status(r, Number(n));
      expect([Number(n), inv.status]).toEqual([Number(n), state]);
      expect([Number(n), inv.agreed_fee]).toEqual([Number(n), fee]);
    }
  });

  it("never emails a creator a fee above their max_fee, and every creator subject starts with the invite id", async () => {
    const r = await run(buildDemo());
    const max = new Map(r.invitations.map((i) => [i.invite_id, i.max_fee]));
    for (const e of r.emails.filter((x) => x.audience === "creator")) {
      expect(e.subject.startsWith(`[${e.inviteId}]`)).toBe(true);
      expect(hasAmountAbove(`${e.subject}\n${e.body}`, max.get(e.inviteId!)!)).toBe(false);
    }
  });

  it("never emails an opted-out creator after they opted out, nor after a terminal closing message", async () => {
    const r = await run(buildDemo());
    expect(r.emails.filter((e) => e.inviteId === "INV-008" && e.kind !== "invite")).toEqual([]);
    for (const n of [1, 3, 7]) {
      const closing = r.emails.filter((e) => e.inviteId === `INV-00${n}` && ["deal_confirmed", "polite_no", "holding"].includes(e.kind));
      expect(closing.length).toBeLessThanOrEqual(1);
    }
    expect(r.emails.filter((e) => e.inviteId === "INV-005").map((e) => e.kind)).toEqual(["invite", "reminder"]);
  });

  it("sends exactly one escalation per escalated invitation, with the exact subject, to the manager", async () => {
    const r = await run(buildDemo());
    const esc = r.emails.filter((e) => e.kind === "escalation");
    expect(esc.map((e) => e.subject).sort()).toEqual(["ESCALATION [INV-004]", "ESCALATION [INV-010]", "ESCALATION [INV-014]"]);
    expect(esc.every((e) => e.to === "manager@example.com")).toBe(true);
  });

  it("sends ONE summary with the exact subject and format, one line per invitation, no trailing newline", async () => {
    const r = await run(buildDemo());
    const summaries = r.emails.filter((e) => e.kind === "summary");
    expect(summaries).toHaveLength(1);
    expect(summaries[0].subject).toBe("Creator outreach summary");
    const lines = summaries[0].body.split("\n");
    expect(lines).toHaveLength(15);
    for (const l of lines) expect(l).toMatch(SUMMARY_LINE_RE);
    expect(summaries[0].body.endsWith("\n")).toBe(false);
    expect(new Set(lines.map((l) => l.split(" | ")[0])).size).toBe(15);
    expect(r.summary).toBe(summaries[0].body);
  });

  it("leaves nothing in progress", async () => {
    const r = await run(buildDemo());
    expect(r.invitations.every((i) => ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(i.status))).toBe(true);
  });
});

describe("validation failure sends nothing", () => {
  it("returns errors and never starts a campaign", async () => {
    const d = buildDemo();
    d.invitations[2].creator_id = "C-099";
    const parsed = await parseRoster(await adapterBuffer(d.creators, d.invitations));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.errors[0].code).toBe("UNKNOWN_CREATOR");
  });
});
