/**
 * Checks your Gmail App Password: sends a test email to yourself, then reads the inbox back over IMAP.
 *   npx tsx scripts/test-mail.mts
 * Never prints the password.
 */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });
import { SmtpMailProvider } from "../src/lib/mail/smtp";
import { fetchRecent } from "../src/lib/mail/imap";

const sender = process.env.GMAIL_SENDER;
if (!sender || !process.env.GMAIL_APP_PASSWORD) {
  console.error("Set GMAIL_SENDER and GMAIL_APP_PASSWORD in .env.local first.");
  process.exit(1);
}
const tag = `glowleaf-test-${Date.now()}`;
const sent = await SmtpMailProvider.fromEnv().send({ to: sender, subject: `[${tag}] mail check`, body: "If you can read this, sending works." });
console.log("SMTP ok, sent", sent.id);

for (let i = 0; i < 6; i++) {
  await new Promise((r) => setTimeout(r, 4000));
  const found = (await fetchRecent(1, { includeSelf: true })).some((m) => m.subject.includes(tag));
  console.log(`IMAP check ${i + 1}: ${found ? "found it" : "not yet"}`);
  if (found) process.exit(0);
}
console.error("Sent, but the email did not show up over IMAP. Check that IMAP is enabled in Gmail settings.");
process.exit(1);
