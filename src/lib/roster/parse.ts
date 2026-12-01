import ExcelJS from "exceljs";
import { formatINR } from "@/lib/format";
import { parseFeeCell } from "@/lib/fees";

/** Roster parsing + validation (master prompt §1, §4). Collects ALL errors; never throws. */

export type RosterErrorCode =
  | "UNREADABLE_FILE"
  | "MISSING_SHEET"
  | "MISSING_COLUMN"
  | "EMPTY_CREATORS"
  | "EMPTY_INVITATIONS"
  | "TOO_MANY_INVITATIONS"
  | "MISSING_FIELD"
  | "DUPLICATE_CREATOR_ID"
  | "DUPLICATE_INVITE_ID"
  | "UNKNOWN_CREATOR"
  | "MISSING_CREATOR_EMAIL"
  | "INVALID_CREATOR_EMAIL"
  | "MISSING_MANAGER_EMAIL"
  | "INVALID_MANAGER_EMAIL"
  | "INVALID_FEE"
  | "NEGATIVE_FEE"
  | "FEE_ORDER"
  | "INVALID_BUDGET"
  | "INVALID_GO_LIVE"
  | "WINDOW_CLOSED"
  | "NO_DELIVERABLES"
  | "INVALID_ABOUT"
  | "MANAGER_IS_CREATOR";

export type RosterError = { code: RosterErrorCode; sheet: string; row: number | null; message: string };

export type ParsedCreator = {
  creatorId: string;
  name: string;
  email: string;
  niche: string | null;
  platform: string | null;
  followers: number | null;
  engagementRate: number | null;
  avgReelViews: number | null;
  /** What the creator says they charge (from a basic sheet). We negotiate from it and never pay more than it. */
  quotedFee: number | null;
  standardFee: number;
  maxFee: number;
  doNotContact: boolean;
  row: number;
};

export type ParsedInvitation = {
  inviteId: string;
  creatorId: string;
  campaign: string | null;
  deliverables: string | null;
  /** ISO date when parseable, otherwise the original text; null when blank. */
  postDeadline: string | null;
  managerEmail: string;
  /** The product blurb from the campaign settings, if any. */
  about?: string | null;
  row: number;
};

export type ParseResult =
  | { ok: true; creators: ParsedCreator[]; invitations: ParsedInvitation[]; managerEmails: string[] }
  | { ok: false; errors: RosterError[]; managerEmails: string[] };

export const MAX_INVITATIONS = 100;
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i;

export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** Drops a trailing currency hint such as "(INR)" or " INR" from a header, but never cuts into a real word like "followers". */
const normHeader = (s: string) => norm(s.replace(/\(\s*(inr|rs\.?|rupees|₹)\s*\)\s*$/i, "").replace(/\s(inr|rupees)\s*$/i, ""));

export type Field = { key: string; required: boolean; aliases: string[] };

const SHEETS = {
  creators: ["creators", "creator", "creatorlist", "roster"],
  invitations: ["invitations", "invitation", "invites", "invite", "invitationlist"],
};

const CREATOR_FIELDS: Field[] = [
  { key: "creator_id", required: true, aliases: ["creatorid", "creatorcode", "id"] },
  { key: "name", required: true, aliases: ["name", "creatorname", "fullname"] },
  { key: "email", required: true, aliases: ["email", "emailaddress", "creatoremail", "emailid", "mail"] },
  { key: "niche", required: false, aliases: ["niche", "category", "vertical"] },
  { key: "platform", required: false, aliases: ["platform", "channel", "socialplatform"] },
  { key: "followers", required: false, aliases: ["followers", "followercount", "subscribers"] },
  { key: "engagement_rate", required: false, aliases: ["engagementrate", "engagement", "engagementpercent", "er"] },
  { key: "avg_reel_views", required: false, aliases: ["avgreelviews", "averagereelviews", "avgviews", "reelviews"] },
  { key: "standard_fee", required: true, aliases: ["standardfee", "standardrate", "basefee", "minfee", "fee"] },
  { key: "max_fee", required: true, aliases: ["maxfee", "maximumfee", "maxbudget", "maxrate", "approvedmaxfee"] },
  { key: "do_not_contact", required: false, aliases: ["donotcontact", "dnc", "optout", "optedout"] },
];

const INVITE_FIELDS: Field[] = [
  { key: "invite_id", required: true, aliases: ["inviteid", "invitationid", "id"] },
  { key: "creator_id", required: true, aliases: ["creatorid", "creator"] },
  { key: "campaign", required: false, aliases: ["campaign", "campaignname", "event", "eventname"] },
  { key: "deliverables", required: false, aliases: ["deliverables", "deliverable"] },
  { key: "post_deadline", required: false, aliases: ["postdeadline", "deadline", "postdate", "duedate", "eventdate", "date"] },
  { key: "manager_email", required: true, aliases: ["manageremail", "brandmanageremail", "manager"] },
];

type CellValue = ExcelJS.CellValue;

export function primitive(v: CellValue): string | number | boolean | Date | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date || typeof v === "number" || typeof v === "boolean" || typeof v === "string") return v;
  if (typeof v === "object") {
    if ("richText" in v && Array.isArray(v.richText)) return v.richText.map((p) => p.text).join("");
    if ("text" in v && typeof (v as { text: unknown }).text === "string") return (v as { text: string }).text;
    if ("result" in v) return primitive((v as { result: CellValue }).result as CellValue);
    if ("error" in v) return null;
  }
  return String(v);
}

export function asText(v: CellValue): string {
  const p = primitive(v);
  if (p === null) return "";
  if (p instanceof Date) return p.toISOString().slice(0, 10);
  return String(p).trim();
}

export const isBlank = (v: CellValue) => asText(v) === "";

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

function ymd(y: number, m: number, d: number): string | null {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function parseDate(v: CellValue): string | null {
  const p = primitive(v);
  if (p instanceof Date) return isNaN(p.getTime()) ? null : ymd(p.getUTCFullYear(), p.getUTCMonth() + 1, p.getUTCDate());
  if (typeof p === "number") {
    if (p < 20000 || p > 120000) return null;
    const dt = new Date(Math.round((p - 25569) * 86400000));
    return ymd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  const s = asText(v);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return ymd(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+),?\s+(\d{4})$/i);
  if (m) {
    const mon = MONTHS[m[2].toLowerCase().slice(0, 3)];
    return mon ? ymd(+m[3], mon, +m[1]) : null;
  }
  return null;
}

/** Optional audience numbers: "120000", "120,000", "120k", "1.2M". Anything unreadable is ignored (never a hard error). */
export function parseCount(v: CellValue): number | null {
  const p = primitive(v);
  if (typeof p === "number") return Number.isFinite(p) && p >= 0 ? Math.round(p) : null;
  const m = asText(v).replace(/,/g, "").match(/^(\d+(?:\.\d+)?)\s*([kKmM])?$/);
  if (!m) return null;
  return Math.round(Number(m[1]) * (m[2] ? (m[2].toLowerCase() === "k" ? 1_000 : 1_000_000) : 1));
}

/** Engagement as a percent with one decimal: "4.8%", 4.8, or an Excel percentage cell stored as 0.048. */
export function parseRate(v: CellValue): number | null {
  const p = primitive(v);
  let n: number;
  if (typeof p === "number") n = p <= 1 ? p * 100 : p;
  else {
    const t = asText(v).replace(/,/g, "");
    const m = t.match(/^(\d+(?:\.\d+)?)\s*(%)?$/);
    if (!m) return null;
    n = Number(m[1]);
    if (!m[2] && n <= 1) n *= 100;
  }
  return Number.isFinite(n) && n > 0 && n <= 100 ? Math.round(n * 10) / 10 : null;
}

export function parseBool(v: CellValue): boolean {
  const s = asText(v).toLowerCase();
  return ["y", "yes", "true", "1"].includes(s);
}

type SheetData = { columns: Map<string, number>; rows: { row: number; get: (key: string) => CellValue }[] };

export function readSheet(ws: ExcelJS.Worksheet, label: string, fields: Field[], errors: RosterError[]): SheetData | null {
  let headerRowNum = 0;
  for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
    const values = (ws.getRow(r).values as CellValue[]).slice(1);
    if (values.some((v) => !isBlank(v))) {
      headerRowNum = r;
      break;
    }
  }
  if (!headerRowNum) {
    errors.push({ code: label === "Creators" ? "EMPTY_CREATORS" : "EMPTY_INVITATIONS", sheet: label, row: null, message: `${label}: the sheet is empty (no header row found).` });
    return null;
  }

  const headers: { col: number; raw: string; n: string }[] = [];
  ws.getRow(headerRowNum).eachCell({ includeEmpty: false }, (cell, col) => {
    const raw = asText(cell.value);
    if (raw) headers.push({ col, raw, n: normHeader(raw) });
  });

  const columns = new Map<string, number>();
  const used = new Set<number>();
  for (const pass of [0, 1]) {
    for (const f of fields) {
      if (columns.has(f.key)) continue;
      const candidates = pass === 0 ? [f.aliases[0]] : f.aliases;
      const h = headers.find((x) => !used.has(x.col) && candidates.includes(x.n));
      if (h) {
        columns.set(f.key, h.col);
        used.add(h.col);
      }
    }
  }

  const missing = fields.filter((f) => f.required && !columns.has(f.key));
  if (missing.length) {
    const found = headers.map((h) => h.raw).join(", ") || "none";
    for (const f of missing) {
      errors.push({ code: "MISSING_COLUMN", sheet: label, row: headerRowNum, message: `${label}: missing required column "${f.key}". Found columns: ${found}.` });
    }
    return null;
  }

  const rows: SheetData["rows"] = [];
  for (let r = headerRowNum + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const get = (key: string): CellValue => {
      const col = columns.get(key);
      return col ? row.getCell(col).value : null;
    };
    if (![...columns.values()].every((col) => isBlank(row.getCell(col).value))) rows.push({ row: r, get });
  }
  return { columns, rows };
}

export async function parseRoster(buffer: Buffer | ArrayBuffer | Uint8Array): Promise<ParseResult> {
  const errors: RosterError[] = [];
  const managerEmails = new Set<string>();
  const e = (code: RosterErrorCode, sheet: string, row: number | null, message: string) => errors.push({ code, sheet, row, message });
  const fail = (): ParseResult => ({ ok: false, errors, managerEmails: [...managerEmails] });

  const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : buffer;
  if (!bytes || bytes.byteLength === 0) {
    e("UNREADABLE_FILE", "Workbook", null, "The uploaded file is empty.");
    return fail();
  }
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer);
  } catch {
    e("UNREADABLE_FILE", "Workbook", null, "The file could not be read as an Excel (.xlsx) file. Please upload the roster saved as .xlsx.");
    return fail();
  }

  const sheetNames = wb.worksheets.map((w) => w.name).join(", ") || "none";
  const cWs = wb.worksheets.find((w) => SHEETS.creators.includes(norm(w.name)));
  const iWs = wb.worksheets.find((w) => SHEETS.invitations.includes(norm(w.name)));
  if (!cWs) e("MISSING_SHEET", "Workbook", null, `Workbook: there is no "Creators" sheet. Found sheets: ${sheetNames}.`);
  if (!iWs) e("MISSING_SHEET", "Workbook", null, `Workbook: there is no "Invitations" sheet. Found sheets: ${sheetNames}.`);

  const cSheet = cWs ? readSheet(cWs, "Creators", CREATOR_FIELDS, errors) : null;
  const iSheet = iWs ? readSheet(iWs, "Invitations", INVITE_FIELDS, errors) : null;

  if (iSheet) {
    for (const r of iSheet.rows) {
      const m = asText(r.get("manager_email")).toLowerCase();
      if (EMAIL_RE.test(m)) managerEmails.add(m);
    }
  }
  if (!cSheet || !iSheet) return fail();

  // ----- Creators -----
  const creators: ParsedCreator[] = [];
  const creatorRowById = new Map<string, number>();
  const creatorById = new Map<string, ParsedCreator>();

  for (const { row, get } of cSheet.rows) {
    let ok = true;
    const bad = (code: RosterErrorCode, msg: string) => {
      e(code, "Creators", row, `Creators, row ${row}: ${msg}`);
      ok = false;
    };
    const id = asText(get("creator_id"));
    const name = asText(get("name"));
    const email = asText(get("email")).toLowerCase();

    if (!id) bad("MISSING_FIELD", "creator_id is missing.");
    else if (creatorRowById.has(id)) bad("DUPLICATE_CREATOR_ID", `creator_id "${id}" is used more than once (first in row ${creatorRowById.get(id)}).`);
    else creatorRowById.set(id, row);
    if (!name) bad("MISSING_FIELD", "name is missing.");
    if (!email) bad("MISSING_CREATOR_EMAIL", `creator ${id || "(no id)"} has no email address.`);
    else if (!EMAIL_RE.test(email)) bad("INVALID_CREATOR_EMAIL", `email "${email}" is not a valid email address.`);

    const fees: Record<string, number | null> = {};
    for (const key of ["standard_fee", "max_fee"] as const) {
      const cell = get(key);
      const f = parseFeeCell(primitive(cell));
      if (isBlank(cell)) {
        bad("INVALID_FEE", `${key} is missing.`);
        fees[key] = null;
      } else if (f.ok) fees[key] = f.value;
      else {
        fees[key] = null;
        if (f.reason === "format") bad("INVALID_FEE", `${key} "${f.raw}" is not a whole rupee amount (e.g. 10000).`);
        else bad(f.reason === "negative" ? "NEGATIVE_FEE" : "INVALID_FEE", `${key} must be more than 0 (found ${f.raw}).`);
      }
    }
    if (fees.standard_fee !== null && fees.max_fee !== null && fees.standard_fee > fees.max_fee) {
      bad("FEE_ORDER", `standard_fee (${formatINR(fees.standard_fee)}) is higher than max_fee (${formatINR(fees.max_fee)}).`);
    }

    if (ok) {
      const c: ParsedCreator = {
        creatorId: id,
        name,
        email,
        niche: asText(get("niche")) || null,
        platform: asText(get("platform")) || null,
        followers: parseCount(get("followers")),
        engagementRate: parseRate(get("engagement_rate")),
        avgReelViews: parseCount(get("avg_reel_views")),
        quotedFee: null,
        standardFee: fees.standard_fee!,
        maxFee: fees.max_fee!,
        doNotContact: parseBool(get("do_not_contact")),
        row,
      };
      creators.push(c);
      creatorById.set(id, c);
    }
  }
  if (cSheet.rows.length === 0) e("EMPTY_CREATORS", "Creators", null, "Creators: the sheet has no creator rows.");

  // ----- Invitations -----
  const invitations: ParsedInvitation[] = [];
  const inviteRowById = new Map<string, number>();

  for (const { row, get } of iSheet.rows) {
    let ok = true;
    const bad = (code: RosterErrorCode, msg: string) => {
      e(code, "Invitations", row, msg);
      ok = false;
    };
    const inviteId = asText(get("invite_id"));
    const creatorId = asText(get("creator_id"));
    const managerEmail = asText(get("manager_email")).toLowerCase();

    if (!inviteId) bad("MISSING_FIELD", `Invitations, row ${row}: invite_id is missing.`);
    else if (inviteRowById.has(inviteId)) bad("DUPLICATE_INVITE_ID", `Invitation ${inviteId} appears more than once (first in row ${inviteRowById.get(inviteId)}, again in row ${row}).`);
    else inviteRowById.set(inviteId, row);

    if (!creatorId) bad("MISSING_FIELD", `Invitations, row ${row}: creator_id is missing.`);
    else if (!creatorRowById.has(creatorId)) {
      bad("UNKNOWN_CREATOR", `Invitation ${inviteId || `in row ${row}`} references creator ${creatorId} who is not in the Creators sheet.`);
    } else if (!creatorById.has(creatorId)) {
      ok = false; // the creator row itself has an error that is already reported
    }

    if (!managerEmail) bad("MISSING_MANAGER_EMAIL", `Invitation ${inviteId || `in row ${row}`} has no manager_email.`);
    else if (!EMAIL_RE.test(managerEmail)) bad("INVALID_MANAGER_EMAIL", `Invitation ${inviteId || `in row ${row}`}: manager_email "${managerEmail}" is not a valid email address.`);

    if (ok) {
      const dateCell = get("post_deadline");
      invitations.push({
        inviteId,
        creatorId,
        campaign: asText(get("campaign")) || null,
        deliverables: asText(get("deliverables")) || null,
        postDeadline: isBlank(dateCell) ? null : (parseDate(dateCell) ?? asText(dateCell)),
        managerEmail,
        row,
      });
    }
  }

  if (iSheet.rows.length === 0) e("EMPTY_INVITATIONS", "Invitations", null, "Invitations: the sheet has no invitation rows.");
  if (iSheet.rows.length > MAX_INVITATIONS) {
    e("TOO_MANY_INVITATIONS", "Invitations", null, `Invitations: the file has ${iSheet.rows.length} invitations; the limit is ${MAX_INVITATIONS} per upload.`);
  }
  if (errors.length) return fail();

  const invited = new Set(invitations.map((i) => i.creatorId));
  return { ok: true, creators: creators.filter((c) => invited.has(c.creatorId)), invitations, managerEmails: [...managerEmails] };
}
