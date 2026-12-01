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
};

export type Rendered = { subject: string; body: string };

/** Every creator email uses this subject, so it always starts with the invite ID and threads cleanly. */
export const creatorSubject = (inviteId: string) => `[${inviteId}] Collaboration with Glowleaf`;

const SIGN_OFF = "Warm regards,\nMeera\nCreator Partnerships, Glowleaf";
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

function compose(c: CreatorCtx, lines: { context: string; ask: string; fee?: number; showDetails?: boolean; howToReply?: string }): Rendered {
  const parts = [`Hi ${firstName(c.creatorName)},`, lines.context];
  const details = lines.showDetails === false ? "" : detailsBlock(c, lines.fee);
  if (details) parts.push(`Details:\n${details}`);
  parts.push(lines.ask);
  if (lines.howToReply) parts.push(lines.howToReply);
  parts.push(SIGN_OFF);
  return { subject: creatorSubject(c.inviteId), body: parts.join("\n\n") };
}

const REPLY_HINT = 'Just reply "yes" to accept, or tell us the fee you have in mind.';

export function renderCreatorEmail(template: Template | "invite", c: CreatorCtx, fee?: number): Rendered {
  const need = () => {
    if (fee === undefined) throw new Error(`Template "${template}" needs a fee`);
    return fee;
  };
  switch (template) {
    case "invite":
      return compose(c, {
        context: `I'm Meera from Glowleaf, a skincare brand based in Mumbai. We'd love to collaborate with you${c.campaign ? ` on ${c.campaign}` : ""}.`,
        ask: "Would you be up for it?",
        fee: need(),
        howToReply: REPLY_HINT,
      });
    case "restate_fee":
      return compose(c, {
        context: "Thanks for getting back to me! So we're on the same page, here is what we can do.",
        ask: `We can do ${formatINR(need())} for this collaboration. Does that work for you?`,
        fee: fee,
        howToReply: 'Please reply "yes" to confirm that fee and we will lock it in.',
      });
    case "counter_max":
      return compose(c, {
        context: "Thank you for being upfront about your rate, I really appreciate it.",
        ask: `The most we are able to approve for this collaboration is ${formatINR(need())}. Would that work for you?`,
        fee: fee,
        howToReply: 'Please reply "yes" if you are happy with that.',
      });
    case "clarify":
      return compose(c, {
        context: "I want to make sure I understood your message correctly.",
        ask: `Our offer is ${formatINR(need())}. Could you let us know with a clear yes or no, or tell us the fee you would like to discuss?`,
        fee: fee,
      });
    case "reminder":
      return compose(c, {
        context: "Just a gentle reminder about the collaboration I sent over earlier. I know inboxes get busy!",
        ask: "Would you be able to let us know if you are interested?",
        fee: need(),
        howToReply: REPLY_HINT,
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
};

export function renderEscalation(x: {
  inviteId: string;
  creatorName: string;
  creatorEmail: string;
  reason: EscalationReason;
  replyText: string;
  offeredFee: number;
  maxFee: number;
}): Rendered {
  const body = [
    `Invitation ${x.inviteId} needs your decision.`,
    REASON_TEXT[x.reason],
    `Creator: ${x.creatorName} <${x.creatorEmail}>`,
    `Current offer: ${formatINR(x.offeredFee)} (approved maximum ${formatINR(x.maxFee)})`,
    "Their message:",
    x.replyText
      .split("\n")
      .map((l) => `> ${l}`)
      .join("\n"),
    "Nothing has been agreed or refused. The system has stopped negotiating this invitation and sent the creator a neutral holding reply.",
  ].join("\n\n");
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
