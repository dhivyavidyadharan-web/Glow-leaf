import { randomUUID } from "node:crypto";
import nodemailer, { type Transporter } from "nodemailer";
import type { MailProvider, OutgoingMessage, SentMessage } from "./MailProvider";

/**
 * Sends through Gmail SMTP with an App Password (no Google Cloud project, no OAuth).
 * `threadId` is the Message-ID of the first email in the conversation; follow-ups reference it so mail clients thread them.
 * Only sendEmail() in send.ts may call send().
 */
export class SmtpMailProvider implements MailProvider {
  constructor(
    private readonly transporter: Transporter,
    private readonly from: { name: string; address: string },
  ) {}

  static fromEnv(): SmtpMailProvider {
    const user = process.env.GMAIL_SENDER;
    const pass = process.env.GMAIL_APP_PASSWORD;
    if (!user || !pass) throw new Error("GMAIL_SENDER and GMAIL_APP_PASSWORD must be set to send real email");
    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user, pass: pass.replace(/\s+/g, "") },
    });
    return new SmtpMailProvider(transporter, { name: process.env.EMAIL_FROM_NAME || "Meera at Glowleaf", address: user });
  }

  async send(msg: OutgoingMessage): Promise<SentMessage> {
    for (const [k, v] of [["to", msg.to], ["subject", msg.subject]] as const) {
      if (/[\r\n]/.test(v)) throw new Error(`Header "${k}" contains a line break`);
    }
    const domain = this.from.address.split("@")[1] ?? "glowleaf.local";
    const messageId = `<${randomUUID()}@${domain}>`;
    const info = await this.transporter.sendMail({
      from: this.from,
      to: msg.to,
      subject: msg.subject,
      text: msg.body,
      messageId,
      ...(msg.threadId ? { inReplyTo: msg.threadId, references: msg.threadId } : {}),
    });
    return { id: (info.messageId as string) || messageId, threadId: msg.threadId ?? messageId };
  }
}
