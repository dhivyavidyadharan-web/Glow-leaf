import { getDb } from "@/lib/db";
import { getDeps } from "@/lib/live/deps";
import { err, failure, isUuid, json } from "@/lib/live/http";
import { advanceRun } from "@/lib/live/runs";
import { runTick } from "@/lib/live/tick";

export const maxDuration = 60;

/** Demo helper: fast-forwards this run's clock by `minutes`, then ticks. Body: { minutes }. */
export async function POST(req: Request, ctx: RouteContext<"/api/runs/[id]/advance">) {
  try {
    const { id } = await ctx.params;
    if (!isUuid(id)) return err(404, "Run not found.", "NOT_FOUND");
    const body = (await req.json().catch(() => null)) as { minutes?: unknown } | null;
    const minutes = Number(body?.minutes);
    if (!Number.isFinite(minutes) || minutes < 0) return err(400, 'Send JSON { "minutes": 45 }.', "BAD_REQUEST");
    const db = getDb();
    await advanceRun(db, id, minutes);
    return json({ ok: true, tick: await runTick(db, getDeps(), { runId: id }) });
  } catch (e) {
    return failure(e);
  }
}
