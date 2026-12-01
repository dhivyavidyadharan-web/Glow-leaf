import type { Package } from "./package";

/** Pure state-machine types (master prompt §7). No DB, no network, no clock. */

export type State = "PENDING" | "CLARIFYING" | "CONFIRMED" | "DECLINED" | "NO_RESPONSE" | "ESCALATED";
export type TerminalState = "CONFIRMED" | "DECLINED" | "NO_RESPONSE" | "ESCALATED";

const TERMINALS: ReadonlySet<State> = new Set<State>(["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"]);
export const isTerminal = (s: State): s is TerminalState => TERMINALS.has(s);

export type Inv = {
  state: State;
  standardFee: number;
  maxFee: number;
  /** The fee currently on the table. Never above maxFee, never below standardFee. */
  offeredFee: number;
  /** The one fee stated in our last outbound message; null if that message stated none. */
  lastStatedFee: number | null;
  /** Set only when the creator clearly said yes to a specific fee. */
  agreedFee: number | null;
  counterUsed: boolean;
  clarifyUsed: boolean;
  reminderSent: boolean;
  doNotContact: boolean;
  escalationSent: boolean;
  closingSent: boolean;
  hasReplied: boolean;
  /** How many real creator replies have been handled (auto-replies do not count). */
  replyCount: number;
  /** The deliverables the campaign wants, and the ones currently being discussed (a creator may agree to only some). */
  wanted: Package | null;
  pkg: Package | null;
  /** Reminders sent during the current stretch of silence. */
  reminderCount: number;
};

export type EscalationReason = "exclusivity" | "ad_reuse" | "out_of_brief" | "question" | "long_negotiation" | "budget_exhausted";

/** After this many creator replies without a settled outcome, the agent stops and a human takes over. */
export const DEFAULT_MAX_EXCHANGES = 5;

/** What the classifier says about one reply (after verify.ts). Labels only, never decisions. */
export type ReplyLabel = {
  intent: "yes" | "counter" | "decline" | "unclear" | "auto_reply";
  /** The fee the creator named, if any (already verified to appear literally in their reply). */
  fee: number | null;
  optOut: boolean;
  escalation: EscalationReason | null;
  /** What the creator says they will deliver, if they said. */
  deliverables?: Package | null;
  /** One friendly sentence acknowledging what they said, checked to contain no numbers or promises. */
  ack?: string | null;
};

export type TimerEvent = "reminder" | "no_response" | "force_close";

export type Event = { type: "reply"; label: ReplyLabel } | { type: "timer"; timer: TimerEvent };

export type Template = "restate_fee" | "counter_max" | "deal_confirmed" | "polite_no" | "holding" | "clarify" | "reminder";

export type Action = { type: "send"; template: Template; fee?: number } | { type: "escalate"; reason: EscalationReason };

export type TimerConfig = {
  reminderAfterMin: number;
  noResponseAfterMin: number;
  forceCloseAfterMin: number;
  hardDeadlineMin: number;
};

export const DEFAULT_TIMERS: TimerConfig = {
  reminderAfterMin: 45,
  noResponseAfterMin: 90,
  forceCloseAfterMin: 105,
  hardDeadlineMin: 120,
};

/** R1: the initial offer is exactly the standard fee, and that fee is the one stated in the invite. */
export function newInvitation(standardFee: number, maxFee: number, doNotContact = false, wanted: Package | null = null): Inv {
  return {
    state: "PENDING",
    standardFee,
    maxFee,
    offeredFee: standardFee,
    lastStatedFee: standardFee,
    agreedFee: null,
    counterUsed: false,
    clarifyUsed: false,
    reminderSent: false,
    doNotContact,
    escalationSent: false,
    closingSent: false,
    hasReplied: false,
    replyCount: 0,
    wanted,
    pkg: wanted,
    reminderCount: 0,
  };
}
