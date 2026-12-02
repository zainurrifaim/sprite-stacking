
// Kasumi Pass: the car's driving model, in metres and seconds.
//
// A two-axle ("bicycle") model. Each axle's tyres make sideways force from their slip angle on
// a curve that peaks around 8 degrees and then falls away, so a car pushed past the grip slides
// rather than simply stopping turning. The load on each axle shifts with braking and throttle:
// braking into a corner lightens the rear and helps the car rotate. The AE86 is rear-wheel
// drive, so throttle uses up some of the rear tyres' grip. The handbrake locks the rear.
// Below walking pace the model blends to plain geometric steering, which has no slip at all.
//
// Barriers: guardrails and cut walls are found along the road by lateral offset, so the car
// can never tunnel through them. Hits push the car back, bleed speed, kick its yaw, and
// report contacts for sparks and dust.
(function (root) {
  "use strict";

  const T = PassTrack;
  const W = PassWorld;
  const {M, clamp, mix, smooth} = T;
  const G = 9.81;

  const SPEC = {
    front: 1.1,            // CG to front axle, m
    rear: 1.3,             // CG to rear axle, m
    cgHeight: 0.5,
    yawRadius2: 1.5,       // yaw inertia / mass, m²
    length: 4.2,
    width: 1.65,
    mu: 1.0,               // tyre friction on dry asphalt
    stiffness: 9,          // slip-curve B
    shapeFront: 1.42,      // slip-curve C: how far grip falls past the peak
    shapeRear: 1.28,       // the rear falls away less, so the car settles unless provoked
    engine: 4.3,           // m/s² of drive at low speed
    topSpeed: 56,
    brake: 9.6,
    brakeFront: 0.66,
    reverse: 3,
    drag: 0.00095,
    rolling: 0.15,
    lock: 0.56,            // steering lock at a standstill, rad
    maxSteer: 0.64,
  };
  const L = SPEC.front + SPEC.rear;

  const SURFACES = {
    asphalt: {grip: 1, drag: 0},
    shoulder: {grip: 0.94, drag: 0.15},
    grass: {grip: 0.6, drag: 1.8},
  };

  function surfaceAt(x, y) {
    const p = W.sample(x, y, scratch);
    const kind = p.d <= T.HALF ? "asphalt" : p.d <= W.EDGE ? "shoulder" : "grass";
    return {kind, z: p.h, ...SURFACES[kind]};
  }
  const scratch = {};

  // Sideways grip as a fraction of the most the tyre can give, by slip angle.
  function slipCurve(alpha, shape) {
    return Math.sin(shape * Math.atan(SPEC.stiffness * alpha));
  }

  function create() {
    return {x: 0, y: 0, z: 0, heading: 0, vx: 0, vy: 0, yaw: 0, steer: 0, wheel: 0, s: 0,
      lean: 0, grade: 0, slip: 0, speed: 0, forward: 0, accel: 0, lateral: 0,
      surface: "asphalt", offRoad: 0, lost: 0, contacts: [], impact: 0, gear: 1, rpm: 900, shift: 0,
      skidRear: 0, skidFront: 0, launch: 0};
  }

  // ---- Gearbox ------------------------------------------------------------------------------
  // For the tachometer and the engine note: a five-speed automatic with the 4A-GE's 7600 rpm
  // redline. Each gear's top speed in km/h at the redline. It shifts up near the redline and
  // down when the revs sag, and on the grid (held) the engine revs freely with the throttle.
  const GEARS = [0, 56, 92, 130, 168, 205];
  const IDLE = 900, REDLINE = 7600;

  function drivetrain(car, throttle, dt, held = false) {
    car.shift = Math.max(0, car.shift - dt);
    let target;
    if (held) {
      car.gear = 1;
      target = throttle ? REDLINE - 300 : IDLE;
      car.rpm += (target - car.rpm) * Math.min(1, dt * (throttle ? 4.5 : 3));
      return;
    }
    const kmh = Math.abs(car.forward) * 3.6;
    if (car.forward < -0.5) car.gear = -1;
    else if (car.gear < 1) car.gear = 1;
    if (car.gear >= 1 && car.shift === 0) {
      const now = kmh / GEARS[car.gear] * REDLINE;
      if (now > REDLINE - 250 && car.gear < 5) { car.gear++; car.shift = 0.25; }
      else if (car.gear > 1 && now < (throttle ? 4600 : 3300) && kmh / GEARS[car.gear - 1] * REDLINE < 6900) {
        car.gear--;
        car.shift = 0.25;
      }
    }
    const top = car.gear < 0 ? GEARS[1] : GEARS[car.gear];
    target = Math.max(IDLE + (throttle ? 1400 : 0), kmh / top * REDLINE);
    // Wheelspin or a slide lets the revs flare above the road speed.
    if (throttle && Math.abs(car.slip) > 0.2) target = Math.max(target, REDLINE * 0.82);
    target = Math.min(target, REDLINE + 150);
    car.rpm += (target - car.rpm) * Math.min(1, dt * 12);
  }

  // Put the car on the road at sample s, `lane` metres right of the centre line (negative is
  // left), facing along the road, at rest.
  function place(car, s, lane = 0) {
    const p = T.at(s);
    const x = p.x - Math.sin(p.heading) * lane * M, y = p.y + Math.cos(p.heading) * lane * M;
    Object.assign(car, {x, y, z: p.z, heading: p.heading, vx: 0, vy: 0, yaw: 0, steer: 0, wheel: 0,
      s, lean: 0, grade: 0, slip: 0, speed: 0, forward: 0, accel: 0, lateral: 0, offRoad: 0, lost: 0, impact: 0,
      gear: 1, rpm: IDLE, shift: 0, skidRear: 0, skidFront: 0, launch: 0});
    car.contacts.length = 0;
  }

  function update(car, input, dt) {
    const fx = Math.cos(car.heading), fy = Math.sin(car.heading);
    const rx = -fy, ry = fx;
    let u = car.vx * fx + car.vy * fy;      // forward speed
    let v = car.vx * rx + car.vy * ry;      // sideways speed, + to the right
    let r = car.yaw;                        // yaw rate, + turns right
    const ground = surfaceAt(car.x, car.y);
    car.surface = ground.kind;
    const mu = SPEC.mu * ground.grip;

    // Grade along the heading, as rise per metre.
    const ahead = W.heightAt(car.x + fx * M, car.y + fy * M);
    const behind = W.heightAt(car.x - fx * M, car.y - fy * M);
    car.grade = (ahead - behind) / (2 * M);
    const slope = -G * car.grade / Math.sqrt(1 + car.grade * car.grade);

    // Slip angle of the whole car, and how far into a slide it is.
    const beta = Math.atan2(v, Math.max(Math.abs(u), 1));
    const sliding = smooth(0.05, 0.25, Math.abs(beta)) * smooth(4, 8, u);

    // Steering. Keys move the wheel at a steady rate; lock falls with speed, except while
    // sliding, when the full lock is there for catching the slide. A light countersteer assist
    // turns the front wheels toward the direction of travel in a slide.
    const want = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const rate = want === 0 ? 7 : Math.sign(want) !== Math.sign(car.wheel) ? 9 : 5;
    car.wheel += clamp(want - car.wheel, -rate * dt, rate * dt);
    const lock = SPEC.lock / (1 + Math.max(0, u) / 8.5 * (1 - sliding));
    const delta = clamp(car.wheel * lock + beta * 0.65 * sliding, -SPEC.maxSteer, SPEC.maxSteer);
    car.steer = delta;

    // Axle loads, with weight moving forward under braking and back under power.
    const transfer = SPEC.cgHeight / L * car.accel;
    const nf = Math.max(0.25 * G, G * SPEC.rear / L - transfer);
    const nr = Math.max(0.25 * G, G * SPEC.front / L + transfer);

    // Longitudinal tyre forces (per unit mass).
    let fxFront = 0, fxRear = 0;
    const moving = Math.abs(u) > 0.4;
    if (input.throttle) {
      if (u > -0.5) fxRear += SPEC.engine * (1 - Math.pow(clamp(u / SPEC.topSpeed, 0, 1), 1.6));
      else {
        fxFront += SPEC.brake * SPEC.brakeFront;
        fxRear += SPEC.brake * (1 - SPEC.brakeFront);
      }
    }
    if (input.brake) {
      if (u > 0.5) {
        fxFront -= SPEC.brake * SPEC.brakeFront;
        fxRear -= SPEC.brake * (1 - SPEC.brakeFront);
      } else if (u > -8) fxRear -= SPEC.reverse;
    }
    if (input.handbrake && moving) fxRear = -Math.sign(u) * mu * nr * 0.75;
    fxFront = clamp(fxFront, -mu * nf, mu * nf);
    fxRear = clamp(fxRear, -mu * nr, mu * nr);

    // Sideways tyre forces from slip angles. Each axle shares its grip between driving or
    // braking and cornering; the locked rear under handbrake has much less to give.
    const speed = Math.max(Math.abs(u), 1);
    const alphaF = Math.atan2(v + SPEC.front * r, speed) - delta * Math.sign(u || 1);
    const alphaR = Math.atan2(v - SPEC.rear * r, speed);
    const capF = mu * nf * Math.sqrt(Math.max(0.05, 1 - (fxFront / (mu * nf)) ** 2));
    // Power eats rear grip most in the low, slow corners where the engine pulls hardest.
    const powerShare = mix(0.85, 0.45, smooth(12, 26, u));
    const capR = mu * nr * Math.sqrt(Math.max(0.05, 1 - (powerShare * fxRear / (mu * nr)) ** 2)) *
      (input.handbrake && moving ? 0.42 : 1);
    const fyFront = -capF * slipCurve(alphaF, SPEC.shapeFront);
    const fyRear = -capR * slipCurve(alphaR, SPEC.shapeRear);

    // Resistances act along the direction of travel.
    const resist = SPEC.drag * u * Math.abs(u) + Math.sign(u) * (SPEC.rolling + ground.drag) *
      Math.min(1, Math.abs(u) / 0.5);
    const cos = Math.cos(delta), sin = Math.sin(delta);
    const ax = fxRear + fxFront * cos - fyFront * sin + slope - resist;
    const ay = fyFront * cos + fxFront * sin + fyRear;
    let torque = (SPEC.front * (fyFront * cos + fxFront * sin) - SPEC.rear * fyRear) / SPEC.yawRadius2;
    // A light yaw damper pulls the rotation toward what the front wheels ask for, within the
    // grip, so a keyboard flick at speed settles instead of fishtailing. It lets go under the
    // handbrake and fades as you hold the wheel into a slide.
    if (!(input.handbrake && moving)) {
      const limit = mu * G / Math.max(Math.abs(u), 1);
      const asked = clamp(u / L * Math.tan(delta), -limit, limit);
      torque -= (r - asked) * 2.4 * (1 - 0.6 * Math.abs(car.wheel)) * smooth(3, 8, u);
    }

    // Integrate in the car's frame, then blend toward pure steering geometry at low speed.
    const before = u;
    u += (ax + v * r) * dt;
    v += (ay - u * r) * dt;
    r += torque * dt;
    // Rolling resistance and drag alone never push the car backwards.
    if (!input.throttle && !input.brake && before !== 0 && Math.sign(u) !== Math.sign(before) &&
      Math.abs(slope) < SPEC.rolling + ground.drag) u = 0;
    const dynamic = smooth(2.5, 6, u);
    const rk = u / L * Math.tan(delta);
    r = mix(rk, r, dynamic);
    v = mix(SPEC.rear * rk, v, dynamic);

    car.heading += r * dt;
    const nfx = Math.cos(car.heading), nfy = Math.sin(car.heading);
    car.vx = nfx * u - nfy * v;
    car.vy = nfy * u + nfx * v;
    car.yaw = r;
    car.x += car.vx * M * dt;
    car.y += car.vy * M * dt;

    collide(car, dt);

    const after = surfaceAt(car.x, car.y);
    car.z = after.z;
    const hf = Math.cos(car.heading), hs = Math.sin(car.heading);
    car.forward = car.vx * hf + car.vy * hs;
    car.speed = Math.hypot(car.vx, car.vy);
    car.slip = Math.atan2(car.vx * -hs + car.vy * hf, Math.max(Math.abs(car.forward), 1));
    car.accel += (ax - car.accel) * Math.min(1, dt * 10);

    // How hard each axle's tyres are scrubbing, 0 to 1, for skid marks, smoke and squeal. The
    // rear also smokes when locked by the handbrake and when spinning up on a hot launch.
    const rolling = smooth(1.5, 4, Math.abs(u));
    let rearSkid = smooth(0.1, 0.3, Math.abs(alphaR)) * rolling;
    if (input.handbrake && Math.abs(u) > 2) rearSkid = Math.max(rearSkid, 0.85);
    if (car.launch > 0) {
      car.launch = input.throttle ? Math.max(0, car.launch - dt) : 0;
      if (input.throttle && u < 9) rearSkid = Math.max(rearSkid, car.launch);
    }
    car.skidRear = rearSkid;
    car.skidFront = smooth(0.12, 0.32, Math.abs(alphaF)) * rolling;
    car.lateral += (ay - car.lateral) * Math.min(1, dt * 10);

    // Progress along the road, found near the last known point so crossings never confuse it.
    const near = T.nearestAround(car.x, car.y, car.s, 40);
    if (near.d < T.REACH) car.s = near.s;
    car.offRoad = near.d > W.EDGE ? near.d : 0;
    car.lost = near.d > W.EDGE + 9 * M ? car.lost + dt : 0;

    // Body roll leans out of the turn with sideways load.
    car.lean += (clamp(-car.lateral / G, -1.3, 1.3) * 2.4 - car.lean) * Math.min(1, dt * 7);
    drivetrain(car, input.throttle, dt);
  }

  // ---- Barriers -----------------------------------------------------------------------------

  // Six points round the body: the corners and the middle of each side, in metres from the CG.
  const HULL = [[2.1, 0.8], [2.1, -0.8], [-2.1, 0.8], [-2.1, -0.8], [0, 0.84], [0, -0.84]];
  const RESTITUTION = {1: 0.3, 2: 0.18};     // rails give a little, walls barely
  const FRICTION = {1: 0.3, 2: 0.45};        // sliding friction against the barrier
  const SCRAPE = 2.2;                        // m/s² lost while rubbing along a barrier

  function collide(car, dt) {
    car.contacts.length = 0;
    let touching = false;
    for (const [a, b] of HULL) {
      const fx = Math.cos(car.heading), fy = Math.sin(car.heading);
      const px = car.x + (fx * a - fy * b) * M, py = car.y + (fy * a + fx * b) * M;
      // Copy the shared search result before anything else can run a search.
      const found = T.nearestAround(px, py, car.s, 30);
      const near = {d: found.d, s: found.s, side: found.side, i: found.i, z: found.z};
      if (near.d > T.REACH) continue;
      const sideSign = near.side >= 0 ? 1 : -1;
      const code = W.barrierAt(near.s, sideSign);
      if (code === W.OPEN) continue;
      const limit = code === W.RAIL ? W.RAIL_OFFSET : W.WALL_OFFSET;
      const depth = Math.abs(near.side) - limit;
      if (depth <= 0) continue;
      // Normal pointing back toward the road, from the road's direction at that point.
      const h = T.hs[near.i];
      const nx = Math.sin(h) * sideSign, ny = -Math.cos(h) * sideSign;
      car.x += nx * depth;
      car.y += ny * depth;
      // Velocity of the touching point: the body's plus its spin.
      const ox = (fx * a - fy * b), oy = (fy * a + fx * b);
      const pvx = car.vx - car.yaw * oy, pvy = car.vy + car.yaw * ox;
      const vn = pvx * nx + pvy * ny;
      touching = true;
      if (vn >= 0) continue;
      // Impulse along the normal, shared between the body and its spin.
      const arm = ox * ny - oy * nx;
      const e = RESTITUTION[code];
      const j = -(1 + e) * vn / (1 + arm * arm / SPEC.yawRadius2);
      car.vx += j * nx;
      car.vy += j * ny;
      car.yaw += j * arm / SPEC.yawRadius2;
      // Friction against the barrier takes speed along it, in proportion to how hard it hit.
      const tx = -ny, ty = nx;
      const vt = car.vx * tx + car.vy * ty;
      const cut = Math.min(Math.abs(vt), FRICTION[code] * j) * Math.sign(vt);
      car.vx -= cut * tx;
      car.vy -= cut * ty;
      car.impact = Math.max(car.impact, -vn);
      car.contacts.push({x: px + nx * depth, y: py + ny * depth, z: near.z, kind: code, hit: -vn,
        slide: Math.abs(vt), tx: vt >= 0 ? tx : -tx, ty: vt >= 0 ? ty : -ty, nx, ny});
    }
    // Rubbing along a barrier costs a little speed every moment it lasts.
    if (touching) {
      const v = Math.hypot(car.vx, car.vy);
      if (v > 0) {
        const keep = Math.max(0, v - SCRAPE * dt) / v;
        car.vx *= keep;
        car.vy *= keep;
      }
    }
  }

  // ---- Car against car ----------------------------------------------------------------------
  // Each body is three circles along its length. Overlaps are pushed apart evenly, and closing
  // speed at the touching point is traded between the cars (equal masses) with a little
  // bounce, spin from off-centre hits, and a little rubbing friction. Returns the contacts, in
  // the same shape as barrier contacts, for sparks and sound.
  const BODY = [-1.45, 0, 1.45];
  const BODY_RADIUS = 0.86;
  const CAR_RESTITUTION = 0.25;

  function collideCars(a, b) {
    const hits = [];
    if (Math.hypot(a.x - b.x, a.y - b.y) > 6 * M) return hits;
    for (const da of BODY) {
      for (const db of BODY) {
        const fa = [Math.cos(a.heading), Math.sin(a.heading)], fb = [Math.cos(b.heading), Math.sin(b.heading)];
        const ax = a.x + fa[0] * da * M, ay = a.y + fa[1] * da * M;
        const bx = b.x + fb[0] * db * M, by = b.y + fb[1] * db * M;
        const dx = ax - bx, dy = ay - by;
        const dist = Math.hypot(dx, dy);
        const overlap = 2 * BODY_RADIUS * M - dist;
        if (overlap <= 0 || dist === 0) continue;
        const nx = dx / dist, ny = dy / dist;
        a.x += nx * overlap / 2; a.y += ny * overlap / 2;
        b.x -= nx * overlap / 2; b.y -= ny * overlap / 2;
        // Offsets of the touching point from each car's centre, in metres.
        const cx = (ax + bx) / 2, cy = (ay + by) / 2;
        const rax = (cx - a.x) / M, ray = (cy - a.y) / M, rbx = (cx - b.x) / M, rby = (cy - b.y) / M;
        const vax = a.vx - a.yaw * ray, vay = a.vy + a.yaw * rax;
        const vbx = b.vx - b.yaw * rby, vby = b.vy + b.yaw * rbx;
        const vn = (vax - vbx) * nx + (vay - vby) * ny;
        if (vn >= 0) continue;
        const armA = rax * ny - ray * nx, armB = rbx * ny - rby * nx;
        const j = -(1 + CAR_RESTITUTION) * vn / (2 + (armA * armA + armB * armB) / SPEC.yawRadius2);
        a.vx += j * nx; a.vy += j * ny; a.yaw += j * armA / SPEC.yawRadius2;
        b.vx -= j * nx; b.vy -= j * ny; b.yaw -= j * armB / SPEC.yawRadius2;
        // Rubbing friction along the contact.
        const tx = -ny, ty = nx;
        const vt = (vax - vbx) * tx + (vay - vby) * ty;
        const cut = Math.min(Math.abs(vt) / 2, 0.3 * j) * Math.sign(vt);
        a.vx -= cut * tx; a.vy -= cut * ty;
        b.vx += cut * tx; b.vy += cut * ty;
        a.impact = Math.max(a.impact, -vn);
        b.impact = Math.max(b.impact, -vn);
        hits.push({x: cx, y: cy, z: (a.z + b.z) / 2, kind: 1, hit: -vn, slide: Math.abs(vt),
          tx: vt >= 0 ? tx : -tx, ty: vt >= 0 ? ty : -ty, nx, ny});
      }
    }
    return hits;
  }

  root.PassCar = {SPEC, GEARS, IDLE, REDLINE, create, place, update, drivetrain, slipCurve, collideCars};
})(globalThis);
