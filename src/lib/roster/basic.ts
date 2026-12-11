import ExcelJS from "exceljs";
import { parseFeeCell } from "@/lib/fees";
import { deriveFees, deriveInvitations, floor500, type CampaignSettings } from "./campaign";
import { MAX_INVITATIONS, asText, isBlank, norm, parseBool, parseCount, parseRate, primitive, readSheet, type Field, type ParsedCreator, type ParseResult, type RosterError, type RosterErrorCode } from "./parse";

/**
 * Reads a very basic creator sheet: names and emails are enough. Fees, invite ids, dates and deliverables are optional extras;
 * whatever is missing comes from the campaign settings. The first sheet is used if none is called "Creators".
 */
const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i;

const FIELDS: Field[] = [
  { key: "name", required: true, aliases: ["name", "creatorname", "influencername", "influencer", "creator", "fullname"] },
  { key: "email", required: true, aliases: ["email", "emailaddress", "creatoremail", "emailid", "mail", "contactemail"] },
  { key: "creator_id", required: false, aliases: ["creatorid", "id", "code"] },
  { key: "niche", required: false, aliases: ["niche", "category", "vertical", "sector"] },
  { key: "platform", required: false, aliases: ["platform", "channel", "socialplatform"] },
  { key: "followers", required: false, aliases: ["followers", "followercount", "subscribers"] },
  { key: "engagement_rate", required: false, aliases: ["engagementrate", "engagement", "engagementpercent", "er"] },
  { key: "avg_reel_views", required: false, aliases: ["avgreelviews", "averagereelviews", "avgviews", "reelviews"] },
  { key: "standard_fee", required: false, aliases: ["standardfee", "standardrate", "basefee"] },
  // What the creator charges. Many words for it: rate, fee, price, charges per reel, quote...
  { key: "quoted_fee", required: false, aliases: ["rate", "fee", "price", "ask", "charge", "charges", "quote", "quoted", "quotedfee", "rateperreel", "feeperreel", "chargeperreel", "chargesperreel", "priceperreel", "budgetperreel", "cost", "costperreel", "amount"] },
  { key: "max_fee", required: false, aliases: ["maxfee", "maximumfee", "maxbudget", "approvedmax", "ceiling", "cap"] },
  { key: "do_not_contact", required: false, aliases: ["donotcontact", "dnc", "optout", "optedout"] },
];

const CREATOR_SHEETS = ["creators", "creator", "creatorlist", "roster", "influencers", "influencer", "influencerlist"];

export async function parseBasicRoster(buffer: Buffer | ArrayBuffer | Uint8Array, settings: CampaignSettings, creatorInbox?: string): Promise<ParseResult> {
  const errors: RosterError[] = [];
  const e = (code: RosterErrorCode, sheet: string, row: number | null, message: string) => errors.push({ code, sheet, row, message });
  const fail = (): ParseResult => ({ ok: false, errors, managerEmails: [settings.managerEmail] });

  const bytes = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : buffer;
  if (!bytes || bytes.byteLength === 0) {
    e("UNREADABLE_FILE", "Workbook", null, "The uploaded file is empty.");
    return fail();
  }
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer);
  } catch {
    e("UNREADABLE_FILE", "Workbook", null, "The file could not be read as an Excel (.xlsx) file. Please upload it saved as .xlsx.");
    return fail();
  }
  const ws = wb.worksheets.find((w) => CREATOR_SHEETS.includes(norm(w.name))) ?? wb.worksheets.find((w) => w.rowCount > 0);
  if (!ws) {
    e("MISSING_SHEET", "Workbook", null, "The workbook has no sheet with creators in it.");
    return fail();
  }
  const sheet = readSheet(ws, "Creators", FIELDS, errors);
  if (!sheet) return fail();

  const creators: ParsedCreator[] = [];
  const idsSeen = new Map<string, number>();
  let autoId = 0;
  const emailsSeen = new Map<string, number>();

  for (const { row, get } of sheet.rows) {
    let ok = true;
    const bad = (code: RosterErrorCode, msg: string) => {
      e(code, "Creators", row, `Creators, row ${row}: ${msg}`);
      ok = false;
    };
    const name = asText(get("name"));
    const email = asText(get("email")).toLowerCase();
    // Ids the sheet does not give are numbered by us, one per row, so a bad row can never cause a clash.
    const given = asText(get("creator_id"));
    const id = given || `C${String(++autoId).padStart(3, "0")}`;

    if (!name) bad("MISSING_FIELD", "name is missing.");
    if (!email) bad("MISSING_CREATOR_EMAIL", `${name || "this creator"} has no email address.`);
    else if (!EMAIL_RE.test(email)) bad("INVALID_CREATOR_EMAIL", `email "${email}" is not a valid email address.`);
    else if (emailsSeen.has(email)) bad("DUPLICATE_CREATOR_ID", `the email ${email} appears more than once (first in row ${emailsSeen.get(email)}).`);
    else emailsSeen.set(email, row);
    if (given && idsSeen.has(given)) bad("DUPLICATE_CREATOR_ID", `creator id "${given}" is used more than once (first in row ${idsSeen.get(given)}).`);
    else if (given) idsSeen.set(given, row);

    const fee = (key: "standard_fee" | "max_fee") => {
      const cell = get(key);
      if (isBlank(cell)) return 0;
      const f = parseFeeCell(primitive(cell));
      if (f.ok) return f.value;
      bad(f.reason === "negative" ? "NEGATIVE_FEE" : "INVALID_FEE", `${key} "${f.raw}" is not a whole rupee amount (e.g. 10000).`);
      return 0;
    };
    const standardFee = fee("standard_fee");
    const maxFee = fee("max_fee");
    let quotedFee: number | null = null;
    const quoteCell = get("quoted_fee");
    if (!isBlank(quoteCell)) {
      const q = parseFeeCell(primitive(quoteCell));
      if (q.ok) quotedFee = q.value;
      else bad(q.reason === "negative" ? "NEGATIVE_FEE" : "INVALID_FEE", `what they charge ("${q.raw}") is not a whole rupee amount (e.g. 10000).`);
    }

    if (ok) {
      creators.push({
        creatorId: id,
        name,
        email,
        niche: asText(get("niche")) || null,
        platform: asText(get("platform")) || null,
        followers: parseCount(get("followers")),
        engagementRate: parseRate(get("engagement_rate")),
        avgReelViews: parseCount(get("avg_reel_views")),
        quotedFee,
        standardFee,
        maxFee,
        doNotContact: parseBool(get("do_not_contact")),
        row,
      });
    }
  }

  if (sheet.rows.length === 0) e("EMPTY_CREATORS", "Creators", null, "Creators: the sheet has no creators in it.");
  if (sheet.rows.length > MAX_INVITATIONS) e("TOO_MANY_INVITATIONS", "Creators", null, `The file has ${sheet.rows.length} creators; the limit is ${MAX_INVITATIONS} per upload.`);
  if (errors.length) return fail();

  // The manager's email is for notes about the campaign. A creator must never receive it.
  const clash = creators.find((c) => (creatorInbox || c.email) === settings.managerEmail);
  if (clash) {
    e("MANAGER_IS_CREATOR", "Campaign", null, `Your email (${settings.managerEmail}) is also in the creators sheet (${clash.name}). Please use a different email for yourself, so a creator never receives your notes.`);
    return fail();
  }

  // The budget has to be able to pay everyone something sensible.
  if (!settings.maxPerCreator && floor500(settings.budget / creators.length) * creators.length > settings.budget) {
    e("INVALID_BUDGET", "Campaign", null, `The budget of ₹${settings.budget.toLocaleString("en-IN")} is too small for ${creators.length} creators. Raise the budget or reach out to fewer creators.`);
    return fail();
  }

  const fees = deriveFees(creators, settings);
  creators.forEach((c, i) => {
    c.standardFee = fees[i].standard;
    c.maxFee = fees[i].max;
    if (c.standardFee > c.maxFee) e("FEE_ORDER", "Creators", c.row, `Creators, row ${c.row}: the standard fee is higher than the maximum fee.`);
  });
  if (errors.length) return fail();

  return { ok: true, creators, invitations: deriveInvitations(creators, settings), managerEmails: [settings.managerEmail] };
}
