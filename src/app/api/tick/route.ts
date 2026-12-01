import { getDb } from "@/lib/db";
import { getDeps } from "@/lib/live/deps";
import { err, failure, json, tickAuthorised } from "@/lib/live/http";
import { runTick } from "@/lib/live/tick";

export const maxDuration = 60;

/** The only protected route. Called every 5 minutes by GitHub Actions (and optionally every minute by cron-job.org). */
export async function POST(req: Request) {
  if (!tickAuthorised(req)) return err(401, "Missing or wrong x-tick-secret header.", "UNAUTHORIZED");
  try {
    return json({ ok: true, ...(await runTick(getDb(), getDeps())) });
  } catch (e) {
    return failure(e);
  }
}
