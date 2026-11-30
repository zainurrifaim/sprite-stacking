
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

  const cloudShapes = [
    {size:[103,67,32], lobes:[[-30,8,9,20,13,9],[-19,1,13,24,18,13],[-2,-6,17,23,22,14],
      [17,5,15,26,19,14],[35,9,10,15,12,9],[12,15,12,24,14,11]]},
    {size:[136,86,37], lobes:[[-42,8,11,24,15,11],[-25,-6,17,24,24,15],[-10,-14,21,25,25,16],
      [12,-8,18,32,25,16],[41,3,14,25,19,13],[27,18,11,28,17,10],[-7,14,14,27,20,13]]},
    {size:[63,57,37], lobes:[[-13,7,11,17,15,10],[-8,-3,16,16,15,14],[4,-9,22,19,16,15],
      [13,5,15,17,16,12],[7,15,11,15,11,10]]}
  ];

  function cloud(variant) {
    const {size, lobes} = cloudShapes[variant];
    return paint(volume(...size), (x, y, z, ix, iy) => {
      let best = Infinity;
      let normalLight = 0;
      for (const [cx, cy, cz, rx, ry, rz] of lobes) {
        const u = (x - cx) / rx, v = (y - cy) / ry, w = (z - cz) / rz;
        const distance = u * u + v * v + w * w;
        if (distance < best) {
          best = distance;
          normalLight = w * 0.57 - u * 0.20 - v * 0.17;
        }
      }
      const texture = W.random(ix, iy, 6284);
      if (best > 0.98 + (texture - 0.5) * 0.053) return 0;
      const lighting = normalLight + ((ix % 4) * 0.008 + (iy % 4) * 0.012);
      if (lighting > 0.40) return 0xfff9e8;
      if (lighting > 0.20) return 0xf1f5ea;
      if (lighting > 0.02) return 0xd4e6e2;
      if (lighting > -0.18) return 0xb4d0d1;
      return 0x8fb4c2;
    });
  }

  function bake(v, isShadow = false) {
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
          pixels[dy * w + dx] = isShadow ? 0xff374527 :
            0xff000000 | ((color & 255) << 16) | (color & 0xff00) | (color >> 16);
        }
      }
    }
    ctx.putImageData(image, 0, 0);
    return {image:result, ox, oy};
  }

  function get(kind, variant = 0) {
    const key = kind + variant;
    if (!cache.has(key)) {
      const v = kind === "cloud" ? cloud(variant) : kind === "oak" || kind === "pine" ? foliage(kind, variant) :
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
  let jetFrame = null;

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
      jetFrame = frameSize(jet);
      jetCache.clear();
      return jet;
    });
  }

  const BANK_SHEAR_X = 0.16;
  const BANK_SHEAR_Y = 0.12;

  function frameSize(spec) {
    const k = spec.scale / 0.49;
    const reach = Math.max(spec.pivot, spec.slices - 1 - spec.pivot) * 2 * BANK_SHEAR_X * k;
    const radius = Math.ceil(Math.hypot(spec.w, spec.h) / 2 * spec.scale + reach) + 3;
    const above = Math.ceil(radius * W.PITCH + (spec.slices - 1 - spec.pivot) * spec.scale) + 2;
    const below = Math.ceil(radius * W.PITCH + spec.pivot * spec.scale) + 2;
    return {w:radius * 2, h:above + below, ox:radius, oy:above, k};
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

  function aircraft(heading, bank) {
    const angles = 64;
    const yaw = Math.round((heading - Math.PI / 2) / W.TAU * angles);
    const index = ((yaw % angles) + angles) % angles;
    const lean = Math.round(bank * 2);
    const key = index + ":" + lean;
    const found = jetCache.get(key);
    if (found) return found;

    const {w, h, ox, oy, k} = jetFrame;
    const body = canvas(w, h);
    const ctx = body.getContext("2d");
    ctx.imageSmoothingEnabled = false;
    const angle = index * W.TAU / angles;
    const direction = angle + Math.PI / 2;
    for (let z = 0; z < jet.slices; z++) {
      const offset = z - jet.pivot;
      ctx.save();
      ctx.translate(ox + Math.sin(direction) * lean * offset * BANK_SHEAR_X * k,
        oy - offset * jet.scale + Math.cos(direction) * lean * offset * BANK_SHEAR_Y * k);
      ctx.scale(jet.scale, W.PITCH * jet.scale);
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
    if (jetCache.size > 96) jetCache.delete(jetCache.keys().next().value);
    return result;
  }

  root.CoastAssets = {canvas, get, loadJet, aircraft, enginePorts, JETS, DEFAULT_JET, LIGHT_X, LIGHT_Y};
})(globalThis);

