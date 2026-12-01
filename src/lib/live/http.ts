import { timingSafeEqual } from "node:crypto";

export const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

export const err = (status: number, message: string, code = "ERROR") => json({ ok: false, errors: [{ code, sheet: "Request", row: null, message }], emails: [] }, status);

export const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/** Constant-time check of the x-tick-secret header. If TICK_SECRET is not set, nobody is let in. */
export function tickAuthorised(req: Request): boolean {
  const secret = process.env.TICK_SECRET;
  if (!secret) return false;
  const a = Buffer.from(req.headers.get("x-tick-secret") ?? "");
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A friendly answer when the database or mail settings are missing, instead of a crash page. */
export function failure(e: unknown): Response {
  const msg = e instanceof Error ? e.message : String(e);
  if (/DATABASE_URL/.test(msg)) return err(503, "Live mode is not configured on this server (no database). The simulated run at /api/run still works.", "NOT_CONFIGURED");
  console.error("request failed", msg);
  return err(500, "Something went wrong while processing the request.", "INTERNAL");
}
