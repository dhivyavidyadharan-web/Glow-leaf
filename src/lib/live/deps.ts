import { makeClassifier, type Classifier } from "@/lib/classify";
import type { StyleStats } from "@/lib/learning/tactics";
import { timerConfigFromEnv } from "@/lib/machine/timing";
import type { TimerConfig } from "@/lib/machine/types";
import { FakeMailProvider } from "@/lib/mail/fake";
import { fetchRecent, type InboundMail } from "@/lib/mail/imap";
import type { MailProvider, OutgoingMessage, SentMessage } from "@/lib/mail/MailProvider";
import { SmtpMailProvider } from "@/lib/mail/smtp";

export type Deps = {
  provider: MailProvider;
  classify: Classifier;
  timers: TimerConfig;
  /** Creator replies after which an unresolved negotiation goes to a human. */
  maxExchanges: number;
  /** Address shown as the sender of outbound messages. */
  fromAddress: string;
  /** Reads new replies from the inbox. Absent in fake mode (replies are injected through the simulator instead). */
  fetchInbound?: () => Promise<InboundMail[]>;
  now: () => Date;
  /** Which drafting styles have worked so far (loaded at the start of each tick). */
  styleStats?: StyleStats;
};

/**
 * Real email goes only to addresses on the allowlist; everything else is recorded but not delivered.
 * The upload page is public, so without this anyone could make the sender mailbox email strangers.
 */
export class AllowlistProvider implements MailProvider {
  private readonly sim = new FakeMailProvider();
  constructor(
    private readonly real: MailProvider,
    private readonly allow: Set<string>,
  ) {}

  async send(msg: OutgoingMessage): Promise<SentMessage> {
    const recipients = msg.to.split(",").map((s) => s.trim().toLowerCase());
    if (recipients.every((r) => this.allow.has("*") || this.allow.has(r))) return this.real.send(msg);
    return this.sim.send(msg);
  }
}

export function getDeps(): Deps {
  const gmail = process.env.MAIL_MODE === "gmail" && !!process.env.GMAIL_SENDER && !!process.env.GMAIL_APP_PASSWORD;
  const allow = new Set((process.env.REAL_SEND_ALLOWLIST ?? process.env.GMAIL_SENDER ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
  return {
    provider: gmail ? new AllowlistProvider(SmtpMailProvider.fromEnv(), allow) : new FakeMailProvider(),
    classify: makeClassifier({ fallback: false }),
    timers: timerConfigFromEnv(),
    maxExchanges: Number(process.env.MAX_EXCHANGES) > 0 ? Number(process.env.MAX_EXCHANGES) : 5,
    fromAddress: process.env.GMAIL_SENDER || "outreach@glowleaf.example",
    fetchInbound: gmail ? () => fetchRecent(48) : undefined,
    now: () => new Date(),
  };
}
