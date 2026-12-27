import { useFrame, useLoader } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { feltRadius, seats, straight } from "./layout";
import { feltPrint } from "./printing";

// A closed racetrack swept around the long axis. Each row follows a separate
// point on the cross section so brass piping, leather and baize meet exactly.
function racetrack(section: number[][]) {
  const points: number[] = [], uvs: number[] = [], indices: number[] = [];
  const steps = 96;
  const columns = 2 * (steps + 1);
  section.forEach(([r, height], row) => {
    const length = 2 * (Math.PI * r + straight * 2);
    for (let i = 0; i <= columns; i++) {
      const end = Math.floor(i / (steps + 1));
      const angle = (i % (steps + 1)) * Math.PI / steps;
      const sign = end % 2 === 0 ? 1 : -1;
      points.push(sign * (straight + r * Math.sin(angle)), height, -sign * r * Math.cos(angle));
      uvs.push(end * length / 2 + angle * r, row / (section.length - 1));
      if (row && i) {
        const a = row * (columns + 1) + i;
        const b = a - columns - 1;
        indices.push(b - 1, b, a - 1, a - 1, b, a);
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

const noise = /* glsl */ `
float grain(vec2 p) {
  vec3 q = fract(p.xyx * vec3(.1031,.1030,.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f*f*(3.-2.*f);
  return mix(mix(grain(i), grain(i + vec2(1,0)), f.x),
             mix(grain(i + vec2(0,1)), grain(i + 1.), f.x), f.y);
}
`;

// Extend the lit material so the weave receives the real shadow map and
// specular highlights. Filter the stitching at grazing angles.
function fabric(felt: boolean, light: THREE.IUniform<THREE.Vector2>) {
  const material = new THREE.MeshStandardMaterial({
    color: felt ? "#11664e" : "#291e1b", roughness: felt ? 0.89 : 0.46,
    side: THREE.DoubleSide,
  });
  material.customProgramCacheKey = () => felt ? "baize" : "leather";
  material.onBeforeCompile = shader => {
    shader.uniforms.actingSeat = light;
    shader.vertexShader = "varying vec2 cloth;\n" + shader.vertexShader.replace(
      "#include <begin_vertex>", "#include <begin_vertex>\ncloth = " + (felt ? "position.xz;" : "uv;"));
    shader.fragmentShader = noise + "varying vec2 cloth; uniform vec2 actingSeat;\n" +
      shader.fragmentShader.replace("#include <color_fragment>", "#include <color_fragment>\n" + (felt ? /* glsl */ `
      vec2 p = cloth;
      float edge = length(vec2(max(abs(p.x) - 1.42, 0.), p.y));
      float lineR = length(vec2(max(abs(p.x) - 1.07, 0.), p.y));
      float aa = max(fwidth(lineR), .001);
      float ink = 1. - smoothstep(.003, .004 + aa, abs(lineR - .745));
      float trim = 1. - smoothstep(.002, .003 + aa, abs(edge - 1.655));
      float nap = mix(noise2(p * 180.), grain(floor(p * 520.)), .55);
      float weave = cos(p.x * 1430.) * sin(p.y * 850.) * (1.-smoothstep(.001,.006,aa));
      diffuseColor.rgb *= .83 + .28 * nap + .05 * weave + .07 * noise2(p * 23.);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.66,.50,.235), .36 * ink + .30 * trim);
      diffuseColor.rgb *= (1. - smoothstep(1.37,1.88,edge)*.76);
      diffuseColor.rgb *= 1.04 - .31*smoothstep(.2,3.28,length(p));
      vec2 d = p - actingSeat;
      diffuseColor.rgb += vec3(.32,.115,.015) * exp(-3.1*dot(d,d));
      ` : /* glsl */ `
      vec2 p = cloth * vec2(1., .55);
      float pebbles = noise2(p*184.) * .5 + noise2(p*340.) * .5;
      diffuseColor.rgb *= .6 + pebbles * .8;
      float seam = abs(abs(cloth.y - .455) - .18);
      float thread = 1. - smoothstep(.004, .008 + fwidth(cloth.y), seam);
      thread *= smoothstep(.10,.19,abs(fract(p.x * 24.)-.5));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.47,.292,.153), .59*thread);
      diffuseColor.rgb *= .7 + .3 * smoothstep(0., .04, seam);
      `));
  };
  return material;
}

function trimMetal() {
  const material = new THREE.MeshStandardMaterial({ color: "#cc9149", roughness: .29, metalness: .63, side: THREE.DoubleSide });
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", /* glsl */ `
      vec3 bounce = reflect(-normalize(vViewPosition), normal);
      float strip = pow(max(0., 1.-abs(bounce.y - .24)), 9.);
      outgoingLight += vec3(.98,.54,.19) * (.09 + .62*strip + .22*pow(abs(bounce.x), 12.));
      #include <opaque_fragment>
    `);
  };
  return material;
}

function Furniture() {
  const [table, chair] = useLoader(OBJLoader, ["/models/table.obj", "/models/chair.obj"]);
  const objects = useMemo(() => {
    const wood = new THREE.MeshStandardMaterial({ color: "#371b11", roughness: .36 });
    const base = table.clone();
    base.traverse(child => {
      if (child instanceof THREE.Mesh) child.material = wood;
    });
    const chairs = seats.map(() => {
      const object = chair.clone();
      object.traverse(child => {
        if (child instanceof THREE.Mesh) child.material = wood;
      });
      return object;
    });
    return { base, chairs, wood };
  }, [table, chair]);
  useEffect(() => () => objects.wood.dispose(), [objects]);
  return <>
    <primitive object={objects.base} position={[0, -.25, 0]} rotation-y={Math.PI / 2} scale={[2.5, 2, 2.21]} />
    {seats.map(({ x, z, yaw }, i) =>
      <group key={i} position={[x - Math.sin(yaw) * .66, -1.38, z - Math.cos(yaw) * .66]} rotation-y={yaw}>
        <primitive object={objects.chairs[i]} scale={.245} position={[.245, 0, -.245]} />
      </group>)}
  </>;
}

export function Table({ activeSeat, portrait }: { activeSeat?: number; portrait: boolean }) {
  const table = useMemo(() => {
    const light = { value: new THREE.Vector2(20, 20) };
    const felt = fabric(true, light);
    const leather = fabric(false, light);
    const brass = trimMetal();
    const label = feltPrint();
    const r = feltRadius;
    const surfaces: [THREE.BufferGeometry, THREE.Material][] = [
      [racetrack([[0, 0], [r + .015, 0]]), felt],
      [racetrack([[r - .018, 0], [r, .034], [r+.03, .078], [r+.08, .112], [r+.15, .124],
        [r+.22, .12], [r+.28, .094], [r+.315, .054], [r+.32, -.035], [r+.29, -.094]]), leather],
      [racetrack([[r-.032, 0], [r-.026, .014], [r-.018, .019], [r+.002, .016]]), brass],
      [racetrack([[r+.312, -.055], [r+.318, -.063], [r+.318, -.086], [r+.30, -.091]]), brass],
      [racetrack([[r+.308, -.085], [r+.30, -.19], [r+.24, -.265]]), leather],
      [racetrack([[r+.286, -.207], [r+.281, -.227]]), brass],
    ];
    return { surfaces, label, light, felt, leather, brass };
  }, []);
  useEffect(() => () => {
    table.surfaces.forEach(([geometry]) => geometry.dispose());
    [table.felt, table.leather, table.brass, table.label].forEach(object => object.dispose());
  }, [table]);
  const seat = activeSeat === undefined ? null : seats[activeSeat];
  table.light.value.set(seat?.x ?? 20, seat?.z ?? 20);
  return <>
    <Furniture />
    {table.surfaces.map(([geometry, material], i) => <mesh key={i} geometry={geometry} material={material} receiveShadow />)}
    <mesh rotation={[-Math.PI / 2, 0, portrait ? Math.PI / 2 : 0]} position={[0, .001, 0]}>
      <planeGeometry args={[1.72, .645]} />
      <meshStandardMaterial map={table.label} transparent opacity={.6} depthWrite={false} roughness={.87} />
    </mesh>
  </>;
}

// Defocused lights beyond the table. The ray, rather than a flat wallpaper,
// tracks the lens as the spectator moves around the room.
const roomFragment = /* glsl */ `
varying vec3 ray;
uniform float time;
${noise}
void main() {
  vec3 view = normalize(ray);
  vec2 p = vec2(atan(view.x, -view.z), view.y);
  vec3 col = vec3(.0018,.0029,.0032);
  float pools = noise2(p*vec2(5.,2.5));
  float light = smoothstep(-1.,.05, p.y);
  col += mix(vec3(.002,.013,.016), vec3(.052,.018,.005), pools) * (.15+light);
  for(int i=0; i<3; i++) {
    float layer = float(i);
    vec2 uv = p * (5. + 4.*layer) + layer*12.5;
    vec2 id = floor(uv);
    float h = grain(id);
    vec2 q = fract(uv) - .25 - vec2(.52*h,.5*grain(id+8.));
    float radius = .025 + .13 * grain(id+17.);
    float d = length(q);
    float luminance = .77 + .15*sin(h*39.+time*.72);
    vec3 lamp = mix(vec3(1.,.412,.103), vec3(.17,.59,.63), step(.86,grain(id+1.)));
    float glow = .07 * exp(-6.*d) + .18 * (1.-smoothstep(radius*.54,radius+.065,d));
    col += lamp * glow * pow(h,4.) * luminance * smoothstep(-.87,-.14,p.y);
  }
  col += (grain(gl_FragCoord.xy)-.5)*.001;
  gl_FragColor=vec4(col,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function Room({ reducedMotion }: { reducedMotion: boolean }) {
  const sky = useRef<THREE.ShaderMaterial>(null);
  const uniforms = useMemo(() => ({ time: { value: 0 } }), []);
  useFrame(({ clock }) => {
    if (sky.current && !reducedMotion) sky.current.uniforms.time.value = clock.elapsedTime;
  });
  return <>
    <mesh renderOrder={-1}>
      <sphereGeometry args={[45, 36, 24]} />
      <shaderMaterial ref={sky} uniforms={uniforms} depthWrite={false} side={THREE.BackSide}
        vertexShader={`varying vec3 ray;
          void main() {
            ray = position - cameraPosition;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
          }`} fragmentShader={roomFragment} />
    </mesh>
    <hemisphereLight args={["#ffefde", "#9b6d51", .82]} />
    <directionalLight castShadow position={[-2.6, 6, 1.4]} color="#ffe0b8" intensity={1.85}
      shadow-mapSize={[1536, 1536]} shadow-camera-near={1} shadow-camera-far={12}
      shadow-camera-left={-4} shadow-camera-right={4} shadow-camera-top={3.25} shadow-camera-bottom={-3.25}
      shadow-bias={-.00025} shadow-normalBias={.003} />
    <spotLight position={[0, 3.7, -.4]} color="#fffbf1" intensity={32} angle={.93} penumbra={.83} />
    <directionalLight position={[1, 1.7, -4]} color="#b7e8ff" intensity={1.25} />
  </>;
}
