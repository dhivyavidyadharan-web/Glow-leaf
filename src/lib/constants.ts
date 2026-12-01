/** Creators need about this many days to make the content and get it approved, so talks close this long before go-live. */
export const LEAD_TIME_DAYS = 4;

/** Reminders for a creator who goes quiet: after 1 day of silence, then again after 2 more days. */
export const REMINDER_GAPS_MIN = [24 * 60, 2 * 24 * 60];
