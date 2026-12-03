
// Kasumi Pass: the game. Streams terrain chunks around the camera, draws the ground, trees,
// guardrails and the car in depth order, and runs the car and a look-ahead camera.
(function () {
  "use strict";

  const T = PassTrack;
  const W = PassWorld;
  const A = PassAssets;
  const C = PassCar;
  const R = PassRace;
  const {M, clamp, mix} = T;
  const $ = id => document.getElementById(id);
  // index.html loads every script with a version query (?v=…) so an update is never mixed
  // with stale cached files; the terrain worker gets the same one.
  const VERSION = document.currentScript ? new URL(document.currentScript.src).search : "";
  const canvas = $("world");
  const ctx = canvas.getContext("2d", {alpha: false});
  const keys = new Set();
  // Fingers on the touch pedals: pointer id -> the button it is pressing now.
  const touchPointers = new Map();
  const coarse = window.matchMedia ? window.matchMedia("(pointer: coarse)") : {matches: false};
  const DRIVE_KEYS = ["KeyW", "KeyA", "KeyS", "KeyD", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"];

  const CHUNK = W.CHUNK;
  const CACHE_LIMIT = 90;
  const tiles = new Map();
  const inFlight = new Set();
  let queue = [];
  const workers = [];
  let frameList = [];
  let scale = 1;
  const camera = {x: 0, y: 0};
  const car = C.create();
  let carReady = false;
  let loadError = null;
  let paused = false;
  let last = performance.now();
  let lastHud = 0;
  // Sparks and dust from barrier hits: world position, height above the ground, velocity.
  const particles = [];
  let shake = 0;
  let stuck = 0;
  let flashText = "";
  let flashUntil = 0;

  // The run, the best run on record (its ghost and live delta), and the ghost setting.
  const storage = (() => {
    try { return window.localStorage; } catch { return null; }
  })();
  let best = R.load(storage);
  let race = R.create(best);
  let ghostOn = (() => {
    try { return storage?.getItem("kasumi-pass/ghost") !== "off"; } catch { return true; }
  })();
  let ghostReady = false;
  let ghostClock = 0;
  let goUntil = 0;
  let splitUntil = 0;

  // Atmosphere: night, mist and sound, remembered between visits.
  const E = PassEffects;
  const S = PassAudio;
  const settings = (() => {
    const fallback = {night: false, mist: false, sound: true, music: true, mode: "trial", pace: "medium", hud: "full"};
    try { return {...fallback, ...JSON.parse(storage?.getItem("kasumi-pass/settings") || "{}")}; } catch { return fallback; }
  })();
  const skids = E.createSkids(tiles);
  const smoke = E.createSmoke();
  const night = E.createNight();
  const mist = E.createMist();
  const lamps = W.lamps();
  let clock = 0;
  let lastBeep = 0;
  let hitCooldown = 0;
  S.setMuted(!settings.sound);

  // Battle mode: the rival in the red Crimson GT, side by side on the grid. Each car's time at
  // every metre of road gives the live gap between them.
  const V = PassRival;
  const LANE = V.LANE;
  const rival = C.create();
  let brain = null;
  let rivalInput = {};
  let rivalFinish = null;
  let leader = 0;
  const reachedAt = {me: new Float32Array(T.COUNT).fill(NaN), rival: new Float32Array(T.COUNT).fill(NaN)};
  const skidsRival = E.createSkids(tiles);
  const smokeRival = E.createSmoke();
  const battle = () => settings.mode === "battle";

  // The garage: the game opens close in on the AE86 parked on the start line, seen from low
  // at its front corner. Drag to turn it (A/D or the arrows too); left alone it turns slowly by
  // itself. Start pulls the camera back to the driving view and the countdown begins.
  const M_ = PassMusic;
  const reducedMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : {matches: false};
  // Camera elevation above the ground, in radians. The world is drawn from asin(PITCH), about
  // 49°; the garage starts lower, nearer the photo-shoot angle, and can be tilted in this range.
  const WORLD_ELEV = Math.asin(W.PITCH);
  const ELEV_RANGE = [0.4, 1.05];
  // Projected height per unit for an elevation, scaled so WORLD_ELEV gives the world's LIFT.
  const LIFT_K = W.LIFT / Math.cos(WORLD_ELEV);
  const garage = {on: true, yaw: 0.6, yawVel: 0, elev: 0.55, idle: 0, drag: null, zoom: null};
  const backdrop = {sharp: A.canvas(1, 1), soft: A.canvas(1, 1)};

  // Guardrail pieces, bucketed by chunk so only nearby ones are drawn.
  const rails = new Map();
  for (const piece of W.barriers().pieces) {
    const key = Math.floor(piece.x / CHUNK) + "," + Math.floor(piece.y / CHUNK);
    if (!rails.has(key)) rails.set(key, []);
    rails.get(key).push(piece);
  }

  // ---- Setup -------------------------------------------------------------------------------

  function resize() {
    scale = Math.max(1, Math.ceil(canvas.clientWidth / 1000));
    canvas.width = Math.ceil(canvas.clientWidth / scale);
    canvas.height = Math.ceil(canvas.clientHeight / scale);
    ctx.imageSmoothingEnabled = false;
  }

  // Back to the start line for a fresh run.
  function reset() {
    commitBest();
    C.place(car, R.START_S, battle() ? -LANE : 0);
    if (battle()) {
      C.place(rival, R.START_S, LANE);
      brain = V.create(settings.pace, LANE);
    } else brain = null;
    rivalFinish = null;
    rivalInput = {};
    leader = 0;
    reachedAt.me.fill(NaN);
    reachedAt.rival.fill(NaN);
    smokeRival.clear();
    skidsRival.breakChains();
    follow(0, true);
    particles.length = 0;
    smoke.clear();
    skids.breakChains();
    lastBeep = 0;
    race = R.create(best);
    ghostClock = 0;
    goUntil = splitUntil = 0;
    $("results").hidden = true;
    $("countdown").hidden = true;
    showIntro();
    resetSectors();
    lastHud = 0;
  }

  // A clean run by the rival at each pace, measured offline, so you know what you're up against.
  const PACE_TIMES = {easy: "about 2:06", medium: "about 1:58", hard: "about 1:54"};

  function showIntro() {
    // In the garage (or on the way out of it) the garage panel stands in for the start panel.
    $("intro").hidden = garage.on || !!garage.zoom;
    $("intro").dataset.mode = settings.mode;
    $("garage").dataset.mode = settings.mode;
    let line;
    if (battle()) {
      setText($("intro-title"), "Touge battle");
      line = `Rival: Crimson GT on ${V.PACES[settings.pace].name} · clean runs ${PACE_TIMES[settings.pace]}`;
    } else {
      setText($("intro-title"), "Summit start line");
      line = best ? "Best " + R.format(best.time) + (ghostOn ? " · its ghost runs with you" : "") :
        "No time set yet · your first finish becomes the ghost to beat";
    }
    setText($("intro-best"), line);
    setText($("garage-best"), line);
    syncToggles();
  }

  // ---- Garage ------------------------------------------------------------------------------

  function enterGarage() {
    garage.on = true;
    garage.zoom = null;
    garage.space = null;
    garage.idle = 0;
    garage.yawVel = 0;
    document.body.dataset.scene = "garage";
    $("garage").hidden = false;
    $("intro").hidden = true;
    $("countdown").hidden = true;
  }

  // Start from the garage: the camera pulls back to the driving view, then the countdown runs.
  function beginZoom() {
    if (!carReady || !garage.on) return;
    garage.on = false;
    garage.drag = null;
    garage.zoom = {t: 0, yaw: garage.yaw, elev: garage.elev, duration: reducedMotion.matches ? 0.35 : 1.7};
    document.body.dataset.scene = "zoom";
    $("garage").hidden = true;
  }

  function endZoom() {
    garage.zoom = null;
    document.body.dataset.scene = "";
    startRun();
  }

  // Turning the car by drag, keys, its own momentum, or slowly by itself when left alone.
  function updateGarage(dt) {
    if (garage.zoom) {
      garage.zoom.t += dt / garage.zoom.duration;
      // The HUD fades in over the last part of the move.
      if (garage.zoom.t > 0.7 && document.body.dataset.scene === "zoom") document.body.dataset.scene = "";
      if (garage.zoom.t >= 1) endZoom();
      return;
    }
    if (!garage.on) return;
    const turn = (held("KeyD") || held("ArrowRight") ? 1 : 0) - (held("KeyA") || held("ArrowLeft") ? 1 : 0);
    if (turn) {
      garage.yawVel = turn * 1.8;
      garage.idle = 0;
    }
    if (garage.drag) garage.idle = 0;
    else {
      garage.idle += dt;
      // Momentum dies away, then the slow showroom turn takes over.
      const auto = garage.idle > 2.5 ? Math.min(1, (garage.idle - 2.5) / 1.5) * 0.32 : 0;
      garage.yawVel = turn ? garage.yawVel : mix(garage.yawVel, auto, 1 - Math.exp(-dt * 2.2));
      garage.yaw += garage.yawVel * dt;
    }
  }

  // The middle of the road on the start line, where the garage backdrop is centred.
  let roadCentre = null;
  function startCentre() {
    if (!roadCentre) {
      const probe = C.create();
      C.place(probe, R.START_S, 0);
      roadCentre = {x: probe.x, y: probe.y, z: probe.z};
    }
    return roadCentre;
  }

  // The space the title and the start panel leave free for the car, in canvas pixels. It is
  // measured when the garage opens and when the window changes size, and then held, so
  // nothing in the panel (a mode switch, a longer line of text) can move the car or the
  // scenery behind it.
  function measureSpace() {
    const box = canvas.getBoundingClientRect();
    const head = document.querySelector(".garage-head").getBoundingClientRect();
    const panel = document.querySelector(".garage-panel").getBoundingClientRect();
    const hint = document.querySelector(".garage-hint").getBoundingClientRect();
    if (!box.width || !panel.height) return null;
    // Beside the car (wide screens) the panel starts right of the middle; under it (phones and
    // squarer windows) it is centred. Its height says nothing: on a short window a panel
    // under the car can reach above the middle of the screen.
    const beside = panel.left > box.left + box.width * 0.45;
    const left = beside ? Math.max(0, head.left - 40) : 0;
    const right = beside ? panel.left - 12 : box.width;
    const top = head.bottom + 6;
    const bottom = (beside ? hint.top : Math.min(panel.top, hint.top)) - 4;
    return {left: left / scale, right: right / scale, top: top / scale, bottom: bottom / scale};
  }

  // Where the car stands in the garage and how big: centred in the free space, as large as
  // fits at any angle at the current tilt.
  function measureGarage() {
    if (!garage.space) garage.space = measureSpace();
    const space = garage.space || {left: 0, right: canvas.width, top: 0, bottom: canvas.height};
    const {left, right, top, bottom} = space;
    const w = Math.max(40 / scale, right - left), h = Math.max(40 / scale, bottom - top);
    const spec = A.car.spec;
    const length = spec.h * spec.scale;
    // At the garage's tilt the car is `length` wide side-on, and about `tall` from roof to
    // nose when it points at the camera.
    const pitch = Math.sin(garage.elev), lift = Math.cos(garage.elev) * LIFT_K;
    const rise = spec.slices * spec.scale * lift * 1.3;
    const tall = length * pitch + rise;
    const zoom = clamp(Math.min(w * 0.78 / length, h * 0.86 / tall), 1.6, 9);
    // The ground centre sits a little below the middle, since the body rises above it.
    return {zoom, x: (left + right) / 2, y: (top + bottom) / 2 + rise * zoom * 0.5};
  }

  const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const turnBetween = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

  // Draw the garage over a finished world frame (drawn without the car): the world blown up
  // around the car, softened and darkened, then the car itself at showroom size. `u` runs from
  // 0 (the garage) to 1 (the driving view), where everything matches the normal frame.
  function drawGarage(frame) {
    const u = garage.zoom ? ease(clamp(garage.zoom.t, 0, 1)) : 0;
    const W_ = canvas.width, H_ = canvas.height;
    const spec = A.car.spec;
    const length = spec.h * spec.scale;
    if (garage.on || !garage.home) garage.home = measureGarage();
    const home = garage.home;
    const zoom = Math.pow(home.zoom, 1 - u);
    const carX = car.x + frame.ox, carY = W.groundY(car.y, car.z) + frame.oy;
    const ax = mix(home.x, carX, u), ay = mix(home.y, carY, u);
    // The backdrop is centred on the middle of the road at the start line, not on the car,
    // which sits a lane over in a battle; so the garage looks the same in either mode. It
    // slides over to the car as the camera pulls back.
    const road = startCentre();
    const focusX = mix(road.x + frame.ox, carX, u), focusY = mix(W.groundY(road.y, road.z) + frame.oy, carY, u);

    // The world around the car, blown up. A copy shrunk to a quarter and stretched back with
    // smoothing gives the soft, out-of-focus version, which fades as the camera pulls back.
    for (const c of [backdrop.sharp]) {
      if (c.width !== W_ || c.height !== H_) { c.width = W_; c.height = H_; }
    }
    const sharp = backdrop.sharp.getContext("2d");
    sharp.drawImage(canvas, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#0b1310";
    ctx.fillRect(0, 0, W_, H_);
    // Keep the blown-up copy over every edge of the screen in the garage, so no dark band can
    // show at the side of a short or narrow window. The nudge lets go as the camera pulls back,
    // where the copy lines up exactly with the world again.
    let dx = ax - zoom * focusX, dy = ay - zoom * focusY;
    const hold = (1 - u) * (1 - u);
    dx = mix(dx, clamp(dx, W_ - W_ * zoom, 0), hold);
    dy = mix(dy, clamp(dy, H_ - H_ * zoom, 0), hold);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(backdrop.sharp, dx, dy, W_ * zoom, H_ * zoom);
    if (u < 0.98) {
      const sw = Math.max(1, Math.round(W_ / 5)), sh = Math.max(1, Math.round(H_ / 5));
      if (backdrop.soft.width !== sw || backdrop.soft.height !== sh) { backdrop.soft.width = sw; backdrop.soft.height = sh; }
      const soft = backdrop.soft.getContext("2d");
      soft.imageSmoothingEnabled = true;
      soft.drawImage(canvas, 0, 0, sw, sh);
      ctx.imageSmoothingEnabled = true;
      ctx.globalAlpha = 1 - u;
      ctx.drawImage(backdrop.soft, 0, 0, W_, H_);
      ctx.globalAlpha = 1;
      ctx.imageSmoothingEnabled = false;
      // Darken toward the edges, with a pool of light where the car stands.
      const dim = 1 - u;
      const light = ctx.createRadialGradient(ax, ay - length * zoom * 0.1, 0, ax, ay, Math.max(W_, H_) * 0.75);
      light.addColorStop(0, `rgba(255, 240, 214, ${0.08 * dim})`);
      light.addColorStop(0.3, `rgba(8, 13, 10, ${0.18 * dim})`);
      light.addColorStop(1, `rgba(4, 8, 6, ${0.62 * dim})`);
      ctx.fillStyle = light;
      ctx.fillRect(0, 0, W_, H_);
    }
    if (!carReady) return;

    const yaw = garage.zoom ? garage.zoom.yaw + turnBetween(garage.zoom.yaw, car.heading) * u : garage.yaw;
    const elev = garage.zoom ? mix(garage.zoom.elev, WORLD_ELEV, u) : garage.elev;
    const pitch = Math.sin(elev), lift = Math.cos(elev) * LIFT_K;
    // A soft shadow under the car, which hands over to the world's own shadow at the end.
    ctx.globalAlpha = 0.5 * (1 - u) + 0.42 * u;
    if (u < 1) {
      ctx.fillStyle = "#050806";
      ctx.beginPath();
      ctx.ellipse(ax, ay + 2, length * zoom * 0.56, Math.max(2, length * zoom * 0.56 * pitch * 0.62), 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    A.car.draw(ctx, ax, ay, yaw, {zoom, pitch, lift, outline: Math.max(1, Math.round(zoom * 0.35))});
  }

  // Dragging on the road turns the car (side to side) and tilts the camera (up and down).
  canvas.addEventListener("pointerdown", event => {
    if (garage.zoom) { garage.zoom.t = Math.max(garage.zoom.t, 1); return; }
    if (!garage.on) return;
    garage.drag = {id: event.pointerId, x: event.clientX, y: event.clientY, t: event.timeStamp};
    garage.yawVel = 0;
    try { canvas.setPointerCapture(event.pointerId); } catch {}
  });
  canvas.addEventListener("pointermove", event => {
    const drag = garage.drag;
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    const dt = Math.max(0.008, (event.timeStamp - drag.t) / 1000);
    const turn = -dx * 0.011;
    garage.yaw += turn;
    garage.yawVel = mix(garage.yawVel, turn / dt, 0.5);
    garage.elev = clamp(garage.elev + dy * 0.004, ELEV_RANGE[0], ELEV_RANGE[1]);
    Object.assign(drag, {x: event.clientX, y: event.clientY, t: event.timeStamp});
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    canvas.addEventListener(type, event => {
      if (!garage.drag || garage.drag.id !== event.pointerId) return;
      // A flick keeps turning; a drag that stopped before letting go doesn't.
      if (event.timeStamp - garage.drag.t > 80) garage.yawVel = 0;
      garage.yawVel = clamp(garage.yawVel, -9, 9);
      garage.drag = null;
    });
  }

  // Mode and pace can only change on the grid; the cars line up again for the new choice.
  function setMode(mode) {
    if (race.state !== "grid" || settings.mode === mode) return;
    settings.mode = mode;
    saveSettings();
    reset();
  }

  function setPace(pace) {
    if (race.state !== "grid" || !V.PACES[pace]) return;
    settings.pace = pace;
    saveSettings();
    if (battle()) reset(); else showIntro();
  }

  // Start the countdown from the grid.
  function startRun() {
    if (garage.on) { beginZoom(); return; }
    if (garage.zoom || !carReady || race.state !== "grid") return;
    R.startCountdown(race);
    $("intro").hidden = true;
    lastHud = 0;
  }

  // Put the car back on the road at the nearest point, facing downhill. Not on the grid.
  function recover() {
    if (race.state === "grid" || race.state === "countdown") return;
    C.place(car, T.clamp(Math.round(car.s), 0, T.COUNT - 2));
    follow(0, true);
    skids.breakChains();
    stuck = 0;
  }

  function saveSettings() {
    try { storage?.setItem("kasumi-pass/settings", JSON.stringify(settings)); } catch {}
  }

  function toggleSetting(name) {
    settings[name] = !settings[name];
    saveSettings();
    if (name === "sound") {
      S.unlock();
      S.setMuted(!settings.sound);
    }
    if (name === "music") {
      S.unlock();
      M_.setEnabled(settings.music);
    }
    syncToggles();
    const labels = {night: ["Night", "Day"], mist: ["Mist rolls in", "Mist clears"], sound: ["Sound on", "Sound off"],
      music: ["Music on", "Music off"]};
    flash(labels[name][settings[name] ? 0 : 1], 1.2);
  }

  function syncToggles() {
    for (const button of document.querySelectorAll("[data-toggle]")) {
      const on = settings[button.dataset.toggle];
      button.setAttribute("aria-pressed", String(on));
    }
    for (const button of document.querySelectorAll("[data-mode]")) button.setAttribute("aria-pressed", String(button.dataset.mode === settings.mode));
    for (const button of document.querySelectorAll("[data-pace]")) button.setAttribute("aria-pressed", String(button.dataset.pace === settings.pace));
    for (const button of document.querySelectorAll("[data-ghost]")) button.setAttribute("aria-pressed", String((button.dataset.ghost === "on") === ghostOn));
    document.body.dataset.night = settings.night ? "yes" : "";
  }

  // The ghost of your best run, on or off: G, or the Ghost buttons on the garage and start panels.
  function setGhost(on) {
    if (ghostOn !== on) toggleGhost();
  }

  function toggleGhost() {
    ghostOn = !ghostOn;
    try { storage?.setItem("kasumi-pass/ghost", ghostOn ? "on" : "off"); } catch {}
    flash(best ? (ghostOn ? "Ghost on" : "Ghost off") : "No ghost yet · finish a run first", 1.4);
    if (race.state === "grid") showIntro();
    else syncToggles();
  }

  // Where the ghost is now: on the line before the start, then following the best run's
  // clock, and gone shortly after it finishes.
  function ghostPose() {
    if (!ghostOn || !ghostReady || !race.best || battle()) return null;
    if (ghostClock > race.best.time + 1.5) return null;
    return R.ghostAt(race.best, ghostClock);
  }

  // A new best is stored once the recording has run on past the line (or straight away if you
  // restart before then), so its ghost drives through the finish.
  function commitBest() {
    if (race.state !== "finished" || !race.improved || race.saved) return;
    race.saved = true;
    best = R.fromRace(race);
    R.save(storage, best);
  }

  // A run event: a sector line, the finish, or the recording past the finish completing.
  function onRaceEvent(event) {
    if (event.kind === "recorded") {
      commitBest();
      return;
    }
    const sectors = R.sectorTimes(race.splits);
    const i = event.index;
    const row = $("sectors").children[i];
    setText(row.querySelector("b"), R.format(sectors[i]).replace(/^0:/, ""));
    if (race.best) {
      const diff = event.time - race.best.splits[i];
      row.dataset.sign = diff < 0 ? "ahead" : "behind";
      setText($("split"), `${R.SECTORS[i]} ${R.format(diff, true)}`);
      $("split").dataset.sign = row.dataset.sign;
    } else {
      setText($("split"), `${R.SECTORS[i]} ${R.format(sectors[i]).replace(/^0:/, "")}`);
      $("split").dataset.sign = "";
    }
    splitUntil = performance.now() + 2600;
    if (event.kind === "finish") finishRun();
  }

  function finishRun() {
    const previous = race.best;
    const mine = R.sectorTimes(race.splits);
    const theirs = previous ? R.sectorTimes(previous.splits) : null;
    setText($("result-title"), race.invalid ? "Run not counted" : race.improved ? (previous ? "New best time" : "First time on the board") : "Finish");
    $("results").dataset.best = race.improved ? "yes" : "no";
    setText($("result-time"), R.format(race.finishTime));
    setText($("result-delta"), previous ? R.format(race.finishTime - previous.time, true) + " on your best" : "");
    $("result-delta").dataset.sign = previous ? (race.finishTime < previous.time ? "ahead" : "behind") : "";
    const list = $("result-sectors");
    list.textContent = "";
    mine.forEach((t, i) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = R.SECTORS[i];
      const time = document.createElement("b");
      time.textContent = R.format(t).replace(/^0:/, "");
      const diff = document.createElement("em");
      if (theirs) {
        diff.textContent = R.format(t - theirs[i], true);
        diff.dataset.sign = t < theirs[i] ? "ahead" : "behind";
      }
      li.append(name, time, diff);
      list.append(li);
    });
    const record = race.improved ? race.finishTime : previous ? previous.time : null;
    setText($("result-best"), race.invalid ? "The car was moved along the road, so this time doesn't count" :
      record === null ? "No best yet" : "Best " + R.format(record));
    showBattleResult();
    $("results").hidden = false;
  }

  // The battle line on the results panel; updated again if the rival is still out on the road.
  function showBattleResult() {
    const line = $("result-battle");
    line.hidden = !battle();
    $("results").dataset.battle = battle() ? "yes" : "";
    if (!battle() || race.finishTime === null) return;
    const pace = V.PACES[settings.pace].name;
    let won = null;
    if (rivalFinish === null) {
      won = true;
      setText(line, `Rival (${pace}) still on the road`);
    } else {
      const gap = race.finishTime - rivalFinish;
      won = gap < 0;
      const margin = R.format(Math.abs(gap), true).replace(/^\+/, "");
      setText(line, won ? `Beat the ${pace} rival by ${margin} s` :
        `${pace} rival won by ${margin} s · rival ${R.format(rivalFinish)}`);
    }
    line.dataset.sign = won ? "ahead" : "behind";
    setText($("result-title"), race.invalid ? "Run not counted" : won ? "You win" : "Rival wins");
    $("results").dataset.best = won && !race.invalid ? "yes" : "no";
  }

  function resetSectors() {
    for (const row of $("sectors").children) {
      setText(row.querySelector("b"), "–");
      row.dataset.sign = "";
    }
  }

  function flash(text, seconds) {
    flashText = text;
    flashUntil = performance.now() + seconds * 1000;
    lastHud = 0;
  }

  // ---- Sparks and dust ----------------------------------------------------------------------

  const SPARK_COLORS = ["#fffbe0", "#ffe08a", "#ffb347", "#e8692e"];
  const DUST_COLORS = ["#c9c5b4", "#aeaa9a", "#949082"];

  // Turn barrier contacts into particles. Rails throw sparks that skitter along the rail in
  // the direction the car is sliding; walls throw grit and dust, with a few sparks on hard hits.
  function emit(contact, dt) {
    // A burst for the hit itself, then a steady shower while scraping along.
    const burst = contact.hit > 1 ? contact.hit * 2.5 : 0;
    const count = Math.min(14, Math.floor(burst + contact.slide * 9 * dt + Math.random()));
    for (let k = 0; k < count; k++) {
      const spark = contact.kind === W.RAIL || Math.random() < Math.min(0.5, contact.hit * 0.08);
      const along = (0.6 + Math.random() * 0.7) * (contact.slide + 3) * M;
      const out = (Math.random() * 0.5 + 0.15) * (contact.hit + 2) * M;
      const spread = (Math.random() - 0.5) * 5 * M;
      particles.push({
        x: contact.x, y: contact.y, z: contact.z, h: (0.25 + Math.random() * 0.4) * M,
        vx: contact.tx * along + contact.nx * out - contact.ny * spread * 0.3,
        vy: contact.ty * along + contact.ny * out + contact.nx * spread * 0.3,
        vh: (2 + Math.random() * 4) * M,
        life: 0, max: spark ? 0.35 + Math.random() * 0.4 : 0.6 + Math.random() * 0.6,
        spark,
      });
    }
    if (particles.length > 500) particles.splice(0, particles.length - 500);
  }

  function updateParticles(dt) {
    for (let k = particles.length - 1; k >= 0; k--) {
      const p = particles[k];
      p.life += dt;
      if (p.life >= p.max) { particles.splice(k, 1); continue; }
      const drag = p.spark ? 1.5 : 3.5;
      p.vx *= Math.exp(-drag * dt);
      p.vy *= Math.exp(-drag * dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.spark) {
        p.vh -= 9.81 * M * dt;
        p.h += p.vh * dt;
        if (p.h < 0) { p.h = 0; p.vh *= -0.35; }
      } else {
        p.h += M * 0.6 * dt;
      }
    }
  }

  // Dust is drawn with the scene; sparks are light sources, so at night they are drawn after
  // the darkness, additively.
  function drawParticles(which) {
    for (const p of particles) {
      if ((which === "sparks") !== p.spark) continue;
      const t = p.life / p.max;
      const sx = Math.round(p.x), sy = W.groundY(p.y, p.z + p.h);
      if (p.spark) {
        // A short streak trailing back along its screen motion, with a soft glow while hot.
        const svx = p.vx, svy = p.vy * W.PITCH - p.vh * W.LIFT;
        const len = Math.min(5, Math.hypot(svx, svy) * 0.03);
        const n = Math.max(1, Math.round(len));
        const ux = svx / (Math.hypot(svx, svy) || 1), uy = svy / (Math.hypot(svx, svy) || 1);
        if (t < 0.45) {
          ctx.globalAlpha = 0.28 * (1 - t / 0.45);
          ctx.fillStyle = "#ffd27a";
          ctx.fillRect(sx - 1, sy - 1, 3, 3);
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = SPARK_COLORS[Math.min(3, Math.floor(t * 4))];
        for (let k = 0; k < n; k++) ctx.fillRect(Math.round(sx - ux * k), Math.round(sy - uy * k), 1, 1);
      } else {
        const size = 2 + Math.floor(t * 4);
        ctx.globalAlpha = 0.55 * (1 - t);
        ctx.fillStyle = DUST_COLORS[Math.min(2, Math.floor(t * 3))];
        ctx.fillRect(sx - (size >> 1), sy - (size >> 1), size, size);
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---- Terrain streaming --------------------------------------------------------------------

  function chunkId(cx, cy) {
    return cx + "," + cy;
  }

  function finishChunk(id, data) {
    inFlight.delete(id);
    const image = A.canvas(data.width, data.height);
    const c = image.getContext("2d");
    const pixels = c.createImageData(data.width, data.height);
    new Uint32Array(pixels.data.buffer).set(data.pixels);
    c.putImageData(pixels, 0, 0);
    const cx = Math.floor(data.x / CHUNK), cy = Math.floor(data.y / CHUNK);
    const tile = {image, ctx: c, x: data.x, y: data.y, top: data.top, height: data.height, cx, cy,
      props: data.props.map(p => ({...p, sprite: A.get(p.asset, p.variant)})),
      rails: rails.get(id) || []};
    tiles.set(id, tile);
    skids.restore(tile);
    skidsRival.restore(tile);
    while (tiles.size > CACHE_LIMIT) {
      let farthest = null, distance = -1;
      for (const [key, t] of tiles) {
        const d = Math.hypot(t.x + CHUNK / 2 - camera.x, t.top + t.height / 2 - camera.y);
        if (d > distance) { distance = d; farthest = key; }
      }
      tiles.delete(farthest);
    }
  }

  // Background workers build chunks when the page is served; opened from a file, the main
  // thread builds one chunk per frame instead.
  function startWorkers() {
    if (location.protocol === "file:" || typeof Worker === "undefined") return;
    const count = clamp((navigator.hardwareConcurrency || 2) - 1, 1, 4);
    for (let n = 0; n < count; n++) {
      try {
        const slot = {worker: new Worker("terrain-worker.js" + VERSION), job: null};
        slot.worker.onmessage = ({data}) => {
          const job = slot.job;
          slot.job = null;
          if (job) finishChunk(job.id, data.tile);
          pump();
        };
        slot.worker.onerror = () => {
          slot.worker.terminate();
          if (slot.job) inFlight.delete(slot.job.id);
          workers.splice(workers.indexOf(slot), 1);
          pump();
        };
        workers.push(slot);
      } catch {
        break;
      }
    }
  }

  function pump() {
    while (queue.length) {
      const job = queue[0];
      if (inFlight.has(job.id) || tiles.has(job.id)) { queue.shift(); continue; }
      if (workers.length) {
        const slot = workers.find(w => !w.job);
        if (!slot) return;
        queue.shift();
        slot.job = job;
        inFlight.add(job.id);
        slot.worker.postMessage(job);
      } else {
        if (inFlight.size) return;
        queue.shift();
        inFlight.add(job.id);
        setTimeout(() => {
          finishChunk(job.id, W.terrainChunk(job.cx, job.cy));
          pump();
        }, 0);
        return;
      }
    }
  }

  // Rough screen extent of a chunk before it is built, from the mountain's broad shape.
  function estimate(cx, cy) {
    let hi = -Infinity, lo = Infinity;
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]]) {
      const h = T.mountain((cx + u) * CHUNK / M, (cy + v) * CHUNK / M) * M;
      hi = Math.max(hi, h);
      lo = Math.min(lo, h);
    }
    return {top: cy * CHUNK * W.PITCH - (hi + 15 * M) * W.LIFT, bottom: (cy + 1) * CHUNK * W.PITCH - (lo - 15 * M) * W.LIFT};
  }

  // Picks the chunks on screen to draw, and queues what to build next: the screen first, then
  // a margin around it, then the road ahead of the car.
  function updateChunks() {
    const left = camera.x - canvas.width / 2, right = camera.x + canvas.width / 2;
    const top = camera.y - canvas.height / 2, bottom = camera.y + canvas.height / 2;
    const zLow = car.z - 120 * M, zHigh = car.z + 120 * M;
    const minCx = Math.floor((left - 40) / CHUNK), maxCx = Math.floor((right + 40) / CHUNK);
    const minCy = Math.floor((top + zLow * W.LIFT) / W.PITCH / CHUNK) - 1;
    const maxCy = Math.floor((bottom + zHigh * W.LIFT) / W.PITCH / CHUNK) + 1;
    const wanted = [];
    frameList = [];
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx - 1; cx <= maxCx + 1; cx++) {
        const id = chunkId(cx, cy);
        const tile = tiles.get(id);
        const extent = tile ? {top: tile.top, bottom: tile.top + tile.height} : estimate(cx, cy);
        const margin = cx < minCx || cx > maxCx ? 1 : 0;
        const onScreen = !margin && extent.bottom > top - 20 && extent.top < bottom + 20;
        const near = extent.bottom > top - 260 && extent.top < bottom + 260;
        if (tile) {
          if (onScreen) frameList.push(tile);
        } else if (near && !inFlight.has(id)) {
          const d = Math.hypot((cx + 0.5) * CHUNK - camera.x, (extent.top + extent.bottom) / 2 - camera.y);
          wanted.push({id, cx, cy, priority: d + (onScreen ? 0 : 2000)});
        }
      }
    }
    // The road ahead, so a fast car never outruns the terrain.
    const reach = Math.min(T.COUNT - 1, car.s + 40 + car.speed * 3);
    for (let s = car.s; s < reach; s += 12) {
      const p = T.at(s);
      for (const [dx, dy] of [[0, 0], [-1, 0], [1, 0], [0, 1]]) {
        const cx = Math.floor(p.x / CHUNK) + dx, cy = Math.floor(p.y / CHUNK) + dy;
        const id = chunkId(cx, cy);
        if (!tiles.has(id) && !inFlight.has(id)) wanted.push({id, cx, cy, priority: 4000 + (s - car.s)});
      }
    }
    wanted.sort((a, b) => a.priority - b.priority);
    const seen = new Set();
    queue = wanted.filter(job => !seen.has(job.id) && seen.add(job.id));
    pump();
    frameList.sort((a, b) => a.cy - b.cy || a.cx - b.cx);
  }

  // ---- Camera ------------------------------------------------------------------------------

  // The camera leads the car along its velocity, so more of the road ahead is in view.
  function follow(dt, snap = false) {
    // In the garage the camera looks at the middle of the road, not at the car (a lane over in
    // a battle), so the garage frames the same scene in either mode.
    const at = garage.on ? startCentre() : car;
    const sx = at.x, sy = W.groundY(at.y, at.z);
    const lead = 0.62;
    const lx = clamp(car.vx * M * lead, -canvas.width * 0.3, canvas.width * 0.3);
    const ly = clamp(car.vy * M * lead * W.PITCH, -canvas.height * 0.3, canvas.height * 0.3);
    // On the grid the car sits low on screen, clear of the start panel and the countdown.
    // In the garage the camera centres on the car instead, so the blown-up backdrop reaches
    // every edge of the screen; it eases down to the grid view as the camera pulls back.
    // Only while the start panel is up on the line (after a restart) does the car sit low on
    // screen, clear of the panel. Out of the garage, and through the countdown, the camera
    // already frames the car as it will for the run, so nothing moves at the zoom's end or at GO.
    const waiting = race.state === "grid" && !garage.on && !garage.zoom;
    const x = sx + lx, y = sy + ly - 10 - (waiting ? canvas.height * 0.25 : 0);
    const t = snap ? 1 : 1 - Math.exp(-dt * 3.4);
    camera.x = snap ? x : mix(camera.x, x, t);
    camera.y = snap ? y : mix(camera.y, y, t);
  }

  // ---- Drawing -----------------------------------------------------------------------------

  function drawSprite(sprite, x, y) {
    ctx.drawImage(sprite.image, Math.round(x - sprite.ox), Math.round(y - sprite.oy));
  }

  // Guardrail: a white W-beam with a dark underside on dark posts every 4 m, plus its shadow
  // on the ground, drawn as pixel runs so it reads against light concrete as well as grass.
  const RAIL_TOP = 0.8 * M * W.LIFT;
  const POST = 0.8 * M * W.LIFT;
  const RAIL_RUNS = [[0, "#f7f8f3"], [1, "#c3c8c2"], [2, "#3c4346"]];
  function drawRail(piece) {
    const ax = piece.x0, ay = W.groundY(piece.y0, piece.z0);
    const bx = piece.x1, by = W.groundY(piece.y1, piece.z1);
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay))));
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = "#0e1410";
    for (let k = 0; k <= n; k++) {
      ctx.fillRect(Math.round(mix(ax, bx, k / n)) + 2, Math.round(mix(ay, by, k / n)), 1, 1);
    }
    ctx.globalAlpha = 1;
    if (piece.post) {
      ctx.fillStyle = "#2c3235";
      ctx.fillRect(Math.round(ax), Math.round(ay - POST), 1, Math.ceil(POST) + 1);
    }
    for (const [dy, color] of RAIL_RUNS) {
      ctx.fillStyle = color;
      for (let k = 0; k <= n; k++) {
        ctx.fillRect(Math.round(mix(ax, bx, k / n)), Math.round(mix(ay, by, k / n) - RAIL_TOP) + dy, 1, 1);
      }
    }
  }

  function drawFrame() {
    const jolt = shake > 0.3 ? shake : 0;
    const ox = Math.round(canvas.width / 2 - camera.x + (Math.random() - 0.5) * jolt);
    const oy = Math.round(canvas.height / 2 - camera.y + (Math.random() - 0.5) * jolt);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#24392c";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(ox, oy);
    for (const tile of frameList) ctx.drawImage(tile.image, tile.x, tile.top);

    // Everything standing on the ground, sorted back to front by its ground y.
    const items = [];
    const inView = (x, sy, pad) => x + ox > -pad && x + ox < canvas.width + pad &&
      sy + oy > -pad && sy + oy < canvas.height + pad * 1.6;
    for (const tile of frameList) {
      for (const prop of tile.props) {
        const sy = W.groundY(prop.y, prop.z);
        if (inView(prop.x, sy, 60)) items.push({y: prop.y, kind: 0, prop, sy});
      }
      for (const piece of tile.rails) {
        if (inView(piece.x, W.groundY(piece.y, piece.z0), 40)) items.push({y: piece.y, kind: 1, piece});
      }
    }
    const carSy = W.groundY(car.y, car.z);
    let carBox = null;
    // In the garage the car is drawn separately, at showroom size, over this frame.
    const ownCar = carReady && !garage.on && !garage.zoom;
    if (ownCar) {
      const view = A.car.view(car.heading, car.lean, car.grade);
      carBox = {x: car.x - view.ox, y: carSy - view.oy, w: view.image.width, h: view.image.height};
      items.push({y: car.y, kind: 2, view});
    }
    // The garage shows only your car: the ghost and the rival roll into view once the camera
    // starts pulling back, so the showroom looks the same in either mode.
    const ghost = garage.on ? null : ghostPose();
    if (ghost) {
      const gy = W.groundY(ghost.y, ghost.z);
      if (inView(ghost.x, gy, 60)) items.push({y: ghost.y, kind: 3, view: A.ghost.view(ghost.heading, ghost.lean, ghost.grade), x: ghost.x, sy: gy});
    }
    let rivalSy = 0;
    const showRival = brain && ghostReady && !garage.on && inView(rival.x, rivalSy = W.groundY(rival.y, rival.z), 60);
    if (showRival) items.push({y: rival.y, kind: 5, view: A.ghost.view(rival.heading, rival.lean, rival.grade)});
    const shownLamps = lamps.filter(l => inView(l.x, W.groundY(l.y, l.z), 260));
    for (const lamp of shownLamps) {
      if (inView(lamp.x, W.groundY(lamp.y, lamp.z), 120)) items.push({y: lamp.y, kind: 4, lamp});
    }
    items.sort((a, b) => a.y - b.y);

    ctx.globalAlpha = 0.34;
    for (const it of items) if (it.kind === 0) drawSprite(it.prop.sprite.shadow, it.prop.x, it.sy);
    ctx.globalAlpha = 0.42;
    if (ownCar) drawSprite(A.car.shadow(car.heading), car.x, carSy);
    if (showRival) drawSprite(A.ghost.shadow(rival.heading), rival.x, rivalSy);
    ctx.globalAlpha = 1;

    for (const it of items) {
      if (it.kind === 1) drawRail(it.piece);
      else if (it.kind === 4) E.drawLamp(ctx, it.lamp, settings.night);
      else if (it.kind === 2) drawSprite(it.view, car.x, carSy);
      else if (it.kind === 5) drawSprite(it.view, rival.x, rivalSy);
      else if (it.kind === 3) {
        // The ghost is see-through, and fainter still when it sits right on top of you.
        const close = Math.hypot(it.x - car.x, it.y - car.y) < 7 * M;
        ctx.globalAlpha = close ? 0.25 : 0.45;
        drawSprite(it.view, it.x, it.sy);
        ctx.globalAlpha = 1;
      } else {
        // A tree in front of the car that would hide it is drawn see-through.
        const {sprite, x} = it.prop;
        let alpha = 1;
        if (carBox && it.y > car.y) {
          const left = x - sprite.ox, top = it.sy - sprite.oy;
          if (left < carBox.x + carBox.w && left + sprite.image.width > carBox.x &&
            top < carBox.y + carBox.h && top + sprite.image.height > carBox.y) alpha = 0.42;
        }
        ctx.globalAlpha = alpha;
        drawSprite(sprite, x, it.sy);
        ctx.globalAlpha = 1;
      }
    }
    smoke.draw(ctx);
    smokeRival.draw(ctx);
    drawParticles("dust");

    // In the garage the headlights shine from the middle of the road, where the backdrop is
    // centred, so night looks the same whichever lane the car has lined up in.
    const lit = garage.on ? {...car, ...startCentre()} : car;
    const view = {ox, oy, width: canvas.width, height: canvas.height, lamps: shownLamps,
      car: carReady ? lit : null, ghost, braking: input().brake && car.forward > 0.5,
      rival: brain && !garage.on ? rival : null, rivalBraking: !!rivalInput.brake};
    // Mist thickens as the road drops toward the valley.
    if (settings.mist) {
      const drop = clamp((T.zs[T.START_INDEX] - car.z) / (T.zs[T.START_INDEX] - T.zs[T.FINISH_INDEX]), 0, 1);
      mist.draw(ctx, view, clock, 0.55 + drop * 0.45);
    }
    if (settings.night) {
      night.apply(ctx, view);
      night.glows(ctx, view);
      ctx.globalCompositeOperation = "lighter";
      drawParticles("sparks");
      ctx.globalCompositeOperation = "source-over";
    } else drawParticles("sparks");
    return {ox, oy};
  }

  // ---- Minimap ------------------------------------------------------------------------------

  // Top-down, north up. The course is baked once per size; the driven part, the ghost and the
  // car are drawn over it.
  const mapCanvas = $("minimap");
  const mapCtx = mapCanvas.getContext("2d");
  let mapBase = null;
  let mapFrame = null;

  function mapPoint(s) {
    const p = T.at(s);
    return [mapFrame.ox + p.x * mapFrame.k, mapFrame.oy + p.y * mapFrame.k];
  }

  function traceCourse(c, from, to) {
    c.beginPath();
    for (let s = from; s <= to; s += 4) {
      const [x, y] = mapPoint(Math.min(s, to));
      if (s === from) c.moveTo(x, y); else c.lineTo(x, y);
    }
  }

  function bakeMap() {
    const ratio = window.devicePixelRatio || 1;
    const w = Math.round(mapCanvas.clientWidth * ratio), h = Math.round(mapCanvas.clientHeight * ratio);
    if (!w || !h) return;
    mapCanvas.width = w;
    mapCanvas.height = h;
    const b = T.bounds, pad = 10 * ratio;
    const k = Math.min((w - pad * 2) / (b.maxX - b.minX), (h - pad * 2) / (b.maxY - b.minY));
    mapFrame = {k, ratio, ox: (w - (b.maxX - b.minX) * k) / 2 - b.minX * k, oy: (h - (b.maxY - b.minY) * k) / 2 - b.minY * k};
    mapBase = A.canvas(w, h);
    const c = mapBase.getContext("2d");
    c.lineCap = c.lineJoin = "round";
    traceCourse(c, 0, T.COUNT - 1);
    c.strokeStyle = "#0b1310";
    c.lineWidth = 4.5 * ratio;
    c.stroke();
    // Sectors in alternating tones so the three parts read at a glance.
    let from = T.START_INDEX;
    R.LINES.forEach((to, i) => {
      traceCourse(c, from, to);
      c.strokeStyle = i % 2 ? "#a9b4a6" : "#d9ded2";
      c.lineWidth = 2 * ratio;
      c.stroke();
      from = to;
    });
    for (const [s, color] of [[T.START_INDEX, "#9fd38a"], [T.FINISH_INDEX, "#fff6e2"]]) {
      const [x, y] = mapPoint(s);
      c.fillStyle = "#0b1310";
      c.fillRect(x - 3.5 * ratio, y - 3.5 * ratio, 7 * ratio, 7 * ratio);
      c.fillStyle = color;
      c.fillRect(x - 2.5 * ratio, y - 2.5 * ratio, 5 * ratio, 5 * ratio);
    }
  }

  function drawMap() {
    if (!mapBase || mapCanvas.width !== Math.round(mapCanvas.clientWidth * (window.devicePixelRatio || 1))) bakeMap();
    if (!mapBase) return;
    const c = mapCtx, r = mapFrame.ratio;
    c.clearRect(0, 0, mapCanvas.width, mapCanvas.height);
    c.drawImage(mapBase, 0, 0);
    if (race.state === "running" || race.state === "finished") {
      c.lineCap = c.lineJoin = "round";
      traceCourse(c, T.START_INDEX, clamp(car.s, T.START_INDEX, T.FINISH_INDEX));
      c.strokeStyle = "#f0b45a";
      c.lineWidth = 2.2 * r;
      c.stroke();
    }
    const dot = (x, y, fill, size) => {
      c.beginPath();
      c.arc(x, y, size * r, 0, Math.PI * 2);
      c.fillStyle = "#0b1310";
      c.fill();
      c.beginPath();
      c.arc(x, y, (size - 1.2) * r, 0, Math.PI * 2);
      c.fillStyle = fill;
      c.fill();
    };
    const ghost = ghostPose();
    if (ghost) dot(mapFrame.ox + ghost.x * mapFrame.k, mapFrame.oy + ghost.y * mapFrame.k, "#e5484d", 3.6);
    if (brain) dot(mapFrame.ox + rival.x * mapFrame.k, mapFrame.oy + rival.y * mapFrame.k, "#ff6a3d", 4);
    dot(mapFrame.ox + car.x * mapFrame.k, mapFrame.oy + car.y * mapFrame.k, "#fff6e2", 4.2);
  }

  // ---- HUD ---------------------------------------------------------------------------------

  function setText(node, value) {
    if (node.textContent !== value) node.textContent = value;
  }

  // The run clock, countdown and split flash update every frame; the rest every 80 ms.
  function drawClock(now) {
    const shown = race.state === "finished" ? race.finishTime : race.state === "running" ? race.time : 0;
    setText($("clock"), R.format(shown));
    $("clock").dataset.state = race.state;
    const countdown = $("countdown");
    if (race.state === "countdown") {
      countdown.hidden = false;
      setText(countdown, String(Math.ceil(race.countdown)));
      countdown.dataset.go = "";
    } else if (now < goUntil) {
      countdown.hidden = false;
      setText(countdown, "GO");
      countdown.dataset.go = "yes";
    } else countdown.hidden = true;
    $("split").hidden = now >= splitUntil;
  }

  function drawHud(now) {
    drawClock(now);
    if (now - lastHud < 80) return;
    lastHud = now;
    const kmh = Math.round(car.speed * 3.6);
    setText($("speed"), String(kmh));
    setText($("gear"), car.gear < 0 ? "R" : String(car.gear));
    $("tach").style.setProperty("--fill", clamp(car.rpm / 8000, 0, 1).toFixed(3));
    $("tach").dataset.hot = car.rpm > C.REDLINE - 500 ? "yes" : "";
    // Under the clock: the gap to the rival in a battle, the delta to your best otherwise.
    const d = battle() ? rivalGap() : R.delta(race, car.s);
    $("delta").hidden = d === null;
    if (d !== null) {
      setText($("delta"), R.format(d, true).replace(/(\.\d\d)\d$/, "$1"));
      $("delta").dataset.sign = d < 0 ? "ahead" : "behind";
    }
    setText($("best-line"), battle() ? `vs ${V.PACES[settings.pace].name} rival` : best ? "Best " + R.format(best.time) : "No best yet");
    drawMap();
    const done = clamp((car.s - T.START_INDEX) / (T.FINISH_INDEX - T.START_INDEX), 0, 1);
    $("progress").style.setProperty("--fill", done.toFixed(3));
    setText($("distance"), Math.max(0, Math.round(T.FINISH_INDEX - car.s)) + " m");
    setText($("elevation"), Math.round(car.z / M) + " m");
    setText($("grade"), (car.grade < 0 ? "−" : "+") + Math.abs(car.grade * 100).toFixed(0) + "%");
    let status = "", tone = "";
    // "alert" lines stay up even with the interface turned off.
    if (loadError) { status = loadError; tone = "alert"; }
    else if (!carReady) { status = "Loading the AE86"; tone = "alert"; }
    else if (paused) { status = "Paused"; tone = "alert"; }
    else if (now < flashUntil) status = flashText;
    else if (stuck > 1.2) status = coarse.matches ? "Against the barrier · hold Brake to reverse, or Recover" : "Against the barrier · S to reverse, R to recover";
    else if (car.offRoad > W.EDGE + 6 * M) status = coarse.matches ? "Off the road · tap Recover" : "Off the road · R to recover";
    else if (Math.abs(car.slip) > 0.16 && car.speed > 7) {
      status = "Drift " + Math.round(Math.abs(car.slip) * 180 / Math.PI) + "°";
      tone = "drift";
    } else if (car.surface === "grass") status = "On the verge";
    setText($("status"), status);
    $("status").hidden = !status;
    $("status").dataset.tone = tone;
  }

  // ---- Loop and input ----------------------------------------------------------------------

  // A drive key is held from the keyboard or by any finger resting on its touch button.
  function held(code) {
    if (keys.has(code)) return true;
    for (const button of touchPointers.values()) if (button.dataset.hold === code) return true;
    return false;
  }

  function input() {
    return {
      throttle: held("KeyW") || held("ArrowUp"),
      brake: held("KeyS") || held("ArrowDown"),
      left: held("KeyA") || held("ArrowLeft"),
      right: held("KeyD") || held("ArrowRight"),
      handbrake: held("Space"),
    };
  }

  function tick(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!paused && carReady) {
      const steps = Math.ceil(dt / (1 / 120));
      const controls = input();
      // Past the finish the car pulls up by itself; you can still steer.
      if (race.state === "finished") Object.assign(controls, {throttle: false, brake: car.forward > 0.5, handbrake: false});
      car.impact = 0;
      clock += dt;
      let hardest = 0, onRail = false;
      if (race.state === "grid" || race.state === "countdown") {
        // Held on the line: the engine revs, the car stays put. A beep for each count.
        C.drivetrain(car, controls.throttle && race.state === "countdown", dt, true);
        if (race.state === "countdown" && Math.ceil(race.countdown) !== lastBeep) {
          lastBeep = Math.ceil(race.countdown);
          S.beep(false);
        }
        if (brain) C.drivetrain(rival, race.state === "countdown", dt, true);
        if (R.count(race, dt, car) === "go") {
          goUntil = now + 800;
          S.beep(true);
          elapsed = 0;
          // Leaving the line on high revs lights up the rear tyres for a moment.
          if (car.rpm > 6000) car.launch = 1;
          if (brain) rival.launch = 1;
        }
      } else {
        const sub = dt / steps;
        for (let k = 0; k < steps; k++) {
          const before = car.s;
          C.update(car, controls, sub);
          const event = R.step(race, car, sub, before);
          elapsed = race.state === "running" ? race.time : elapsed + sub;
          if (event) onRaceEvent(event);
          for (const contact of car.contacts) {
            emit(contact, sub);
            if (contact.hit > hardest) { hardest = contact.hit; onRail = contact.kind === W.RAIL; }
          }
          if (brain) {
            const hit = stepRival(sub);
            if (hit > hardest) { hardest = hit; onRail = false; }
          }
          markReached(reachedAt.me, before, car.s);
        }
        skids.update(car);
        smoke.emit(car, dt, skids.wheelPoint);
        if (brain) {
          skidsRival.update(rival);
          smokeRival.emit(rival, dt, skidsRival.wheelPoint);
          watchRival(dt);
        }
      }
      hitCooldown = Math.max(0, hitCooldown - dt);
      if (hardest > 1.2 && hitCooldown === 0) {
        S.impact(hardest, onRail);
        hitCooldown = 0.12;
      }
      if (race.state === "running") ghostClock = race.time;
      else if (race.state === "finished") ghostClock += dt;
      updateParticles(dt);
      smoke.update(dt);
      smokeRival.update(dt);
      // Hard hits shake the camera.
      if (car.impact > 2.5) shake = Math.max(shake, Math.min(7, (car.impact - 2) * 0.9));
      shake *= Math.exp(-dt * 9);
      // Pressing into a barrier at a standstill earns a hint; leaving the mountain entirely
      // puts the car back on the road.
      stuck = car.speed < 1 && car.contacts.length && controls.throttle ? stuck + dt : 0;
      if (car.lost > 2.5) {
        recover();
        flash("Back on the road", 1.6);
      }
      follow(dt);
    }
    updateGarage(dt);
    S.update(car, input(), !paused && carReady && !document.hidden);
    M_.setLevel(document.hidden ? 0 : garage.on || garage.zoom ? 0.6 : paused ? 0.18 :
      race.state === "running" ? 0.3 : 0.42);
    updateChunks();
    const frame = drawFrame();
    if (garage.on || garage.zoom) drawGarage(frame);
    drawHud(now);
    requestAnimationFrame(tick);
  }

  // ---- The rival ----------------------------------------------------------------------------

  let elapsed = 0;

  // Record the first time a car reached each metre of road it passed this step.
  function markReached(list, from, to) {
    if (race.state !== "running") return;
    for (let m = Math.max(0, Math.floor(from) + 1); m <= Math.min(T.COUNT - 1, Math.floor(to)); m++) {
      if (Number.isNaN(list[m])) list[m] = elapsed;
    }
  }

  // One physics step for the rival: drive, move, collide with you. Returns the hardest hit.
  function stepRival(sub) {
    const before = rival.s;
    const done = rivalFinish !== null;
    rivalInput = done ? {brake: rival.forward > 0.5} : V.drive(brain, rival, car);
    C.update(rival, rivalInput, sub);
    let hardest = 0;
    for (const contact of rival.contacts) emit(contact, sub);
    for (const hit of C.collideCars(car, rival)) {
      emit(hit, sub);
      hardest = Math.max(hardest, hit.hit);
    }
    if (!done && before < T.FINISH_INDEX && rival.s >= T.FINISH_INDEX && race.state !== "grid") {
      const part = rival.s > before ? (T.FINISH_INDEX - before) / (rival.s - before) : 1;
      rivalFinish = elapsed - sub * (1 - part);
      if (race.state === "finished") showBattleResult();
      else flash("Rival finished · " + R.format(rivalFinish), 2.4);
    }
    markReached(reachedAt.rival, before, rival.s);
    return hardest;
  }

  // Once a frame: put a stuck or lost rival back on the road, and call lead changes.
  function watchRival(dt) {
    brain.stuck = rival.speed < 1 && rivalFinish === null ? brain.stuck + dt : 0;
    if (rival.lost > 2 || brain.stuck > 2.5) {
      // Back in the lane away from you, so it never lands on top of your car.
      const lane = V.lateral(car) > 0 ? -LANE : LANE;
      C.place(rival, T.clamp(Math.round(rival.s), 0, T.COUNT - 2), lane);
      brain.lane = lane;
      brain.stuck = 0;
      skidsRival.breakChains();
    }
    if (race.state !== "running") return;
    const diff = car.s - rival.s;
    const now = diff > 3 ? 1 : diff < -3 ? -1 : leader;
    if (now !== leader) {
      if (leader !== 0) flash(now > 0 ? "You take the lead" : "Rival takes the lead", 1.6);
      leader = now;
    }
  }

  // The live gap to the rival in seconds: positive when you're behind, from when the leader
  // passed the trailing car's position.
  function rivalGap() {
    if (!brain || race.state !== "running") return null;
    if (rival.s >= car.s) {
      const t = reachedAt.rival[Math.floor(car.s)];
      return Number.isNaN(t) ? null : elapsed - t;
    }
    const t = reachedAt.me[Math.floor(rival.s)];
    return Number.isNaN(t) ? null : -(elapsed - t);
  }

  // How much of the interface sits over the road: everything, just the timer and speed, or
  // nothing but the pedals and a way back.
  const HUD_LEVELS = ["full", "minimal", "clean"];
  const HUD_NAMES = {full: "Full", minimal: "Minimal", clean: "Off"};

  function setHud(level, announce) {
    if (!HUD_LEVELS.includes(level)) level = "full";
    settings.hud = level;
    document.body.dataset.hud = level;
    $("hud").setAttribute("aria-label", "Interface: " + HUD_NAMES[level] + " (U to change)");
    setText($("hud-level"), HUD_NAMES[level]);
    if (announce) {
      saveSettings();
      flash({full: "Full interface", minimal: "Minimal interface", clean: "Interface off"}[level], 1.6);
    }
  }

  function cycleHud() {
    setHud(HUD_LEVELS[(HUD_LEVELS.indexOf(settings.hud) + 1) % HUD_LEVELS.length], true);
  }

  function togglePause() {
    paused = !paused;
    $("pause").textContent = paused ? "Resume" : "Pause";
    $("pause").setAttribute("aria-pressed", String(paused));
  }

  // Audio may only start after the player presses something.
  window.addEventListener("keydown", () => { if (settings.sound) S.unlock(); }, {capture: true});
  window.addEventListener("pointerdown", () => { if (settings.sound) S.unlock(); }, {capture: true});

  window.addEventListener("keydown", event => {
    if (event.target.closest && event.target.closest("dialog[open]")) return;
    if (DRIVE_KEYS.includes(event.code)) {
      event.preventDefault();
      keys.add(event.code);
      if (event.code === "KeyW" || event.code === "ArrowUp") startRun();
    }
    if (event.repeat) return;
    if (event.code === "KeyP") togglePause();
    if (event.code === "KeyR") event.shiftKey ? reset() : recover();
    if (event.code === "KeyH") $("controls").showModal();
    if (event.code === "KeyU") cycleHud();
    if (event.code === "KeyG") toggleGhost();
    if (event.code === "KeyN") toggleSetting("night");
    if (event.code === "KeyF") toggleSetting("mist");
    if (event.code === "KeyM") toggleSetting("sound");
    if (event.code === "KeyJ") toggleSetting("music");
    if (event.code === "KeyB") setMode(battle() ? "trial" : "battle");
    if (event.code === "Digit1") setPace("easy");
    if (event.code === "Digit2") setPace("medium");
    if (event.code === "Digit3") setPace("hard");
    if (event.code === "Enter" || event.code === "NumpadEnter") {
      event.preventDefault();
      if (garage.zoom) garage.zoom.t = Math.max(garage.zoom.t, 1);
      else if (race.state === "finished") { reset(); startRun(); }
      else startRun();
    }
  });
  window.addEventListener("keyup", event => keys.delete(event.code));
  window.addEventListener("blur", () => { keys.clear(); releaseTouches(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) releaseTouches(); });
  window.addEventListener("resize", resize);
  $("pause").addEventListener("click", () => { togglePause(); $("pause").blur(); });
  $("help").addEventListener("click", () => $("controls").showModal());
  $("hud").addEventListener("click", () => { cycleHud(); $("hud").blur(); });
  $("recover").addEventListener("click", () => { recover(); $("recover").blur(); });

  // Touch pedals. Each finger holds the button it went down on. Sliding onto another button
  // moves the press there, so you can rock between left and right or roll from Gas to Brake
  // without lifting. Slipping off into empty space keeps the last button held, so a press is
  // never dropped by a finger that drifts over the edge. It ends only when the finger lifts.
  const touchPad = document.querySelector(".touch");

  function syncHeld() {
    const pressed = new Set(touchPointers.values());
    for (const button of touchPad.querySelectorAll("[data-hold]")) button.toggleAttribute("data-held", pressed.has(button));
  }

  function pressTouch(pointerId, button) {
    if (touchPointers.get(pointerId) === button) return;
    touchPointers.set(pointerId, button);
    if (button.dataset.hold === "KeyW") startRun();
    syncHeld();
  }

  function releaseTouch(pointerId) {
    if (touchPointers.delete(pointerId)) syncHeld();
  }

  function releaseTouches() {
    touchPointers.clear();
    syncHeld();
  }

  touchPad.addEventListener("pointerdown", event => {
    const button = event.target.closest("[data-hold]");
    if (!button) return;
    event.preventDefault();
    try { touchPad.setPointerCapture(event.pointerId); } catch {}
    pressTouch(event.pointerId, button);
  });
  touchPad.addEventListener("pointermove", event => {
    if (!touchPointers.has(event.pointerId)) return;
    const under = document.elementFromPoint(event.clientX, event.clientY);
    const button = under && under.closest && under.closest(".touch [data-hold]");
    if (button) pressTouch(event.pointerId, button);
  });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    touchPad.addEventListener(type, event => releaseTouch(event.pointerId));
  }
  // iOS ignores preventDefault on pointer events for its own long-press gestures (text
  // selection, the magnifier, the callout menu) and for double-tap zoom. Cancelling the touch
  // itself stops them, and with them the pointercancel that used to drop the gas.
  touchPad.addEventListener("touchstart", event => event.preventDefault(), {passive: false});
  touchPad.addEventListener("touchmove", event => event.preventDefault(), {passive: false});
  touchPad.addEventListener("contextmenu", event => event.preventDefault());
  // Nowhere outside the controls dialog has text worth selecting mid-run.
  const inDialog = target => {
    const element = target instanceof Element ? target : target && target.parentElement;
    return !!(element && element.closest("dialog"));
  };
  document.addEventListener("selectstart", event => { if (!inDialog(event.target)) event.preventDefault(); });
  document.addEventListener("contextmenu", event => { if (!inDialog(event.target)) event.preventDefault(); });

  $("again").addEventListener("click", () => { reset(); startRun(); });
  for (const button of document.querySelectorAll("[data-toggle]")) {
    button.addEventListener("click", () => {
      toggleSetting(button.dataset.toggle);
      button.blur();
    });
  }
  for (const button of document.querySelectorAll("[data-mode]")) {
    button.addEventListener("click", () => { setMode(button.dataset.mode); button.blur(); });
  }
  for (const button of document.querySelectorAll("[data-pace]")) {
    button.addEventListener("click", () => { setPace(button.dataset.pace); button.blur(); });
  }
  for (const button of document.querySelectorAll("[data-ghost]")) {
    button.addEventListener("click", () => { setGhost(button.dataset.ghost === "on"); button.blur(); });
  }
  syncToggles();
  setHud(settings.hud, false);
  $("start").addEventListener("click", startRun);
  $("garage-start").addEventListener("click", () => { beginZoom(); $("garage-start").blur(); });
  $("garage-back").addEventListener("click", () => { reset(); enterGarage(); $("garage-back").blur(); });
  window.addEventListener("resize", () => { mapBase = null; garage.space = null; });
  // Text settles once the fonts are in, so measure the garage again then.
  if (document.fonts) document.fonts.ready.then(() => { garage.space = null; });

  // Music: the built-in eurobeat track, or a file the player picks from their own device.
  function syncMusic() {
    const info = M_.info();
    for (const button of document.querySelectorAll("[data-music]")) {
      button.setAttribute("aria-pressed", String(button.dataset.music === info.source));
    }
    setText($("music-name"), info.source === "file" ? info.name : "Built-in eurobeat");
  }
  M_.setEnabled(settings.music);
  M_.onChange(syncMusic);
  $("music-pick").addEventListener("click", () => $("music-file").click());
  $("music-file").addEventListener("change", () => {
    const file = $("music-file").files[0];
    $("music-file").value = "";
    if (!file) return;
    M_.useFile(file).then(() => {
      if (!settings.music) toggleSetting("music");
      flash("Playing " + file.name, 1.8);
    }, () => flash("That file can't be played here", 2));
  });
  $("music-builtin").addEventListener("click", () => { M_.useBuiltIn(); $("music-builtin").blur(); });
  // "Your track" plays the stored file, or asks for one if there isn't one yet.
  $("music-own").addEventListener("click", () => {
    if (!M_.useOwn()) $("music-file").click();
    $("music-own").blur();
  });
  M_.restore();
  syncMusic();

  resize();
  reset();
  enterGarage();
  startWorkers();
  A.car.load().then(() => {
    carReady = true;
    lastHud = 0;
    $("garage-start").disabled = false;
    setText($("garage-start"), "Start");
  }, error => { loadError = error.message; setText($("garage-start"), "Can't load the car"); });
  // Without the red car's strip there is simply no ghost; the run still works.
  A.ghost.load().then(() => { ghostReady = true; }, () => {});
  requestAnimationFrame(tick);

  // A small handle for testing from the console.
  window.KasumiPass = {
    car, rival, camera, tiles, particles, settings, skids, smoke, night, garage, enterGarage,
    music: M_,
    // Time to draw one garage frame (world plus showroom), in ms, for checking its cost.
    timeGarage: () => { const t = performance.now(); drawGarage(drawFrame()); return performance.now() - t; },
    get rivalFinish() { return rivalFinish; },
    setMode, setPace,
    toggle: toggleSetting,
    get race() { return race; },
    get best() { return best; },
    // Moving the car by hand voids the current run, so a test can never set a best time.
    place: s => { C.place(car, s); race.invalid = true; follow(0, true); },
  };
})();
