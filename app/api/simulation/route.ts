export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const controlApiBase = () =>
  process.env.FLYPOKER_CONTROL_API_URL?.trim().replace(/\/$/, "") ||
  process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/$/, "") ||
  "";

const controlToken = () => process.env.FLYPOKER_CONTROL_TOKEN?.trim() || "";

export async function GET() {
  const enabled = Boolean(controlApiBase() && controlToken().length >= 32);
  return Response.json(
    {
      enabled,
      message: enabled
        ? "Simulation controls are ready."
        : "Simulation controls need a private control token on the web and GPU hosts.",
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
