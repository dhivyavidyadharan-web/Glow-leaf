import type { ReplyLabel } from "@/lib/machine/types";
import { ClassifierUnavailable, classifyWithGemini } from "./gemini";
import { classifyHeuristic } from "./heuristic";
import { stripQuoted, verifyLabel } from "./verify";

export type Classifier = (replyText: string, lastStatedFee: number | null) => Promise<ReplyLabel>;

export { ClassifierUnavailable };

/** Heuristic only. Deterministic; used by tests and when no key exists. */
export const heuristicClassifier: Classifier = async (text) => {
  const t = stripQuoted(text);
  return verifyLabel(classifyHeuristic(t), t);
};

export function hasGeminiKey(): boolean {
  return Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY);
}

/**
 * Gemini first. With `fallback: true` (the one-shot /api/run only) a Gemini outage falls back to the keyword classifier;
 * the live tick passes `fallback: false` so it waits and retries instead of guessing.
 */
export function makeClassifier(opts: { fallback: boolean }): Classifier {
  if (!hasGeminiKey()) return heuristicClassifier;
  return async (text, lastStatedFee) => {
    const t = stripQuoted(text);
    try {
      return verifyLabel(await classifyWithGemini(t, lastStatedFee), t);
    } catch (e) {
      if (opts.fallback && e instanceof ClassifierUnavailable) return verifyLabel(classifyHeuristic(t), t);
      throw e;
    }
  };
}
