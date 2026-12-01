export type OutgoingMessage = {
  to: string;
  subject: string;
  body: string;
  threadId?: string | null;
};

export type SentMessage = { id: string; threadId: string };

/** A transport. Only sendEmail() in send.ts may call send(). */
export interface MailProvider {
  send(msg: OutgoingMessage): Promise<SentMessage>;
}
