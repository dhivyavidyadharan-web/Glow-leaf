import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { events, invitations, messages, runs } from "@/lib/db/schema";
import { isTerminal } from "@/lib/machine/types";
import type { CampaignSettings } from "@/lib/roster/campaign";
import type { ParsedCreator, ParsedInvitation, RosterError } from "@/lib/roster/parse";
import { sendEmail } from "@/lib/mail/send";
import { buildSummaryLines } from "@/lib/summary";
import { getTacticStats, summariseTactics } from "@/lib/learning/tactics";
import { creatorSubject, renderCreatorEmail, renderRejection } from "@/lib/templates";
import { ctxOf, logEvent, rowToInv, sendToCreator } from "./apply";
import { buildScorecard } from "./scorecard";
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
  input: { creators: ParsedCreator[]; invitations: ParsedInvitation[]; managerEmails: string[]; filename: string; hash: string; hold?: boolean; settings?: CampaignSettings },
): Promise<string> {
  const now = deps.now();
  const byCreator = new Map(input.creators.map((c) => [c.creatorId, c]));
  return db.transaction(async (tx) => {
    const [run] = await tx
      .insert(runs)
      .values({
        filename: input.filename,
        fileHash: input.hash,
        // "DRAFT" = the manager reviews the email drafts first; nothing is sent until they approve.
        status: input.hold ? ("DRAFT" as const) : ("ACTIVE" as const),
        managerEmails: [...new Set(input.invitations.map((i) => i.managerEmail))],
        createdAt: now,
        hardDeadlineAt: input.settings ? input.settings.cutoffAt : new Date(now.getTime() + deps.timers.hardDeadlineMin * 60_000),
        ...(input.settings
          ? {
              campaignName: input.settings.name,
              goLive: input.settings.goLive,
              cutoffAt: input.settings.cutoffAt,
              totalBudget: input.settings.budget,
              maxPerCreator: input.settings.maxPerCreator,
              wanted: input.settings.deliverables,
              timing: "campaign" as const,
            }
          : {}),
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
          platform: c.platform,
          followers: c.followers,
          engagementRate: c.engagementRate,
          avgReelViews: c.avgReelViews,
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
          about: p.about ?? null,
          ...(input.settings ? { wanted: input.settings.deliverables, pkg: input.settings.deliverables } : {}),
        };
      }),
    );
    await logEvent(tx, run.id, null, "run_created", { invitations: input.invitations.length, awaitingApproval: !!input.hold });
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

/** The manager approved the drafts: the run goes live and its clock starts now. */
export async function approveRun(db: Db, deps: Deps, runId: string) {
  const now = deps.now();
  const done = await db
    .update(runs)
    .set({ status: "ACTIVE", createdAt: now, hardDeadlineAt: new Date(now.getTime() + deps.timers.hardDeadlineMin * 60_000) })
    .where(and(eq(runs.id, runId), eq(runs.status, "DRAFT")))
    .returning({ id: runs.id });
  if (!done.length) return { ok: false as const, error: "This run is not waiting for approval." };
  await logEvent(db, runId, null, "drafts_approved");
  return { ok: true as const };
}

export type Decision = { action: "close" | "offer" | "continue"; fee?: number; note?: string };

/**
 * A human takes over an escalated invitation. They can close it, offer a fee inside the approved range, or hand it back to the agent,
 * and leave feedback. The budget still holds: the fee must be between the standard fee and the approved max.
 */
export async function managerDecision(db: Db, deps: Deps, runId: string, inviteId: string, d: Decision) {
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db;
    const [row] = await t.select().from(invitations).where(and(eq(invitations.runId, runId), eq(invitations.id, inviteId))).for("update");
    if (!row) return { ok: false as const, error: `No invitation ${inviteId} in this run.` };
    if (row.state !== "ESCALATED") return { ok: false as const, error: "Only escalated invitations are waiting for a human decision." };
    const [clock] = await t.select({ o: runs.clockOffsetMin }).from(runs).where(eq(runs.id, runId));
    const now = new Date(deps.now().getTime() + (clock?.o ?? 0) * 60_000); // on the run's own clock
    const note = (d.note ?? "").trim().slice(0, 2000);

    let fee = row.offeredFee;
    if (d.action === "offer") {
      const f = Number(d.fee);
      if (!Number.isInteger(f) || f < row.standardFee || f > row.maxFee) {
        return { ok: false as const, error: `The fee must be a whole number between ${row.standardFee} and ${row.maxFee} (standard and approved max).` };
      }
      fee = f;
    } else if (d.action !== "close" && d.action !== "continue") {
      return { ok: false as const, error: 'The action must be "close", "offer" or "continue".' };
    }

    if (note) await logEvent(t, runId, inviteId, "manager_feedback", { note, action: d.action });

    if (d.action === "close") {
      await t.update(invitations).set({ state: "DECLINED", updatedAt: now }).where(and(eq(invitations.runId, runId), eq(invitations.id, inviteId)));
      await logEvent(t, runId, inviteId, "state_changed", { from: "ESCALATED", to: "DECLINED", by: "manager" });
      return { ok: true as const };
    }

    // Hand it back to the agent: reopen, restart this invitation's clock, and tell the creator the fee on the table.
    const reopened = { ...row, state: "PENDING" as const, offeredFee: fee, lastStatedFee: fee, replyCount: 0, escalationSent: false, closingSent: false };
    await t
      .update(invitations)
      .set({ state: "PENDING", offeredFee: fee, lastStatedFee: fee, replyCount: 0, escalationSent: false, closingSent: false, reopenedAt: now, updatedAt: now })
      .where(and(eq(invitations.runId, runId), eq(invitations.id, inviteId)));
    await t.update(runs).set({ status: "ACTIVE" }).where(and(eq(runs.id, runId), eq(runs.status, "COMPLETED")));
    await logEvent(t, runId, inviteId, "state_changed", { from: "ESCALATED", to: "PENDING", by: "manager", fee });
    await sendToCreator(t, deps, reopened, "restate_fee", fee, { next: rowToInv(reopened), closingSentBefore: false });
    return { ok: true as const };
  });
}

const TEMPLATE_INFO: { kind: "invite" | "restate_fee" | "counter_max" | "clarify" | "reminder" | "deal_confirmed" | "polite_no" | "holding"; when: string }[] = [
  { kind: "invite", when: "First email to every creator, at the standard fee." },
  { kind: "restate_fee", when: "Creator asks for more than standard but within the max: we restate that fee and wait for a clear yes." },
  { kind: "counter_max", when: "Creator asks above the max: one counter at exactly the approved max." },
  { kind: "clarify", when: "Reply is unclear: one clarification, stating our fee." },
  { kind: "reminder", when: "No reply after 45 minutes: one reminder." },
  { kind: "deal_confirmed", when: "Creator clearly said yes to a specific fee." },
  { kind: "polite_no", when: "Creator declines, asks above the max twice, or stays unclear." },
  { kind: "holding", when: "Exclusivity, ad reuse or another out-of-brief ask: a neutral holding reply while the manager decides." },
];

/** What will be (or was) sent: the invitation for every creator, plus an example of every other template. */
export async function getDrafts(db: Db, runId: string) {
  const rows = await db.select().from(invitations).where(eq(invitations.runId, runId)).orderBy(asc(invitations.position));
  const invites = rows.map((r) => ({
    inviteId: r.id,
    to: r.creatorEmail,
    creatorName: r.creatorName,
    willSend: !r.doNotContact,
    standardFee: r.standardFee,
    maxFee: r.maxFee,
    ...renderCreatorEmail("invite", ctxOf(r), r.standardFee),
  }));
  const sample = rows.find((r) => !r.doNotContact) ?? rows[0];
  const fee = (k: string) => (k === "counter_max" ? sample.maxFee : k === "polite_no" || k === "holding" ? undefined : sample.standardFee);
  const templates = sample
    ? TEMPLATE_INFO.map((t) => ({ kind: t.kind, when: t.when, example: `${sample.id} · ${sample.creatorName}`, ...renderCreatorEmail(t.kind, ctxOf(sample), fee(t.kind)) }))
    : [];
  return { invites, templates };
}

/** Demo helper: skips this run's clock ahead, so reminders and the go-live cutoff can be shown in seconds instead of days. */
export async function advanceRun(db: Db, runId: string, minutes: number) {
  const m = Math.max(0, Math.min(60 * 24 * 400, Math.round(minutes)));
  await db.update(runs).set({ clockOffsetMin: sql`${runs.clockOffsetMin} + ${m}` }).where(eq(runs.id, runId));
  await logEvent(db, runId, null, "clock_advanced", { minutes: m });
}

export async function listRuns(db: Db, limit = 10) {
  return db.select().from(runs).orderBy(desc(runs.createdAt)).limit(limit);
}

/** The campaigns list, each with a small summary: how many creators, who replied, who confirmed and what has been committed. */
export async function listRunsWithSummary(db: Db, limit = 10) {
  const rows = await listRuns(db, limit);
  if (!rows.length) return [];
  const invs = await db.select().from(invitations).where(inArray(invitations.runId, rows.map((r) => r.id)));
  return rows.map((r) => {
    const mine = invs.filter((i) => i.runId === r.id);
    const confirmed = mine.filter((i) => i.state === "CONFIRMED");
    return {
      id: r.id,
      status: r.status,
      name: r.campaignName ?? r.filename,
      createdAt: r.createdAt,
      creators: mine.length,
      replied: mine.filter((i) => i.hasReplied).length,
      confirmed: confirmed.length,
      needsYou: mine.filter((i) => i.state === "ESCALATED").length,
      committed: confirmed.reduce((a, i) => a + (i.agreedFee ?? 0), 0),
      totalBudget: r.totalBudget,
    };
  });
}

export async function getRunView(db: Db, runId: string, now = new Date()) {
  const [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (!run) return null;
  const invs = await db.select().from(invitations).where(eq(invitations.runId, runId)).orderBy(asc(invitations.position));
  const msgs = await db.select().from(messages).where(eq(messages.runId, runId)).orderBy(asc(messages.createdAt));
  const evs = await db.select().from(events).where(eq(events.runId, runId)).orderBy(asc(events.id));
  const allDone = invs.length > 0 && invs.every((i) => isTerminal(i.state));
  const view = invs.map((i) => ({
    ...i,
    messages: msgs.filter((m) => m.invitationId === i.id).map((m) => ({ id: m.id, direction: m.direction, kind: m.kind, to: m.toEmail, from: m.fromEmail, subject: m.subject, body: m.body, at: m.createdAt, processed: !!m.processedAt })),
    events: evs.filter((e) => e.invitationId === i.id).map((e) => ({ type: e.type, data: e.data as Record<string, unknown>, at: e.createdAt })),
  }));
  const runMessages = msgs.filter((m) => !m.invitationId).map((m) => ({ id: m.id, direction: m.direction, kind: m.kind, to: m.toEmail, subject: m.subject, body: m.body, at: m.createdAt }));
  const scorecard = run.status === "DRAFT" ? [] : buildScorecard({ invitations: view, runMessages, settled: allDone });
  // Campaign-level numbers (only for campaigns set up from the dashboard)
  const vnow = now.getTime() + run.clockOffsetMin * 60_000;
  let campaign: null | {
    name: string | null;
    goLive: string | null;
    totalBudget: number | null;
    committed: number;
    remaining: number | null;
    avgFee: number | null;
    daysToGoLive: number | null;
    daysToCutoff: number | null;
    wanted: unknown;
    reachedOut: number;
    replied: number;
    confirmed: number;
    agreed: { reel: number; post: number; story: number };
  } = null;
  if (run.timing === "campaign") {
    const confirmed = invs.filter((i) => i.state === "CONFIRMED");
    const committed = confirmed.reduce((a, i) => a + (i.agreedFee ?? 0), 0);
    const pk = confirmed.map((i) => i.agreedPackage ?? i.pkg ?? i.wanted);
    let daysToGoLive: number | null = null;
    if (run.goLive && /^\d{4}-\d{2}-\d{2}$/.test(run.goLive)) {
      const [y, m, d] = run.goLive.split("-").map(Number);
      daysToGoLive = Math.round((Date.UTC(y, m - 1, d) - vnow) / 86_400_000);
    }
    campaign = {
      name: run.campaignName,
      goLive: run.goLive,
      totalBudget: run.totalBudget,
      committed,
      remaining: run.totalBudget === null ? null : Math.max(0, run.totalBudget - committed),
      avgFee: confirmed.length ? Math.round(committed / confirmed.length) : null,
      daysToGoLive,
      daysToCutoff: run.cutoffAt ? Math.ceil((run.cutoffAt.getTime() - vnow) / 86_400_000) : null,
      wanted: run.wanted,
      reachedOut: invs.filter((i) => i.inviteSentAt).length,
      replied: invs.filter((i) => i.hasReplied).length,
      confirmed: confirmed.length,
      agreed: {
        reel: pk.filter((p) => p && p.reels > 0).length,
        post: pk.filter((p) => p && p.posts > 0).length,
        story: pk.filter((p) => p && p.stories > 0).length,
      },
    };
  }
  return {
    campaign,
    run: { ...run, elapsedMin: Math.max(0, Math.round((now.getTime() + run.clockOffsetMin * 60_000 - run.createdAt.getTime()) / 60000)), allSettled: allDone },
    scorecard,
    runMessages,
    summary: allDone ? buildSummaryLines(invs.map((i) => ({ inviteId: i.id, state: i.state, agreedFee: i.agreedFee }))).join("\n") : null,
    invitations: view,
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
  const fbRows = await db.select().from(events).where(eq(events.type, "manager_feedback")).orderBy(desc(events.id)).limit(5);
  const feedback = fbRows.map((e) => ({ inviteId: e.invitationId, note: String((e.data as { note?: string }).note ?? ""), action: String((e.data as { action?: string }).action ?? ""), at: e.createdAt }));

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
    if (feedback.length) advice.push(`${feedback.length} recent manager note${feedback.length === 1 ? "" : "s"} recorded. Latest: "${feedback[0].note.slice(0, 120)}"`);
    const topEsc = Object.entries(escalations).sort((a, b) => b[1] - a[1])[0];
    if (topEsc) advice.push(`The most common reason for human review is "${topEsc[0]}". Consider agreeing a standard policy for it.`);
  }

  return {
    totals: { invitations: terminal.length, CONFIRMED: by("CONFIRMED"), DECLINED: by("DECLINED"), NO_RESPONSE: by("NO_RESPONSE"), ESCALATED: by("ESCALATED") },
    replyRate: pct(replied, terminal.length),
    counters: { used: countered.length, accepted: countersWon, acceptedRate: pct(countersWon, countered.length) },
    avgAgreedVsStandard: confirmed.length ? Math.round((confirmed.reduce((a, i) => a + i.agreedFee! / i.standardFee, 0) / confirmed.length) * 100) : null,
    escalations,
    feedback,
    tactics: summariseTactics(await getTacticStats(db)),
    advice,
    note: "These insights are advice only. They never change a fee, a limit or a rule.",
  };
}
