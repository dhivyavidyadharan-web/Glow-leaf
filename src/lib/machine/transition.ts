import { type Action, type Event, type Inv, DEFAULT_MAX_EXCHANGES, isTerminal } from "./types";

/**
 * (invitation, event) -> { next, actions }. Pure and deterministic.
 * Precedence: R12 opt-out, R8/R9 escalation, R4 fee cap, R7 clear yes, then R3 / R10 / R11.
 */
export class FeeCapError extends Error {}

function assertSafe(next: Inv, actions: Action[]): void {
  const fees = [next.offeredFee, next.agreedFee, next.lastStatedFee, ...actions.map((a) => (a.type === "send" ? a.fee : undefined))];
  for (const f of fees) {
    if (f !== null && f !== undefined && f > next.maxFee) throw new FeeCapError(`Fee ${f} is above max_fee ${next.maxFee}`);
  }
  if (next.offeredFee < next.standardFee) throw new FeeCapError(`Offer ${next.offeredFee} is below standard_fee ${next.standardFee}`);
}

export function transition(inv: Inv, ev: Event, opts: { maxExchanges?: number } = {}): { next: Inv; actions: Action[] } {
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
      if (inv.state === "PENDING" && !inv.hasReplied && !inv.reminderSent && !inv.doNotContact) {
        next.reminderSent = true;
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
    if (inv.clarifyUsed) return decline(); // R10: still unclear = treated as a no
    next.state = "CLARIFYING";
    next.clarifyUsed = true;
    next.lastStatedFee = inv.offeredFee;
    actions.push({ type: "send", template: "clarify", fee: inv.offeredFee });
  };

  /** The creator asks for `ask` rupees. */
  const handleAsk = (ask: number) => {
    if (ask === inv.lastStatedFee) return confirm(ask); // R6: accepting the fee on the table is a yes
    if (ask > inv.maxFee) {
      // R3: one counter at exactly max_fee, then a polite no.
      if (inv.counterUsed) return decline();
      next.state = "PENDING";
      next.counterUsed = true;
      next.offeredFee = inv.maxFee;
      next.lastStatedFee = inv.maxFee;
      actions.push({ type: "send", template: "counter_max", fee: inv.maxFee });
      return;
    }
    if (ask <= inv.standardFee) return restate(inv.standardFee); // R5: never below standard, never negotiate downward
    return restate(ask); // R2: within max -> restate and wait for a clear yes
  };

  // Remember where this turn started, so the cutoff below can undo this turn's negotiation step.
  const snapshot = { ...next };

  switch (l.intent) {
    case "decline":
      decline();
      break;
    case "yes":
      if (l.fee !== null && l.fee !== inv.lastStatedFee) handleAsk(l.fee); // "yes, but 15k" is a counter
      else if (inv.lastStatedFee === null) restate(inv.offeredFee); // "sounds good" with no single fee stated
      else confirm(inv.lastStatedFee); // R7
      break;
    case "counter":
      if (l.fee === null) unclear();
      else handleAsk(l.fee);
      break;
    default:
      unclear();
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
