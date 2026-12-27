import { useEffect, useRef } from "react";
import type { TableSnapshot } from "@/lib/types";

export function useTableSound(snapshot: TableSnapshot, muted: boolean) {
  const audio = useRef<AudioContext | null>(null);
  const previous = useRef(snapshot);
  useEffect(() => {
    if (muted || !window.AudioContext) return;
    const context = new AudioContext();
    audio.current = context;
    void context.resume();
    return () => { audio.current = null; void context.close(); };
  }, [muted]);

  useEffect(() => {
    const last = previous.current;
    previous.current = snapshot;
    const ctx = audio.current;
    if (!ctx || muted) return;
    const deal = snapshot.hand_id !== last.hand_id || (!last.players.some(p => p.hole_cards.length) && snapshot.players.some(p => p.hole_cards.length));
    const cards = deal ? 12 : snapshot.board.length - last.board.length;
    const won = snapshot.street === "showdown" && last.street !== "showdown";
    const count = cards > 0 ? cards : won ? 9 : snapshot.pot > last.pot ? 3 : 0;
    // Filtered friction for the card slide, short resonant impacts for clay.
    for (let i = 0; i < count; i++) {
      const paper = cards > 0;
      const duration = paper ? .12 : .043;
      const start = ctx.currentTime + i * (paper ? .076 : .041);
      const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate*duration), ctx.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let j = 0; j < samples.length; j++) samples[j] = Math.random()*2 - 1;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = (paper ? 1640 : 3300) + Math.random()*800;
      filter.Q.value = paper ? .7 : 9;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(.0001, start);
      gain.gain.exponentialRampToValueAtTime(paper ? .075 : .34, start + (paper ? .04 : .001));
      gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
      source.connect(filter).connect(gain).connect(ctx.destination);
      source.start(start);
    }
  }, [muted, snapshot]);
}
