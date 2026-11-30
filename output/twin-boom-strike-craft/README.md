# Twin-Boom Strike Craft

Original teal-and-ivory pixel-art spacecraft inspired by the supplied reference.

Open `viewer.html` in a browser. It works offline. Drag to rotate or tilt, or select **Auto-rotate** for a full turn.

- Hold **B** for twin booster thrust. The **Booster** button toggles sustained thrust.
- Press or hold **X** for alternating amber pulses. **Pulse guns** fires one shot per tap.
- Press or hold **C** for the magenta nose beam. **Beam cannon** fires one burst per tap.

The transparent `slices.png` contains 35 horizontal slices of 109 × 105 pixels. Draw them from left to right, bottom to top. The nose points along +Y. The attachment points are embedded in the viewer and defined in `build.py` as coordinates relative to the slice centre, with Z measured from the lowest slice.

The built-in image generation tool produced the original four-view concept sheet, `views.png`, from `prompt.txt`. `check.png` shows the final geometry and `turntable.gif` shows the three effects through a full rotation.

Run `python output/twin-boom-strike-craft/build.py` from the repository root to rebuild the slice strip, inspection sheet, and viewer. The build requires Pillow and NumPy.

