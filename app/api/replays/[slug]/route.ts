import { get } from "@vercel/blob";
import { NextResponse } from "next/server";
import { recordings } from "@/lib/recordings";

export const runtime = "nodejs";

export async function GET(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  if (!isSafeSlug(slug)) return new Response("Bad replay id", { status: 400 });

  const poster = new URL(request.url).searchParams.get("poster") === "1";
  if (recordings.includes(slug)) {
    if (poster) return NextResponse.redirect(new URL(`/replay/${slug}/opengraph-image`, request.url), 307);
    return NextResponse.redirect(new URL(`/replays/${slug}.json`, request.url), 307);
  }

  try {
    const blob = await get(`${slug}.${poster ? "svg" : "json"}`, { access: "private" });
    if (!blob || blob.statusCode !== 200) {
      if (slug === "latest") return NextResponse.redirect(new URL(poster ? "/replays/featured.svg" : "/replays/featured.json", request.url), 307);
      return new Response("Replay not found", { status: 404 });
    }
    return new Response(blob.stream, {
      headers: {
        "content-type": poster ? "image/svg+xml" : "application/json; charset=utf-8",
        "cache-control": slug === "latest" ? "public, max-age=15, must-revalidate" : "public, max-age=31536000, immutable",
      },
    });
  } catch {
    if (slug === "latest") return NextResponse.redirect(new URL(poster ? "/replays/featured.svg" : "/replays/featured.json", request.url), 307);
    return new Response("Replay not found", { status: 404 });
  }
}

function isSafeSlug(slug: string) {
  return /^[a-zA-Z0-9_-]+$/.test(slug) && slug.length <= 160;
}
