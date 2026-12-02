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

## Real-car corrections

`build.py` corrects the carved volume where the generated model sheet strays from the real Trueno:

- Pop-up headlamps are raised pods with white lids and forward-facing rectangular lenses, at the bonnet's front corners. The sheet drew them at bonnet height. That carved a lip across the whole bonnet and painted lens colour onto the nose and wings.
- The nose has a sloping bonnet, a black header panel with grille slats, and a black bumper with amber corner lamps that wrap round the sides.
- Door mirrors are small black housings with an arm and rearward glass at the window's front corner. The carve had hung a full-height fin from each one down to the sill.
- The body sides carry their paint two voxels deep, so oblique angles no longer show white stripes down the doors.

The TOP, SIDE, FRONT, and BACK panels in `check.png` and the viewer are projections of the corrected volume. `views.png` stays the original sheet.

The Japanese lettering becomes a pixel pattern at native sprite resolution. The full lettering is visible in the original model sheet.

Rebuild derived files from the repository root with `python output/ae86/build.py`. Requires Pillow and NumPy. The earlier red car remains in `output/car`.

## Drive it down a mountain

[Kasumi Pass](../kasumi-pass/) is a downhill racing game built around this car, on an original mountain pass with five stacked hairpins. It has a time trial with a ghost of your best run, and a battle against a rival in the red car from `output/car`, plus night, mist and synthesized sound. It loads `slices.png` straight from this folder, so a rebuild here shows up there too. Serve the repository root with `python -m http.server 8765` and open `http://localhost:8765/output/kasumi-pass/`.
