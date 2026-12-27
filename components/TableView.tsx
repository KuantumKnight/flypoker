"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { Accessibility, Camera, Check, ChevronDown, Coins, Eye, EyeOff, Maximize2, Minimize2, Volume2, VolumeX } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { cardRank, chips, folded, madeHand, redSuit } from "@/lib/hand";
import { recordings } from "@/lib/recordings";
import { useFlyPokerStore } from "@/lib/store";
import type { TableSnapshot } from "@/lib/types";
import { useTableSound } from "./table/sound";

const CasinoScene = dynamic(() => import("./CasinoScene"), {
  ssr: false, loading: () => <div className="scene-loading">Lighting the felt…</div>,
});

export function WingedSpade() {
  return <svg width="46" height="38" viewBox="0 0 64 52" fill="currentColor" aria-hidden>
    <path d="M32 3C26 15 15 19 15 29a9 9 0 0 0 15 7c-1 4-3 8-7 11h18c-4-3-6-7-7-11a9 9 0 0 0 15-7C49 19 38 15 32 3Z" />
    <path d="M22 14 1 9c1 4 6 9 15 11l-12-1c3 5 7 7 9 7l9-12Zm20 0 21-5c-1 4-6 9-15 11l12-1c-3 5-7 7-9 7l-9-12Z" />
  </svg>;
}

export function Masthead({ status, live, controls, slug }: { status: string; live?: boolean; controls?: ReactNode; slug?: string }) {
  return <header className="masthead">
    <Link className="wordmark" href="/" aria-label="Fly Poker home">
      <WingedSpade />
      <span>Fly <i>Poker</i></span>
    </Link>
    <div className="broadcast-status"><span className={live ? "live-dot online" : "live-dot"} />
      {slug && recordings.includes(slug) ? <label className="hand-select">
        Replay {String(recordings.indexOf(slug) + 1).padStart(2,"0")} / {String(recordings.length).padStart(2,"0")} <ChevronDown size={14}/>
        <select aria-label="Choose recorded hand" value={slug} onChange={e => window.location.assign("/replay/" + e.target.value)}>
          {recordings.map((id, i) => <option value={id} key={id}>Replay {i+1}{id === "featured" ? " · Original hand" : ""}</option>)}
        </select>
      </label> : status}
    </div>
    <nav>{controls}<Link className="methods-link" href="/research">The research <span>↗</span></Link></nav>
  </header>;
}

export function TableView({ snapshot, verified, children, selected }: {
  snapshot: TableSnapshot; verified?: boolean; children?: ReactNode; selected?: string | null;
}) {
  const { showCards, toggleCards, cameraMode, cleanCinema, muted, reducedMotion, setReducedMotion, toggleMuted, toggleCinema, cycleCamera } = useFlyPokerStore();
  const awards = Object.values(snapshot.payouts ?? {});
  const total = awards.reduce((a, b) => a + b, 0);
  const winners = snapshot.players.filter(p => snapshot.payouts?.[p.id]);
  const contested = snapshot.players.filter(p => !folded(p) && p.hole_cards.length).length > 1;
  const winningHands = [...new Set(winners.map(p => madeHand([...p.hole_cards, ...snapshot.board])))];
  const result = !contested ? "Uncontested" : winningHands.join(" · ") || "Result";
  const camera = cameraMode === "broadcast" ? "Broadcast" : cameraMode === "table" ? "Overhead" : "Macro";
  useTableSound(snapshot, muted);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, [setReducedMotion]);
  useEffect(() => {
    const exit = (e: KeyboardEvent) => { if (e.key === "Escape" && cleanCinema) toggleCinema(); };
    window.addEventListener("keydown", exit);
    return () => window.removeEventListener("keydown", exit);
  }, [cleanCinema, toggleCinema]);

  return <section className={`broadcast ${cleanCinema ? "cinema" : ""}`} aria-label="No-limit Texas Hold’em table">
    <div className="theatre">
      <CasinoScene snapshot={snapshot} cameraMode={cameraMode} cleanCinema={cleanCinema} showCards={showCards}
        reducedMotion={reducedMotion} selected={selected} />
      {!cleanCinema && <>
        <div className="table-caption">
          <span className="micro">Hand {String(snapshot.hand_number).padStart(2, "0")} <b> / </b> {snapshot.street}</span>
          <h1>No-Limit Hold’em</h1>
          <span className="stakes">Blinds {snapshot.blinds}</span>
        </div>
        <div className="pot-total" aria-live="polite">
          <span className="micro">{total ? "Awarded" : "Total pot"}</span>
          <strong><Coins aria-hidden size={21}/>{chips(total || snapshot.pot)}</strong>
        </div>
      </>}
      <div className="lens-controls" role="group" aria-label="Table view">
        {!cleanCinema && <>
          <button type="button" onClick={cycleCamera} title="Switch camera" aria-label={"Switch camera, currently " + camera}><Camera size={17}/><span>{camera}</span><ChevronDown size={12}/></button>
          <button type="button" onClick={toggleCards} aria-pressed={showCards} title={showCards ? "Hide hole cards" : "Show hole cards"} aria-label={showCards ? "Hide hole cards" : "Show hole cards"}>{showCards ? <Eye size={17}/> : <EyeOff size={17}/>}</button>
          <button type="button" onClick={toggleMuted} title={muted ? "Unmute table" : "Mute table"} aria-label={muted ? "Unmute table" : "Mute table"}>{muted ? <VolumeX size={17}/> : <Volume2 size={17}/>}</button>
          <button type="button" onClick={() => setReducedMotion(!reducedMotion)} aria-pressed={reducedMotion} aria-label="Reduce motion" title="Reduce motion"><Accessibility size={17}/></button>
        </>}
        <button type="button" onClick={toggleCinema} aria-pressed={cleanCinema} title="Cinema mode" aria-label="Toggle cinema mode">{cleanCinema ? <Minimize2 size={17}/> : <Maximize2 size={17}/>}</button>
      </div>
      {verified && !cleanCinema && <div className="verified-run micro"><Check size={14} />Verified FlyBrain hand</div>}
    </div>
    <div className="transport">
      <div className="action-readout" aria-live="polite">
        <span className="micro">{awards.length ? result : snapshot.street === "preflop" ? "Pre-flop" : snapshot.street}</span>
        <strong>{snapshot.last_event}</strong>
      </div>
      <div className="board-readout" aria-label={"Board " + (snapshot.board.join(" ") || "not yet dealt")}>
        {[0, 1, 2, 3, 4].map(i => {
          const card = snapshot.board[i];
          return <span key={i} className={card ? redSuit(card) ? "heart" : "" : "empty"}>
            {card ? <>{cardRank(card)}<b>{card.slice(-1)}</b></> : "♠"}
          </span>;
        })}
      </div>
      {children}
    </div>
  </section>;
}
