import { describe, it, expect } from "vitest";
import nodemailer from "nodemailer";
import { SmtpMailProvider } from "./smtp";
import { parseRaw } from "./imap";

const from = { name: "Meera at Glowleaf", address: "sender@gmail.com" };

async function sendJson(msg: Parameters<SmtpMailProvider["send"]>[0]) {
  const transporter = nodemailer.createTransport({ jsonTransport: true });
  const sent: Record<string, unknown>[] = [];
  const orig = transporter.sendMail.bind(transporter);
  transporter.sendMail = (async (o: never) => {
    const info = await orig(o);
    sent.push(JSON.parse(String((info as { message: string }).message)));
    return info;
  }) as never;
  const result = await new SmtpMailProvider(transporter, from).send(msg);
  return { result, mail: sent[0] };
}

describe("SmtpMailProvider", () => {
  it("sends a plain-text email from the named sender and starts a thread", async () => {
    const { result, mail } = await sendJson({ to: "riya@example.com", subject: "[INV-001] Collaboration with Glowleaf", body: "Hi Riya,\nFee ₹10,000" });
    expect(mail.subject).toBe("[INV-001] Collaboration with Glowleaf");
    expect(mail.text).toBe("Hi Riya,\nFee ₹10,000");
    expect(JSON.stringify(mail.from)).toContain("sender@gmail.com");
    expect(result.id).toMatch(/^<.+@gmail\.com>$/);
    expect(result.threadId).toBe(result.id);
    expect(mail.inReplyTo).toBeUndefined();
  });

  it("follow-ups reference the first message so clients thread them", async () => {
    const { result, mail } = await sendJson({ to: "riya@example.com", subject: "[INV-001] x", body: "b", threadId: "<root@gmail.com>" });
    expect(result.threadId).toBe("<root@gmail.com>");
    expect(mail.inReplyTo).toBe("<root@gmail.com>");
    expect(mail.references).toBe("<root@gmail.com>");
  });

  it("refuses header injection", async () => {
    await expect(sendJson({ to: "a@b.com", subject: "Hi\r\nBcc: evil@x.com", body: "b" })).rejects.toThrow(/line break/);
  });

  it("accepts several summary recipients", async () => {
    const { mail } = await sendJson({ to: "a@x.com, b@x.com", subject: "Creator outreach summary", body: "INV-001 | CONFIRMED | 10000" });
    expect(JSON.stringify(mail.to)).toContain("b@x.com");
  });
});

describe("inbound parsing", () => {
  const raw = (extra = "", body = "Yes, count me in!") =>
    `From: Riya Sharma <Riya@Example.com>\r\nTo: sender@gmail.com\r\nSubject: Re: [INV-001] Collaboration with Glowleaf\r\nMessage-ID: <m1@mail.example.com>\r\nIn-Reply-To: <root@gmail.com>\r\nReferences: <root@gmail.com> <x@y.com>\r\nDate: Tue, 01 Dec 2026 10:00:00 +0000\r\n${extra}Content-Type: text/plain; charset=UTF-8\r\n\r\n${body}\r\n`;

  it("reads sender, subject, text and threading headers", async () => {
    const m = await parseRaw(raw());
    expect(m).toMatchObject({
      fromEmail: "riya@example.com",
      fromName: "Riya Sharma",
      subject: "Re: [INV-001] Collaboration with Glowleaf",
      text: "Yes, count me in!",
      messageId: "<m1@mail.example.com>",
      inReplyTo: "<root@gmail.com>",
      isBounce: false,
      autoSubmitted: false,
    });
    expect(m.references).toEqual(["<root@gmail.com>", "<x@y.com>"]);
  });

  it("flags auto replies", async () => {
    expect((await parseRaw(raw("Auto-Submitted: auto-replied\r\n"))).autoSubmitted).toBe(true);
    expect((await parseRaw(raw("Precedence: bulk\r\n"))).autoSubmitted).toBe(true);
  });

  it("flags delivery-failure bounces", async () => {
    const bounce = "From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>\r\nSubject: Delivery Status Notification (Failure)\r\nMessage-ID: <b@x>\r\nContent-Type: text/plain\r\n\r\nfailed\r\n";
    expect((await parseRaw(bounce)).isBounce).toBe(true);
  });

  it("falls back to stripped HTML when there is no plain text", async () => {
    const html = "From: a@b.com\r\nSubject: s\r\nMessage-ID: <h@x>\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n<div>I&#39;d do it for 12k<br>thanks</div>\r\n";
    expect((await parseRaw(html)).text).toBe("I'd do it for 12k\nthanks");
  });
});
