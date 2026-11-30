# Coastal Flight

Open **index.html** in a browser. Use **Follow route** for a guided flight through Juniper Coast or **Resume** to fly manually. The route crosses the open ocean, Juniper Bay, Cedar Ridge, Briar Village, and Harbor City. Free flight continues beyond the route.

For background terrain generation, serve the repository root with **python -m http.server 8765** and open **http://localhost:8765/output/coastal-flight/**. Opening the HTML file directly also works and generates terrain on the main thread. Both launch modes use the existing **output/fantasy-jet/slices.png** aircraft strip.

| Control | Action |
| --- | --- |
| A / D or left / right | Turn |
| W / S or up / down | Increase / decrease throttle |
| Q / E | Descend / climb |
| Space | Hold to boost |
| P / R | Pause or resume / restart |
| H | Show controls |

The terrain system samples elevation and coastline from world coordinates. Ocean depth, wet sand, and foam share that coastline. Terrain is generated in 256-unit chunks. Roads, settlement plots, and fields are authored in the same coordinates, so they line up across chunk boundaries.

**world.js** contains the region layout, water and beach bands, terrain contours, and forest placement. **assets.js** contains the reusable voxel models for pines, broadleaf trees, rocks, village buildings, city buildings, and three cloud shapes. Static models are projected and cached. **flight.js** combines them with flight controls, terrain clearance, a follow camera, waypoint guidance, and the navigation map.

