import { getDb } from "@/lib/db";
import { failure, json } from "@/lib/live/http";
import { getInsights } from "@/lib/live/runs";

/** Learning loop: patterns across past runs, as advice only. Never changes a fee or a rule. */
export async function GET() {
  try {
    return json({ ok: true, ...(await getInsights(getDb())) });
  } catch (e) {
    return failure(e);
  }
}
