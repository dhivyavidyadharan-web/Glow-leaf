import { getDb } from "@/lib/db";
import { autoplayStep } from "@/lib/live/autoplay";
import { getDeps } from "@/lib/live/deps";
import { err, failure, isUuid, json } from "@/lib/live/http";

export const maxDuration = 60;

/**
 * Hands-free test: simulated creators reply on their own and the clock moves forward, so the whole loop runs with no human.
 * Each call does a few rounds and returns { done }. Call it again until done is true.
 */
export async function POST(_req: Request, ctx: RouteContext<"/api/runs/[id]/autoplay">) {
  try {
    const { id } = await ctx.params;
    if (!isUuid(id)) return err(404, "Run not found.", "NOT_FOUND");
    return json({ ok: true, ...(await autoplayStep(getDb(), getDeps(), id)) });
  } catch (e) {
    return failure(e);
  }
}
