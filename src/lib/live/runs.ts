import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { events, invitations, messages, runs } from "@/lib/db/schema";
import { isTerminal } from "@/lib/machine/types";
import type { ParsedCreator, ParsedInvitation, RosterError } from "@/lib/roster/parse";
import { sendEmail } from "@/lib/mail/send";
import { buildSummaryLines } from "@/lib/summary";
import { creatorSubject, renderRejection } from "@/lib/templates";
import { logEvent } from "./apply";
import type { Deps } from "./deps";

export const fileHash = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");

/** Same file uploaded again within a minute (double click, retry) returns the existing run instead of a second campaign. */
export async function findRecentRun(db: Db, hash: string, now: Date) {
  const [r] = await db
    .select()
    .from(runs)
    .where(and(eq(runs.fileHash, hash), gte(runs.createdAt, new Date(now.getTime() - 60_000))))
    .orderBy(desc(runs.createdAt))
    .limit(1);
  return r ?? null;
}

/** Valid roster: one transaction saves the run and every invitation. Invitations are sent later by the tick. */
export async function createRun(
  db: Db,
  deps: Deps,
  input: { creators: ParsedCreator[]; invitations: ParsedInvitation[]; managerEmails: string[]; filename: string; hash: string },
): Promise<string> {
  const now = deps.now();
  const byCreator = new Map(input.creators.map((c) => [c.creatorId, c]));
  return db.transaction(async (tx) => {
    const [run] = await tx
      .insert(runs)
      .values({
        filename: input.filename,
        fileHash: input.hash,
        status: "ACTIVE",
        managerEmails: [...new Set(input.invitations.map((i) => i.managerEmail))],
        createdAt: now,
        hardDeadlineAt: new Date(now.getTime() + deps.timers.hardDeadlineMin * 60_000),
      })
      .returning();
    await tx.insert(invitations).values(
      input.invitations.map((p, position) => {
        const c = byCreator.get(p.creatorId)!;
        return {
          runId: run.id,
          id: p.inviteId,
          position,
          creatorId: c.creatorId,
          creatorName: c.name,
          creatorEmail: c.email,
          niche: c.niche,
          standardFee: c.standardFee,
          maxFee: c.maxFee,
          campaign: p.campaign,
          deliverables: p.deliverables,
          postDeadline: p.postDeadline,
          managerEmail: p.managerEmail,
          // R1: the first offer is exactly the standard fee; R12: a do-not-contact creator is never emailed.
          state: c.doNotContact ? ("DECLINED" as const) : ("PENDING" as const),
          offeredFee: c.standardFee,
          lastStatedFee: c.standardFee,
          doNotContact: c.doNotContact,
        };
      }),
    );
    await logEvent(tx, run.id, null, "run_created", { invitations: input.invitations.length });
    for (const p of input.invitations) {
      if (byCreator.get(p.creatorId)!.doNotContact) await logEvent(tx, run.id, p.inviteId, "skipped_do_not_contact");
    }
    return run.id;
  });
}

/** Invalid roster: nothing is sent to any creator. The errors are saved and the manager gets one rejection email. */
export async function rejectRun(
  db: Db,
  deps: Deps,
  input: { errors: RosterError[]; managerEmails: string[]; filename: string; hash: string },
): Promise<string> {
  const [run] = await db
    .insert(runs)
    .values({ filename: input.filename, fileHash: input.hash, status: "REJECTED", errors: input.errors, managerEmails: input.managerEmails, createdAt: deps.now() })
    .returning();
  await logEvent(db, run.id, null, "upload_rejected", { errors: input.errors.length });
  if (input.managerEmails.length) {
    const rendered = renderRejection(input.errors);
    const to = input.managerEmails.join(", ");
    const res = await sendEmail(deps.provider, { audience: "manager", message: { to, ...rendered }, ctx: { kind: "rejection" } });
    if (res.sent) {
      await db.insert(messages).values({
        runId: run.id,
        direction: "out",
        kind: "upload_rejected",
        fromEmail: deps.fromAddress,
        toEmail: to,
        ...rendered,
        providerMessageId: res.result.id,
        processedAt: new Date(),
      });
      await logEvent(db, run.id, null, "rejection_email_sent", { to });
    }
  }
  return run.id;
}

/** Fake mode: the simulator injects a creator reply as an unprocessed inbound message; the tick handles it like real mail. */
export async function simulateReply(db: Db, deps: Deps, runId: string, inviteId: string, text: string) {
  const [inv] = await db.select().from(invitations).where(and(eq(invitations.runId, runId), eq(invitations.id, inviteId)));
  if (!inv) return { ok: false as const, error: `No invitation ${inviteId} in this run.` };
  if (!inv.inviteSentAt && !inv.doNotContact) return { ok: false as const, error: "The invitation has not been sent yet. Run the tick first." };
  if (!text.trim()) return { ok: false as const, error: "The reply is empty." };
  await db.insert(messages).values({
    runId,
    invitationId: inviteId,
    direction: "in",
    kind: "reply",
    fromEmail: inv.creatorEmail,
    toEmail: deps.fromAddress,
    subject: creatorSubject(inviteId),
    body: text.slice(0, 8000),
    providerMessageId: `sim-${randomUUID()}`,
    threadId: inv.threadId,
  });
  await logEvent(db, runId, inviteId, "reply_received", { text: text.slice(0, 500), simulated: true });
  return { ok: true as const };
}

/** Demo helper: moves the run's clock forward by shifting its start time back, so reminders and cut-offs can be shown in seconds. */
export async function advanceRun(db: Db, runId: string, minutes: number) {
  const m = Math.max(0, Math.min(500, Math.round(minutes)));
  await db
    .update(runs)
    .set({
      createdAt: sql`${runs.createdAt} - (${m} * interval '1 minute')`,
      hardDeadlineAt: sql`${runs.hardDeadlineAt} - (${m} * interval '1 minute')`,
    })
    .where(eq(runs.id, runId));
  await logEvent(db, runId, null, "clock_advanced", { minutes: m });
}

export async function listRuns(db: Db, limit = 10) {
  return db.select().from(runs).orderBy(desc(runs.createdAt)).limit(limit);
}

export async function getRunView(db: Db, runId: string, now = new Date()) {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!run) return null;
  const invs = await db.select().from(invitations).where(eq(invitations.runId, runId)).orderBy(asc(invitations.position));
  const msgs = await db.select().from(messages).where(eq(messages.runId, runId)).orderBy(asc(messages.createdAt));
  const evs = await db.select().from(events).where(eq(events.runId, runId)).orderBy(asc(events.id));
  const allDone = invs.length > 0 && invs.every((i) => isTerminal(i.state));
  return {
    run: { ...run, elapsedMin: Math.max(0, Math.round((now.getTime() - run.createdAt.getTime()) / 60000)), allSettled: allDone },
    summary: allDone ? buildSummaryLines(invs.map((i) => ({ inviteId: i.id, state: i.state, agreedFee: i.agreedFee }))).join("\n") : null,
    invitations: invs.map((i) => ({
      ...i,
      messages: msgs.filter((m) => m.invitationId === i.id).map((m) => ({ id: m.id, direction: m.direction, kind: m.kind, to: m.toEmail, from: m.fromEmail, subject: m.subject, body: m.body, at: m.createdAt, processed: !!m.processedAt })),
      events: evs.filter((e) => e.invitationId === i.id).map((e) => ({ type: e.type, data: e.data, at: e.createdAt })),
    })),
    runEvents: evs.filter((e) => !e.invitationId).map((e) => ({ type: e.type, data: e.data, at: e.createdAt })),
  };
}

/** Learning loop: patterns across all past runs. Advice for the manager only. It never changes a fee or a rule. */
export async function getInsights(db: Db) {
  const invs = await db.select().from(invitations);
  const evs = await db.select().from(events).where(sql`${events.type} in ('classified','escalated')`);
  const terminal = invs.filter((i) => isTerminal(i.state));
  const by = (s: string) => terminal.filter((i) => i.state === s).length;
  const confirmed = terminal.filter((i) => i.state === "CONFIRMED" && i.agreedFee !== null);
  const countered = terminal.filter((i) => i.counterUsed);
  const countersWon = countered.filter((i) => i.state === "CONFIRMED").length;
  const aboveStd = confirmed.filter((i) => i.agreedFee! > i.standardFee);
  const escalations: Record<string, number> = {};
  for (const e of evs) if (e.type === "escalated") escalations[String((e.data as { reason?: string }).reason ?? "other")] = (escalations[String((e.data as { reason?: string }).reason ?? "other")] ?? 0) + 1;
  const replied = terminal.filter((i) => i.hasReplied).length;
  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);

  const advice: string[] = [];
  if (terminal.length < 5) advice.push("Not enough finished invitations yet. Patterns appear after a few runs.");
  else {
    const accept = pct(by("CONFIRMED"), terminal.length)!;
    advice.push(`${accept}% of invitations ended CONFIRMED.`);
    if (countered.length >= 3) {
      const rate = pct(countersWon, countered.length)!;
      advice.push(
        rate >= 60
          ? `${rate}% of creators who asked above the approved max accepted our counter at the max. The max is working; no change suggested.`
          : `Only ${rate}% of creators accepted the counter at the max. Consider raising approved max fees for similar creators in the next roster.`,
      );
    }
    if (aboveStd.length >= 3 && confirmed.length) {
      const share = pct(aboveStd.length, confirmed.length)!;
      if (share >= 50) advice.push(`${share}% of confirmed deals closed above the standard fee. Consider a higher standard fee so fewer negotiations are needed.`);
    }
    const noReply = pct(by("NO_RESPONSE"), terminal.length)!;
    if (noReply >= 30) advice.push(`${noReply}% of creators never replied. Consider sending the reminder earlier or checking the email addresses.`);
    const topEsc = Object.entries(escalations).sort((a, b) => b[1] - a[1])[0];
    if (topEsc) advice.push(`The most common reason for human review is "${topEsc[0]}". Consider agreeing a standard policy for it.`);
  }

  return {
    totals: { invitations: terminal.length, CONFIRMED: by("CONFIRMED"), DECLINED: by("DECLINED"), NO_RESPONSE: by("NO_RESPONSE"), ESCALATED: by("ESCALATED") },
    replyRate: pct(replied, terminal.length),
    counters: { used: countered.length, accepted: countersWon, acceptedRate: pct(countersWon, countered.length) },
    avgAgreedVsStandard: confirmed.length ? Math.round((confirmed.reduce((a, i) => a + i.agreedFee! / i.standardFee, 0) / confirmed.length) * 100) : null,
    escalations,
    advice,
    note: "These insights are advice only. They never change a fee, a limit or a rule.",
  };
}
