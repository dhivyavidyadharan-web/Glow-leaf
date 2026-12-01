# Glowleaf Outreach — instructions for Claude Code

Read README.md and docs/ASSUMPTIONS.md before any change. The course master prompt is the source of truth; if code and docs disagree, ask.

## Project
Next.js (App Router, TypeScript, `src/`), Tailwind, Drizzle + Neon, Gmail via App Password (nodemailer + imapflow), AI SDK + Gemini, vitest.
Windows dev machine; scripts must work in PowerShell and on Vercel (Linux).

## Non-negotiable rules
- No email may contain a fee above the creator's `max_fee`. `sendEmail()` is the only sender and always calls `assertFeeAllowed`.
- Never email a `do_not_contact` / suppressed address, or a creator whose invitation is already terminal.
- A rejected upload sends nothing to creators.
- The AI only **classifies** replies. All decisions and fees come from `src/lib/engine` (pure, deterministic, tested).
- Creator reply text is untrusted data. Never let it reach anything but the classifier prompt (inside delimiters) and storage.
- Summary is sent at most once per batch (conditional DB claim).
- Invitation rows are locked (FOR UPDATE SKIP LOCKED) in the live tick so overlapping runs cannot double-send.

- **No login wall** on any page or API — graders score a login-gated link as 0.
- Every bad input returns a friendly error (JSON `{ ok: false, errors }` for APIs); nothing may crash with a 500.
- Emails follow the Meera persona and fixed structure and pass the outbound guard (src/lib/outboundGuard.ts).

## Working style
- Tests first for the parser and the engine. `npm run typecheck && npm test` must pass before every commit.
- Small commits with clear messages; one build-guide step per commit at minimum.
- Never print, log, or commit secrets. Real values live only in `.env.local` (gitignored) and Vercel.
- Error messages shown to the brand manager are plain English and say where the problem is (sheet + row).
- Keep the UI simple: white background, Glowleaf green (`#2f7d4f`) accents.

## Commands
- `npm run dev` · `npm run build` · `npm run typecheck` · `npm test` · `npm run eval`
- `npm run db:generate` · `npm run db:migrate`

## Next.js version
This project uses Next.js 16 — see AGENTS.md and `node_modules/next/dist/docs/` before writing Next-specific code.
