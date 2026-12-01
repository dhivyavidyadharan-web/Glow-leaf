import { appearsInText } from "@/lib/fees";
import type { EscalationReason, ReplyLabel } from "@/lib/machine/types";
import { LIMIT_CUE, stripPriceUnits } from "./heuristic";
import type { ClassifierOutput } from "./schema";

/** Code-side checks that run on every classification, whatever produced it. */

export const OPT_OUT_RE =
  /\b(unsubscribe|remove me|take me off|stop (emailing|contacting|messaging|mailing)|do not (email|contact)|don'?t (email|contact|message) me|opt[- ]?out|no more emails)\b/i;

const ESCALATION_RES: [EscalationReason, RegExp][] = [
  ["exclusivity", /\b(exclusiv\w*|non[- ]?compete|only (promote|work) with you)\b/i],
  ["ad_reuse", /\b(usage rights?|ad rights?|reuse|re-use|repost|whitelist\w*|paid ads?|run (it )?as (an )?ads?|perpetu\w*|licen[cs]\w*|content rights?)\b/i],
];

export function stripQuoted(text: string): string {
  let t = text.replace(/\r\n/g, "\n");
  t = t.split("\n").filter((l) => !/^\s*>/.test(l)).join("\n");
  const cuts = [/^On .{5,200}wrote:\s*$/m, /^-{2,}\s*Original Message\s*-{2,}/im, /^From:\s.+\nSent:\s/m, /^-- ?$/m];
  for (const re of cuts) {
    const m = re.exec(t);
    if (m) t = t.slice(0, m.index);
  }
  return t.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, 4000);
}

const BANNED_ACK = /(guarantee|promise|exclusiv|free|discount|bonus|contract|legal|payment|commit|definitely|for sure)/i;

/** The acknowledgement line goes straight into an email, so it is only used if it is plainly safe. */
export function cleanAck(s: string | null | undefined): string | null {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  if (!t || t.length > 160) return null;
  if (/[0-9₹$%]/.test(t) || /\b(rs|inr|rupees?|lakh|k)\b/i.test(t)) return null; // no numbers or prices
  if (BANNED_ACK.test(t)) return null;
  if (/[<>{}\[\]@]/.test(t)) return null;
  return /[.!]$/.test(t) ? t : t + ".";
}

const MENTIONS_DELIVERABLE = /\b(reels?|posts?|stor(?:y|ies)|carousels?|videos?)\b/i;

export function verifyLabel(raw: ClassifierOutput, replyText: string): ReplyLabel {
  let intent = raw.intent;
  let fee = raw.fee;

  // A fee the creator never wrote is a hallucination (or an injection): drop it.
  if (fee !== null && (!Number.isFinite(fee) || fee <= 0 || !appearsInText(Math.round(fee), replyText))) fee = null;
  if (fee !== null) fee = Math.round(fee);

  let escalation: EscalationReason | null = raw.escalation;
  // A "question" needs a real question: a ? and enough words. Hedging like "hmm, maybe?" is just unclear.
  if (escalation === "question" && !(replyText.includes("?") && replyText.trim().split(/\s+/).length >= 6)) escalation = null;
  if (!escalation) {
    for (const [reason, re] of ESCALATION_RES) if (re.test(replyText)) escalation = reason;
  }
  const optOut = raw.opt_out || OPT_OUT_RE.test(replyText);

  // Low confidence is treated as unclear. Safety flags (opt-out, escalation) are kept.
  if (raw.confidence < 0.6) {
    intent = "unclear";
    fee = null;
  }
  if (intent === "auto_reply") fee = null;
  const d = raw.deliverables;
  // The model may only change the deliverables when the reply clearly limits them. A price "per reel" is not a limit.
  const limiting = MENTIONS_DELIVERABLE.test(stripPriceUnits(replyText)) && LIMIT_CUE.test(stripPriceUnits(replyText));
  const deliverables = d && limiting ? { reels: Math.max(0, Math.floor(d.reels || 0)), posts: Math.max(0, Math.floor(d.posts || 0)), stories: Math.max(0, Math.floor(d.stories || 0)) } : null;
  return { intent, fee, optOut, escalation, deliverables: deliverables && (deliverables.reels || deliverables.posts || deliverables.stories) ? deliverables : null, ack: cleanAck(raw.ack) };
}
