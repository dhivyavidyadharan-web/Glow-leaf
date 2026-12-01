"use client";

import { useEffect, useState } from "react";

type Ins = {
  totals: Record<string, number>;
  replyRate: number | null;
  counters: { used: number; accepted: number; acceptedRate: number | null };
  avgAgreedVsStandard: number | null;
  escalations: Record<string, number>;
  feedback?: { inviteId: string | null; note: string; action: string; at: string }[];
  advice: string[];
  note: string;
};

export default function Insights() {
  const [data, setData] = useState<Ins | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/insights")
      .then((r) => r.json())
      .then((j) => (j.ok ? setData(j) : setError(j.errors?.[0]?.message ?? "Could not load insights.")))
      .catch(() => setError("Could not reach the server."));
  }, []);

  if (error) return <p className="rounded border border-neutral-300 p-4 text-sm text-neutral-700">{error}</p>;
  if (!data) return <p className="text-sm text-neutral-500">Loading…</p>;

  return (
    <section className="rounded-lg border border-neutral-200 p-4">
      <h2 className="font-medium">What the system has learned from past runs</h2>
      <p className="mt-1 text-sm text-neutral-600">{data.note}</p>
      <div className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        {(["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"] as const).map((k) => (
          <div key={k} className="rounded border border-neutral-200 p-3">
            <div className="text-xs text-neutral-500">{k}</div>
            <div className="text-xl font-semibold">{data.totals[k] ?? 0}</div>
          </div>
        ))}
      </div>
      <ul className="mt-4 space-y-1 text-sm">
        <li>Reply rate: {data.replyRate === null ? "n/a" : `${data.replyRate}%`}</li>
        <li>
          Counters at the approved max: {data.counters.accepted} of {data.counters.used} accepted{data.counters.acceptedRate !== null ? ` (${data.counters.acceptedRate}%)` : ""}
        </li>
        <li>Average agreed fee vs standard: {data.avgAgreedVsStandard === null ? "n/a" : `${data.avgAgreedVsStandard}%`}</li>
        <li>Escalations: {Object.keys(data.escalations).length ? Object.entries(data.escalations).map(([k, v]) => `${k} ${v}`).join(", ") : "none yet"}</li>
      </ul>
      {data.feedback && data.feedback.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-medium">Feedback left by managers</h3>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
            {data.feedback.map((f, k) => (
              <li key={k}>
                {f.inviteId ? `${f.inviteId}: ` : ""}
                {f.note} <span className="text-xs text-neutral-500">({f.action})</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3 className="mt-4 text-sm font-medium">Suggestions for the manager</h3>
      <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
        {data.advice.map((a, i) => (
          <li key={i}>{a}</li>
        ))}
      </ul>
    </section>
  );
}
