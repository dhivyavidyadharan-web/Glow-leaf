import { getDb } from "@/lib/db";
import { getDeps } from "@/lib/live/deps";
import { err, failure, isUuid, json } from "@/lib/live/http";
import { managerDecision } from "@/lib/live/runs";
import { runTick } from "@/lib/live/tick";

export const maxDuration = 60;

/**
 * Human in the loop. For an escalated invitation the manager can close it, offer a fee inside the approved range,
 * or hand it back to the agent, and leave feedback. Body: { inviteId, action: "close" | "offer" | "continue", fee?, note? }.
 */
export async function POST(req: Request, ctx: RouteContext<"/api/runs/[id]/decision">) {
  try {
    const { id } = await ctx.params;
    if (!isUuid(id)) return err(404, "Run not found.", "NOT_FOUND");
    const b = (await req.json().catch(() => null)) as { inviteId?: unknown; action?: unknown; fee?: unknown; note?: unknown } | null;
    if (!b || typeof b.inviteId !== "string" || typeof b.action !== "string") return err(400, 'Send JSON { "inviteId": "INV-004", "action": "offer", "fee": 14000, "note": "..." }.', "BAD_REQUEST");
    const db = getDb();
    const deps = getDeps();
    const r = await managerDecision(db, deps, id, b.inviteId.trim(), {
      action: b.action as "close" | "offer" | "continue",
      fee: b.fee === undefined ? undefined : Number(b.fee),
      note: typeof b.note === "string" ? b.note : undefined,
    });
    if (!r.ok) return err(400, r.error, "BAD_REQUEST");
    return json({ ok: true, tick: await runTick(db, deps, { runId: id }) });
  } catch (e) {
    return failure(e);
  }
}
