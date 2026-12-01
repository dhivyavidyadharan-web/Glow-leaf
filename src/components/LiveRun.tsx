"use client";

import { useCallback, useEffect, useState } from "react";

type Msg = { id: string; direction: "in" | "out"; kind: string; to: string; subject: string; body: string; at: string };
type Ev = { type: string; data: Record<string, unknown>; at: string };
type Inv = {
  id: string;
  creatorName: string;
  state: string;
  standardFee: number;
  maxFee: number;
  offeredFee: number;
  agreedFee: number | null;
  inviteSentAt: string | null;
  messages: Msg[];
  events: Ev[];
};
type View = {
  run: { id: string; status: string; elapsedMin: number; summarySentAt: string | null; errors: { message: string }[]; allSettled: boolean };
  summary: string | null;
  invitations: Inv[];
  runEvents: Ev[];
};
type Problem = { message: string; errors?: { code: string; message: string }[] };

const BADGE: Record<string, string> = {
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
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (id: string) => {
    const res = await fetch(`/api/runs/${id}`).catch(() => null);
    const json = await res?.json().catch(() => null);
    if (json?.ok) setView(json as View);
  }, []);

  useEffect(() => {
    if (!runId) return;
    const first = setTimeout(() => load(runId), 0);
    const t = setInterval(() => load(runId), 4000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [runId, load]);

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

  async function startRun(init: RequestInit) {
    const json = await call("/api/upload", init);
    if (json?.runId) {
      setRunId(json.runId);
      try {
        localStorage.setItem("glowleaf-run", json.runId);
      } catch {}
      await load(json.runId);
    }
  }

  async function sample() {
    const { buildDemo } = await import("@/lib/demo");
    const d = buildDemo();
    await startRun({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ creators: d.creators, invitations: d.invitations }) });
  }

  const act = async (url: string, body?: object) => {
    await call(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    if (runId) await load(runId);
  };

  return (
    <div>
      <section className="mb-4 rounded-lg border border-neutral-200 p-4">
        <h2 className="font-medium">Live run (saved in the database)</h2>
        <p className="mt-1 text-sm text-neutral-600">
          Upload a roster. Invitations are sent, replies are read and processed on every tick, and one summary goes out when everything is settled. Real email
          is sent only to allow-listed addresses; others are recorded but not delivered.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input
            type="file"
            accept=".xlsx"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const form = new FormData();
              form.append("file", f);
              startRun({ method: "POST", body: form });
            }}
            className="text-sm file:mr-3 file:rounded file:border-0 file:bg-[#2f7d4f] file:px-3 file:py-2 file:text-white"
          />
          <button onClick={sample} disabled={busy} className="rounded border border-[#2f7d4f] px-3 py-2 text-sm text-[#2f7d4f] disabled:opacity-50">
            Start with the sample roster
          </button>
        </div>
      </section>

      {problem && (
        <section className="mb-4 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-900">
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
          <section className="mb-4 rounded-lg border border-neutral-200 p-4">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">Run {view.run.id.slice(0, 8)}</span>
              <span className={`rounded border px-2 py-0.5 text-xs ${view.run.status === "COMPLETED" ? BADGE.CONFIRMED : view.run.status === "REJECTED" ? BADGE.DECLINED : BADGE.PENDING}`}>{view.run.status}</span>
              <span className="text-neutral-500">{view.run.elapsedMin} min since upload (cut-off 120)</span>
            </div>
            {view.run.status === "ACTIVE" && (
              <div className="mt-3 flex flex-wrap gap-2 text-sm">
                <button disabled={busy} onClick={() => act(`/api/runs/${runId}/tick`)} className="rounded bg-[#2f7d4f] px-3 py-1.5 text-white disabled:opacity-50">
                  Run tick now
                </button>
                <span className="self-center text-neutral-500">Fast-forward the clock:</span>
                {[45, 45, 15, 30].map((m, i) => (
                  <button key={i} disabled={busy} onClick={() => act(`/api/runs/${runId}/advance`, { minutes: m })} className="rounded border border-neutral-300 px-3 py-1.5 disabled:opacity-50">
                    +{m} min
                  </button>
                ))}
              </div>
            )}
            {view.run.status === "REJECTED" && (
              <ul className="mt-2 list-disc pl-5 text-sm text-red-800">
                {view.run.errors.map((e, i) => (
                  <li key={i}>{e.message}</li>
                ))}
              </ul>
            )}
            {view.summary && (
              <div className="mt-3">
                <p className="text-xs text-neutral-500">Summary email {view.run.summarySentAt ? "(sent once)" : "(ready)"}. Subject: Creator outreach summary</p>
                <pre className="mt-1 overflow-x-auto rounded bg-neutral-50 p-3 font-mono text-sm">{view.summary}</pre>
              </div>
            )}
          </section>

          <section className="grid gap-4 md:grid-cols-2">
            {view.invitations.map((inv) => (
              <Card key={inv.id} inv={inv} active={view.run.status === "ACTIVE"} onReply={(text) => act(`/api/runs/${runId}/reply`, { inviteId: inv.id, text })} busy={busy} />
            ))}
          </section>
        </>
      )}
    </div>
  );
}

function Card({ inv, active, onReply, busy }: { inv: Inv; active: boolean; onReply: (t: string) => void; busy: boolean }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const open_ = !["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"].includes(inv.state);
  return (
    <article className="rounded-lg border border-neutral-200 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-medium">
            {inv.id} · {inv.creatorName}
          </h3>
          <p className="text-xs text-neutral-500">
            standard {inr(inv.standardFee)} · approved max {inr(inv.maxFee)} · on the table {inr(inv.offeredFee)}
          </p>
        </div>
        <span className={`rounded border px-2 py-0.5 text-xs ${BADGE[inv.state] ?? ""}`}>{inv.state}</span>
      </div>
      <p className="mt-2 text-sm">{inv.agreedFee !== null ? <>Agreed fee: <b>{inr(inv.agreedFee)}</b></> : inv.inviteSentAt ? "Invitation sent" : "Waiting to be sent"}</p>
      <ol className="mt-3 space-y-1 border-l-2 border-neutral-200 pl-3 text-xs text-neutral-600">
        {inv.events
          .filter((e) => ["reply_received", "email_sent", "state_changed", "timer", "escalated", "opt_out", "email_blocked"].includes(e.type))
          .map((e, i) => (
            <li key={i}>
              {e.type === "reply_received" && <>Creator: “{String(e.data.text)}”</>}
              {e.type === "email_sent" && <>We sent: {String(e.data.kind)}{e.data.fee ? ` (${inr(Number(e.data.fee))})` : ""}</>}
              {e.type === "state_changed" && <b>{String(e.data.from)} → {String(e.data.to)}</b>}
              {e.type === "timer" && <>Timer: {String(e.data.timer)}</>}
              {e.type === "escalated" && <>Escalated to manager ({String(e.data.reason)})</>}
              {e.type === "opt_out" && <>Opted out. Nothing more is sent.</>}
              {e.type === "email_blocked" && <>🛡 Blocked by the outbound guard: {String(e.data.reason)}</>}
            </li>
          ))}
      </ol>
      {active && open_ && inv.inviteSentAt && (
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
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Simulate the creator's reply…" className="min-w-0 flex-1 rounded border border-neutral-300 px-2 py-1 text-sm" />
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
            <div key={m.id} className="rounded bg-neutral-50 p-2 text-xs">
              <div className="font-medium">{m.direction === "out" ? `→ ${m.kind} to ${m.to}` : `← reply from ${m.to === "" ? "creator" : "creator"}`}</div>
              <pre className="mt-1 whitespace-pre-wrap font-sans">{m.body}</pre>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}
