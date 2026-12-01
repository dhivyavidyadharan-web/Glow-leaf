/** Confirms the expected tables exist. Run: npm run db:check */
import { config } from "dotenv";
import { neon } from "@neondatabase/serverless";

config({ path: ".env.local" });

const EXPECTED = ["runs", "invitations", "messages", "events"];

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set in .env.local");
  const sql = neon(url);
  const rows = (await sql`select table_name from information_schema.tables where table_schema = 'public'`) as {
    table_name: string;
  }[];
  const found = new Set(rows.map((r) => r.table_name));
  let ok = true;
  for (const t of EXPECTED) {
    console.log(`${found.has(t) ? "OK     " : "MISSING"} ${t}`);
    if (!found.has(t)) ok = false;
  }
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
