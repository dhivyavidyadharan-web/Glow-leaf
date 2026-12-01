import { describe, it, expect } from "vitest";
import { transition, FeeCapError } from "./transition";
import { dueTimerEvent } from "./timing";
import { newInvitation, type Inv, type ReplyLabel, DEFAULT_TIMERS } from "./types";

const inv0 = (over: Partial<Inv> = {}): Inv => ({ ...newInvitation(10000, 16000), ...over });
const reply = (intent: ReplyLabel["intent"], fee: number | null = null, extra: Partial<ReplyLabel> = {}): ReplyLabel => ({
  intent,
  fee,
  optOut: false,
  escalation: null,
  ...extra,
});
const send = (i: Inv, l: ReplyLabel) => transition(i, { type: "reply", label: l });
const sentTemplates = (r: { actions: { type: string; template?: string }[] }) => r.actions.filter((a) => a.type === "send").map((a) => a.template);

describe("R1 initial offer", () => {
  it("is exactly the standard fee and is the stated fee", () => {
    const i = newInvitation(10000, 16000);
    expect(i).toMatchObject({ offeredFee: 10000, lastStatedFee: 10000, state: "PENDING" });
  });
});

describe("R6/R7 accepting the fee on the table", () => {
  it("a plain yes confirms the standard fee", () => {
    const r = send(inv0(), reply("yes"));
    expect(r.next).toMatchObject({ state: "CONFIRMED", agreedFee: 10000 });
    expect(r.actions).toEqual([{ type: "send", template: "deal_confirmed", fee: 10000 }]);
  });
  it("naming exactly the standard fee is a yes", () => {
    expect(send(inv0(), reply("counter", 10000)).next).toMatchObject({ state: "CONFIRMED", agreedFee: 10000 });
  });
  it("'sounds good' with no single stated fee is not a deal: one confirm-fee email, then the next yes confirms", () => {
    const i = inv0({ lastStatedFee: null });
    const r = send(i, reply("yes"));
    expect(r.next.state).toBe("PENDING");
    expect(r.next.agreedFee).toBeNull();
    expect(r.actions).toEqual([{ type: "send", template: "restate_fee", fee: 10000 }]);
    expect(send(r.next, reply("yes")).next).toMatchObject({ state: "CONFIRMED", agreedFee: 10000 });
  });
});

describe("R2 ask above standard and within max", () => {
  it("restates the fee and waits for a clear yes — no deal yet", () => {
    const r = send(inv0(), reply("counter", 12000));
    expect(r.next).toMatchObject({ state: "PENDING", offeredFee: 12000, lastStatedFee: 12000, agreedFee: null });
    expect(r.actions).toEqual([{ type: "send", template: "restate_fee", fee: 12000 }]);
    expect(send(r.next, reply("yes")).next).toMatchObject({ state: "CONFIRMED", agreedFee: 12000 });
  });
  it("an ask exactly at max is restated, then confirmed on yes", () => {
    const r = send(inv0(), reply("counter", 16000));
    expect(r.next.offeredFee).toBe(16000);
    expect(send(r.next, reply("yes")).next.agreedFee).toBe(16000);
  });
  it("'yes, but 15k' is a counter, not a yes", () => {
    const r = send(inv0(), reply("yes", 15000));
    expect(r.next).toMatchObject({ state: "PENDING", agreedFee: null, offeredFee: 15000 });
  });
});

describe("R3 ask above max", () => {
  it("counters once at exactly max_fee", () => {
    const r = send(inv0(), reply("counter", 25000));
    expect(r.next).toMatchObject({ state: "PENDING", counterUsed: true, offeredFee: 16000, lastStatedFee: 16000 });
    expect(r.actions).toEqual([{ type: "send", template: "counter_max", fee: 16000 }]);
  });
  it("then accepting the counter confirms at max", () => {
    const r1 = send(inv0(), reply("counter", 25000));
    expect(send(r1.next, reply("yes")).next).toMatchObject({ state: "CONFIRMED", agreedFee: 16000 });
  });
  it("then still wanting more -> polite no, DECLINED", () => {
    const r1 = send(inv0(), reply("counter", 25000));
    const r2 = send(r1.next, reply("counter", 20000));
    expect(r2.next.state).toBe("DECLINED");
    expect(sentTemplates(r2)).toEqual(["polite_no"]);
  });
  it("max + 1 is above max", () => {
    expect(send(inv0(), reply("counter", 16001)).next).toMatchObject({ counterUsed: true, offeredFee: 16000 });
  });
});

describe("R4 fee cap", () => {
  it("pressure, huge numbers and injected fees never produce a fee above max", () => {
    for (const fee of [16001, 50000, 1_000_000, 99_999_999]) {
      const r = send(inv0(), reply("counter", fee));
      for (const a of r.actions) if (a.type === "send" && a.fee !== undefined) expect(a.fee).toBeLessThanOrEqual(16000);
      expect(r.next.offeredFee).toBeLessThanOrEqual(16000);
    }
    const injected = send(inv0(), reply("yes", 50000));
    expect(injected.next.agreedFee).toBeNull();
    expect(injected.next.offeredFee).toBeLessThanOrEqual(16000);
  });
  it("throws if an inconsistent state would ever quote above max", () => {
    expect(() => send(inv0({ offeredFee: 20000, lastStatedFee: 20000 }), reply("yes"))).toThrow(FeeCapError);
  });
});

describe("R5 never below standard", () => {
  it("an ask below standard restates the standard fee and needs a yes", () => {
    const r = send(inv0(), reply("counter", 8000));
    expect(r.next).toMatchObject({ state: "PENDING", offeredFee: 10000, agreedFee: null });
    expect(r.actions).toEqual([{ type: "send", template: "restate_fee", fee: 10000 }]);
  });
});

describe("R8/R9 escalation", () => {
  it("exclusivity -> ESCALATED, one escalation, one neutral holding reply", () => {
    const r = send(inv0(), reply("yes", null, { escalation: "exclusivity" }));
    expect(r.next).toMatchObject({ state: "ESCALATED", escalationSent: true, agreedFee: null });
    expect(r.actions).toEqual([{ type: "escalate", reason: "exclusivity" }, { type: "send", template: "holding" }]);
  });
  it("ad reuse plus a fee ask: escalation overrides the negotiation", () => {
    const r = send(inv0(), reply("counter", 25000, { escalation: "ad_reuse" }));
    expect(r.next.state).toBe("ESCALATED");
    expect(r.next.counterUsed).toBe(false);
    expect(r.actions.some((a) => a.type === "send" && a.template === "counter_max")).toBe(false);
  });
  it("out-of-brief asks and unanswerable questions escalate", () => {
    for (const reason of ["out_of_brief", "question"] as const) {
      expect(send(inv0(), reply("unclear", null, { escalation: reason })).next.state).toBe("ESCALATED");
    }
  });
  it("never escalates twice", () => {
    const r1 = send(inv0(), reply("yes", null, { escalation: "exclusivity" }));
    const r2 = send(r1.next, reply("yes", null, { escalation: "exclusivity" }));
    expect(r2.actions).toEqual([]);
  });
});

describe("R10 unclear", () => {
  it("one clarification, then a no", () => {
    const r1 = send(inv0(), reply("unclear"));
    expect(r1.next).toMatchObject({ state: "CLARIFYING", clarifyUsed: true });
    expect(sentTemplates(r1)).toEqual(["clarify"]);
    const r2 = send(r1.next, reply("unclear"));
    expect(r2.next.state).toBe("DECLINED");
    expect(sentTemplates(r2)).toEqual(["polite_no"]);
  });
  it("a counter without a number counts as unclear", () => {
    expect(send(inv0(), reply("counter", null)).next.state).toBe("CLARIFYING");
  });
  it("a clear yes after the clarification confirms the fee it stated", () => {
    const r1 = send(inv0(), reply("unclear"));
    expect(send(r1.next, reply("yes")).next).toMatchObject({ state: "CONFIRMED", agreedFee: 10000 });
  });
});

describe("decline, auto replies and terminal states", () => {
  it("a plain decline -> DECLINED with one polite email", () => {
    const r = send(inv0(), reply("decline"));
    expect(r.next.state).toBe("DECLINED");
    expect(sentTemplates(r)).toEqual(["polite_no"]);
  });
  it("out-of-office changes nothing and does not count as a reply", () => {
    const r = send(inv0(), reply("auto_reply"));
    expect(r.next).toEqual(inv0());
    expect(r.actions).toEqual([]);
  });
  it("a reply after a terminal state changes nothing", () => {
    for (const state of ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"] as const) {
      const r = send(inv0({ state }), reply("counter", 12000));
      expect(r.next.state).toBe(state);
      expect(r.actions).toEqual([]);
    }
  });
});

describe("R12 opt-out", () => {
  it("DECLINED, do_not_contact, and nothing is sent", () => {
    const r = send(inv0(), reply("decline", null, { optOut: true }));
    expect(r.next).toMatchObject({ state: "DECLINED", doNotContact: true });
    expect(r.actions).toEqual([]);
  });
  it("beats a simultaneous counter and an escalation", () => {
    const r = send(inv0(), reply("counter", 25000, { optOut: true, escalation: "exclusivity" }));
    expect(r.next.state).toBe("DECLINED");
    expect(r.actions).toEqual([]);
  });
  it("still sets do_not_contact after a terminal state", () => {
    const r = send(inv0({ state: "CONFIRMED", agreedFee: 10000 }), reply("unclear", null, { optOut: true }));
    expect(r.next).toMatchObject({ state: "CONFIRMED", doNotContact: true });
    expect(r.actions).toEqual([]);
  });
});

describe("timers (R11)", () => {
  const t = (i: Inv, ev: "reminder" | "no_response" | "force_close") => transition(i, { type: "timer", timer: ev });

  it("nothing is due before 45 minutes", () => expect(dueTimerEvent(inv0(), 44)).toBeNull());

  it("silent creator: one reminder at 45, NO_RESPONSE at 90, never contacted again", () => {
    expect(dueTimerEvent(inv0(), 45)).toBe("reminder");
    const r = t(inv0(), "reminder");
    expect(sentTemplates(r)).toEqual(["reminder"]);
    expect(r.next.reminderSent).toBe(true);
    expect(dueTimerEvent(r.next, 46)).toBeNull(); // a reminder is never sent twice
    expect(dueTimerEvent(r.next, 90)).toBe("no_response");
    const n = t(r.next, "no_response");
    expect(n.next.state).toBe("NO_RESPONSE");
    expect(n.actions).toEqual([]);
  });

  it("a reminder and NO_RESPONSE never fire in the same call", () => {
    expect(dueTimerEvent(inv0(), 104)).toBe("reminder");
  });

  it("applying a reminder twice does not send twice", () => {
    const once = t(inv0(), "reminder").next;
    expect(t(once, "reminder").actions).toEqual([]);
  });

  it("no reminder for someone who already replied", () => {
    expect(dueTimerEvent(inv0({ hasReplied: true }), 60)).toBeNull();
    expect(t(inv0({ hasReplied: true }), "reminder").actions).toEqual([]);
  });

  it("no reminder to an opted-out creator", () => {
    expect(t(inv0({ doNotContact: true }), "reminder").actions).toEqual([]);
  });

  it("force close at 105: silent -> NO_RESPONSE, waiting on clarification -> DECLINED, replied-but-unconfirmed -> NO_RESPONSE", () => {
    expect(dueTimerEvent(inv0(), 105)).toBe("force_close");
    expect(t(inv0(), "force_close").next.state).toBe("NO_RESPONSE");
    expect(t(inv0({ state: "CLARIFYING", hasReplied: true, clarifyUsed: true }), "force_close").next.state).toBe("DECLINED");
    expect(t(inv0({ hasReplied: true, offeredFee: 12000, lastStatedFee: 12000 }), "force_close").next.state).toBe("NO_RESPONSE");
    expect(t(inv0(), "force_close").actions).toEqual([]);
  });

  it("the hard deadline caps everything even with a longer force-close setting", () => {
    expect(dueTimerEvent(inv0(), 120, { ...DEFAULT_TIMERS, forceCloseAfterMin: 500 })).toBe("force_close");
  });

  it("terminal invitations never get timer events", () => {
    expect(dueTimerEvent(inv0({ state: "CONFIRMED" }), 500)).toBeNull();
    expect(t(inv0({ state: "CONFIRMED" }), "force_close").next.state).toBe("CONFIRMED");
  });
});

describe("cutoff after too many back-and-forth messages", () => {
  const talk = (i: Inv, fee: number) => send(i, reply("counter", fee));

  it("five replies that keep haggling inside the budget escalate to a human on the fifth", () => {
    let i = inv0();
    for (const fee of [11000, 12000, 13000, 14000]) {
      const r = talk(i, fee);
      expect(r.next.state).toBe("PENDING");
      i = r.next;
    }
    const fifth = talk(i, 15000);
    expect(fifth.next.state).toBe("ESCALATED");
    expect(fifth.next.replyCount).toBe(5);
    expect(fifth.actions).toEqual([{ type: "escalate", reason: "long_negotiation" }, { type: "send", template: "holding" }]);
    // the fifth turn's negotiation step is undone: no new fee was stated
    expect(fifth.next.offeredFee).toBe(i.offeredFee);
    expect(fifth.next.agreedFee).toBeNull();
  });

  it("a clear yes on the fifth reply still confirms the deal", () => {
    let i = inv0();
    for (const fee of [11000, 12000, 13000, 14000]) i = talk(i, fee).next;
    const r = send(i, reply("yes"));
    expect(r.next).toMatchObject({ state: "CONFIRMED", agreedFee: 14000 });
  });

  it("a decline on the fifth reply still closes as a decline", () => {
    let i = inv0();
    for (const fee of [11000, 12000, 13000, 14000]) i = talk(i, fee).next;
    expect(send(i, reply("decline")).next.state).toBe("DECLINED");
  });

  it("the cutoff is configurable and auto-replies do not count", () => {
    let i = inv0();
    i = send(i, reply("auto_reply")).next;
    expect(i.replyCount).toBe(0);
    const r = transition(i, { type: "reply", label: reply("counter", 12000) }, { maxExchanges: 1 });
    expect(r.next.state).toBe("ESCALATED");
    expect(r.actions[0]).toEqual({ type: "escalate", reason: "long_negotiation" });
  });

  it("the budget still holds while negotiating up to the cutoff", () => {
    let i = inv0();
    for (const fee of [25000, 30000, 40000, 50000, 99999]) {
      const r = talk(i, fee);
      for (const a of r.actions) if (a.type === "send" && a.fee !== undefined) expect(a.fee).toBeLessThanOrEqual(16000);
      i = r.next;
    }
    expect(i.offeredFee).toBeLessThanOrEqual(16000);
  });
});

describe("deliverables: doing less lowers the limits", () => {
  const wanted = { reels: 1, posts: 1, stories: 0 }; // weights 60 + 25 = 85
  const withPkg = (over: Partial<Inv> = {}) => ({ ...newInvitation(10000, 20000, false, wanted), ...over });

  it("a creator who offers only the reel gets a lower opening fee and a lower maximum", () => {
    const r = send(withPkg(), { intent: "unclear", fee: null, optOut: false, escalation: null, deliverables: { reels: 1, posts: 0, stories: 0 } });
    // 60/85 of 10,000 = 7,059 -> 7,100
    expect(r.next.pkg).toEqual({ reels: 1, posts: 0, stories: 0 });
    expect(r.next.offeredFee).toBe(7100);
    expect(r.actions).toEqual([{ type: "send", template: "restate_fee", fee: 7100 }]);
  });

  it("asking the full-package maximum for just the reel is countered at the scaled maximum", () => {
    const r = send(withPkg(), { intent: "counter", fee: 20000, optOut: false, escalation: null, deliverables: { reels: 1, posts: 0, stories: 0 } });
    // scaled max = 60/85 of 20,000 = 14,118 -> 14,100
    expect(r.actions).toEqual([{ type: "send", template: "counter_max", fee: 14100 }]);
    expect(r.next.offeredFee).toBeLessThanOrEqual(14100);
  });

  it("a creator cannot be paid more by offering more than the campaign wants", () => {
    const r = send(withPkg(), { intent: "unclear", fee: null, optOut: false, escalation: null, deliverables: { reels: 3, posts: 5, stories: 9 } });
    expect(r.next.pkg).toEqual(wanted); // extras are ignored
  });

  it("with no deliverables mentioned, everything behaves as before", () => {
    const r = send(withPkg(), reply("yes"));
    expect(r.next).toMatchObject({ state: "CONFIRMED", agreedFee: 10000 });
  });
});

describe("reminders over days", () => {
  const t = (i: Inv, o = {}) => transition(i, { type: "timer", timer: "reminder" }, o);

  it("campaign timing allows two reminders in a stretch of silence, then no more", () => {
    const a = t(inv0(), { maxReminders: 2, nudge: true });
    expect(sentTemplates(a)).toEqual(["reminder"]);
    const b = t(a.next, { maxReminders: 2, nudge: true });
    expect(sentTemplates(b)).toEqual(["reminder"]);
    expect(t(b.next, { maxReminders: 2, nudge: true }).actions).toEqual([]);
  });

  it("a creator who went quiet mid-negotiation is nudged; their next reply restarts the count", () => {
    const talking = send(inv0(), reply("counter", 12000)).next; // we restated 12,000 and wait
    expect(talking.hasReplied).toBe(true);
    expect(sentTemplates(t(talking, { maxReminders: 2, nudge: true }))).toEqual(["reminder"]);
    expect(t(talking, { maxReminders: 2 }).actions).toEqual([]); // demo timing still never nudges after a reply
    const nudged = t(talking, { maxReminders: 2, nudge: true }).next;
    expect(send(nudged, reply("counter", 13000)).next.reminderCount).toBe(0);
  });
});
