
// Kasumi Pass: the course. The road is authored as a chain of straights and arcs in metres,
// sampled every metre, then scaled to world units (12 per metre). Its height profile follows the
// mountain's broad shape, smoothed and limited so the run always heads downhill.
(function (root) {
  "use strict";

  const M = 12;                // world units per metre
  const HALF = 3.6 * M;        // half the paved width (two 3.6 m lanes)
  const SHOULDER = 1.0 * M;    // concrete shoulder beyond the edge line
  const TAU = Math.PI * 2;
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, n) => {
    const t = clamp((n - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };

  function random(x, y, salt) {
    let n = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ salt;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  function noise(x, y, size, salt) {
    const ix = Math.floor(x / size), iy = Math.floor(y / size);
    const u = x / size - ix, v = y / size - iy;
    const tx = u * u * (3 - 2 * u), ty = v * v * (3 - 2 * v);
    return mix(mix(random(ix, iy, salt), random(ix + 1, iy, salt), tx),
      mix(random(ix, iy + 1, salt), random(ix + 1, iy + 1, salt), tx), ty);
  }

  // The mountain's broad shape in metres, before the road is cut in: a long south face that
  // rises to the summit ridge in the north, with spurs and gullies from noise. x, y in metres.
  // Three steps: a gentle summit plateau, a steep face where the hairpins stack, and long
  // foothills down to the valley.
  function mountain(x, y) {
    const summit = 70 * (1 - smooth(-450, 250, y));
    const face = 95 * (1 - smooth(180, 620, y));
    const foothills = 105 * (1 - smooth(480, 1550, y));
    const spurs = (noise(x, y, 260, 811) - 0.5) * 30 + (noise(x, y, 95, 823) - 0.5) * 10;
    const shoulders = -Math.pow(Math.abs(x - 250) / 800, 2) * 70;
    return 110 + summit + face + foothills + spurs + shoulders;
  }

  // The course, in metres. Heading 0 is east and positive turns are clockwise on screen (south
  // of east is +90). R turns right, L turns left, S is a straight.
  // The switchback legs cross the south face east and west, each one a little further south
  // and lower, so the whole descent faces the camera.
  const START = {x: -70, y: -30, heading: 8};
  const PLAN = [
    ["S", 110],                       // summit straight past the start line
    ["R", 140, 22],                   // fast sweeper off the summit
    ["S", 120],
    ["L", 110, 22],
    ["S", 90],
    ["R", 60, 55],                    // first proper corner, turning down the face
    ["S", 90],
    ["L", 70, 48],
    ["S", 110],
    ["R", 17, 150, "hairpin"],        // hairpin 1
    ["S", 150],
    ["L", 16, 150, "hairpin"],        // hairpin 2
    ["S", 150],
    ["R", 15, 150, "hairpin"],        // hairpin 3
    ["S", 140],
    ["L", 17, 150, "hairpin"],        // hairpin 4
    ["S", 130],
    ["R", 18, 150, "hairpin"],        // hairpin 5
    ["S", 80],
    ["L", 60, 70],                    // S-bends
    ["R", 55, 50],
    ["L", 50, 80],
    ["R", 45, 40],
    ["S", 80],
    ["L", 40, 60],
    ["S", 100],
    ["R", 30, 100],                   // tightening right-hander
    ["S", 60],
    ["L", 90, 55],
    ["S", 280],                       // last straight: the finish, then 100 m to pull up
  ];

  // Walk the plan, one sample per metre: position, heading and curvature (1/m, + is right).
  function walk() {
    const pts = [];
    let x = START.x, y = START.y, a = START.heading * Math.PI / 180;
    const corners = [];
    pts.push({x, y, a, k: 0});
    for (const [kind, p1, p2, tag] of PLAN) {
      if (kind === "S") {
        for (let i = 0; i < p1; i++) {
          x += Math.cos(a); y += Math.sin(a);
          pts.push({x, y, a, k: 0});
        }
        continue;
      }
      const sign = kind === "R" ? 1 : -1;
      const radius = p1, length = radius * p2 * Math.PI / 180;
      const steps = Math.max(1, Math.round(length));
      const turn = sign * (p2 * Math.PI / 180) / steps;
      const start = pts.length - 1;
      for (let i = 0; i < steps; i++) {
        // Midpoint rule keeps the arc on its circle.
        a += turn / 2;
        x += Math.cos(a) * length / steps; y += Math.sin(a) * length / steps;
        a += turn / 2;
        pts.push({x, y, a, k: sign / radius});
      }
      corners.push({start, end: pts.length - 1, radius, sign, tag: tag || ""});
    }
    return {pts, corners};
  }

  const {pts, corners} = walk();
  const COUNT = pts.length;

  // Height profile in metres: the mountain under the road, averaged over a 70 m window, then
  // forced downhill and limited to a 13% grade (11% through hairpins, which flatten out).
  function profile() {
    const raw = pts.map(p => mountain(p.x, p.y));
    const window = 35;
    const sum = new Float64Array(COUNT + 1);
    for (let i = 0; i < COUNT; i++) sum[i + 1] = sum[i] + raw[i];
    const z = new Float64Array(COUNT);
    for (let i = 0; i < COUNT; i++) {
      const a = Math.max(0, i - window), b = Math.min(COUNT, i + window + 1);
      z[i] = (sum[b] - sum[a]) / (b - a);
    }
    const tight = new Float64Array(COUNT);
    for (const c of corners) if (c.tag === "hairpin") for (let i = c.start; i <= c.end; i++) tight[i] = 1;
    // Downhill only, with a gentle minimum fall so no stretch is dead flat.
    for (let i = 1; i < COUNT; i++) z[i] = Math.min(z[i], z[i - 1] - 0.012);
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 1; i < COUNT; i++) {
        const limit = tight[i] ? 0.11 : 0.13;
        z[i] = Math.max(z[i], z[i - 1] - limit);
      }
      for (let i = COUNT - 2; i >= 0; i--) {
        const limit = tight[i] ? 0.11 : 0.13;
        z[i] = Math.min(z[i], z[i + 1] + limit);
      }
    }
    // A final light blur keeps grade changes from showing as kinks.
    const out = new Float64Array(COUNT);
    for (let i = 0; i < COUNT; i++) {
      let s = 0, n = 0;
      for (let j = Math.max(0, i - 6); j <= Math.min(COUNT - 1, i + 6); j++) { s += z[j]; n++; }
      out[i] = s / n;
    }
    return out;
  }
  const heights = profile();

  // World-unit samples: x, y, z, heading, curvature, and the road's left normal.
  const xs = new Float32Array(COUNT), ys = new Float32Array(COUNT), zs = new Float32Array(COUNT);
  const hs = new Float32Array(COUNT), ks = new Float32Array(COUNT);
  for (let i = 0; i < COUNT; i++) {
    xs[i] = pts[i].x * M; ys[i] = pts[i].y * M; zs[i] = heights[i] * M;
    hs[i] = pts[i].a; ks[i] = pts[i].k;
  }

  const LENGTH = COUNT - 1;     // metres
  const START_INDEX = 40;       // start line, 40 m from the top
  const FINISH_INDEX = COUNT - 100;

  // Segment grid: every 1 m segment is listed in each 64-unit cell its reach can touch, so a
  // point can find the nearest road segment by checking one cell.
  const CELL = 64;
  const REACH = 230;            // world units: beyond this the road does not shape the ground
  const grid = new Map();
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < COUNT - 1; i++) {
    const x0 = Math.min(xs[i], xs[i + 1]) - REACH, x1 = Math.max(xs[i], xs[i + 1]) + REACH;
    const y0 = Math.min(ys[i], ys[i + 1]) - REACH, y1 = Math.max(ys[i], ys[i + 1]) + REACH;
    minX = Math.min(minX, xs[i]); maxX = Math.max(maxX, xs[i]);
    minY = Math.min(minY, ys[i]); maxY = Math.max(maxY, ys[i]);
    for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
      for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
        const key = cx * 100003 + cy;
        let list = grid.get(key);
        if (!list) grid.set(key, list = []);
        list.push(i);
      }
    }
  }

  // Nearest point on the road: distance, the fractional sample index s, the signed lateral
  // offset (+ is right of the direction of travel), and the road height there. `hint` is a
  // sample index to search around first, which the car uses so crossings never confuse it.
  const result = {d: Infinity, s: 0, side: 0, z: 0, i: 0};
  function testSegment(i, x, y, best) {
    const ax = xs[i], ay = ys[i], dx = xs[i + 1] - ax, dy = ys[i + 1] - ay;
    const len2 = dx * dx + dy * dy;
    const t = clamp(((x - ax) * dx + (y - ay) * dy) / len2, 0, 1);
    const px = x - ax - t * dx, py = y - ay - t * dy;
    const d2 = px * px + py * py;
    if (d2 >= best.d2) return;
    best.d2 = d2;
    best.i = i;
    best.t = t;
    best.cross = dx * py - dy * px;
  }
  const scratch = {d2: Infinity, i: 0, t: 0, cross: 0};
  function finish(best) {
    const i = best.i, t = best.t;
    result.d = Math.sqrt(best.d2);
    result.s = i + t;
    result.i = i;
    result.side = Math.sign(best.cross || 1) * result.d;
    result.z = mix(zs[i], zs[i + 1], t);
    return result;
  }
  function nearest(x, y) {
    scratch.d2 = REACH * REACH; scratch.i = -1;
    const list = grid.get(Math.floor(x / CELL) * 100003 + Math.floor(y / CELL));
    if (!list) return null;
    for (const i of list) testSegment(i, x, y, scratch);
    if (scratch.i < 0) return null;
    return finish(scratch);
  }
  function nearestAround(x, y, hint, span = 60) {
    scratch.d2 = Infinity; scratch.i = -1;
    const a = Math.max(0, Math.floor(hint) - span), b = Math.min(COUNT - 2, Math.floor(hint) + span);
    for (let i = a; i <= b; i++) testSegment(i, x, y, scratch);
    return finish(scratch);
  }
  // Nearest among the segments around up to four hint indices (negative hints are skipped).
  // Terrain chunks use this with hints from a coarse grid, which is far cheaper than a full search.
  function nearestHinted(x, y, h0, h1, h2, h3, span) {
    scratch.d2 = REACH * REACH; scratch.i = -1;
    const hints = [h0, h1, h2, h3];
    for (let k = 0; k < 4; k++) {
      const h = hints[k];
      if (h < 0) continue;
      let seen = false;
      for (let m = 0; m < k; m++) if (hints[m] === h) seen = true;
      if (seen) continue;
      const a = Math.max(0, h - span), b = Math.min(COUNT - 2, h + span);
      for (let i = a; i <= b; i++) testSegment(i, x, y, scratch);
    }
    if (scratch.i < 0) return null;
    return finish(scratch);
  }

  // Sample a point on the centre line at fractional index s.
  function at(s) {
    const i = clamp(Math.floor(s), 0, COUNT - 2), t = clamp(s - i, 0, 1);
    return {x: mix(xs[i], xs[i + 1], t), y: mix(ys[i], ys[i + 1], t), z: mix(zs[i], zs[i + 1], t), heading: hs[i]};
  }

  root.PassTrack = {
    M, HALF, SHOULDER, REACH, TAU, COUNT, LENGTH, START_INDEX, FINISH_INDEX,
    xs, ys, zs, hs, ks, corners, bounds: {minX, maxX, minY, maxY},
    clamp, mix, smooth, random, noise, mountain, nearest, nearestAround, nearestHinted, at,
  };
})(globalThis);
