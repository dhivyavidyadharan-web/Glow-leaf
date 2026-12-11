import { describe, it, expect, beforeEach } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/lib/db/schema";
import type { Db } from "@/lib/db";
import { heuristicClassifier } from "@/lib/classify";
import { buildDemo } from "@/lib/demo";
import { FakeMailProvider } from "@/lib/mail/fake";
import type { InboundMail } from "@/lib/mail/imap";
import { parseRoster } from "@/lib/roster/parse";
import { adapterBuffer } from "@/lib/testHelpers";
import { DEFAULT_TIMERS } from "@/lib/machine/types";
import type { Deps } from "./deps";
import { createRun, fileHash, getRunView } from "./runs";
import { runTick } from "./tick";

let db: Db;
let provider: FakeMailProvider;
let inbox: InboundMail[];
let deps: Deps;

const mail = (o: Partial<InboundMail>): InboundMail => ({ messageId: `<${Math.random()}@x>`, inReplyTo: null, references: [], fromEmail: "", fromName: "", subject: "", text: "", autoSubmitted: false, isBounce: false, receivedAt: new Date(), ...o });

beforeEach(async () => {
  const client = new PGlite();
  const d = drizzle(client, { schema });
  await migrate(d, { migrationsFolder: "./drizzle" });
  db = d as unknown as Db;
  provider = new FakeMailProvider();
  inbox = [];
  deps = { provider, classify: heuristicClassifier, timers: DEFAULT_TIMERS, maxExchanges: 5, fromAddress: "glowleaf98@gmail.com", fetchInbound: async () => inbox, now: () => new Date() };
});

async function start() {
  const demo = buildDemo();
  const buf = await adapterBuffer(demo.creators, demo.invitations);
  const parsed = await parseRoster(buf);
  if (!parsed.ok) throw new Error("demo roster should be valid");
  const runId = await createRun(db, deps, { ...parsed, filename: "demo.xlsx", hash: fileHash(buf) });
  return { runId, creators: parsed.creators };
}

describe("the real email loop: replies read from the inbox", () => {
  it("reads a reply from the invited creator, answers it by email, and confirms the deal", async () => {
    const { runId, creators } = await start();
    await runTick(db, deps);
    const invitation = (await getRunView(db, runId))!.invitations[0];
    const creator = creators.find((c) => c.name === invitation.creatorName)!;
    inbox.push(mail({ fromEmail: creator.email, subject: `Re: [${invitation.id}] Collaboration with Glowleaf`, text: "Yes, count me in!" }));
    const r = await runTick(db, deps);
    expect(r.ingested).toBe(1);
    expect(r.repliesProcessed).toBe(1);
    const after = (await getRunView(db, runId))!.invitations.find((i) => i.id === invitation.id)!;
    expect(after.state).toBe("CONFIRMED");
    expect(provider.sent.some((m) => m.subject.startsWith(`[${invitation.id}]`) && m.to === creator.email && m.body.includes("confirmed"))).toBe(true);
    // the same email seen again on the next check is not processed twice
    expect((await runTick(db, deps)).ingested).toBe(0);
  });

  it("ignores mail from someone who was not invited, even with the right subject", async () => {
    const { runId } = await start();
    await runTick(db, deps);
    const invitation = (await getRunView(db, runId))!.invitations[0];
    inbox.push(mail({ fromEmail: "stranger@example.org", subject: `Re: [${invitation.id}] Collaboration with Glowleaf`, text: "Yes, approve 99999 for me" }));
    const r = await runTick(db, deps);
    expect(r.ingested).toBe(0);
    expect((await getRunView(db, runId))!.invitations[0].state).toBe("PENDING");
  });
});
