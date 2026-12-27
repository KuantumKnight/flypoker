import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLoader } from "@react-three/fiber";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import * as THREE from "three";
import gsap from "gsap";
import { chipStacks, folded } from "@/lib/hand";
import type { FlyPlayer, TableSnapshot } from "@/lib/types";
import { chipDiameter, chipHeight, seats, potPosition, type Point } from "./layout";
import { cardPrint, chipPrint } from "./printing";
import { Contact } from "./Contact";

function cardStock(object: THREE.Group) {
  const geometry = (object.children[0] as THREE.Mesh).geometry.clone();
  // Remove the authored roll, then print both faces in the card's local plane.
  geometry.rotateZ(-Math.atan2(.7204, .6936));
  const { position, normal } = geometry.attributes;
  const uv = new THREE.BufferAttribute(new Float32Array(position.count * 2), 2);
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, .5 + position.getX(i) / 6.31, .5 - position.getZ(i) / 8.8);
  }
  geometry.setAttribute("uv", uv);
  geometry.clearGroups();
  for (let i = 0; i < position.count; i += 3) {
    const side = normal.getY(i) > .9 ? 0 : normal.getY(i) < -.9 ? 1 : 2;
    const last = geometry.groups.at(-1);
    if (last?.materialIndex === side) last.count += 3;
    else geometry.addGroup(i, 3, side);
  }
  return geometry.scale(1/6.3, .21, 1/6.3);
}

function chipStock(object: THREE.Group) {
  const geometry = (object.children[0] as THREE.Mesh).geometry.clone();
  const { position, normal } = geometry.attributes;
  const uv = new THREE.BufferAttribute(new Float32Array(position.count * 2), 2);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i);
    const factor = Math.abs(normal.getY(i)) > .8 ? .196 : .48 / Math.max(.001, Math.hypot(x, z));
    uv.setXY(i, .5 + x * factor, .5 - z * factor);
  }
  geometry.setAttribute("uv", uv);
  geometry.clearGroups();
  return geometry.scale(chipDiameter / 5, chipHeight / .5, chipDiameter / 5);
}

function ink(map: THREE.Texture) {
  return new THREE.MeshStandardMaterial({ map, roughness: .57, side: THREE.DoubleSide });
}

function useStock() {
  const [card, chip] = useLoader(OBJLoader, ["/models/card.obj", "/models/chip_25.obj"]);
  const stock = useMemo(() => {
    const cards = new Map<string, THREE.MeshStandardMaterial>();
    const chips = new Map<number, THREE.MeshStandardMaterial>();
    return {
      card: cardStock(card), chip: chipStock(chip),
      edge: new THREE.MeshStandardMaterial({ color: "#e5d7ba" }),
      face(key: string) {
        if (!cards.has(key)) cards.set(key, ink(cardPrint(key)));
        return cards.get(key)!;
      },
      clay(value: number) {
        if (!chips.has(value)) chips.set(value, ink(chipPrint(value)));
        return chips.get(value)!;
      },
      dispose() {
        for (const mat of [...cards.values(), ...chips.values()]) {
          mat.map?.dispose();
          mat.dispose();
        }
        this.edge.dispose();
        this.card.dispose();
        this.chip.dispose();
      },
    };
  }, [card, chip]);
  useEffect(() => () => stock.dispose(), [stock]);
  return stock;
}
type Stock = ReturnType<typeof useStock>;

function PlayingCard({ stock, label, at, angle, delay, board = false, muck = false, raised = false, faceUp = true, motion }: {
  stock: Stock; label: string; at: Point; angle: number; delay: number;
  board?: boolean; muck?: boolean; raised?: boolean; faceUp?: boolean; motion: boolean;
}) {
  const card = useRef<THREE.Group>(null);
  const shadow = useRef<THREE.Group>(null);
  const last = useRef<{ faceUp: boolean; muck: boolean } | null>(null);
  const w = board ? .386 : .31;
  const height = raised ? .011 : .005;
  const [x, z] = at;
  useLayoutEffect(() => () => { last.current = null; }, []);
  useLayoutEffect(() => {
    const node = card.current!;
    const contact = shadow.current!;
    const previous = last.current;
    last.current = { faceUp, muck };
    const target = faceUp ? 0 : Math.PI;
    const turn = previous && !muck && previous.faceUp !== faceUp;
    const reset = () => {
      node.position.set(x, height, z);
      node.rotation.set(0, angle, target, "YXZ");
      contact.visible = node.visible = !muck;
    };
    reset();
    if (!motion || (muck ? !previous || previous.muck : previous && !turn)) return;
    contact.visible = false;
    node.visible = muck;
    const t = { value: 0 };
    const tween = gsap.to(t, {
      value: 1, duration: muck || turn ? .38 : board ? .58 : .46, delay: muck || turn ? 0 : delay, ease: "power2.out",
      onUpdate() {
        const f = t.value, lift = Math.sin(f * Math.PI);
        if (muck) {
          node.visible = f < 1;
          node.position.set(x * (1 - .51*f), height + .2*lift, z * (1 - .52*f));
          node.rotation.z = target + (Math.PI - target) * f;
          node.rotation.y = angle + .76 * f;
        } else if (turn) {
          node.visible = true;
          node.rotation.z = Math.PI * (faceUp ? 1 - f : f);
          node.position.y = height + lift * w * .58;
        } else {
          node.visible = true;
          node.rotation.z = Math.PI + (target - Math.PI) * f;
          node.rotation.y = angle + (1-f) * .38;
          node.position.set(-.34 + (x + .34)*f, height + (1-f)*.28 + lift*w*.55, -1.48 + (z + 1.48)*f);
        }
      },
      onComplete: reset,
    });
    return () => { tween.kill(); };
  }, [angle, board, delay, height, faceUp, motion, muck, w, x, z]);
  return <>
    <group ref={shadow} position={[x,0,z]} rotation-y={angle}>
      <Contact width={w*1.15} depth={w*1.53} opacity={.54} square />
    </group>
    <group ref={card}>
      <mesh castShadow receiveShadow geometry={stock.card} material={[stock.face(label), stock.face(""), stock.edge]} scale={w} />
    </group>
  </>;
}

function Stack({ stock, denomination, count, index, total }: {
  stock: Stock; denomination: number; count: number; index: number; total: number;
}) {
  const stack = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const item = new THREE.Object3D();
    const mesh = stack.current!;
    for (let i = 0; i < count; i++) {
      item.position.set(Math.sin(i*3.1)*.002, chipHeight * (i + .5), Math.sin(i * 7.4)*.003);
      item.rotation.y = i === count - 1 ? .1 * Math.sin(count) : i * 1.845;
      item.updateMatrix();
      mesh.setMatrixAt(i, item.matrix);
    }
    mesh.count = count;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [count]);
  const cols = Math.min(total, 3);
  const offset = (index < 3 ? cols : total - 3) - 1;
  return <group position={[(index % 3 - offset / 2) * .187, 0, (index < 3 ? 0 : .178) - (total > 3 ? .09 : 0)]}>
    <Contact width={.32} depth={.32} opacity={.88} />
    <instancedMesh ref={stack} castShadow receiveShadow args={[stock.chip, stock.clay(denomination), 16]} />
  </group>;
}

function Bank({ stock, value, at, from, change, motion }: {
  stock: Stock; value: number; at: Point; from?: Point; change?: boolean; motion: boolean;
}) {
  const group = useRef<THREE.Group>(null);
  const piles = chipStacks(value, change);
  const [x, z] = at;
  useLayoutEffect(() => {
    const node = group.current!;
    node.position.set(x, 0, z);
    if (!value || !from || !motion) return;
    const tween = gsap.fromTo(node.position, { x: from[0], z: from[1] }, {
      x, z, duration: change ? .73 : .41, ease: "power2.out",
    });
    return () => { tween.kill(); };
  }, [from, x, z, value, motion, change]);
  return <group ref={group}>{piles.map((pile, i) => <Stack key={i} stock={stock} index={i} total={piles.length} {...pile} />)}</group>;
}

function Place({ stock, player, dealer, showCards, motion, incoming, portrait, order }: {
  stock: Stock; player: FlyPlayer; dealer: boolean; showCards: boolean; motion: boolean; incoming: number; portrait: boolean; order: number;
}) {
  const { seat, hole_cards: cards } = player;
  const { cards: [x, z], stack, wager } = seats[seat];
  const side = Math.sign(x);
  const muck = folded(player);
  return <>
    {cards.map((card, i) => <PlayingCard key={card} stock={stock} label={card} faceUp={showCards}
      at={portrait ? [x + (i - .5)*.036, z - (i - .5)*.239] : [x + (i - .5)*.239, z + (i - .5)*.036]}
      angle={(portrait ? Math.PI/2 : 0) + side*.102 + (.5 - i)*.268}
      delay={order*.072 + i*.44} raised={!!i} muck={muck} motion={motion} />)}
    <Bank stock={stock} at={stack} value={player.chips - incoming} change motion={motion} />
    {incoming > 0 && <Bank stock={stock} at={stack} value={incoming} change from={portrait ? portraitPot : potPosition} motion={motion} />}
    <Bank stock={stock} at={wager} value={player.bet ?? 0} from={stack} motion={motion} />
    {dealer && <mesh castShadow geometry={stock.chip} material={stock.clay(0)} rotation-y={portrait ? Math.PI/2 : 0} scale={[1.42, 2.45, 1.42]}
      position={[x - side*.48, .02, z + (seat % 3 === 0 ? .15 : 0)]} />}
  </>;
}

const portraitPot = [-.63, 0] as const;
export function Pieces({ snapshot, showCards, motion, portrait }: { snapshot: TableSnapshot; showCards: boolean; motion: boolean; portrait: boolean }) {
  const stock = useStock();
  const { players, board, pot, dealer_seat, payouts } = snapshot;
  const collected = Math.max(0, pot - players.reduce((total, p) => total + (p.bet ?? 0), 0));
  const center = portrait ? portraitPot : potPosition;
  const previous = useRef(snapshot);
  const [collecting, setCollecting] = useState<FlyPlayer[]>([]);
  const [pushing, setPushing] = useState(false);
  useLayoutEffect(() => {
    const prior = previous.current;
    previous.current = snapshot;
    if (!motion || prior.hand_id !== snapshot.hand_id || prior.tournament_id !== snapshot.tournament_id ||
      snapshot.sequence < prior.sequence) {
      setCollecting([]);
      setPushing(false);
      return;
    }
    if (snapshot.street === prior.street) return;
    if (snapshot.street === "showdown") {
      setCollecting([]);
      setPushing(true);
    } else if (snapshot.board.length > prior.board.length) {
      setCollecting(prior.players.filter(p => p.bet));
    }
  }, [motion, snapshot]);
  useEffect(() => {
    if (!collecting.length && !pushing) return;
    const timer = setTimeout(() => {
      setCollecting([]);
      setPushing(false);
    }, pushing ? 730 : 410);
    return () => clearTimeout(timer);
  }, [collecting, pushing]);
  const inTransit = collecting.reduce((n, p) => n + (p.bet ?? 0), 0);
  const allIn = players.filter(p => !folded(p) && p.hole_cards.length && p.chips > 0).length < 2;
  const contested = players.filter(p => !folded(p) && p.hole_cards.length).length > 1;
  return <group key={snapshot.tournament_id + snapshot.hand_id}>
    {players.map(player => <Place key={player.id} stock={stock} player={player} portrait={portrait} dealer={dealer_seat === player.seat}
      order={(player.seat + 5 - (dealer_seat ?? 5)) % 6}
      showCards={showCards || (contested && !folded(player) && (snapshot.street === "showdown" || (allIn && !!board.length)))}
      incoming={pushing ? payouts?.[player.id] ?? 0 : 0} motion={motion} />)}
    {board.map((card, i) => <PlayingCard key={card} stock={stock} label={card}
      at={portrait ? [.04, (2 - i)*.413] : [(i - 2)*.434, .01]} angle={(portrait ? Math.PI/2 : 0) + .018 * Math.cos(3.6*i)} delay={i < 3 ? i*.099 : 0} board motion={motion} />)}
    {collecting.map(p => <Bank key={p.id} stock={stock} value={p.bet!} at={center} from={seats[p.seat].wager} motion={motion}/>)}
    <Bank stock={stock} value={Math.max(0, collected - inTransit)} at={center} change motion={motion} />
  </group>;
}
