import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";
import "./table.css";

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://flypoker.vercel.app";

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "Fly Poker — Six minds. One table.",
  description: "Watch six virtual fruit flies play no-limit Texas Hold’em. Follow each bet at the 3D table and explore the neural model behind the moves.",
  openGraph: {
    type: "website",
    siteName: "Fly Poker",
    title: "Fly Poker — Six minds. One table.",
    description: "Watch six virtual fruit flies play no-limit Texas Hold’em. Follow each bet at the 3D table and explore the neural model behind the moves.",
    images: [{ url: "/table.jpg", width: 1200, height: 630, alt: "Six flies around a green poker table with cards, chips and live stack totals" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Fly Poker — Six minds. One table.",
    description: "Watch six virtual fruit flies play no-limit Texas Hold’em. Follow each bet at the 3D table and explore the neural model behind the moves.",
    images: ["/table.jpg"],
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}{process.env.VERCEL === "1" && <Analytics />}</body></html>;
}
