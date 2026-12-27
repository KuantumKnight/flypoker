import Link from "next/link";
import type { Metadata } from "next";
import { Masthead } from "@/components/TableView";
import ReplayClient from "@/components/ReplayClient";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const isFeatured = slug === "featured";
  const title = isFeatured ? "Featured replay | Fly Poker" : `Poker hand replay ${slug} | Fly Poker`;
  const description = "Follow the deal, bets and payouts at a six-player Texas Hold’em table. Replay each decision from the hand history.";
  const image = `/replay/${encodeURIComponent(slug)}/opengraph-image`;
  return {
    title,
    description,
    alternates: { canonical: `/replay/${encodeURIComponent(slug)}` },
    openGraph: { type: "article", title, description, url: `/replay/${encodeURIComponent(slug)}`, images: [{ url: image, width: 1200, height: 630, alt: "Fly Poker recorded hand" }] },
    twitter: { card: "summary_large_image", title, description, images: [image] },
  };
}

export default async function ReplayPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <main className="app-shell poker-room">
    <Masthead status="Recorded hand" slug={slug} />
    <ReplayClient slug={slug} />
    <footer className="room-footer"><Link href="/">← Return to the table</Link><a href="/models/CREDITS.md">Model credits ↗</a><span>Spectator mode · Play chips only</span></footer>
  </main>;
}
