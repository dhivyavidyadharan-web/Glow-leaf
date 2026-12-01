import { formatDateLong, formatINR } from "@/lib/format";
import type { EscalationReason, Template } from "@/lib/machine/types";
import type { RosterError } from "@/lib/roster/parse";

/**
 * Email text is templates with slots. No LLM writes any of it, and no fee is ever computed here:
 * the caller passes the fee the state machine chose.
 */

export type CreatorCtx = {
  inviteId: string;
  creatorName: string;
  campaign: string | null;
  deliverables: string | null;
  postDeadline: string | null;
  // Optional facts from the roster. Used only to personalise; never invented.
  niche?: string | null;
  platform?: string | null;
  engagementRate?: number | null;
  /** A friendly line acknowledging the creator's last reply (already checked: no numbers or promises). */
  ack?: string | null;
  /** Which drafting style to use. Only the wording changes. */
  style?: string;
  /** A line or two about the product, written by the manager. */
  about?: string | null;
};

export type Rendered = { subject: string; body: string };

/** Every creator email uses this subject, so it always starts with the invite ID and threads cleanly. */
export const creatorSubject = (inviteId: string) => `[${inviteId}] Collaboration with Glowleaf`;

export const SIGN_OFF = "Warm regards,\nMeera\nCreator Partnerships, Glowleaf";
const firstName = (n: string) => n.trim().split(/\s+/)[0] || "there";
const deadlineText = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? formatDateLong(d) : d);

function detailsBlock(c: CreatorCtx, fee?: number): string {
  const rows: string[] = [];
  if (c.campaign) rows.push(`- Campaign: ${c.campaign}`);
  if (c.deliverables) rows.push(`- Deliverables: ${c.deliverables}`);
  if (c.postDeadline) rows.push(`- Post deadline: ${deadlineText(c.postDeadline)}`);
  if (fee !== undefined) rows.push(`- Fee: ${formatINR(fee)}`);
  return rows.join("\n");
}

function compose(c: CreatorCtx, lines: { context: string; ask: string; fee?: number; showDetails?: boolean; howToReply?: string; closing?: string }): Rendered {
  // A personal acknowledgement already says thanks, so the template's own opener is dropped to avoid thanking twice.
  const OPENERS = [/^Thanks for getting back to me! /, /^Thank you for being upfront about your rate, I really appreciate it\.? ?/, /^Wonderful, thank you! /, /^Thank you so much for letting us know and for your time\.( |$)/, /^Thank you for your message and for the details\.( |$)/];
  const context = c.ack ? OPENERS.reduce((s, re) => s.replace(re, ""), lines.context) : lines.context;
  const parts = [`Hi ${firstName(c.creatorName)},`, `${c.ack ? c.ack + " " : ""}${context}`.trim()];
  const details = lines.showDetails === false ? "" : detailsBlock(c, lines.fee);
  if (details) parts.push(`Details:\n${details}`);
  parts.push(lines.ask);
  if (lines.howToReply) parts.push(lines.howToReply);
  if (lines.closing) parts.push(lines.closing);
  parts.push(SIGN_OFF);
  return { subject: creatorSubject(c.inviteId), body: parts.join("\n\n") };
}

/** One grounded sentence about why we picked this creator, using only what the roster says. Empty if the roster has nothing. */
function whyYou(c: CreatorCtx): string {
  const parts: string[] = [];
  if (c.niche || c.platform) parts.push(`We have been following your ${c.niche ? c.niche + " " : ""}content${c.platform ? " on " + c.platform : ""}`);
  if (c.engagementRate) parts.push(parts.length ? `and your ${c.engagementRate}% engagement really stood out` : `Your ${c.engagementRate}% engagement really stood out to us`);
  return parts.length ? ` ${parts.join(" ")}.` : "";
}

const REPLY_HINT = 'If this sounds good, just reply "yes" and we will take it from there. If you would like to talk about the fee or what is included, tell us what would work for you. We are happy to find something that suits you.';
const WARM_CLOSING = "Thank you so much for your time. We would be so happy to work with you, and we look forward to hearing from you!";
const LOOKING_FORWARD = "Looking forward to hearing from you!";

export function renderCreatorEmail(template: Template | "invite", c: CreatorCtx, fee?: number): Rendered {
  const need = () => {
    if (fee === undefined) throw new Error(`Template "${template}" needs a fee`);
    return fee;
  };
  const style = c.style ?? "";
  const goLive = c.postDeadline ? deadlineText(c.postDeadline) : null;
  switch (template) {
    case "invite": {
      const fit = whyYou(c);
      const about = c.about ? ` ${c.about.replace(/\s+/g, " ").trim()}` : "";
      const campaign = c.campaign ? ` our campaign "${c.campaign}"` : " our next campaign";
      const hello = "I hope you are having a lovely week!";
      const who = "I'm Meera from Glowleaf, a skincare brand based in Mumbai.";
      // Nothing here states anything about the brand beyond what the manager typed: no invented claims.
      // The "story" style leads with the product line, so without one it is the same as the warm style.
      const effective = style === "story" && !c.about ? "warm" : style;
      const context =
        effective === "value"
          ? `${hello} ${who}${fit || " We think you would be a wonderful fit for what we are building."}${about} We would love to invite you to be part of${campaign}.`
          : effective === "story"
            ? `${who}${about} ${hello}${fit} We would love to invite you to be part of${campaign}.`
            : `${hello} ${who}${about}${fit} We would love to invite you to be part of${campaign}.`;
      return compose(c, {
        context,
        ask: "Here is what we have in mind. Would you be up for it?",
        fee: need(),
        howToReply: REPLY_HINT,
        closing: WARM_CLOSING,
      });
    }
    case "restate_fee": {
      const context =
        style === "value"
          ? "Thanks for getting back to me! Your content is a big reason we reached out, so we would love to make this work."
          : style === "scope"
            ? "Thanks for getting back to me! We are happy to talk about what is included too, so we can find something that works for you."
            : "Thanks for getting back to me! So we're on the same page, here is what we can do.";
      return compose(c, { context, ask: `We can do ${formatINR(need())} for this collaboration. Does that work for you?`, fee, howToReply: 'Please reply "yes" to confirm that fee and we will lock it in.', closing: LOOKING_FORWARD });
    }
    case "counter_max": {
      const base = "Thank you for being upfront about your rate, I really appreciate it.";
      const context =
        style === "value"
          ? `${base}${c.engagementRate ? ` Your ${c.engagementRate}% engagement is a big reason we want to work with you, so we have stretched as far as we can.` : " We really want to work with you, so we have stretched as far as we can."}`
          : style === "scope"
            ? `${base} If it helps, we are also open to adjusting what is included to fit your rate.`
            : `${base}${c.engagementRate ? ` Your ${c.engagementRate}% engagement is a big reason we want to work with you, so we have stretched as far as we can.` : ""}`;
      const timeline = style === "deadline" && goLive ? ` We are locking in our creators for the ${goLive} launch.` : "";
      return compose(c, {
        context: `${context}${timeline}`,
        ask: `The most we are able to approve for this collaboration is ${formatINR(need())}. Would that work for you?`,
        fee,
        howToReply: 'Please reply "yes" if you are happy with that.',
        closing: "We would love to have you on board. Looking forward to hearing from you!",
      });
    }
    case "clarify":
      return compose(c, {
        context: "I want to make sure I understood your message correctly.",
        ask: `Our offer is ${formatINR(need())}. Could you let us know with a clear yes or no, or tell us the fee you would like to discuss?`,
        fee,
        closing: LOOKING_FORWARD,
      });
    case "reminder":
      return compose(c, {
        context: style === "deadline" && goLive ? `I wanted to check in as we are finalising our creator line-up for the ${goLive} launch.` : "Just a gentle reminder about the collaboration I sent over earlier. I know inboxes get busy!",
        ask: "Would you be able to let us know if you are interested?",
        fee: need(),
        howToReply: 'Just reply "yes" to accept, or tell us what would work for you.',
        closing: LOOKING_FORWARD,
      });
    case "deal_confirmed":
      return compose(c, {
        context: "Wonderful, thank you! It is confirmed. Here is a summary of what we agreed.",
        ask: "We will be in touch with the next steps shortly. We are excited to work with you!",
        fee: need(),
      });
    case "polite_no":
      return compose(c, {
        context: "Thank you so much for letting us know and for your time.",
        ask: "We understand, and we would love to work together on a future campaign.",
        showDetails: false,
      });
    case "holding":
      return compose(c, {
        context: "Thank you for your message and for the details.",
        ask: "I have passed this on to our team and they will get back to you directly.",
        showDetails: false,
      });
  }
}

// ---------- manager emails (exact subjects) ----------

export const SUMMARY_SUBJECT = "Creator outreach summary";
export const REJECTED_SUBJECT = "Creator outreach upload rejected";
export const escalationSubject = (inviteId: string) => `ESCALATION [${inviteId}]`;

const REASON_TEXT: Record<EscalationReason, string> = {
  exclusivity: "The creator asked about exclusivity.",
  ad_reuse: "The creator asked about reusing their content in ads.",
  out_of_brief: "The creator asked for something outside the brief (extra deliverables, a new deadline or a different product).",
  question: "The creator asked a question the system cannot answer.",
  long_negotiation: "The conversation went back and forth several times without settling, so the agent stopped and handed it to you.",
  budget_exhausted: "The campaign budget that is left is not enough to confirm this creator at the current offer, so the agent stopped and handed it to you.",
};

/** What the agent did, in plain words, for the human's summary. Facts only: the fee comes from the engine's own record. */
export function agentActionText(kind: string, fee?: number | null): string {
  const f = fee ? formatINR(fee) : "";
  switch (kind) {
    case "invite":
      return `Sent the invitation at the standard fee of ${f}`;
    case "restate_fee":
      return `Restated ${f} and asked for a clear yes`;
    case "counter_max":
      return `Countered at the approved maximum of ${f}`;
    case "clarify":
      return `Asked for a clear yes or no, restating ${f}`;
    case "reminder":
      return "Sent one reminder";
    case "deal_confirmed":
      return `Confirmed the deal at ${f}`;
    case "polite_no":
      return "Closed the conversation politely";
    case "holding":
      return "Sent a neutral holding reply while a human decides";
    default:
      return `Sent ${kind}`;
  }
}

export type ConversationLine = { who: "Agent" | "Creator"; text: string };

export function renderEscalation(x: {
  inviteId: string;
  creatorName: string;
  creatorEmail: string;
  reason: EscalationReason;
  replyText: string;
  offeredFee: number;
  maxFee: number;
  standardFee?: number;
  exchanges?: number;
  conversation?: ConversationLine[];
  link?: string;
}): Rendered {
  const convo = x.conversation?.length
    ? x.conversation.map((l, i) => `${i + 1}. ${l.who}: ${l.who === "Creator" ? `"${l.text.replace(/\s+/g, " ").trim()}"` : l.text}`).join("\n")
    : x.replyText
        .split("\n")
        .map((l) => `> ${l}`)
        .join("\n");
  const budget =
    x.standardFee !== undefined
      ? `Budget: standard ${formatINR(x.standardFee)} · approved maximum ${formatINR(x.maxFee)} · currently on the table ${formatINR(x.offeredFee)}`
      : `Current offer: ${formatINR(x.offeredFee)} (approved maximum ${formatINR(x.maxFee)})`;
  const body = [
    `Invitation ${x.inviteId} needs your decision.`,
    `Why it was escalated: ${REASON_TEXT[x.reason]}`,
    `Creator: ${x.creatorName} <${x.creatorEmail}>`,
    budget,
    x.exchanges !== undefined ? `Creator replies so far: ${x.exchanges}` : "",
    "Summary of the conversation:",
    convo,
    "Nothing has been agreed or refused. The agent has stopped negotiating this invitation and sent the creator a neutral holding reply.",
    `What you can do: close it, offer a fee between ${x.standardFee !== undefined ? formatINR(x.standardFee) : "the standard fee"} and ${formatINR(x.maxFee)}, and leave feedback on how the agent should handle it next time${x.link ? `. Open the dashboard: ${x.link}` : ""}.`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { subject: escalationSubject(x.inviteId), body };
}

/** One line per invitation, no trailing newline. */
export function renderSummary(lines: string[]): Rendered {
  return { subject: SUMMARY_SUBJECT, body: lines.join("\n") };
}

export function renderRejection(errors: RosterError[]): Rendered {
  const body = [
    "Your roster upload was rejected, and nobody has been emailed. Please fix the following and upload it again:",
    errors.map((e, i) => `${i + 1}. ${e.message}`).join("\n"),
  ].join("\n\n");
  return { subject: REJECTED_SUBJECT, body };
}
