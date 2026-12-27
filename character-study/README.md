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

## Homepage intro

The [web film](../public/intro/the-bow.mp4) keeps all 168 frames and the original sound effects. The wider shot uses a 67.5 mm lens to fit the curtains and leave space above the hat. Run these commands from this directory to render into `frames/wide/` and rebuild the video and poster. The camera change only applies to this render.

```sh
blender -b "The Bow.blend" --python-exit-code 1 --python-expr "import bpy; s=bpy.context.scene; s.render.resolution_x=2048; s.render.resolution_y=1024; s.cycles.samples=16; s.camera.data.lens=67.5" -o "//frames/wide/shot_####" -a
ffmpeg -framerate 24 -start_number 1 -i frames/wide/shot_%04d.png -i The-Bow.mp4 -map 0:v -map 1:a -vf "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p" -colorspace bt709 -color_primaries bt709 -color_trc iec61966-2-1 -c:v libx264 -preset slow -crf 22 -movflags +faststart -c:a copy -t 7 ../public/intro/the-bow.mp4
ffmpeg -i frames/wide/shot_0001.png -vf "scale=1600:800:flags=lanczos" -quality 87 ../public/intro/the-bow.webp
```
