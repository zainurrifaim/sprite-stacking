
// Kasumi Pass: the ground. Heights come from the mountain's broad shape, with the road cut in
// flat across its width and the banks either side blended back to the hillside. Terrain is
// painted in 256-unit chunks with the same angled projection as Coastal Flight: a point
// (x, y, z) lands on screen at (x, y * PITCH - z * LIFT).
(function (root) {
  "use strict";

  const T = PassTrack;
  const {M, HALF, SHOULDER, clamp, mix, smooth, random, noise} = T;
  const CHUNK = 256;
  const PITCH = 0.75;
  const LIFT = 0.49;
  const EDGE = HALF + SHOULDER;
  const SUN = (() => {
    const x = -0.43, y = -0.58, z = 0.85, n = Math.hypot(x, y, z);
    return [x / n, y / n, z / n];
  })();
  const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(n => n / 16);
  // Chunks find the road on a grid this coarse, then refine each sample near those hits. The
  // banks stop this far inside the road's reach, so a point the coarse grid misses is never on one.
  const COARSE = 8;
  const SPAN = 5;

  function tint(rgb, amount) {
    return (clamp((rgb >> 16) + amount, 0, 255) << 16) |
      (clamp(((rgb >> 8) & 255) + amount, 0, 255) << 8) |
      clamp((rgb & 255) + amount, 0, 255);
  }

  function groundY(y, z) {
    return Math.round(y * PITCH - z * LIFT);
  }

  // Everything about one ground point. `bank` is 0 at the road edge and 1 where the hillside
  // takes over; `cut` is +1 where the road is cut into the hill and -1 where it is built up.
  const info = {h: 0, base: 0, d: Infinity, side: 0, s: -1, roadZ: 0, bank: 1, cut: 0};
  function sample(x, y, out = info) {
    return shape(x, y, T.nearest(x, y), out);
  }

  // The ground at a point, given the nearest road point r (or null when the road is out of reach).
  function shape(x, y, r, out) {
    const base = T.mountain(x / M, y / M) * M;
    out.base = base;
    out.h = base;
    out.d = Infinity;
    out.s = -1;
    out.bank = 1;
    out.cut = 0;
    if (!r) return out;
    out.d = r.d;
    out.side = r.side;
    out.s = r.s;
    out.roadZ = r.z;
    if (r.d <= EDGE) {
      out.h = r.z;
      out.bank = 0;
      return out;
    }
    const diff = base - r.z;
    out.cut = Math.sign(diff);
    // Cuts stand steeper than fills. The bank always fits inside the road's reach.
    const width = Math.min(T.REACH - EDGE - COARSE, Math.max(1.4 * M, Math.abs(diff) * (diff > 0 ? 0.75 : 1.1)));
    const t = smooth(EDGE, EDGE + width, r.d);
    out.bank = t;
    out.h = mix(r.z, base, t);
    return out;
  }

  function heightAt(x, y) {
    return sample(x, y).h;
  }

  // Road surface colour from the lateral offset (+ right of travel) and the distance along it.
  function roadColor(x, y, side, s, grain, detail) {
    const a = Math.abs(side);
    // Start and finish: a checkered band 1.5 m deep across the road.
    for (const mark of [T.START_INDEX, T.FINISH_INDEX]) {
      const along = s - mark;
      if (along > -0.75 && along < 0.75 && a < HALF) {
        const check = (Math.floor((side + HALF) / (0.6 * M)) + Math.floor((along + 0.75) / 0.75)) & 1;
        return check ? 0xf0efe8 : 0x2a2b2e;
      }
    }
    if (a > HALF) {
      // Concrete shoulder with expansion joints every 2 m and a drain lip at the outer edge.
      const joint = (s % 2) < 0.09 ? -16 : 0;
      const lip = a > EDGE - 0.22 * M ? -22 : 0;
      return tint(0xa6a597, Math.round((grain - 0.5) * 10 + joint + lip));
    }
    if (a > HALF - 0.32 * M && a < HALF - 0.14 * M) return tint(0xe9e6da, Math.round((grain - 0.5) * 8));
    if (a < 0.08 * M + 0.5) return tint(0xe0ac3a, Math.round((grain - 0.5) * 10));
    // Asphalt: speckled aggregate, patched repairs, and darker worn bands where tyres run.
    const lane = Math.abs(a - HALF / 2);
    const worn = lane > 0.55 * M && lane < 1.15 * M ? -7 : 0;
    const patch = noise(x, y, 7 * M, 6131) > 0.74 ? -9 : 0;
    const speck = grain > 0.93 ? 14 : grain < 0.05 ? -12 : 0;
    return tint(0x5a5d62, Math.round((detail - 0.5) * 10 + worn + patch + speck));
  }

  // Ground colour away from the road surface. gx, gy are the height gradient (units per unit).
  function groundColor(x, y, p, gx, gy) {
    const grain = random(x, y, 3253);
    const detail = noise(x, y, 11, 3257);
    const broad = noise(x, y, 90, 13994);
    const steep = Math.hypot(gx, gy);
    const lit = (-gx * SUN[0] - gy * SUN[1] + SUN[2]) / Math.sqrt(gx * gx + gy * gy + 1);
    const turn = lit - SUN[2];
    const shade = clamp(turn > 0 ? turn * 120 : turn * 70, -40, 26);
    const dither = BAYER4[(x & 3) + 4 * (y & 3)];
    let ground;
    if (p.bank < 1 && p.cut > 0 && steep > 0.55) {
      // A cut bank faced with shotcrete, panelled on a 2.5 m grid, with moss in the seams.
      const u = Math.floor(x / (2.5 * M)), v = Math.floor((p.h) / (2.5 * M));
      const seam = (x % (2.5 * M) < 1.2) || (((p.h % (2.5 * M)) + 2.5 * M) % (2.5 * M) < 1.2);
      const moss = noise(x, p.h, 3 * M, 4127) > 0.68;
      ground = seam ? 0x6b7568 : moss ? 0x7c8f66 : (u + v) & 1 ? 0x9aa093 : 0x939a8d;
    } else if (p.bank < 1) {
      // Fresh banks: rough grass with tufts of pampas.
      const tuft = noise(x, y, 4, 3271);
      ground = tuft > 0.78 && grain > 0.35 ? 0xa3a066 : broad > 0.5 ? 0x7c9851 : 0x71904b;
    } else if (steep > 1.25 + dither * 0.3) {
      ground = broad > 0.5 ? 0x7c7a6e : 0x6f7066;
    } else {
      // Forest floor under cedar, opening into grassy clearings.
      const clearing = noise(x, y, 26 * M, 4421);
      if (clearing > 0.7 + dither * 0.06) ground = broad > 0.5 ? 0x6f9649 : 0x648b43;
      else ground = detail > 0.55 ? 0x355235 : broad > 0.55 ? 0x3d5b37 : 0x2f4a31;
    }
    return tint(ground, Math.round((detail - 0.5) * 14 + (grain - 0.5) * 9 + shade));
  }

  // The steep face below a row that the projection stretches over several pixels.
  function faceColor(x, row, p, fall) {
    const grain = random(x, row, 7411);
    if (p.cut > 0 && p.bank < 1) {
      const seam = x % (2.5 * M) < 1.2 || fall % 8 === 7;
      return tint(seam ? 0x5f685d : 0x868d81, Math.round((grain - 0.5) * 8 - Math.min(fall * 0.6, 18)));
    }
    const strata = (row + noise(x, row, 9, 4139) * 3) % 7 < 1.1 ? -10 : 0;
    return tint(0x6d6556, Math.round((grain - 0.5) * 12 + strata - Math.min(fall * 0.6, 18)));
  }

  // Trees and rocks for one chunk. A tree is left out where it would stand on the road or its
  // banks, or where its crown would cover the road on screen.
  const TREE_HEIGHT = 96;
  function propsInChunk(x0, y0) {
    const props = [];
    const step = 26;
    const p = {};
    const clear = (x, y) => {
      const r = T.nearest(x, y);
      return !r || r.d > EDGE + 0.8 * M;
    };
    for (let j = Math.floor(y0 / step); j < Math.ceil((y0 + CHUNK) / step); j++) {
      for (let i = Math.floor(x0 / step); i < Math.ceil((x0 + CHUNK) / step); i++) {
        const x = i * step + Math.floor(random(i, j, 2903) * step);
        const y = j * step + Math.floor(random(i, j, 1305) * step);
        if (x < x0 || x >= x0 + CHUNK || y < y0 || y >= y0 + CHUNK) continue;
        sample(x, y, p);
        if (p.bank < 1 || p.d < EDGE + 2.2 * M) continue;
        const r = random(i, j, 9263);
        const clearing = noise(x, y, 26 * M, 4421);
        const density = clearing > 0.7 ? 0.08 : 0.82;
        const variant = Math.floor(random(i, j, 9853) * 4);
        if (r > density) {
          if (r > 0.975) props.push({x, y, z: p.h, asset: "rock", variant: variant % 3});
          continue;
        }
        const reach = TREE_HEIGHT * LIFT / PITCH;
        let ok = true;
        for (const f of [0.3, 0.65, 1]) {
          for (const dx of [-13, 0, 13]) {
            if (!clear(x + dx, y - f * reach)) { ok = false; break; }
          }
          if (!ok) break;
        }
        if (!ok) continue;
        const maple = random(i, j, 5277) < 0.2 + noise(x, y, 40 * M, 5281) * 0.25;
        props.push({x, y, z: p.h, asset: maple ? "maple" : "cedar", variant});
      }
    }
    return props;
  }

  // One chunk, painted column by column from north to south so nearer ground covers farther
  // ground. The image spans from its highest point to its lowest.
  function terrainChunk(cx, cy) {
    const x0 = cx * CHUNK, y0 = cy * CHUNK;
    const stride = CHUNK + 6;
    const columns = CHUNK + 5;
    const n = columns * stride;
    const heights = new Float32Array(n);
    const banks = new Float32Array(n);
    const cuts = new Int8Array(n);
    const ds = new Float32Array(n);
    const sides = new Float32Array(n);
    const ss = new Float32Array(n);
    let highest = -Infinity, lowest = Infinity;
    const p = {};
    // The nearest road segment on a coarse grid covering the sample area, -1 where out of reach.
    const gx0 = Math.floor((x0 - 3) / COARSE), gy0 = Math.floor((y0 - 4) / COARSE);
    const gw = Math.floor((x0 + CHUNK + 1) / COARSE) - gx0 + 2;
    const gh = Math.floor((y0 + CHUNK + 1) / COARSE) - gy0 + 2;
    const hint = new Int32Array(gw * gh);
    for (let j = 0; j < gh; j++) {
      for (let i = 0; i < gw; i++) {
        const r = T.nearest((gx0 + i) * COARSE, (gy0 + j) * COARSE);
        hint[j * gw + i] = r ? r.i : -1;
      }
    }
    // Samples run from 3 left of the chunk to 1 right of it, and 4 above to 1 below it.
    for (let lx = -3; lx <= CHUNK + 1; lx++) {
      const gi = Math.floor((x0 + lx) / COARSE) - gx0;
      for (let ly = -4; ly <= CHUNK + 1; ly++) {
        const index = (lx + 3) * stride + ly + 4;
        const gj = Math.floor((y0 + ly) / COARSE) - gy0;
        const k = gj * gw + gi;
        const h0 = hint[k], h1 = hint[k + 1], h2 = hint[k + gw], h3 = hint[k + gw + 1];
        const r = h0 < 0 && h1 < 0 && h2 < 0 && h3 < 0 ? null :
          T.nearestHinted(x0 + lx, y0 + ly, h0, h1, h2, h3, SPAN);
        shape(x0 + lx, y0 + ly, r, p);
        heights[index] = p.h;
        banks[index] = p.bank;
        cuts[index] = p.cut;
        ds[index] = p.d;
        sides[index] = p.side;
        ss[index] = p.s;
        if (lx >= 0 && lx < CHUNK && ly >= 0) {
          highest = Math.max(highest, p.h);
          if (ly <= CHUNK) lowest = Math.min(lowest, p.h);
        }
      }
    }
    const top = Math.floor(y0 * PITCH - highest * LIFT) - 3;
    const bottom = Math.ceil((y0 + CHUNK) * PITCH - lowest * LIFT) + 3;
    const height = bottom - top;
    const pixels = new Uint32Array(CHUNK * height);
    const q = {};
    for (let lx = 0; lx < CHUNK; lx++) {
      const x = x0 + lx;
      const column = (lx + 3) * stride + 4;
      let py = groundY(y0, heights[column]);
      for (let ly = 0; ly < CHUNK; ly++) {
        const y = y0 + ly;
        const index = column + ly;
        const h = heights[index];
        const next = groundY(y + 1, heights[index + 1]);
        q.h = h; q.bank = banks[index]; q.cut = cuts[index];
        let rgb;
        if (ds[index] <= EDGE) {
          rgb = roadColor(x, y, sides[index], ss[index], random(x, y, 3253), noise(x, y, 9, 3259));
        } else {
          const gx = (heights[index + stride] - heights[index - stride]) / 2;
          const gy = (heights[index + 1] - heights[index - 1]) / 2;
          rgb = groundColor(x, y, q, gx, gy);
          // Soft contact shadow along the foot of a cut bank.
          if (q.cut > 0 && q.bank < 0.18) rgb = tint(rgb, -14);
        }
        const rgba = 0xff000000 | ((rgb & 255) << 16) | (rgb & 0xff00) | (rgb >> 16);
        for (let row = py; row < next; row++) {
          let color = rgba;
          if (row - py >= 2 && ds[index] > EDGE) {
            const face = faceColor(x, row, q, row - py);
            color = 0xff000000 | ((face & 255) << 16) | (face & 0xff00) | (face >> 16);
          }
          const at = (row - top) * CHUNK + lx;
          if (at >= 0 && at < pixels.length) pixels[at] = color;
        }
        py = next;
      }
    }
    return {x: x0, y: y0, top, width: CHUNK, height, highest, lowest, pixels, props: propsInChunk(x0, y0)};
  }

  // What stops the car at each edge of the road. For every metre of road and each side the
  // code is OPEN (a verge you can run onto), RAIL or WALL.
  //  - Guardrails run along any edge where the ground falls away more than 1.2 m within 3 m of
  //    the shoulder, and always round the outside of hairpins. They stand mid-shoulder.
  //  - Walls are cut banks that rise more than 0.7 m within 1.5 m of the shoulder; the car
  //    meets them at the foot of the bank.
  // Runs shorter than 10 m are dropped and gaps up to 4 m bridged, so barriers read as built
  // things rather than noise. Guardrail pieces for drawing are 2 m long.
  const OPEN = 0, RAIL = 1, WALL = 2;
  const RAIL_OFFSET = HALF + SHOULDER * 0.5;
  const WALL_OFFSET = EDGE + 0.15 * M;
  let barrierCache = null;

  function tidy(want) {
    for (let k = 1; k < want.length - 1; k++) {
      if (want[k]) continue;
      let b = k + 1;
      while (b < want.length && !want[b] && b - k < 2) b++;
      if (want[k - 1] && b < want.length && want[b]) for (let m = k; m < b; m++) want[m] = true;
    }
    let runStart = -1;
    for (let k = 0; k <= want.length; k++) {
      if (k < want.length && want[k]) {
        if (runStart < 0) runStart = k;
        continue;
      }
      if (runStart >= 0 && k - runStart < 5) for (let m = runStart; m < k; m++) want[m] = false;
      runStart = -1;
    }
    return want;
  }

  function barriers() {
    if (barrierCache) return barrierCache;
    const pieces = [];
    const codes = {"-1": new Uint8Array(T.COUNT), "1": new Uint8Array(T.COUNT)};
    const drop = EDGE + 3 * M, foot = EDGE + 1.5 * M;
    const outside = new Map();
    for (const c of T.corners) {
      if (c.tag !== "hairpin") continue;
      for (let i = c.start - 12; i <= c.end + 12; i++) outside.set(i, -c.sign);
    }
    for (const sideSign of [-1, 1]) {
      const rail = [], wall = [];
      for (let i = 0; i < T.COUNT - 2; i += 2) {
        // Right of travel is (-sin, cos); sideSign +1 picks the right.
        const rx = -Math.sin(T.hs[i]) * sideSign, ry = Math.cos(T.hs[i]) * sideSign;
        const low = heightAt(T.xs[i] + rx * drop, T.ys[i] + ry * drop);
        const high = heightAt(T.xs[i] + rx * foot, T.ys[i] + ry * foot);
        const isRail = low < T.zs[i] - 1.2 * M || outside.get(i) === sideSign;
        rail.push(isRail);
        wall.push(!isRail && high > T.zs[i] + 0.7 * M);
      }
      tidy(rail);
      tidy(wall);
      const code = codes[sideSign];
      for (let k = 0; k < rail.length; k++) {
        const value = rail[k] ? RAIL : wall[k] ? WALL : OPEN;
        code[k * 2] = code[Math.min(T.COUNT - 1, k * 2 + 1)] = value;
      }
      const want = rail;
      let runStart = -1;
      for (let k = 0; k <= want.length; k++) {
        if (k < want.length && want[k]) {
          if (runStart < 0) runStart = k;
          continue;
        }
        if (runStart >= 0) {
          for (let m = runStart; m < k; m++) {
            const i = m * 2, j = Math.min(T.COUNT - 1, i + 2);
            const point = idx => ({
              x: T.xs[idx] - Math.sin(T.hs[idx]) * sideSign * RAIL_OFFSET,
              y: T.ys[idx] + Math.cos(T.hs[idx]) * sideSign * RAIL_OFFSET,
              z: T.zs[idx]
            });
            const a = point(i), b = point(j);
            pieces.push({x0: a.x, y0: a.y, z0: a.z, x1: b.x, y1: b.y, z1: b.z,
              x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, post: m % 2 === 0, end: m === runStart || m === k - 1,
              side: sideSign, s: i});
          }
        }
        runStart = -1;
      }
    }
    barrierCache = {pieces, codes};
    return barrierCache;
  }

  // Streetlights: on the outside of every hairpin, at the start and the finish, and about every
  // 130 m elsewhere on alternating sides. Each pole stands just clear of whatever barrier that
  // side has, with an arm reaching 1.8 m out over the road and a sodium lamp 7.5 m up.
  const LAMP_HEIGHT = 7.5 * M;
  let lampCache = null;
  function lamps() {
    if (lampCache) return lampCache;
    const wanted = [];
    for (const c of T.corners) if (c.tag === "hairpin") wanted.push([Math.round((c.start + c.end) / 2), -c.sign]);
    wanted.push([T.START_INDEX + 6, -1], [T.START_INDEX + 6, 1], [T.FINISH_INDEX - 4, 1], [T.FINISH_INDEX - 4, -1]);
    let side = 1;
    for (let i = T.START_INDEX + 70; i < T.FINISH_INDEX - 40; i += 130) {
      if (wanted.some(([j]) => Math.abs(j - i) < 50)) continue;
      wanted.push([i, side]);
      side = -side;
    }
    const {codes} = barriers();
    lampCache = wanted.map(([i, sideSign]) => {
      const code = codes[sideSign][i];
      const offset = code === RAIL ? RAIL_OFFSET + 0.35 * M : code === WALL ? WALL_OFFSET + 0.2 * M : EDGE + 0.6 * M;
      const rx = -Math.sin(T.hs[i]) * sideSign, ry = Math.cos(T.hs[i]) * sideSign;
      const x = T.xs[i] + rx * offset, y = T.ys[i] + ry * offset;
      const z = code === RAIL ? T.zs[i] : heightAt(x, y);
      const reach = offset - 1.8 * M;
      return {x, y, z, s: i, side: sideSign,
        hx: T.xs[i] + rx * reach, hy: T.ys[i] + ry * reach, hz: z + LAMP_HEIGHT, groundZ: T.zs[i]};
    });
    return lampCache;
  }

  // The barrier code on one side (+1 right, -1 left) at fractional road sample s.
  function barrierAt(s, sideSign) {
    const {codes} = barriers();
    return codes[sideSign][clamp(Math.round(s), 0, T.COUNT - 1)];
  }

  root.PassWorld = {CHUNK, PITCH, LIFT, EDGE, SUN, OPEN, RAIL, WALL, RAIL_OFFSET, WALL_OFFSET,
    LAMP_HEIGHT, tint, groundY, sample, heightAt, terrainChunk, barriers, barrierAt, lamps};
})(globalThis);
