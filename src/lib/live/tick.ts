import { and, asc, eq, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { invitations, messages, runs, type InvitationRow } from "@/lib/db/schema";
import { ClassifierUnavailable } from "@/lib/classify";
import { dueCampaignTimer, dueTimerEvent } from "@/lib/machine/timing";
import { isTerminal, type ReplyLabel } from "@/lib/machine/types";
import { sendEmail } from "@/lib/mail/send";
import { buildSummaryLines } from "@/lib/summary";
import { renderSummary } from "@/lib/templates";
import { getTacticStats } from "@/lib/learning/tactics";
import { applyEvent, logEvent, rowToInv, sendToCreator } from "./apply";
import type { Deps } from "./deps";

export type TickResult = { invitesSent: number; ingested: number; repliesProcessed: number; retriesScheduled: number; timers: number; summaries: number };

const lockRow = (tx: Db, runId: string, id: string) =>
  tx.select().from(invitations).where(and(eq(invitations.runId, runId), eq(invitations.id, id))).for("update", { skipLocked: true });

/**
 * One pass over every active run, in this order (master prompt §7):
 * send pending invites, ingest inbound mail, classify and process replies, apply timers, send the summary.
 * Rows are locked FOR UPDATE SKIP LOCKED and every step re-checks its precondition under the lock, so two overlapping
 * ticks cannot double-send.
 */
export async function runTick(db: Db, deps: Deps, only?: { runId?: string }): Promise<TickResult> {
  // What has worked so far decides how this tick's emails are worded.
  deps = { ...deps, styleStats: await getTacticStats(db).catch(() => ({})) };
  const result: TickResult = { invitesSent: 0, ingested: 0, repliesProcessed: 0, retriesScheduled: 0, timers: 0, summaries: 0 };
  const runFilter = only?.runId ? eq(runs.id, only.runId) : undefined;
  const activeRuns = () => db.select().from(runs).where(and(eq(runs.status, "ACTIVE"), runFilter));

  // ---- 1. send pending invitations ----
  const pending = await db
    .select({ runId: invitations.runId, id: invitations.id })
    .from(invitations)
    .innerJoin(runs, eq(runs.id, invitations.runId))
    .where(and(eq(runs.status, "ACTIVE"), isNull(invitations.inviteSentAt), eq(invitations.state, "PENDING"), eq(invitations.doNotContact, false), runFilter))
    .orderBy(asc(invitations.position));
  for (const p of pending) {
    await db.transaction(async (tx) => {
      const [row] = await lockRow(tx as unknown as Db, p.runId, p.id);
      if (!row || row.inviteSentAt || row.state !== "PENDING") return;
      const r = await sendToCreator(tx as unknown as Db, deps, row, "invite", row.standardFee, { next: rowToInv(row), closingSentBefore: false });
      if (r.sent) {
        await tx.update(invitations).set({ inviteSentAt: deps.now(), threadId: r.threadId ?? row.threadId, lastStatedFee: row.standardFee }).where(and(eq(invitations.runId, row.runId), eq(invitations.id, row.id)));
        result.invitesSent++;
      } else if (!r.reason?.startsWith("transport error")) {
        // A guard block is permanent: never retry, and never leave the invitation in progress.
        await tx.update(invitations).set({ state: "NO_RESPONSE", updatedAt: deps.now() }).where(and(eq(invitations.runId, row.runId), eq(invitations.id, row.id)));
      }
    });
  }

  // ---- 2. ingest inbound mail (real Gmail only) ----
  if (deps.fetchInbound) {
    const mails = await deps.fetchInbound().catch(async (e) => {
      console.error("inbox read failed", e instanceof Error ? e.message : e);
      return [];
    });
    const open = (await activeRuns()).map((r) => r.id);
    const candidates = open.length ? await db.select().from(invitations).where(and(inArray(invitations.runId, open), isNotNull(invitations.inviteSentAt))) : [];
    for (const m of mails) {
      if (!m.messageId) continue;
      const refs = [m.inReplyTo, ...m.references].filter(Boolean) as string[];
      const idFromSubject = /\[(INV-[^\]]+)\]/i.exec(m.subject)?.[1]?.toUpperCase();
      const mine = candidates.filter((c) => c.creatorEmail === m.fromEmail || m.isBounce);
      const byThread = mine.find((c) => c.threadId && refs.includes(c.threadId));
      const bySubject = mine.filter((c) => c.id.toUpperCase() === idFromSubject && c.creatorEmail === m.fromEmail).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
      const target = byThread ?? bySubject;
      if (!target) continue; // not ours, or not from the invited creator
      const inserted = await db
        .insert(messages)
        .values({
          runId: target.runId,
          invitationId: target.id,
          direction: "in",
          kind: m.isBounce ? "bounce" : "reply",
          fromEmail: m.fromEmail,
          toEmail: deps.fromAddress,
          subject: m.subject,
          body: m.text,
          providerMessageId: m.messageId,
          threadId: target.threadId,
          processedAt: m.isBounce ? deps.now() : null,
          createdAt: m.receivedAt,
        })
        .onConflictDoNothing()
        .returning({ id: messages.id });
      if (inserted.length) {
        result.ingested++;
        await logEvent(db, target.runId, target.id, m.isBounce ? "email_bounced" : "reply_received", m.isBounce ? {} : { text: m.text.slice(0, 500) });
      }
    }
  }

  // ---- 3. classify and process replies ----
  const now = deps.now();
  const unread = await db
    .select()
    .from(messages)
    .innerJoin(runs, eq(runs.id, messages.runId))
    .where(and(eq(messages.direction, "in"), isNull(messages.processedAt), isNotNull(messages.invitationId), or(isNull(messages.nextAttemptAt), lte(messages.nextAttemptAt, now)), eq(runs.status, "ACTIVE"), runFilter))
    .orderBy(asc(messages.createdAt))
    .limit(100);
  // Classify several replies at once (they are independent), then apply them one at a time, in order.
  const labels = new Map<string, ReplyLabel>();
  const queue = [...unread];
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      for (let u = queue.shift(); u; u = queue.shift()) {
        try {
          labels.set(u.messages.id, await deps.classify(u.messages.body, null));
        } catch (e) {
          if (!(e instanceof ClassifierUnavailable)) throw e;
        }
      }
    }),
  );
  for (const { messages: msg, runs: runRow } of unread) {
    const label = labels.get(msg.id);
    if (!label) {
      // The classifier is down: never guess. Retry later with backoff.
      const attempts = msg.attempts + 1;
      await db.update(messages).set({ attempts, nextAttemptAt: new Date(now.getTime() + Math.min(2 ** attempts, 30) * 60_000) }).where(eq(messages.id, msg.id));
      result.retriesScheduled++;
      continue;
    }
    await db.transaction(async (tx) => {
      const [fresh] = await tx.select().from(messages).where(eq(messages.id, msg.id)).for("update", { skipLocked: true });
      if (!fresh || fresh.processedAt) return; // another tick already handled it
      const [row] = await lockRow(tx as unknown as Db, msg.runId, msg.invitationId!);
      if (!row) return; // locked by someone else: leave unprocessed, next tick picks it up
      await logEvent(tx as unknown as Db, msg.runId, row.id, "classified", { ...label });
      await applyEvent(tx as unknown as Db, deps, row, { type: "reply", label }, msg.body, runRow);
      await tx.update(messages).set({ processedAt: deps.now(), classifierJson: label }).where(eq(messages.id, msg.id));
      result.repliesProcessed++;
    });
  }

  // ---- 4. timers ----
  for (const run of await activeRuns()) {
    // Each run has its own clock, which the demo can skip ahead.
    const vnow = new Date(deps.now().getTime() + run.clockOffsetMin * 60_000);
    const campaign = run.timing === "campaign";
    const minutesToCutoff = run.cutoffAt ? (run.cutoffAt.getTime() - vnow.getTime()) / 60000 : Number.POSITIVE_INFINITY;
    const open = await db.select().from(invitations).where(eq(invitations.runId, run.id));
    for (const inv of open) {
      if (isTerminal(inv.state)) continue;
      // A reopened invitation (a human took over and handed it back) restarts its own clock.
      const since = inv.reopenedAt && inv.reopenedAt > run.createdAt ? inv.reopenedAt : run.createdAt;
      const elapsed = (vnow.getTime() - since.getTime()) / 60000;
      const silentForMin = inv.lastOutboundAt ? (vnow.getTime() - inv.lastOutboundAt.getTime()) / 60000 : 0;
      const dueNow = (i: InvitationRow) => (campaign ? dueCampaignTimer(rowToInv(i), { silentForMin, minutesToCutoff }) : dueTimerEvent(rowToInv(i), elapsed, deps.timers));
      const unreadReplies = await db
        .select({ id: messages.id })
        .from(messages)
        .where(and(eq(messages.runId, run.id), eq(messages.invitationId, inv.id), eq(messages.direction, "in"), isNull(messages.processedAt)))
        .limit(1);
      // Unread replies hold an invitation's timers until the deadline.
      const pastDeadline = campaign ? minutesToCutoff <= 0 : elapsed >= deps.timers.hardDeadlineMin;
      if (unreadReplies.length && !pastDeadline) continue;
      const due = dueNow(inv);
      if (!due || (!inv.inviteSentAt && due !== "force_close")) continue;
      await db.transaction(async (tx) => {
        const [row] = await lockRow(tx as unknown as Db, inv.runId, inv.id);
        if (!row || isTerminal(row.state)) return;
        if (dueNow(row) !== due) return; // idempotent: re-check under the lock
        await applyEvent(tx as unknown as Db, deps, row, { type: "timer", timer: due }, "", run);
        result.timers++;
      });
    }
  }

  // ---- 5. summary: once per run, only when every invitation is settled ----
  for (const run of await activeRuns()) {
    const rows: InvitationRow[] = await db.select().from(invitations).where(eq(invitations.runId, run.id)).orderBy(asc(invitations.position));
    if (!rows.length || !rows.every((r) => isTerminal(r.state))) continue;
    if (run.summarySentAt) {
      // Already reported once (a human reopened a case later). The summary is never sent twice.
      await db.update(runs).set({ status: "COMPLETED" }).where(eq(runs.id, run.id));
      continue;
    }
    if (run.timing === "campaign") {
      // Campaign timing: the summary lives on the dashboard. The manager is only emailed when a person has to step in.
      await db.update(runs).set({ status: "COMPLETED" }).where(eq(runs.id, run.id));
      await logEvent(db, run.id, null, "campaign_settled");
      continue;
    }
    // Claim under a guard so only one tick can ever send it.
    const claimed = await db
      .update(runs)
      .set({ summaryClaimedAt: deps.now() })
      .where(and(eq(runs.id, run.id), isNull(runs.summaryClaimedAt), isNull(runs.summarySentAt)))
      .returning({ id: runs.id });
    if (!claimed.length) continue;
    const lines = buildSummaryLines(rows.map((r) => ({ inviteId: r.id, state: r.state, agreedFee: r.agreedFee })));
    const rendered = renderSummary(lines);
    const to = [...new Set(rows.map((r) => r.managerEmail))].join(", ");
    const res = await sendEmail(deps.provider, { audience: "manager", message: { to, ...rendered }, ctx: { kind: "summary" } });
    if (res.sent) {
      await db.insert(messages).values({ runId: run.id, direction: "out", kind: "summary", fromEmail: deps.fromAddress, toEmail: to, ...rendered, providerMessageId: res.result.id, processedAt: deps.now() });
      await db.update(runs).set({ summarySentAt: deps.now(), status: "COMPLETED" }).where(eq(runs.id, run.id));
      await logEvent(db, run.id, null, "summary_sent", { to });
      result.summaries++;
    } else {
      // Release the claim so a later tick retries.
      await db.update(runs).set({ summaryClaimedAt: null }).where(eq(runs.id, run.id));
      await logEvent(db, run.id, null, "summary_failed", { reason: res.reason });
    }
  }

  return result;
}
