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
