"use client";

import { TableView } from "./TableView";
import { chips, replayFrames } from "@/lib/hand";
import { recordings } from "@/lib/recordings";
import { track } from "@vercel/analytics";
import { Copy, Pause, Play, RotateCcw, Share2, SkipForward, SkipBack, List } from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { EventEnvelope, TableSnapshot } from "@/lib/types";



type ReplayResponse = {
  slug: string;
  mode: string;
  events: EventEnvelope[];
  snapshot: TableSnapshot;
  provenance?: { verified?: boolean; brain_fallbacks?: number; connectome_sha256?: string; readout_manifest_sha256?: string };
};

const trackReplay = (event: "replay_start" | "replay_complete" | "replay_share", slug: string) => {
  if (process.env.NEXT_PUBLIC_ENABLE_REPLAY_EVENTS === "1") track(event, { replay: slug });
};

export default function ReplayClient({ slug }: { slug: string }) {
  const [replay, setReplay] = useState<ReplayResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [shareStatus, setShareStatus] = useState("");
  const [speed, setSpeed] = useState(1);
  const [started, setStarted] = useState(false);
  const [completed, setCompleted] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setCursor(0);
    setPlaying(false);
    setReplay(null);
    setError(null);
    setCompleted(false);
    setStarted(false);
    const candidates = [
      "/api/replays",
      process.env.NEXT_PUBLIC_API_URL ? `${process.env.NEXT_PUBLIC_API_URL}/v1/replays` : "",
      process.env.NEXT_PUBLIC_REPLAY_API_URL ? `${process.env.NEXT_PUBLIC_REPLAY_API_URL}/replays` : "",
    ].filter((value, index, all): value is string => Boolean(value) && all.indexOf(value) === index);
    const load = async () => {
      let lastError = "Replay unavailable";
      if (recordings.includes(slug)) {
        try {
          const response = await fetch("/replays/" + slug + ".json", { cache: "force-cache" });
          if (response.ok) {
            if (!cancelled) setReplay(await response.json() as ReplayResponse);
            return;
          }
          lastError = "The recording is unavailable.";
        } catch {
          lastError = "The recording could not be loaded.";
        }
      }
      for (const api of candidates) {
        try {
          const response = await fetch(`${api}/${encodeURIComponent(slug)}`);
          if (response.ok) {
            if (!cancelled) setReplay(await response.json() as ReplayResponse);
            return;
          }
          lastError = `Replay unavailable (${response.status})`;
        } catch (reason) {
          lastError = reason instanceof Error ? reason.message : lastError;
        }
      }
      if (!cancelled) setError(lastError);
    };
    void load();
    return () => { cancelled = true; };
  }, [slug]);

  const frames = useMemo(() => replay?.snapshot?.players && Array.isArray(replay.events) ? replayFrames(replay.snapshot, replay.events) : [], [replay]);
  const frame = frames[cursor];
  const last = frames.length - 1;
  const isVerified = replay?.mode === "flybrain" && replay.provenance?.verified === true && replay.provenance.brain_fallbacks === 0;
  const jump = (index: number) => {
    setPlaying(false);
    setCompleted(false);
    setCursor(Math.min(last, Math.max(0, index)));
  };
  const play = () => {
    if (!started || cursor === last) {
      setStarted(true);
      setCompleted(false);
      trackReplay("replay_start", slug);
    }
    if (cursor === last) setCursor(0);
    setPlaying(value => !value);
  };

  useEffect(() => {
    if (!playing || !frame) return;
    if (cursor === last) {
      setPlaying(false);
      if (!completed) trackReplay("replay_complete", slug);
      setCompleted(true);
      return;
    }
    const timer = window.setTimeout(() => setCursor(value => value + 1), frame.delay / speed);
    return () => window.clearTimeout(timer);
  }, [playing, cursor, last, frame, speed, slug, completed]);

  const shareReplay = async () => {
    const url = new URL(`/replay/${encodeURIComponent(slug)}`, window.location.origin).toString();
    const shareFn = (navigator as Navigator & { share?: (data: ShareData) => Promise<void> }).share;
    try {
      if (typeof shareFn === "function") {
        await shareFn.call(navigator, { title: "Fly Poker — a recorded hand", text: "Watch a Fly Poker hand replay.", url });
      } else {
        await copyText(url);
      }
      setShareStatus(typeof shareFn === "function" ? "Link shared." : "Replay link copied.");
      trackReplay("replay_share", slug);
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      try {
        await copyText(url);
        setShareStatus("Sharing was unavailable. Replay link copied instead.");
        trackReplay("replay_share", slug);
      } catch {
        setShareStatus(`Sharing is unavailable. Permalink: ${url}`);
      }
    }
  };

  const copyReplay = async () => {
    const url = new URL(`/replay/${encodeURIComponent(slug)}`, window.location.origin).toString();
    try {
      await copyText(url);
      setShareStatus("Replay link copied.");
      trackReplay("replay_share", slug);
    } catch {
      setShareStatus(`Copy unavailable. Permalink: ${url}`);
    }
  };

  if (!frame) return <div className="waiting-table" role="status">
    {error || replay ? <><strong>Recorded hand unavailable</strong>
      <span>{error ?? "The journal has no playable decisions."}</span>
      <a href={slug === "featured" ? "/" : "/replay/featured"}>{slug === "featured" ? "Return to table" : "Open featured hand"} ↗</a></> : "Opening recorded hand…"}
  </div>;
  const snapshot = frame.snapshot;
  const nextHand = recordings[(recordings.indexOf(slug) + 1) % recordings.length];
  const progress = 100 * cursor / Math.max(1, last);
  return <div className="hand-player">
    <TableView snapshot={snapshot} verified={isVerified}>
      <div className="playback">
        <button type="button" onClick={() => jump(0)} aria-label="Reset hand" title="Reset hand"><RotateCcw size={17} /></button>
        <button type="button" onClick={() => jump(cursor-1)} disabled={!cursor} aria-label="Previous event" title="Previous event"><SkipBack size={16}/></button>
        <button type="button" className="play-hand" onClick={play}>
          {playing ? <Pause size={16} fill="currentColor"/> : <Play size={16} fill="currentColor"/>}
          {playing ? "Pause" : cursor === last ? "Replay" : cursor ? "Resume" : "Play hand"}
        </button>
        <button type="button" onClick={() => jump(cursor+1)} disabled={cursor === last} aria-label="Next event" title="Next event"><SkipForward size={16}/></button>
        <button type="button" onClick={() => setSpeed(speed === 1 ? 2 : speed === 2 ? .5 : 1)}
          aria-label={`Change playback speed, currently ${speed}×`} title="Playback speed">{speed}×</button>
      </div>
      <div className="seek" style={{ "--progress": progress + "%" } as CSSProperties}>
        <input type="range" min={0} max={last} value={cursor} onChange={e => jump(Number(e.target.value))}
          aria-label="Replay position" aria-valuetext={snapshot.last_event} />
        {frames.map(({ snapshot: s, event }, i) => event.type === "street.revealed" || event.type === "showdown.resolved" ?
          <i key={i} style={{ left: (100*i / Math.max(1,last)) + "%" }} title={s.street}/> : null)}
      </div>
    </TableView>
    <section className="hand-details">
      {snapshot.street === "showdown" && <div className="payout-details" aria-label="Pot distribution">
        {snapshot.pots?.map((pot, i) => <div key={i}><span className="micro">{i === 0 ? "Main pot" : "Side pot " + i}</span>
          {snapshot.players.filter(player => pot[player.id]).map(player => <strong key={player.id}>{player.name} <b>{chips(pot[player.id])}</b></strong>)}
        </div>)}
        {snapshot.payoffs && <div><span className="micro">Net change</span>
          {snapshot.players.map(player => {
            const amount = snapshot.payoffs![player.seat];
            return <span key={player.id}>{player.name} {amount > 0 ? "+" : ""}{chips(amount)}</span>;
          })}
        </div>}
      </div>}
      <div className="hand-tools">
        <a href="#history" onClick={() => { const d = document.querySelector<HTMLDetailsElement>("#history"); if (d) d.open = true; }}><List size={16}/>Hand history</a>
        {cursor === last && recordings.includes(slug) && <a className="next-hand" href={`/replay/${nextHand}`}>Next hand →</a>}
        <span className="share-status" role="status">{shareStatus}</span>
        <button type="button" onClick={copyReplay}><Copy size={15}/>Copy link</button>
        <button type="button" onClick={shareReplay}><Share2 size={15}/>Share</button>
      </div>
      <div className="about-hand">
        <div><p className="micro">The experiment</p><h2>Six minds. <em>One table.</em></h2></div>
        <div><p>Six virtual fruit flies play Texas Hold’em. Each uses a separate copy of the same brain network. A trained poker policy translates its activity into bets, calls and folds.</p>
        <p>This hand plays back recorded decisions. PokerKit handled the deal, betting rules and payouts. Only spectators can see everyone’s hole cards.</p>
        <a href="/research">How the model works ↗</a></div>
      </div>
      <details id="history">
        <summary>Hand history <span>{frames.filter(f => f.event.type === "action.committed").length} decisions</span></summary>
        <div className="hand-history">{frames.map(({ snapshot: s, event }, i) => event.type !== "actor.thinking" &&
          <button type="button" key={i} aria-current={cursor === i ? "step" : undefined} onClick={() => {
            jump(i);
            document.querySelector(".broadcast")?.scrollIntoView({ block: "start" });
          }}>
            <span>{s.street}</span><strong>{s.last_event}</strong>
            <span>{event.type === "street.revealed" ? s.board.join(" ") : s.pot ? "Pot " + chips(s.pot) : "Settled"}</span>
          </button>)}</div>
      </details>
      {isVerified && <p className="provenance">Verified FlyBrain recording · 0 fallback actions · Manifest {replay?.provenance?.readout_manifest_sha256?.slice(0,12)} · Connectome {replay?.provenance?.connectome_sha256?.slice(0,12)}</p>}
    </section>
  </div>;
}

async function copyText(value: string) {
  const clipboard = navigator.clipboard?.writeText;
  if (typeof clipboard === "function") {
    await clipboard.call(navigator.clipboard, value);
    return;
  }
  const input = document.createElement("textarea");
  input.value = value;
  input.setAttribute("readonly", "");
  input.style.position = "fixed";
  input.style.opacity = "0";
  document.body.appendChild(input);
  input.select();
  const copied = document.execCommand("copy");
  input.remove();
  if (!copied) throw new Error("clipboard unavailable");
}
