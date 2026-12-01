import { getDb } from "@/lib/db";
import { err, failure, isUuid, json } from "@/lib/live/http";
import { getDrafts } from "@/lib/live/runs";

/** The invitation draft for every creator, plus an example of every other email template. */
export async function GET(_req: Request, ctx: RouteContext<"/api/runs/[id]/drafts">) {
  try {
    const { id } = await ctx.params;
    if (!isUuid(id)) return err(404, "Run not found.", "NOT_FOUND");
    return json({ ok: true, ...(await getDrafts(getDb(), id)) });
  } catch (e) {
    return failure(e);
  }
}
