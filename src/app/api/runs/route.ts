import { getDb } from "@/lib/db";
import { failure, json } from "@/lib/live/http";
import { listRuns } from "@/lib/live/runs";

export async function GET() {
  try {
    const rows = await listRuns(getDb(), 10);
    return json({ ok: true, realMail: process.env.MAIL_MODE === "gmail", runs: rows.map((r) => ({ id: r.id, status: r.status, filename: r.filename, createdAt: r.createdAt, summarySentAt: r.summarySentAt })) });
  } catch (e) {
    return failure(e);
  }
}
