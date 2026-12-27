"use client";

import { applyHandEvent } from "./hand";
import { create } from "zustand";
import type { DecisionTelemetry, EventEnvelope, LiveMessage, NeuralTelemetry, TableSnapshot } from "./types";

type ViewMode = "broadcast" | "inspection";
export type CameraMode = "broadcast" | "table" | "macro";

type FlyPokerStore = {
  snapshot: TableSnapshot | null;
  connected: boolean;
  viewMode: ViewMode;
  cameraMode: CameraMode;
  selectedFlyId: string | null;
  cleanCinema: boolean;
  muted: boolean;
  showCards: boolean;
  toggleCards: () => void;
  reducedMotion: boolean;
  events: EventEnvelope[];
  telemetry: Record<string, NeuralTelemetry>;
  decisions: Record<string, DecisionTelemetry>;
  setSnapshot: (snapshot: TableSnapshot | null) => void;
  applyMessage: (message: LiveMessage) => void;
  setConnected: (connected: boolean) => void;
  setViewMode: (viewMode: ViewMode) => void;
  cycleCamera: () => void;
  selectFly: (id: string) => void;
  toggleCinema: () => void;
  toggleMuted: () => void;
  setReducedMotion: (value: boolean) => void;
};

export const useFlyPokerStore = create<FlyPokerStore>((set) => ({
  snapshot: null,
  connected: false,
  viewMode: "broadcast",
  cameraMode: "broadcast",
  selectedFlyId: null,
  cleanCinema: false,
  muted: true,
  showCards: true,
  toggleCards: () => set(state => ({ showCards: !state.showCards })),
  reducedMotion: false,
  events: [],
  telemetry: {},
  decisions: {},
  setSnapshot: (snapshot) => set({ snapshot }),
  applyMessage: (message) => {
    if (message.kind === "status") {
      set({ connected: message.status.status === "live" });
      return;
    }
    if (message.kind === "snapshot") {
      set({ snapshot: message.snapshot, connected: true });
      return;
    }
    if (!message.event) return;
    const event = message.event;
    set((state) => {
      // Reconnects can replay the last few frames; keep the visual state
      // monotonic so snapshot-to-event handoff never jumps backwards.
      if (!state.snapshot) return state;
      if (event.sequence <= state.snapshot.sequence) return state;
      const nextSnapshot = applyHandEvent(state.snapshot, event);
      const payload = event.payload;
      if (event.type === "tournament.started") nextSnapshot.tournament_id = String(payload.tournamentId ?? event.tournamentId);
      if (event.type === "system.status" && (payload.mode === "flybrain" || payload.mode === "simulated")) {
        nextSnapshot.mode = payload.mode;
      }
      if (event.type === "brain.reset") {
        nextSnapshot.street = "intermission";
        nextSnapshot.current_actor = null;
      }
      if (["simulation.stopped", "brain.reset", "champion", "tournament.completed"].includes(event.type)) {
        nextSnapshot.last_event = String(payload.message ?? event.type.replaceAll(".", " "));
      }
      const playerId = String(payload.playerId ?? "");
      const priorDecision = state.decisions[playerId] ?? { features: {}, legalActions: [], logits: {} };
      const decisions = { ...state.decisions };
      if (event.type === "actor.thinking") {
        decisions[playerId] = {
          ...priorDecision,
          features: (payload.features ?? {}) as Record<string, number>,
          legalActions: Array.isArray(payload.legalActions) ? payload.legalActions.map(String) : [],
        };
      }
      if (event.type === "action.committed") {
        decisions[playerId] = {
          ...priorDecision,
          logits: (payload.logits ?? {}) as Record<string, number>,
          sizing: typeof payload.sizing === "string" ? payload.sizing : priorDecision.sizing,
        };
      }
      return {
        snapshot: nextSnapshot,
        events: [...state.events, event].slice(-80),
        decisions,
        telemetry: event.type === "brain.telemetry" && payload.playerId
          ? { ...state.telemetry, [String(payload.playerId)]: payload as unknown as NeuralTelemetry }
          : state.telemetry,
      };
    });
  },
  setConnected: (connected) => set({ connected }),
  setViewMode: (viewMode) => set({ viewMode }),
  cycleCamera: () => set((state) => ({ cameraMode: state.cameraMode === "broadcast" ? "table" : state.cameraMode === "table" ? "macro" : "broadcast" })),
  selectFly: (selectedFlyId) => set({ selectedFlyId, viewMode: "inspection" }),
  toggleCinema: () => set((state) => ({ cleanCinema: !state.cleanCinema })),
  toggleMuted: () => set((state) => ({ muted: !state.muted })),
  setReducedMotion: (reducedMotion) => set({ reducedMotion }),
}));
