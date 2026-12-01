import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

/** Any Postgres driver (Neon in production, PGlite in tests) or an open transaction. */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

let _db: Db | undefined;

/** Neon rejects nothing here, but the node driver does not understand channel_binding, so it is dropped. */
function cleanUrl(url: string): string {
  try {
    const u = new URL(url);
    u.searchParams.delete("channel_binding");
    return u.toString();
  } catch {
    return url;
  }
}

/** Lazily created so importing this module never needs DATABASE_URL (build, tests). */
export function getDb(): Db {
  if (!_db) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    _db = drizzle({ client: new Pool({ connectionString: cleanUrl(url), max: 5, idleTimeoutMillis: 5000 }), schema }) as unknown as Db;
  }
  return _db;
}

export { schema };
