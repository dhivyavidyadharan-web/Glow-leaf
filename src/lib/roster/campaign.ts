import { LEAD_TIME_DAYS } from "@/lib/constants";
import { pkgText, type Package } from "@/lib/machine/package";
import { parseFeeCell } from "@/lib/fees";
import { parseDate, type ParsedCreator, type ParsedInvitation, type ParseResult, type RosterError, type RosterErrorCode } from "./parse";

/**
 * Campaign-level setup. The manager tells the system about the campaign in the dashboard and uploads a very basic sheet
 * (names and emails). Everything else (fees, invite ids, dates, deliverables) comes from the campaign settings.
 */
export type CampaignSettings = {
  name: string;
  /** ISO date the campaign goes live. */
  goLive: string;
  /** When talks must stop: go-live minus the lead time. */
  cutoffAt: Date;
  /** Total budget for the whole campaign. */
  budget: number;
  /** The most any one creator can be paid (defaults to an equal share of the budget). */
  maxPerCreator: number | null;
  deliverables: Package;
  /** The manager's email. Only used when a person has to step in. Never a creator's address. */
  managerEmail: string;
  /** One or two lines about the product, used in the invitation. */
  about: string | null;
};

const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i;

const pick = (o: Record<string, unknown>, ...keys: string[]) => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null && o[k] !== "") return o[k];
  return undefined;
};
const count = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(20, Math.floor(n)) : 0;
};

export function parseCampaignSettings(raw: Record<string, unknown>, now: Date = new Date()): { ok: true; settings: CampaignSettings } | { ok: false; errors: RosterError[] } {
  const errors: RosterError[] = [];
  const bad = (code: RosterErrorCode, message: string) =>
    errors.push({ code, sheet: "Campaign", row: null, message });

  const name = String(pick(raw, "name", "campaignName", "campaign_name") ?? "").trim() || "Campaign";

  const goLive = parseDate(pick(raw, "goLive", "go_live", "liveDate", "live_date") as never);
  let cutoffAt = new Date(0);
  if (!goLive) bad("INVALID_GO_LIVE", "Please give the date the campaign goes live (for example 2027-01-20).");
  else {
    const [y, m, d] = goLive.split("-").map(Number);
    cutoffAt = new Date(Date.UTC(y, m - 1, d - LEAD_TIME_DAYS));
    if (cutoffAt.getTime() <= now.getTime()) {
      const days = Math.round((Date.UTC(y, m - 1, d) - now.getTime()) / 86_400_000);
      bad("WINDOW_CLOSED", `The campaign goes live in ${Math.max(0, days)} day${days === 1 ? "" : "s"}. Creators need ${LEAD_TIME_DAYS} days to make and approve content, so it is too late to reach out.`);
    }
  }

  const budgetRaw = pick(raw, "budget", "totalBudget", "total_budget");
  const b = budgetRaw === undefined ? null : parseFeeCell(typeof budgetRaw === "number" ? budgetRaw : String(budgetRaw));
  if (!b || !b.ok) bad("INVALID_BUDGET", "Please give the campaign budget in rupees (a whole number more than 0).");

  const mpcRaw = pick(raw, "maxPerCreator", "max_per_creator");
  let maxPerCreator: number | null = null;
  if (mpcRaw !== undefined) {
    const m = parseFeeCell(typeof mpcRaw === "number" ? mpcRaw : String(mpcRaw));
    if (!m.ok) bad("INVALID_BUDGET", "The most to pay one creator must be a whole number of rupees more than 0.");
    else maxPerCreator = m.value;
  }

  let deliverables: Package = { reels: count(pick(raw, "reels", "reel")), posts: count(pick(raw, "posts", "post", "staticPosts")), stories: count(pick(raw, "stories", "story")) };
  const nothingGiven = pick(raw, "reels", "reel", "posts", "post", "staticPosts", "stories", "story") === undefined;
  if (nothingGiven) deliverables = { reels: 1, posts: 0, stories: 0 };
  if (!deliverables.reels && !deliverables.posts && !deliverables.stories) bad("NO_DELIVERABLES", "Please choose what you want from each creator (a reel, a static post or stories).");

  const managerEmail = String(pick(raw, "managerEmail", "manager_email", "email") ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(managerEmail)) bad("MISSING_MANAGER_EMAIL", "Please give your email address so the agent can send you the summary.");

  const about = String(pick(raw, "about", "product", "productBlurb", "product_blurb", "description") ?? "").replace(/\s+/g, " ").trim();
  if (about.length > 500) bad("INVALID_ABOUT", "The product description is too long. Please keep it to a line or two (500 characters at most).");
  // The description goes straight into an email, so it must not smuggle in prices: the agent alone speaks about money.
  else if (/₹|\brs\.?\s*\d|\binr\b|\b\d{4,}\b/i.test(about)) bad("INVALID_ABOUT", "Please describe the product without prices or long numbers. The agent handles everything about money.");

  if (errors.length || !goLive || !b || !b.ok) return { ok: false, errors };
  return { ok: true, settings: { name, goLive, cutoffAt, budget: b.value, maxPerCreator, deliverables, managerEmail, about: about || null } };
}

/** Whole rupees, rounded down to a clean multiple of 500 (never below 500). */
export const floor500 = (n: number) => Math.max(500, Math.floor(n / 500) * 500);
export const round500 = (n: number) => Math.max(500, Math.round(n / 500) * 500);

/**
 * Works out each creator's opening offer and maximum.
 * - The most one creator can get is an equal share of the campaign budget, unless the manager set a cap.
 * - If the sheet says what the creator charges, that is where we negotiate from: we never pay more than they ask (or the cap, if lower),
 *   and open at 75% of that.
 * - With no charge in the sheet, the opening offer is 70% of the cap.
 * - Explicit standard and maximum fees in the sheet always win.
 */
export function deriveFees(creators: ParsedCreator[], settings: CampaignSettings): { standard: number; max: number }[] {
  const cap = settings.maxPerCreator ?? floor500(settings.budget / Math.max(1, creators.length));
  return creators.map((c) => {
    const hasStd = c.standardFee > 0;
    const hasMax = c.maxFee > 0;
    if (hasStd && hasMax) return { standard: c.standardFee, max: c.maxFee };
    if (!hasStd && !hasMax && c.quotedFee) {
      const max = Math.min(c.quotedFee, cap);
      return { standard: Math.min(max, round500(max * 0.75)), max };
    }
    if (hasStd) return { standard: c.standardFee, max: Math.max(c.standardFee, cap >= c.standardFee ? cap : round500(c.standardFee * 1.3)) };
    if (hasMax) return { standard: Math.min(c.maxFee, round500(c.maxFee * 0.7)), max: c.maxFee };
    const max = cap;
    return { standard: Math.min(max, round500(max * 0.7)), max };
  });
}

/** Invitations are not in a basic sheet: one per creator, with the campaign's details. */
export function deriveInvitations(creators: ParsedCreator[], settings: CampaignSettings): ParsedInvitation[] {
  return creators.map((c, i) => ({
    inviteId: `INV-${String(i + 1).padStart(3, "0")}`,
    creatorId: c.creatorId,
    campaign: settings.name,
    deliverables: pkgText(settings.deliverables),
    postDeadline: settings.goLive,
    managerEmail: settings.managerEmail,
    about: settings.about,
    row: c.row,
  }));
}

export type { ParseResult };
