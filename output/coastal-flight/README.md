# Coastal Flight

Open **index.html** in a browser. Use **Follow route** for a guided flight through Juniper Coast or **Resume** to fly manually. The route crosses the open ocean, Juniper Bay, Cedar Ridge, Briar Village, and Harbor City. Free flight continues beyond the route.

For background terrain generation, serve the repository root with **python -m http.server 8765** and open **http://localhost:8765/output/coastal-flight/**. Opening the HTML file directly also works and generates terrain on the main thread.

## Aircraft

Choose the aircraft from the **Aircraft** menu under the route, or press **J** (or **Shift+J**) to cycle through them in flight. The game loads each slice strip straight from its sibling folder, so rebuilding a jet updates it here too.

| Aircraft | Strip | Link |
| --- | --- | --- |
| Fantasy Jet (default) | `output/fantasy-jet/slices.png` | `?jet=fantasy-jet` |
| Skygrasper + Aile Striker | `output/pg-skygrasper/slices.png` | `?jet=pg-skygrasper` |
| Twin-Boom Strike Craft | `output/twin-boom-strike-craft/slices.png` | `?jet=twin-boom-strike-craft` |

The choice is remembered between visits, and a `?jet=` link overrides it. While the next strip loads, the current aircraft keeps flying. Exhaust trails come from each craft's own engine ports, so the Skygrasper and the strike craft leave twin trails.

To add another sprite-stacked aircraft, add an entry to `JETS` in **assets.js**. Each entry needs:

- **`w`, `h`, `slices`:** the strip dimensions (nose along +Y, slices bottom to top).
- **`scale`:** world units per slice pixel, which sets the on-screen size.
- **`pivot`:** the slice that sits at flight altitude.
- **`engines`:** the exhaust ports, copied from that jet's `build.py`.

## Controls

| Control | Action |
| --- | --- |
| A / D or left / right | Turn |
| W / S or up / down | Increase / decrease throttle |
| Q / E | Descend / climb |
| Space | Hold to boost |
| J / Shift+J | Next / previous aircraft |
| P / R | Pause or resume / restart |
| H | Show controls |

## How it works

The terrain system samples elevation and coastline from world coordinates. Ocean depth, wet sand, and foam share that coastline. Terrain is generated in 256-unit chunks. Roads, settlement plots, and fields are authored in the same coordinates, so they line up across chunk boundaries.

**world.js** contains the region layout, water and beach bands, terrain contours, and forest placement. **assets.js** contains the reusable voxel models for pines, broadleaf trees, rocks, village buildings, city buildings, and three cloud shapes, plus the aircraft registry and the slice-strip renderer. Static models are projected and cached. **flight.js** combines them with flight controls, terrain clearance, a follow camera, waypoint guidance, and the navigation map.

