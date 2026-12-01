
export async function GET() {
  return Response.json({ ok: true, service: "glowleaf-outreach", time: new Date().toISOString() }, { headers: { "cache-control": "no-store" } });
}
