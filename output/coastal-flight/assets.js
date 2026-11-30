
(function (root) {
  "use strict";

  const W = CoastWorld;
  const LIGHT_X = 0.43;
  const LIGHT_Y = 0.58;
  const cache = new Map();

  function canvas(width, height) {
    const node = document.createElement("canvas");
    node.width = width;
    node.height = height;
    return node;
  }

  function volume(w, h, d) {
    return {w, h, d, colors: new Uint32Array(w * h * d)};
  }

  function paint(v, shape) {
    const {w, h, d, colors} = v;
    for (let z = 0; z < d; z++) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const color = shape(x - (w - 1) / 2, y - (h - 1) / 2, z, x, y);
          if (color) colors[(z * h + y) * w + x] = color;
        }
      }
    }
    return v;
  }

  function foliage(kind, variant) {
    const pine = kind === "pine";
    const h = (pine ? 16 : 11) + variant * 2;
    return paint(volume(pine ? 13 : 15, pine ? 13 : 15, h), (x, y, z, ix, iy) => {
      const grain = W.random(ix + z * 11, iy + variant * 13, 2149);
      const trunk = Math.abs(x) <= 0.75 && Math.abs(y) <= 0.75 && z < h - 1;
      let inLeaf;
      if (pine) {
        const cut = h - 1 - z;
        const radius = 0.65 + cut * 0.255 + ((cut + 2) % 5) * 0.28;
        inLeaf = z > 2 && Math.hypot(x, y * 1.04) < radius + grain * 0.7;
      } else {
        const left = ((x + 1.9) / 4.7) ** 2 + ((y + 0.8) / 5.5) ** 2 + ((z - h * 0.64) / (h * 0.39)) ** 2;
        const right = ((x - 2.3) / 4.4) ** 2 + ((y - 1.3) / 4.3) ** 2 + ((z - h * 0.54) / (h * 0.37)) ** 2;
        const top = ((x - 0.4) / 3.4) ** 2 + ((y + 1.8) / 3.6) ** 2 + ((z - h * 0.79) / (h * 0.27)) ** 2;
        inLeaf = Math.min(left, right, top) < 0.92 + grain * 0.23;
      }
      if (!inLeaf) return trunk ? 0x624e35 : 0;
      const palette = pine ? [0x214c3f, 0x2c614b, 0x3f8057] : [0x235941, 0x33764c, 0x4c9057];
      const lit = W.clamp((z / h) * 1.4 - (x + y) * 0.04 + (grain - 0.31) * 0.34, 0, 1);
      return W.tint(palette[Math.min(2, Math.floor(lit * 3))], variant * 3 + Math.floor(grain * 9) - 4);
    });
  }

  const roofColors = [0xb85e4e, 0xd38a61, 0x547a84];
  const walls = [0xd7c79c, 0xc7b588, 0x93acaa];
  const blueGlass = 0x44808c;
  const specs = {
    cottage: [11, 9, 5, 4],
    barn: [15, 11, 6, 4],
    chapel: [13, 9, 6, 4],
    rowhouse: [12, 15, 8, 3],
    market: [14, 14, 6, 2],
    office: [12, 14, 11, 1],
    warehouse: [17, 12, 7, 3],
    tower: [13, 15, 22, 2]
  };

  function architecture(kind, variant) {
    const [w, h, wall, roof] = specs[kind];
    const pitched = ["cottage", "barn", "chapel", "rowhouse", "warehouse"].includes(kind);
    const spire = kind === "chapel" ? 7 : kind === "tower" ? 5 : 0;
    const base = kind === "office" || kind === "tower" ? [0x91aba9, 0xb1c4bb, 0x7c9ca0][variant] : walls[variant];
    return paint(volume(w + 4, h + 4, wall + roof + spire), (x, y, z, ix, iy) => {
      const ax = Math.abs(x), ay = Math.abs(y);
      const radiusX = (w - 1) / 2, radiusY = (h - 1) / 2;
      const inWall = ax <= radiusX && ay <= radiusY;
      const edgeX = ax > radiusX - 1, edgeY = ay > radiusY - 1;
      const shade = x > 0 && edgeX ? -28 : y > 0 && edgeY ? -13 : 0;
      if (z === 0 && ax <= radiusX + 1 && ay <= radiusY + 1) return 0x686e62;
      if (z < wall && inWall) {
        if (y > 0 && edgeY && ax < 1.1 && z < 4) return 0x514e43;
        if ((edgeX || edgeY) && z > 1 && (z % 4 === 2 || z % 4 === 3) &&
          (edgeX ? iy % 4 < 2 : ix % 4 < 2)) {
          return W.tint(pitched ? 0x5f6b68 : blueGlass, shade / 2);
        }
        return W.tint(base, shade + (z % 4 === 0 ? -9 : 1));
      }
      if (z >= wall && z < wall + roof) {
        const step = z - wall;
        const roofWidth = pitched ? radiusX + 1 - step * (radiusX + 1) / roof : radiusX + 0.6 - step * 0.55;
        if (ax <= roofWidth && ay <= radiusY + 0.8) {
          const roofColor = pitched ? roofColors[variant] : variant === 1 ? 0xa4bab1 : 0x718e90;
          const light = x < -0.5 ? 12 : x > 0.5 ? -13 : 19;
          return W.tint(roofColor, (pitched ? light : 6) + (iy % 3 === 0 ? -7 : 0));
        }
      }
      if (z >= wall + roof - 1 && spire && Math.abs(y + 2) <= 1.5 && ax <= (z < wall + roof + 3 ? 1.5 : 0.5)) {
        return z === wall + roof + spire - 1 ? 0xeac794 : 0x636d70;
      }
      return 0;
    });
  }

  function stone(variant) {
    return paint(volume(9, 9, 5), (x, y, z, ix, iy) => {
      if ((x / (3.6 + variant / 2)) ** 2 + (y / 3.6) ** 2 + ((z - 1) / 3.5) ** 2 > 1) return 0;
      return W.tint(0x8c9983, (z - 2) * 9 - Math.floor((x + y) * 3) + (ix + iy) % 3 * 3);
    });
  }

  // Clouds are unions of ellipsoid lobes. Cumulus lobes are centred low so the volume cuts
  // them off flat at z = 0, which gives each cloud a flat base. Wisps are thin streaks along
  // the wind for the high layer. Each kind has a few seeded variants, baked once on first use.
  const CLOUD_KINDS = {
    puff:    {variants:4, width:[34, 50],   lobes:[3, 5],   height:[16, 22]},
    cumulus: {variants:4, width:[62, 88],   lobes:[5, 8],   height:[23, 30]},
    tower:   {variants:4, width:[96, 128],  lobes:[8, 11],  height:[31, 40]},
    bank:    {variants:2, width:[170, 220], lobes:[12, 16], height:[28, 37]},
    wisp:    {variants:4, width:[70, 124],  lobes:[4, 7],   height:[3, 5]}
  };
  // Light to dark. The undersides go lavender-blue like the reference art.
  const CLOUD_TONES = [0xffffff, 0xeef2f8, 0xd8dfef, 0xbcc5e0, 0x9da8cc];
  const WISP_TONES = [0xffffff, 0xf0f4fa, 0xdce3f0];
  const BAYER = [0, 0.5, 0.75, 0.25];
  const SUN = (() => {
    const x = -LIGHT_X, y = -LIGHT_Y, z = 0.95, n = Math.hypot(x, y, z);
    return [x / n, y / n, z / n];
  })();

  function cloudLobes(kind, variant) {
    const spec = CLOUD_KINDS[kind];
    const salt = 6151 + kind.charCodeAt(0) * 131 + kind.length * 17;
    let n = 0;
    const rnd = () => W.random(variant, n++, salt);
    const width = W.mix(spec.width[0], spec.width[1], rnd());
    const height = W.mix(spec.height[0], spec.height[1], rnd());
    const count = Math.round(W.mix(spec.lobes[0], spec.lobes[1], rnd()));
    const lobes = [];
    if (kind === "wisp") {
      const bend = (rnd() - 0.5) * 0.9;
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1) - 0.5;
        const x = t * width * 0.78;
        const y = bend * t * t * width * 0.5 + (rnd() - 0.5) * 7;
        lobes.push([x, y, height * 0.45, width * W.mix(0.13, 0.22, rnd()), W.mix(3, 6.5, rnd()),
          height * W.mix(0.5, 0.8, rnd())]);
      }
      return lobes;
    }
    const depth = width * (kind === "bank" ? 0.6 : 0.72);
    const reach = kind === "puff" ? 0.5 : 0.74;
    for (let i = 0; i < count; i++) {
      const angle = rnd() * W.TAU;
      const r = i === 0 ? 0 : Math.sqrt(rnd()) * reach;
      const x = Math.cos(angle) * r * width / 2, y = Math.sin(angle) * r * depth / 2;
      // Lobes near the middle are bigger and taller, so each cloud domes up.
      const middle = 1 - r * 0.5;
      const rx = width * W.mix(0.17, 0.27, rnd()) * middle * (kind === "puff" ? 1.35 : 1);
      const rz = height / 1.28 * W.mix(0.62, 1, rnd()) * middle;
      lobes.push([x, y, rz * 0.28, rx, rx * W.mix(0.82, 1.08, rnd()), rz]);
    }
    return lobes;
  }

  function cloudVolume(kind, variant) {
    const lobes = cloudLobes(kind, variant);
    let mx = 0, my = 0, mz = 0;
    for (const [x, y, z, rx, ry, rz] of lobes) {
      mx = Math.max(mx, Math.abs(x) + rx);
      my = Math.max(my, Math.abs(y) + ry);
      mz = Math.max(mz, z + rz);
    }
    const v = volume(2 * Math.ceil(mx) + 3, 2 * Math.ceil(my) + 3, Math.ceil(mz) + 2);
    const {w, h, d, colors} = v;
    const best = new Float32Array(w * h * d).fill(9);
    const light = new Float32Array(w * h * d);
    const cx = (w - 1) / 2, cy = (h - 1) / 2;
    // Each lobe only visits its own bounding box; every voxel keeps the lobe it is deepest in.
    for (const [lx, ly, lz, rx, ry, rz] of lobes) {
      const x0 = Math.max(0, Math.floor(cx + lx - rx)), x1 = Math.min(w - 1, Math.ceil(cx + lx + rx));
      const y0 = Math.max(0, Math.floor(cy + ly - ry)), y1 = Math.min(h - 1, Math.ceil(cy + ly + ry));
      const z1 = Math.min(d - 1, Math.ceil(lz + rz));
      for (let z = 0; z <= z1; z++) {
        const s = (z - lz) / rz;
        for (let y = y0; y <= y1; y++) {
          const t = (y - cy - ly) / ry;
          for (let x = x0; x <= x1; x++) {
            const u = (x - cx - lx) / rx;
            const q = u * u + t * t + s * s;
            const i = (z * h + y) * w + x;
            if (q >= best[i]) continue;
            best[i] = q;
            const nx = u / rx, ny = t / ry, nz = s / rz, len = Math.hypot(nx, ny, nz) || 1;
            light[i] = (nx * SUN[0] + ny * SUN[1] + nz * SUN[2]) / len;
          }
        }
      }
    }
    const tones = kind === "wisp" ? WISP_TONES : CLOUD_TONES;
    for (let z = 0; z < d; z++) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (z * h + y) * w + x;
          if (best[i] > 0.97 + (W.random(x, y + z * 389, 6284) - 0.5) * 0.1) continue;
          // Sunlit tops stay white and the lower sides shade to blue. A faint ring every few
          // layers gives the stepped contour look of the reference art.
          const top = z / (d - 1);
          const ring = kind !== "wisp" && z % 4 === 3 ? 0.1 : 0;
          const bright = 0.4 + light[i] * 0.55 + (top - 0.5) * 0.75 - ring - (z < 2 ? 0.22 : 0);
          const level = (1 - W.clamp(bright, 0, 1)) * (tones.length - 1) + BAYER[(x & 1) + 2 * ((y + z) & 1)];
          colors[i] = tones[W.clamp(Math.floor(level), 0, tones.length - 1)];
        }
      }
    }
    v.lobes = lobes;
    return v;
  }

  function bake(v, isShadow = false, shadowColor = 0xff374527, ditherEdge = false) {
    const ox = Math.ceil(v.w / 2 + (isShadow ? v.d * LIGHT_X : 0)) + 2;
    const oy = Math.ceil(v.h * W.PITCH / 2 + (isShadow ? 0 : v.d * W.LIFT)) + 2;
    const w = ox + Math.ceil(v.w / 2 + (isShadow ? v.d * LIGHT_X : 0)) + 3;
    const h = oy + Math.ceil(v.h * W.PITCH / 2 + (isShadow ? v.d * LIGHT_Y * W.PITCH : 0)) + 3;
    const result = canvas(w, h);
    const ctx = result.getContext("2d");
    const image = ctx.createImageData(w, h);
    const pixels = new Uint32Array(image.data.buffer);
    for (let y = 0; y < v.h; y++) {
      for (let z = 0; z < v.d; z++) {
        for (let x = 0; x < v.w; x++) {
          const color = v.colors[(z * v.h + y) * v.w + x];
          if (!color) continue;
          const dx = Math.round(ox + x - (v.w - 1) / 2 + (isShadow ? z * LIGHT_X : 0));
          const dy = Math.round(oy + (y - (v.h - 1) / 2 + (isShadow ? z * LIGHT_Y : 0)) * W.PITCH -
            (isShadow ? 0 : z * W.LIFT));
          pixels[dy * w + dx] = isShadow ? shadowColor :
            0xff000000 | ((color & 255) << 16) | (color & 0xff00) | (color >> 16);
        }
      }
    }
    if (ditherEdge) {
      // Thin the rim to a checkerboard so large shadows get a soft pixel-art edge.
      const solid = pixels.slice();
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          if (solid[i] && (x + y) & 1 && (!solid[i - 1] || !solid[i + 1] || !solid[i - w] || !solid[i + w])) {
            pixels[i] = 0;
          }
        }
      }
    }
    ctx.putImageData(image, 0, 0);
    return {image:result, ox, oy};
  }

  // A baked cloud: its image, a ground shadow meant for "multiply" blending, its height, and
  // its lobes for testing whether a point is inside it.
  function cloudSprite(kind, variant = 0) {
    const key = "cloud:" + kind + variant;
    if (!cache.has(key)) {
      const v = cloudVolume(kind, variant % CLOUD_KINDS[kind].variants);
      const sprite = bake(v);
      // Multiplied over the ground, this mid blue darkens and cools whatever is underneath.
      sprite.shadow = bake(v, true, 0xff9c7a62, true);
      sprite.height = v.d;
      sprite.lobes = v.lobes;
      cache.set(key, sprite);
    }
    return cache.get(key);
  }

  // How deep a point is inside a cloud: below 1 is inside, and the value grows with distance
  // outside (it is the squared distance in lobe radii, so 4 is two radii away). The offsets
  // are from the cloud's anchor: the middle of its footprint, at its base.
  function cloudDepth(sprite, dx, dy, dz) {
    if (dz < -1 || dz > sprite.height) return Infinity;
    let best = Infinity;
    for (const [x, y, z, rx, ry, rz] of sprite.lobes) {
      const u = (dx - x) / rx, v = (dy - y) / ry, w = (Math.max(dz, 0) - z) / rz;
      best = Math.min(best, u * u + v * v + w * w);
    }
    return best;
  }

  function get(kind, variant = 0) {
    const key = kind + variant;
    if (!cache.has(key)) {
      const v = kind === "oak" || kind === "pine" ? foliage(kind, variant) :
        kind === "rock" ? stone(variant) : architecture(kind, variant);
      const sprite = bake(v);
      sprite.shadow = bake(v, true);
      sprite.height = v.d;
      cache.set(key, sprite);
    }
    return cache.get(key);
  }

  // Each aircraft is a sprite-stacking strip from a sibling output folder. All strips put the
  // nose along +Y and run their slices bottom to top. Engine ports are slice-pixel coordinates
  // relative to the slice centre, with Z counted from the bottom slice (as in each build.py).
  // `pivot` is the slice that sits at the aircraft's flight altitude, and `scale` sets its size
  // in world units per slice pixel so the three craft read at similar sizes on the coast.
  const JETS = {
    "fantasy-jet": {name:"Fantasy Jet", src:"../fantasy-jet/slices.png",
      w:95, h:113, slices:36, scale:0.49, pivot:13, engines:[[0, -52, 13]]},
    "pg-skygrasper": {name:"Skygrasper + Aile",src:"../pg-skygrasper/slices.png",
      w:141, h:123, slices:43, scale:0.43, pivot:12, engines:[[-11, -54, 21], [11, -54, 21]]},
    "twin-boom-strike-craft": {name:"Twin-Boom Strike Craft", src:"../twin-boom-strike-craft/slices.png",
      w:109, h:105, slices:35, scale:0.48, pivot:14, engines:[[-31, -50, 14], [31, -50, 14]]}
  };
  const DEFAULT_JET = "fantasy-jet";
  const jetCache = new Map();
  const jetImages = new Map();
  let jet = null;
  let jetImage = null;
  const jetFrames = new Map();

  function loadJet(id = DEFAULT_JET) {
    const spec = JETS[id];
    if (!spec) return Promise.reject(new Error("Unknown aircraft: " + id));
    const ready = jetImages.get(id) ?? new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        if (image.naturalWidth !== spec.w * spec.slices || image.naturalHeight !== spec.h) {
          reject(new Error(`The ${spec.name} strip does not match its ${spec.slices}-slice manifest.`));
          return;
        }
        resolve(image);
      };
      image.onerror = () => reject(new Error(`The ${spec.name} slice strip could not be loaded.`));
      image.src = spec.src;
    });
    jetImages.set(id, ready);
    ready.catch(() => jetImages.delete(id));
    // Keep drawing the current aircraft until the new strip is ready, then swap in one step.
    return ready.then(image => {
      jet = {id, ...spec};
      jetImage = image;
      jetFrames.clear();
      jetCache.clear();
      return jet;
    });
  }

  const BANK_SHEAR_X = 0.16;
  const BANK_SHEAR_Y = 0.12;
  // Pitch is drawn in steps: each step tilts the nose by PITCH_STEP radians.
  const PITCH_STEP = 0.095;
  const PITCH_STEPS = 4;
  const ZOOM_STEPS = 40;

  // Canvas size and origin for one jet at one zoom, with room for the bank and pitch tilts.
  function frameSize(spec, zoom) {
    const scale = spec.scale * zoom;
    const k = scale / 0.49;
    const tallest = Math.max(spec.pivot, spec.slices - 1 - spec.pivot);
    const reach = tallest * 2 * BANK_SHEAR_X * k;
    const tilt = Math.sin(PITCH_STEP * PITCH_STEPS);
    const lift = Math.ceil((Math.hypot(spec.w, spec.h) / 2 + tallest) * scale * tilt);
    const radius = Math.ceil(Math.hypot(spec.w, spec.h) / 2 * scale + reach) + lift + 3;
    const above = Math.ceil(radius * W.PITCH + (spec.slices - 1 - spec.pivot) * scale) + lift + 2;
    const below = Math.ceil(radius * W.PITCH + spec.pivot * scale) + lift + 2;
    return {w:radius * 2, h:above + below, ox:radius, oy:above, k, scale};
  }

  // World-space offsets of each engine port for a heading, for exhaust placement.
  function enginePorts(heading) {
    if (!jet) return [];
    const fx = Math.cos(heading), fy = Math.sin(heading);
    return jet.engines.map(([x, y, z]) => ({
      x: (y * fx + x * fy) * jet.scale,
      y: (y * fy - x * fx) * jet.scale,
      z: (z - jet.pivot) * jet.scale / W.LIFT
    }));
  }

  // One rendered view of the current jet. `pitch` is the nose angle in radians (positive is
  // nose up) and `zoom` is its perspective size from W.depth; both are rounded to steps so the
  // views can be cached.
  function aircraft(heading, bank, pitch = 0, zoom = 1) {
    const angles = 64;
    const yaw = Math.round((heading - Math.PI / 2) / W.TAU * angles);
    const index = ((yaw % angles) + angles) % angles;
    const lean = Math.round(bank * 2);
    const tilt = W.clamp(Math.round(pitch / PITCH_STEP), -PITCH_STEPS, PITCH_STEPS);
    const size = Math.round(zoom * ZOOM_STEPS);
    const key = index + ":" + lean + ":" + tilt + ":" + size;
    const found = jetCache.get(key);
    if (found) {
      jetCache.delete(key);
      jetCache.set(key, found);
      return found;
    }

    if (!jetFrames.has(size)) jetFrames.set(size, frameSize(jet, size / ZOOM_STEPS));
    const {w, h, ox, oy, k, scale} = jetFrames.get(size);
    const body = canvas(w, h);
    const ctx = body.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    const angle = index * W.TAU / angles;
    const direction = angle + Math.PI / 2;
    const fx = Math.cos(direction), fy = Math.sin(direction);
    const rise = Math.sin(tilt * PITCH_STEP);
    for (let z = 0; z < jet.slices; z++) {
      const offset = z - jet.pivot;
      ctx.save();
      // Pitching the nose up leans the upper slices back along the heading, and the transform
      // below lifts each slice's front edge and lowers its tail.
      ctx.translate(ox + Math.sin(direction) * lean * offset * BANK_SHEAR_X * k - fx * offset * scale * rise,
        oy - offset * scale + Math.cos(direction) * lean * offset * BANK_SHEAR_Y * k -
        fy * W.PITCH * offset * scale * rise);
      ctx.transform(scale, -rise * scale * fx, 0, W.PITCH * scale - rise * scale * fy, 0, 0);
      ctx.rotate(angle);
      ctx.drawImage(jetImage, z * jet.w, 0, jet.w, jet.h, -(jet.w - 1) / 2, -(jet.h - 1) / 2, jet.w, jet.h);
      ctx.restore();
    }

    const silhouette = canvas(w, h);
    const mask = silhouette.getContext("2d");
    mask.drawImage(body, 0, 0);
    mask.globalCompositeOperation = "source-in";
    mask.fillStyle = "#20293a";
    mask.fillRect(0, 0, w, h);
    const outlined = canvas(w, h);
    const out = outlined.getContext("2d");
    out.drawImage(silhouette, -1, 0);
    out.drawImage(silhouette, 1, 0);
    out.drawImage(silhouette, 0, -1);
    out.drawImage(silhouette, 0, 1);
    const shadow = {image:outlined, ox, oy};
    const image = canvas(w, h);
    const target = image.getContext("2d");
    target.drawImage(outlined, 0, 0);
    target.drawImage(body, 0, 0);
    const result = {image, ox, oy, shadow};
    jetCache.set(key, result);
    if (jetCache.size > 240) jetCache.delete(jetCache.keys().next().value);
    return result;
  }

  root.CoastAssets = {canvas, get, cloudSprite, cloudDepth, CLOUD_KINDS, loadJet, aircraft, enginePorts, JETS, DEFAULT_JET, LIGHT_X, LIGHT_Y};
})(globalThis);

