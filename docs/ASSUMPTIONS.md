# Assumptions and decisions

The course master prompt is the source of truth. Items marked **CHANGED** replaced something built in an earlier draft of this project.

## Changes from the first draft
- **CHANGED — Excel columns.** Creators: `creator_id, name, email, niche, standard_fee, max_fee`. Invitations:
  `invite_id, creator_id, campaign, deliverables, post_deadline, manager_email`. Only id/name/email/fees (Creators) and
  invite id/creator/manager email (Invitations) are required. `do_not_contact` stays as an optional extra column.
- **CHANGED — errors** are objects `{ code, sheet, row, message }`. A creator invited twice is *not* an error.
- **CHANGED — R2.** An ask above the standard fee and within max is never confirmed immediately: we restate that fee and wait for a
  clear yes. A deal exists only after the creator says yes to a fee we stated (R7).
- **CHANGED — no learning loop on fees.** R3 says the counter is exactly `max_fee`, once. The midpoint policy would break that rule, so it
  was removed. Any future "learning" is analytics or classifier examples only; it never touches a fee.
- **CHANGED — timers** are 45 / 90 / 105 / 120 minutes from upload (reminder / no response / force close / hard deadline).
- **CHANGED — subjects** are exact: `[INV-001] …` for creators, `ESCALATION [INV-004]`, `Creator outreach summary`,
  `Creator outreach upload rejected`.
- **CHANGED — mail transport.** No Google Cloud project is needed (it asked for a payment card). Mail is sent with Gmail SMTP and replies are read
  over IMAP, both using a Gmail **App Password** (`GMAIL_SENDER`, `GMAIL_APP_PASSWORD`). Everything sits behind the same `MailProvider`
  interface, so OAuth could be swapped back in later. `scripts/test-mail.mts` checks the credentials.
- **CHANGED — no login anywhere.** Only `/api/tick` needs `x-tick-secret`.

- **ADDED - fully automatic, human only at a cutoff.** No approval step by default. After 5 creator replies without a settled outcome the agent escalates
  (`MAX_EXCHANGES`). The manager receives a conversation summary and can close, offer a fee between standard and the approved max, hand back to the agent, and leave
  feedback. Feedback is stored and shown in Insights as advice for the manager; it does not change rules or fees by itself.
- **ADDED - optional creator data.** `platform`, `followers`, `engagement_rate`, `avg_reel_views` are read when present and used only to personalise emails with
  facts from the sheet (never follower counts, to keep amounts out of the email).
- **ADDED - optional draft review.** `hold: true` pauses a run until a human approves the drafts. Off by default.

- **ADDED - campaign mode (days, set up on the dashboard).** Name, go-live date, total budget, optional max per creator, deliverables and the manager's email come from the
  dashboard form; the sheet needs only names and emails. Reminders after 1 day and 2 more days of silence (also mid-negotiation), talks stay open until go-live minus 4 days,
  no cap on back-and-forth. The course's 2-hour timing and `/api/run` are unchanged: they remain the "demo" timing.
- **ADDED - budget semantics (my reading, easy to change).** The budget typed on the dashboard is the **total for the whole campaign**. With no fee column in the sheet, one creator
  can get at most an equal share of it (or the cap the manager sets) and the first offer is 70% of that. The total is a hard ceiling: each creator's maximum shrinks to what is left.
- **ADDED - deliverables.** Value weights reel 60, static post 25, story 7.5. A creator offering fewer items gets a proportionally lower opening fee and maximum. Items beyond
  what the campaign wants are ignored. The fee negotiation for the package follows the same rules as before.
- **ADDED - learning on email replies.** Drafting styles per email type, chosen by smoothed deal rate with exploration. Wording only. No insights screenshots.

## Interpretations I chose (safest reading)
- Stack deviations: Excel is read with `exceljs` (already installed, same job as SheetJS); Gmail uses `nodemailer` (SMTP) and `imapflow` (IMAP)
  instead of the `googleapis` OAuth package; code lives under `src/` (Next.js `src` dir) rather than the repo root.
- `post_deadline` that cannot be parsed as a date is kept as the creator-facing text instead of rejecting the file (the master prompt does
  not list dates among hard errors). A blank optional field is left out of emails.
- A creator who asks for **less than the standard fee** gets the standard fee restated and must say yes to it (R5, R7). We never
  offer below standard.
- A plain decline gets one polite closing email. An opt-out gets nothing (R12).
- A reply to an invitation that is already terminal is stored but changes nothing, except an opt-out, which still sets do-not-contact.
- Out-of-office / auto replies do not count as a reply, so the reminder and the no-response rule still apply.
- A creator saying "sounds good" when our last email stated no single fee gets one "confirm the fee" email; their next yes confirms.
- Timers run from the moment the run is created. Reminder only goes to creators who never replied.
- Force close: waiting on a clarification → DECLINED; no reply, or replied but never confirmed → NO_RESPONSE. No email is sent when
  a timer closes an invitation.
- Escalation sends one neutral holding reply to the creator (it mentions neither agreement nor refusal).
- The sender should be a personal Gmail account with 2-Step Verification (App Passwords are usually disabled on school Workspace accounts).
  IMAP gives the app read access to that whole mailbox, so use a dedicated account. Until real credentials exist, `MAIL_MODE=fake` keeps
  `/api/run` and the dashboard demo fully working; nothing needs Gmail for those.
- The real grader request format is unknown. It is isolated in `src/lib/adapters/runInput.ts`.
