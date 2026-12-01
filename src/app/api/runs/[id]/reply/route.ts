import { getDb } from "@/lib/db";
import { getDeps } from "@/lib/live/deps";
import { err, failure, isUuid, json } from "@/lib/live/http";
import { simulateReply } from "@/lib/live/runs";
import { runTick } from "@/lib/live/tick";

export const maxDuration = 60;

/** Simulator: injects a creator reply as if it had arrived by email, then processes it. Body: { inviteId, text }. */
export async function POST(req: Request, ctx: RouteContext<"/api/runs/[id]/reply">) {
  try {
    const { id } = await ctx.params;
    if (!isUuid(id)) return err(404, "Run not found.", "NOT_FOUND");
    const body = (await req.json().catch(() => null)) as { inviteId?: unknown; text?: unknown } | null;
    if (!body || typeof body.inviteId !== "string" || typeof body.text !== "string") return err(400, 'Send JSON { "inviteId": "INV-001", "text": "..." }.', "BAD_REQUEST");
    const db = getDb();
    const deps = getDeps();
    const r = await simulateReply(db, deps, id, body.inviteId.trim(), body.text);
    if (!r.ok) return err(400, r.error, "BAD_REQUEST");
    return json({ ok: true, tick: await runTick(db, deps, { runId: id }) });
  } catch (e) {
    return failure(e);
  }
}
