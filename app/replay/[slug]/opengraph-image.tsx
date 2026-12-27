import { ImageResponse } from "next/og";

export const alt = "Fly Poker recorded hand replay";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function OpenGraphImage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const isFeatured = slug === "featured";
  return new ImageResponse(
    <div style={{ alignItems: "center", background: "#080d09", color: "#e7e1d0", display: "flex", height: "100%", justifyContent: "space-between", overflow: "hidden", padding: 72, position: "relative", width: "100%" }}>
      <div style={{ background: "radial-gradient(ellipse, rgba(44,92,61,.42), transparent 68%)", height: 720, left: 170, position: "absolute", top: -40, width: 900 }} />
      <div style={{ display: "flex", flexDirection: "column", maxWidth: 720, position: "relative" }}>
        <span style={{ color: "#73cbb1", fontFamily: "monospace", fontSize: 22, letterSpacing: "0.18em" }}>FLY / POKER　·　{isFeatured ? "FEATURED HAND" : slug.slice(0, 32).toUpperCase()}</span>
        <h1 style={{ fontFamily: "Georgia, serif", fontSize: 88, fontStyle: "italic", fontWeight: 400, letterSpacing: "-0.05em", lineHeight: 0.97, margin: "38px 0 25px" }}>Six minds. One table.</h1>
        <p style={{ color: "#a7ab9d", fontFamily: "monospace", fontSize: 21, letterSpacing: "0.03em", lineHeight: 1.5, margin: 0, maxWidth: 620 }}>Follow each fly’s cards, bets and decisions from the blinds to the final pot.</p>
      </div>
      <div style={{ alignItems: "center", background: "#e5ddc9", border: "8px solid #c2a467", borderRadius: 18, color: "#152117", display: "flex", gap: 10, padding: "24px 28px", position: "relative" }}>
        <span style={{ color: "#34463a", fontFamily: "monospace", fontSize: 19, letterSpacing: "0.12em" }}>NO LIMIT<br />TEXAS<br />HOLD’EM</span>
      </div>
      <span style={{ bottom: 46, color: "#768076", fontFamily: "monospace", fontSize: 17, letterSpacing: "0.16em", position: "absolute", right: 72 }}>ENGINEERED READOUTS · POKERKIT RULES</span>
    </div>,
    size,
  );
}
