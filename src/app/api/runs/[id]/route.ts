import { getDb } from "@/lib/db";
import { err, failure, isUuid, json } from "@/lib/live/http";
import { getRunView } from "@/lib/live/runs";

export async function GET(_req: Request, ctx: RouteContext<"/api/runs/[id]">) {
  try {
    const { id } = await ctx.params;
    if (!isUuid(id)) return err(404, "Run not found.", "NOT_FOUND");
    const view = await getRunView(getDb(), id);
    if (!view) return err(404, "Run not found.", "NOT_FOUND");
    return json({ ok: true, ...view });
  } catch (e) {
    return failure(e);
  }
}
