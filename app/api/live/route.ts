export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const apiBase = () =>
  process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/$/, "") ||
  process.env.FLYPOKER_CONTROL_API_URL?.trim().replace(/\/$/, "") ||
  "";

export async function GET() {
  const base = apiBase();
  if (!base) {
    return Response.json({ status: { status: "offline" }, configured: false }, { headers: { "Cache-Control": "no-store" } });
  }

  try {
    const [snapshotResponse, statusResponse] = await Promise.all([
      fetch(`${base}/v1/live/snapshot`, { cache: "no-store", signal: AbortSignal.timeout(5000) }),
      fetch(`${base}/v1/status`, { cache: "no-store", signal: AbortSignal.timeout(5000) }),
    ]);
    if (!snapshotResponse.ok || !statusResponse.ok) {
      return Response.json({ message: "The live API did not return a ready snapshot." }, { status: 502, headers: { "Cache-Control": "no-store" } });
    }
    const [snapshot, status] = await Promise.all([snapshotResponse.json(), statusResponse.json()]);
    return Response.json({ snapshot, status }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ message: "The live API could not be reached." }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
