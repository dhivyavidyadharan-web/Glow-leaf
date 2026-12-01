import { readRunInput } from "@/lib/adapters/runInput";
import { getDb } from "@/lib/db";
import { getDeps } from "@/lib/live/deps";
import { err, failure, json } from "@/lib/live/http";
import { createRun, fileHash, findRecentRun, rejectRun } from "@/lib/live/runs";
import { runTick } from "@/lib/live/tick";
import { parseRoster } from "@/lib/roster/parse";

export const maxDuration = 60;

/**
 * Live flow. Validates the whole file first. A bad file sends nothing to any creator: the errors are saved, the manager gets one
 * rejection email, and the response is 422. A good file creates a run and sends the invitations.
 * Accepts the same inputs as /api/run (multipart file, base64 .xlsx, or JSON creators/invitations).
 */
export async function POST(req: Request) {
  try {
    const input = await readRunInput(req);
    if ("error" in input) return err(input.status, input.error, "BAD_REQUEST");

    const db = getDb();
    const deps = getDeps();
    const hash = fileHash(input.buffer);

    const existing = await findRecentRun(db, hash, deps.now());
    if (existing) {
      if (existing.status === "REJECTED") return json({ ok: false, runId: existing.id, duplicate: true, errors: existing.errors, emails: [] }, 422);
      return json({ ok: true, runId: existing.id, duplicate: true, status: existing.status });
    }

    const parsed = await parseRoster(input.buffer);
    if (!parsed.ok) {
      const runId = await rejectRun(db, deps, { errors: parsed.errors, managerEmails: parsed.managerEmails, filename: "upload.xlsx", hash });
      return json({ ok: false, runId, errors: parsed.errors, emails: [] }, 422);
    }

    const runId = await createRun(db, deps, { ...parsed, filename: "upload.xlsx", hash, hold: input.hold });
    // With hold, the manager reviews the email drafts first and nothing is sent until they approve.
    if (input.hold) return json({ ok: true, runId, status: "DRAFT", invitations: parsed.invitations.length });
    const tick = await runTick(db, deps, { runId });
    return json({ ok: true, runId, status: "ACTIVE", invitations: parsed.invitations.length, tick });
  } catch (e) {
    return failure(e);
  }
}
