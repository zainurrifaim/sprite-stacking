# Kasumi Pass

A downhill racing game for the sprite-stacked AE86 on an original Japanese mountain pass. You start at the summit start line and drive 2.4 km down the south face to the finish at the foot of the pass. On the way are five stacked hairpins, a set of S-bends and about 200 m of drop. There are two modes:

- **Time trial:** race the clock, and your best run comes back as a ghost to beat.
- **Battle:** race a rival in the red Crimson GT, side by side from the line.

Serve the repository root with **python -m http.server 8765** and open **http://localhost:8765/output/kasumi-pass/**. Opening `index.html` directly also works, but the terrain is then built on the main thread. It plays with a keyboard, and on phones and tablets with on-screen pedals.

The cars load straight from their own folders, so rebuilding either one updates it here too:

- your car is `output/ae86/slices.png`;
- the ghost and the rival are the red Crimson GT, `output/car/slices.png`.

## Controls

| Control | Action |
| --- | --- |
| W or Enter | Start the countdown (W revs the engine on the line) |
| W / up | Throttle |
| S / down | Brake, then reverse |
| A / D or left / right | Steer |
| Space | Handbrake |
| R | Back onto the road at the nearest point |
| Shift+R | Restart at the summit |
| Enter after the finish | Run it again |
| B on the line | Battle or time trial (remembered) |
| 1 / 2 / 3 on the line | Rival pace: easy, medium, hard (remembered) |
| G, or Ghost on / off in the garage | Ghost on or off (remembered) |
| N | Night or day (remembered) |
| F | Mist on or off (remembered) |
| M | Sound on or off (remembered) |
| J | Music on or off (remembered) |
| A / D or drag, in the garage | Turn the car |
| P | Pause or resume |
| U | Interface: full, minimal, off (remembered) |
| H | Show controls |

Night, Mist and Sound also have buttons under the title. The mode and the rival's pace are buttons on the start panel.

## The garage

The game opens in the garage: close in on the AE86 parked on the summit start line, seen from low at its front corner, with the road blurred and darkened behind it. Drag sideways to turn the car and up or down to tilt the view (A/D or the arrows also turn it). A flick keeps it spinning, and left alone it turns slowly by itself. The mode, the rival's pace and the music are chosen here.

**Start** (or Enter, or W) pulls the camera back over about 1.7 seconds. The car turns to face downhill, the view settles to the driving angle, the HUD fades in and the countdown begins. The car at the end of the move is drawn exactly as the game draws it, so there is no jump. Tap or press Enter to skip the move. Reduced-motion settings shorten it to a quick cut. After a finish, **Garage** goes back to the showroom and **Run it again** goes straight to the line.

The showroom car is the same 48-slice strip as in play, drawn larger, at a lower camera angle, with extra in-between slices so the layers don't separate up close (`PassAssets.car.draw`). Sprite stacking can't go fully level with the car like a street photo; the garage tilts between about 23° and 60° above the ground.

## Music

`music.js` plays an original eurobeat-style track composed for this game, synthesized live like the rest of the sound (no audio files): 150 BPM, octave-jumping bass, detuned-saw chord stabs, an arpeggio and a lead with an echo. It is loudest in the garage and sits under the engine during a run.

**Your track** plays an audio file the player picks from their own device instead. It is kept in that browser (IndexedDB) for the next visit and is never uploaded. Commercial songs aren't bundled with the game, so this is the way to drive to a favourite one you own.

## Interface levels

The **HUD** button (or U) cycles how much of the interface covers the road. *Minimal* keeps the clock, the delta, the speedometer, the map and the pedals. *Off* keeps only the pedals and the HUD button that brings the rest back (plus the start and finish panels, and "Paused" if you pause). Panels only disappear between levels; nothing moves, so the pedals stay under your thumbs.

On touch screens the speedometer sits at the top with the map, leaving the bottom of the screen to the pedals. On phones the buttons get a row of their own and the timer keeps a fixed width, so sector times never squeeze them.

On phones and tablets each pedal is held for as long as a finger rests on it. Sliding onto another pedal moves the press there, so you can rock between left and right, or roll from Gas to Brake, without lifting. Drifting off a pedal's edge into empty space doesn't drop it. Long presses can't select text or open the callout menu. Touch play also gets a **Recover** button in place of R.

## Battle

In a battle you line up in the left lane, and the rival lines up in the right lane in the red Crimson GT. Both of you leave on GO.

- **A fair rival:** `rival.js` drives the same car model you do, through the same keys, with no grip or speed it couldn't earn. Each step it:
  - aims at a point down the road in its chosen lane, steering against its slide;
  - plans its speed from the corners ahead, using the grip and braking its pace allows.
- **Racing you:**
  - Side by side, it keeps to its own side of you.
  - When you're ahead and in its way, it moves to the other lane to pass.
  - When it can't get round, it holds station behind you, still creeping forward so the two of you can never wait on each other.
- **Pace:** the three levels differ only in how close to the limit it drives. Clean runs, measured offline:

  | Pace | Clean run |
  | --- | --- |
  | Easy | about 2:06 |
  | Medium | about 1:58 |
  | Hard | about 1:54 |

- **Contact:** each car is three circles along its length. A hit trades speed between the cars, which weigh the same, with a little bounce, a little rubbing, and spin from an off-centre knock. It throws sparks and makes a thump.
- **Live gap:** the figure under the clock is the gap to the rival. It is taken from when the leader passed the trailing car's position, green when you're ahead. A lead change gets a call-out, and so does the rival crossing the line first.
- **Results:** who won and by how much. If the rival is still on the road when you finish, the result updates when it crosses the line. A battle run still counts toward your best time.
- **Recovery:** if the rival is stuck or off the mountain, it is put back on the road in the lane away from you.
- **Effects:** at night the rival has full headlights and brake lights. It lays its own skid marks and smoke, and shows as an orange dot on the map.

## Atmosphere

`effects.js` and `audio.js` add the atmosphere.

- **Skid marks:** each tyre that is scrubbing lays rubber: the rears in a slide, under the handbrake or on a hot launch, and the fronts when they push wide. Marks are stamped straight into the terrain tiles, so they cost nothing to draw. They stay on the road from run to run, so the racing line darkens as you practise. Up to 9,000 segments are remembered, and a tile that is rebuilt gets its marks back. On grass the marks are brown ruts.
- **Tyre smoke:** comes from the scrubbing wheels and drifts downwind as it rises and spreads, or kicks up dust on grass. Leave the line on high revs (hold W through the countdown) and the rear tyres smoke for a moment.
- **Night:**
  - The finished scene is multiplied by a lightmap built each frame at half resolution:
    - a moonlit blue ambient;
    - the AE86's two pop-up headlight beams, 38 m long and following the ground;
    - sodium pools under the streetlights;
    - red spill from the tail lights.
  - Lamp heads, headlights, tail lights (brighter under braking) and sparks then glow on top.
  - The ghost has its own faint beams.
- **Streetlights:** 23 sodium lamps on the outside of every hairpin, at the start and finish, and about every 130 m elsewhere. Each pole stands clear of the barrier on its side, with an arm out over the road.
- **Mist:** two layers of tiling fog drift on the wind, with a little parallax and an even haze beneath. They thicken as the road drops toward the valley. At night the mist goes dark except where the lights reach it.
- **Sound:** synthesized with the Web Audio API, so there are no audio files.
  - The engine is a four-cylinder note at twice the crank speed, filtered and opening up with throttle and revs. It dips on each gear change, with intake hiss under power.
  - Tyre squeal follows how hard the tyres scrub.
  - Road and wind noise rises with speed and doubles on grass.
  - Barrier hits thump, and a guardrail rings as well.
  - The countdown beeps.
  - Sound starts on your first key press or click, as browsers require.

## Fair times

A run is voided if the car jumps more than 25 m along the road in one step, which it can only do by being moved. Recovering with R puts the car back where it was, so it never voids a run.

## Deploying

The game is static files, so any static host can serve it without a build step or a framework. The repository is set up for Vercel:

- **`vercel.json`:**
  - serves the repository as-is, with no build;
  - sends the bare domain to `/output/kasumi-pass/`;
  - adds the trailing slash the game's relative paths need.
- **`.vercelignore`:** publishes only `output/` (minus Python build scripts), because the game loads the cars from their sibling folders there. The skill sources, tests and agent settings stay out.

Import the repository in Vercel and keep the defaults; there is nothing to set. Best times are stored per browser and per site, so a deployed copy starts with an empty board.

## Updating the files

`index.html` loads every script and the stylesheet with a version query (`?v=14`), and the terrain worker passes the same one on to its own imports. A browser never mixes a changed file with stale cached ones. Bump the number in `index.html` whenever you change a script.

## The run

`race.js` runs each attempt as grid → countdown → running → finished.

- **Countdown:** three seconds on the line, with the car held while the engine revs. The clock starts at GO.
- **Sectors:** three timed sectors.
  - Summit: the start to 40 m before the first hairpin.
  - Hairpins: through 40 m past the fifth.
  - Foothills: the S-bends and the run to the finish.

  Each sector line, and the finish, is timed to the exact point the car crossed it between two physics steps. Time is counted in physics steps, not frames, so it never depends on the frame rate.
- **Best time and ghost:**
  - Every run is sampled 20 times a second, and each sample is interpolated to its exact instant.
  - A faster finish becomes your best. It's stored in this browser's localStorage (about 85 KB) and keyed to the course layout, so changing the course starts a fresh board.
  - Recording carries on 1.5 s past the line, so the ghost drives through the finish.
- **Live delta:** under the clock, how far ahead (green) or behind (red) your best you are at this point on the road. Each sector line flashes your split against the best, and the sector boxes are underlined green or red.
- **Finish:** the car brakes to a stop by itself; the road runs on 100 m past the line for this. The results panel shows your time, each sector against your best, and the best on record.
- **HUD:**
  - Tachometer and gear, from a cosmetic five-speed gearbox with a 7600 rpm redline. The revs flare in a slide or a wheelspin.
  - Minimap of the whole course, with the part you've driven, your car (white) and the ghost (red).

The driving model is deterministic. The same inputs give the same time to the millisecond, in Node and in the browser, and a driver matching their own ghost reads a delta of 0.000.

## Driving

`car.js` models the car as two axles in metres and seconds, with the AE86's front-engine, rear-drive layout.

- **Tyres:** each axle makes sideways force from its slip angle. Grip peaks around 8° of slip and then falls away, so a car pushed past the limit slides rather than just running wide. Peak cornering is about 0.92 g, which makes a hairpin's grip limit about 43 km/h.
- **Weight transfer:** braking moves load onto the front tyres and throttle moves it back. A lift or a dab of brake on turn-in helps the car rotate.
- **Rear drive:** throttle uses some of the rear tyres' grip, most of all in slow corners. Kick the rear out and hold the wheel and the throttle, and the drift keeps going (21° to 41° on a flat pad). Countersteer catches it.
- **Handbrake:** it locks the rear and cuts its grip to about 40%. From 50 km/h it swings the nose round about 120°, against 80° for steering alone.
- **Help for keyboards:** steering lock falls with speed, but full lock comes back in a slide. The front wheels lean into a slide a little by themselves. A light yaw damper settles a full-lock flick at speed. Neither works against you while you hold the wheel into a slide or pull the handbrake.
- **Gravity:** gravity pulls along the slope, so the car speeds up on the descent and rolls when you let go. The road's grade is up to 13%, and 11% through the hairpins.
- **Surfaces:** the shoulder is a little slippier than the asphalt. The grass verge has 60% of the grip and a lot more drag.
- **Performance:** 0 to 89 km/h takes 7 seconds from the summit start.

## Barriers

Every metre of road has a barrier code on each side, worked out from the ground beside it:

- **Guardrail:** where the ground drops more than 1.2 m within 3 m of the shoulder, and always round the outside of the hairpins.
- **Wall:** where a cut bank rises more than 0.7 m within 1.5 m of the shoulder.
- **Open:** a verge you can run onto.

About two thirds of the course's edges have a rail or a wall.

- **How hits work:** the car is tested at six points round its body by their offset across the road, so it can't tunnel through a barrier at any speed. A hit bounces the car off (rails give a little more than walls) and takes speed along the barrier in proportion to how hard it hit. A hit off-centre spins the car.
- **Effects:**
  - Rails throw sparks that skitter along in the direction you were sliding.
  - Walls throw dust, plus sparks on a hard hit.
  - Hard hits shake the camera.
- **Recovery:** after 2.5 seconds more than 9 m off the road, the car is put back on it. Pressing into a barrier at a standstill shows a hint to reverse out.

The scripted test driver runs the whole course in about 115 seconds without touching a barrier. A 79 km/h straight-on hit into a hairpin rail stops at the rail. A 6° glancing hit at 90 km/h deflects the car and keeps its speed.

## The course

`track.js` writes the road as a chain of straights and arcs in metres, sampled every metre:

- The switchback legs cross the south face east and west, so the whole descent faces the camera.
- The height profile follows the mountain's broad shape. It is averaged over 70 m, kept downhill all the way, and limited to the grades above.
- World units are 12 to the metre. The road is two 3.6 m lanes with a 1 m concrete shoulder each side.

## The ground

`terrain.js` builds the ground in 256-unit chunks, using the same angled projection as Coastal Flight.

- **Road and banks:** the road is cut in flat across its width. On the uphill side the cut banks are faced with panelled shotcrete. On the downhill side the fill banks are rough grass.
- **Markings:** a yellow no-overtaking centre line, white edge lines, worn tyre bands and patched asphalt. Checkered bands mark the start and the finish.
- **Guardrails:** they follow the barrier map described under Barriers. They're drawn as a white W-beam with a dark underside, on posts every 4 m, with a shadow on the ground.
- **Forest:** Japanese cedar with autumn maples in red, orange and gold. No tree stands where its crown would cover the road on screen, and a tree in front of the car turns see-through.
- **Speed:** each chunk finds the road on a coarse grid first and then refines near those hits, so a chunk takes about 25 ms. Background workers build chunks around the camera and along the road ahead.

## Files

- **track.js:** course plan, height profile, nearest-road search.
- **terrain.js:** ground heights, surface colours, chunk painting, tree placement, the barrier map.
- **assets.js:** voxel cedars, maples and rocks, and the stack renderer shared by the AE86 and the ghost car.
- **car.js:** the two-axle driving model, barrier collisions, car-to-car contact and the gearbox.
- **race.js:** the countdown, sector and finish timing, ghost recording and storage, and the live delta. It doesn't touch the page, so it can be tested in Node.
- **rival.js:** the rival's driving: lane choice, steering and speed planning at each pace.
- **effects.js:** skid marks, tyre smoke, streetlights, the night lightmap and glows, and mist.
- **audio.js:** the synthesized engine, tyres, road noise, impacts and beeps.
- **music.js:** the original synthesized eurobeat track, and playing a track the player picks from their device.
- **game.js:** chunk streaming, depth-sorted drawing, the ghost, sparks and dust, the look-ahead camera, the HUD, minimap, results and input.
- **terrain-worker.js:** builds chunks in the background.
