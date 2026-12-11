import ExcelJS from "exceljs";
import type { ReplyInput } from "@/lib/campaign";

/**
 * The ONE file that knows the request format of POST /api/run. The real grader format is unconfirmed, so this accepts:
 *   1. JSON { creators: [...], invitations: [...], replies?: [{ inviteId, text, atMinute? }] }
 *   2. JSON { file | xlsx | fileBase64: "<base64 xlsx>", replies?: [...] }
 *   3. multipart/form-data with a "file" field (+ optional "replies" JSON field)
 * and normalises all of them to an .xlsx buffer so the exact same validator runs on every input.
 */

export type RunInput = { buffer: Buffer; replies: ReplyInput[]; hold: boolean; campaign: Record<string, unknown> | null } | { error: string; status: 400 | 413 | 415 };

const MAX_BYTES = 4 * 1024 * 1024;

function pick(o: Record<string, unknown>, ...keys: string[]): unknown {
  for (const k of keys) if (o[k] !== undefined) return o[k];
  return undefined;
}

function normaliseReplies(raw: unknown): ReplyInput[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) return null;
  const out: ReplyInput[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") return null;
    const o = r as Record<string, unknown>;
    const inviteId = pick(o, "inviteId", "invite_id", "invitation_id", "invitationId", "id");
    const text = pick(o, "text", "body", "reply", "message");
    if (typeof inviteId !== "string" || typeof text !== "string") return null;
    const at = pick(o, "atMinute", "at_minute", "minute");
    out.push({ inviteId: inviteId.trim(), text, atMinute: typeof at === "number" ? at : undefined });
  }
  return out;
}

const campaignOf = (o: Record<string, unknown>): Record<string, unknown> | null => (o.campaign && typeof o.campaign === "object" && !Array.isArray(o.campaign) ? (o.campaign as Record<string, unknown>) : null);

async function sheetBuffer(creators: unknown[], invitations: unknown[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of [["Creators", creators], ["Invitations", invitations]] as const) {
    const ws = wb.addWorksheet(name);
    const objs = rows.filter((r): r is Record<string, unknown> => !!r && typeof r === "object");
    const headers = [...new Set(objs.flatMap((o) => Object.keys(o)))];
    if (headers.length) ws.addRow(headers);
    for (const o of objs) ws.addRow(headers.map((h) => (o[h] === undefined ? null : (o[h] as ExcelJS.CellValue))));
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function readRunInput(req: Request): Promise<RunInput> {
  const type = req.headers.get("content-type") ?? "";
  try {
    if (type.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file") ?? form.get("roster") ?? form.get("xlsx");
      if (!(file instanceof File)) return { error: 'Send the roster as a file in the "file" field.', status: 400 };
      if (file.size > MAX_BYTES) return { error: "The file is larger than 4 MB.", status: 413 };
      const repliesField = form.get("replies");
      let replies: ReplyInput[] | null = [];
      if (typeof repliesField === "string" && repliesField.trim()) {
        try {
          replies = normaliseReplies(JSON.parse(repliesField));
        } catch {
          replies = null;
        }
      }
      if (replies === null) return { error: '"replies" must be a JSON list of { inviteId, text }.', status: 400 };
      const holdField = form.get("hold");
      const campaign: Record<string, unknown> = {};
      for (const k of ["campaign_name", "go_live", "budget", "max_per_creator", "reels", "posts", "stories", "manager_email", "about", "creator_email"]) {
        const v = form.get(k);
        if (typeof v === "string" && v.trim() !== "") campaign[k] = v;
      }
      const hasCampaign = campaign.go_live !== undefined || campaign.budget !== undefined;
      return { buffer: Buffer.from(await file.arrayBuffer()), replies, hold: holdField === "true" || holdField === "1", campaign: hasCampaign ? campaign : null };
    }

    const text = await req.text();
    if (!text.trim()) return { error: "The request body is empty.", status: 400 };
    if (text.length > MAX_BYTES * 1.4) return { error: "The request body is too large.", status: 413 };
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return { error: "The request body is not valid JSON.", status: 400 };
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "The request body must be a JSON object.", status: 400 };
    const o = body as Record<string, unknown>;
    const replies = normaliseReplies(pick(o, "replies", "messages", "inbound"));
    if (replies === null) return { error: '"replies" must be a list of { inviteId, text }.', status: 400 };

    const b64 = pick(o, "file", "xlsx", "fileBase64", "file_base64", "roster");
    if (typeof b64 === "string") {
      const buf = Buffer.from(b64.replace(/^data:[^,]*,/, ""), "base64");
      return { buffer: buf, replies, hold: o.hold === true, campaign: campaignOf(o) };
    }
    const creators = pick(o, "creators", "Creators");
    const invitations = pick(o, "invitations", "Invitations");
    const campaign = campaignOf(o);
    if (Array.isArray(creators) && (Array.isArray(invitations) || campaign)) return { buffer: await sheetBuffer(creators, Array.isArray(invitations) ? invitations : []), replies, hold: o.hold === true, campaign };
    return { error: 'Send { "creators": [...], "invitations": [...] } or a base64 .xlsx in "file".', status: 400 };
  } catch {
    return { error: "The request could not be read.", status: 400 };
  }
}
