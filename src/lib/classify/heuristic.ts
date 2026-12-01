import { extractAmounts, stripNonFeeNumbers } from "@/lib/fees";
import type { ClassifierOutput } from "./schema";

/**
 * Offline keyword classifier. Used when there is no Gemini key, in tests, and as the fallback for the one-shot /api/run
 * when Gemini is down. The live tick never uses it to guess: it waits and retries instead.
 */

const AUTO_RE = /(out of (the )?office|auto[- ]?reply|automatic reply|on (annual )?leave|on vacation|away from (my )?(email|desk))/i;
const DECLINE_RE = /\b(not interested|no thanks?|no thank you|pass on|i('| a)?m going to pass|decline|won'?t be able|not this time|maybe next|nahi|nahin|mujhe nahi)\b/i;
const YES_RE =
  /\b(yes|yeah|yep|yup|sure|ok(ay)?|sounds good|sounds great|deal|happy to|count me in|agreed?|works for me|let'?s do it|i'?m in|accept|haan|han|theek hai|thik hai|chalega)\b/i;
const QUESTION_RE = /\b(what|which|how|when|where|who|why|can you tell|could you tell)\b[^.?!]*\?/i;
const FOLLOWERS_RE = /[\d.,]+\s*(k|lakhs?)?\s*(followers|subscribers|subs|views|likes|impressions)\b/gi;

function candidateFee(text: string): number | null {
  // Ignore sentences about other brands' offers, and audience sizes.
  const sentences = text.split(/(?<=[.!?\n])\s+/).filter((s) => !/\b(another|other) brand|competitor|offered me|offer from|got an offer\b/i.test(s));
  const cleaned = stripNonFeeNumbers(sentences.join(" ").replace(FOLLOWERS_RE, " "));
  const amounts = extractAmounts(cleaned).filter((n) => n >= 500);
  return amounts.length ? amounts[0] : null;
}

const COUNT_WORD: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };

/** Only when the creator clearly says what they will (or can only) do. Casual mentions of a format do not count. */
/** "50000 per reel", "for a reel", "each story" quote a price. They do not say what the creator will or will not deliver. */
export function stripPriceUnits(text: string): string {
  return text
    .replace(/\b(per|each|every)\s+(static posts?|posts?|reels?|stories|story)\b/gi, " ")
    .replace(/(\d[\d,.]*\s*[kK]?)\s+(for a|for an|for one|for 1|a)\s+(static posts?|posts?|reels?|stories|story)\b/g, "$1 ");
}

/** A creator limiting what they deliver, as opposed to quoting a price. */
export const LIMIT_CUE = /\b(only|just|can do|can only|will do|able to do|prefer|instead|without|rather|no (static )?posts?|not (do|doing) (static )?posts?)\b/i;

export function extractDeliverables(raw: string): { reels: number; posts: number; stories: number } | null {
  const text = stripPriceUnits(raw).replace(/\b(no|without|not|skip|skipping)\s+(\d+\s+|a\s+|an\s+|the\s+)?(static posts?|posts?|reels?|stories|story)\b/gi, " ");
  if (!LIMIT_CUE.test(text)) return null;
  const out = { reels: 0, posts: 0, stories: 0 };
  const re = /(\d+|a|an|one|two|three|four|five)?\s*(static posts?|posts?|reels?|stories|story)\b/gi;
  for (const m of text.matchAll(re)) {
    const n = m[1] ? (COUNT_WORD[m[1].toLowerCase()] ?? Number(m[1])) : 1;
    const k = m[2].toLowerCase();
    if (k.startsWith("reel")) out.reels += n;
    else if (k.includes("post")) out.posts += n;
    else out.stories += n;
  }
  return out.reels || out.posts || out.stories ? out : null;
}

export function classifyHeuristic(text: string): ClassifierOutput {
  const t = text.trim();
  if (!t) return { intent: "unclear", fee: null, opt_out: false, escalation: null, confidence: 0.9 };
  if (AUTO_RE.test(t)) return { intent: "auto_reply", fee: null, opt_out: false, escalation: null, confidence: 0.95 };

  const fee = candidateFee(t);
  const yes = YES_RE.test(t);
  const decline = DECLINE_RE.test(t);

  let escalation: ClassifierOutput["escalation"] = null;
  if (/\b(extra|additional|more|another)\b[^.]{0,40}\b(reels?|posts?|stories|videos?|deliverables?)\b|\b(change|move|extend|shift)\b[^.]{0,40}\b(deadline|date)\b|\bdifferent product\b/i.test(t)) {
    escalation = "out_of_brief";
  } else if (QUESTION_RE.test(t) && !yes && fee === null) {
    escalation = "question";
  }

  let intent: ClassifierOutput["intent"];
  if (fee !== null && !/\b(not interested|no thanks?)\b/i.test(t)) intent = yes ? "yes" : "counter";
  else if (decline) intent = "decline";
  else if (yes) intent = "yes";
  else intent = "unclear";

  return { intent, fee, opt_out: false, escalation, confidence: intent === "unclear" ? 0.5 : 0.85, deliverables: extractDeliverables(t), ack: null };
}
