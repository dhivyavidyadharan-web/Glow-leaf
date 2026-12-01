import { randomUUID } from "node:crypto";
import type { MailProvider, OutgoingMessage, SentMessage } from "./MailProvider";

/**
 * In-memory mailbox: nothing leaves the process. Used by /api/run, the demo, tests, and as the "simulated" path of the live flow.
 * Ids are globally unique, because the database stores them under a UNIQUE constraint and a new provider is built per request.
 */
export class FakeMailProvider implements MailProvider {
  readonly sent: (OutgoingMessage & SentMessage)[] = [];

  async send(msg: OutgoingMessage): Promise<SentMessage> {
    const out = { id: `<fake-${randomUUID()}@glowleaf.local>`, threadId: msg.threadId ?? `<thread-${randomUUID()}@glowleaf.local>` };
    this.sent.push({ ...msg, ...out });
    return out;
  }
}
