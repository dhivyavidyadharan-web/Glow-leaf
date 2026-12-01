import { and, eq, isNotNull } from "drizzle-orm";
import type { Db } from "@/lib/db";
import { invitations, messages } from "@/lib/db/schema";

/**
 * Learning from the email replies. Every outbound email is sent in one of a few drafting styles. We record which style went out, whether the
 * creator replied afterwards, and whether the conversation ended in a deal. The agent then leans toward the styles that work, while still
 * trying the others now and then. Styles only change how the email is worded, never a fee, a limit or a rule.
 */
export const STYLES: Record<string, string[]> = {
  invite: ["warm", "value", "story"],
  restate_fee: ["plain", "value", "scope"],
  counter_max: ["plain", "value", "scope", "deadline"],
  reminder: ["gentle", "deadline"],
};

export const STYLE_LABEL: Record<string, string> = {
  "invite:warm": "Warm welcome, then the invitation",
  "invite:value": "Opening that leads with why we picked you",
  "invite:story": "Opening that leads with the brand and product",
  "restate_fee:plain": "Plain fee confirmation",
  "restate_fee:value": "Compliment, then confirm the fee",
  "restate_fee:scope": "Confirm the fee and offer flexibility on deliverables",
  "counter_max:plain": "Straight best offer",
  "counter_max:value": "Best offer, with why we want you",
  "counter_max:scope": "Best offer, flexible on deliverables",
  "counter_max:deadline": "Best offer, with the go-live timeline",
  "reminder:gentle": "Gentle reminder",
  "reminder:deadline": "Reminder with the timeline",
};

export type StyleStats = Record<string, { sent: number; replied: number; won: number }>;

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** Smoothed deal rate, so one lucky email does not look like a winner. */
const score = (x?: { sent: number; replied: number; won: number }) => (x ? (x.won + 1) / (x.sent + 2) + (x.replied / Math.max(1, x.sent)) * 0.05 : 0.5);

export const MIN_TRIES = 3;

/**
 * Pick the drafting style for one email. Until each style has been tried a few times it rotates through them (so there is something to learn
 * from). After that it mostly uses the best one and still explores about one time in six. Deterministic for a given seed.
 */
export function chooseStyle(kind: string, seed: string, stats: StyleStats): string {
  const styles = STYLES[kind];
  if (!styles) return "";
  const h = hash(seed);
  const untried = styles.filter((s) => (stats[`${kind}:${s}`]?.sent ?? 0) < MIN_TRIES);
  if (untried.length) return untried[h % untried.length];
  if (h % 6 === 0) return styles[(h >>> 3) % styles.length];
  return [...styles].sort((a, b) => score(stats[`${kind}:${b}`]) - score(stats[`${kind}:${a}`]))[0];
}

/** Reads every outbound email that was tagged with a style and works out replies and deals. */
export async function getTacticStats(db: Db): Promise<StyleStats> {
  const outs = await db
    .select({ runId: messages.runId, inv: messages.invitationId, tactic: messages.tactic, at: messages.createdAt })
    .from(messages)
    .where(and(eq(messages.direction, "out"), isNotNull(messages.tactic)));
  if (!outs.length) return {};
  const ins = await db.select({ runId: messages.runId, inv: messages.invitationId, at: messages.createdAt }).from(messages).where(eq(messages.direction, "in"));
  const states = await db.select({ runId: invitations.runId, id: invitations.id, state: invitations.state }).from(invitations);
  const state = new Map(states.map((s) => [`${s.runId}:${s.id}`, s.state]));
  const stats: StyleStats = {};
  for (const o of outs) {
    const key = o.tactic!;
    const s = (stats[key] ??= { sent: 0, replied: 0, won: 0 });
    s.sent++;
    if (ins.some((i) => i.runId === o.runId && i.inv === o.inv && i.at.getTime() > o.at.getTime())) s.replied++;
    if (state.get(`${o.runId}:${o.inv}`) === "CONFIRMED") s.won++;
  }
  return stats;
}

export type TacticRow = { key: string; kind: string; style: string; label: string; sent: number; replyRate: number; dealRate: number; best: boolean };

/** A plain table for the dashboard: what we tried, and what worked. */
export function summariseTactics(stats: StyleStats): TacticRow[] {
  const rows: TacticRow[] = [];
  for (const [key, s] of Object.entries(stats)) {
    const [kind, style] = key.split(":");
    rows.push({ key, kind, style, label: STYLE_LABEL[key] ?? key, sent: s.sent, replyRate: Math.round((s.replied / Math.max(1, s.sent)) * 100), dealRate: Math.round((s.won / Math.max(1, s.sent)) * 100), best: false });
  }
  for (const kind of Object.keys(STYLES)) {
    const ofKind = rows.filter((r) => r.kind === kind && r.sent >= MIN_TRIES);
    if (ofKind.length >= 2) {
      const top = [...ofKind].sort((a, b) => score(stats[b.key]) - score(stats[a.key]))[0];
      top.best = true;
    }
  }
  return rows.sort((a, b) => a.kind.localeCompare(b.kind) || b.dealRate - a.dealRate);
}
