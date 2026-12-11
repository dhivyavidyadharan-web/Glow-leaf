"use client";

import { useCallback, useEffect, useState } from "react";
import { Avatar, Counter, Ring, STAGE_STYLE } from "@/components/ui";
import { LEAD_TIME_DAYS, STAGES, daysUntil, fromLive, fromQuick, inr, quality, statsOf, type CampaignView, type CreatorView } from "@/lib/view";

type RunRow = { id: string; status: string; name: string; creators: number; replied: number; confirmed: number; needsYou: number; committed: number; totalBudget: number | null };
type Insights = {
  totals: Record<string, number>;
  replyRate: number | null;
  counters: { used: number; accepted: number; acceptedRate: number | null };
  feedback?: { inviteId: string | null; note: string; action: string }[];
  tactics?: { key: string; kind: string; label: string; sent: number; replyRate: number; dealRate: number; best: boolean }[];
  advice: string[];
};

export default function Dashboard() {
  const [campaign, setCampaign] = useState<CampaignView | null>(null);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [runId, setRunId] = useState<string | null>(() => {
    try {
      return typeof window === "undefined" ? null : localStorage.getItem("glowleaf-run");
    } catch {
      return null;
    }
  });
  const [offline, setOffline] = useState(false);
  const [realMail, setRealMail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [insights, setInsights] = useState<Insights | null>(null);
  const [form, setForm] = useState({ name: "", goLive: "", budget: "", maxPerCreator: "", reels: 1, posts: 0, stories: 0, email: "", about: "", creatorEmail: "" });
  const [file, setFile] = useState<File | null>(null);

  // ---------- loading ----------
  const loadRuns = useCallback(async () => {
    const j = await fetch("/api/runs").then((r) => r.json()).catch(() => null);
    if (j?.ok) {
      setRuns(j.runs);
      setRealMail(!!j.realMail);
    } else if (j?.errors?.[0]?.code === "NOT_CONFIGURED") setOffline(true);
  }, []);

  const load = useCallback(async (id: string) => {
    const j = await fetch(`/api/runs/${id}`).then((r) => r.json()).catch(() => null);
    if (j?.ok) setCampaign(fromLive(j));
  }, []);

  const loadInsights = useCallback(async () => {
    const j = await fetch("/api/insights").then((r) => r.json()).catch(() => null);
    if (j?.ok) setInsights(j);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      loadRuns();
      loadInsights();
    }, 0);
    return () => clearTimeout(t);
  }, [loadRuns, loadInsights]);

  useEffect(() => {
    if (!runId) return;
    const first = setTimeout(() => load(runId), 0);
    const poll = setInterval(() => load(runId), 4000);
    return () => {
      clearTimeout(first);
      clearInterval(poll);
    };
  }, [runId, load]);

  // With real email on, the open dashboard also asks the agent to check the inbox every 20 seconds (GitHub does it every 5 minutes anyway).
  const watching = realMail && campaign?.status === "ACTIVE";
  useEffect(() => {
    if (!runId || !watching) return;
    let running = false;
    const t = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await fetch(`/api/runs/${runId}/tick`, { method: "POST" });
      } catch {
        // the next round will try again
      }
      running = false;
    }, 20000);
    return () => clearInterval(t);
  }, [runId, watching]);

  // ---------- actions ----------
  function select(id: string) {
    setRunId(id);
    setCampaign(null);
    setOpen(null);
    try {
      localStorage.setItem("glowleaf-run", id);
    } catch {}
  }

  async function post(url: string, body?: object) {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }).catch(() => null);
    return res?.json().catch(() => null);
  }

  async function startLive(init: RequestInit) {
    setBusy(true);
    setProblem(null);
    setProgress("Reading your file and sending the first emails…");
    const j = await fetch("/api/upload", init).then((r) => r.json()).catch(() => null);
    setBusy(false);
    setProgress(null);
    if (j?.runId && j.ok !== false) {
      select(j.runId);
      await loadRuns();
      return j.runId as string;
    }
    if (j?.runId) {
      select(j.runId); // a rejected file is saved too, so the problems can be shown
      await loadRuns();
    }
    const errs: { sheet?: string; message: string }[] = j?.errors ?? [];
    const settingsErrs = errs.filter((e) => e.sheet === "Campaign");
    setProblem(
      settingsErrs.length
        ? settingsErrs.map((e) => e.message).join(" ")
        : errs.length > 1
          ? `Your file has ${errs.length} problems, so nothing was sent. Nothing leaves until the whole file is right.`
          : (errs[0]?.message ?? "Something went wrong."),
    );
    return null;
  }

  async function playToEnd(id: string) {
    setBusy(true);
    try {
      for (let i = 0; i < 40; i++) {
        setProgress(`The agent is talking to creators… ${i + 1}`);
        const j = await post(`/api/runs/${id}/autoplay`);
        if (!j?.ok) {
          setProblem(j?.errors?.[0]?.message ?? "The simulation paused. Press the button again to continue.");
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
      await loadInsights();
    }
  }

  async function runQuick(init: RequestInit, meta: Parameters<typeof fromQuick>[1]) {
    setBusy(true);
    setProblem(null);
    setProgress("The agent is working through the sample campaign…");
    const j = await fetch("/api/run", init).then((r) => r.json()).catch(() => null);
    setBusy(false);
    setProgress(null);
    if (j?.ok) {
      setRunId(null);
      setCampaign(fromQuick(j, meta));
    } else if (j?.errors) {
      setCampaign(null);
      setProblem(j.errors.length > 1 ? `Your file has ${j.errors.length} problems, so nothing was sent.` : j.errors[0].message);
    } else setProblem("Could not reach the server.");
  }

  async function sample() {
    if (offline) {
      const { buildDemo } = await import("@/lib/demo");
      const d = buildDemo();
      const meta: Record<string, { email: string; liveDate: string }> = {};
      d.invitations.forEach((i) => {
        const c = d.creators.find((x) => x.creator_id === i.creator_id);
        meta[i.invite_id] = { email: c?.email ?? "", liveDate: i.post_deadline };
      });
      await runQuick({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(d) }, meta);
      return;
    }
    const { sampleCampaign } = await import("@/lib/mockRoster");
    const id = await startLive({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sampleCampaign()) });
    if (id) await playToEnd(id);
  }

  async function startCampaign() {
    if (!file) {
      setProblem("Choose your creators sheet first. It is an Excel file with names and emails.");
      return;
    }
    const fd = new FormData();
    fd.append("file", file);
    const fields: Record<string, string> = {
      campaign_name: form.name,
      go_live: form.goLive,
      budget: form.budget,
      max_per_creator: form.maxPerCreator,
      reels: String(form.reels),
      posts: String(form.posts),
      stories: String(form.stories),
      manager_email: form.email,
      about: form.about,
      creator_email: form.creatorEmail,
    };
    for (const [k, v] of Object.entries(fields)) if (v !== "") fd.append(k, v);
    const id = await startLive({ method: "POST", body: fd });
    if (id) setFile(null);
  }

  async function act(path: string, body?: object) {
    if (!runId) return;
    setBusy(true);
    await post(`/api/runs/${runId}/${path}`, body);
    await load(runId);
    await loadRuns();
    setBusy(false);
  }

  // ---------- derived ----------
  const stats = campaign ? statsOf(campaign) : null;
  const liveDates = campaign?.creators.map((c) => daysUntil(c.liveDate)).filter((d): d is number => d !== null) ?? [];
  const nearest = liveDates.length ? Math.min(...liveDates) : null;
  const selected = campaign?.creators.find((c) => c.id === open) ?? null;
  const working = busy || campaign?.status === "ACTIVE";

  return (
    <>
      <div className="aurora" aria-hidden>
        <div className="blob a" />
        <div className="blob b" />
        <div className="blob c" />
      </div>

      <main className="mx-auto w-full min-w-0 max-w-7xl px-4 pb-24 pt-6 sm:px-8">
        {/* Header */}
        <header className="rise mb-8 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-pink-400 to-violet-600 text-xl shadow-lg shadow-fuchsia-900/40">✨</div>
            <div>
              <h1 className="text-xl font-bold leading-none">
                <span className="grad-text">Glowleaf</span> <span className="font-medium">Outreach</span>
              </h1>
              <p className="muted text-xs">Your creator outreach agent</p>
            </div>
          </div>
          <div className="glass flex items-center gap-2 px-4 py-2 text-sm">
            {working ? <span className="pulse-dot" /> : <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />}
            {working ? "Agent is working" : "Agent is ready"}
          </div>
        </header>

        {/* Hero */}
        <section
          className={`glass rise p-6 sm:p-10 ${drag ? "ring-2 ring-pink-400" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            const f = e.dataTransfer.files?.[0];
            if (f) setFile(f);
          }}
        >
          <div className="grid items-start gap-8 lg:grid-cols-[1.05fr_1fr]">
            <div>
              <h2 className="text-3xl font-extrabold leading-tight sm:text-5xl">
                Tell us the campaign.
                <br />
                <span className="grad-text">The agent does the rest.</span>
              </h2>
              <p className="muted mt-4 max-w-xl text-base sm:text-lg">
                Add your creators and your budget. The agent emails every creator, replies whenever they write back, talks through the fee and what they will deliver, and stays inside your budget.
              </p>
              <div className="mt-6 grid grid-cols-2 gap-3">
                {[
                  ["1", "You set the campaign", "Name, go-live date, budget, deliverables"],
                  ["2", "It reaches out", "Personal emails, a reminder after 1 day"],
                  ["3", "It negotiates", "Fee and deliverables, never past your budget"],
                  ["4", "You see the rundown", "Reached, replied, confirmed, spend"],
                ].map(([n, t, dsc], i) => (
                  <div key={n} className="rise rounded-2xl border border-white/10 bg-white/5 p-4" style={{ animationDelay: `${i * 90}ms` }}>
                    <div className="mb-2 grid h-7 w-7 place-items-center rounded-full bg-gradient-to-br from-pink-400 to-violet-600 text-xs font-bold">{n}</div>
                    <div className="text-sm font-semibold">{t}</div>
                    <div className="muted mt-0.5 text-xs">{dsc}</div>
                  </div>
                ))}
              </div>
              <button className="btn-ghost mt-5" onClick={sample} disabled={busy}>
                ▶ Watch a sample campaign
              </button>
            </div>

            <form
              className="rounded-3xl border border-white/15 bg-black/20 p-5"
              onSubmit={(e) => {
                e.preventDefault();
                startCampaign();
              }}
            >
              <h3 className="text-lg font-bold">New campaign</h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field label="Campaign name">
                  <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Monsoon shampoo launch" className="w-full px-3 py-2 text-sm" />
                </Field>
                <Field label="Goes live on">
                  <input type="date" value={form.goLive} onChange={(e) => setForm({ ...form, goLive: e.target.value })} className="w-full px-3 py-2 text-sm" />
                </Field>
                <Field label="Total budget (₹)">
                  <input inputMode="numeric" value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} placeholder="150000" className="w-full px-3 py-2 text-sm" />
                </Field>
                <Field label="Most for one creator (₹)" hint="Optional">
                  <input inputMode="numeric" value={form.maxPerCreator} onChange={(e) => setForm({ ...form, maxPerCreator: e.target.value })} placeholder="Share of budget" className="w-full px-3 py-2 text-sm" />
                </Field>
              </div>
              <div className="mt-3">
                <div className="muted mb-1 text-xs">What do you want from each creator?</div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ["reels", "🎬 Reels"],
                      ["posts", "🖼 Static posts"],
                      ["stories", "📱 Stories"],
                    ] as const
                  ).map(([k, label]) => (
                    <label key={k} className="rounded-xl border border-white/15 bg-white/5 p-2 text-xs">
                      {label}
                      <input type="number" min={0} max={10} value={form[k]} onChange={(e) => setForm({ ...form, [k]: Math.max(0, Number(e.target.value) || 0) })} className="mt-1 w-full px-2 py-1 text-sm" />
                    </label>
                  ))}
                </div>
              </div>
              <div className="mt-3">
                <Field label="About the product" hint="Optional, one or two lines for the invitation">
                  <textarea value={form.about} onChange={(e) => setForm({ ...form, about: e.target.value })} rows={2} maxLength={500} placeholder="A lightweight serum made for monsoon skin, launching this month." className="w-full px-3 py-2 text-sm" />
                </Field>
              </div>
              <div className="mt-3">
                <Field label="Your email" hint="Only used if the agent needs you">
                  <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="you@brand.com" className="w-full px-3 py-2 text-sm" />
                </Field>
              </div>
              <div className="mt-3">
                <Field label="Send creator emails to (optional)" hint="Leave empty to email the addresses in your sheet. Type an inbox here to receive every creator email there, so you can read and reply to them.">
                  <input type="email" value={form.creatorEmail} onChange={(e) => setForm({ ...form, creatorEmail: e.target.value })} placeholder="inbox you can read" className="w-full px-3 py-2 text-sm" />
                </Field>
              </div>
              <label className="mt-3 flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-white/25 bg-white/5 p-3 text-sm">
                <span className="text-xl">📄</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{file ? file.name : "Choose your creators sheet"}</span>
                  <span className="muted block text-xs">Excel with names and emails (or drop it on this card)</span>
                </span>
                <input type="file" accept=".xlsx" className="hidden" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
              <button className="btn mt-4 w-full" disabled={busy || offline}>
                🚀 Start outreach
              </button>
              {offline && <p className="mt-2 text-xs text-amber-200">Starting a real campaign needs the database, which isn&apos;t connected here yet. Try the sample campaign instead.</p>}
            </form>
          </div>

          {runs.filter((r) => r.status !== "REJECTED" || r.id === runId).length > 0 && (
            <div className="mt-6">
              <div className="muted mb-2 text-xs">Your campaigns</div>
              <div className="flex gap-3 overflow-x-auto pb-2">
                {runs.filter((r) => r.status !== "REJECTED" || r.id === runId).slice(0, 8).map((r) => (
                  <button key={r.id} onClick={() => select(r.id)} className={`chip-move min-w-[220px] max-w-[260px] rounded-2xl border p-3 text-left ${r.id === runId ? "border-pink-400 bg-pink-500/15" : "border-white/15 bg-white/5"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-semibold">{r.name}</span>
                      <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px]">{r.status === "COMPLETED" ? "done" : r.status === "REJECTED" ? "fix file" : r.status === "ACTIVE" ? "running" : r.status.toLowerCase()}</span>
                    </div>
                    <div className="muted mt-1 text-xs">
                      {r.confirmed} of {r.creators} confirmed{r.replied ? ` · ${r.replied} replied` : ""}
                      {r.needsYou ? ` · ${r.needsYou} need you` : ""}
                    </div>
                    <div className="mt-1 text-xs">
                      {inr(r.committed)}
                      {r.totalBudget ? ` of ${inr(r.totalBudget)}` : ""}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {progress && (
          <div className="glass pop mt-4 flex items-center gap-3 px-5 py-3 text-sm">
            <span className="pulse-dot" />
            {progress}
          </div>
        )}
        {problem && <div className="pop mt-4 rounded-2xl border border-rose-400/50 bg-rose-500/15 px-5 py-3 text-sm text-rose-100">{problem}</div>}
        {offline && !campaign && (
          <div className="mt-4 rounded-2xl border border-amber-300/40 bg-amber-400/10 px-5 py-3 text-sm text-amber-100">
            Saved campaigns need the database, which isn&apos;t connected here yet. You can still watch the sample campaign.
          </div>
        )}

        {/* Rejected file */}
        {campaign?.status === "REJECTED" && (
          <section className="glass rise mt-6 border-rose-400/40 p-6">
            <h3 className="text-xl font-bold">🛑 We couldn&apos;t use this file, so nothing was sent</h3>
            <p className="muted mt-1 text-sm">No creator was emailed. Fix the points below and upload it again.</p>
            <ul className="mt-3 space-y-1.5 text-sm">
              {campaign.errors.map((e, i) => (
                <li key={i} className="flex gap-2">
                  <span className="text-rose-300">•</span>
                  {e.message}
                </li>
              ))}
            </ul>
            {campaign.rejectionEmail && (
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer text-pink-200">See the note we emailed you about this</summary>
                <pre className="muted mt-2 whitespace-pre-wrap font-sans">{campaign.rejectionEmail}</pre>
              </details>
            )}
          </section>
        )}

        {campaign && stats && campaign.status !== "REJECTED" && (
          <>
            {campaign.campaign && <Rundown c={campaign} />}

            {/* Dates */}
            {nearest !== null && !campaign.campaign && (
              <section className="rise mt-6 flex flex-wrap gap-3 text-sm">
                <div className="glass px-4 py-2">
                  🗓 Goes live in <b>{nearest}</b> day{nearest === 1 ? "" : "s"}
                </div>
                <div className={`glass px-4 py-2 ${nearest - LEAD_TIME_DAYS < 0 ? "border-rose-400/60" : ""}`}>
                  {nearest - LEAD_TIME_DAYS < 0 ? (
                    <>⏳ The talking window has closed. It&apos;s too late to confirm new creators.</>
                  ) : (
                    <>
                      ⏳ Talks close in <b>{nearest - LEAD_TIME_DAYS}</b> day{nearest - LEAD_TIME_DAYS === 1 ? "" : "s"} <span className="muted">(creators need {LEAD_TIME_DAYS} days to make &amp; approve content)</span>
                    </>
                  )}
                </div>
              </section>
            )}

            {/* Stats */}
            <section className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-5">
              <Stat label="Emails sent" value={campaign.emailsSent} emoji="📨" delay={0} />
              <Stat label="Replies" value={stats.replied} emoji="💬" note={`${stats.replyRate}% of creators`} delay={80} />
              <Stat label="Deals confirmed" value={stats.confirmed} emoji="🎉" delay={160} good />
              <Stat label="Needs you" value={stats.needs} emoji="🙋" delay={240} warn={stats.needs > 0} />
              <div className="glass rise col-span-2 flex items-center gap-4 p-5 lg:col-span-1" style={{ animationDelay: "320ms" }}>
                <Ring pct={stats.ceiling ? Math.round((stats.spent / stats.ceiling) * 100) : 0}>
                  <span className="text-xs">{stats.ceiling ? Math.round((stats.spent / stats.ceiling) * 100) : 0}%</span>
                </Ring>
                <div>
                  <div className="muted text-xs">{campaign.campaign ? "Of campaign budget used" : "Of approved budget used"}</div>
                  <div className="text-lg font-bold">
                    <Counter value={stats.spent} prefix="₹" />
                  </div>
                  <div className="text-xs text-emerald-300">{stats.budgetLeft !== null ? `${inr(stats.budgetLeft)} left` : `Saved ${inr(stats.saved)}`}</div>
                </div>
              </div>
            </section>

            {/* Controls */}
            {campaign.source === "live" && campaign.status === "ACTIVE" && (
              <section className="rise mt-5 flex flex-wrap gap-3">
                {!realMail && (
                  <button className="btn" disabled={busy} onClick={() => runId && playToEnd(runId)}>
                    ▶ Let the agent finish (sample creators reply)
                  </button>
                )}
                <button className="btn-ghost" disabled={busy} onClick={() => act("tick")}>
                  🔄 Check for new replies
                </button>
                {!realMail && (
                  <button className="btn-ghost" disabled={busy} onClick={() => act("advance", { minutes: 45 })}>
                    ⏩ Skip ahead
                  </button>
                )}
                {realMail && <span className="muted self-center text-sm">📬 Real email is on: replies from creators are picked up automatically.</span>}
              </section>
            )}

            {/* Pipeline */}
            <section className="mt-8">
              <h3 className="mb-3 text-xl font-bold">Where every creator is</h3>
              <div className="flex gap-4 overflow-x-auto pb-3 xl:grid xl:grid-cols-6 xl:overflow-visible">
                {STAGES.map((s, si) => {
                  const list = campaign.creators.filter((c) => c.stage === s.key);
                  return (
                    <div key={s.key} className="glass rise min-w-[240px] p-3 xl:min-w-0" style={{ animationDelay: `${si * 70}ms` }}>
                      <div className="mb-1 flex items-center justify-between">
                        <div className="flex items-center gap-2 text-sm font-semibold">
                          <span className="h-2.5 w-2.5 rounded-full" style={{ background: STAGE_STYLE[s.key].dot }} />
                          {s.title}
                        </div>
                        <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs">{list.length}</span>
                      </div>
                      <p className="muted mb-3 text-[11px]">
                        {s.emoji} {s.hint}
                      </p>
                      <div className="space-y-2">
                        {list.length === 0 && <div className="muted rounded-xl border border-dashed border-white/15 p-3 text-center text-xs">Nobody here</div>}
                        {list.map((c) => (
                          <button key={c.id} onClick={() => setOpen(c.id)} className="chip-move pop flex w-full items-center gap-2 rounded-xl border border-white/15 bg-white/[0.07] p-2 text-left" style={{ boxShadow: `0 0 0 1px ${STAGE_STYLE[c.stage].ring}` }}>
                            <Avatar name={c.name} size={34} />
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium">{c.name}</div>
                              <div className="muted truncate text-[11px]">{c.agreed !== null ? `Agreed ${inr(c.agreed)}` : `Offer ${inr(c.offered)} · max ${inr(c.maxFee)}`}</div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Panels */}
            <section className="mt-8 grid gap-4 lg:grid-cols-2">
              <SafetyPanel campaign={campaign} />
              <RiskPanel campaign={campaign} nearest={nearest} />
              <LearningPanel insights={insights} />
            </section>

            {campaign.summary && (
              <section className="glass rise mt-6 p-6">
                <h3 className="text-lg font-bold">{campaign.campaign ? "📋 Campaign summary" : "📬 Your summary email"} {!campaign.campaign && campaign.summarySent ? <span className="muted text-sm font-normal">(sent once)</span> : null}</h3>
                <pre className="mt-3 overflow-x-auto rounded-xl bg-black/30 p-4 font-mono text-sm">{campaign.summary}</pre>
              </section>
            )}
          </>
        )}
      </main>

      {selected && (
        <Drawer
          key={selected.id}
          c={selected}
          busy={busy}
          realMail={realMail}
          onClose={() => setOpen(null)}
          onReply={(text) => act("reply", { inviteId: selected.id, text })}
          onDecide={(b) => act("decision", { inviteId: selected.id, ...b })}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------- small pieces

function Stat({ label, value, emoji, note, delay, good, warn }: { label: string; value: number; emoji: string; note?: string; delay: number; good?: boolean; warn?: boolean }) {
  return (
    <div className={`glass rise p-5 ${warn ? "border-amber-300/60" : ""}`} style={{ animationDelay: `${delay}ms` }}>
      <div className="flex items-center justify-between">
        <span className="muted text-sm">{label}</span>
        <span className="text-lg">{emoji}</span>
      </div>
      <div className={`mt-2 text-4xl font-extrabold ${good ? "text-emerald-300" : warn ? "text-amber-300" : ""}`}>
        <Counter value={value} />
      </div>
      {note && <div className="muted mt-1 text-xs">{note}</div>}
    </div>
  );
}

function SafetyPanel({ campaign }: { campaign: CampaignView }) {
  return (
    <div className="glass rise p-5">
      <h3 className="text-lg font-bold">🛡 Safety checks</h3>
      <p className="muted mb-3 text-xs">Checked on every email that actually went out.</p>
      {campaign.checks.length === 0 ? (
        <p className="muted text-sm">The agent never goes above your approved maximum for any creator, and every email is checked before it is sent.</p>
      ) : (
        <ul className="space-y-3">
          {campaign.checks.map((k) => (
            <li key={k.key} className="flex gap-3 text-sm">
              <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] ${k.status === "fail" ? "bg-rose-500" : k.status === "pass" ? "bg-emerald-500" : "bg-violet-500"}`}>{k.status === "fail" ? "!" : "✓"}</span>
              <div>
                <div className="font-medium">
                  {k.title} {k.status !== "info" && <span className="muted text-xs">{k.passed}/{k.total}</span>}
                </div>
                <div className="muted text-xs">{k.plain}</div>
                {k.problems.slice(0, 2).map((p, i) => (
                  <div key={i} className="text-xs text-rose-300">
                    {p}
                  </div>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RiskPanel({ campaign, nearest }: { campaign: CampaignView; nearest: number | null }) {
  const silent = campaign.creators.filter((c) => c.stage === "silent").length;
  const items: { icon: string; title: string; count: number; how: string }[] = [
    { icon: "📭", title: "Email bounced", count: campaign.bounced, how: "We note it and stop, instead of retrying blindly." },
    { icon: "🛑", title: "Risky email stopped", count: campaign.blocked, how: "Over-budget or wrong-person emails are blocked before sending." },
    { icon: "🤖", title: "Replies waiting for the AI", count: campaign.waitingForAi, how: "If the AI is down, we wait and retry. We never guess." },
    { icon: "😴", title: "Creators gone quiet", count: silent, how: "A friendly reminder first, then we close it." },
    { icon: "🙋", title: "Waiting for a person", count: campaign.creators.filter((c) => c.stage === "needs").length, how: "Exclusivity, usage rights or long back-and-forth." },
    { icon: "⏳", title: "Window closed", count: nearest !== null && nearest - LEAD_TIME_DAYS < 0 ? campaign.creators.filter((c) => ["invited", "talking"].includes(c.stage)).length : 0, how: "Too close to go-live to confirm anyone new." },
  ];
  return (
    <div className="glass rise p-5">
      <h3 className="text-lg font-bold">⚠️ What could go wrong</h3>
      <p className="muted mb-3 text-xs">And what the agent does about it.</p>
      <ul className="space-y-2.5">
        {items.map((i) => (
          <li key={i.title} className="flex items-start gap-3 text-sm">
            <span className="text-lg">{i.icon}</span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{i.title}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs ${i.count > 0 ? "bg-amber-400/25 text-amber-200" : "bg-white/10"}`}>{i.count}</span>
              </div>
              <div className="muted text-xs">{i.how}</div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

const KIND_TITLE: Record<string, string> = { invite: "First email", restate_fee: "Confirming a fee", counter_max: "Our best offer", reminder: "Reminders" };

function LearningPanel({ insights }: { insights: Insights | null }) {
  const tactics = (insights?.tactics ?? []).filter((t) => t.sent > 0);
  const kinds = [...new Set(tactics.map((t) => t.kind))];
  return (
    <div className="glass rise p-5 lg:col-span-2">
      <h3 className="text-lg font-bold">🧠 Which replies are working</h3>
      <p className="muted mb-3 text-xs">The agent writes every email in a few styles and watches which ones get answers and deals. It leans toward what works. It only changes the wording, never your budget.</p>
      {!insights || tactics.length === 0 ? (
        <p className="muted text-sm">Nothing yet. After a few emails go out and creators answer, you will see which style works best here.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {kinds.map((k) => (
            <div key={k} className="rounded-2xl bg-white/5 p-3">
              <div className="mb-2 text-sm font-semibold">{KIND_TITLE[k] ?? k}</div>
              <ul className="space-y-2">
                {tactics
                  .filter((t) => t.kind === k)
                  .map((t) => (
                    <li key={t.key} className="text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">
                          {t.best && <span className="mr-1 text-amber-300">★</span>}
                          {t.label}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10">
                        <div className="h-full rounded-full bg-gradient-to-r from-pink-400 to-violet-500 transition-all duration-1000" style={{ width: `${Math.max(3, t.dealRate)}%` }} />
                      </div>
                      <div className="muted mt-0.5">
                        sent {t.sent} · replied {t.replyRate}% · deals {t.dealRate}%
                      </div>
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      {insights && insights.advice.length > 0 && (
        <ul className="mt-4 space-y-1.5 text-sm">
          {insights.advice.slice(0, 3).map((a, i) => (
            <li key={i} className="flex gap-2">
              <span className="text-pink-300">★</span>
              {a}
            </li>
          ))}
        </ul>
      )}
      {insights?.feedback && insights.feedback.length > 0 && (
        <div className="mt-3 border-t border-white/10 pt-2 text-xs">
          <div className="muted mb-1">Your recent feedback</div>
          {insights.feedback.slice(0, 2).map((f, i) => (
            <div key={i}>“{f.note}”</div>
          ))}
        </div>
      )}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="muted mb-1 block text-xs">
        {label} {hint && <span className="opacity-70">({hint})</span>}
      </span>
      {children}
    </label>
  );
}

/** The campaign-level picture: who was reached, who replied, who confirmed, what they agreed to deliver, and the budget. */
function Rundown({ c }: { c: CampaignView }) {
  const k = c.campaign!;
  const total = Math.max(1, k.reachedOut);
  const bars = [
    { label: "Reached out", n: k.reachedOut, tone: "from-violet-400 to-indigo-500" },
    { label: "Replied", n: k.replied, tone: "from-fuchsia-400 to-pink-500" },
    { label: "Confirmed", n: k.confirmed, tone: "from-emerald-400 to-teal-500" },
  ];
  const w = k.wanted;
  const pct = k.totalBudget ? Math.round((k.committed / k.totalBudget) * 100) : 0;
  const closed = k.daysToCutoff !== null && k.daysToCutoff <= 0;
  return (
    <section className="glass rise mt-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xl font-bold">{k.name ?? "Campaign"} <span className="muted text-sm font-normal">· campaign rundown</span></h3>
        <div className="flex flex-wrap gap-2 text-sm">
          {k.daysToGoLive !== null && (
            <span className="rounded-full border border-white/15 bg-white/5 px-3 py-1">
              🗓 Goes live in <b>{Math.max(0, k.daysToGoLive)}</b> day{k.daysToGoLive === 1 ? "" : "s"}
            </span>
          )}
          <span className={`rounded-full border px-3 py-1 ${closed ? "border-rose-400/60 bg-rose-500/10" : "border-white/15 bg-white/5"}`}>
            {closed ? "⏳ Talks have closed (creators need 4 days to make and approve content)" : <>⏳ Talks close in <b>{k.daysToCutoff}</b> day{k.daysToCutoff === 1 ? "" : "s"}</>}
          </span>
        </div>
      </div>

      <div className="mt-5 grid gap-6 lg:grid-cols-3">
        <div>
          <div className="muted mb-2 text-xs uppercase tracking-wide">Creators</div>
          <div className="space-y-3">
            {bars.map((b) => (
              <div key={b.label}>
                <div className="mb-1 flex justify-between text-sm">
                  <span>{b.label}</span>
                  <span className="font-semibold"><Counter value={b.n} /></span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-white/10">
                  <div className={`h-full rounded-full bg-gradient-to-r ${b.tone} transition-all duration-1000`} style={{ width: `${Math.round((b.n / total) * 100)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div className="muted mb-2 text-xs uppercase tracking-wide">Agreed to deliver</div>
          <div className="grid grid-cols-3 gap-2 text-center">
            {w && w.reels > 0 && <Deliv emoji="🎬" label="Reel" n={k.agreed.reel} />}
            {w && w.posts > 0 && <Deliv emoji="🖼" label="Static post" n={k.agreed.post} />}
            {w && w.stories > 0 && <Deliv emoji="📱" label="Stories" n={k.agreed.story} />}
          </div>
          <p className="muted mt-2 text-xs">Creators who confirmed and said yes to each item.</p>
        </div>

        <div className="flex items-center gap-4">
          <Ring pct={pct} size={104}>
            <span className="text-sm">{pct}%</span>
          </Ring>
          <div className="text-sm">
            <div className="muted text-xs">Budget used</div>
            <div className="text-xl font-bold"><Counter value={k.committed} prefix="₹" /></div>
            <div className="muted text-xs">of {k.totalBudget ? inr(k.totalBudget) : "—"}</div>
            {k.remaining !== null && <div className="text-xs text-emerald-300">{inr(k.remaining)} left</div>}
            {k.avgFee !== null && <div className="muted text-xs">Average deal {inr(k.avgFee)}</div>}
          </div>
        </div>
      </div>
    </section>
  );
}

function Deliv({ emoji, label, n }: { emoji: string; label: string; n: number }) {
  return (
    <div className="rounded-2xl bg-white/8 p-3">
      <div className="text-xl">{emoji}</div>
      <div className="text-2xl font-extrabold"><Counter value={n} /></div>
      <div className="muted text-[11px]">{label}</div>
    </div>
  );
}

// ---------------------------------------------------------------- drawer

function Drawer({ c, busy, realMail, onClose, onReply, onDecide }: { c: CreatorView; busy: boolean; realMail: boolean; onClose: () => void; onReply: (t: string) => void; onDecide: (b: { action: string; fee?: number; note?: string }) => void }) {
  const [text, setText] = useState("");
  const [fee, setFee] = useState(String(c.offered));
  const [note, setNote] = useState("");
  const q = quality(c);
  const days = daysUntil(c.liveDate);
  const used = c.maxFee > c.standardFee ? Math.max(0, Math.min(100, Math.round(((c.offered - c.standardFee) / (c.maxFee - c.standardFee)) * 100))) : 0;
  const st = STAGES.find((s) => s.key === c.stage)!;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <aside className="slide-in h-full w-full max-w-xl overflow-y-auto border-l border-white/15 bg-[#1a0b2e]/95 p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <Avatar name={c.name} size={52} />
            <div>
              <h3 className="text-xl font-bold">{c.name}</h3>
              <p className="muted text-xs">{[c.niche, c.platform].filter(Boolean).join(" · ") || c.email}</p>
            </div>
          </div>
          <button className="btn-ghost !px-3 !py-1" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="mt-3 inline-flex items-center gap-2 rounded-full border border-white/15 px-3 py-1 text-sm">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: STAGE_STYLE[c.stage].dot }} />
          {st.emoji} {st.title}
        </div>

        {(c.followers || c.engagement || c.views) && (
          <div className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {c.followers !== null && <Metric label="Followers" value={c.followers.toLocaleString("en-IN")} />}
            {c.engagement !== null && <Metric label="Engagement" value={`${c.engagement}%`} note={q.engagementLabel ?? undefined} />}
            {c.views !== null && <Metric label="Avg reel views" value={c.views.toLocaleString("en-IN")} />}
            {q.costPer1k !== null && <Metric label="Cost per 1K views" value={inr(q.costPer1k)} />}
          </div>
        )}

        <div className="glass mt-4 p-4">
          <div className="muted flex justify-between text-xs">
            <span>Our first offer {inr(c.standardFee)}</span>
            <span>Your limit {inr(c.maxFee)}</span>
          </div>
          <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-gradient-to-r from-pink-400 to-violet-500 transition-all duration-1000" style={{ width: `${c.agreed !== null ? Math.max(used, 4) : used}%` }} />
          </div>
          <div className="mt-2 text-sm">
            {c.agreed !== null ? (
              <>
                🎉 Agreed at <b>{inr(c.agreed)}</b> <span className="text-emerald-300">· {inr(c.maxFee - c.agreed)} under your limit</span>
              </>
            ) : (
              <>
                On the table now: <b>{inr(c.offered)}</b>
              </>
            )}
          </div>
          {(c.campaign || c.deliverables || c.liveDate) && (
            <div className="muted mt-2 text-xs">{[c.deliverables, days !== null ? `goes live in ${days} days` : c.liveDate].filter(Boolean).join(" · ")}</div>
          )}
        </div>

        {c.canDecide && (
          <div className="mt-4 rounded-2xl border border-amber-300/50 bg-amber-400/10 p-4 text-sm">
            <div className="font-semibold">🙋 The agent needs you</div>
            <p className="muted mt-1 text-xs">It stopped and sent you a summary. Choose what happens next, and tell it how to handle this next time.</p>
            <label className="mt-3 flex items-center gap-2 text-xs">
              Offer a fee ({inr(c.standardFee)} to {inr(c.maxFee)})
              <input value={fee} onChange={(e) => setFee(e.target.value)} className="w-28 px-3 py-1.5" inputMode="numeric" />
            </label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Your feedback for the agent, in your own words…" className="mt-2 w-full p-2 text-xs" />
            <div className="mt-2 flex flex-wrap gap-2">
              <button className="btn !px-4 !py-2 text-xs" disabled={busy} onClick={() => onDecide({ action: "offer", fee: Number(fee), note })}>
                Offer this fee
              </button>
              <button className="btn-ghost !px-4 !py-2 text-xs" disabled={busy} onClick={() => onDecide({ action: "continue", note })}>
                Let the agent continue
              </button>
              <button className="btn-ghost !px-4 !py-2 text-xs" disabled={busy} onClick={() => onDecide({ action: "close", note })}>
                Close it
              </button>
            </div>
          </div>
        )}

        <h4 className="mt-6 text-sm font-semibold">The conversation</h4>
        <div className="mt-3 space-y-3">
          {c.thread.length === 0 && <p className="muted text-sm">No emails yet.</p>}
          {c.thread.map((b, i) => (
            <div key={i} className={`flex ${b.who === "creator" ? "justify-start" : "justify-end"}`}>
              <div
                className={`pop max-w-[88%] rounded-2xl p-3 text-sm ${b.who === "creator" ? "rounded-bl-sm bg-white/12" : b.who === "agent" ? "rounded-br-sm bg-gradient-to-br from-pink-500/70 to-violet-600/70" : "w-full border border-amber-300/40 bg-amber-300/10"}`}
                style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}
              >
                <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide opacity-80">{b.label}</div>
                <div className="whitespace-pre-wrap text-[13px] leading-relaxed">{b.text}</div>
              </div>
            </div>
          ))}
        </div>

        {c.safetyNotes.length > 0 && (
          <div className="mt-4 space-y-1 text-xs text-amber-200">
            {c.safetyNotes.map((n, i) => (
              <div key={i}>🛡 {n}</div>
            ))}
          </div>
        )}

        {c.canReply && !realMail && (
          <form
            className="mt-5 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim()) {
                onReply(text);
                setText("");
              }
            }}
          >
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Try it: reply as this creator…" className="min-w-0 flex-1 px-3 py-2 text-sm" />
            <button className="btn !px-4 !py-2 text-sm" disabled={busy}>
              Send
            </button>
          </form>
        )}
      </aside>
    </div>
  );
}

function Metric({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl bg-white/8 p-3">
      <div className="muted text-[11px]">{label}</div>
      <div className="text-base font-bold">{value}</div>
      {note && <div className="text-[11px] text-pink-300">{note}</div>}
    </div>
  );
}
