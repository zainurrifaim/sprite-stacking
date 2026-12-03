
// Kasumi Pass: sprites. Static props (cedars, maples, rocks) are voxel volumes projected once
// with the world's angled view and cached. The car is a sprite-stacking strip drawn slice by
// slice for each heading, body roll and grade, and cached the same way.
(function (root) {
  "use strict";

  const T = PassTrack;
  const W = PassWorld;
  const {clamp, mix, random} = T;
  const TAU = Math.PI * 2;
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

  // Shade a crown voxel by how much its outward normal faces the sun, plus height.
  function crownLight(x, y, z, d, grain) {
    const r = Math.hypot(x, y) || 1;
    const facing = (-x / r * LIGHT_X - y / r * LIGHT_Y) * 0.5;
    return clamp(0.32 + facing + (z / d - 0.5) * 0.45 + (grain - 0.5) * 0.3, 0, 0.999);
  }

  // Japanese cedar: a tall narrow spire in ragged tiers on a bare red-brown trunk.
  function cedar(variant) {
    const d = 88 + variant * 5;
    const base = 20 + variant;
    const maxR = 12 + (variant % 2);
    const palette = [0x183428, 0x224634, 0x2f5a3f, 0x46754d];
    return paint(volume(29, 29, d), (x, y, z, ix, iy) => {
      const grain = random(ix + z * 31, iy + variant * 17, 2149);
      const trunk = Math.hypot(x, y) <= 1.6 && z < d - 8;
      if (z < base - 6) return trunk ? (z % 5 === 0 ? 0x5a3a2a : 0x744a33) : 0;
      const up = (d - z) / (d - base + 6);
      const tier = ((d - z) % 11) / 11;
      const radius = (maxR * Math.pow(up, 0.85)) * (0.72 + tier * 0.36) + (grain - 0.5) * 1.6;
      if (Math.hypot(x, y * 1.05) > radius) return trunk ? 0x6b4430 : 0;
      const lit = crownLight(x, y, z, d, grain);
      return palette[Math.floor(lit * palette.length)];
    });
  }

  // Autumn maple: a broad, lumpy crown in red, orange or gold.
  const MAPLE = [
    [0x6e1f1c, 0x9c2c22, 0xc9452c, 0xe9733f],
    [0x7f3a17, 0xb35a20, 0xdd8530, 0xf3b257],
    [0x6f5a17, 0xa3862a, 0xcfb23d, 0xeed46a],
    [0x7a2a18, 0xaa4122, 0xd8642f, 0xf09a48],
  ];
  function maple(variant) {
    const d = 58 + variant * 3;
    const palette = MAPLE[variant % MAPLE.length];
    const lobes = [];
    for (let k = 0; k < 7; k++) {
      const a = random(k, variant, 7717) * TAU, r = k === 0 ? 0 : 4 + random(k, variant, 7723) * 6;
      lobes.push([Math.cos(a) * r, Math.sin(a) * r, d * (0.55 + random(k, variant, 7727) * 0.22),
        8 + random(k, variant, 7741) * 5]);
    }
    return paint(volume(35, 35, d), (x, y, z, ix, iy) => {
      const grain = random(ix + z * 13, iy + variant * 7, 7753);
      let inside = false;
      for (const [lx, ly, lz, r] of lobes) {
        if (((x - lx) / r) ** 2 + ((y - ly) / r) ** 2 + ((z - lz) / (r * 1.1)) ** 2 < 1 + (grain - 0.5) * 0.35) {
          inside = true;
          break;
        }
      }
      if (!inside) return Math.hypot(x, y) <= 1.5 && z < d * 0.6 ? 0x5b4232 : 0;
      return palette[Math.floor(crownLight(x, y, z, d, grain) * palette.length)];
    });
  }

  function stone(variant) {
    const rx = 7 + variant, ry = 6 + (variant % 2), rz = 5 + variant;
    return paint(volume(rx * 2 + 3, ry * 2 + 3, rz + 2), (x, y, z, ix, iy) => {
      const grain = random(ix, iy + z * 7, 4423);
      if ((x / rx) ** 2 + (y / ry) ** 2 + ((z + 1) / rz) ** 2 > 1 + (grain - 0.5) * 0.3) return 0;
      return W.tint(0x8a8d84, (z - 2) * 6 - Math.round((x + y) * 1.5) + Math.round((grain - 0.5) * 14));
    });
  }

  // Project a volume with the world's view. Shadows are cast along the light onto flat ground.
  function bake(v, isShadow = false, shadowColor = 0xff1f2a1c) {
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
    ctx.putImageData(image, 0, 0);
    return {image: result, ox, oy};
  }

  function get(kind, variant = 0) {
    const key = kind + variant;
    if (!cache.has(key)) {
      const v = kind === "cedar" ? cedar(variant) : kind === "maple" ? maple(variant) : stone(variant);
      const sprite = bake(v);
      sprite.shadow = bake(v, true);
      sprite.height = v.d;
      cache.set(key, sprite);
    }
    return cache.get(key);
  }

  // ---- Cars ---------------------------------------------------------------------------------

  // Sprite-stacking strips from their own output folders, nose along +Y, ground slice first.
  // `scale` is world units per slice pixel, so each body is about 4.2 m long. The AE86 is the
  // player's car; the red Crimson GT from output/car drives the ghost of your best run.
  const CARS = {
    ae86: {name: "AE86", src: "../ae86/slices.png", w: 62, h: 125, slices: 48, scale: 0.4},
    ghost: {name: "Crimson GT", src: "../car/slices.png", w: 51, h: 102, slices: 36, scale: 0.49},
  };
  // Slices are stacked a little taller than true scale so the body reads at this size.
  const HEIGHT = 1.3;
  const ANGLES = 96;
  const LEAN_STEPS = 3;
  const PITCH_STEPS = 3;
  const PITCH_STEP = 0.045;

  function headingIndex(heading) {
    const yaw = Math.round((heading - Math.PI / 2) / TAU * ANGLES);
    return ((yaw % ANGLES) + ANGLES) % ANGLES;
  }

  // A renderer for one strip: load(), view(heading, lean, grade) and shadow(heading), each view
  // cached by its rounded heading, roll and grade.
  function makeStack(spec) {
    let image = null;
    const views = new Map();
    const shadows = new Map();
    const radius = Math.ceil(Math.hypot(spec.w, spec.h) / 2 * spec.scale) + 4;
    const step = spec.scale * W.LIFT * HEIGHT;
    const tall = Math.ceil(spec.slices * step) + 6;
    const frame = {w: radius * 2, h: Math.ceil(radius * W.PITCH) * 2 + tall + 4};
    frame.ox = radius;
    frame.oy = Math.ceil(radius * W.PITCH) + tall;

    function load() {
      return new Promise((resolve, reject) => {
        const strip = new Image();
        strip.onload = () => {
          if (strip.naturalWidth !== spec.w * spec.slices || strip.naturalHeight !== spec.h) {
            reject(new Error(`The ${spec.name} strip does not match its ${spec.slices}-slice manifest.`));
            return;
          }
          image = strip;
          resolve(spec);
        };
        strip.onerror = () => reject(new Error(`The ${spec.name} slice strip (${spec.src}) could not be loaded.`));
        strip.src = spec.src;
      });
    }

    function slice(ctx, z) {
      ctx.drawImage(image, z * spec.w, 0, spec.w, spec.h, -(spec.w - 1) / 2, -(spec.h - 1) / 2, spec.w, spec.h);
    }

    // One view. `lean` is body roll (+ leans right of travel), `grade` is rise per unit along
    // the heading (negative is downhill).
    function view(heading, lean = 0, grade = 0) {
      const index = headingIndex(heading);
      const roll = clamp(Math.round(lean), -LEAN_STEPS, LEAN_STEPS);
      const tilt = clamp(Math.round(Math.atan(grade) / PITCH_STEP), -PITCH_STEPS, PITCH_STEPS);
      const key = index + ":" + roll + ":" + tilt;
      const found = views.get(key);
      if (found) {
        views.delete(key);
        views.set(key, found);
        return found;
      }
      const body = canvas(frame.w, frame.h);
      const ctx = body.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      const angle = index * TAU / ANGLES;
      const direction = angle + Math.PI / 2;
      const fx = Math.cos(direction), fy = Math.sin(direction);
      const rise = Math.sin(tilt * PITCH_STEP);
      const s = spec.scale;
      const lean0 = 0.012 * 48 / spec.slices;
      for (let z = 0; z < spec.slices; z++) {
        // Roll shears upper slices across the car; grade lifts the uphill end of each slice.
        const sway = roll * z * lean0;
        ctx.save();
        ctx.translate(frame.ox - fy * sway - fx * z * step * rise * 0.6,
          frame.oy - z * step + fx * sway * W.PITCH);
        ctx.transform(s, -rise * s * fx, 0, W.PITCH * s - rise * s * fy, 0, 0);
        ctx.rotate(angle);
        slice(ctx, z);
        ctx.restore();
      }
      // A dark one-pixel outline keeps the car readable against the forest and the asphalt.
      const silhouette = canvas(frame.w, frame.h);
      const mask = silhouette.getContext("2d");
      mask.drawImage(body, 0, 0);
      mask.globalCompositeOperation = "source-in";
      mask.fillStyle = "#141a20";
      mask.fillRect(0, 0, frame.w, frame.h);
      const out = canvas(frame.w, frame.h);
      const c = out.getContext("2d");
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) c.drawImage(silhouette, dx, dy);
      c.drawImage(body, 0, 0);
      const result = {image: out, ox: frame.ox, oy: frame.oy};
      views.set(key, result);
      if (views.size > 600) views.delete(views.keys().next().value);
      return result;
    }

    // The footprint, flattened to the ground and pushed away from the sun.
    function shadow(heading) {
      const index = headingIndex(heading);
      if (shadows.has(index)) return shadows.get(index);
      const flat = canvas(frame.w, frame.h);
      const ctx = flat.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      const angle = index * TAU / ANGLES;
      for (let z = 0; z < spec.slices; z += 4) {
        ctx.save();
        ctx.translate(frame.ox + z * step * LIGHT_X * 0.9, frame.oy + z * step * LIGHT_Y * W.PITCH * 0.9);
        ctx.scale(spec.scale * 1.04, W.PITCH * spec.scale * 1.04);
        ctx.rotate(angle);
        slice(ctx, z);
        ctx.restore();
      }
      ctx.globalCompositeOperation = "source-in";
      ctx.fillStyle = "#0e1410";
      ctx.fillRect(0, 0, frame.w, frame.h);
      const result = {image: flat, ox: frame.ox, oy: frame.oy};
      shadows.set(index, result);
      return result;
    }

    // The showroom view: the car at any size and camera angle, drawn straight onto `target`
    // with its ground centre at (x, y). `zoom` is screen pixels per world unit, `pitch` how much
    // the ground is squashed and `lift` how far each slice rises per unit of height, as in the
    // world's own projection (PITCH and LIFT there). Up close, a slice rises more than a pixel
    // above the one under it, so each is drawn again at in-between heights to close the gaps.
    // `outline` is the dark rim's thickness in pixels; at zoom 1 with the world's pitch and lift
    // this matches view() for a level car, so the zoom out of the showroom lands seamlessly.
    let stage = null;
    let rim = null;
    function draw(target, x, y, heading, o) {
      if (!image) return;
      const s = spec.scale * o.zoom;
      const step = s * o.lift * HEIGHT;
      const reach = Math.ceil(Math.hypot(spec.w, spec.h) / 2 * s) + 2;
      const tall = Math.ceil((spec.slices + 1) * step) + 2;
      const pad = Math.ceil(o.outline || 0) + 2;
      const w = (reach + pad) * 2;
      const h = Math.ceil(reach * o.pitch) * 2 + tall + pad * 2;
      if (!stage || stage.width < w || stage.height < h) {
        stage = canvas(Math.max(w, stage ? stage.width : 0), Math.max(h, stage ? stage.height : 0));
        rim = canvas(stage.width, stage.height);
      }
      const sc = stage.getContext("2d");
      sc.setTransform(1, 0, 0, 1, 0, 0);
      sc.clearRect(0, 0, w, h);
      sc.imageSmoothingEnabled = false;
      const ox = pad + reach, oy = pad + Math.ceil(reach * o.pitch) + tall;
      const angle = heading - Math.PI / 2;
      const sub = Math.max(1, Math.ceil(step));
      for (let z = 0; z < spec.slices; z++) {
        for (let k = 0; k < sub; k++) {
          sc.setTransform(1, 0, 0, 1, ox, Math.round(oy - (z + k / sub) * step));
          sc.transform(s, 0, 0, o.pitch * s, 0, 0);
          sc.rotate(angle);
          slice(sc, z);
        }
      }
      const left = Math.round(x - ox), top = Math.round(y - oy);
      const line = Math.round(o.outline || 0);
      if (line > 0) {
        const rc = rim.getContext("2d");
        rc.globalCompositeOperation = "copy";
        rc.drawImage(stage, 0, 0);
        rc.globalCompositeOperation = "source-in";
        rc.fillStyle = "#141a20";
        rc.fillRect(0, 0, w, h);
        rc.globalCompositeOperation = "source-over";
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          target.drawImage(rim, 0, 0, w, h, left + dx * line, top + dy * line, w, h);
        }
      }
      target.drawImage(stage, 0, 0, w, h, left, top, w, h);
    }

    return {spec, load, view, shadow, draw, ready: () => image !== null};
  }

  const car = makeStack(CARS.ae86);
  const ghost = makeStack(CARS.ghost);

  root.PassAssets = {canvas, get, CARS, car, ghost, LIGHT_X, LIGHT_Y};
})(globalThis);
