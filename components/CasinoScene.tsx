"use client";

import { Canvas, useThree } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import { Component, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ErrorInfo, type ReactNode } from "react";
import * as THREE from "three";
import gsap from "gsap";
import type { FlyPlayer, TableSnapshot } from "@/lib/types";
import { cardRank, chips, folded, redSuit } from "@/lib/hand";
import type { CameraMode } from "@/lib/store";
import { Fly } from "./table/Fly";
import { Room, Table } from "./table/Room";
import { Pieces } from "./table/Pieces";
import { seats } from "./table/layout";
import { Contact } from "./table/Contact";

// Keep short deals and camera moves in step with the journal after throttled
// animation frames, including when the tab comes back from the background.
gsap.ticker.lagSmoothing(0);

type ViewProps = {
  snapshot: TableSnapshot;
  cameraMode: CameraMode;
  reducedMotion: boolean;
  cleanCinema: boolean;
  showCards: boolean;
  selected?: string | null;
};

export default function CasinoScene(props: ViewProps) {
  const [rendererState, setRendererState] = useState<"initializing" | "ready" | "context-lost" | "restoring" | "error">("initializing");
  const [canvasKey, setCanvasKey] = useState(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const canvasElement = useRef<HTMLCanvasElement | null>(null);
  const automaticRestarts = useRef(0);
  const scheduleRecovery = useCallback(() => {
    if (automaticRestarts.current >= 2) {
      setRendererState("error");
      return;
    }
    setRendererState("context-lost");
    if (retryTimer.current) return;
    retryTimer.current = setTimeout(() => {
      retryTimer.current = null;
      automaticRestarts.current += 1;
      setRendererState("restoring");
      setCanvasKey((key) => key + 1);
    }, 800);
  }, []);
  const handleContextLost = useCallback((event: Event) => {
    event.preventDefault();
    scheduleRecovery();
  }, [scheduleRecovery]);
  const handleContextRestored = useCallback(() => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
    automaticRestarts.current = 0;
    setRendererState("ready");
  }, []);
  useEffect(() => () => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    canvasElement.current?.removeEventListener("webglcontextlost", handleContextLost);
    canvasElement.current?.removeEventListener("webglcontextrestored", handleContextRestored);
  }, [handleContextLost, handleContextRestored]);
  useEffect(() => {
    if (rendererState !== "initializing" && rendererState !== "restoring") return;
    const timer = setTimeout(() => setRendererState((state) => state === "initializing" || state === "restoring" ? "error" : state), 30000);
    return () => clearTimeout(timer);
  }, [rendererState, canvasKey]);
  const retry = () => {
    automaticRestarts.current = 0;
    setRendererState("initializing");
    setCanvasKey((key) => key + 1);
  };
  return <div className="webgl-scene-shell">
    <SceneErrorBoundary key={canvasKey} onError={() => setRendererState("error")}>
      <Canvas shadows="soft" dpr={[1, 1.75]} gl={{ antialias: true, alpha: false, powerPreference: "high-performance" }} camera={{ position: [0, 7, 7], fov: 34, near: .08, far: 70 }} onCreated={({ gl, scene }) => {
      canvasElement.current = gl.domElement;
      gl.domElement.addEventListener("webglcontextlost", handleContextLost, { passive: false });
      gl.domElement.addEventListener("webglcontextrestored", handleContextRestored);
      if (gl.getContext().isContextLost()) {
        scheduleRecovery();
        return;
      }
      gl.setClearColor("#0b0e0c", 1);
      scene.background = new THREE.Color("#0b0e0c");
      gl.toneMappingExposure = .96;
    }} onError={(error) => { console.error("Fly Poker WebGL scene error", error); setRendererState("error"); }}>

      <Suspense fallback={null}>
        <Casino {...props} onReady={handleContextRestored} />
      </Suspense>
      </Canvas>
    </SceneErrorBoundary>
    {rendererState !== "ready" && <div className={`webgl-status-overlay ${rendererState === "error" ? "is-error" : ""}`} role="status">{rendererState === "error" ? <WebglErrorState onRetry={retry} /> : <><span className="panel-kicker">WEBGL / {rendererState.replace("-", " ").toUpperCase()}</span><strong>{rendererState === "context-lost" || rendererState === "restoring" ? "Restoring the live scene…" : "Lighting the felt…"}</strong></>}</div>}
  </div>;
}

function WebglErrorState({ onRetry }: { onRetry: () => void }) {
  return <div className="webgl-error-state"><strong>WebGL scene unavailable</strong><span>The renderer or a verified scene asset failed. Check graphics acceleration and try again.</span><button type="button" onClick={onRetry}>RETRY WEBGL</button></div>;
}


class SceneErrorBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error("Fly Poker scene asset failed", error, info.componentStack); this.props.onError(); }
  render() { return this.state.failed ? null : this.props.children; }
}



function Casino({ snapshot, cameraMode, cleanCinema, reducedMotion, selected, showCards, onReady }: ViewProps & { onReady: () => void }) {
  const { players, current_actor: actor } = snapshot;
  const active = players.find(player => player.id === actor);
  const focus = players.find(player => player.id === selected) ?? active ?? players.find(player => player.status === "winner") ?? players[0];
  const [orbiting, setOrbiting] = useState(false);
  const portrait = useThree(s => s.size.width < 740 && s.size.width / s.size.height < 1.14);
  useEffect(() => { onReady(); }, [onReady]);
  return <>
    <Room reducedMotion={reducedMotion} />
    <Table activeSeat={active?.seat} portrait={portrait} />
    <Pieces snapshot={snapshot} motion={!reducedMotion} showCards={showCards} portrait={portrait} />
    {players.map(player => <group key={player.id}>
      {(player.alive || player.hole_cards.length > 0) && <>
        <group position={[seats[player.seat].x, 0, seats[player.seat].z]} rotation-y={seats[player.seat].yaw}>
          <Contact width={.63} depth={.92} opacity={.57} />
        </group>
        <Fly player={player} active={player === active} motion={!reducedMotion} />
      </>}
      {!cleanCinema && !orbiting && cameraMode !== "macro" &&
        <SeatLabel player={player} active={player === active} showCards={showCards} portrait={portrait}
          won={snapshot.payouts?.[player.id]} dealer={player.seat === snapshot.dealer_seat} />}
    </group>)}
    <CameraRig mode={cameraMode} focusSeat={cameraMode === "macro" ? focus?.seat ?? 0 : 0} reducedMotion={reducedMotion} orbiting={orbiting} portrait={portrait} />
    <OrbitControls makeDefault enablePan={false} enableZoom={false} enableDamping={false}
      minPolarAngle={.06} maxPolarAngle={1.24} onStart={() => setOrbiting(true)} onEnd={() => setOrbiting(false)} />
  </>;
}

function CameraRig({ mode, focusSeat, reducedMotion, orbiting, portrait }: { mode: CameraMode; focusSeat: number; reducedMotion: boolean; orbiting: boolean; portrait: boolean }) {
  const { camera, size, controls } = useThree();
  const target = (controls as unknown as { target: THREE.Vector3 } | null)?.target;
  const first = useRef(true);
  const shot = useMemo(() => {
    const { x, z, yaw } = seats[focusSeat];
    const aspect = size.width / Math.max(1, size.height);
    if (mode === "macro") {
      const distance = Math.max(2.22, 2.6 / aspect);
      const at = new THREE.Vector3(x + .33*Math.sin(yaw), .105, z + .33*Math.cos(yaw));
      return { at, eye: at.clone().addScaledVector(new THREE.Vector3(Math.sin(yaw + .48), .63, Math.cos(yaw + .48)).normalize(), distance) };
    }
    if (portrait) {
      const angle = mode === "table" ? 1.5 : 1.23;
      const distance = Math.max(6.95 / aspect, 8.42 / (1 - 162 / Math.max(300, size.height))) / (2*Math.tan(17 * Math.PI/180));
      const at = new THREE.Vector3(mode === "table" ? -.27 : -.06, 0, 0);
      return { at, eye: new THREE.Vector3(at.x + distance*Math.cos(angle), distance*Math.sin(angle), 0) };
    }
    const angle = mode === "table" ? 1.48 : Math.min(1.08, Math.max(.66, 1.41 - .32*aspect));
    const h = Math.max(4.88, Math.sin(angle)*5.95 + .66);
    const reserved = size.width <= 900 ? 106 : size.width <= 1120 ? 80 : size.height < 585 ? 44 : 0;
    const distance = Math.max(9.65/aspect, h / (1 - reserved / Math.max(size.height, 340))) / (2*Math.tan(17 * Math.PI/180));
    const at = new THREE.Vector3(0, 0, mode === "table" ? 0 : .14);
    return { at, eye: new THREE.Vector3(0, distance * Math.sin(angle), at.z + distance * Math.cos(angle)) };
  }, [mode, focusSeat, size.width, size.height, portrait]);
  useLayoutEffect(() => {
    if (orbiting || !target) return;
    if (first.current || reducedMotion) {
      first.current = false;
      camera.position.copy(shot.eye);
      target.copy(shot.at);
      camera.lookAt(target);
      return;
    }
    const progress = { value: 0 };
    const start = camera.position.clone(), aim = target.clone();
    // Spherical interpolation keeps the lens above the felt between opposite seats.
    const a = new THREE.Spherical().setFromVector3(start.sub(aim));
    const b = new THREE.Spherical().setFromVector3(shot.eye.clone().sub(shot.at));
    if (Math.abs(a.theta - b.theta) > Math.PI) b.theta += Math.sign(a.theta - b.theta)*Math.PI*2;
    const tween = gsap.to(progress, { value: 1, duration: .78, ease: "power2.inOut", onUpdate() {
      const mix = (x: number, y: number) => THREE.MathUtils.lerp(x,y,progress.value);
      target.lerpVectors(aim, shot.at, progress.value);
      camera.position.setFromSphericalCoords(mix(a.radius,b.radius), mix(a.phi,b.phi), mix(a.theta,b.theta)).add(target);
      camera.lookAt(target);
    } });
    return () => { tween.kill(); };
  }, [camera, orbiting, reducedMotion, shot, target]);
  return null;
}

function SeatLabel({ player, showCards, active, won, dealer, portrait }: { player: FlyPlayer; showCards: boolean; active: boolean; won?: number; dealer: boolean; portrait: boolean }) {
  const { x, z } = seats[player.seat];
  const { width, height } = useThree(state => state.size);
  const small = width <= 1120;
  const side = Math.min(4.55, 3.45 + (width > 1050 ? 100 : 72) / Math.min(width / 9.65, height / 5.8));
  const out = folded(player) || (!player.alive && !player.hole_cards.length);
  const allIn = player.chips === 0 && player.alive && !out;
  const status = won ? "Won " + chips(won) : out ? folded(player) ? "Fold" : "Out"
    : allIn ? "All in" : player.status === "thinking" ? "To act" : player.bet ? "Bet " + chips(player.bet)
    : player.status === "check" ? "Check" : "";
  const anchor: [number, number, number] = portrait
    ? [z ? Math.sign(x)*1.48 : Math.sign(x)*3.94, .04, z ? Math.sign(z)*2.62 : 0]
    : z === 0
    ? [Math.sign(x) * (small ? 3.67 : Math.min(side, 4.825 - (width > 1050 ? 1080 : 925) / width)), .12, small ? -1.22 : 0]
    : [x*1.26, z < 0 ? .54 : -.04, z < 0 ? -2.35 : 2.33];
  return <Html center position={anchor} zIndexRange={[3, 1]} style={{ pointerEvents: "none" }}>
    <div className={`seat-label ${portrait && z ? "side-seat" : ""} ${active ? "acting" : ""} ${won ? "won" : ""} ${out ? "folded" : ""}`}
      style={{ "--accent": player.accent } as CSSProperties}>
      <div className="seat-info">
        <strong><i />{player.name}{dealer && <b>D</b>}</strong>
        <span>{chips(player.chips)} {status && <em>{status}</em>}</span>
      </div>
      {showCards && !out && <div className="seat-hand">{player.hole_cards.map(card =>
        <span key={card} className={redSuit(card) ? "heart" : ""}>{cardRank(card)}{card.slice(-1)}</span>)}</div>}
    </div>
  </Html>;
}
