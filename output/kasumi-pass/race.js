
// Kasumi Pass: the run. A run goes grid → countdown → running → finished. Time is counted in
// physics steps, so it never depends on the frame rate, and every sector line and the finish
// are timed to the exact point the car crossed them between two steps. The run is sampled 20
// times a second; the best run is kept in localStorage and replayed as a ghost, and it gives a
// live delta: how far ahead or behind you are at this point on the road.
(function (root) {
  "use strict";

  const T = PassTrack;
  const RATE = 20;              // ghost samples per second
  const FIELDS = 7;             // x, y, z, heading, lean, grade, s
  const COUNTDOWN = 3;
  const hairpins = T.corners.filter(c => c.tag === "hairpin");
  // Sector 1: the summit run to the hairpins. Sector 2: the five hairpins. Sector 3: the
  // S-bends and the run out to the finish.
  const LINES = [hairpins[0].start - 40, hairpins[hairpins.length - 1].end + 40, T.FINISH_INDEX];
  const SECTORS = ["Summit", "Hairpins", "Foothills"];
  const START_S = T.START_INDEX - 3;
  const KEY = `kasumi-pass/best/v1/${T.COUNT}-${T.START_INDEX}-${T.FINISH_INDEX}`;

  function create(best = null) {
    return {state: "grid", time: 0, countdown: COUNTDOWN, splits: [], next: 0, finishTime: null,
      samples: [], clock: 0, last: null, best, improved: false, recorded: false, invalid: false};
  }

  function startCountdown(race) {
    if (race.state === "grid") race.state = "countdown";
  }

  // Advance the countdown by dt; returns "go" on the step the run starts, and takes the first
  // ghost sample from the car on the line.
  function count(race, dt, car) {
    if (race.state !== "countdown") return null;
    race.countdown -= dt;
    if (race.countdown > 0) return null;
    race.state = "running";
    race.time = 0;
    race.clock = 0;
    race.last = pose(car);
    race.samples = race.last.slice();
    return "go";
  }

  function pose(car) {
    return [car.x, car.y, car.z, car.heading, car.lean, car.grade, car.s];
  }

  // Record the pose at a sample instant `back` seconds before now, interpolated between the
  // pose before this step and the pose after it, so sample k is exactly at k / RATE seconds.
  function sample(race, now, back, dt) {
    const u = dt > 0 ? 1 - back / dt : 1;
    const before = race.last;
    for (let k = 0; k < FIELDS; k++) {
      const a = before[k];
      let b = now[k];
      if (k === 3) b = a + Math.atan2(Math.sin(b - a), Math.cos(b - a));
      race.samples.push(a + (b - a) * u);
    }
  }

  // Seconds the recording carries on past the finish, so the ghost drives through the line.
  const RUN_OUT = 1.5;

  // One physics step, after the car has moved from sBefore to car.s. Returns an event when a
  // line was crossed, {kind: "split" | "finish", index, time}, and {kind: "recorded"} once the
  // recording past the finish is complete.
  function step(race, car, dt, sBefore) {
    const recording = race.state === "running" || (race.state === "finished" && !race.recorded);
    if (!recording) return null;
    // A car that jumps along the road (it can only be moved there, not driven) voids the run.
    // This compares with where the last step left the car, so a jump between frames counts.
    // Recovering with R puts the car back at the same point, so it never trips this.
    if (race.last && car.s - race.last[6] > 25) race.invalid = true;
    const now = pose(car);
    race.time += dt;
    race.clock += dt;
    while (race.clock >= 1 / RATE - 1e-9) {
      race.clock -= 1 / RATE;
      sample(race, now, Math.max(0, race.clock), dt);
    }
    race.last = now;
    if (race.state === "finished") {
      if (race.time < race.finishTime + RUN_OUT) return null;
      race.recorded = true;
      return {kind: "recorded"};
    }
    const line = LINES[race.next];
    if (sBefore < line && car.s >= line) {
      const part = car.s > sBefore ? (line - sBefore) / (car.s - sBefore) : 1;
      const time = race.time - dt * (1 - part);
      race.splits.push(time);
      race.next++;
      if (race.next === LINES.length) {
        race.state = "finished";
        race.finishTime = time;
        race.improved = !race.invalid && (!race.best || time < race.best.time);
        return {kind: "finish", index: race.next - 1, time};
      }
      return {kind: "split", index: race.next - 1, time};
    }
    return null;
  }

  // Time of each sector on its own, from cumulative split times.
  function sectorTimes(splits) {
    return splits.map((t, i) => t - (i ? splits[i - 1] : 0));
  }

  // ---- The best run --------------------------------------------------------------------------

  function fromRace(race) {
    const data = new Float32Array(race.samples);
    return prepare({time: race.finishTime, splits: race.splits.slice(), date: Date.now(), data});
  }

  // Precompute the furthest point reached by each sample, so the time at a point on the road
  // can be found by binary search even if the run briefly went backwards.
  function prepare(best) {
    const n = best.data.length / FIELDS;
    best.count = n;
    best.reach = new Float32Array(n);
    let far = -Infinity;
    for (let i = 0; i < n; i++) {
      far = Math.max(far, best.data[i * FIELDS + 6]);
      best.reach[i] = far;
    }
    return best;
  }

  // The best run's time when it first reached road position s.
  function timeAt(best, s) {
    const {reach, count} = best;
    if (s <= reach[0]) return 0;
    if (s >= reach[count - 1]) return best.time;
    let lo = 0, hi = count - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (reach[mid] < s) lo = mid; else hi = mid;
    }
    const span = reach[hi] - reach[lo];
    const part = span > 0 ? (s - reach[lo]) / span : 0;
    return Math.min(best.time, (lo + part) / RATE);
  }

  // How far ahead (negative) or behind (positive) the current run is, in seconds.
  function delta(race, s) {
    if (!race.best || race.state !== "running") return null;
    return race.time - timeAt(race.best, s);
  }

  // The ghost's pose at time t, interpolated between samples.
  function ghostAt(best, t) {
    const d = best.data;
    const f = T.clamp(t * RATE, 0, best.count - 1);
    const i = Math.min(best.count - 2, Math.floor(f)), u = f - i;
    const a = i * FIELDS, b = a + FIELDS;
    let turn = d[b + 3] - d[a + 3];
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    return {x: T.mix(d[a], d[b], u), y: T.mix(d[a + 1], d[b + 1], u), z: T.mix(d[a + 2], d[b + 2], u),
      heading: d[a + 3] + turn * u, lean: T.mix(d[a + 4], d[b + 4], u), grade: T.mix(d[a + 5], d[b + 5], u),
      s: T.mix(d[a + 6], d[b + 6], u)};
  }

  function encode(best) {
    const bytes = new Uint8Array(best.data.buffer, best.data.byteOffset, best.data.byteLength);
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return JSON.stringify({time: best.time, splits: best.splits, date: best.date, data: btoa(text)});
  }

  function decode(json) {
    const raw = JSON.parse(json);
    const text = atob(raw.data);
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
    const data = new Float32Array(bytes.buffer);
    if (!(raw.time > 0) || raw.splits.length !== LINES.length || data.length % FIELDS) throw new Error("bad ghost");
    return prepare({time: raw.time, splits: raw.splits, date: raw.date, data});
  }

  function load(storage) {
    try {
      const json = storage && storage.getItem(KEY);
      return json ? decode(json) : null;
    } catch {
      return null;
    }
  }

  function save(storage, best) {
    try {
      storage.setItem(KEY, encode(best));
      return true;
    } catch {
      return false;
    }
  }

  function format(t, sign = false) {
    if (t == null || !isFinite(t)) return "–:––.–––";
    const neg = t < 0;
    const a = Math.abs(t);
    const m = Math.floor(a / 60), s = a - m * 60;
    const body = sign ? (m ? `${m}:${s.toFixed(3).padStart(6, "0")}` : s.toFixed(3)) :
      `${m}:${s.toFixed(3).padStart(6, "0")}`;
    return (neg ? "−" : sign ? "+" : "") + body;
  }

  root.PassRace = {RATE, FIELDS, COUNTDOWN, LINES, SECTORS, START_S, KEY,
    create, startCountdown, count, step, sectorTimes, fromRace, timeAt, delta, ghostAt,
    encode, decode, load, save, format};
})(globalThis);
