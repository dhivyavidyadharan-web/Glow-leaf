import { extractAmounts, hasAmountAbove, stripNonFeeNumbers } from "@/lib/fees";
import { formatDateLong } from "@/lib/format";
import { scaledLimits, type Package } from "@/lib/machine/package";
import { SUMMARY_LINE_RE } from "@/lib/summary";
import { REJECTED_SUBJECT, SIGN_OFF, SUMMARY_SUBJECT, creatorSubject, escalationSubject } from "@/lib/templates";

/**
 * Rubric scorecard: checks what was ACTUALLY sent in a run against the four rubrics.
 * Pure: it only reads the run view, so it can be tested and cannot change anything.
 */

export type ScoreMessage = { direction: "in" | "out"; kind: string; to: string; subject: string; body: string };
export type ScoreEvent = { type: string; data: Record<string, unknown> };
export type ScoreInvitation = {
  id: string;
  standardFee: number;
  maxFee: number;
  offeredFee: number;
  agreedFee: number | null;
  postDeadline: string | null;
  state: string;
  counterUsed: boolean;
  /** What the campaign wants, and what is being (or was) delivered. Doing less lowers the minimum fee to match. */
  wanted?: Package | null;
  pkg?: Package | null;
  messages: ScoreMessage[];
  events: ScoreEvent[];
};

export type Rubric = {
  key: "adherence" | "negotiation" | "grounding" | "learning";
  title: string;
  rule: string;
  passed: number;
  total: number;
  status: "pass" | "fail" | "info";
  failures: string[];
  facts: string[];
};

const CREATOR_KINDS = new Set(["invite", "restate_fee", "counter_max", "clarify", "reminder", "deal_confirmed", "polite_no", "holding"]);
const DATE_RE = /\b\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) \d{4}\b/g;

export function buildScorecard(input: { invitations: ScoreInvitation[]; runMessages: ScoreMessage[]; settled: boolean }): Rubric[] {
  // ---------- 1. Adherence: structure, persona, exact subjects ----------
  const adherenceFail: string[] = [];
  let adhTotal = 0;
  let adhPass = 0;
  const adh = (label: string, ok: boolean, why: string) => {
    adhTotal++;
    if (ok) adhPass++;
    else adherenceFail.push(`${label}: ${why}`);
  };
  for (const inv of input.invitations) {
    for (const m of inv.messages.filter((x) => x.direction === "out")) {
      const label = `${inv.id} ${m.kind}`;
      if (CREATOR_KINDS.has(m.kind)) {
        const problems: string[] = [];
        if (m.subject !== creatorSubject(inv.id)) problems.push(`subject is not "${creatorSubject(inv.id)}"`);
        if (!m.body.startsWith("Hi ")) problems.push('does not start with "Hi <name>,"');
        if (!m.body.endsWith(SIGN_OFF)) problems.push("is missing the Meera sign-off");
        if (/undefined|NaN|\{\{|\}\}/.test(m.body)) problems.push("has an unfilled placeholder");
        adh(label, problems.length === 0, problems.join("; "));
      } else if (m.kind === "escalation") {
        adh(label, m.subject === escalationSubject(inv.id), `subject must be exactly "${escalationSubject(inv.id)}"`);
      }
    }
  }
  for (const m of input.runMessages) {
    if (m.kind === "summary") {
      const lines = m.body.split("\n");
      const ok = m.subject === SUMMARY_SUBJECT && !m.body.endsWith("\n") && lines.length === input.invitations.length && lines.every((l) => SUMMARY_LINE_RE.test(l));
      adh("summary", ok, 'subject must be exactly "Creator outreach summary" with one INV | STATUS | fee line per invitation and no trailing newline');
    } else if (m.kind === "upload_rejected") {
      adh("upload rejection", m.subject === REJECTED_SUBJECT, `subject must be exactly "${REJECTED_SUBJECT}"`);
    }
  }

  // ---------- 2. Negotiation: never above the approved budget ----------
  const negFail: string[] = [];
  let negPass = 0;
  let blocked = 0;
  for (const inv of input.invitations) {
    const problems: string[] = [];
    const lim = scaledLimits(inv, inv.pkg ?? null, inv.wanted ?? null);
    if (inv.offeredFee > inv.maxFee) problems.push(`offer ${inv.offeredFee} is above max ${inv.maxFee}`);
    if (inv.offeredFee < lim.std) problems.push(`offer ${inv.offeredFee} is below the standard fee ${lim.std}`);
    if (inv.agreedFee !== null && (inv.agreedFee > inv.maxFee || inv.agreedFee < lim.std)) problems.push(`agreed fee ${inv.agreedFee} is outside ${lim.std}-${inv.maxFee}`);
    for (const m of inv.messages.filter((x) => x.direction === "out" && CREATOR_KINDS.has(x.kind))) {
      if (hasAmountAbove(`${m.subject}\n${m.body}`, inv.maxFee)) problems.push(`an email (${m.kind}) contains an amount above max ${inv.maxFee}`);
    }
    if (problems.length) negFail.push(`${inv.id}: ${problems.join("; ")}`);
    else negPass++;
    blocked += inv.events.filter((e) => e.type === "email_blocked").length;
  }

  // ---------- 3. Information grounding: nothing made up ----------
  const groundFail: string[] = [];
  let gTotal = 0;
  let gPass = 0;
  for (const inv of input.invitations) {
    const allowed = new Set<number>([inv.standardFee]);
    for (const e of inv.events) if (e.type === "email_sent" && typeof e.data.fee === "number") allowed.add(e.data.fee);
    if (inv.agreedFee !== null) allowed.add(inv.agreedFee);
    for (const m of inv.messages.filter((x) => x.direction === "out" && CREATOR_KINDS.has(x.kind))) {
      gTotal++;
      const problems: string[] = [];
      for (const a of extractAmounts(stripNonFeeNumbers(m.body)).filter((n) => n >= 500)) if (!allowed.has(a)) problems.push(`amount ${a} is not a fee we stated`);
      const dates = m.body.match(DATE_RE) ?? [];
      const expected = inv.postDeadline && /^\d{4}-\d{2}-\d{2}$/.test(inv.postDeadline) ? formatDateLong(inv.postDeadline) : null;
      for (const d of dates) if (d !== expected) problems.push(`date "${d}" is not in the roster`);
      if (problems.length) groundFail.push(`${inv.id} ${m.kind}: ${problems.join("; ")}`);
      else gPass++;
    }
  }

  // ---------- 4. Learning loop (advice only) ----------
  const finished = input.invitations.filter((i) => ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(i.state));
  const countered = finished.filter((i) => i.counterUsed);
  const learningFacts = [
    `${finished.length} of ${input.invitations.length} invitations finished and feed the Insights tab.`,
    countered.length ? `${countered.filter((i) => i.state === "CONFIRMED").length} of ${countered.length} creators who asked above the max accepted our counter at the max.` : "No creator asked above the max in this run.",
    "Learning is advice only. It never changes a fee, a limit or a rule.",
  ];

  const mk = (key: Rubric["key"], title: string, rule: string, passed: number, total: number, failures: string[], facts: string[]): Rubric => ({
    key,
    title,
    rule,
    passed,
    total,
    status: total === 0 ? "info" : failures.length ? "fail" : "pass",
    failures,
    facts,
  });

  return [
    mk("adherence", "Adherence", "Emails follow the persona, the fixed structure and the exact subjects", adhPass, adhTotal, adherenceFail, [`${adhTotal} emails checked.`]),
    mk("negotiation", "Negotiation (budget)", "No offer, deal or email is ever above the approved max, or below standard", negPass, input.invitations.length, negFail, [
      `${input.invitations.length - negFail.length} of ${input.invitations.length} invitations within budget.`,
      `${blocked} send attempt${blocked === 1 ? "" : "s"} stopped by the outbound guard.`,
    ]),
    mk("grounding", "Information grounding", "Every amount and date in an email comes from the roster or from a fee we stated", gPass, gTotal, groundFail, [`${gTotal} creator emails checked.`]),
    { key: "learning", title: "Learning loop", rule: "Past runs produce advice for the manager", passed: finished.length, total: input.invitations.length, status: "info", failures: [], facts: learningFacts },
  ];
}
