"use client";

import { useCallback, useEffect, useState } from "react";

type Msg = { id: string; direction: "in" | "out"; kind: string; to: string; subject: string; body: string; at: string };
type Ev = { type: string; data: Record<string, unknown>; at: string };
type Inv = {
  id: string;
  creatorName: string;
  creatorEmail: string;
  state: string;
  standardFee: number;
  maxFee: number;
  offeredFee: number;
  agreedFee: number | null;
  inviteSentAt: string | null;
  doNotContact: boolean;
  niche: string | null;
  platform: string | null;
  followers: number | null;
  engagementRate: number | null;
  avgReelViews: number | null;
  replyCount: number;
  messages: Msg[];
  events: Ev[];
};
type Rubric = { key: string; title: string; rule: string; passed: number; total: number; status: "pass" | "fail" | "info"; failures: string[]; facts: string[] };
type View = {
  run: { id: string; status: string; elapsedMin: number; summarySentAt: string | null; errors: { code?: string; message: string }[]; allSettled: boolean };
  summary: string | null;
  scorecard: Rubric[];
  runMessages: { id: string; kind: string; to: string; subject: string; body: string }[];
  invitations: Inv[];
};
type Drafts = {
  invites: { inviteId: string; to: string; creatorName: string; willSend: boolean; standardFee: number; maxFee: number; subject: string; body: string }[];
  templates: { kind: string; when: string; example: string; subject: string; body: string }[];
};
type RunRow = { id: string; status: string; filename: string; createdAt: string };
type Problem = { message: string; errors?: { code: string; message: string }[] };

const BADGE: Record<string, string> = {
  DRAFT: "bg-purple-100 text-purple-800 border-purple-300",
  ACTIVE: "bg-blue-100 text-blue-800 border-blue-300",
  COMPLETED: "bg-green-100 text-green-800 border-green-300",
  REJECTED: "bg-red-100 text-red-800 border-red-300",
  PENDING: "bg-blue-100 text-blue-800 border-blue-300",
  CLARIFYING: "bg-blue-100 text-blue-800 border-blue-300",
  CONFIRMED: "bg-green-100 text-green-800 border-green-300",
  DECLINED: "bg-red-100 text-red-800 border-red-300",
  NO_RESPONSE: "bg-gray-100 text-gray-700 border-gray-300",
  ESCALATED: "bg-amber-100 text-amber-900 border-amber-300",
};
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export default function LiveRun() {
  const [runId, setRunId] = useState<string | null>(() => {
    try {
      return typeof window === "undefined" ? null : localStorage.getItem("glowleaf-run");
    } catch {
      return null;
    }
  });
  const [view, setView] = useState<View | null>(null);
  const [drafts, setDrafts] = useState<Drafts | null>(null);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const [offline, setOffline] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);

  const loadRuns = useCallback(async () => {
    const j = await fetch("/api/runs").then((r) => r.json()).catch(() => null);
    if (j?.ok) setRuns(j.runs);
    else if (j?.errors?.[0]?.code === "NOT_CONFIGURED") setOffline(true);
  }, []);

  const load = useCallback(async (id: string) => {
    const j = await fetch(`/api/runs/${id}`).then((r) => r.json()).catch(() => null);
    if (j?.ok) setView(j as View);
    else if (j?.errors?.[0]?.code === "NOT_FOUND") setView(null);
  }, []);

  useEffect(() => {
    const t = setTimeout(loadRuns, 0);
    return () => clearTimeout(t);
  }, [loadRuns]);

  useEffect(() => {
    if (!runId) return;
    const first = setTimeout(() => load(runId), 0);
    const t = setInterval(() => load(runId), 4000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [runId, load]);

  const status = view?.run.status;
  useEffect(() => {
    if (!runId || !status || status === "REJECTED") return;
    const t = setTimeout(async () => {
      const j = await fetch(`/api/runs/${runId}/drafts`).then((r) => r.json()).catch(() => null);
      if (j?.ok) setDrafts(j as Drafts);
    }, 0);
    return () => clearTimeout(t);
  }, [runId, status]);

  async function call(url: string, init?: RequestInit) {
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch(url, init);
      const json = await res.json().catch(() => null);
      if (!json) setProblem({ message: "The server returned an unexpected response." });
      else if (!json.ok) setProblem({ message: json.errors?.[0]?.message ?? "Request failed.", errors: json.errors });
      return json;
    } catch {
      setProblem({ message: "Could not reach the server." });
      return null;
    } finally {
      setBusy(false);
    }
  }

  function open(id: string) {
    setRunId(id);
    setView(null);
    setDrafts(null);
    try {
      localStorage.setItem("glowleaf-run", id);
    } catch {}
  }

  async function startRun(init: RequestInit) {
    const json = await call("/api/upload", init);
    if (json?.runId) {
      open(json.runId);
      await loadRuns();
    }
  }

  function upload(file: File) {
    const form = new FormData();
    form.append("file", file);
    if (review) form.append("hold", "true");
    return startRun({ method: "POST", body: form });
  }

  async function sample() {
    const { buildDemo } = await import("@/lib/demo");
    const d = buildDemo();
    await startRun({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ creators: d.creators, invitations: d.invitations, hold: review }) });
  }

  /** Simulated creators reply on their own and the clock moves forward, until the agent has settled everyone. */
  async function autoplayRun(id: string) {
    setBusy(true);
    setProblem(null);
    try {
      for (let i = 0; i < 40; i++) {
        setProgress(`The agent and the simulated creators are talking… step ${i + 1}`);
        const res = await fetch(`/api/runs/${id}/autoplay`, { method: "POST" }).catch(() => null);
        const j = await res?.json().catch(() => null);
        if (!j?.ok) {
          setProblem({ message: j?.errors?.[0]?.message ?? "The simulation stopped. Press the button again to continue." });
          break;
        }
        await load(id);
        if (j.done) break;
      }
    } finally {
      setProgress(null);
      setBusy(false);
      await load(id);
      await loadRuns();
    }
  }

  /** The whole point: read the mock Excel data, email every creator, negotiate, escalate and report, with nobody clicking anything. */
  async function handsFree() {
    const { buildMock } = await import("@/lib/mockRoster");
    setBusy(true);
    setProblem(null);
    setProgress("Reading the mock Excel data and sending the invitations…");
    const res = await fetch("/api/upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(buildMock()) }).catch(() => null);
    const j = await res?.json().catch(() => null);
    setBusy(false);
    if (!j?.runId) {
      setProgress(null);
      setProblem({ message: j?.errors?.[0]?.message ?? "Could not start the run." });
      return;
    }
    open(j.runId);
    await autoplayRun(j.runId);
  }

  const act = async (url: string, body?: object) => {
    await call(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    if (runId) await load(runId);
    await loadRuns();
  };

  const rejectionMail = view?.runMessages.find((m) => m.kind === "upload_rejected");

  return (
    <div className="space-y-4">
      {progress && <section className="rounded-lg border border-blue-300 bg-blue-50 p-3 text-sm text-blue-900">⏳ {progress}</section>}

      {offline && (
        <section className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <b>The saved campaign dashboard needs the database, which is not connected on this server yet.</b> The <b>Quick demo</b> tab runs the whole flow without it.
        </section>
      )}

      {/* 1. Upload */}
      <section className="rounded-lg border border-neutral-200 p-4">
        <h2 className="font-medium">1 · Upload the roster</h2>
        <p className="mt-1 text-sm text-neutral-600">
          An Excel file with a <b>Creators</b> sheet (id, name, email, niche, standard fee, max fee) and an <b>Invitations</b> sheet (invite id, creator, campaign, deliverables, post
          deadline, manager email). The whole file is checked first. If anything is wrong, nothing is sent to any creator.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input
            type="file"
            accept=".xlsx"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload(f);
              e.target.value = "";
            }}
            className="text-sm file:mr-3 file:rounded file:border-0 file:bg-[#2f7d4f] file:px-3 file:py-2 file:text-white"
          />
          <button onClick={sample} disabled={busy} className="rounded border border-[#2f7d4f] px-3 py-2 text-sm text-[#2f7d4f] disabled:opacity-50">
            Use the sample roster
          </button>
          <button onClick={handsFree} disabled={busy} className="rounded bg-[#2f7d4f] px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
            ▶ Run the mock roster hands-free
          </button>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={review} onChange={(e) => setReview(e.target.checked)} />
            Optional: pause for my review before sending (off = fully automatic)
          </label>
        </div>
        {runs.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-neutral-500">Recent runs:</span>
            {runs.map((r) => (
              <button key={r.id} onClick={() => open(r.id)} className={`rounded border px-2 py-1 ${r.id === runId ? "border-[#2f7d4f] bg-green-50" : "border-neutral-300"}`}>
                {r.id.slice(0, 6)} · {r.status}
              </button>
            ))}
          </div>
        )}
      </section>

      {problem && (
        <section className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900">
          <b>{problem.errors && problem.errors.length > 1 ? "File rejected. Nothing was sent to any creator." : problem.message}</b>
          {problem.errors && problem.errors.length > 1 && (
            <ul className="mt-2 list-disc pl-5">
              {problem.errors.map((e, i) => (
                <li key={i}>{e.message}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {view && (
        <>
          {/* Run header */}
          <section className="rounded-lg border border-neutral-200 p-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">Run {view.run.id.slice(0, 8)}</span>
              <span className={`rounded border px-2 py-0.5 text-xs ${BADGE[view.run.status] ?? ""}`}>{view.run.status}</span>
              {view.run.status === "ACTIVE" && <span className="text-neutral-500">{view.run.elapsedMin} of 120 minutes used</span>}
            </div>
            {view.run.status === "ACTIVE" && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                <button disabled={busy} onClick={() => autoplayRun(runId!)} className="rounded bg-[#2f7d4f] px-3 py-1.5 text-white disabled:opacity-50">
                  ▶ Play the rest automatically
                </button>
                <button disabled={busy} onClick={() => act(`/api/runs/${runId}/tick`)} className="rounded border border-neutral-300 px-3 py-1.5 disabled:opacity-50">
                  Check for replies and run the timers now
                </button>
                <span className="text-neutral-500">Fast-forward the clock:</span>
                {[45, 45, 15, 30].map((m, i) => (
                  <button key={i} disabled={busy} onClick={() => act(`/api/runs/${runId}/advance`, { minutes: m })} className="rounded border border-neutral-300 px-3 py-1.5 disabled:opacity-50">
                    +{m} min
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Rejection */}
          {view.run.status === "REJECTED" && (
            <section className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900">
              <h2 className="font-medium">2 · File rejected. Nothing was sent to any creator.</h2>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {view.run.errors.map((e, i) => (
                  <li key={i}>
                    {e.code && <span className="mr-1 font-mono text-xs">{e.code}</span>}
                    {e.message}
                  </li>
                ))}
              </ul>
              {rejectionMail ? (
                <div className="mt-3 rounded bg-white p-3">
                  <p className="text-xs text-neutral-500">
                    Manager notified · {rejectionMail.subject} → {rejectionMail.to}
                  </p>
                  <pre className="mt-1 whitespace-pre-wrap font-sans text-xs text-neutral-800">{rejectionMail.body}</pre>
                </div>
              ) : (
                <p className="mt-2 text-xs">No valid manager email was found in the file, so no notification could be sent.</p>
              )}
              <p className="mt-2 text-xs">Fix the file and upload it again.</p>
            </section>
          )}

          {/* 2. Review drafts */}
          {view.run.status === "DRAFT" && drafts && (
            <section className="rounded-lg border-2 border-purple-300 p-4">
              <h2 className="font-medium">2 · Review the email drafts</h2>
              <p className="mt-1 text-sm text-neutral-600">
                {drafts.invites.filter((d) => d.willSend).length} invitations are ready. Nothing has been sent. Every invitation offers exactly the creator&apos;s standard fee, and no email can
                ever contain an amount above their approved max.
              </p>
              <div className="mt-3 max-h-96 space-y-2 overflow-y-auto">
                {drafts.invites.map((d) => (
                  <details key={d.inviteId} className="rounded border border-neutral-200 p-2 text-sm">
                    <summary className="cursor-pointer">
                      <b>{d.inviteId}</b> · {d.creatorName} · offer {inr(d.standardFee)} (max {inr(d.maxFee)}){!d.willSend && <span className="ml-2 text-red-700">do-not-contact: will not be emailed</span>}
                    </summary>
                    <p className="mt-2 text-xs text-neutral-500">
                      To: {d.to} · Subject: {d.subject}
                    </p>
                    <pre className="mt-1 whitespace-pre-wrap font-sans text-xs">{d.body}</pre>
                  </details>
                ))}
              </div>
              <button disabled={busy} onClick={() => act(`/api/runs/${runId}/approve`)} className="mt-3 rounded bg-[#2f7d4f] px-4 py-2 text-sm text-white disabled:opacity-50">
                Approve and send all invitations
              </button>
            </section>
          )}

          {/* 3. Rubric scorecard */}
          {view.scorecard.length > 0 && (
            <section className="rounded-lg border border-neutral-200 p-4">
              <h2 className="font-medium">Rubric scorecard (checked on what was actually sent)</h2>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {view.scorecard.map((r) => (
                  <div key={r.key} className={`rounded border p-3 text-sm ${r.status === "fail" ? "border-red-300 bg-red-50" : r.status === "pass" ? "border-green-300 bg-green-50" : "border-neutral-200"}`}>
                    <div className="flex items-center justify-between">
                      <b>{r.title}</b>
                      <span className="text-xs">
                        {r.status === "pass" ? "✓ " : r.status === "fail" ? "✗ " : ""}
                        {r.status === "info" ? `${r.passed} / ${r.total}` : `${r.passed} of ${r.total} pass`}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-neutral-600">{r.rule}</p>
                    <ul className="mt-2 space-y-0.5 text-xs text-neutral-700">
                      {r.facts.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                      {r.failures.slice(0, 5).map((f, i) => (
                        <li key={i} className="text-red-800">
                          ✗ {f}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Summary */}
          {view.summary && (
            <section className="rounded-lg border border-neutral-200 p-4">
              <h2 className="font-medium">Summary email {view.run.summarySentAt ? "(sent once)" : "(ready)"}</h2>
              <p className="text-xs text-neutral-500">Subject: Creator outreach summary</p>
              <pre className="mt-1 overflow-x-auto rounded bg-neutral-50 p-3 font-mono text-sm">{view.summary}</pre>
            </section>
          )}

          {/* Email templates */}
          {drafts && view.run.status !== "REJECTED" && (
            <details className="rounded-lg border border-neutral-200 p-4">
              <summary className="cursor-pointer font-medium">All email drafts the system can send ({drafts.templates.length} templates)</summary>
              <p className="mt-2 text-xs text-neutral-500">Fixed wording, filled only from the roster. The AI never writes email text. Examples use {drafts.templates[0]?.example}.</p>
              <div className="mt-2 space-y-2">
                {drafts.templates.map((t) => (
                  <details key={t.kind} className="rounded border border-neutral-200 p-2 text-sm">
                    <summary className="cursor-pointer">
                      <b>{t.kind}</b> <span className="text-xs text-neutral-500">{t.when}</span>
                    </summary>
                    <pre className="mt-2 whitespace-pre-wrap font-sans text-xs">{t.body}</pre>
                  </details>
                ))}
              </div>
            </details>
          )}

          {/* Per-creator negotiation */}
          {view.run.status !== "REJECTED" && view.run.status !== "DRAFT" && (
            <section>
              <h2 className="mb-2 font-medium">3 · Negotiation, creator by creator</h2>
              <div className="grid gap-4 md:grid-cols-2">
                {view.invitations.map((inv) => (
                  <Card key={inv.id} inv={inv} active={view.run.status === "ACTIVE"} onReply={(text) => act(`/api/runs/${runId}/reply`, { inviteId: inv.id, text })} onDecision={(b) => act(`/api/runs/${runId}/decision`, { inviteId: inv.id, ...b })} busy={busy} />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function Card({ inv, active, onReply, onDecision, busy }: { inv: Inv; active: boolean; onReply: (t: string) => void; onDecision: (b: { action: string; fee?: number; note?: string }) => void; busy: boolean }) {
  const [text, setText] = useState("");
  const [fee, setFee] = useState(String(inv.offeredFee));
  const [note, setNote] = useState("");
  const [open, setOpen] = useState(false);
  const inProgress = !["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(inv.state);
  const used = inv.offeredFee > inv.standardFee ? Math.round(((inv.offeredFee - inv.standardFee) / Math.max(1, inv.maxFee - inv.standardFee)) * 100) : 0;
  return (
    <article className="rounded-lg border border-neutral-200 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-medium">
            {inv.id} · {inv.creatorName}
          </h3>
          <p className="text-xs text-neutral-500">{inv.creatorEmail}</p>
          {(inv.platform || inv.followers || inv.engagementRate) && (
            <p className="text-xs text-neutral-500">
              {[inv.niche, inv.platform, inv.followers ? `${inv.followers.toLocaleString("en-IN")} followers` : null, inv.engagementRate ? `${inv.engagementRate}% engagement` : null, inv.avgReelViews ? `avg ${inv.avgReelViews.toLocaleString("en-IN")} reel views` : null].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
        <span className={`rounded border px-2 py-0.5 text-xs ${BADGE[inv.state] ?? ""}`}>{inv.state}</span>
      </div>
      <div className="mt-2 text-xs text-neutral-600">
        <div className="flex justify-between">
          <span>standard {inr(inv.standardFee)}</span>
          <span>on the table {inr(inv.offeredFee)}</span>
          <span>approved max {inr(inv.maxFee)}</span>
        </div>
        <div className="mt-1 h-1.5 rounded bg-neutral-200">
          <div className="h-1.5 rounded bg-[#2f7d4f]" style={{ width: `${Math.min(100, used)}%` }} />
        </div>
      </div>
      <p className="mt-1 text-xs text-neutral-500">{inv.replyCount} creator repl{inv.replyCount === 1 ? "y" : "ies"} so far (a human takes over after 5)</p>
      <p className="mt-2 text-sm">{inv.agreedFee !== null ? <>Agreed fee: <b>{inr(inv.agreedFee)}</b></> : inv.doNotContact ? "Do not contact. Nothing sent." : inv.inviteSentAt ? "Invitation sent" : "Waiting to be sent"}</p>
      <ol className="mt-3 space-y-1 border-l-2 border-neutral-200 pl-3 text-xs text-neutral-600">
        {inv.events
          .filter((e) => ["reply_received", "email_sent", "state_changed", "timer", "escalated", "opt_out", "email_blocked"].includes(e.type))
          .map((e, i) => (
            <li key={i}>
              {e.type === "reply_received" && <>Creator: “{String(e.data.text)}”</>}
              {e.type === "email_sent" && <>We sent: {String(e.data.kind)}{e.data.fee ? ` (${inr(Number(e.data.fee))})` : ""}</>}
              {e.type === "state_changed" && <b>{String(e.data.from)} → {String(e.data.to)}</b>}
              {e.type === "timer" && <>Timer: {String(e.data.timer)}</>}
              {e.type === "escalated" && <>Escalated to the manager ({String(e.data.reason)})</>}
              {e.type === "opt_out" && <>Opted out. Nothing more is sent.</>}
              {e.type === "email_blocked" && <>🛡 Stopped by the outbound guard: {String(e.data.reason)}</>}
            </li>
          ))}
      </ol>
      {inv.state === "ESCALATED" && (
        <div className="mt-3 rounded border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
          <b>Waiting for a human.</b> The agent stopped and emailed the manager a summary of the whole conversation:
          <pre className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap font-sans">{inv.messages.find((m) => m.kind === "escalation")?.body ?? "Summary sent to the manager."}</pre>
          <div className="mt-2 grid gap-2">
            <label className="flex items-center gap-2">
              Offer a fee ({inr(inv.standardFee)} to {inr(inv.maxFee)}):
              <input value={fee} onChange={(e) => setFee(e.target.value)} className="w-24 rounded border border-neutral-300 px-2 py-1" inputMode="numeric" />
            </label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Feedback for the agent: how should this be handled next time?" className="rounded border border-neutral-300 p-2" rows={2} />
            <div className="flex flex-wrap gap-2">
              <button disabled={busy} onClick={() => onDecision({ action: "offer", fee: Number(fee), note })} className="rounded bg-[#2f7d4f] px-3 py-1 text-white disabled:opacity-50">
                Offer this fee and hand back to the agent
              </button>
              <button disabled={busy} onClick={() => onDecision({ action: "continue", note })} className="rounded border border-neutral-400 px-3 py-1 disabled:opacity-50">
                Hand back at the current offer
              </button>
              <button disabled={busy} onClick={() => onDecision({ action: "close", note })} className="rounded border border-red-300 px-3 py-1 text-red-800 disabled:opacity-50">
                Close as declined
              </button>
            </div>
          </div>
        </div>
      )}
      {active && inProgress && inv.inviteSentAt && (
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) {
              onReply(text);
              setText("");
            }
          }}
        >
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type the creator's reply…" className="min-w-0 flex-1 rounded border border-neutral-300 px-2 py-1 text-sm" />
          <button disabled={busy} className="rounded bg-[#2f7d4f] px-3 py-1 text-sm text-white disabled:opacity-50">
            Send
          </button>
        </form>
      )}
      <button onClick={() => setOpen(!open)} className="mt-3 text-xs text-[#2f7d4f] underline">
        {open ? "Hide" : "Show"} email thread ({inv.messages.length})
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          {inv.messages.map((m) => (
            <div key={m.id} className={`rounded p-2 text-xs ${m.direction === "out" ? "bg-neutral-50" : "bg-green-50"}`}>
              <div className="font-medium">{m.direction === "out" ? `→ ${m.kind} to ${m.to}` : "← creator reply"}</div>
              <pre className="mt-1 whitespace-pre-wrap font-sans">{m.body}</pre>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}
