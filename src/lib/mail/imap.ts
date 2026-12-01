import { ImapFlow } from "imapflow";
import { simpleParser, type ParsedMail } from "mailparser";

/** Reads replies from the sender's Gmail inbox over IMAP (App Password). Read-only: nothing is marked, moved or deleted. */

export type InboundMail = {
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  fromEmail: string;
  fromName: string;
  subject: string;
  text: string;
  autoSubmitted: boolean;
  isBounce: boolean;
  receivedAt: Date;
};

function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"');
}

/** Pure: turns a parsed email into what the pipeline needs. */
export function toInbound(p: ParsedMail): InboundMail {
  const from = p.from?.value?.[0];
  const fromEmail = (from?.address ?? "").toLowerCase();
  const refs = Array.isArray(p.references) ? p.references : p.references ? [p.references] : [];
  const header = (k: string) => String(p.headers.get(k) ?? "").toLowerCase();
  const auto = (header("auto-submitted") !== "" && header("auto-submitted") !== "no") || /bulk|auto_reply|junk/.test(header("precedence"));
  const subject = p.subject ?? "";
  const bounce = /^(mailer-daemon|postmaster)@/.test(fromEmail) || /delivery status notification|undeliverable|mail delivery (failed|subsystem)/i.test(subject);
  const text = (p.text ?? (typeof p.html === "string" ? htmlToText(p.html) : "")).replace(/\r\n/g, "\n").trim();
  return {
    messageId: p.messageId ?? null,
    inReplyTo: p.inReplyTo ?? null,
    references: refs,
    fromEmail,
    fromName: from?.name ?? "",
    subject,
    text,
    autoSubmitted: auto,
    isBounce: bounce,
    receivedAt: p.date ?? new Date(),
  };
}

export async function parseRaw(source: Buffer | string): Promise<InboundMail> {
  return toInbound(await simpleParser(source));
}

/** Emails that arrived in the last `sinceHours`, excluding ones we sent ourselves. Dedupe by messageId in the caller. */
export async function fetchRecent(sinceHours = 48, opts: { includeSelf?: boolean } = {}): Promise<InboundMail[]> {
  const user = process.env.GMAIL_SENDER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) throw new Error("GMAIL_SENDER and GMAIL_APP_PASSWORD must be set to read replies");
  const read = async (): Promise<InboundMail[]> => {
    const client = new ImapFlow({ host: "imap.gmail.com", port: 993, secure: true, auth: { user, pass: pass.replace(/\s+/g, "") }, logger: false });
    const found: InboundMail[] = [];
    try {
      await client.connect();
      const lock = await client.getMailboxLock("INBOX");
      try {
        const since = new Date(Date.now() - sinceHours * 3600_000);
        for await (const m of client.fetch({ since }, { source: true, internalDate: true })) {
          if (!m.source) continue;
          const mail = await parseRaw(m.source);
          if (mail.fromEmail && (opts.includeSelf || mail.fromEmail !== user.toLowerCase())) found.push(mail);
        }
      } finally {
        lock.release();
      }
      return found;
    } finally {
      await client.logout().catch(() => client.close());
    }
  };
  // Gmail sometimes drops a connection (for example after the computer slept). One quick retry is enough.
  let out: InboundMail[];
  try {
    out = await read();
  } catch {
    await new Promise((r) => setTimeout(r, 1500));
    out = await read();
  }
  return out;
}
