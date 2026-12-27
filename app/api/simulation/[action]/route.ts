export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const controlApiBase = () =>
  process.env.FLYPOKER_CONTROL_API_URL?.trim().replace(/\/$/, "") ||
  process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/$/, "") ||
  "";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ action: string }> },
) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return Response.json({ detail: "Simulation controls accept same-origin requests only." }, { status: 403 });
  }

  const { action } = await params;
  if (action !== "start" && action !== "stop") {
    return Response.json({ detail: "Unknown simulation action." }, { status: 404 });
  }

  const apiBase = controlApiBase();
  const token = process.env.FLYPOKER_CONTROL_TOKEN?.trim() || "";
  if (!apiBase || token.length < 32) {
    return Response.json({ detail: "Simulation controls are not configured on the web host." }, { status: 503 });
  }

  try {
    const upstream = await fetch(`${apiBase}/v1/simulation/${action}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    const payload = await upstream.json().catch(() => ({ detail: "The GPU host returned an unreadable response." }));
    return Response.json(payload, {
      status: upstream.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json(
      { detail: "The live GPU host cannot be reached. No simulation was started." },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
}
