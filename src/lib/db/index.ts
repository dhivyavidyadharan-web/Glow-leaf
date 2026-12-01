import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import * as schema from "./schema";

export type DB = ReturnType<typeof makeDb>;

export function makeDb(url: string) {
  const pool = new Pool({ connectionString: url });
  return drizzle({ client: pool, schema });
}

let _db: DB | undefined;

/** Lazily created so importing this module never needs DATABASE_URL (e.g. during build/tests). */
export function getDb(): DB {
  if (!_db) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    _db = makeDb(url);
  }
  return _db;
}

export { schema };
