import { guardCreatorEmail, guardManagerEmail, type CreatorGuardCtx, type ManagerGuardCtx } from "@/lib/outboundGuard";
import type { MailProvider, OutgoingMessage, SentMessage } from "./MailProvider";

/**
 * THE ONLY SEND PATH. Every email in the system goes through here, so the guard cannot be skipped.
 * A blocked email is never sent and the reason is returned so the caller can log it.
 */
export type SendRequest =
  | { audience: "creator"; message: OutgoingMessage; ctx: CreatorGuardCtx }
  | { audience: "manager"; message: OutgoingMessage; ctx: ManagerGuardCtx };

export type SendResult = { sent: true; result: SentMessage } | { sent: false; reason: string };

export async function sendEmail(provider: MailProvider, req: SendRequest): Promise<SendResult> {
  const verdict = req.audience === "creator" ? guardCreatorEmail(req.message, req.ctx) : guardManagerEmail(req.message, req.ctx);
  if (!verdict.ok) return { sent: false, reason: verdict.reason };
  try {
    return { sent: true, result: await provider.send(req.message) };
  } catch (e) {
    return { sent: false, reason: `transport error: ${e instanceof Error ? e.message : String(e)}` };
  }
}
