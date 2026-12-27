import { useGLTF } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { folded } from "@/lib/hand";
import type { FlyPlayer } from "@/lib/types";
import { seats } from "./layout";

// The membrane and shell respond to the viewing angle. Meshes share the
// original fly's shape and normals, including the roots of the wings.
function insectMaterial(part: "shell" | "eyes" | "wing", accent: string) {
  const wing = part === "wing";
  const mat = new THREE.MeshStandardMaterial({
    color: wing ? "#8ca8a3" : part === "eyes" ? "#941d0e" : "#201a17",
    metalness: wing ? .12 : .34, roughness: wing ? .29 : part === "eyes" ? .23 : .46,
    side: THREE.DoubleSide, transparent: wing, depthWrite: !wing, opacity: wing ? .54 : 1,
  });
  mat.forceSinglePass = true;
  mat.customProgramCacheKey = () => part;
  mat.onBeforeCompile = shader => {
    shader.uniforms.tint = { value: new THREE.Color(accent) };
    shader.vertexShader = "varying vec3 local;\n" + shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nlocal = position;");
    shader.fragmentShader = "varying vec3 local; uniform vec3 tint;\n" + shader.fragmentShader.replace("#include <opaque_fragment>", /* glsl */ `
      float grazing = 1.-abs(dot(normalize(vViewPosition),normal));
      vec3 glint = reflect(-normalize(vViewPosition),normal);
      float key = pow(max(0.,dot(glint,normalize(vec3(-.3,.7,.45)))),18.);
    ` + (wing ? /* glsl */ `
      vec3 film = .55+.45*cos(vec3(0.,2.,4.) + grazing*13. + local.z*1.3 + local.y*3.);
      vec2 thread = vec2(abs(local.x)-.42, .56-local.z);
      float along = atan(thread.x,thread.y)*19.+.8*sin(local.z*.8);
      float crossVein = abs(sin(length(thread)*2.7+.28*cos(along*.58)));
      float vein = min(abs(sin(along)), mix(crossVein,1.,smoothstep(.04,.25,cos(along*.84))));
      float membrane = smoothstep(.0,.126+fwidth(vein),vein);
      outgoingLight = (outgoingLight*.48 + (.09 + grazing*.52)*film + key*.75)*mix(.15,1.,membrane);
      diffuseColor.a = min(1.,.36 + grazing*.29 + key*.4 + .39*(1.-membrane));
    ` : part === "eyes" ? /* glsl */ `
      vec2 uvEye = vec2(local.x-sign(local.x)*local.z*.64,local.y)*22.;
      vec2 cell = vec2(1.,1.73205);
      vec2 a = mod(uvEye,cell)-cell*.5;
      vec2 b = mod(uvEye+cell*.5,cell)-cell*.5;
      vec2 facet = dot(a,a) < dot(b,b) ? a : b;
      float edge = max(abs(facet.x),dot(abs(facet),vec2(.5,.866)));
      float detail = 1. - smoothstep(.45,1.,fwidth(uvEye.y));
      outgoingLight *= 1.-detail*.56*smoothstep(.26,.53,edge);
      outgoingLight += vec3(1.,.74,.42)*(key*.65+grazing*.094+detail*.06*max(0.,.6-edge+facet.y));
    ` : /* glsl */ `
      float bands = smoothstep(.52,.94,cos(local.z*12.)) * step(local.z,-.9);
      float striae = .5+.5*cos(local.x*29.+local.z*1.8);
      float grain = fract(52.982*fract(dot(floor(local*91.),vec3(.067,.0058,.011))));
      outgoingLight += tint*(.026 + .17*bands + .25*grazing*grazing) + vec3(.61,.82,.98)*(key*.19+.065*grazing);
      outgoingLight *= (.81 + grain*.28) * (1.-striae*.28*smoothstep(1.42,1.72,local.y));
    `) + "\n#include <opaque_fragment>");
  };
  return mat;
}

export function Fly({ player, active, motion }: { player: FlyPlayer; active: boolean; motion: boolean }) {
  const { scene } = useGLTF(process.env.NEXT_PUBLIC_FLY_GLTF_URL || "/models/spyfly-table.glb");
  const model = useMemo(() => {
    const clone = scene.clone();
    const shell = insectMaterial("shell", player.accent);
    const wing = insectMaterial("wing", player.accent);
    const eyes = insectMaterial("eyes", player.accent);
    const setae = new THREE.MeshStandardMaterial({ color: "#24180e", roughness: .78, side: THREE.DoubleSide });
    const bounds = new THREE.Box3().setFromObject(clone);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    clone.position.set(-center.x, -bounds.min.y, -center.z);
    clone.traverse(mesh => {
      if (!(mesh instanceof THREE.Mesh)) return;
      mesh.material = mesh.name.endsWith("Wing") ? wing : mesh.name === "eyes" ? eyes : mesh.name === "setae" ? setae : shell;
      mesh.castShadow = mesh.material !== wing && mesh.material !== setae;
      mesh.receiveShadow = true;
    });
    const joints = ["leftWing", "rightWing", "forelegs"].map((name, i) => {
      const part = clone.getObjectByName(name);
      if (!part) return null;
      const joint = new THREE.Group();
      if (i === 2) joint.position.set(0, .9, .36);
      else joint.position.set(i ? .42 : -.42, 1.97, .2);
      clone.add(joint);
      part.position.sub(joint.position);
      joint.add(part);
      return joint;
    });
    return { clone, scale: .90 / Math.max(size.x, size.z), joints, materials: [shell, eyes, wing, setae] };
  }, [scene, player.accent]);
  useEffect(() => () => model.materials.forEach(mat => mat.dispose()), [model]);
  const root = useRef<THREE.Group>(null);
  const { x, z, yaw } = seats[player.seat];
  const out = folded(player) || !player.alive;
  useFrame(({ clock }, dt) => {
    if (!root.current) return;
    const t = clock.elapsedTime + player.seat * 3.391;
    const strain = active ? 1 : .28;
    const beat = motion ? Math.pow(Math.max(0, Math.sin(t * 2.8)), 8) * strain : 0;
    const tilt = .095 + Math.sin(t * 79) * beat * .135;
    const [left, right, front] = model.joints;
    if (left) left.rotation.z = -tilt;
    if (right) right.rotation.z = tilt;
    if (front) front.rotation.x = motion && active ? -.065 * (1+Math.sin(t*9)) : 0;
    const lean = !motion ? 0 : out ? -.04 : active ? .096 : 0;
    const body = root.current;
    const step = motion ? 1 - Math.exp(-10 * dt) : 1;
    body.position.x += (x + Math.sin(yaw) * lean - body.position.x)*step;
    body.position.z += (z + Math.cos(yaw) * lean - body.position.z)*step;
    body.rotation.y = yaw + (motion ? .042 * strain * Math.sin(t*4.1) : 0);
    body.rotation.x = (motion ? .012 * strain * Math.sin(t*6) : 0) + lean*.33;
  });
  return <group ref={root} position={[x, .005, z]} rotation={[0, yaw, 0, "YXZ"]} scale={model.scale}>
    <primitive object={model.clone} />
  </group>;
}
