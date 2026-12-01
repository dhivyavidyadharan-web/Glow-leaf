"use client";

import { useState } from "react";
import Insights from "@/components/Insights";
import LiveRun from "@/components/LiveRun";

type Email = { to: string; subject: string; body: string; kind: string; inviteId: string | null; audience: string; atMinute: number };
type Ev = { atMinute: number; inviteId: string | null; type: string; detail?: Record<string, unknown> };
type Inv = {
  invite_id: string;
  creator_name: string;
  status: string;
  agreed_fee: number | null;
  offered_fee: number;
  standard_fee: number;
  max_fee: number;
  guardrails: string[];
};
type Result = { ok: true; summary: string; invitations: Inv[]; emails: Email[]; events: Ev[] };
type Failure = { ok: false; errors: { code: string; sheet: string; row: number | null; message: string }[]; rejectionEmail?: { to: string; subject: string; body: string } | null };

const BADGE: Record<string, string> = {
  CONFIRMED: "bg-green-100 text-green-800 border-green-300",
  DECLINED: "bg-red-100 text-red-800 border-red-300",
  NO_RESPONSE: "bg-gray-100 text-gray-700 border-gray-300",
  ESCALATED: "bg-amber-100 text-amber-900 border-amber-300",
};
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export default function Dashboard() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [tab, setTab] = useState<"demo" | "live" | "insights">("live");

  async function handle(res: Response) {
    const json = await res.json().catch(() => null);
    setResult(null);
    setFailure(null);
    setMessage(null);
    if (json?.ok) setResult(json as Result);
    else if (json?.errors) setFailure(json as Failure);
    else setMessage("The server returned an unexpected response.");
  }

  async function runDemo() {
    setBusy(true);
    try {
      const { buildDemo } = await import("@/lib/demo");
      await handle(await fetch("/api/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(buildDemo()) }));
    } catch {
      setMessage("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      await handle(await fetch("/api/run", { method: "POST", body: form }));
    } catch {
      setMessage("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const counts = result?.invitations.reduce<Record<string, number>>((a, i) => ((a[i.status] = (a[i.status] ?? 0) + 1), a), {});

  return (
    <main className="mx-auto max-w-5xl px-4 py-8 text-neutral-900">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold text-[#2f7d4f]">Glowleaf creator outreach</h1>
        <p className="mt-1 text-sm text-neutral-600">
          Upload a roster and the system emails each creator, handles replies and negotiation within the approved fees, and reports back once.
          Code decides; the AI only reads replies.
        </p>
      </header>

      <nav className="mb-6 flex gap-2 border-b border-neutral-200 text-sm">
        {([["live", "Campaign dashboard"], ["demo", "Quick demo"], ["insights", "Insights"]] as const).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-3 py-2 ${tab === k ? "border-[#2f7d4f] font-medium text-[#2f7d4f]" : "border-transparent text-neutral-600"}`}>
            {label}
          </button>
        ))}
      </nav>

      {tab === "live" && <LiveRun />}
      {tab === "insights" && <Insights />}
      {tab === "demo" && (
      <>
      <section className="mb-6 grid gap-4 sm:grid-cols-2">
        <div className="rounded-lg border border-neutral-200 p-4">
          <h2 className="font-medium">Try it</h2>
          <p className="mt-1 text-sm text-neutral-600">Runs a simulated 15-creator campaign with 20 tricky replies (counters, exclusivity, opt-out, prompt injection, Hinglish). Nothing is really sent.</p>
          <button onClick={runDemo} disabled={busy} className="mt-3 rounded bg-[#2f7d4f] px-4 py-2 text-sm text-white disabled:opacity-50">
            {busy ? "Running…" : "Run simulated campaign"}
          </button>
        </div>
        <div className="rounded-lg border border-neutral-200 p-4">
          <h2 className="font-medium">Preview your roster</h2>
          <p className="mt-1 text-sm text-neutral-600">Upload the .xlsx (sheets Creators and Invitations). It is validated first; a bad file sends nothing.</p>
          <input
            type="file"
            accept=".xlsx"
            disabled={busy}
            onChange={(e) => upload(e.target.files?.[0])}
            className="mt-3 block w-full text-sm file:mr-3 file:rounded file:border-0 file:bg-[#2f7d4f] file:px-3 file:py-2 file:text-white"
          />
        </div>
      </section>

      {message && <p className="mb-4 rounded border border-red-300 bg-red-50 p-3 text-sm text-red-800">{message}</p>}

      {failure && (
        <section className="mb-6 rounded-lg border border-red-300 bg-red-50 p-4">
          <h2 className="font-medium text-red-800">File rejected. Nothing was sent to any creator.</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-red-900">
            {failure.errors.map((e, i) => (
              <li key={i}>
                <span className="font-mono text-xs">{e.code}</span> {e.message}
              </li>
            ))}
          </ul>
          {failure.rejectionEmail && (
            <p className="mt-3 text-sm text-red-900">
              Manager notified: <b>{failure.rejectionEmail.subject}</b> → {failure.rejectionEmail.to}
            </p>
          )}
        </section>
      )}

      {result && (
        <>
          <section className="mb-6 rounded-lg border border-neutral-200 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-medium">Summary email</h2>
              {counts && Object.entries(counts).map(([k, v]) => (
                <span key={k} className={`rounded border px-2 py-0.5 text-xs ${BADGE[k]}`}>
                  {k} {v}
                </span>
              ))}
            </div>
            <p className="mt-2 text-xs text-neutral-500">Subject: Creator outreach summary</p>
            <pre className="mt-1 overflow-x-auto rounded bg-neutral-50 p-3 font-mono text-sm">{result.summary}</pre>
          </section>

          <section className="grid gap-4 md:grid-cols-2">
            {result.invitations.map((inv) => (
              <InvitationCard key={inv.invite_id} inv={inv} emails={result.emails.filter((e) => e.inviteId === inv.invite_id)} events={result.events.filter((e) => e.inviteId === inv.invite_id)} />
            ))}
          </section>
        </>
      )}
      </>
      )}
    </main>
  );
}

function InvitationCard({ inv, emails, events }: { inv: Inv; emails: Email[]; events: Ev[] }) {
  const [open, setOpen] = useState(false);
  return (
    <article className="rounded-lg border border-neutral-200 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-medium">
            {inv.invite_id} · {inv.creator_name}
          </h3>
          <p className="text-xs text-neutral-500">
            standard {inr(inv.standard_fee)} · approved max {inr(inv.max_fee)}
          </p>
        </div>
        <span className={`rounded border px-2 py-0.5 text-xs ${BADGE[inv.status] ?? ""}`}>{inv.status}</span>
      </div>
      <p className="mt-2 text-sm">{inv.agreed_fee !== null ? <>Agreed fee: <b>{inr(inv.agreed_fee)}</b></> : "No fee agreed"}</p>
      {inv.guardrails.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-neutral-600">
          {inv.guardrails.map((g) => (
            <li key={g}>🛡 {g}</li>
          ))}
        </ul>
      )}
      <ol className="mt-3 space-y-1 border-l-2 border-neutral-200 pl-3 text-xs text-neutral-600">
        {events
          .filter((e) => ["reply_received", "email_sent", "state_changed", "timer", "escalated", "opt_out"].includes(e.type))
          .map((e, i) => (
            <li key={i}>
              <span className="text-neutral-400">{Math.round(e.atMinute)}m</span> {describe(e)}
            </li>
          ))}
      </ol>
      <button onClick={() => setOpen(!open)} className="mt-3 text-xs text-[#2f7d4f] underline">
        {open ? "Hide" : "Show"} email thread ({emails.length})
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          {emails.map((e, i) => (
            <div key={i} className="rounded bg-neutral-50 p-2 text-xs">
              <div className="font-medium">
                {e.kind} → {e.to}
              </div>
              <div className="text-neutral-500">{e.subject}</div>
              <pre className="mt-1 whitespace-pre-wrap font-sans">{e.body}</pre>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}

function describe(e: Ev): string {
  const d = e.detail ?? {};
  switch (e.type) {
    case "reply_received":
      return `Creator replied: “${String(d.text)}”`;
    case "email_sent":
      return `We sent: ${String(d.kind)}${d.fee ? ` (${inr(Number(d.fee))})` : ""}`;
    case "state_changed":
      return `${String(d.from)} → ${String(d.to)}`;
    case "timer":
      return `Timer: ${String(d.timer)}`;
    case "escalated":
      return `Escalated to manager (${String(d.reason)})`;
    case "opt_out":
      return "Opted out. Nothing more will be sent";
    default:
      return e.type;
  }
}
