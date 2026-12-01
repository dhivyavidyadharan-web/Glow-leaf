"use client";

import { useEffect, useRef, useState } from "react";
import type { Stage } from "@/lib/view";

/** A number that counts up smoothly whenever its value changes. */
export function Counter({ value, prefix = "", suffix = "" }: { value: number; prefix?: string; suffix?: string }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = from.current;
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / 900);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(Math.round(start + (value - start) * eased));
      if (p < 1) raf = requestAnimationFrame(step);
      else from.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return (
    <>
      {prefix}
      {shown.toLocaleString("en-IN")}
      {suffix}
    </>
  );
}

/** A ring that fills up to a percentage. */
export function Ring({ pct, size = 92, children }: { pct: number; size?: number; children?: React.ReactNode }) {
  const [p, setP] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setP(Math.max(0, Math.min(100, pct))));
    return () => cancelAnimationFrame(id);
  }, [pct]);
  const r = (size - 12) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <defs>
          <linearGradient id="ringg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ff5fa2" />
            <stop offset="100%" stopColor="#a855f7" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="9" />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="url(#ringg)" strokeWidth="9" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - p / 100)} className="ring-path" />
      </svg>
      <div className="absolute text-center text-sm font-semibold">{children}</div>
    </div>
  );
}

const AVATAR = ["from-pink-400 to-fuchsia-600", "from-violet-400 to-indigo-600", "from-rose-400 to-pink-600", "from-purple-400 to-fuchsia-500", "from-fuchsia-400 to-violet-600"];

export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() ?? "")
    .join("");
  const tone = AVATAR[(name.charCodeAt(0) + name.length) % AVATAR.length];
  return (
    <div className={`grid shrink-0 place-items-center rounded-full bg-gradient-to-br font-semibold text-white ${tone}`} style={{ width: size, height: size, fontSize: size * 0.38 }}>
      {initials}
    </div>
  );
}

export const STAGE_STYLE: Record<Stage, { dot: string; text: string; ring: string }> = {
  invited: { dot: "#c084fc", text: "text-violet-200", ring: "rgba(192,132,252,0.45)" },
  talking: { dot: "#ff5fa2", text: "text-pink-200", ring: "rgba(255,95,162,0.5)" },
  needs: { dot: "#fbbf24", text: "text-amber-200", ring: "rgba(251,191,36,0.6)" },
  confirmed: { dot: "#34d399", text: "text-emerald-200", ring: "rgba(52,211,153,0.5)" },
  declined: { dot: "#fb7185", text: "text-rose-200", ring: "rgba(251,113,133,0.45)" },
  silent: { dot: "#94a3b8", text: "text-slate-300", ring: "rgba(148,163,184,0.4)" },
};
