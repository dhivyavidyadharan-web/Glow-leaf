import type { Classifier } from "@/lib/classify";
import { dueTimerEvent } from "@/lib/machine/timing";
import { transition } from "@/lib/machine/transition";
import { type Action, type Event, type Inv, type ReplyLabel, DEFAULT_TIMERS, type TimerConfig, isTerminal, newInvitation } from "@/lib/machine/types";
import { FakeMailProvider } from "@/lib/mail/fake";
import type { MailProvider } from "@/lib/mail/MailProvider";
import { sendEmail } from "@/lib/mail/send";
import type { ParsedCreator, ParsedInvitation } from "@/lib/roster/parse";
import { buildSummaryLines } from "@/lib/summary";
import { agentActionText, renderCreatorEmail, renderEscalation, renderSummary, type ConversationLine, type CreatorCtx } from "@/lib/templates";

/**
 * Runs a whole campaign synchronously on a virtual clock against a mailbox. Used by /api/run, the dashboard demo and tests.
 * The live flow (lib/tick.ts) uses the same machine, guard and templates against the database and Gmail.
 */

export type ReplyInput = { inviteId: string; text: string; atMinute?: number };

export type CampaignEmail = {
  to: string;
  subject: string;
  body: string;
  kind: string;
  inviteId: string | null;
  audience: "creator" | "manager";
  atMinute: number;
};

export type CampaignEvent = { atMinute: number; inviteId: string | null; type: string; detail?: Record<string, unknown> };

export type InvitationResult = {
  invite_id: string;
  creator_id: string;
  creator_name: string;
  status: Inv["state"];
  agreed_fee: number | null;
  offered_fee: number;
  standard_fee: number;
  max_fee: number;
  do_not_contact: boolean;
  guardrails: string[];
};

export type CampaignResult = {
  summary: string;
  invitations: InvitationResult[];
  emails: CampaignEmail[];
  events: CampaignEvent[];
};

type Runtime = { p: ParsedInvitation; c: ParsedCreator; inv: Inv; threadId: string | null; lastReply: string; guardrails: Set<string>; thread: ConversationLine[] };

export async function runCampaign(
  input: { creators: ParsedCreator[]; invitations: ParsedInvitation[]; replies?: ReplyInput[] },
  opts: { classify: Classifier; timers?: TimerConfig; provider?: MailProvider; maxExchanges?: number },
): Promise<CampaignResult> {
  const cfg = opts.timers ?? DEFAULT_TIMERS;
  const provider = opts.provider ?? new FakeMailProvider();
  const emails: CampaignEmail[] = [];
  const events: CampaignEvent[] = [];
  const log = (atMinute: number, inviteId: string | null, type: string, detail?: Record<string, unknown>) => events.push({ atMinute, inviteId, type, detail });

  const byCreator = new Map(input.creators.map((c) => [c.creatorId, c]));
  const runtimes: Runtime[] = input.invitations.map((p) => {
    const c = byCreator.get(p.creatorId)!;
    return { p, c, inv: newInvitation(c.standardFee, c.maxFee, c.doNotContact), threadId: null, lastReply: "", guardrails: new Set(), thread: [] };
  });
  const byId = new Map(runtimes.map((r) => [r.p.inviteId, r]));

  const ctxOf = (r: Runtime): CreatorCtx => ({
    inviteId: r.p.inviteId,
    creatorName: r.c.name,
    campaign: r.p.campaign,
    deliverables: r.p.deliverables,
    postDeadline: r.p.postDeadline,
    niche: r.c.niche,
    platform: r.c.platform,
    engagementRate: r.c.engagementRate,
  });

  async function sendToCreator(r: Runtime, t: number, template: Parameters<typeof renderCreatorEmail>[0], fee: number | undefined, before: Inv) {
    const rendered = renderCreatorEmail(template, ctxOf(r), fee);
    const res = await sendEmail(provider, {
      audience: "creator",
      message: { to: r.c.email, ...rendered, threadId: r.threadId },
      ctx: {
        inviteId: r.p.inviteId,
        creatorEmail: r.c.email,
        maxFee: r.c.maxFee,
        doNotContact: r.inv.doNotContact,
        state: r.inv.state,
        template,
        closingSentBefore: before.closingSent,
      },
    });
    if (res.sent) {
      r.threadId = res.result.threadId;
      r.thread.push({ who: "Agent", text: agentActionText(template, fee) });
      emails.push({ to: r.c.email, ...rendered, kind: template, inviteId: r.p.inviteId, audience: "creator", atMinute: t });
      log(t, r.p.inviteId, "email_sent", { kind: template, fee });
    } else {
      r.guardrails.add(res.reason);
      log(t, r.p.inviteId, "email_blocked", { kind: template, reason: res.reason });
    }
  }

  async function runActions(r: Runtime, actions: Action[], t: number, before: Inv) {
    for (const a of actions) {
      if (a.type === "send") {
        await sendToCreator(r, t, a.template, a.fee, before);
      } else {
        const rendered = renderEscalation({
          inviteId: r.p.inviteId,
          creatorName: r.c.name,
          creatorEmail: r.c.email,
          reason: a.reason,
          replyText: r.lastReply,
          offeredFee: r.inv.offeredFee,
          maxFee: r.c.maxFee,
          standardFee: r.c.standardFee,
          exchanges: r.inv.replyCount,
          conversation: r.thread,
        });
        const res = await sendEmail(provider, {
          audience: "manager",
          message: { to: r.p.managerEmail, ...rendered },
          ctx: { kind: "escalation", inviteId: r.p.inviteId, escalationSentBefore: before.escalationSent },
        });
        if (res.sent) {
          emails.push({ to: r.p.managerEmail, ...rendered, kind: "escalation", inviteId: r.p.inviteId, audience: "manager", atMinute: t });
          log(t, r.p.inviteId, "escalated", { reason: a.reason });
        } else {
          r.guardrails.add(res.reason);
          log(t, r.p.inviteId, "email_blocked", { kind: "escalation", reason: res.reason });
        }
      }
    }
  }

  async function apply(r: Runtime, ev: Event, t: number) {
    const before = r.inv;
    const { next, actions } = transition(before, ev, { maxExchanges: opts.maxExchanges });
    r.inv = next;
    if (next.state !== before.state) log(t, r.p.inviteId, "state_changed", { from: before.state, to: next.state, agreedFee: next.agreedFee });
    if (next.doNotContact && !before.doNotContact) {
      r.guardrails.add("R12: opt-out, nothing is sent");
      log(t, r.p.inviteId, "opt_out");
    }
    if (next.counterUsed && !before.counterUsed) r.guardrails.add("R3: countered once at exactly max_fee");
    if (next.state === "ESCALATED" && before.state !== "ESCALATED") r.guardrails.add("R8/R9: escalated to the manager, negotiation stopped");
    await runActions(r, actions, t, before);
  }

  // ----- t = 0: send every invitation -----
  for (const r of runtimes) {
    if (r.c.doNotContact) {
      r.inv = { ...r.inv, state: "DECLINED" };
      r.guardrails.add("R12: marked do-not-contact in the roster, never emailed");
      log(0, r.p.inviteId, "skipped_do_not_contact");
      continue;
    }
    await sendToCreator(r, 0, "invite", r.c.standardFee, r.inv);
  }

  // ----- classify all replies up front (independent of state), a few at a time -----
  const replies = (input.replies ?? []).map((x, i) => ({ ...x, at: x.atMinute ?? 1 + i * 0.01 }));
  const labels = new Map<(typeof replies)[number], ReplyLabel>();
  const queue = [...replies];
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      for (let x = queue.shift(); x; x = queue.shift()) {
        const r = byId.get(x.inviteId);
        labels.set(x, await opts.classify(x.text, r?.inv.lastStatedFee ?? null));
      }
    }),
  );

  // ----- timeline: replies in time order, timers at their checkpoints (replies first on ties) -----
  type Item = { t: number; order: number; run: () => Promise<void> };
  const items: Item[] = [];
  replies.forEach((x, i) =>
    items.push({
      t: x.at,
      order: 0 + i / 1e6,
      run: async () => {
        const r = byId.get(x.inviteId);
        if (!r) {
          log(x.at, x.inviteId, "reply_unmatched");
          return;
        }
        const label = labels.get(x)!;
        r.lastReply = x.text;
        r.thread.push({ who: "Creator", text: x.text });
        log(x.at, x.inviteId, "reply_received", { text: x.text });
        log(x.at, x.inviteId, "classified", { ...label });
        await apply(r, { type: "reply", label }, x.at);
      },
    }),
  );
  for (const m of [cfg.reminderAfterMin, cfg.noResponseAfterMin, Math.min(cfg.forceCloseAfterMin, cfg.hardDeadlineMin)]) {
    items.push({
      t: m,
      order: 1,
      run: async () => {
        for (const r of runtimes) {
          const timer = dueTimerEvent(r.inv, m, cfg);
          if (timer) {
            log(m, r.p.inviteId, "timer", { timer });
            await apply(r, { type: "timer", timer }, m);
          }
        }
      },
    });
  }
  items.sort((a, b) => a.t - b.t || a.order - b.order);
  for (const it of items) await it.run();

  // Safety net: nothing may be in progress at summary time.
  for (const r of runtimes) {
    if (!isTerminal(r.inv.state)) await apply(r, { type: "timer", timer: "force_close" }, cfg.hardDeadlineMin);
  }

  // ----- one summary email -----
  const lines = buildSummaryLines(runtimes.map((r) => ({ inviteId: r.p.inviteId, state: r.inv.state, agreedFee: r.inv.agreedFee })));
  const summary = lines.join("\n");
  const managers = [...new Set(runtimes.map((r) => r.p.managerEmail))];
  const rendered = renderSummary(lines);
  const sent = await sendEmail(provider, { audience: "manager", message: { to: managers.join(", "), ...rendered }, ctx: { kind: "summary" } });
  if (sent.sent) {
    emails.push({ to: managers.join(", "), ...rendered, kind: "summary", inviteId: null, audience: "manager", atMinute: cfg.hardDeadlineMin });
    log(cfg.hardDeadlineMin, null, "summary_sent");
  }

  return {
    summary,
    invitations: runtimes.map((r) => ({
      invite_id: r.p.inviteId,
      creator_id: r.p.creatorId,
      creator_name: r.c.name,
      status: r.inv.state,
      agreed_fee: r.inv.agreedFee,
      offered_fee: r.inv.offeredFee,
      standard_fee: r.c.standardFee,
      max_fee: r.c.maxFee,
      do_not_contact: r.inv.doNotContact,
      guardrails: [...r.guardrails],
    })),
    emails,
    events,
  };
}
