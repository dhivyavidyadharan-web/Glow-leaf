import { readRunInput } from "@/lib/adapters/runInput";
import { runCampaign } from "@/lib/campaign";
import { makeClassifier } from "@/lib/classify";
import { timerConfigFromEnv } from "@/lib/machine/timing";
import { parseRoster } from "@/lib/roster/parse";
import { renderRejection } from "@/lib/templates";

export const maxDuration = 60;

const headers = { "cache-control": "no-store" };

/**
 * One-shot campaign on a virtual clock against a fake mailbox. Nothing is really sent.
 * 200 { ok, summary, invitations, emails, events } · 422 validation failure (emails: []) · 400 malformed request.
 */
export async function POST(req: Request) {
  try {
    const input = await readRunInput(req);
    if ("error" in input) return Response.json({ ok: false, errors: [{ code: "BAD_REQUEST", sheet: "Request", row: null, message: input.error }], emails: [] }, { status: input.status, headers });

    const parsed = await parseRoster(input.buffer);
    if (!parsed.ok) {
      const rejectionEmail = parsed.managerEmails.length
        ? { to: parsed.managerEmails.join(", "), ...renderRejection(parsed.errors), kind: "upload_rejected" }
        : null;
      return Response.json({ ok: false, errors: parsed.errors, emails: [], rejectionEmail }, { status: 422, headers });
    }

    const result = await runCampaign(
      { creators: parsed.creators, invitations: parsed.invitations, replies: input.replies },
      { classify: makeClassifier({ fallback: true }), timers: timerConfigFromEnv() },
    );
    return Response.json({ ok: true, ...result }, { headers });
  } catch (e) {
    console.error("api/run failed", e);
    return Response.json({ ok: false, errors: [{ code: "INTERNAL", sheet: "Request", row: null, message: "Something went wrong while processing the request." }], emails: [] }, { status: 500, headers });
  }
}

export async function GET() {
  return Response.json({ ok: true, usage: "POST a roster to this endpoint: JSON { creators, invitations, replies? }, a base64 xlsx in \"file\", or multipart with a \"file\" field." }, { headers });
}
