# PG FX-550 Skygrasper + AQM/E-X01 Aile Striker

A pixel-art rendition of the Perfect Grade kit with the Aile Striker pack deployed. The supplied image guided the proportions and colours. [Bandai kit reference](https://manual.bandai-hobby.net/menus/detail/653).

Open `viewer.html` in a browser. It works offline. Drag to rotate or tilt, or select **Auto-rotate**.

- Hold **B** to engage both boosters. Tap **Booster** to toggle sustained thrust.
- Press or hold **X** to fire alternating amber pulses from the underwing mounts. **Pulse guns** fires one pulse per tap.
- Press or hold **C** to fire the magenta beam from the dorsal cannon. **Beam cannon** fires one burst per tap.

The transparent `slices.png` strip contains 43 horizontal slices of 141 × 123 pixels each. Draw them from left to right, bottom to top. The nose points along +Y. The exhaust and muzzle attachment points are defined in `build.py` and embedded in the viewer.

The built-in image generation tool produced the orthographic draft in `views.png` using `prompt.txt`. `check.png` shows the final slices rendered at eight angles. `turntable.gif` captures the viewer through a full turn.

Run `python output/pg-skygrasper/build.py` from the repository root to rebuild the strip, inspection sheet, and viewer. The build requires Pillow and NumPy.
