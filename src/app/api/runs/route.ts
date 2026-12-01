import { getDb } from "@/lib/db";
import { failure, json } from "@/lib/live/http";
import { listRunsWithSummary } from "@/lib/live/runs";

export async function GET() {
  try {
    const rows = await listRunsWithSummary(getDb(), 10);
    return json({ ok: true, realMail: process.env.MAIL_MODE === "gmail", runs: rows });
  } catch (e) {
    return failure(e);
  }
}
