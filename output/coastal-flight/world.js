
(function (root) {
  "use strict";

  const CHUNK = 256;
  const PITCH = 0.75;
  const LIFT = 0.49;
  const SEA = 0;
  const SEED = 71239;
  // Flight ceiling in metres above sea level, and the height of the virtual camera above the
  // sea. Things in the air are drawn larger and with parallax by depth(z) = CAMERA / (CAMERA - z).
  const CEILING = 600;
  const CAMERA = 2000;
  const TAU = Math.PI * 2;

  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, n) => {
    const t = clamp((n - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };

  function random(x, y, salt = SEED) {
    let n = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ salt;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }

  function noise(x, y, size, salt = SEED) {
    const ix = Math.floor(x / size);
    const iy = Math.floor(y / size);
    const u = x / size - ix;
    const v = y / size - iy;
    const tx = u * u * (3 - 2 * u);
    const ty = v * v * (3 - 2 * v);
    return mix(mix(random(ix, iy, salt), random(ix + 1, iy, salt), tx),
      mix(random(ix, iy + 1, salt), random(ix + 1, iy + 1, salt), tx), ty);
  }

  const route = [
    { name: "Open water", x: 158, y: 250, kind: "ocean", radius: 58 },
    { name: "Juniper Bay", x: -117, y: 207, kind: "beach", radius: 55 },
    { name: "Cedar Ridge", x: -365, y: 80, kind: "forest", radius: 65 },
    { name: "Briar Village", x: -459, y: -302, kind: "village", radius: 62 },
    { name: "Harbor City", x: -126, y: -463, kind: "city", radius: 68 }
  ];

  const city = { x: -89, y: -463, w: 181, h: 119, height: 16 };
  const village = { x: -459, y: -302, w: 95, h: 77, height: 37 };
  const island = { x: 250, y: -116, rx: 88, ry: 121 };
  const fields = [
    { x: -532, y: -242, w: 80, h: 37, angle: -0.22 },
    { x: -532, y: -194, w: 71, h: 39, angle: -0.22 },
    { x: -455, y: -220, w: 55, h: 27, angle: 0.33 }
  ];
  for (const field of fields) field.r = Math.hypot(field.w, field.h) / 2;
  const roads = [
    { kind: "country", points: [[-710,-247],[-625,-242],[-572,-265],[-517,-291],[-459,-302],[-395,-318],[-343,-354],[-279,-396],[-200,-422],[-162,-431]] },
    { kind: "country", points: [[-459,-302],[-470,-262],[-452,-231],[-410,-194],[-374,-113],[-379,-58],[-350,9],[-327,66],[-323,131],[-346,210],[-312,288],[-232,311],[-173,366]] },
    { kind: "country", points: [[-459,-302],[-446,-343],[-405,-371]] },
    { kind: "city", points: [[-214,-505],[-53,-505],[-37,-489],[-37,-430],[-56,-411],[-185,-411],[-202,-428],[-202,-505]] },
    { kind: "city", points: [[-164,-525],[-164,-411]] },
    { kind: "city", points: [[-124,-521],[-124,-411]] },
    { kind: "city", points: [[-82,-515],[-82,-396]] },
    { kind: "city", points: [[-203,-473],[51,-473]] },
    { kind: "city", points: [[-211,-442],[44,-442]] },
    { kind: "city", points: [[-53,-505],[54,-505],[56,-491],[51,-473],[49,-455],[44,-442],[32,-427]] },
    { kind: "city", points: [[6,-505],[6,-426]] }
  ];

  // Straight road pieces with bounding boxes, so a chunk can pick out the ones that cross it.
  function segmentsOf(kind, points) {
    return points.slice(1).map(([bx, by], i) => {
      const [ax, ay] = points[i];
      const dx = bx - ax, dy = by - ay;
      return {kind, ax, ay, dx, dy, length2: dx * dx + dy * dy || 1,
        minX: Math.min(ax, bx), maxX: Math.max(ax, bx), minY: Math.min(ay, by), maxY: Math.max(ay, by)};
    });
  }
  const authoredSegments = roads.flatMap(({kind, points}) => segmentsOf(kind, points));

  function roadDistance(x, y, segments = authoredSegments) {
    let best = Infinity;
    for (const {ax, ay, dx, dy, length2} of segments) {
      const t = clamp(((x - ax) * dx + (y - ay) * dy) / length2, 0, 1);
      best = Math.min(best, (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2);
    }
    return Math.sqrt(best);
  }

  function coastX(y) {
    return -60 + 73 * Math.sin((y + 62) / 151) + 23 * Math.sin(y / 44) +
      160 * Math.exp(-((y + 470) ** 2) / 26000) -
      102 * Math.exp(-((y - 203) ** 2) / 8900) +
      51 * Math.exp(-((y - 387) ** 2) / 6200);
  }

  // Juniper Coast, the hand-made region, fills an ellipse around the route. Beyond it the world
  // is procedural, and across the ellipse's rim the two blend. Noise wobbles the rim so the
  // seam never shows as a smooth curve. 1 inside, 0 outside.
  function authoredWeight(x, y) {
    const e = Math.hypot((x + 400) / 950, (y + 60) / 1250);
    if (e < 0.78) return 1;
    const wobble = (noise(x, y, 600, 2741) - 0.5) * 0.5 + (noise(x, y, 190, 2749) - 0.5) * 0.22;
    return 1 - smooth(1.15, 1.45, e + wobble);
  }

  // The hand-made coast: the mainland west of the coast line, the island, and two rocks.
  function authoredShore(x, y) {
    const west = coastX(y) - x;
    const northSouth = 1120 - Math.abs(y + 60) + 70 * Math.sin(x / 167) + 40 * Math.sin(x / 61 + 1.3);
    const farWest = x + 1170 + 96 * Math.sin(y / 215);
    const mainland = Math.min(west, northSouth, farWest);
    const insular = (1 - Math.hypot((x - island.x) / island.rx, (y - island.y) / island.ry)) * 96;
    const rock = (1 - Math.hypot((x - 357) / 24, (y + 28) / 31)) * 25;
    const shoal = (1 - Math.hypot((x - 162) / 15, (y - 31) / 25)) * 15;
    return Math.max(-160, mainland, insular, rock, shoal);
  }

  // Procedural coast: warped noise makes continents, bays and archipelagos, and a second noise
  // field hollows out lakes inland. Roughly the distance to the shore, positive on land.
  function wildShore(x, y) {
    const wx = x + (noise(x, y, 1100, 2711) - 0.5) * 900;
    const wy = y + (noise(x, y, 1100, 2713) - 0.5) * 900;
    const land = noise(wx, wy, 3000, 2801) * 0.52 + noise(wx, wy, 1250, 2803) * 0.3 + noise(wx, wy, 480, 2807) * 0.18;
    const shore = (land - 0.5) * 2600;
    if (shore < -40) return shore;
    return Math.min(shore, (0.79 - noise(x, y, 430, 3901)) * 2400);
  }

  function shoreline(x, y) {
    const a = authoredWeight(x, y);
    const base = a >= 1 ? authoredShore(x, y) : a <= 0 ? wildShore(x, y) : mix(wildShore(x, y), authoredShore(x, y), a);
    return base + (noise(x, y, 54) - 0.5) * 31 + (noise(x, y, 17, 6412) - 0.5) * 7;
  }

  // The Cedar Range: the crest line of the mountains west of Cedar Ridge, from north to south.
  // It runs into the sea in the southwest.
  const cedarRange = [[-600, 760], [-665, 470], [-640, 220], [-725, -20], [-830, -250], [-935, -470], [-1015, -720]];
  const rangeSegments = cedarRange.slice(1).map(([bx, by], i) => {
    const [ax, ay] = cedarRange[i];
    return {ax, ay, dx: bx - ax, dy: by - ay, length2: (bx - ax) ** 2 + (by - ay) ** 2};
  });
  const PEAK = 520;
  const MAX_ELEVATION = PEAK + 6;

  // Ridged noise: sharp crests where the noise crosses its middle, with smaller ridges only
  // growing on top of larger ones. 0 in valleys and 1 on the highest crests.
  function ridges(x, y) {
    let sum = 0, total = 0, amp = 1, weight = 1;
    for (const [size, salt] of [[230, 9001], [104, 9013], [47, 9029], [21, 9043]]) {
      let n = 1 - Math.abs(noise(x, y, size, salt) * 2 - 1);
      n = n * n * weight;
      weight = clamp(n * 1.7, 0, 1);
      sum += n * amp;
      total += amp;
      amp *= 0.5;
    }
    return sum / total;
  }

  // Height the Cedar Range adds at a point: 1 along the crest line falling to 0 at the range's
  // edge, carved by ridged noise into peaks, spurs and passes.
  function cedarMountains(x, y) {
    if (x > -330 || x < -1330 || y > 1060 || y < -1000) return 0;
    const wx = x + (noise(x, y, 190, 8807) - 0.5) * 110;
    const wy = y + (noise(x, y, 190, 8819) - 0.5) * 110;
    let nearest = Infinity;
    for (const {ax, ay, dx, dy, length2} of rangeSegments) {
      const t = clamp(((wx - ax) * dx + (wy - ay) * dy) / length2, 0, 1);
      nearest = Math.min(nearest, (wx - ax - t * dx) ** 2 + (wy - ay - t * dy) ** 2);
    }
    const width = 215 + (noise(x, y, 340, 8831) - 0.5) * 90;
    const core = smooth(width, 0, Math.sqrt(nearest));
    if (core <= 0) return 0;
    return core * core * (130 + 330 * ridges(x, y) * Math.sqrt(core));
  }

  // Procedural ranges grow where a broad noise field is high, with the same ridged carving.
  function wildMountains(x, y) {
    const field = noise(x, y, 2100, 9101) * 0.7 + noise(x, y, 760, 9103) * 0.3;
    const core = smooth(0.6, 0.78, field);
    if (core <= 0) return 0;
    return core * core * (130 + 330 * ridges(x, y) * Math.sqrt(core));
  }

  function mountains(x, y, a = authoredWeight(x, y)) {
    return Math.max(a > 0 ? cedarMountains(x, y) : 0, a < 1 ? wildMountains(x, y) * (1 - a) : 0);
  }

  // Climate outside Juniper Coast. dry and wet come from a moisture field, and cold grows toward
  // the north. Inside Juniper Coast all three are 0, so it keeps its hand-tuned look. The object
  // is reused between calls, so read it straight away.
  const climate = {dry: 0, wet: 0, cold: 0};
  function biome(x, y, a = authoredWeight(x, y)) {
    climate.dry = climate.wet = climate.cold = 0;
    if (a < 1) {
      const moisture = mix(noise(x, y, 1700, 6101) * 0.75 + noise(x, y, 520, 6103) * 0.25, 0.5, a);
      const cold = mix(clamp(0.5 - y / 9000 + (noise(x, y, 2300, 6107) - 0.5) * 0.5, 0, 1), 0.5, a);
      climate.dry = smooth(0.43, 0.3, moisture);
      climate.wet = smooth(0.57, 0.7, moisture);
      climate.cold = smooth(0.6, 0.85, cold);
    }
    return climate;
  }

  // Terrain height before towns flatten it.
  function terrainHeight(x, y, shore = shoreline(x, y), a = authoredWeight(x, y)) {
    if (shore <= 0) return 0;
    const lift = smooth(14, 178, shore);
    const base = Math.min(shore * 0.15, 22) + lift * (13 + noise(x, y, 144, 1037) * 22 + noise(x, y, 57, 7715) * 8);
    let authored = 0, wild = 0;
    if (a > 0) {
      if (x > 125) {
        authored = smooth(10, 63, shore) * (20 + 16 * noise(x, y, 118, 1807));
      } else {
        const ridge = Math.exp(-(((x + 484) / 277) ** 2 + ((y - 5) / 516) ** 2));
        const hill = Math.exp(-(((x + 786) / 195) ** 2 + ((y + 410) / 289) ** 2));
        authored = base + lift * (ridge * 73 + hill * 67);
      }
    }
    if (a < 1) wild = base + lift * (noise(x, y, 640, 1201) * 70 + noise(x, y, 230, 1213) * 22);
    let height = mix(wild, authored, a) + smooth(8, 140, shore) * mountains(x, y, a);
    // Round off the very tops so no peak reaches the flight ceiling.
    if (height > PEAK - 60) height = PEAK - 60 + 60 * Math.tanh((height - PEAK + 60) / 60);
    return height;
  }

  // Settlements: at most one per 1000-unit cell outside Juniper Coast, on fairly flat land
  // near the sea. Each has a name, buildings, streets and (for villages) fields, and is linked
  // by country roads to its neighbours. Cells are worked out once and cached.
  const SETTLE_CELL = 1000;
  const settlementCache = new Map();
  const PLACE_START = ["Ash", "Bel", "Bram", "Cor", "Dun", "Elder", "Fen", "Gale", "Holly", "Iver", "Kest",
    "Lark", "Mere", "North", "Oak", "Pell", "Raven", "Salt", "Thorn", "Wick", "Wren", "Marsh", "Stone",
    "Gull", "Heron", "Moss"];
  const PLACE_END = ["ford", "haven", "wick", "mere", "by", "stead", "port", "ham", "dale", "holm", "cliff",
    "moor", "field", "bridge", "ton", "combe"];

  function makeSettlement(i, j, x, y, height, town) {
    let n = 0;
    const rnd = () => random(i * 31 + n, j * 17 + n++, 7100);
    const name = PLACE_START[Math.floor(rnd() * PLACE_START.length)] + PLACE_END[Math.floor(rnd() * PLACE_END.length)];
    const w = town ? 150 + rnd() * 50 : 78 + rnd() * 30;
    const h = w * (0.68 + rnd() * 0.18);
    const angle = (rnd() - 0.5) * 0.7, c = Math.cos(angle), s = Math.sin(angle);
    const at = (u, v) => [Math.round(x + u * c - v * s), Math.round(y + u * s + v * c)];
    const buildings = [], streets = [], plots = [];
    if (town) {
      const us = [-0.62, -0.21, 0.21, 0.62].map(f => f * w), vs = [-0.42, 0, 0.42].map(f => f * h);
      for (const u of us) streets.push(["city", [at(u, -0.55 * h), at(u, 0.55 * h)]]);
      for (const v of vs) streets.push(["city", [at(-0.75 * w, v), at(0.75 * w, v)]]);
      const assets = ["rowhouse", "office", "market", "warehouse"];
      for (let bi = 0; bi < 3; bi++) {
        for (let bj = 0; bj < 2; bj++) {
          const u0 = (us[bi] + us[bi + 1]) / 2, v0 = (vs[bj] + vs[bj + 1]) / 2;
          for (const [du, dv] of [[-10, -7], [10, -7], [0, 9]]) {
            const [bx, by] = at(u0 + du, v0 + dv);
            const r = rnd();
            buildings.push({x: bx, y: by, asset: r < 0.1 ? "tower" : assets[Math.floor(r * 4)], variant: Math.floor(rnd() * 3)});
          }
        }
      }
    } else {
      streets.push(["country", [at(-0.95 * w, 0), at(-0.3 * w, 0.06 * h), at(0.3 * w, -0.04 * h), at(0.95 * w, 0)]]);
      let chapel = false;
      for (let u = -0.7 * w; u <= 0.7 * w; u += 19) {
        for (const side of [-1, 1]) {
          if (rnd() > 0.72) continue;
          const [bx, by] = at(u + (rnd() - 0.5) * 6, side * (14 + rnd() * 7));
          const r = rnd();
          const asset = !chapel && r > 0.93 ? "chapel" : r > 0.7 ? "barn" : "cottage";
          chapel ||= asset === "chapel";
          buildings.push({x: bx, y: by, asset, variant: Math.floor(rnd() * 3)});
        }
      }
      const count = 2 + Math.floor(rnd() * 3);
      for (let f = 0; f < count; f++) {
        const t = rnd() * TAU;
        const [fx, fy] = at(Math.cos(t) * w * 1.3, Math.sin(t) * h * 1.4);
        const field = {x: fx, y: fy, w: 50 + rnd() * 35, h: 26 + rnd() * 14, angle: angle + (rnd() - 0.5) * 0.6};
        field.r = Math.hypot(field.w, field.h) / 2;
        plots.push(field);
      }
    }
    return {id: i + "," + j, i, j, name, kind: town ? "town" : "village", x, y, w, h, height, buildings,
      fields: plots, streets: streets.flatMap(([kind, points]) => segmentsOf(kind, points)), links: null};
  }

  function settlementIn(i, j) {
    const key = (i + 32768) * 65536 + (j + 32768);
    let found = settlementCache.get(key);
    if (found !== undefined) return found;
    found = null;
    const x = (i + 0.2 + random(i, j, 7001) * 0.6) * SETTLE_CELL;
    const y = (j + 0.2 + random(i, j, 7002) * 0.6) * SETTLE_CELL;
    if (random(i, j, 7003) < 0.85 && authoredWeight(x, y) <= 0) {
      const shore = shoreline(x, y);
      const ground = (sx, sy) => {
        const sh = shoreline(sx, sy);
        return sh > 15 ? terrainHeight(sx, sy, sh) : NaN;
      };
      if (shore > 30 && shore < 520) {
        const h = terrainHeight(x, y, shore);
        const rough = Math.abs(ground(x + 40, y) - ground(x - 40, y)) + Math.abs(ground(x, y + 40) - ground(x, y - 40));
        if (h < 130 && rough < 34 && mountains(x, y, 0) < 4) {
          found = makeSettlement(i, j, x, y, Math.max(h, 8), shore < 170 && random(i, j, 7004) < 0.45);
        }
      }
    }
    settlementCache.set(key, found);
    return found;
  }

  // Country roads to the neighbouring settlements east, south and on both diagonals, so each
  // pair is linked once. A road bends through two jittered midpoints and is left out if it
  // would cross water or climb into the mountains.
  function settlementLinks(s) {
    if (s.links) return s.links;
    s.links = [];
    for (const [di, dj] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
      const t = settlementIn(s.i + di, s.j + dj);
      if (!t) continue;
      const length = Math.hypot(t.x - s.x, t.y - s.y);
      if (length > 1700) continue;
      const nx = -(t.y - s.y) / length, ny = (t.x - s.x) / length;
      let n = 0;
      const rnd = () => random(s.i * 13 + n, s.j * 7 + di * 3 + dj + n++, 7200);
      const points = [[s.x, s.y]];
      for (const f of [0.33, 0.66]) {
        const off = (rnd() - 0.5) * length * 0.18;
        points.push([s.x + (t.x - s.x) * f + nx * off, s.y + (t.y - s.y) * f + ny * off]);
      }
      points.push([t.x, t.y]);
      let open = true;
      for (let k = 1; k < points.length && open; k++) {
        for (let q = 1; q <= 8 && open; q++) {
          const px = mix(points[k - 1][0], points[k][0], q / 8), py = mix(points[k - 1][1], points[k][1], q / 8);
          const sh = shoreline(px, py);
          open = sh > 4 && terrainHeight(px, py, sh) < 230;
        }
      }
      if (open) s.links.push(...segmentsOf("country", points.map(([px, py]) => [Math.round(px), Math.round(py)])));
    }
    return s.links;
  }

  function settlementsAround(x0, y0, x1, y1) {
    const found = [];
    for (let j = Math.floor((y0 - 300) / SETTLE_CELL); j <= Math.floor((y1 + 300) / SETTLE_CELL); j++) {
      for (let i = Math.floor((x0 - 300) / SETTLE_CELL); i <= Math.floor((x1 + 300) / SETTLE_CELL); i++) {
        const s = settlementIn(i, j);
        if (s) found.push(s);
      }
    }
    return found;
  }

  // The settlements whose flattened ground could reach a point: its own cell, plus the next
  // cell over when the point is near a cell edge. The array is reused between calls.
  const nearby = [];
  function settlementsNear(x, y) {
    nearby.length = 0;
    const fi = x / SETTLE_CELL, fj = y / SETTLE_CELL, i = Math.floor(fi), j = Math.floor(fj);
    const di = fi - i < 0.25 ? -1 : fi - i > 0.75 ? 1 : 0, dj = fj - j < 0.25 ? -1 : fj - j > 0.75 ? 1 : 0;
    addNearby(i, j);
    if (di) addNearby(i + di, j);
    if (dj) addNearby(i, j + dj);
    if (di && dj) addNearby(i + di, j + dj);
    return nearby;
  }

  function addNearby(i, j) {
    const s = settlementIn(i, j);
    if (s) nearby.push(s);
  }

  // Every road piece that could cross a box: the hand-made roads, and the streets and links of
  // settlements whose cells are close enough for one of their roads to reach it.
  function roadSegmentsNear(x0, y0, x1, y1) {
    const hit = sg => sg.maxX >= x0 && sg.minX <= x1 && sg.maxY >= y0 && sg.minY <= y1;
    const out = authoredSegments.filter(hit);
    for (let j = Math.floor((y0 - 1800) / SETTLE_CELL); j <= Math.floor((y1 + 1800) / SETTLE_CELL); j++) {
      for (let i = Math.floor((x0 - 1800) / SETTLE_CELL); i <= Math.floor(x1 / SETTLE_CELL); i++) {
        const s = settlementIn(i, j);
        if (!s) continue;
        for (const sg of s.streets) if (hit(sg)) out.push(sg);
        for (const sg of settlementLinks(s)) if (hit(sg)) out.push(sg);
      }
    }
    return out;
  }

  function elevation(x, y, shore = shoreline(x, y)) {
    if (shore <= 0) return 0;
    const a = authoredWeight(x, y);
    let height = terrainHeight(x, y, shore, a);
    if (a > 0) {
      const cityBlend = 1 - smooth(0.57, 1.22, Math.hypot((x - city.x) / city.w, (y - city.y) / city.h));
      const villageBlend = 1 - smooth(0.52, 1.34, Math.hypot((x - village.x) / village.w, (y - village.y) / village.h));
      height = mix(mix(height, city.height * smooth(0, 25, shore), cityBlend), village.height, villageBlend);
    }
    if (a >= 1) return height;
    for (const s of settlementsNear(x, y)) {
      const blend = 1 - smooth(0.55, 1.3, Math.hypot((x - s.x) / s.w, (y - s.y) / s.h));
      if (blend > 0) height = mix(height, s.height * smooth(0, 25, shore), blend);
    }
    return height;
  }

  // Forest density from 0 to 1. Wet country is thicker and dry country thinner, and trees thin
  // out above the tree line: about 230 m, lower in the cold north.
  function canopy(x, y, shore, h = elevation(x, y, shore), b = biome(x, y)) {
    const mass = noise(x, y, 119, 4529) * 0.63 + noise(x, y, 58, 4375) * 0.37;
    const belt = Math.exp(-(((x + 365) / 240) ** 2 + ((y - 76) / 346) ** 2));
    const treeLine = 262 - b.cold * 90;
    return smooth(15, 50, shore) * smooth(0.46, 0.71, mass + belt * 0.26 + b.wet * 0.2 - b.dry * 0.32) *
      smooth(treeLine, treeLine - 62, h + (noise(x, y, 37, 4651) - 0.5) * 50);
  }

  function fractionOnField(x, y, field) {
    const dx = x - field.x, dy = y - field.y;
    const c = Math.cos(field.angle), s = Math.sin(field.angle);
    const u = dx * c + dy * s, v = dy * c - dx * s;
    return Math.abs(u) < field.w / 2 && Math.abs(v) < field.h / 2 ? u : null;
  }

  // Sunlight from the northwest and above, the same direction the sprite shadows fall away from.
  const SUN = (() => {
    const x = -0.43, y = -0.58, z = 0.85, n = Math.hypot(x, y, z);
    return [x / n, y / n, z / n];
  })();
  const SNOW_LINE = 372;
  const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(n => n / 16);

  // Ground colour at a point. gx and gy are the height gradient in metres per unit, and
  // contour is 0, 1 for a 20 m contour line, or 2 for a 100 m one.
  function surface(x, y, shore, h, gx = 0, gy = 0, contour = 0) {
    const grain = random(x, y);
    const detail = noise(x, y, 13, 3253);
    const broad = noise(x, y, 65, 13994);
    let ground;
    if (shore < 0) {
      const depth = clamp((-shore + broad * 19 - 8) / 105, 0, 1);
      const bands = [0x64d2c5, 0x47bcb3, 0x329cab, 0x2b839d, 0x276f8f, 0x245d83, 0x205479, 0x1c4b72];
      ground = bands[Math.min(bands.length - 1, Math.floor(depth * 8))];
      if (depth > 0.91 && broad < 0.34) ground = 0x1c486e;
      return tint(ground, Math.round((detail - 0.5) * 10 + (grain - 0.5) * 6));
    }
    const sandEnd = 13 + (broad - 0.3) * 14;
    if (shore < sandEnd) {
      ground = shore < 3 ? 0xbbad79 : shore < 6 ? 0xd2ba88 : 0xe7cc92;
      return tint(ground, Math.round((detail - 0.5) * 15 + (grain - 0.5) * 11));
    }
    for (const field of localFields) {
      if (Math.abs(x - field.x) > field.r || Math.abs(y - field.y) > field.r) continue;
      const u = fractionOnField(x, y, field);
      if (u !== null) {
        const row = Math.floor(u / 2.5);
        return tint(row % 3 === 0 ? 0x9b8e4a : row % 3 === 1 ? 0xb6a55b : 0x889d59, Math.floor((detail - 0.5) * 12));
      }
    }
    const {dry, wet, cold} = biome(x, y);
    const steep = Math.hypot(gx, gy);
    const lit = (-gx * SUN[0] - gy * SUN[1] + SUN[2]) / Math.sqrt(gx * gx + gy * gy + 1);
    // Flat ground is unchanged; slopes toward the sun brighten and slopes away darken.
    const turn = lit - SUN[2];
    const shade = clamp(turn > 0 ? turn * 150 : turn * 72, -48, 30);
    const dither = BAYER4[(x & 3) + 4 * (y & 3)];
    const snowLine = SNOW_LINE - cold * 170 + (broad - 0.5) * 60 + (detail - 0.5) * 24;
    const rocky = steep > 1.6 + dither * 0.4 || h > 342 + (broad - 0.5) * 50 + dither * 22;
    let lines = contour === 2 ? 15 : contour === 1 ? 8 : 0;
    if (h > snowLine + dither * 26 && steep < 2.2) {
      ground = lit < SUN[2] * 0.7 ? 0xbccbdf : lit > SUN[2] * 0.95 ? 0xf8fbfc : 0xe3ebf1;
      return tint(ground, Math.round((grain - 0.5) * 6 + shade * 0.25));
    } else if (rocky) {
      // Bare rock: grey with warmer scree on gentler ground, darker strata every few metres,
      // and lichen patches.
      const lichen = noise(x, y, 23, 4127);
      ground = steep < 0.9 ? 0xa39e8d : lichen > 0.72 ? 0x7d8a6c : broad > 0.55 ? 0x8f928b : detail > 0.5 ? 0x7c8381 : 0x888a7f;
      lines = (h + noise(x, y, 31, 4133) * 6) % 9 < 1.3 ? 9 : contour === 2 ? 10 : 0;
    } else if (h > 212 + (broad - 0.5) * 44 + dither * 18) {
      ground = broad > 0.5 ? 0x93a96b : 0x86a064;
    } else {
      const scrub = canopy(x, y, shore, h, climate);
      if (scrub > 0.2) {
        ground = cold > 0.5 ? (scrub > 0.65 ? 0x2a5a4a : 0x386d55) : scrub > 0.65 ? 0x2d6749 : 0x3e7c50;
        lines = contour === 2 ? 8 : 0;
      } else if (cold > 0.6 + dither * 0.3) {
        ground = broad > 0.5 ? 0x8e9c78 : 0x7d8d6c;
      } else if (dry > 0.35 + dither * 0.4) {
        ground = broad > 0.54 ? 0xb0ad6a : broad < 0.32 ? 0x93a058 : 0xa0a85f;
      } else {
        ground = broad > 0.54 ? 0x78a95e : broad < 0.32 ? 0x588e52 : 0x659b58;
        if (wet > 0.5) ground = tint(ground, -8);
      }
    }
    return tint(ground, Math.round((detail - 0.5) * 19 + (grain - 0.48) * 12 + shade - lines));
  }

  // Colour for the steep face below a row that the projection stretches over several pixels:
  // a cliff facing the viewer, away from the sun. `fall` is how far down the face the pixel is,
  // from 0 at its top edge, and h is the height of the face at that pixel.
  function cliff(x, row, h, fall) {
    const grain = random(x, row, 7411);
    const dither = BAYER4[(x & 3) + 4 * (row & 3)];
    if (h > SNOW_LINE + 10 + dither * 24) return tint(0xb3c2d8, Math.round((grain - 0.5) * 8 - fall * 0.4));
    const strata = (h + noise(x, row, 9, 4139) * 3) % 7 < 1.1 ? -12 : 0;
    const crack = noise(x * 2.3, row * 0.6, 6, 4153) > 0.78;
    return tint(crack ? 0x5f6664 : 0x737a78,
      Math.round((grain - 0.5) * 12 + strata - Math.min(fall * 0.5, 16)));
  }

  // Below this distance from the shore the ground is sea or beach, which needs no slope.
  const sandBand = 0;
  // The fields painted into the chunk being built: the hand-made ones plus those of nearby
  // settlements.
  let localFields = fields;

  function tint(rgb, amount) {
    return (clamp((rgb >> 16) + amount, 0, 255) << 16) |
      (clamp(((rgb >> 8) & 255) + amount, 0, 255) << 8) |
      clamp((rgb & 255) + amount, 0, 255);
  }

  function makeLandmarks() {
    const props = [];
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 4; col++) {
        const x = -184 + col * 40, y = -489 + row * 31;
        for (let slot = 0; slot < 2; slot++) {
          const offset = slot * 15 - 7;
          props.push({x: x + offset, y: y + 3 * (slot % 2),
            asset: ["rowhouse", "office", "market"][(row * 2 + col + slot) % 3], variant: (col + row) % 3});
        }
      }
    }
    props.push({x:-105, y:-462, asset:"tower", variant:0}, {x:-57, y:-458, asset:"tower", variant:1},
      {x:-15, y:-462, asset:"warehouse", variant:0}, {x:-11, y:-485, asset:"warehouse", variant:1},
      {x:22,y:-486,asset:"warehouse",variant:2}, {x:39,y:-488,asset:"warehouse",variant:0},
      {x:63,y:-488,asset:"warehouse",variant:1}, {x:66,y:-466,asset:"warehouse",variant:2},
      {x:29,y:-456,asset:"market",variant:1}, {x:25,y:-433,asset:"office",variant:0});
    const villagePlots = [
      [-479,-315,"cottage"],[-498,-307,"cottage"],[-510,-283,"barn"],[-483,-285,"cottage"],
      [-466,-322,"chapel"],[-446,-292,"cottage"],[-431,-294,"barn"],[-435,-322,"cottage"],
      [-423,-335,"cottage"],[-475,-252,"barn"],[-445,-260,"cottage"],[-505,-326,"cottage"]
    ];
    villagePlots.forEach(([x,y,asset], i) => props.push({x,y,asset,variant:i % 3}));
    return props;
  }
  const landmarks = makeLandmarks();

  function propsInChunk(cx, cy, near = settlementsAround(cx * CHUNK, cy * CHUNK, (cx + 1) * CHUNK, (cy + 1) * CHUNK),
    segments = roadSegmentsNear(cx * CHUNK - 12, cy * CHUNK - 12, (cx + 1) * CHUNK + 12, (cy + 1) * CHUNK + 12)) {
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const owns = (x, y) => x >= x0 && x < x0 + CHUNK && y >= y0 && y < y0 + CHUNK;
    const props = landmarks.filter(p => owns(p.x, p.y));
    for (const s of near) for (const b of s.buildings) if (owns(b.x, b.y)) props.push({...b});
    const plots = fields.concat(...near.map(s => s.fields));
    const step = 11;
    for (let j = Math.floor(y0 / step); j <= Math.floor((y0 + CHUNK) / step); j++) {
      for (let i = Math.floor(x0 / step); i <= Math.floor((x0 + CHUNK) / step); i++) {
        const x = i * step + Math.floor(random(i, j, 2903) * step);
        const y = j * step + Math.floor(random(i, j, 1305) * step);
        if (!owns(x, y)) continue;
        const shore = shoreline(x, y);
        if (shore < 16) continue;
        const r = random(i, j, 9263);
        const h = elevation(x, y, shore);
        const steep = h > 120 ? Math.hypot(elevation(x + 2, y) - elevation(x - 2, y),
          elevation(x, y + 2) - elevation(x, y - 2)) / 4 : 0;
        if (steep > 1.15 || h > 330) {
          if (steep < 1.6 && r > 0.955) props.push({x, y, asset:"rock", variant:Math.floor(random(i, j, 9853) * 3)});
          continue;
        }
        const {cold} = biome(x, y);
        const cover = canopy(x, y, shore, h, climate);
        const settlement = Math.hypot((x - city.x) / 154, (y - city.y) / 93) < 1 ||
          Math.hypot((x - village.x) / 84, (y - village.y) / 70) < 1 ||
          near.some(s => Math.hypot((x - s.x) / (s.w * 0.85), (y - s.y) / (s.h * 0.85)) < 1);
        const onField = plots.some(field => fractionOnField(x, y, field) !== null);
        if (onField || roadDistance(x, y, segments) < 8) continue;
        const variant = Math.floor(random(i, j, 9853) * 3);
        if (settlement ? r < 0.028 : r < cover * 0.82 + 0.018) {
          props.push({x, y, asset: random(i, j, 5277) < 0.35 + cold * 0.6 ? "pine" : "oak", variant});
        } else if (!settlement && r > 0.986 && (shore < 160 || h > 220)) {
          props.push({x, y, asset:"rock", variant});
        }
      }
    }
    return props.map(prop => ({...prop, z: elevation(prop.x, prop.y)}));
  }

  // Road centre lines inside a chunk, as flat [x, screenY, x, screenY, ...] runs, broken where
  // they cross water.
  function chunkRoads(x0, y0, segments) {
    const out = [];
    const inside = (x, y) => x >= x0 - 4 && x < x0 + CHUNK + 4 && y >= y0 - 4 && y < y0 + CHUNK + 4;
    for (const sg of segments) {
      const steps = Math.ceil(Math.sqrt(sg.length2) / 4);
      let line = null;
      for (let k = 0; k <= steps; k++) {
        const x = sg.ax + sg.dx * k / steps, y = sg.ay + sg.dy * k / steps;
        const shore = inside(x, y) ? shoreline(x, y) : -1;
        if (shore < 6) {
          line = null;
          continue;
        }
        if (!line) {
          line = {kind: sg.kind, points: []};
          out.push(line);
        }
        line.points.push(Math.round(x * 10) / 10, Math.round((y * PITCH - elevation(x, y, shore) * LIFT) * 10) / 10);
      }
    }
    return out.filter(line => line.points.length >= 4);
  }

  function groundY(y, z) {
    return Math.round(y * PITCH - z * LIFT);
  }

  // One 256 x 256 chunk of terrain, painted column by column from north to south so nearer
  // ground covers farther ground. The image is as tall as the chunk's highest point needs.
  // `rows` records which row (plus one) painted each pixel, so the game can tell when terrain
  // is in front of the jet, and props hidden behind nearer slopes are dropped here.
  function terrainChunk(cx, cy) {
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const near = settlementsAround(x0, y0, x0 + CHUNK, y0 + CHUNK);
    const segments = roadSegmentsNear(x0 - 12, y0 - 12, x0 + CHUNK + 12, y0 + CHUNK + 12);
    localFields = fields.concat(...near.map(s => s.fields));
    const stride = CHUNK + 6;
    const columns = CHUNK + 5;
    const shores = new Float32Array(columns * stride);
    const heights = new Float32Array(shores.length);
    let highest = 0;
    // Samples run from 3 left of the chunk to 1 right of it, and 4 above to 1 below it.
    for (let lx = -3; lx <= CHUNK + 1; lx++) {
      for (let ly = -4; ly <= CHUNK + 1; ly++) {
        const index = (lx + 3) * stride + ly + 4;
        const x = x0 + lx, y = y0 + ly;
        const shore = shoreline(x, y);
        shores[index] = shore;
        heights[index] = elevation(x, y, shore);
        if (lx >= 0 && lx < CHUNK && ly >= 0) highest = Math.max(highest, heights[index]);
      }
    }
    const top = Math.floor(y0 * PITCH - highest * LIFT) - 3;
    const height = Math.ceil((y0 + CHUNK) * PITCH) - top + 3;
    const pixels = new Uint32Array(CHUNK * height);
    const rows = new Uint16Array(CHUNK * height);
    const foam = [];
    const waves = [];
    for (let lx = 0; lx < CHUNK; lx++) {
      const x = x0 + lx;
      const column = (lx + 3) * stride + 4;
      let py = groundY(y0, heights[column]);
      for (let ly = 0; ly < CHUNK; ly++) {
        const y = y0 + ly;
        const index = column + ly;
        const shore = shores[index];
        const h = heights[index];
        const next = groundY(y + 1, heights[index + 1]);
        let rgb;
        if (shore < sandBand) {
          rgb = surface(x, y, shore, h);
        } else {
          const gx = (heights[index + stride] - heights[index - stride]) / 2;
          const gy = (heights[index + 1] - heights[index - 1]) / 2;
          const band = Math.floor(h / 20);
          const north = Math.floor(heights[index - 1] / 20), west = Math.floor(heights[index - stride] / 20);
          const crossed = h > 6 && (band !== north || band !== west);
          const major = crossed && (Math.floor(h / 100) !== Math.floor(heights[index - 1] / 100) ||
            Math.floor(h / 100) !== Math.floor(heights[index - stride] / 100));
          rgb = surface(x, y, shore, h, gx, gy, major ? 2 : crossed ? 1 : 0);
        }
        const rgba = 0xff000000 | ((rgb & 255) << 16) | (rgb & 0xff00) | (rgb >> 16);
        for (let row = py; row < next; row++) {
          let color = rgba;
          if (row - py >= 2 && shore > 0) {
            // A tall face: shade it as a cliff by the height at each pixel.
            const face = cliff(x, row, (y * PITCH - row) / LIFT, row - py);
            color = 0xff000000 | ((face & 255) << 16) | (face & 0xff00) | (face >> 16);
          }
          pixels[(row - top) * CHUNK + lx] = color;
          rows[(row - top) * CHUNK + lx] = ly + 1;
        }
        if (shore >= -8 && shore <= 0.45 && random(x, y, 5275) < 0.37) {
          foam.push([x, py, shore, random(x >> 2, y >> 2, 9500)]);
        }
        if (shore < -12 && x % 5 === 0 && y % 7 === 0 && random(x, y, 6783) < 0.10) {
          waves.push([x, py, random(x, y, 4399), shore > -65]);
        }
        py = next;
      }
    }
    // A prop is hidden when a row more than two rows nearer painted over its ground pixel.
    const props = propsInChunk(cx, cy, near, segments).filter(prop => {
      const lx = Math.round(prop.x) - x0, ly = Math.round(prop.y) - y0;
      const row = groundY(prop.y, prop.z) - top;
      if (lx < 0 || lx >= CHUNK || row < 0 || row >= height) return true;
      return rows[row * CHUNK + lx] <= ly + 3;
    });
    localFields = fields;
    return {x:x0, y:y0, top, width:CHUNK, height, highest, pixels, rows, foam, waves, props,
      roads: chunkRoads(x0, y0, segments)};
  }

  // The navigation map is built in 64 x 64 pixel tiles, each map pixel 7.1 units across, with
  // a faint grid every 26 pixels.
  const MAP_STEP = 7.1;
  const MAP_TILE = 64;
  function mapTile(tx, ty) {
    const pixels = new Uint32Array(MAP_TILE * MAP_TILE);
    for (let py = 0; py < MAP_TILE; py++) {
      for (let px = 0; px < MAP_TILE; px++) {
        const gx = tx * MAP_TILE + px, gy = ty * MAP_TILE + py;
        const wx = Math.round(gx * MAP_STEP), wy = Math.round(gy * MAP_STEP);
        const shore = shoreline(wx, wy);
        const h = elevation(wx, wy, shore);
        const {dry, cold} = biome(wx, wy);
        const palette = shore < -80 ? 0x203f55 : shore < -11 ? 0x275469 : shore < 0 ? 0x418789 :
          shore < 14 ? 0xa29e74 : h > SNOW_LINE - cold * 170 ? 0xdfe6ea : h > 300 ? 0x8b8f89 : h > 210 ? 0x7f9a6a :
          cold > 0.6 ? 0x6f8270 : dry > 0.5 ? 0x8a8d5e : h > 70 ? 0x659071 : 0x477461;
        // Light from the northwest, so slopes facing it brighten and the far sides darken.
        const relief = shore > 0 ? clamp((h - elevation(wx - 5, wy - 5)) * -0.9, -26, 22) : 0;
        const grid = ((gx % 26) + 26) % 26 === 0 || ((gy % 26) + 26) % 26 === 0 ? 6 : 0;
        const color = tint(palette, grid + Math.round(relief));
        pixels[py * MAP_TILE + px] = 0xff000000 | ((color & 255) << 16) | (color & 0xff00) | (color >> 16);
      }
    }
    return {pixels};
  }

  function depth(z) {
    return CAMERA / (CAMERA - clamp(z, 0, CEILING));
  }

  function angleDifference(target, current) {
    return Math.atan2(Math.sin(target - current), Math.cos(target - current));
  }

  const start = {x: 164, y: 254, z: 121, heading: -2.98, speed: 105};
  // Clouds ride one steady wind. The cloud field is fixed in a frame that moves with the wind,
  // so clouds never blow away: new ones drift in upwind as others drift out downwind. Each
  // layer splits that frame into cells, and each cell holds at most one cloud.
  const WIND = {x: 4.4, y: 1.9};
  const CLOUD_LAYERS = [
    {name: "low", cell: 150, base: [150, 240], salt: 8123},
    {name: "high", cell: 230, base: [440, 470], salt: 5531}
  ];

  // 0 is clear sky and 1 is overcast. The pattern drifts with the wind like the clouds. The
  // offset puts broken cloud over the start, heavier cloud over Cedar Ridge and clear sky over
  // Harbor City.
  function weather(u, v) {
    return noise(u, v + 1000, 1300, 3307) * 0.68 + noise(u, v + 1000, 460, 7019) * 0.32;
  }

  function cloudsIn(x0, y0, x1, y1, time) {
    const clouds = [];
    const driftX = WIND.x * time, driftY = WIND.y * time;
    for (const layer of CLOUD_LAYERS) {
      const {cell, salt} = layer;
      for (let j = Math.floor((y0 - driftY) / cell); j <= Math.floor((y1 - driftY) / cell); j++) {
        for (let i = Math.floor((x0 - driftX) / cell); i <= Math.floor((x1 - driftX) / cell); i++) {
          const u = (i + 0.12 + 0.76 * random(i, j, salt + 1)) * cell;
          const v = (j + 0.12 + 0.76 * random(i, j, salt + 2)) * cell;
          const roll = random(i, j, salt);
          let kind;
          if (layer.name === "low") {
            const cover = weather(u, v);
            if (roll > smooth(0.28, 0.66, cover) * 0.9) continue;
            const size = cover + (random(i, j, salt + 3) - 0.5) * 0.5;
            kind = size > 0.78 ? "bank" : size > 0.62 ? "tower" : size > 0.48 ? "cumulus" : "puff";
          } else {
            if (roll > smooth(0.45, 0.7, noise(u, v, 900, 4421)) * 0.75) continue;
            kind = "wisp";
          }
          // Low clouds drifting over the mountains ride up over them, so peaks wear cloud caps.
          const x = u + driftX, y = v + driftY;
          let z = mix(layer.base[0], layer.base[1], random(i, j, salt + 5));
          if (layer.name === "low" && mountains(x, y) > 0) z = Math.max(z, elevation(x, y) + 34);
          clouds.push({id: layer.name + i + "," + j, layer: layer.name, kind,
            variant: Math.floor(random(i, j, salt + 4) * 4), x, y, z});
        }
      }
    }
    return clouds;
  }

  root.CoastWorld = {CHUNK, PITCH, LIFT, SEA, TAU, clamp, mix, smooth, random, noise, route,
    roads, fields, city, village, island, coastX, shoreline, elevation, canopy, surface, tint, propsInChunk,
    mountains, ridges, cedarRange, MAX_ELEVATION, authoredWeight, biome, settlementIn, settlementsAround,
    roadSegmentsNear, SETTLE_CELL, mapTile, MAP_STEP, MAP_TILE,
    terrainChunk, groundY, angleDifference, start, CEILING, CAMERA, depth, WIND, CLOUD_LAYERS, weather, cloudsIn};
})(globalThis);

