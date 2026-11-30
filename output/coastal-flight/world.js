
(function (root) {
  "use strict";

  const CHUNK = 256;
  const PITCH = 0.75;
  const LIFT = 0.49;
  const SEA = 0;
  const SEED = 71239;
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

  const roadSegments = roads.flatMap(({kind, points}) => points.slice(1).map(([bx, by], i) => {
    const [ax, ay] = points[i];
    const dx = bx - ax, dy = by - ay;
    return {kind, ax, ay, dx, dy, length2: dx * dx + dy * dy};
  }));

  function roadDistance(x, y) {
    let best = Infinity;
    for (const {ax, ay, dx, dy, length2} of roadSegments) {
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

  function shoreline(x, y) {
    const west = coastX(y) - x;
    const northSouth = 1120 - Math.abs(y + 60);
    const farWest = x + 1170 + 96 * Math.sin(y / 215);
    const mainland = Math.min(west, northSouth, farWest);
    const insular = (1 - Math.hypot((x - island.x) / island.rx, (y - island.y) / island.ry)) * 96;
    const rock = (1 - Math.hypot((x - 357) / 24, (y + 28) / 31)) * 25;
    const shoal = (1 - Math.hypot((x - 162) / 15, (y - 31) / 25)) * 15;
    return Math.max(mainland, insular, rock, shoal) +
      (noise(x, y, 54) - 0.5) * 31 + (noise(x, y, 17, 6412) - 0.5) * 7;
  }

  function elevation(x, y, shore = shoreline(x, y)) {
    if (shore <= 0) return 0;
    const ridge = Math.exp(-(((x + 484) / 277) ** 2 + ((y - 5) / 516) ** 2));
    const hill = Math.exp(-(((x + 786) / 195) ** 2 + ((y + 410) / 289) ** 2));
    const rise = Math.min(shore * 0.15, 22) + smooth(14, 178, shore) *
      (13 + ridge * 73 + hill * 67 + noise(x, y, 144, 1037) * 22 + noise(x, y, 57, 7715) * 8);
    const islandHill = smooth(10, 63, shore) * (20 + 16 * noise(x, y, 118, 1807));
    const height = x > 125 ? islandHill : rise;
    const cityBlend = 1 - smooth(0.57, 1.22, Math.hypot((x - city.x) / city.w, (y - city.y) / city.h));
    const villageBlend = 1 - smooth(0.52, 1.34, Math.hypot((x - village.x) / village.w, (y - village.y) / village.h));
    return mix(mix(height, city.height * smooth(0, 25, shore), cityBlend), village.height, villageBlend);
  }

  function canopy(x, y, shore) {
    const mass = noise(x, y, 119, 4529) * 0.63 + noise(x, y, 58, 4375) * 0.37;
    const belt = Math.exp(-(((x + 365) / 240) ** 2 + ((y - 76) / 346) ** 2));
    return smooth(15, 50, shore) * smooth(0.46, 0.71, mass + belt * 0.26);
  }

  function fractionOnField(x, y, field) {
    const dx = x - field.x, dy = y - field.y;
    const c = Math.cos(field.angle), s = Math.sin(field.angle);
    const u = dx * c + dy * s, v = dy * c - dx * s;
    return Math.abs(u) < field.w / 2 && Math.abs(v) < field.h / 2 ? u : null;
  }

  function surface(x, y, shore = shoreline(x, y), h = elevation(x, y, shore), northwest = elevation(x - 3, y - 4)) {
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
    if (x > -590 && x < -411 && y > -276 && y < -160) {
      for (const field of fields) {
        const u = fractionOnField(x, y, field);
        if (u !== null) {
          const row = Math.floor(u / 2.5);
          return tint(row % 3 === 0 ? 0x9b8e4a : row % 3 === 1 ? 0xb6a55b : 0x889d59, Math.floor((detail - 0.5) * 12));
        }
      }
    }
    const slope = (h - northwest) * 3.3;
    const scrub = canopy(x, y, shore);
    const terrace = h > 24 && h % 11.5 < 1.15 && Math.abs(slope) > 0.6;
    if (h >= 80 && slope < -4.8 && broad < 0.52) {
      ground = 0x81946f;
    } else if (scrub > 0.2) {
      ground = scrub > 0.65 ? 0x2d6749 : 0x3e7c50;
    } else {
      ground = broad > 0.54 ? 0x78a95e : broad < 0.32 ? 0x588e52 : 0x659b58;
    }
    return tint(ground, Math.round((detail - 0.5) * 19 + (grain - 0.48) * 12 -
      clamp(slope * 1.5, -17, 17) - (terrace ? 14 : 0)));
  }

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

  function propsInChunk(cx, cy) {
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const owns = (x, y) => x >= x0 && x < x0 + CHUNK && y >= y0 && y < y0 + CHUNK;
    const props = landmarks.filter(p => owns(p.x, p.y));
    const step = 11;
    for (let j = Math.floor(y0 / step); j <= Math.floor((y0 + CHUNK) / step); j++) {
      for (let i = Math.floor(x0 / step); i <= Math.floor((x0 + CHUNK) / step); i++) {
        const x = i * step + Math.floor(random(i, j, 2903) * step);
        const y = j * step + Math.floor(random(i, j, 1305) * step);
        if (!owns(x, y) || x < -1250 || x > 385 || Math.abs(y + 60) > 1150) continue;
        const shore = shoreline(x, y);
        if (shore < 16) continue;
        const r = random(i, j, 9263);
        const cover = canopy(x, y, shore);
        const settlement = Math.hypot((x - city.x) / 154, (y - city.y) / 93) < 1 ||
          Math.hypot((x - village.x) / 84, (y - village.y) / 70) < 1;
        const onField = fields.some(field => fractionOnField(x, y, field) !== null);
        if (onField || roadDistance(x, y) < 8) continue;
        const variant = Math.floor(random(i, j, 9853) * 3);
        if (settlement ? r < 0.028 : r < cover * 0.82 + 0.018) {
          props.push({x, y, asset: random(i, j, 5277) < 0.35 ? "pine" : "oak", variant});
        } else if (!settlement && r > 0.986 && shore < 160) {
          props.push({x, y, asset:"rock", variant});
        }
      }
    }
    return props.map(prop => ({...prop, z: elevation(prop.x, prop.y)}));
  }

  function groundY(y, z) {
    return Math.round(y * PITCH - z * LIFT);
  }

  function terrainChunk(cx, cy) {
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const top = Math.floor(y0 * PITCH) - 80;
    const height = Math.ceil(CHUNK * PITCH) + 82;
    const pixels = new Uint32Array(CHUNK * height);
    const foam = [];
    const waves = [];
    const stride = CHUNK + 5;
    const shores = new Float32Array((CHUNK + 3) * stride);
    const heights = new Float32Array(shores.length);
    for (let lx = -3; lx < CHUNK; lx++) {
      for (let ly = -4; ly <= CHUNK; ly++) {
        const index = (lx + 3) * stride + ly + 4;
        const x = x0 + lx, y = y0 + ly;
        const shore = shoreline(x, y);
        shores[index] = shore;
        heights[index] = elevation(x, y, shore);
      }
    }
    for (let lx = 0; lx < CHUNK; lx++) {
      const x = x0 + lx;
      const column = (lx + 3) * stride + 4;
      let py = groundY(y0, heights[column]);
      for (let ly = 0; ly < CHUNK; ly++) {
        const y = y0 + ly;
        const index = column + ly;
        const shore = shores[index];
        const next = groundY(y + 1, heights[index + 1]);
        const rgb = surface(x, y, shore, heights[index], heights[index - 3 * stride - 4]);
        const rgba = 0xff000000 | ((rgb & 255) << 16) | (rgb & 0xff00) | (rgb >> 16);
        for (let row = py; row < next; row++) pixels[(row - top) * CHUNK + lx] = rgba;
        if (shore >= -8 && shore <= 0.45 && random(x, y, 5275) < 0.37) {
          foam.push([x, py, shore, random(x >> 2, y >> 2, 9500)]);
        }
        if (shore < -12 && x % 5 === 0 && y % 7 === 0 && random(x, y, 6783) < 0.10) {
          waves.push([x, py, random(x, y, 4399), shore > -65]);
        }
        py = next;
      }
    }
    return {x:x0, top, width:CHUNK, height, pixels, foam, waves, props:propsInChunk(cx,cy)};
  }

  function angleDifference(target, current) {
    return Math.atan2(Math.sin(target - current), Math.cos(target - current));
  }

  const start = {x: 164, y: 254, z: 121, heading: -2.98, speed: 105};
  const cloudStarts = [
    [234, 40, 155, 0], [-136, 296, 190, 1], [-347, 203, 204, 2], [375, 415, 133, 2],
    [112, 117, 150, 2], [325, 235, 96, 0], [-246, -334, 215, 0], [23, -494, 120, 2],
    [-661, -192, 182, 1], [443, -346, 161, 1], [-390, -573, 172, 2], [277, -657, 209, 0],
    [-36, 561, 210, 1], [-608, 557, 169, 0], [-836, 103, 209, 1], [650, 106, 182, 1]
  ];

  root.CoastWorld = {CHUNK, PITCH, LIFT, SEA, TAU, clamp, mix, smooth, random, noise, route,
    roads, fields, city, village, island, coastX, shoreline, elevation, canopy, surface, tint, propsInChunk,
    terrainChunk, groundY, angleDifference, start, cloudStarts};
})(globalThis);

