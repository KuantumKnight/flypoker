"use client";

import { Pause, Play, SkipForward, Volume2, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { WingedSpade } from "./TableView";
import styles from "./BowIntro.module.css";

export default function BowIntro({ onFinish }: { onFinish: () => void }) {
  const film = useRef<HTMLVideoElement>(null);
  const progress = useRef<HTMLDivElement>(null);
  const [muted, setMuted] = useState(true);
  const [paused, setPaused] = useState(false);
  const [ending, setEnding] = useState(false);

  useEffect(() => {
    const video = film.current!;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (motion.matches || window.location.hash) {
      onFinish();
      return;
    }

    const skip = (event: KeyboardEvent) => {
      if (event.key === "Escape") onFinish();
    };
    window.addEventListener("keydown", skip);
    motion.addEventListener("change", onFinish);

    // Go directly to the table if playback stalls. A deliberate pause can last indefinitely.
    let timeout: number;
    const watchPlayback = () => {
      window.clearTimeout(timeout);
      if (!video.paused && !video.ended) timeout = window.setTimeout(onFinish, 4000);
      if (progress.current && video.duration) {
        progress.current.style.transform = `scaleX(${video.currentTime / video.duration})`;
      }
    };
    video.addEventListener("timeupdate", watchPlayback);
    video.addEventListener("play", watchPlayback);
    video.addEventListener("pause", watchPlayback);
    let cancelled = false;
    video.muted = true;
    video.play().catch(() => { if (!cancelled) onFinish(); });
    watchPlayback();
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      video.removeEventListener("timeupdate", watchPlayback);
      video.removeEventListener("play", watchPlayback);
      video.removeEventListener("pause", watchPlayback);
      video.pause();
      window.removeEventListener("keydown", skip);
      motion.removeEventListener("change", onFinish);
    };
  }, [onFinish]);

  function togglePlayback() {
    const video = film.current!;
    if (video.paused) video.play().catch(onFinish);
    else video.pause();
  }

  return (
    <section
      className={`${styles.intro} ${ending ? styles.ending : ""}`}
      aria-label="Fly Poker. Six minds. One table."
      inert={ending}
      onAnimationEnd={event => { if (event.target === event.currentTarget) onFinish(); }}
    >
      <video
        ref={film}
        className={styles.film}
        src="/intro/the-bow.mp4"
        poster="/intro/the-bow.webp"
        width={2048}
        height={1024}
        preload="none"
        playsInline
        muted={muted}
        disablePictureInPicture
        aria-label="The Bow. A fly in a waistcoat adjusts his bow tie, tips his hat and bows."
        onPlay={() => setPaused(false)}
        onPause={event => { if (!event.currentTarget.ended) setPaused(true); }}
        onEnded={() => setEnding(true)}
        onError={onFinish}
      />
      <div className={styles.frame} aria-hidden>
        <div className={styles.crest}><WingedSpade /></div>
        <Corner /><Corner /><Corner /><Corner />
        <div ref={progress} className={styles.progress} />
      </div>
      <div className={styles.title} aria-hidden>
        <span>Fly</span>
        <i>Poker</i>
        <div className={styles.tagline}>
          <small>Six minds</small>
          <small>One table</small>
        </div>
      </div>
      <div className={styles.controls}>
        <button type="button" onClick={togglePlayback} aria-label={paused ? "Resume intro" : "Pause intro"}>
          {paused ? <Play fill="currentColor" /> : <Pause fill="currentColor" />}
        </button>
        <button type="button" onClick={() => setMuted(!muted)} aria-label={muted ? "Unmute intro" : "Mute intro"}>
          {muted ? <VolumeX /> : <Volume2 />}
        </button>
        <button type="button" className={styles.skip} onClick={onFinish}>Skip intro <SkipForward fill="currentColor" /></button>
      </div>
    </section>
  );
}

function Corner() {
  return (
    <svg className={styles.corner} viewBox="0 0 84 84" fill="none" stroke="currentColor">
      <path d="M84 6H37c0 17-14 31-31 31v47M64 10H41c0 17-14 31-31 31v23" />
      <path fill="currentColor" stroke="none" d="M6 6q11 3 19 19Q9 18 6 6Zm9 0h14l-3 14ZM6 15v14l14-3Zm14 14 8 2 5 11-11-5Z" />
    </svg>
  );
}
