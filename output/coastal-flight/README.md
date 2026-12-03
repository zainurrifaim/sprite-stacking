# Coastal Flight

Open **index.html** in a browser. Use **Follow route** for a guided flight through Juniper Coast or **Resume** to fly manually. The route crosses the open ocean, Juniper Bay, Cedar Ridge, Briar Village, and Harbor City. The world has no edge: beyond Juniper Coast it carries on as generated land and sea in every direction.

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
| Q / E | Descend / climb (from 12 m above the ground up to the 600 m ceiling) |
| Space | Hold to boost |
| J / Shift+J | Next / previous aircraft |
| P / R | Pause or resume / restart |
| H | Show controls |

## Altitude

Q and E set a target height above sea level, and the jet holds it. The target can't go below 12 m above the ground under the jet or above the 600 m ceiling, so both keys take effect straight away. If the jet crosses a hill and comes down the other side, it keeps the hill's height until you descend.

The terrain is checked up to 1.5 seconds ahead along the flight path, so the jet starts climbing over rising ground in time at any speed. While that automatic climb is lifting it above your target, the status shows **Pull up: terrain ahead**.

Height shows on screen in four ways:

- **Size:** the jet gets larger as it climbs, up to about 1.4 times at the ceiling. Its shadow stays ground-sized and fades.
- **Parallax:** the jet, its exhaust and the clouds are drawn with perspective about the screen centre, so the higher something is, the further it moves when the camera does.
- **Tilt:** the jet tilts nose up or nose down while climbing or descending.
- **HUD:** the status panel shows height above the ground, climb rate in m/s, and an altimeter bar marking the ground height, the cloud layer, your target and the jet's height above sea level.

## The wider world

Juniper Coast, the hand-made region around the route, is an island. Past the channels around it, the world is generated as you fly, and it's the same every time.

- **Land and sea:** continents, bays and archipelagos, with lakes inland. The seam with Juniper Coast is wobbled by noise, so it reads as a natural coast.
- **Climate:** a moisture field makes dry yellow plains and dense wet forest, and the north grows colder, with pine forest, tundra, a lower tree line and more snow on the peaks.
- **Mountains:** more ranges rise wherever a broad noise field is high, carved the same way as the Cedar Range.
- **Settlements:** villages with fields, and coastal towns with street grids, sit on flat land near the sea. There is at most one in each 1,000-unit square. Each has a generated name, and country roads link it to its neighbours unless the road would cross water or high mountains.
- **Finding places:** after the route, the route panel shows how many places you've found. Fly over a town or village to find it. **Explore** (the route button) flies you to the nearest one you haven't found, which is also marked on screen and on the map.
- **Navigation map:** the map stays centred on the jet, north up, and scrolls as you fly. Found places show as small squares.

**Performance:** up to four background workers build terrain chunks and map tiles. Chunks on screen come first, then a ring around them, the map, and the area the jet will reach in about two and a half seconds. When the cache is full, the chunk farthest from the camera is dropped. Opened straight from a file, the game builds everything on the main thread instead, one piece at a time.

## Mountains

The Cedar Range runs north to south west of Cedar Ridge and drops into the sea in the southwest. Its peaks reach about 500 m, under the 600 m ceiling, and its passes and valleys are low enough to fly through.

- **Shape:** the range follows a hand-placed crest line. Ridged noise breaks it into peaks, spurs and passes, and a soft cap rounds off the highest tops.
- **Ground:** forest thins out above about 230 m into alpine meadow. Bare rock with strata and lichen takes over on steep ground and above about 340 m, with dithered snow above about 370 m.
- **Light:** every slope is shaded by the same northwest sun as the sprites. Faces turned toward the viewer are drawn as darker cliffs, and contour lines mark every 20 m, with a stronger line every 100 m.
- **Clouds:** low clouds drifting over the range ride up over it, so the peaks wear cloud caps.
- **Hiding the jet:** a peak that is nearer to the viewer than the jet, and higher than it, is drawn over the jet. A faint outline keeps the jet's position readable, and the status shows **Behind the ridge**. Trees on slopes hidden by nearer ground are left out.

## Clouds

Clouds ride a steady wind from the west-northwest. The cloud field is fixed in a frame that moves with that wind, so clouds never blow away: new ones drift in upwind as others leave downwind. A slow weather pattern drifts with them, so some areas are clear and others overcast. At the start there is broken cloud, Cedar Ridge is heavier, and Harbor City is usually clear.

- **Two layers:** puffs, cumulus, towers and wide banks float at 150–240 m, and thin see-through wisps at 440–470 m. Both layers show on the altimeter bar.
- **Shapes:** each cloud is a cluster of rounded lobes with a flat base. The sunlit tops are white and the lower sides shade to lavender-blue with dithering, and faint rings mark the height steps. There are 18 seeded variants, all baked once at startup.
- **Shadows:** cloud shadows darken whatever they fall on, so they turn deep blue over the sea and dark green over forest. They have a dithered soft edge.
- **Flying through:** inside a cloud the view washes out to a white haze and the status shows **In cloud**. A cloud thins as the jet flies into it, and a cloud drawn over the jet thins where it covers it, so the jet stays visible.

## How it works

The terrain system samples elevation and coastline from world coordinates. Ocean depth, wet sand, and foam share that coastline. Terrain is generated in 256-unit chunks. Roads, settlement plots, and fields are authored in the same coordinates, so they line up across chunk boundaries.

**world.js** contains the hand-made region and how it blends into the generated world, the Cedar Range and the generated ranges, climate, settlements and their roads, map tiles, water and beach bands, slope shading and contours, forest placement, and the cloud field. Each terrain chunk is as tall as its highest point needs, and it records which ground row painted each pixel. **assets.js** contains the reusable voxel models for pines, broadleaf trees, rocks, village buildings, city buildings, and the cloud generator, plus the aircraft registry and the slice-strip renderer. Static models are projected and cached. **flight.js** combines them with flight controls, terrain clearance, a follow camera, waypoint guidance, and the navigation map.

