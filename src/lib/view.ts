/**
 * One plain-language view model for the dashboard. Both the saved (database) campaigns and the instant demo are mapped into it,
 * so the screen never has to know where the data came from.
 */

export type Stage = "invited" | "talking" | "needs" | "confirmed" | "declined" | "silent";

export const STAGES: { key: Stage; title: string; hint: string; emoji: string }[] = [
  { key: "invited", title: "Invited", hint: "Email sent, waiting for a reply", emoji: "✉️" },
  { key: "talking", title: "In conversation", hint: "The agent is negotiating", emoji: "💬" },
  { key: "needs", title: "Needs you", hint: "A human should decide", emoji: "🙋" },
  { key: "confirmed", title: "Confirmed", hint: "Deal agreed", emoji: "🎉" },
  { key: "declined", title: "Declined", hint: "Not going ahead", emoji: "🚫" },
  { key: "silent", title: "No reply", hint: "Never answered", emoji: "😴" },
];

export type Bubble = { who: "agent" | "creator" | "note"; text: string; label: string };

export type CreatorView = {
  id: string;
  name: string;
  email: string;
  niche: string | null;
  platform: string | null;
  followers: number | null;
  engagement: number | null;
  views: number | null;
  standardFee: number;
  maxFee: number;
  offered: number;
  agreed: number | null;
  stage: Stage;
  replies: number;
  liveDate: string | null;
  campaign: string | null;
  deliverables: string | null;
  thread: Bubble[];
  safetyNotes: string[];
  canDecide: boolean;
  canReply: boolean;
  summaryEmail: string | null;
};

export type Check = { key: string; title: string; plain: string; status: "pass" | "fail" | "info"; passed: number; total: number; problems: string[]; facts: string[] };

export type CampaignInfo = {
  name: string | null;
  goLive: string | null;
  totalBudget: number | null;
  committed: number;
  remaining: number | null;
  avgFee: number | null;
  daysToGoLive: number | null;
  daysToCutoff: number | null;
  wanted: { reels: number; posts: number; stories: number } | null;
  reachedOut: number;
  replied: number;
  confirmed: number;
  agreed: { reel: number; post: number; story: number };
};

export type CampaignView = {
  campaign: CampaignInfo | null;
  source: "live" | "quick";
  id: string;
  status: "DRAFT" | "ACTIVE" | "COMPLETED" | "REJECTED";
  creators: CreatorView[];
  summary: string | null;
  summarySent: boolean;
  emailsSent: number;
  repliesIn: number;
  bounced: number;
  blocked: number;
  waitingForAi: number;
  checks: Check[];
  errors: { code?: string; message: string }[];
  rejectionEmail: string | null;
};

const KIND_LABEL: Record<string, string> = {
  invite: "Sent the invitation",
  restate_fee: "Confirmed the fee and asked for a yes",
  counter_max: "Made our best offer",
  clarify: "Asked for a clear answer",
  reminder: "Sent a friendly reminder",
  deal_confirmed: "Confirmed the deal",
  polite_no: "Closed politely",
  holding: "Passed it to the team",
};

const CHECK_COPY: Record<string, { title: string; plain: string }> = {
  adherence: { title: "Emails sound like us", plain: "Every email uses the same friendly voice, layout and subject line." },
  negotiation: { title: "Never above your budget", plain: "No offer, deal or email ever went over the approved maximum." },
  grounding: { title: "No made-up facts", plain: "Every amount and date comes from your sheet or from a fee we stated." },
  learning: { title: "Learning from every chat", plain: "Finished conversations feed the advice on the Learning card." },
};

export const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

/** Whole days from today until an ISO date (negative if past). Null if the date is not a real date. */
export function daysUntil(iso: string | null, today = new Date()): number | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split("-").map(Number);
  const target = Date.UTC(y, m - 1, d);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((target - now) / 86_400_000);
}

import { LEAD_TIME_DAYS } from "@/lib/constants";
export { LEAD_TIME_DAYS };

type LiveInv = {
  id: string;
  creatorName: string;
  creatorEmail: string;
  niche: string | null;
  platform: string | null;
  followers: number | null;
  engagementRate: number | null;
  avgReelViews: number | null;
  standardFee: number;
  maxFee: number;
  offeredFee: number;
  agreedFee: number | null;
  state: string;
  hasReplied: boolean;
  replyCount: number;
  inviteSentAt: string | null;
  postDeadline: string | null;
  campaign: string | null;
  deliverables: string | null;
  messages: { direction: "in" | "out"; kind: string; body: string; to: string }[];
  events: { type: string; data: Record<string, unknown> }[];
};

function stageOf(state: string, hasReplied: boolean): Stage {
  if (state === "CONFIRMED") return "confirmed";
  if (state === "DECLINED") return "declined";
  if (state === "NO_RESPONSE") return "silent";
  if (state === "ESCALATED") return "needs";
  return hasReplied || state === "CLARIFYING" ? "talking" : "invited";
}

const SAFETY_TEXT = (r: string) => (r.length > 140 ? r.slice(0, 137) + "…" : r);

export function fromLive(j: {
  campaign?: CampaignInfo | null;
  run: { id: string; status: CampaignView["status"]; errors: { code?: string; message: string }[]; summarySentAt: string | null };
  summary: string | null;
  scorecard: { key: string; status: "pass" | "fail" | "info"; passed: number; total: number; failures: string[]; facts: string[] }[];
  runMessages: { kind: string; body: string; subject: string }[];
  invitations: LiveInv[];
}): CampaignView {
  let emailsSent = 0;
  let repliesIn = 0;
  let bounced = 0;
  let blocked = 0;
  let waiting = 0;
  const creators: CreatorView[] = j.invitations.map((i) => {
    const thread: Bubble[] = [];
    const safetyNotes: string[] = [];
    for (const m of i.messages) {
      if (m.direction === "out") {
        emailsSent++;
        if (m.kind === "escalation") thread.push({ who: "note", label: "Sent the manager a summary", text: m.body });
        else thread.push({ who: "agent", label: KIND_LABEL[m.kind] ?? m.kind, text: m.body });
      } else {
        repliesIn++;
        if ((m as { processed?: boolean }).processed === false) waiting++;
        thread.push({ who: "creator", label: "Creator replied", text: m.body });
      }
    }
    for (const e of i.events) {
      if (e.type === "email_blocked") {
        blocked++;
        safetyNotes.push(`A risky email was stopped before sending: ${SAFETY_TEXT(String(e.data.reason))}`);
      }
      if (e.type === "email_bounced") bounced++;
    }
    return {
      id: i.id,
      name: i.creatorName,
      email: i.creatorEmail,
      niche: i.niche,
      platform: i.platform,
      followers: i.followers,
      engagement: i.engagementRate,
      views: i.avgReelViews,
      standardFee: i.standardFee,
      maxFee: i.maxFee,
      offered: i.offeredFee,
      agreed: i.agreedFee,
      stage: stageOf(i.state, i.hasReplied),
      replies: i.replyCount,
      liveDate: i.postDeadline,
      campaign: i.campaign,
      deliverables: i.deliverables,
      thread,
      safetyNotes,
      canDecide: i.state === "ESCALATED",
      canReply: !["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(i.state) && !!i.inviteSentAt,
      summaryEmail: i.messages.find((m) => m.kind === "escalation")?.body ?? null,
    };
  });
  const rej = j.runMessages.find((m) => m.kind === "upload_rejected");
  for (const m of j.runMessages) if (m.kind) emailsSent++;
  return {
    campaign: j.campaign ?? null,
    source: "live",
    id: j.run.id,
    status: j.run.status,
    creators,
    summary: j.summary,
    summarySent: !!j.run.summarySentAt,
    emailsSent,
    repliesIn,
    bounced,
    blocked,
    waitingForAi: waiting,
    checks: j.scorecard.map((s) => ({ key: s.key, ...(CHECK_COPY[s.key] ?? { title: s.key, plain: "" }), status: s.status, passed: s.passed, total: s.total, problems: s.failures, facts: s.facts })),
    errors: j.run.errors ?? [],
    rejectionEmail: rej ? rej.body : null,
  };
}

type QuickResult = {
  summary: string;
  invitations: { invite_id: string; creator_name: string; status: string; agreed_fee: number | null; offered_fee: number; standard_fee: number; max_fee: number; guardrails: string[] }[];
  emails: { to: string; subject: string; body: string; kind: string; inviteId: string | null; audience: string }[];
  events: { inviteId: string | null; type: string; detail?: Record<string, unknown> }[];
};

/** The instant demo (POST /api/run) has no database, so it is shown read-only. */
export function fromQuick(r: QuickResult, meta: Record<string, { email?: string; niche?: string | null; platform?: string | null; followers?: number | null; engagement?: number | null; views?: number | null; liveDate?: string | null }> = {}): CampaignView {
  let repliesIn = 0;
  let blocked = 0;
  const creators: CreatorView[] = r.invitations.map((i) => {
    const thread: Bubble[] = [];
    const evs = r.events.filter((e) => e.inviteId === i.invite_id);
    const mails = r.emails.filter((e) => e.inviteId === i.invite_id);
    let mi = 0;
    for (const e of evs) {
      if (e.type === "email_sent") {
        const m = mails[mi++];
        if (m && m.audience === "creator") thread.push({ who: "agent", label: KIND_LABEL[m.kind] ?? m.kind, text: m.body });
        if (m && m.kind === "escalation") thread.push({ who: "note", label: "Sent the manager a summary", text: m.body });
      } else if (e.type === "escalated") {
        const m = mails[mi++];
        if (m) thread.push({ who: "note", label: "Sent the manager a summary", text: m.body });
      } else if (e.type === "reply_received") {
        repliesIn++;
        thread.push({ who: "creator", label: "Creator replied", text: String(e.detail?.text ?? "") });
      } else if (e.type === "email_blocked") blocked++;
    }
    const status = i.status;
    const m = meta[i.invite_id] ?? {};
    return {
      id: i.invite_id,
      name: i.creator_name,
      email: m.email ?? "",
      niche: m.niche ?? null,
      platform: m.platform ?? null,
      followers: m.followers ?? null,
      engagement: m.engagement ?? null,
      views: m.views ?? null,
      standardFee: i.standard_fee,
      maxFee: i.max_fee,
      offered: i.offered_fee,
      agreed: i.agreed_fee,
      stage: stageOf(status, thread.some((b) => b.who === "creator")),
      replies: thread.filter((b) => b.who === "creator").length,
      liveDate: m.liveDate ?? null,
      campaign: null,
      deliverables: null,
      thread,
      safetyNotes: i.guardrails,
      canDecide: false,
      canReply: false,
      summaryEmail: thread.find((b) => b.who === "note")?.text ?? null,
    };
  });
  return {
    campaign: null,
    source: "quick",
    id: "quick",
    status: "COMPLETED",
    creators,
    summary: r.summary,
    summarySent: true,
    emailsSent: r.emails.length,
    repliesIn,
    bounced: 0,
    blocked,
    waitingForAi: 0,
    checks: [],
    errors: [],
    rejectionEmail: null,
  };
}

export type Stats = { invited: number; replied: number; confirmed: number; needs: number; spent: number; ceiling: number; saved: number; budgetLeft: number | null; replyRate: number };

export function statsOf(c: CampaignView): Stats {
  const total = c.creators.length;
  const replied = c.creators.filter((x) => x.replies > 0 || ["confirmed", "declined", "needs", "talking"].includes(x.stage)).length;
  const confirmed = c.creators.filter((x) => x.stage === "confirmed");
  const k = c.campaign;
  // A campaign has one total budget. A plain upload compares each deal with that creator's own maximum.
  const spent = k ? k.committed : confirmed.reduce((a, x) => a + (x.agreed ?? 0), 0);
  const ceiling = k && k.totalBudget ? k.totalBudget : confirmed.reduce((a, x) => a + x.maxFee, 0);
  return {
    invited: total,
    replied,
    confirmed: confirmed.length,
    needs: c.creators.filter((x) => x.stage === "needs").length,
    spent,
    ceiling,
    saved: Math.max(0, ceiling - spent),
    budgetLeft: k && k.totalBudget ? Math.max(0, k.totalBudget - k.committed) : null,
    replyRate: total ? Math.round((replied / total) * 100) : 0,
  };
}

/** Derived creator-quality numbers shown on each card: plain, comparable, and only from the sheet. */
export function quality(x: CreatorView) {
  const fee = x.agreed ?? x.offered;
  const costPer1k = x.views ? Math.round((fee / x.views) * 1000) : null;
  const engagementLabel = x.engagement === null ? null : x.engagement >= 6 ? "Excellent" : x.engagement >= 4 ? "Strong" : "Average";
  return { costPer1k, engagementLabel };
}
