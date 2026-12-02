
// Kasumi Pass: atmosphere. Skid marks, tyre smoke, streetlights, night lighting and mist.
//
// - Skid marks are stamped straight into the terrain tile images, so they cost nothing to draw
//   and stay on the road. A record of them is kept so a tile that is rebuilt gets them back.
// - Night is a lightmap: moonlit ambient plus headlight beams, streetlight pools and tail-light
//   spill, added together at half resolution, then multiplied over the finished scene. Lamps,
//   lights and sparks then glow on top.
// - Mist is two layers of tiling fog drifting on the wind, locked to the ground with a little
//   parallax, and thicker lower down the mountain.
(function (root) {
  "use strict";

  const T = PassTrack;
  const W = PassWorld;
  const A = PassAssets;
  const {M, clamp, mix, smooth} = T;
  const CHUNK = W.CHUNK;

  // ---- Skid marks -----------------------------------------------------------------------------

  const MARK_LIMIT = 9000;
  const WHEELS = [[-1.3, 0.68, "rear"], [-1.3, -0.68, "rear"], [1.1, 0.68, "front"], [1.1, -0.68, "front"]];

  function createSkids(tiles) {
    const marks = [];
    const last = WHEELS.map(() => null);

    function wheelPoint(car, a, b) {
      const fx = Math.cos(car.heading), fy = Math.sin(car.heading);
      return {x: car.x + (fx * a - fy * b) * M, y: car.y + (fy * a + fx * b) * M, z: car.z};
    }

    // Draw one mark into whichever loaded tiles own its ends.
    function stamp(mark) {
      const ids = new Set([
        Math.floor(mark.x0 / CHUNK) + "," + Math.floor(mark.y0 / CHUNK),
        Math.floor(mark.x1 / CHUNK) + "," + Math.floor(mark.y1 / CHUNK)]);
      for (const id of ids) {
        const tile = tiles.get(id);
        if (tile) stampInto(tile, mark);
      }
    }

    function stampInto(tile, mark) {
      const c = tile.ctx || (tile.ctx = tile.image.getContext("2d"));
      const ax = mark.x0 - tile.x, ay = W.groundY(mark.y0, mark.z0) - tile.top;
      const bx = mark.x1 - tile.x, by = W.groundY(mark.y1, mark.z1) - tile.top;
      const n = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay))));
      c.fillStyle = mark.color;
      for (let k = 0; k < n; k++) {
        c.fillRect(Math.round(mix(ax, bx, k / n)), Math.round(mix(ay, by, k / n)), 2, 2);
      }
    }

    // Lay rubber from each wheel that is scrubbing, in short segments.
    function update(car) {
      WHEELS.forEach(([a, b, axle], i) => {
        const strength = axle === "rear" ? car.skidRear : car.skidFront;
        const p = wheelPoint(car, a, b);
        if (strength < 0.12 || car.speed < 1) {
          last[i] = null;
          return;
        }
        const prev = last[i];
        if (!prev) {
          last[i] = p;
          return;
        }
        if (Math.hypot(p.x - prev.x, p.y - prev.y) < 4) return;
        const grass = car.surface === "grass";
        const alpha = grass ? 0.1 + strength * 0.2 : 0.06 + strength * 0.16;
        const mark = {x0: prev.x, y0: prev.y, z0: prev.z, x1: p.x, y1: p.y, z1: p.z,
          color: grass ? `rgba(70,52,30,${alpha.toFixed(3)})` : `rgba(16,16,18,${alpha.toFixed(3)})`};
        marks.push(mark);
        if (marks.length > MARK_LIMIT) marks.splice(0, marks.length - MARK_LIMIT);
        stamp(mark);
        last[i] = p;
      });
    }

    // A newly built tile gets back the marks that fall on it.
    function restore(tile) {
      const x0 = tile.x, x1 = tile.x + CHUNK, y0 = tile.y, y1 = tile.y + CHUNK;
      for (const m of marks) {
        if ((m.x0 >= x0 && m.x0 < x1 && m.y0 >= y0 && m.y0 < y1) ||
          (m.x1 >= x0 && m.x1 < x1 && m.y1 >= y0 && m.y1 < y1)) stampInto(tile, m);
      }
    }

    function breakChains() {
      last.fill(null);
    }

    return {update, restore, breakChains, wheelPoint, count: () => marks.length};
  }

  // ---- Tyre smoke ----------------------------------------------------------------------------

  function createSmoke() {
    const puffs = [];
    let credit = 0;

    function emit(car, dt, wheelPoint) {
      const strength = Math.max(car.skidRear, car.skidFront * 0.5);
      if (strength < 0.3 || car.speed < 2) { credit = 0; return; }
      credit += dt * (strength - 0.2) * 70;
      const grass = car.surface === "grass";
      while (credit >= 1) {
        credit -= 1;
        const front = car.skidFront > car.skidRear && Math.random() < 0.5;
        const p = wheelPoint(car, front ? 1.1 : -1.3, (Math.random() < 0.5 ? -1 : 1) * 0.7);
        puffs.push({
          x: p.x + (Math.random() - 0.5) * 6, y: p.y + (Math.random() - 0.5) * 6, z: p.z, h: 0.3 * M,
          vx: car.vx * M * 0.18 + (Math.random() - 0.5) * 1.5 * M,
          vy: car.vy * M * 0.18 + (Math.random() - 0.5) * 1.5 * M,
          life: 0, max: 1.3 + Math.random() * 1.1, size: 2 + Math.random() * 2,
          color: grass ? "#b9a782" : Math.random() < 0.5 ? "#eceae4" : "#dcdad6",
        });
      }
      if (puffs.length > 320) puffs.splice(0, puffs.length - 320);
    }

    function update(dt) {
      for (let k = puffs.length - 1; k >= 0; k--) {
        const p = puffs[k];
        p.life += dt;
        if (p.life >= p.max) { puffs.splice(k, 1); continue; }
        p.vx *= Math.exp(-1.6 * dt);
        p.vy *= Math.exp(-1.6 * dt);
        // A light breeze from the west-northwest, as in the rest of the repository.
        p.x += (p.vx + 0.6 * M) * dt;
        p.y += (p.vy + 0.25 * M) * dt;
        p.h += 0.9 * M * dt;
      }
    }

    function draw(ctx) {
      for (const p of puffs) {
        const t = p.life / p.max;
        const r = p.size + t * 13;
        ctx.globalAlpha = 0.3 * Math.pow(1 - t, 1.3);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(Math.round(p.x), W.groundY(p.y, p.z + p.h), r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    return {emit, update, draw, clear: () => { puffs.length = 0; }, count: () => puffs.length};
  }

  // ---- Streetlights ------------------------------------------------------------------------------

  // A pole, its arm out over the road, and the lamp head; lit at night.
  function drawLamp(ctx, lamp, night) {
    const bx = Math.round(lamp.x), by = W.groundY(lamp.y, lamp.z);
    const ty = W.groundY(lamp.y, lamp.hz);
    const hx = Math.round(lamp.hx), hy = W.groundY(lamp.hy, lamp.hz);
    ctx.fillStyle = "#2d3336";
    ctx.fillRect(bx, ty, 2, by - ty);
    ctx.fillStyle = "#6f777a";
    ctx.fillRect(bx, ty, 1, by - ty);
    // The arm, stepped as pixels from the top of the pole to the head.
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(hx - bx), Math.abs(hy - ty))));
    ctx.fillStyle = "#3a4245";
    for (let k = 0; k <= n; k++) ctx.fillRect(Math.round(mix(bx, hx, k / n)), Math.round(mix(ty, hy, k / n)), 1, 1);
    ctx.fillStyle = "#24292b";
    ctx.fillRect(hx - 3, hy - 1, 6, 2);
    ctx.fillStyle = night ? "#ffd9a0" : "#c9cfc9";
    ctx.fillRect(hx - 2, hy + 1, 4, 1);
  }

  // ---- Night -----------------------------------------------------------------------------------

  const AMBIENT = "#29334f";
  const HAZE = 0.17;
  const BEAM = [[0, "rgba(255,246,222,0.98)"], [0.35, "rgba(255,240,210,0.7)"], [1, "rgba(255,232,196,0)"]];
  const SODIUM = [[0, "rgba(255,186,108,1)"], [0.3, "rgba(255,166,84,0.8)"], [0.7, "rgba(240,140,70,0.3)"], [1, "rgba(230,130,60,0)"]];

  function gradient(c, x, y, r, stops) {
    const g = c.createRadialGradient(x, y, 0, x, y, Math.max(1, r));
    for (const [at, color] of stops) g.addColorStop(at, color);
    return g;
  }

  // Pre-rendered soft glows, drawn additively and scaled.
  const glowCache = new Map();
  function glow(color) {
    if (glowCache.has(color)) return glowCache.get(color);
    const size = 64;
    const node = A.canvas(size, size);
    const c = node.getContext("2d");
    const g = c.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, color);
    g.addColorStop(0.25, color.replace(/[\d.]+\)$/, m => (parseFloat(m) * 0.55).toFixed(2) + ")"));
    g.addColorStop(1, color.replace(/[\d.]+\)$/, "0)"));
    c.fillStyle = g;
    c.fillRect(0, 0, size, size);
    glowCache.set(color, node);
    return node;
  }

  function drawGlow(ctx, x, y, radius, color) {
    ctx.drawImage(glow(color), Math.round(x - radius), Math.round(y - radius), radius * 2, radius * 2);
  }

  function createNight() {
    let map = null, lc = null, lights = null, gc = null;

    // The AE86's two pop-up lamps throw beams 38 m down the road, following the ground.
    function beams(c, car, strength) {
      const fx = Math.cos(car.heading), fy = Math.sin(car.heading);
      for (const side of [-0.55, 0.55]) {
        const lx = car.x + (fx * 2 - fy * side) * M, ly = car.y + (fy * 2 + fx * side) * M;
        const left = [], right = [];
        for (let d = 0; d <= 38; d += 6) {
          const spread = 0.5 + d * 0.27;
          for (const [list, s] of [[left, -1], [right, 1]]) {
            const x = lx + (fx * d - fy * spread * s) * M, y = ly + (fy * d + fx * spread * s) * M;
            list.push([x, W.groundY(y, W.heightAt(x, y))]);
          }
        }
        const ox = lx, oy = W.groundY(ly, car.z);
        const far = left[left.length - 1];
        const reach = Math.hypot(far[0] - ox, far[1] - oy);
        c.globalAlpha = strength;
        c.fillStyle = gradient(c, ox, oy, reach, BEAM);
        c.beginPath();
        c.moveTo(ox, oy);
        for (const [x, y] of left) c.lineTo(x, y);
        for (let k = right.length - 1; k >= 0; k--) c.lineTo(right[k][0], right[k][1]);
        c.closePath();
        c.fill();
      }
      // Spill round the car itself, and the red of the tail lights on the road behind.
      const cy = W.groundY(car.y, car.z);
      c.globalAlpha = strength * 0.5;
      c.fillStyle = gradient(c, car.x, cy, 4 * M, [[0, "rgba(190,200,230,0.8)"], [1, "rgba(190,200,230,0)"]]);
      c.fillRect(car.x - 4 * M, cy - 4 * M, 8 * M, 8 * M);
      const rx = car.x - fx * 3 * M, ry = W.groundY(car.y - fy * 3 * M, car.z);
      c.fillStyle = gradient(c, rx, ry, 3.2 * M, [[0, "rgba(255,50,36,0.55)"], [1, "rgba(255,50,36,0)"]]);
      c.fillRect(rx - 3.2 * M, ry - 3.2 * M, 6.4 * M, 6.4 * M);
      c.globalAlpha = 1;
    }

    function pool(c, lamp) {
      const x = lamp.hx, y = W.groundY(lamp.hy, lamp.groundZ), r = 14 * M;
      c.save();
      c.translate(x, y);
      c.scale(1, W.PITCH);
      c.fillStyle = gradient(c, 0, 0, r, SODIUM);
      c.fillRect(-r, -r, r * 2, r * 2);
      c.restore();
    }

    // Build this frame's lights, multiply ambient plus lights over the scene, then add a little
    // of the lights back on top as haze, so beams and pools read as light, not as daylight
    // patches (the scene can only be multiplied back to its daytime colours).
    function apply(ctx, view) {
      const w = Math.ceil(view.width / 2), h = Math.ceil(view.height / 2);
      if (!map || map.width !== w || map.height !== h) {
        map = A.canvas(w, h);
        lc = map.getContext("2d");
        lights = A.canvas(w, h);
        gc = lights.getContext("2d");
      }
      gc.globalCompositeOperation = "source-over";
      gc.setTransform(1, 0, 0, 1, 0, 0);
      gc.clearRect(0, 0, w, h);
      gc.setTransform(0.5, 0, 0, 0.5, view.ox * 0.5, view.oy * 0.5);
      gc.globalCompositeOperation = "lighter";
      for (const lamp of view.lamps) pool(gc, lamp);
      if (view.ghost) beams(gc, view.ghost, 0.3);
      if (view.rival) beams(gc, view.rival, 0.85);
      if (view.car) beams(gc, view.car, 1);

      lc.globalCompositeOperation = "source-over";
      lc.fillStyle = AMBIENT;
      lc.fillRect(0, 0, w, h);
      lc.globalCompositeOperation = "lighter";
      lc.drawImage(lights, 0, 0);

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.globalCompositeOperation = "multiply";
      ctx.drawImage(map, 0, 0, view.width, view.height);
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = HAZE;
      ctx.drawImage(lights, 0, 0, view.width, view.height);
      ctx.restore();
    }

    // Lights that glow on top of the darkness: lamp heads, the car's lamps, the ghost's.
    function glows(ctx, view) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (const lamp of view.lamps) {
        const x = lamp.hx, y = W.groundY(lamp.hy, lamp.hz) + 1;
        drawGlow(ctx, x, y, 16, "rgba(255,190,110,0.55)");
        drawGlow(ctx, x, y, 4, "rgba(255,236,190,0.95)");
      }
      for (const [who, strength] of [[view.car, 1], [view.rival, 1], [view.ghost, 0.4]]) {
        if (!who) continue;
        const fx = Math.cos(who.heading), fy = Math.sin(who.heading);
        const point = (a, b, up) => [who.x + (fx * a - fy * b) * M,
          W.groundY(who.y + (fy * a + fx * b) * M, who.z + up * M)];
        const braking = who === view.car ? view.braking : who === view.rival ? view.rivalBraking : false;
        for (const b of [-0.6, 0.6]) {
          const [tx, ty] = point(-2.05, b, 0.75);
          drawGlow(ctx, tx, ty, braking ? 9 : 5, `rgba(255,46,30,${(braking ? 0.95 : 0.7) * strength})`);
          const [hx, hy] = point(1.95, b * 0.92, 0.85);
          drawGlow(ctx, hx, hy, 6, `rgba(255,244,214,${0.9 * strength})`);
        }
      }
      ctx.restore();
    }

    return {apply, glows, lightmap: () => map};
  }

  // ---- Mist ------------------------------------------------------------------------------------

  // A 256-pixel tiling fog texture from wrapped value noise, white with soft alpha.
  function fogTexture(seed) {
    const size = 256;
    const node = A.canvas(size, size);
    const c = node.getContext("2d");
    const image = c.createImageData(size, size);
    const lattice = (x, y, cells) => T.random(((x % cells) + cells) % cells, ((y % cells) + cells) % cells, seed + cells);
    const value = (x, y, cells) => {
      const fx = x / size * cells, fy = y / size * cells;
      const ix = Math.floor(fx), iy = Math.floor(fy), u = fx - ix, v = fy - iy;
      const su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
      return mix(mix(lattice(ix, iy, cells), lattice(ix + 1, iy, cells), su),
        mix(lattice(ix, iy + 1, cells), lattice(ix + 1, iy + 1, cells), su), sv);
    };
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const n = value(x, y, 3) * 0.55 + value(x, y, 6) * 0.28 + value(x, y, 12) * 0.17;
        const a = smooth(0.38, 0.78, n);
        const i = (y * size + x) * 4;
        image.data[i] = 232; image.data[i + 1] = 237; image.data[i + 2] = 242;
        image.data[i + 3] = Math.round(a * 235);
      }
    }
    c.putImageData(image, 0, 0);
    return node;
  }

  function createMist() {
    let layers = null;
    function ensure(ctx) {
      if (layers) return;
      layers = [
        {pattern: ctx.createPattern(fogTexture(9101), "repeat"), scale: 4, wind: [9, 3], parallax: 0.94, alpha: 0.5},
        {pattern: ctx.createPattern(fogTexture(9173), "repeat"), scale: 2.2, wind: [16, 6], parallax: 0.88, alpha: 0.3},
      ];
    }
    // `thickness` is 0 to 1; it grows as the road drops toward the valley.
    function draw(ctx, view, time, thickness) {
      ensure(ctx);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      for (const layer of layers) {
        const m = new DOMMatrix();
        m.translateSelf(view.ox * layer.parallax + time * layer.wind[0], view.oy * layer.parallax + time * layer.wind[1]);
        m.scaleSelf(layer.scale, layer.scale);
        layer.pattern.setTransform(m);
        ctx.globalAlpha = layer.alpha * thickness;
        ctx.fillStyle = layer.pattern;
        ctx.fillRect(0, 0, view.width, view.height);
      }
      // An even haze under the banks, so the valley reads as distant.
      ctx.globalAlpha = 0.12 * thickness;
      ctx.fillStyle = "#dfe6ec";
      ctx.fillRect(0, 0, view.width, view.height);
      ctx.restore();
    }
    return {draw};
  }

  root.PassEffects = {createSkids, createSmoke, createNight, createMist, drawLamp};
})(globalThis);
