import { getDb } from "@/lib/db";
import { getDeps } from "@/lib/live/deps";
import { err, failure, isUuid, json } from "@/lib/live/http";
import { approveRun } from "@/lib/live/runs";
import { runTick } from "@/lib/live/tick";

export const maxDuration = 60;

/** The manager approves the email drafts: the run goes live, its clock starts, and the invitations are sent. */
export async function POST(_req: Request, ctx: RouteContext<"/api/runs/[id]/approve">) {
  try {
    const { id } = await ctx.params;
    if (!isUuid(id)) return err(404, "Run not found.", "NOT_FOUND");
    const db = getDb();
    const deps = getDeps();
    const r = await approveRun(db, deps, id);
    if (!r.ok) return err(409, r.error, "NOT_WAITING");
    return json({ ok: true, tick: await runTick(db, deps, { runId: id }) });
  } catch (e) {
    return failure(e);
  }
}
