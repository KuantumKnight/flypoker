// Build a lighter, independently articulated version of sunburn's CC BY Spy Fly.
// Run from the project root with node scripts/prepare-table-fly.mjs.
import { readFile, writeFile } from "node:fs/promises";
import { Box3, BufferGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { MeshoptSimplifier } from "meshoptimizer";

// Three's binary exporter uses only this part of the browser FileReader API.
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend();
  }
};

const source = await readFile("public/models/spyfly.glb");
const { scene } = await new GLTFLoader().parseAsync(new Uint8Array(source).buffer, "");
const output = new Group();
output.userData.credit = "Spy Fly by sunburn, CC BY 3.0, opengameart.org/content/spy-fly. Welded, simplified and segmented for Fly Poker.";
await MeshoptSimplifier.ready;

function addPart(name, geometry, indices, triangles) {
  const [simplified] = MeshoptSimplifier.simplify(
    new Uint32Array(indices), geometry.attributes.position.array, 3, triangles * 3, 0.003,
  );
  const part = mergeVertices(geometry.clone().setIndex(Array.from(simplified)), 1e-5);
  part.computeVertexNormals();
  const mesh = new Mesh(part, new MeshStandardMaterial({ side: DoubleSide }));
  mesh.name = name;
  output.add(mesh);
  if (name === "shell") addBristles(part);
  console.log(name, part.index.count / 3);
}

// Thin tapered setae break up the silhouette in the macro camera. Sample the
// welded surface deterministically so the asset stays identical across builds.
function addBristles(shell) {
  let seed = 716;
  const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
  const vertices = [];
  const { position, normal } = shell.attributes;
  const root = new Vector3(), direction = new Vector3(), tangent = new Vector3();
  const tip = new Vector3();
  for (let i = 0; i < position.count; i++) {
    root.fromBufferAttribute(position, i);
    direction.fromBufferAttribute(normal, i);
    if (direction.y < -.45 || root.y < .69 || random() > .42) continue;
    const length = .046 + .12 * random() ** 4;
    tangent.set(random()-.5, random()-.5, random()-.5).cross(direction).setLength(.008);
    tip.copy(root).addScaledVector(direction, length);
    tip.z -= length * .49;
    root.addScaledVector(direction, -.007);
    vertices.push(...root.clone().add(tangent).toArray(), ...root.sub(tangent).toArray(), ...tip.toArray());
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ side: DoubleSide }));
  mesh.name = "setae";
  output.add(mesh);
}

// The source has flat normals and one material across the thorax, head,
// abdomen, eyes and wings. Separate its original connected shells by bounds.
function splitBody(geometry) {
  const position = geometry.attributes.position;
  const parent = Array.from({ length: position.count }, (_, i) => i);
  const root = i => parent[i] === i ? i : (parent[i] = root(parent[i]));
  const indices = geometry.index.array;
  for (let i = 0; i < indices.length; i += 3) {
    const a = root(indices[i]);
    parent[root(indices[i + 1])] = a;
    parent[root(indices[i + 2])] = a;
  }
  const shells = new Map();
  const v = new Vector3();
  for (const i of indices) {
    const id = root(i);
    if (!shells.has(id)) shells.set(id, { box: new Box3(), faces: [] });
    const shell = shells.get(id);
    shell.faces.push(i);
    shell.box.expandByPoint(v.fromBufferAttribute(position, i));
  }
  const parts = { shell: [], eyes: [], leftWing: [], rightWing: [] };
  for (const { box, faces } of shells.values()) {
    const x = box.getCenter(v).x;
    const part = Math.abs(x) > 1 ? (x < 0 ? "leftWing" : "rightWing")
      : box.min.z > 1.6 && Math.abs(x) > 0.35 ? "eyes" : "shell";
    parts[part].push(...faces);
  }
  for (const [name, faces] of Object.entries(parts)) {
    if (!faces.length) throw Error("Missing Spy Fly part " + name);
    addPart(name, geometry, faces, name === "shell" ? 5200 : 1800);
  }
}

scene.updateMatrixWorld(true);
for (const [index, mesh] of scene.children.entries()) {
  const geometry = mergeVertices(mesh.geometry.deleteAttribute("normal").applyMatrix4(mesh.matrixWorld), 1e-5);
  if (index === 0) splitBody(geometry);
  else addPart(["", "forelegs", "midlegs", "hindlegs"][index], geometry, geometry.index.array, 1400);
}
const binary = await new GLTFExporter().parseAsync(output, { binary: true });
await writeFile("public/models/spyfly-table.glb", new Uint8Array(binary));
