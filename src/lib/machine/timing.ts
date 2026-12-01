import { REMINDER_GAPS_MIN } from "@/lib/constants";
import { type Inv, type TimerConfig, type TimerEvent, DEFAULT_TIMERS, isTerminal } from "./types";

export function timerConfigFromEnv(env: Record<string, string | undefined> = process.env): TimerConfig {
  const n = (k: string, d: number) => {
    const v = Number(env[k]);
    return Number.isFinite(v) && v > 0 ? v : d;
  };
  return {
    reminderAfterMin: n("REMINDER_AFTER_MIN", DEFAULT_TIMERS.reminderAfterMin),
    noResponseAfterMin: n("NO_RESPONSE_AFTER_MIN", DEFAULT_TIMERS.noResponseAfterMin),
    forceCloseAfterMin: n("FORCE_CLOSE_AFTER_MIN", DEFAULT_TIMERS.forceCloseAfterMin),
    hardDeadlineMin: n("HARD_DEADLINE_MIN", DEFAULT_TIMERS.hardDeadlineMin),
  };
}

/**
 * The next time-based event due for this invitation, measured in minutes since the run started.
 * Idempotent: calling it again after the event was applied returns the next one (or null).
 * A reminder and a NO_RESPONSE never come out of the same call, because NO_RESPONSE needs reminderSent already true.
 */
export function dueTimerEvent(inv: Inv, elapsedMin: number, cfg: TimerConfig = DEFAULT_TIMERS): TimerEvent | null {
  if (isTerminal(inv.state)) return null;
  if (elapsedMin >= Math.min(cfg.forceCloseAfterMin, cfg.hardDeadlineMin)) return "force_close";
  const silent = inv.state === "PENDING" && !inv.hasReplied;
  if (silent && inv.reminderSent && elapsedMin >= cfg.noResponseAfterMin) return "no_response";
  if (silent && !inv.reminderSent && elapsedMin >= cfg.reminderAfterMin) return "reminder";
  return null;
}

/**
 * Campaign timing (days, not minutes). A creator who goes quiet gets a reminder after 1 day of silence and another after 2 more days.
 * Talks stay open, whoever is waiting, until the cutoff (4 days before go-live). After that, nobody new can be confirmed.
 * Whenever the creator replies the agent answers straight away; that is handled by the reply path, not by a timer.
 */
export function dueCampaignTimer(inv: Inv, ctx: { silentForMin: number; minutesToCutoff: number }): TimerEvent | null {
  if (isTerminal(inv.state)) return null;
  if (ctx.minutesToCutoff <= 0) return "force_close";
  const gap = REMINDER_GAPS_MIN[inv.reminderCount];
  if (gap !== undefined && ctx.silentForMin >= gap && (inv.state === "PENDING" || inv.state === "CLARIFYING")) return "reminder";
  return null;
}
