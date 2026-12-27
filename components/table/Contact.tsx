// Soft occlusion directly under pieces supplements the distant key light.
// Render above the printed felt, below the lowest card face.
export function Contact({ width, depth, opacity, square = false }: {
  width: number; depth: number; opacity: number; square?: boolean;
}) {
  return <mesh rotation-x={-Math.PI/2} position={[.008, .0016, .009]} renderOrder={1}>
    <planeGeometry args={[width, depth]} />
    <shaderMaterial transparent depthWrite={false}
      uniforms={{ strength: { value: opacity }, box: { value: square ? 1 : 0 } }}
      vertexShader={`varying vec2 p;
        void main() {
          p = uv * 2. - 1.;
          gl_Position = projectionMatrix*modelViewMatrix*vec4(position, 1.);
        }`}
      fragmentShader={`varying vec2 p; uniform float strength; uniform float box;
        void main() {
          float d = mix(length(p), max(abs(p.x),abs(p.y)), box);
          float shadow = 1.-smoothstep(box*.76,1.,d);
          gl_FragColor = vec4(.004,.006,.005,shadow*strength);
          #include <colorspace_fragment>
        }`} />
  </mesh>;
}
