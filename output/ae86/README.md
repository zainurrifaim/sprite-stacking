# Fujiwara AE86 · Initial D

Rotatable pixel art of Takumi's Toyota Sprinter Trueno AE86 hatchback, with panda paint, a black bonnet, raised pop-up headlights, dark eight-spoke wheels, and Fujiwara tofu-shop door lettering.

Open `viewer.html` in a browser. It is a self-contained offline file.

- Drag horizontally to rotate, vertically to tilt.
- Press Space or click Pause/Play to control automatic rotation.
- Use Angle, Squash, Spacing, and Scale for precise inspection.
- Export 16-dir downloads a sprite sheet.
- Play mode: WASD/arrows to drive, Space to drift.
- Scene mode includes street and meadow dioramas.

## Assets

- `views.png`: original model sheet generated with the built-in image generation tool.
- `prompt.txt`: complete image generation prompt.
- `slices.png`: 48 slices, each 62 × 125 pixels, arranged horizontally ground first; front points down (+Y).
- `normals.png`, `emissive.png`: matching strips for lighting.
- `check.png`: eight-angle inspection and exploded view.
- `turntable.gif`: 72-frame looping rotation, 60 ms per frame.
- `directions-16.png`: transparent 4 × 4 sheet, 160 × 174 pixel cells, reading order at 0°, 22.5°, … 337.5°.

The Japanese lettering becomes a pixel pattern at native sprite resolution. The full lettering is visible in the original model sheet.

Rebuild derived files from the repository root with `python output/ae86/build.py`. Requires Pillow and NumPy. The earlier red car remains in `output/car`.
