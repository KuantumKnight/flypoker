# The Bow

A fly straightens his bow tie, spots the audience and tips his hat. His lower hands keep hold of his waistcoat while he bows.

[Watch with sound](The-Bow.mp4) · [Silent loop](The-Bow-Silent.mp4) · [Animated preview](The-Bow.gif) · [Poster](The-Bow.png)

## Edit the performance

Open [The Bow.blend](The%20Bow.blend) in Blender 5.2. The timeline covers frames 1–168 at 24 fps. Look for the knot at frame 25, the hat tip at 75 and the bow at 98. The scene contains the geometry, materials, lighting, camera and animation. The sound effects were mixed into the finished film after rendering.

## Render from source

Run the following from this folder in a fresh Blender process to generate the 1080 × 1350 PNG sequence in `frames/`.

```sh
blender --background --factory-startup -P the_bow.py -- --all --out frames --width 1080 --samples 24 --motion
```

To check a few poses at lower resolution, run this command. The images appear in `proofs/`.

```sh
blender --background --factory-startup -P the_bow.py -- --frames 25 75 98
```
