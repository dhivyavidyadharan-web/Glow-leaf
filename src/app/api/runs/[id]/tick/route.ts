import { getDb } from "@/lib/db";
import { getDeps } from "@/lib/live/deps";
import { err, failure, isUuid, json } from "@/lib/live/http";
import { runTick } from "@/lib/live/tick";

export const maxDuration = 60;

/** "Run tick now" for one run (dashboard button). Only touches this run. */
export async function POST(_req: Request, ctx: RouteContext<"/api/runs/[id]/tick">) {
  try {
    const { id } = await ctx.params;
    if (!isUuid(id)) return err(404, "Run not found.", "NOT_FOUND");
    return json({ ok: true, ...(await runTick(getDb(), getDeps(), { runId: id })) });
  } catch (e) {
    return failure(e);
  }
}
