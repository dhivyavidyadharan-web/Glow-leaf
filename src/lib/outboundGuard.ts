import { hasAmountAbove } from "@/lib/fees";
import type { State, Template } from "@/lib/machine/types";
import { REJECTED_SUBJECT, SUMMARY_SUBJECT } from "@/lib/templates";

/** The last line of defence (R4, R12 and the terminal-state rules). Runs inside sendEmail(); fails closed. */

export type Guard = { ok: true } | { ok: false; reason: string };
const ok: Guard = { ok: true };
const no = (reason: string): Guard => ({ ok: false, reason });

export type CreatorGuardCtx = {
  inviteId: string;
  creatorEmail: string;
  maxFee: number;
  doNotContact: boolean;
  /** State AFTER the transition that produced this email. */
  state: State;
  template: Template | "invite";
  /** Whether this invitation had already sent its closing message before this transition. */
  closingSentBefore: boolean;
};

const CLOSING: ReadonlySet<string> = new Set(["deal_confirmed", "polite_no", "holding"]);

export function guardCreatorEmail(e: { to: string; subject: string; body: string }, c: CreatorGuardCtx): Guard {
  if (c.doNotContact) return no("creator is do-not-contact");
  if (!e.subject.startsWith(`[${c.inviteId}]`)) return no(`subject must start with [${c.inviteId}]`);
  if (e.to.trim().toLowerCase() !== c.creatorEmail.trim().toLowerCase()) return no("recipient is not the invited creator");
  if (hasAmountAbove(`${e.subject}\n${e.body}`, c.maxFee)) return no(`email contains an amount above max_fee ${c.maxFee}`);
  if (/undefined|NaN|\{\{|\}\}/.test(e.body)) return no("email body contains an unfilled placeholder");
  if (c.state === "NO_RESPONSE") return no("NO_RESPONSE invitations are never contacted again");
  if (c.state === "CONFIRMED" || c.state === "DECLINED" || c.state === "ESCALATED") {
    if (!CLOSING.has(c.template)) return no(`a ${c.state} invitation may only send its closing message`);
    if (c.closingSentBefore) return no("the closing message was already sent");
  }
  return ok;
}

export type ManagerGuardCtx =
  | { kind: "escalation"; inviteId: string; escalationSentBefore: boolean }
  | { kind: "summary" }
  | { kind: "rejection" };

export function guardManagerEmail(e: { to: string; subject: string; body: string }, c: ManagerGuardCtx): Guard {
  if (!e.to.trim()) return no("manager email has no recipient");
  if (c.kind === "escalation") {
    if (e.subject !== `ESCALATION [${c.inviteId}]`) return no("escalation subject must be exactly ESCALATION [INV-xxx]");
    if (c.escalationSentBefore) return no("this invitation was already escalated");
    return ok;
  }
  if (c.kind === "summary") return e.subject === SUMMARY_SUBJECT ? ok : no("summary subject must be exactly 'Creator outreach summary'");
  return e.subject === REJECTED_SUBJECT ? ok : no("rejection subject must be exactly 'Creator outreach upload rejected'");
}
