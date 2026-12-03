# Fantasy Jet

Open `viewer.html` in a browser. It works offline.

- Drag horizontally to rotate and vertically to tilt, or use the sliders.
- Select **Auto-rotate** to keep the jet turning.
- Hold **B** for a burst or select **Booster** to toggle sustained thrust. The jet surges along its heading, and the exhaust fades as the jet settles when power is cut.

The transparent `slices.png` strip contains 36 horizontal slices of 95 × 113 pixels each. The slices run from bottom to top and the nose points along +Y. The rear exhaust port is at (0, −52, 13), measured from the centre of the slice with height measured from the bottom slice.

`turntable.gif` is a capture of the viewer through a full rotation with the booster active for part of the turn. `check.png` shows the sprite’s orthographic views and eight headings. The built-in image generation tool produced the four-view concept in `views.png` from `prompt.txt`. The sprite refines that design into solid pixel components with an open nozzle.

Run `python output/fantasy-jet/build.py` from the repository root to rebuild the strip, inspection sheet, and self-contained viewer. The build requires Pillow and NumPy.

