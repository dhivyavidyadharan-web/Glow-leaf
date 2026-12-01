import type { MailProvider, OutgoingMessage, SentMessage } from "./MailProvider";

/** In-memory mailbox: nothing leaves the process. Used by /api/run, the dashboard demo and tests. */
export class FakeMailProvider implements MailProvider {
  readonly sent: (OutgoingMessage & SentMessage)[] = [];
  private n = 0;

  async send(msg: OutgoingMessage): Promise<SentMessage> {
    this.n += 1;
    const out = { id: `fake-${this.n}`, threadId: msg.threadId ?? `thread-${this.n}` };
    this.sent.push({ ...msg, ...out });
    return out;
  }
}
