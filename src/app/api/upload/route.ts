import { readRunInput } from "@/lib/adapters/runInput";
import { getDb } from "@/lib/db";
import { getDeps } from "@/lib/live/deps";
import { err, failure, json } from "@/lib/live/http";
import { createRun, fileHash, findRecentRun, rejectRun } from "@/lib/live/runs";
import { runTick } from "@/lib/live/tick";
import { parseBasicRoster } from "@/lib/roster/basic";
import { parseCampaignSettings, type CampaignSettings } from "@/lib/roster/campaign";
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
    // Campaign mode: the manager described the campaign in the dashboard and the sheet only needs names and emails.
    let settings: CampaignSettings | null = null;
    if (input.campaign) {
      const s = parseCampaignSettings(input.campaign, deps.now());
      if (!s.ok) return json({ ok: false, errors: s.errors, emails: [] }, 422);
      settings = s.settings;
    }
    // Optional: send every creator email to one inbox (for a reviewer who wants to read and answer them). The sheet still names the creators.
    const rawOverride = input.campaign && typeof input.campaign.creator_email === "string" ? input.campaign.creator_email.trim().toLowerCase() : "";
    const domain = rawOverride.split("@")[1] ?? "";
    if (rawOverride && (rawOverride.split("@").length !== 2 || rawOverride.includes(" ") || !domain.includes(".") || domain.endsWith("."))) {
      return json({ ok: false, errors: [{ code: "INVALID_CREATOR_EMAIL", sheet: "Campaign", row: null, message: `The creator inbox "${rawOverride}" is not a valid email address.` }], emails: [] }, 422);
    }
    if (rawOverride && settings && rawOverride === settings.managerEmail) {
      return json({ ok: false, errors: [{ code: "MANAGER_IS_CREATOR", sheet: "Campaign", row: null, message: "Your own email and the creator inbox are the same. Use a different address for each, so the creator's emails and your notes stay apart." }], emails: [] }, 422);
    }
    const hash = fileHash(Buffer.concat([input.buffer, Buffer.from(JSON.stringify(input.campaign ?? {}))]));

    const existing = await findRecentRun(db, hash, deps.now());
    if (existing) {
      if (existing.status === "REJECTED") return json({ ok: false, runId: existing.id, duplicate: true, errors: existing.errors, emails: [] }, 422);
      return json({ ok: true, runId: existing.id, duplicate: true, status: existing.status });
    }

    const parsed = settings ? await parseBasicRoster(input.buffer, settings, rawOverride) : await parseRoster(input.buffer);
    if (!parsed.ok) {
      const runId = await rejectRun(db, deps, { errors: parsed.errors, managerEmails: parsed.managerEmails, filename: settings?.name ?? "upload.xlsx", hash });
      return json({ ok: false, runId, errors: parsed.errors, emails: [] }, 422);
    }

    if (rawOverride) parsed.creators = parsed.creators.map((c) => ({ ...c, email: rawOverride }));
    const runId = await createRun(db, deps, { ...parsed, filename: "upload.xlsx", hash, hold: input.hold, settings: settings ?? undefined });
    // With hold, the manager reviews the email drafts first and nothing is sent until they approve.
    if (input.hold) return json({ ok: true, runId, status: "DRAFT", invitations: parsed.invitations.length });
    const tick = await runTick(db, deps, { runId });
    return json({ ok: true, runId, status: "ACTIVE", invitations: parsed.invitations.length, tick });
  } catch (e) {
    return failure(e);
  }
}
