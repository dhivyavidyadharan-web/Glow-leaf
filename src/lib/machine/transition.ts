import { clampPkg, samePkg, scaledLimits } from "./package";
import { type Action, type Event, type Inv, DEFAULT_MAX_EXCHANGES, isTerminal } from "./types";

/**
 * (invitation, event) -> { next, actions }. Pure and deterministic.
 * Precedence: opt-out, escalation, fee cap, a clear yes, then counter / clarify / reminders.
 */
export class FeeCapError extends Error {}

export type TransitionOpts = {
  /** Creator replies after which an unresolved negotiation goes to a human. */
  maxExchanges?: number;
  /** How many reminders may be sent in one stretch of silence (1 in the demo timing, 2 in campaign timing). */
  maxReminders?: number;
  /** Campaign timing: also nudge a creator who went quiet in the middle of a negotiation. */
  nudge?: boolean;
};

/** The opening offer and approved maximum for the deliverables currently being discussed. */
export const limitsOf = (inv: Inv) => scaledLimits(inv, inv.pkg, inv.wanted);

function assertSafe(next: Inv, actions: Action[]): void {
  const fees = [next.offeredFee, next.agreedFee, next.lastStatedFee, ...actions.map((a) => (a.type === "send" ? a.fee : undefined))];
  for (const f of fees) {
    if (f !== null && f !== undefined && f > next.maxFee) throw new FeeCapError(`Fee ${f} is above max_fee ${next.maxFee}`);
  }
  const lim = limitsOf(next);
  if (next.offeredFee < lim.std) throw new FeeCapError(`Offer ${next.offeredFee} is below the standard fee ${lim.std}`);
}

export function transition(inv: Inv, ev: Event, opts: TransitionOpts = {}): { next: Inv; actions: Action[] } {
  const next: Inv = { ...inv };
  const actions: Action[] = [];
  const done = () => {
    assertSafe(next, actions);
    return { next, actions };
  };

  // ---------- timers ----------
  if (ev.type === "timer") {
    if (isTerminal(inv.state)) return done();
    if (ev.timer === "reminder") {
      const maxReminders = opts.maxReminders ?? 1;
      const inTalks = inv.state === "PENDING" || (!!opts.nudge && inv.state === "CLARIFYING");
      const allowed = inTalks && (opts.nudge || !inv.hasReplied) && inv.reminderCount < maxReminders && !inv.doNotContact;
      if (allowed) {
        next.reminderSent = true;
        next.reminderCount = inv.reminderCount + 1;
        next.lastStatedFee = inv.offeredFee;
        actions.push({ type: "send", template: "reminder", fee: inv.offeredFee });
      }
    } else if (ev.timer === "no_response") {
      if (inv.state === "PENDING" && !inv.hasReplied && inv.reminderSent) next.state = "NO_RESPONSE"; // R11
    } else {
      // force close: waiting on a clarification -> DECLINED; otherwise nothing more is coming -> NO_RESPONSE
      next.state = inv.state === "CLARIFYING" ? "DECLINED" : "NO_RESPONSE";
    }
    return done();
  }

  // ---------- replies ----------
  const l = ev.label;

  // R12: opt-out wins over everything. Nothing is sent, not even a goodbye.
  if (l.optOut) {
    next.doNotContact = true;
    if (!isTerminal(inv.state)) {
      next.state = "DECLINED";
      next.hasReplied = true;
    }
    return done();
  }

  if (isTerminal(inv.state)) return done(); // stored by the caller, changes nothing
  if (l.intent === "auto_reply") return done(); // out-of-office: not a real reply, timers keep running
  next.hasReplied = true;
  next.replyCount = inv.replyCount + 1;
  next.reminderCount = 0; // they spoke, so the silence counter starts over

  // R8 / R9: exclusivity, ad reuse, other out-of-brief asks -> human. Overrides a simultaneous fee ask.
  if (l.escalation) {
    next.state = "ESCALATED";
    if (!inv.escalationSent) {
      next.escalationSent = true;
      actions.push({ type: "escalate", reason: l.escalation });
    }
    if (!inv.closingSent) {
      next.closingSent = true;
      actions.push({ type: "send", template: "holding" });
    }
    return done();
  }

  const confirm = (fee: number) => {
    next.state = "CONFIRMED";
    next.agreedFee = fee;
    next.offeredFee = fee;
    next.lastStatedFee = fee;
    next.closingSent = true;
    actions.push({ type: "send", template: "deal_confirmed", fee });
  };
  const decline = () => {
    next.state = "DECLINED";
    next.closingSent = true;
    actions.push({ type: "send", template: "polite_no" });
  };
  const restate = (fee: number) => {
    next.state = "PENDING";
    next.offeredFee = fee;
    next.lastStatedFee = fee;
    actions.push({ type: "send", template: "restate_fee", fee });
  };
  const unclear = () => {
    if (inv.clarifyUsed) return decline(); // still unclear = treated as a no
    next.state = "CLARIFYING";
    next.clarifyUsed = true;
    next.lastStatedFee = inv.offeredFee;
    actions.push({ type: "send", template: "clarify", fee: inv.offeredFee });
  };

  // The creator says what they will (or will not) deliver. Doing less than the campaign wants lowers the fee limits to match.
  let lim = limitsOf(next);
  let scopeChanged = false;
  if (l.deliverables && inv.wanted) {
    const np = clampPkg(l.deliverables, inv.wanted);
    if (np && !samePkg(np, inv.pkg)) {
      next.pkg = np;
      lim = limitsOf(next);
      scopeChanged = true;
      next.lastStatedFee = null; // the fee we stated was for different deliverables
      next.offeredFee = lim.std;
    }
  }

  /** The creator asks for `ask` rupees for the deliverables being discussed. */
  const handleAsk = (ask: number) => {
    if (ask === next.lastStatedFee && !scopeChanged) return confirm(ask); // accepting the fee on the table is a yes
    if (ask > lim.max) {
      // One counter at exactly the approved maximum for these deliverables, then a polite no.
      if (inv.counterUsed && !scopeChanged) return decline();
      next.state = "PENDING";
      next.counterUsed = true;
      next.offeredFee = lim.max;
      next.lastStatedFee = lim.max;
      actions.push({ type: "send", template: "counter_max", fee: lim.max });
      return;
    }
    if (ask <= lim.std) return restate(lim.std); // never below standard, never negotiate downward
    return restate(ask); // within the limit: restate and wait for a clear yes
  };

  const snapshot = { ...next };

  if (scopeChanged && l.fee === null && l.intent !== "decline") {
    restate(lim.std); // they proposed different deliverables without a price: confirm the fee for that scope
  } else {
    switch (l.intent) {
      case "decline":
        decline();
        break;
      case "yes":
        if (l.fee !== null && l.fee !== next.lastStatedFee) handleAsk(l.fee); // "yes, but 15k" is a counter
        else if (next.lastStatedFee === null) restate(next.offeredFee); // "sounds good" with no single fee stated
        else confirm(next.lastStatedFee);
        break;
      case "counter":
        if (l.fee === null) unclear();
        else handleAsk(l.fee);
        break;
      default:
        unclear();
    }
  }

  // Cutoff: after N creator replies and still no settled outcome, the agent stops and a human takes over
  // (with a summary of the whole conversation). A clear yes or no on the Nth reply still closes normally.
  if (!isTerminal(next.state) && next.replyCount >= (opts.maxExchanges ?? DEFAULT_MAX_EXCHANGES)) {
    Object.assign(next, snapshot);
    actions.length = 0;
    next.state = "ESCALATED";
    if (!inv.escalationSent) {
      next.escalationSent = true;
      actions.push({ type: "escalate", reason: "long_negotiation" });
    }
    if (!inv.closingSent) {
      next.closingSent = true;
      actions.push({ type: "send", template: "holding" });
    }
  }
  return done();
}
