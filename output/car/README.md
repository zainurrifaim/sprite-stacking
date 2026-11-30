# Crimson GT

A rotatable red pixel art sports coupe with cream racing stripes.

Open `viewer.html` directly in a browser. It is self-contained and works offline.

- Drag horizontally to rotate and vertically to tilt.
- Press Space or use Pause/Play to stop or resume the turntable.
- Adjust Angle, Squash, Spacing, and Scale below the car.
- Export 16-dir saves a PNG of sixteen directions.
- Play mode lets you drive using WASD/arrows, with Space to drift.

## Assets

- `views.png`: original four-view sheet, generated with the built-in image generation tool.
- `slices.png`: 36 horizontal slices, each 51 × 102 pixels; ground first. Native nose points down (+Y).
- `normals.png`, `emissive.png`: matching strips for lighting.
- `check.png`: eight-angle inspection sheet, native-size checks, and exploded view.
- `turntable.gif`: looping 360° preview, 72 frames at 60 ms per frame.
- `directions-16.png`: transparent 4 × 4 sheet; 135 × 144 pixel cells, reading order at 0°, 22.5°, … 337.5°.
- `prompt.txt`: image generation prompt.

From the repository root, run `python output/car/build.py` to rebuild all derived assets. Requires Pillow and NumPy. The original generated sheet stays unchanged.
