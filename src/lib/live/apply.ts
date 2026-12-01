import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { events, invitations, messages, runs, type InvitationRow, type Run } from "@/lib/db/schema";
import { limitsOf, transition } from "@/lib/machine/transition";
import type { Event, Inv, Template } from "@/lib/machine/types";
import { sendEmail } from "@/lib/mail/send";
import { chooseStyle, STYLES } from "@/lib/learning/tactics";
import { pkgText } from "@/lib/machine/package";
import { agentActionText, renderCreatorEmail, renderEscalation, type ConversationLine } from "@/lib/templates";
import type { Deps } from "./deps";

export const rowToInv = (r: InvitationRow): Inv => ({
  state: r.state,
  standardFee: r.standardFee,
  maxFee: r.maxFee,
  offeredFee: r.offeredFee,
  lastStatedFee: r.lastStatedFee,
  agreedFee: r.agreedFee,
  counterUsed: r.counterUsed,
  clarifyUsed: r.clarifyUsed,
  reminderSent: r.reminderSent,
  doNotContact: r.doNotContact,
  escalationSent: r.escalationSent,
  closingSent: r.closingSent,
  hasReplied: r.hasReplied,
  replyCount: r.replyCount,
  wanted: r.wanted ?? null,
  pkg: r.pkg ?? r.wanted ?? null,
  reminderCount: r.reminderCount,
});

const invToSet = (i: Inv) => ({
  state: i.state,
  offeredFee: i.offeredFee,
  lastStatedFee: i.lastStatedFee,
  agreedFee: i.agreedFee,
  counterUsed: i.counterUsed,
  clarifyUsed: i.clarifyUsed,
  reminderSent: i.reminderSent,
  doNotContact: i.doNotContact,
  escalationSent: i.escalationSent,
  closingSent: i.closingSent,
  hasReplied: i.hasReplied,
  replyCount: i.replyCount,
  pkg: i.pkg,
  reminderCount: i.reminderCount,
  updatedAt: new Date(),
});

const isDone = (i: Inv) => ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(i.state);

export const logEvent = (db: Db, runId: string, invitationId: string | null, type: string, data: Record<string, unknown> = {}) =>
  db.insert(events).values({ runId, invitationId, type, data });

export const ctxOf = (r: InvitationRow) => ({
  inviteId: r.id,
  creatorName: r.creatorName,
  campaign: r.campaign,
  deliverables: r.deliverables,
  postDeadline: r.postDeadline,
  niche: r.niche,
  platform: r.platform,
  engagementRate: r.engagementRate,
  about: r.about,
});

/** Sends one creator email through the single send path and records it. Returns false if it was blocked or failed. */
export async function sendToCreator(
  db: Db,
  deps: Deps,
  row: InvitationRow,
  template: Template | "invite",
  fee: number | undefined,
  state: { next: Inv; closingSentBefore: boolean },
  extra: { ack?: string | null } = {},
): Promise<{ sent: boolean; reason?: string; threadId?: string }> {
  // Drafting style: rotated until each has been tried, then mostly the one that has worked best. Only the wording changes.
  const style = chooseStyle(template, `${row.runId}:${row.id}:${template}:${state.next.replyCount}`, deps.styleStats ?? {});
  const base = ctxOf(row);
  const rendered = renderCreatorEmail(template, { ...base, style, ack: extra.ack ?? null, deliverables: state.next.wanted ? pkgText(state.next.pkg ?? state.next.wanted) : base.deliverables }, fee);
  const res = await sendEmail(deps.provider, {
    audience: "creator",
    message: { to: row.creatorEmail, ...rendered, threadId: row.threadId },
    ctx: {
      inviteId: row.id,
      creatorEmail: row.creatorEmail,
      maxFee: row.maxFee,
      doNotContact: state.next.doNotContact,
      state: state.next.state,
      template,
      closingSentBefore: state.closingSentBefore,
    },
  });
  if (!res.sent) {
    await logEvent(db, row.runId, row.id, "email_blocked", { kind: template, reason: res.reason });
    return { sent: false, reason: res.reason };
  }
  await db.insert(messages).values({
    runId: row.runId,
    invitationId: row.id,
    direction: "out",
    kind: template,
    fromEmail: deps.fromAddress,
    toEmail: row.creatorEmail,
    ...rendered,
    providerMessageId: res.result.id,
    threadId: res.result.threadId,
    processedAt: new Date(),
    tactic: STYLES[template] ? `${template}:${style}` : null,
  });
  await logEvent(db, row.runId, row.id, "email_sent", { kind: template, fee, style: STYLES[template] ? style : undefined });
  // Stored on the run's own clock (which the demo can skip ahead), so "silent for 1 day" means the same thing everywhere.
  const [clock] = await db.select({ o: runs.clockOffsetMin }).from(runs).where(eq(runs.id, row.runId));
  await db.update(invitations).set({ lastOutboundAt: new Date(deps.now().getTime() + (clock?.o ?? 0) * 60_000) }).where(and(eq(invitations.runId, row.runId), eq(invitations.id, row.id)));
  return { sent: true, threadId: res.result.threadId };
}

/**
 * Applies one event to one invitation: runs the pure state machine, saves the new state, and sends the resulting emails.
 * Call inside a transaction that already holds the row lock.
 */
export async function applyEvent(db: Db, deps: Deps, row: InvitationRow, ev: Event, replyText = "", run?: Run): Promise<Inv> {
  const before = rowToInv(row);
  const campaign = run?.timing === "campaign";

  // The campaign's total budget is a hard ceiling too. What is left is what this creator can be offered, never more.
  if (run?.totalBudget) {
    const [spent] = await db
      .select({ s: sql<number>`coalesce(sum(${invitations.agreedFee}), 0)` })
      .from(invitations)
      .where(and(eq(invitations.runId, row.runId), eq(invitations.state, "CONFIRMED"), ne(invitations.id, row.id)));
    const remaining = Math.max(0, run.totalBudget - Number(spent?.s ?? 0));
    const stdForScope = limitsOf({ ...before, maxFee: row.maxFee }).std;
    const needed = Math.max(stdForScope, before.offeredFee, before.lastStatedFee ?? 0);
    // Only a reply can change a fee, so only a reply is held to what is left. Reminders and escalations change nothing.
    if (ev.type === "reply" && !isDone(before)) {
      const canChangeFee = ev.label.intent !== "decline" && ev.label.intent !== "auto_reply" && !ev.label.optOut && !ev.label.escalation;
      if (remaining < needed && canChangeFee) {
        ev = { type: "reply", label: { ...ev.label, escalation: "budget_exhausted" } }; // nothing left to offer: a person decides
      } else if (remaining < before.maxFee) {
        before.maxFee = remaining; // never offer more than what is left
      }
    }
  }

  const { next, actions } = transition(before, ev, { maxExchanges: campaign ? 1000 : deps.maxExchanges, maxReminders: campaign ? 2 : 1, nudge: campaign });
  await db.update(invitations).set(invToSet(next)).where(and(eq(invitations.runId, row.runId), eq(invitations.id, row.id)));
  if (next.state === "CONFIRMED" && before.state !== "CONFIRMED") {
    await db.update(invitations).set({ agreedPackage: next.pkg ?? next.wanted }).where(and(eq(invitations.runId, row.runId), eq(invitations.id, row.id)));
  }
  if (next.state !== before.state) await logEvent(db, row.runId, row.id, "state_changed", { from: before.state, to: next.state, agreedFee: next.agreedFee });
  if (next.doNotContact && !before.doNotContact) await logEvent(db, row.runId, row.id, "opt_out");
  if (ev.type === "timer") await logEvent(db, row.runId, row.id, "timer", { timer: ev.timer });

  let threadId = row.threadId;
  for (const a of actions) {
    if (a.type === "send") {
      const r = await sendToCreator(db, deps, { ...row, threadId }, a.template, a.fee, { next, closingSentBefore: before.closingSent }, { ack: ev.type === "reply" ? ev.label.ack : null });
      if (r.threadId) threadId = r.threadId;
    } else {
      // The human gets a summary of the whole conversation, rebuilt from what really happened (events), not from a model.
      const history = await db.select().from(events).where(and(eq(events.runId, row.runId), eq(events.invitationId, row.id))).orderBy(asc(events.id));
      const conversation: ConversationLine[] = [];
      for (const e of history) {
        const d = e.data as { kind?: string; fee?: number; text?: string };
        if (e.type === "email_sent" && d.kind && d.kind !== "holding") conversation.push({ who: "Agent", text: agentActionText(d.kind, d.fee) });
        if (e.type === "reply_received" && d.text) conversation.push({ who: "Creator", text: d.text });
      }
      const rendered = renderEscalation({
        inviteId: row.id,
        creatorName: row.creatorName,
        creatorEmail: row.creatorEmail,
        reason: a.reason,
        replyText,
        offeredFee: next.offeredFee,
        maxFee: row.maxFee,
        standardFee: row.standardFee,
        exchanges: next.replyCount,
        conversation,
        link: process.env.APP_URL && !process.env.APP_URL.includes('localhost') ? `${process.env.APP_URL}/?run=${row.runId}` : undefined,
      });
      const res = await sendEmail(deps.provider, {
        audience: "manager",
        message: { to: row.managerEmail, ...rendered },
        ctx: { kind: "escalation", inviteId: row.id, escalationSentBefore: before.escalationSent },
      });
      if (res.sent) {
        await db.insert(messages).values({
          runId: row.runId,
          invitationId: row.id,
          direction: "out",
          kind: "escalation",
          fromEmail: deps.fromAddress,
          toEmail: row.managerEmail,
          ...rendered,
          providerMessageId: res.result.id,
          threadId: res.result.threadId,
          processedAt: new Date(),
        });
        await logEvent(db, row.runId, row.id, "escalated", { reason: a.reason });
      } else {
        await logEvent(db, row.runId, row.id, "email_blocked", { kind: "escalation", reason: res.reason });
      }
    }
  }
  if (threadId && threadId !== row.threadId) {
    await db.update(invitations).set({ threadId }).where(and(eq(invitations.runId, row.runId), eq(invitations.id, row.id)));
  }
  return next;
}
