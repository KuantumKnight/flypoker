"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Camera, Eye, Info, Play, Square } from "lucide-react";
import BowIntro from "@/components/BowIntro";
import { Masthead, TableView } from "@/components/TableView";
import { openingHand } from "@/lib/recordings";
import { useFlyPokerStore } from "@/lib/store";
import type { FlyPlayer, LiveMessage, NeuralTelemetry, TableSnapshot } from "@/lib/types";


const ReplayClient = dynamic(() => import("@/components/ReplayClient"), { ssr: false, loading: () => <div className="scene-loading">Opening the recorded hand…</div> });

type SimulationStatus = "loading" | "live" | "paused" | "starting" | "offline";
type SimulationAction = "start" | "stop" | null;

function normalizeSimulationStatus(status: unknown): SimulationStatus {
  return status === "live" || status === "paused" || status === "starting" ? status : "offline";
}

export default function Home() {
  const [opening, setOpening] = useState(true);
  const enterRoom = useCallback(() => setOpening(false), []);
  const [offlineReplay, setOfflineReplay] = useState(false);
  const [checkingConnection, setCheckingConnection] = useState(false);
  const [connectionCheck, setConnectionCheck] = useState<ConnectionCheckResult | null>(null);
  const [simulationStatus, setSimulationStatus] = useState<SimulationStatus>("loading");
  const [simulationAction, setSimulationAction] = useState<SimulationAction>(null);
  const [simulationControlsEnabled, setSimulationControlsEnabled] = useState(false);
  const [simulationMessage, setSimulationMessage] = useState<string | null>(null);
  const snapshot = useFlyPokerStore((state) => state.snapshot);
  const connected = useFlyPokerStore((state) => state.connected);
  const viewMode = useFlyPokerStore((state) => state.viewMode);
  const selectedFlyId = useFlyPokerStore((state) => state.selectedFlyId);
  const cleanCinema = useFlyPokerStore((state) => state.cleanCinema);
  const setSnapshot = useFlyPokerStore((state) => state.setSnapshot);
  const applyMessage = useFlyPokerStore((state) => state.applyMessage);
  const setConnected = useFlyPokerStore((state) => state.setConnected);
  const setViewMode = useFlyPokerStore((state) => state.setViewMode);
  const selectFly = useFlyPokerStore((state) => state.selectFly);
  const decisions = useFlyPokerStore((state) => state.decisions);
  const telemetry = useFlyPokerStore((state) => state.telemetry);
  const selectedFly = useMemo(() => snapshot?.players.find((player) => player.id === selectedFlyId) ?? snapshot?.players[0], [snapshot, selectedFlyId]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/simulation", { cache: "no-store" })
      .then((response) => response.json())
      .then((body: { enabled?: boolean; message?: string }) => {
        if (cancelled) return;
        setSimulationControlsEnabled(Boolean(body.enabled));
        if (!body.enabled) setSimulationMessage(body.message ?? "Simulation controls are not configured.");
      })
      .catch(() => {
        if (!cancelled) setSimulationMessage("Simulation controls could not be reached.");
      });
    return () => { cancelled = true; };
  }, []);

  const toggleSimulation = async () => {
    if (simulationAction || !simulationControlsEnabled) return;
    const action = simulationStatus === "live" ? "stop" : "start";
    setSimulationAction(action);
    setSimulationMessage(null);
    try {
      const response = await fetch(`/api/simulation/${action}`, { method: "POST" });
      const body = await response.json().catch(() => ({})) as { status?: unknown; message?: string; detail?: string };
      if (!response.ok) throw new Error(body.detail ?? body.message ?? "The simulation control request failed.");
      setSimulationStatus(normalizeSimulationStatus(body.status));
      setSimulationMessage(body.message ?? (action === "stop" ? "Simulation stopped." : "Simulation started."));
      if (action === "start" && process.env.NEXT_PUBLIC_API_URL) {
        const snapshotResponse = await fetch(`${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, "")}/v1/live/snapshot`, { cache: "no-store" });
        if (snapshotResponse.ok) setSnapshot(await snapshotResponse.json() as TableSnapshot);
      }
    } catch (error) {
      setSimulationMessage(error instanceof Error ? error.message : "The simulation control request failed.");
    } finally {
      setSimulationAction(null);
    }
  };

  const testConnection = async () => {
    const apiBase = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "");
    const wsUrl = process.env.NEXT_PUBLIC_LIVE_WS_URL;
    setCheckingConnection(true);

    if (!apiBase || !wsUrl) {
      setConnectionCheck({
        overall: false,
        checkedAt: new Date().toLocaleTimeString(),
        api: { ok: false, detail: "NEXT_PUBLIC_API_URL is not configured" },
        readiness: { ok: false, detail: "Vercel has no live host to probe" },
        websocket: { ok: false, detail: "NEXT_PUBLIC_LIVE_WS_URL is not configured" },
      });
      setCheckingConnection(false);
      return;
    }

    const probe = async (url: string) => {
      const started = performance.now();
      try {
        const response = await fetch(url, { cache: "no-store" });
        const body = await response.json().catch(() => null) as { status?: string; mode?: string; gpu?: string; runtimeNote?: string; detail?: { runtimeNote?: string } } | null;
        return { response, body, latency: Math.round(performance.now() - started) };
      } catch (error) {
        return { error: error instanceof Error ? error.message : "Request failed", latency: Math.round(performance.now() - started) };
      }
    };

    const [statusResult, readinessResult] = await Promise.all([
      probe(`${apiBase}/v1/status`),
      probe(`${apiBase}/health/ready`),
    ]);
    const apiOk = Boolean(statusResult.response?.ok);
    const readinessOk = Boolean(readinessResult.response?.ok);
    const websocket = await probeLiveSocket(wsUrl);
    const statusBody = statusResult.body;
    const readinessBody = readinessResult.body;
    const apiDetail = statusResult.error
      ? statusResult.error
      : `${statusBody?.status ?? "unknown"} · ${statusBody?.gpu ?? "GPU unavailable"} · ${statusResult.latency} ms`;
    const readinessDetail = readinessResult.error
      ? readinessResult.error
      : readinessOk
        ? `${readinessBody?.mode ?? "flybrain"} ready · ${readinessResult.latency} ms`
        : `${readinessBody?.detail?.runtimeNote ?? readinessBody?.runtimeNote ?? "readiness gate failed"} · ${readinessResult.latency} ms`;
    setConnectionCheck({
      overall: apiOk && readinessOk && websocket.ok,
      checkedAt: new Date().toLocaleTimeString(),
      api: { ok: apiOk, detail: apiDetail },
      readiness: { ok: readinessOk, detail: readinessDetail },
      websocket,
    });
    setCheckingConnection(false);
  };

  useEffect(() => {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ?? "";
    const wsUrl = process.env.NEXT_PUBLIC_LIVE_WS_URL;
    let cancelled = false;
    let polling: ReturnType<typeof setTimeout> | undefined;
    let configured = true;
    const selectFeaturedReplay = () => {
      if (cancelled) return;
      setConnected(false);
      setSimulationStatus("offline");
      setOfflineReplay(true);
    };
    const syncSnapshot = async () => {
      if (cancelled) return;
      let online = false;
      try {
        let data: TableSnapshot | null;
        let status: { status?: unknown } | null;
        if (apiUrl) {
          const [snapshotResponse, statusResponse] = await Promise.all([
            fetch(`${apiUrl}/v1/live/snapshot`, { cache: "no-store", signal: AbortSignal.timeout(5000) }),
            fetch(`${apiUrl}/v1/status`, { cache: "no-store", signal: AbortSignal.timeout(5000) }),
          ]);
          data = snapshotResponse.ok ? await snapshotResponse.json() as TableSnapshot : null;
          status = statusResponse.ok ? await statusResponse.json() as { status?: unknown } : null;
        } else {
          const response = await fetch("/api/live", { cache: "no-store" });
          if (!response.ok) throw new Error("Live snapshot unavailable");
          const body = await response.json() as { snapshot?: TableSnapshot; status?: { status?: unknown }; configured?: boolean };
          configured = body.configured !== false;
          data = body.snapshot ?? null;
          status = body.status ?? null;
        }
        if (!data || status?.status === "offline") {
          if (!cancelled && (!wsUrl || !useFlyPokerStore.getState().connected)) selectFeaturedReplay();
          return;
        }
        online = true;
        if (!cancelled) {
          const current = useFlyPokerStore.getState().snapshot;
          if (current && current.tournament_id === data.tournament_id && current.sequence > data.sequence) return;
          setSimulationStatus(normalizeSimulationStatus(status?.status));
          setOfflineReplay(false);
          if (!wsUrl || !apiUrl) setConnected(true);
          setSnapshot(data);
        }
      } catch {
        if (!useFlyPokerStore.getState().connected || !wsUrl) selectFeaturedReplay();
      } finally {
        if (!cancelled && configured && (!wsUrl || !apiUrl)) {
          polling = setTimeout(syncSnapshot, online ? 1100 : 30000);
        }
      }
    };
    void syncSnapshot();
    if (!wsUrl) {
      return () => { cancelled = true; clearTimeout(polling); };
    }
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      socket = new WebSocket(wsUrl);
      socket.onmessage = (message) => {
        if (cancelled) return;
        try {
          const payload = JSON.parse(message.data) as LiveMessage;
          if (payload.kind === "snapshot") {
            setOfflineReplay(false);
            setSimulationStatus(previous => previous === "paused" ? "paused" : "live");
          }
          if (payload.kind === "status" && payload.status.status === "offline") selectFeaturedReplay();
          if (payload.kind === "event" && payload.event.type === "simulation.stopped") setSimulationStatus("paused");
          if (payload.kind === "event" && payload.event.type === "system.status") setSimulationStatus(normalizeSimulationStatus(payload.event.payload.status));
          if (payload.kind === "status") setSimulationStatus(normalizeSimulationStatus(payload.status.status));
          if (payload.kind === "event" && (payload.event.type === "simulation.stopped" || payload.event.type === "system.status") && payload.event.payload.snapshot && typeof payload.event.payload.snapshot === "object") {
            setSnapshot(payload.event.payload.snapshot as unknown as TableSnapshot);
          }
          applyMessage(payload);
        } catch { /* ignore malformed telemetry */ }
      };
      socket.onclose = () => { if (cancelled) return; setConnected(false); retry = setTimeout(connect, 3500); };
      socket.onerror = () => socket?.close();
    };
    connect();
    return () => { cancelled = true; clearTimeout(retry); socket?.close(); clearTimeout(polling); };
  }, [applyMessage, setConnected, setSnapshot]);

  const live = offlineReplay ? null : snapshot;
  const status = offlineReplay ? "Featured replay" : simulationStatus === "paused" ? "Table paused"
    : simulationStatus === "loading" ? "Connecting" : simulationStatus === "live"
      ? connected ? live?.mode === "simulated" ? "Development simulation" : "Live table" : "Reconnecting"
      : "Starting";
  return <>
    {opening && <BowIntro onFinish={enterRoom} />}
    <main inert={opening} className={`app-shell poker-room ${cleanCinema ? "cinema-mode" : ""}`}>
      <Masthead status={status} slug={offlineReplay ? openingHand : undefined} live={!!live && connected && simulationStatus === "live"} controls={
        simulationControlsEnabled && <div className="simulation-control-wrap">
          <button className={`simulation-control-button ${simulationStatus === "live" ? "is-running" : ""}`}
            onClick={toggleSimulation} disabled={simulationStatus === "loading" || simulationAction !== null}>
            {simulationAction ? "Please wait…" : simulationStatus === "live"
              ? <><Square size={12} fill="currentColor" />Stop simulation</> : <><Play size={13} fill="currentColor" />Start simulation</>}
          </button>
          {simulationMessage && <span className="simulation-control-message" role="status">{simulationMessage}</span>}
        </div>
      } />
      {live ? <TableView snapshot={live} selected={viewMode === "inspection" ? selectedFly?.id : null} />
        : offlineReplay ? <ReplayClient slug={openingHand} />
        : <div className="waiting-table" role="status">Opening the table…</div>}
      {!cleanCinema && live && selectedFly && <>
        <section className="player-rail" aria-label="Players">
          {live.players.map((player) => <PlayerCard key={player.id} player={player} active={live.current_actor === player.id} selected={selectedFlyId === player.id} onClick={() => selectFly(player.id)} />)}
        </section>
        <section className="bottom-deck">
          <div className="deck-tabs" role="tablist" aria-label="Spectator panels">
            <button className={viewMode === "broadcast" ? "active" : ""} onClick={() => setViewMode("broadcast")}><Camera size={15} /> Broadcast</button>
            <button className={viewMode === "inspection" ? "active" : ""} onClick={() => setViewMode("inspection")}><Eye size={15} /> Inspect fly</button>
          </div>
          {viewMode === "inspection" ? <InspectionPanel player={selectedFly} decision={decisions[selectedFly.id]} telemetry={telemetry[selectedFly.id]} /> : <BroadcastPanel snapshot={live} />}
          <HonestyPanel mode={live.mode} />
        </section>
        <PortfolioNote mode={live.mode} connected={connected} />
      </>}

      <footer className="room-footer">
        <span>Spectator mode · Play chips only</span>
        <a href="/models/CREDITS.md">Model credits ↗</a>
        {offlineReplay && <details><summary>Live host offline</summary>
          <div className="connection-test"><button className="connection-test-button" onClick={testConnection} disabled={checkingConnection}>
            {checkingConnection ? "Testing…" : "Test live connection"}</button>
            {connectionCheck && <div className="connection-check-list" role="status">
              <CheckLine label="API" result={connectionCheck.api} />
              <CheckLine label="GPU" result={connectionCheck.readiness} />
              <CheckLine label="WebSocket" result={connectionCheck.websocket} />
            </div>}
          </div>
        </details>}
        <a href="/research">Model card ↗</a>
      </footer>
    </main>
  </>;
}

type ConnectionCheckLine = { ok: boolean; detail: string };
type ConnectionCheckResult = { overall: boolean; checkedAt: string; api: ConnectionCheckLine; readiness: ConnectionCheckLine; websocket: ConnectionCheckLine };

function CheckLine({ label, result }: { label: string; result: ConnectionCheckLine }) {
  return <div className="connection-check-line"><span className={`check-mark ${result.ok ? "ok" : "bad"}`}>{result.ok ? "✓" : "×"}</span><span><b>{label}</b><small>{result.detail}</small></span></div>;
}

function probeLiveSocket(url: string): Promise<ConnectionCheckLine> {
  return new Promise((resolve) => {
    let socket: WebSocket | undefined;
    let settled = false;
    const finish = (result: ConnectionCheckLine) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      socket?.close();
      resolve(result);
    };
    const timeout = window.setTimeout(() => finish({ ok: false, detail: "Timed out waiting for a live frame" }), 7000);
    try {
      socket = new WebSocket(url);
      socket.onmessage = (message) => {
        try {
          const payload = JSON.parse(message.data) as { snapshot?: unknown; status?: { status?: string } };
          if (payload.snapshot) finish({ ok: true, detail: "live snapshot received" });
          else finish({ ok: false, detail: `host reported ${payload.status?.status ?? "offline"}` });
        } catch {
          finish({ ok: false, detail: "received an unreadable frame" });
        }
      };
      socket.onerror = () => finish({ ok: false, detail: "WebSocket handshake failed" });
    } catch (error) {
      finish({ ok: false, detail: error instanceof Error ? error.message : "WebSocket could not start" });
    }
  });
}

function PortfolioNote({ mode, connected }: { mode: "simulated" | "flybrain"; connected: boolean }) {
  return <section className="portfolio-note" aria-label="Project notes">
    <div className="portfolio-note-intro">
      <span className="panel-kicker">UNDER THE TABLE</span>
      <h2>From neural activity to a bet.</h2>
      <p>Each player receives a different view of the hand. A trained readout translates patterns of neural activity into a move and a bet size.</p>
      <a href="/research">READ THE MODEL CARD ↗</a>
      <a href="https://github.com/KuantumKnight/flypoker" target="_blank" rel="noreferrer">VIEW SOURCE ↗</a>
    </div>
    <div className="portfolio-note-list">
      <div className="portfolio-note-row"><span>01</span><div><strong>WIRING</strong><p>Six independent neural states share one immutable MaleCNS connectome.</p></div><b>{mode === "flybrain" ? "LIVE GPU" : "DEV ADAPTER"}</b></div>
      <div className="portfolio-note-row"><span>02</span><div><strong>RULES</strong><p>PokerKit owns legality, betting rounds, side pots, showdowns, and payouts.</p></div><b>DETERMINISTIC</b></div>
      <div className="portfolio-note-row"><span>03</span><div><strong>ARCHIVE</strong><p>Every hand becomes an event log that can be revisited after the table sleeps.</p></div><b>{connected ? "STREAMING" : "REPLAY READY"}</b></div>
    </div>
  </section>;
}

function PlayerCard({ player, active, selected, onClick }: { player: FlyPlayer; active: boolean; selected: boolean; onClick: () => void }) {
  const showCards = useFlyPokerStore(state => state.showCards);
  return <button className={`player-card ${active ? "active" : ""} ${selected ? "selected" : ""}`} onClick={onClick} style={{ "--accent": player.accent } as CSSProperties} aria-label={`Inspect ${player.name}, ${player.style}`}>
    <span className="player-light" /><span className="player-name">{player.name}</span><span className="player-style">{player.style}</span>
    <span className="player-cards">{showCards && player.hole_cards.map((card) => <span key={card} className={card.includes("♥") || card.includes("♦") ? "red-card" : ""}>{card}</span>)}</span>
    <span className="player-meta"><span>{player.chips.toLocaleString()}</span><span>{Math.round(player.equity * 100)}% EQ</span></span>
  </button>;
}

function BroadcastPanel({ snapshot }: { snapshot: TableSnapshot }) {
  return <div className="broadcast-panel"><div><span className="panel-kicker">THE HAND</span><strong>{snapshot.board.length ? snapshot.board.join("  ") : "Waiting for the first reveal"}</strong></div><div className="broadcast-copy">Each fly sees its own cards and the public board. Choose a seat to inspect its last decision.</div>{snapshot.street === "showdown" && <a className="replay-link" href={`/replay/${snapshot.tournament_id}-${snapshot.hand_id}`}>Open replay ↗</a>}</div>;
}

function InspectionPanel({ player, decision, telemetry }: { player: FlyPlayer; decision?: { features: Record<string, number>; legalActions: string[]; logits: Record<string, number>; sizing?: string }; telemetry?: NeuralTelemetry }) {
  const features = Object.entries(telemetry?.features ?? decision?.features ?? {});
  const legalActions = decision?.legalActions ?? [];
  const logits = Object.entries(decision?.logits ?? {});
  const activity = telemetry?.activity ?? 0;
  const regions = telemetry?.regions ?? {};
  const populations = telemetry?.stimulatedPopulations ?? [];
  const sampledCount = telemetry?.sampledNeuronCount ?? 0;
  return <div className="inspection-panel"><div className="inspection-heading"><div><span className="panel-kicker">INSPECTING / {player.name.toUpperCase()}</span><strong>{player.style}</strong><p className="inspection-stack">STACK {player.chips.toLocaleString()} · EQUITY {Math.round(player.equity * 100)}%</p></div><span className="inspection-live"><span className="live-dot online" /> {telemetry?.mode === "flybrain" ? "MALECNS LIVE" : "WAITING"}</span></div><div className="inspection-grid"><div><span className="data-label">PUBLIC STATISTICS</span><p>VPIP <strong>{Math.round(player.vpip * 100)}%</strong><br />PFR <strong>{Math.round(player.pfr * 100)}%</strong><br />AGGRESSION <strong>{Math.round(player.aggression * 100)}%</strong></p><span className="data-label sub-label">CURRENT TELL</span><p>{player.tell}</p><span className="data-label sub-label">LEGAL ACTION MASK</span><div className="legal-mask">{legalActions.length ? legalActions.map((action) => <b key={action}>{action.toUpperCase()}</b>) : <span className="mono">WAITING FOR DECISION FRAME</span>}</div><span className="data-label sub-label">STIMULATED POPULATIONS</span><div className="legal-mask">{populations.length ? populations.map((population) => <b key={population}>{population}</b>) : <span className="mono">WAITING FOR NEURAL FRAME</span>}</div></div><div><span className="data-label">ENCODED FEATURE PULSES</span><div className="activity-bars">{features.length ? features.map(([label, value]) => <span key={label}><i style={{ width: `${Math.max(18, Number(value) * 100)}%` }} /><b>{label}</b></span>) : <span className="mono">WAITING FOR VERIFIED ENCODER OUTPUT</span>}</div><span className="data-label sub-label">LIVE CNS SAMPLE {sampledCount ? `/ ~${sampledCount.toLocaleString()} POSITIONS` : ""}</span>{telemetry ? <BrainSample activity={activity} regions={regions} sampledSpikes={telemetry.sampledSpikes} /> : <div className="brain-map-empty">Waiting for the first FlyBrain telemetry frame.</div>}</div><div><span className="data-label">READOUT TELEMETRY</span><p>Chosen action: <strong>{player.status.toUpperCase()}</strong><br />Sizing: <strong>{decision?.sizing ?? "waiting"}</strong><br />Logits: <strong>{logits.length ? logits.map(([name, value]) => `${name} ${Number(value).toFixed(2)}`).join(" · ") : "waiting"}</strong><br />Descending view: <strong>{sampledCount ? `~${sampledCount.toLocaleString()} sampled positions` : "waiting"}</strong></p><span className="model-note">{telemetry ? "Sampled activity from the MaleCNS; never the full brain matrix." : "No synthetic activity is shown before the live telemetry frame arrives."}</span></div></div></div>;
}

function BrainSample({ activity, regions, sampledSpikes }: { activity: number; regions: Record<string, number>; sampledSpikes: number[] }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const points = useMemo(() => {
    const generated: Array<{ x: number; y: number; region: "optic" | "central" | "descending" | "motor" }> = [];
    let seed = 0x9e3779b9;
    const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed >>> 8) / 0xffffff; };
    for (let index = 0; index < 12000; index += 1) {
      const band = index / 12000;
      let region: "optic" | "central" | "descending" | "motor";
      let x = 0;
      let y = 0;
      if (band < 0.68) {
        const right = band >= 0.34;
        const angle = random() * Math.PI * 2;
        const radius = Math.sqrt(random());
        x = (right ? 358 : 122) + Math.cos(angle) * radius * 94;
        y = 69 + Math.sin(angle) * radius * 53;
        region = "optic";
      } else if (band < 0.84) {
        x = 240 + (random() - 0.5) * 66;
        y = 55 + random() * 73;
        region = "central";
      } else if (band < 0.94) {
        x = 240 + (random() - 0.5) * 32;
        y = 112 + random() * 61;
        region = "descending";
      } else {
        x = 240 + (random() - 0.5) * 88;
        y = 169 + (random() - 0.5) * 18;
        region = "motor";
      }
      generated.push({ x, y, region });
    }
    return generated;
  }, []);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const width = 480;
    const height = 205;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    const regionActivity = {
      optic: Math.max(0, Math.min(1, Number(regions.sensory ?? activity))),
      central: Math.max(0, Math.min(1, Number(regions.central ?? activity))),
      descending: Math.max(0, Math.min(1, Number(regions.drives ?? activity))),
      motor: Math.max(0, Math.min(1, Number(regions.motor ?? activity))),
    };
    const colors = { optic: [99, 219, 195], central: [242, 197, 107], descending: [229, 143, 176], motor: [155, 138, 251] } as const;
    context.strokeStyle = "rgba(173,225,215,.2)";
    context.lineWidth = 0.8;
    context.beginPath();
    context.moveTo(211, 70); context.bezierCurveTo(224, 75, 225, 87, 240, 93); context.bezierCurveTo(255, 87, 256, 75, 269, 70);
    context.moveTo(240, 94); context.bezierCurveTo(236, 123, 240, 145, 240, 188);
    context.stroke();
    for (const point of points) {
      const [red, green, blue] = colors[point.region];
      context.fillStyle = `rgba(${red},${green},${blue},${0.09 + regionActivity[point.region] * 0.34})`;
      context.fillRect(point.x, point.y, 1.05, 1.05);
    }
    context.shadowBlur = 7;
    context.shadowColor = "#f2c56b";
    context.fillStyle = "rgba(255,244,191,.98)";
    for (const neuronId of sampledSpikes) {
      const index = Math.max(0, Math.min(points.length - 1, Math.floor(Math.abs(neuronId) * points.length / 166700)));
      const point = points[index];
      if (point) context.fillRect(point.x - 1.2, point.y - 1.2, 3.4, 3.4);
    }
    context.shadowBlur = 0;
  }, [activity, points, regions, sampledSpikes]);
  return <div className="brain-map-wrap"><canvas ref={canvasRef} className="brain-sample-canvas" role="img" aria-label="Live sampled activity view of approximately 12,000 neuron positions from the full MaleCNS network" /><div className="brain-map-caption"><span>● LIVE FIRING / {sampledSpikes.length} SPIKES</span><span>MALECNS · SAMPLE PROJECTION</span></div><div className="brain-legend"><span><i className="legend-optic" />OPTIC LOBES</span><span><i className="legend-central" />CENTRAL COMPLEX</span><span><i className="legend-descending" />DESCENDING</span><span><i className="legend-motor" />MOTOR</span></div></div>;
}

function HonestyPanel({ mode }: { mode: "simulated" | "flybrain" }) {
  return <details className="honesty-panel"><summary><Info size={14} /> WHAT IS REAL? <span>{mode === "flybrain" ? "MALECNS RUNTIME" : "DEVELOPMENT ONLY"}</span></summary><div className="honesty-copy"><p><strong>Real:</strong> the MaleCNS wiring and LIF network, PokerKit rules, and recorded event protocol are shown only after the live readiness gate passes.</p><p><strong>Engineered:</strong> poker inputs are feature-detector pulses, and poker strategy lives in trained linear readouts. Per-fly seeded neural states and separate readout variants create the six profiles.</p><p><strong>Not claimed:</strong> this is not evidence that biological flies understand poker. Offline mode never substitutes synthetic cards or neural activity.</p><p className="model-credit">Scene assets: <a href="https://opengameart.org/content/spy-fly" target="_blank" rel="noreferrer">Spy Fly by sunburn</a> (CC BY 3.0) and <a href="https://opengameart.org/content/poker-pack" target="_blank" rel="noreferrer">Poker Pack by mehrasaur</a> (CC0).</p></div></details>;
}
