/**
 * Keeps the agent awake on your own computer: every few seconds it asks the running app to check the inbox,
 * answer new replies, send reminders and so on. (On Vercel, a GitHub Action does this every 5 minutes instead.)
 *
 *   npm run agent            # every 15 seconds
 *   npm run agent -- 5       # every 5 seconds
 *
 * It needs the app running (npm run start) and TICK_SECRET in .env.local. It never prints the secret.
 */
import fs from "node:fs";

const env = fs.existsSync(".env.local") ? fs.readFileSync(".env.local", "utf8") : "";
const get = (k) => (env.match(new RegExp(`^${k}=(.*)$`, "m"))?.[1] ?? "").trim().replace(/^["']|["']$/g, "");
const secret = process.env.TICK_SECRET || get("TICK_SECRET");
const base = process.env.AGENT_URL || "http://localhost:3000";
const seconds = Math.max(2, Number(process.argv[2]) || 15);

if (!secret) {
  console.error("TICK_SECRET is not set in .env.local");
  process.exit(1);
}

console.log(`Agent is awake. Checking ${base} every ${seconds}s. Press Ctrl+C to stop.\n`);
let quiet = 0;
for (;;) {
  try {
    const res = await fetch(`${base}/api/tick`, { method: "POST", headers: { "x-tick-secret": secret } });
    const j = await res.json().catch(() => ({}));
    const time = new Date().toLocaleTimeString();
    if (!res.ok) console.log(`${time}  problem: ${j?.errors?.[0]?.message ?? res.status}`);
    else {
      const did = [
        j.invitesSent && `${j.invitesSent} email(s) sent`,
        j.ingested && `${j.ingested} new repl${j.ingested === 1 ? "y" : "ies"} found`,
        j.repliesProcessed && `${j.repliesProcessed} repl${j.repliesProcessed === 1 ? "y" : "ies"} answered`,
        j.retriesScheduled && `${j.retriesScheduled} waiting to retry`,
        j.timers && `${j.timers} reminder/cutoff action(s)`,
        j.summaries && `${j.summaries} summary sent`,
      ].filter(Boolean);
      if (did.length) {
        console.log(`${time}  ${did.join(", ")}`);
        quiet = 0;
      } else if (++quiet % 4 === 0) console.log(`${time}  waiting for replies…`);
    }
  } catch {
    console.log(`${new Date().toLocaleTimeString()}  cannot reach ${base}. Is the app running?`);
  }
  await new Promise((r) => setTimeout(r, seconds * 1000));
}
