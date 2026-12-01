import { and, asc, eq } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { invitations, messages, runs } from "@/lib/db/schema";
import { isTerminal } from "@/lib/machine/types";
import type { Deps } from "./deps";
import { nextReply, personaFor } from "./personas";
import { advanceRun, simulateReply } from "./runs";
import { runTick } from "./tick";

/** One creator turn for every simulated creator whose last message was ours. Returns how many replied. */
async function creatorsReply(db: Db, deps: Deps, runId: string): Promise<number> {
  const invs = await db.select().from(invitations).where(eq(invitations.runId, runId)).orderBy(asc(invitations.position));
  const msgs = await db.select().from(messages).where(eq(messages.runId, runId)).orderBy(asc(messages.createdAt));
  let sent = 0;
  for (const inv of invs) {
    if (isTerminal(inv.state) || !inv.inviteSentAt) continue;
    const mine = msgs.filter((m) => m.invitationId === inv.id);
    const last = mine[mine.length - 1];
    if (!last || last.direction !== "out") continue; // still waiting for the agent to answer the last reply
    const text = nextReply(personaFor(inv.position), inv, mine.filter((m) => m.direction === "in").length);
    if (text === null) continue;
    const r = await simulateReply(db, deps, runId, inv.id, text);
    if (r.ok) sent++;
  }
  return sent;
}

const CHECKPOINTS = [46, 91, 106, 121]; // just past the reminder, the no-response, the force-close and the hard deadline

/**
 * Plays the whole campaign without any human: the agent sends and answers, the simulated creators reply, and when everyone
 * has said their piece the clock is moved to the next timer so silent creators are reminded and closed. Safe to call repeatedly: each call is one short round.
 */
export async function autoplayStep(db: Db, deps: Deps, runId: string) {
  // One short round per call keeps every request well inside the serverless time limit; the caller just repeats until done.
  await runTick(db, deps, { runId });
  const replies = await creatorsReply(db, deps, runId);
  await runTick(db, deps, { runId });

  let [run] = await db.select().from(runs).where(eq(runs.id, runId));
  if (run && run.status === "ACTIVE" && replies === 0) {
    const vnow = deps.now().getTime() + run.clockOffsetMin * 60_000;
    if (run.timing === "campaign") {
      // Real campaigns run for days: skip one day at a time (or straight to the cutoff), so reminders fire in order.
      const toCutoff = run.cutoffAt ? Math.ceil((run.cutoffAt.getTime() - vnow) / 60000) + 1 : 1440;
      await advanceRun(db, runId, Math.max(1, Math.min(1440, toCutoff)));
    } else {
      const elapsed = (vnow - run.createdAt.getTime()) / 60000;
      const target = CHECKPOINTS.find((c) => c > elapsed) ?? elapsed + 5;
      await advanceRun(db, runId, Math.ceil(target - elapsed));
    }
    await runTick(db, deps, { runId });
    [run] = await db.select().from(runs).where(and(eq(runs.id, runId)));
  }
  return { status: run?.status ?? "UNKNOWN", replies, done: run?.status === "COMPLETED" };
}
