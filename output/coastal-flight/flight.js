
(function () {
  "use strict";

  const W = CoastWorld;
  const A = CoastAssets;
  const $ = id => document.getElementById(id);
  const canvas = $("world");
  const ctx = canvas.getContext("2d", {alpha:false});
  const map = $("map");
  const mapCtx = map.getContext("2d");
  const routeRows = [...$("route-list").children];
  const controls = $("controls");
  const compassMarks = [...document.querySelectorAll(".compass-marks span")];
  const keySet = new Set();
  const flightKeys = ["KeyA","KeyD","KeyW","KeyS","KeyQ","KeyE",
    "ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Space"];

  const minSpeed = 55;
  const maxSpeed = 165;
  const minClearance = 12;
  const climbRate = 90;
  const maxPitch = 0.38;
  const pullUpMargin = 4;
  // Seconds ahead along the flight path where the terrain is checked, so the jet starts
  // climbing over rising ground in time at any speed.
  const lookahead = [0.25, 0.5, 0.8, 1.15, 1.5];
  const cacheLimit = 80;
  const mapCacheLimit = 64;
  const tiles = new Map();
  const mapTiles = new Map();
  // Terrain chunks and map tiles waiting to be built, best first, and the ones being built.
  let queue = [];
  const inFlight = new Map();
  const workers = [];
  const plane = {};
  const camera = {};
  let haze;
  let hazePattern;
  let time;
  let waypoint;
  let paused;
  let assist;
  let ready = false;
  let loadError = null;
  let baseReady = false;
  let altitudeTarget;
  let throttle;
  let bank;
  let pitch;
  let climb;
  let pullUp;
  let behindTerrain = false;
  let boosting;
  let scale = 1;
  let dirty = true;
  let lastHud = -Infinity;
  let frameTime;
  let trail;
  let trailCredit;
  let frameList = [];
  // Settlements found so far (by id), and the nearest unfound one once the route is done.
  const discovered = new Set();
  let exploreGoal = null;
  let lastSurvey = -Infinity;

  function reset() {
    Object.assign(plane, W.start);
    time = 0;
    waypoint = 0;
    paused = true;
    assist = false;
    altitudeTarget = plane.z;
    throttle = plane.speed;
    bank = 0;
    pitch = 0;
    climb = 0;
    pullUp = false;
    boosting = false;
    trail = [];
    trailCredit = 0;
    haze = 0;
    discovered.clear();
    exploreGoal = null;
    lastSurvey = -Infinity;
    follow(0, true);
    dirty = true;
    refreshControls();
    drawHud();
  }

  // The camera looks ahead of the jet. The jet is drawn with perspective about the camera
  // centre (see project), so the lead is divided by its depth to keep it at the same place on
  // screen at every altitude, and it rises a little on screen as it climbs.
  function follow(dt, snap = false) {
    const k = W.depth(plane.z);
    const x = plane.x + Math.cos(plane.heading) * 132 / k;
    const y = plane.y * W.PITCH - plane.z * W.LIFT +
      (Math.sin(plane.heading) * 109 * W.PITCH + plane.z * W.LIFT * 0.25) / k;
    const t = snap ? 1 : 1 - Math.exp(-dt * 3.2);
    camera.x = snap ? x : W.mix(camera.x, x, t);
    camera.y = snap ? y : W.mix(camera.y, y, t);
  }

  function refreshControls() {
    $("pause").textContent = paused ? "Resume" : "Pause";
    $("pause").setAttribute("aria-pressed", String(paused));
    $("assist").textContent = assist ? "Take control" : waypoint === W.route.length ? "Explore" : "Follow route";
    $("assist").setAttribute("aria-pressed", String(assist));
    $("pause").disabled = $("assist").disabled = !ready;
    dirty = true;
  }

  function togglePause() {
    if (!ready) return;
    paused = !paused;
    keySet.clear();
    refreshControls();
    drawHud();
  }

  function toggleAssist() {
    if (!ready) return;
    if (assist) {
      assist = false;
      altitudeTarget = plane.z;
      throttle = W.clamp(plane.speed, minSpeed, maxSpeed);
    } else {
      assist = true;
      paused = false;
    }
    refreshControls();
    drawHud();
  }

  function takeControl(code) {
    if (!ready || controls.open) return;
    if (assist) {
      assist = false;
      altitudeTarget = plane.z;
      throttle = W.clamp(plane.speed, minSpeed, maxSpeed);
    }
    keySet.add(code);
    paused = false;
    refreshControls();
  }

  function openControls() {
    if (controls.open) return;
    paused = true;
    keySet.clear();
    refreshControls();
    drawHud();
    controls.showModal();
  }

  function bindControls() {
    for (const [id, action] of [["pause",togglePause],["assist",toggleAssist]]) {
      $(id).addEventListener("click", event => {
        if (event.detail > 0) event.currentTarget.blur();
        action();
      });
    }
    $("help").addEventListener("click", openControls);
    picker.addEventListener("change", () => {
      picker.blur();
      chooseJet(picker.value);
    });
    window.addEventListener("keydown", event => {
      if (controls.open || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target instanceof HTMLSelectElement) return;
      if (event.target instanceof HTMLButtonElement && event.code === "Space") return;
      if (!flightKeys.includes(event.code) && !["KeyP","KeyR","KeyH","KeyJ"].includes(event.code)) return;
      event.preventDefault();
      if (event.repeat) return;
      if (event.code === "KeyP") togglePause();
      else if (event.code === "KeyR" && ready) reset();
      else if (event.code === "KeyH") openControls();
      else if (event.code === "KeyJ") cycleJet(event.shiftKey ? -1 : 1);
      else if (flightKeys.includes(event.code)) takeControl(event.code);
    });
    window.addEventListener("keyup", event => keySet.delete(event.code));
    window.addEventListener("blur", () => keySet.clear());
    for (const button of document.querySelectorAll("[data-hold]")) {
      const code = button.dataset.hold;
      button.addEventListener("pointerdown", event => {
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        takeControl(code);
      });
      for (const event of ["pointerup", "lostpointercapture", "pointercancel"]) {
        button.addEventListener(event, () => keySet.delete(code));
      }
    }
  }

  function resize() {
    scale = Math.max(canvas.clientWidth >= 1060 ? 2 : 1,
      Math.ceil(canvas.clientWidth / 1120), Math.ceil(canvas.clientHeight / 880));
    canvas.width = Math.ceil(canvas.clientWidth / scale);
    canvas.height = Math.ceil(canvas.clientHeight / scale);
    ctx.imageSmoothingEnabled = false;
    dirty = true;
  }

  function chunkId(cx, cy) {
    return cx + "," + cy;
  }

  function finishChunk(id, data) {
    const tile = A.canvas(data.width, data.height);
    const c = tile.getContext("2d");
    const image = c.createImageData(data.width, data.height);
    new Uint32Array(image.data.buffer).set(data.pixels);
    c.putImageData(image, 0, 0);
    const roads = {country:new Path2D(), city:new Path2D()};
    for (const {kind, points} of data.roads) {
      roads[kind].moveTo(points[0], points[1]);
      for (let k = 2; k < points.length; k += 2) roads[kind].lineTo(points[k], points[k + 1]);
    }
    tiles.set(id, {image:tile, x:data.x, y:data.y, top:data.top, width:data.width, height:data.height,
      // Only ground tall enough to hide the jet keeps its pixel and row buffers.
      highest:data.highest > 80 ? data.highest : 0, pixels:data.highest > 80 ? data.pixels : null,
      rows:data.highest > 80 ? data.rows : null, foam:data.foam, waves:data.waves, roads,
      props:data.props.map(p => ({...p, sprite:A.get(p.asset, p.variant)}))});
    dirty = true;
    // Past the cache limit, drop the chunk farthest from the camera.
    while (tiles.size > cacheLimit) {
      let farthest = null, distance = -1;
      for (const [key, t] of tiles) {
        const d = Math.hypot(t.x + W.CHUNK / 2 - camera.x, (t.y + W.CHUNK / 2) * W.PITCH - camera.y);
        if (d > distance) {
          distance = d;
          farthest = key;
        }
      }
      tiles.delete(farthest);
    }
  }

  function finishMapTile(id, data) {
    const tile = A.canvas(W.MAP_TILE, W.MAP_TILE);
    const c = tile.getContext("2d");
    const image = c.createImageData(W.MAP_TILE, W.MAP_TILE);
    new Uint32Array(image.data.buffer).set(data.pixels);
    c.putImageData(image, 0, 0);
    const [tx, ty] = id.slice(2).split(",").map(Number);
    mapTiles.set(id, {image:tile, tx, ty});
    while (mapTiles.size > mapCacheLimit) {
      const [gx, gy] = mapOrigin();
      let farthest = null, distance = -1;
      for (const [key, t] of mapTiles) {
        const d = Math.hypot(t.tx * W.MAP_TILE - gx, t.ty * W.MAP_TILE - gy);
        if (d > distance) {
          distance = d;
          farthest = key;
        }
      }
      mapTiles.delete(farthest);
    }
    if (mapCtx) drawMap();
  }

  function finishJob(job, result) {
    inFlight.delete(job.id);
    if (job.kind === "map") finishMapTile(job.id, result);
    else finishChunk(job.id, result);
  }

  // A pool of background workers builds terrain and map tiles, up to four at once. Opened
  // from a file, or if workers fail, the main thread builds them one at a time instead.
  function startWorkers() {
    if (location.protocol === "file:" || typeof Worker === "undefined") return;
    const count = W.clamp((navigator.hardwareConcurrency || 2) - 1, 1, 4);
    for (let n = 0; n < count; n++) {
      try {
        const slot = {worker:new Worker("terrain-worker.js"), job:null};
        slot.worker.onmessage = ({data}) => {
          const job = slot.job;
          slot.job = null;
          if (job) finishJob(job, data.tile);
          pumpJobs();
        };
        slot.worker.onerror = () => {
          slot.worker.terminate();
          if (slot.job) inFlight.delete(slot.job.id);
          workers.splice(workers.indexOf(slot), 1);
          pumpJobs();
        };
        workers.push(slot);
      } catch {
        break;
      }
    }
  }

  function pumpJobs() {
    while (queue.length) {
      const job = queue[0];
      if (inFlight.has(job.id)) {
        queue.shift();
        continue;
      }
      if (workers.length) {
        const slot = workers.find(w => !w.job);
        if (!slot) return;
        queue.shift();
        slot.job = job;
        inFlight.set(job.id, job);
        slot.worker.postMessage(job);
      } else {
        if (inFlight.size) return;
        queue.shift();
        inFlight.set(job.id, job);
        setTimeout(() => {
          finishJob(job, job.kind === "map" ? W.mapTile(job.cx, job.cy) : W.terrainChunk(job.cx, job.cy));
          pumpJobs();
        }, 0);
        return;
      }
    }
  }

  // Works out which chunks to draw and which to build next: the ones on screen first, then a
  // ring around them, the map tiles in view, and chunks around the point the jet will reach in
  // about two and a half seconds.
  function updateChunks(now) {
    const size = W.CHUNK;
    const minX = Math.floor((camera.x - canvas.width / 2 - 42) / size);
    const maxX = Math.floor((camera.x + canvas.width / 2 + 42) / size);
    const minY = Math.floor((camera.y - canvas.height / 2 - 50) / (size * W.PITCH));
    // Chunks below the screen can still reach into view with their mountains, so they are drawn
    // once loaded, but only the chunks whose own ground is on screen hold up the first frame.
    const coreMaxY = Math.floor((camera.y + canvas.height / 2 + 82) / (size * W.PITCH));
    const maxY = Math.floor((camera.y + canvas.height / 2 + 82 + W.MAX_ELEVATION * W.LIFT) / (size * W.PITCH));
    const ahead = plane.speed * 2.5 + size * 0.5;
    const leadX = camera.x + Math.cos(plane.heading) * ahead;
    const leadY = camera.y + Math.sin(plane.heading) * ahead * W.PITCH;
    const leadCX = Math.floor(leadX / size), leadCY = Math.floor(leadY / (size * W.PITCH));
    const draw = [];
    const jobs = new Map();
    let visibleMissing = 0;
    const consider = (cx, cy) => {
      const id = chunkId(cx, cy);
      if (jobs.has(id)) return;
      const visible = cx >= minX && cx <= maxX && cy >= minY && cy <= maxY;
      const tile = tiles.get(id);
      if (tile) {
        if (visible && !draw.includes(tile)) draw.push(tile);
        return;
      }
      if (visible && cy <= coreMaxY) visibleMissing++;
      if (inFlight.has(id)) return;
      const dx = (cx + 0.5) * size - (visible ? camera.x : leadX);
      const dy = (cy + 0.5) * size * W.PITCH - (visible ? camera.y : leadY);
      jobs.set(id, {id, kind:"chunk", cx, cy, score:Math.hypot(dx,dy) + (visible ? 0 : 10000)});
    };
    for (let cy = minY - 1; cy <= maxY + 1; cy++) {
      for (let cx = minX - 1; cx <= maxX + 1; cx++) consider(cx, cy);
    }
    for (let cy = leadCY - 1; cy <= leadCY + 1; cy++) {
      for (let cx = leadCX - 1; cx <= leadCX + 1; cx++) consider(cx, cy);
    }
    for (const job of wantedMapTiles()) jobs.set(job.id, job);
    queue = [...jobs.values()].sort((a,b) => a.score - b.score);
    frameList = draw.sort((a, b) => a.y - b.y || a.x - b.x);
    if (!baseReady && visibleMissing === 0 && draw.length) {
      baseReady = true;
      ready = !loadError && jetLoaded;
      refreshControls();
      drawHud();
    }
    pumpJobs();
  }

  // The current target: the next route stop, or once the route is done, the nearest settlement
  // not yet found.
  function currentGoal() {
    return W.route[waypoint] ?? exploreGoal;
  }

  function settlementsWithin(radius) {
    return W.settlementsAround(plane.x - radius, plane.y - radius, plane.x + radius, plane.y + radius);
  }

  // Twice a second: mark settlements the jet flies over as found, and pick the next one.
  function survey() {
    if (time - lastSurvey < 0.5) return;
    lastSurvey = time;
    for (const s of settlementsWithin(400)) {
      if (discovered.has(s.id) || Math.hypot((plane.x - s.x) / s.w, (plane.y - s.y) / s.h) > 1.15) continue;
      discovered.add(s.id);
      announce("Found " + s.name);
      if (exploreGoal?.id === s.id) exploreGoal = null;
    }
    if (waypoint < W.route.length || (exploreGoal && !discovered.has(exploreGoal.id))) return;
    let best = null, distance = Infinity;
    for (const s of settlementsWithin(3600)) {
      const d = Math.hypot(s.x - plane.x, s.y - plane.y);
      if (!discovered.has(s.id) && d < distance) {
        distance = d;
        best = s;
      }
    }
    exploreGoal = best && {id:best.id, name:best.name, x:best.x, y:best.y, kind:best.kind,
      radius:Math.max(best.w, best.h) * 1.1, explore:true};
    refreshControls();
  }

  function updateRoute() {
    survey();
    const target = W.route[waypoint];
    if (!target || Math.hypot(plane.x - target.x, plane.y - target.y) > target.radius) return;
    waypoint++;
    if (waypoint === W.route.length && assist) {
      assist = false;
      throttle = minSpeed + 12;
      altitudeTarget = plane.z;
      paused = true;
    }
    refreshControls();
    drawHud();
  }

  function updateFlight(dt) {
    const turnInput = Number(keySet.has("KeyD") || keySet.has("ArrowRight")) -
      Number(keySet.has("KeyA") || keySet.has("ArrowLeft"));
    const throttleInput = Number(keySet.has("KeyW") || keySet.has("ArrowUp")) -
      Number(keySet.has("KeyS") || keySet.has("ArrowDown"));
    const climbInput = Number(keySet.has("KeyE")) - Number(keySet.has("KeyQ"));
    let turn = turnInput;
    boosting = keySet.has("Space");
    if (assist) {
      const goal = currentGoal();
      if (goal) {
        const dx = goal.x - plane.x, dy = goal.y - plane.y;
        const diff = W.angleDifference(Math.atan2(dy, dx), plane.heading);
        turn = W.clamp(diff * 1.9, -1, 1);
        throttle = Math.abs(diff) > 0.65 ? 91 : 148;
        const nextShore = W.elevation(plane.x + Math.cos(plane.heading) * 120, plane.y + Math.sin(plane.heading) * 120);
        const clearance = goal.explore ? 80 : [95, 72, 66, 60, 71][waypoint];
        const local = W.elevation(plane.x, plane.y);
        altitudeTarget = Math.max(local, nextShore) + clearance;
      }
    } else {
      throttle = W.clamp(throttle + throttleInput * 83 * dt, minSpeed, maxSpeed);
      // The target is height above sea level, held between the ground under the jet and the
      // ceiling, so Q and E always take effect at once.
      const floor = W.elevation(plane.x, plane.y) + minClearance;
      altitudeTarget = W.clamp(altitudeTarget + climbInput * climbRate * dt, floor, W.CEILING);
    }

    const response = 1 - Math.exp(-dt * 3.4);
    const targetSpeed = boosting ? 245 : throttle;
    plane.speed = W.mix(plane.speed, targetSpeed, response);
    const turnRate = W.mix(2.65, 1.28, W.clamp((plane.speed - 65) / 180, 0, 1));
    plane.heading = W.angleDifference(plane.heading + turn * turnRate * dt, 0);
    const vx = Math.cos(plane.heading), vy = Math.sin(plane.heading);
    const x = plane.x + vx * plane.speed * dt, y = plane.y + vy * plane.speed * dt;
    const localFloor = W.elevation(x, y) + minClearance;
    const leadFloor = terrainAhead(x, y, vx, vy, plane.speed) + minClearance;
    const targetAltitude = W.clamp(Math.max(altitudeTarget, localFloor, leadFloor), 0, W.CEILING);
    pullUp = leadFloor > Math.max(altitudeTarget, localFloor) + pullUpMargin;
    const lastZ = plane.z;
    plane.z = Math.max(localFloor, W.mix(plane.z, targetAltitude, 1 - Math.exp(-dt * 3.9)));
    plane.x = x;
    plane.y = y;
    climb = W.mix(climb, (plane.z - lastZ) / dt, 1 - Math.exp(-dt * 8));
    const pitchTarget = W.clamp(Math.atan2(climb, plane.speed), -maxPitch, maxPitch);
    pitch = W.mix(pitch, pitchTarget, 1 - Math.exp(-dt * 7));
    bank = W.mix(bank, turn, 1 - Math.exp(-dt * 6));
    haze = W.mix(haze, cloudCover(), 1 - Math.exp(-dt * 5));
    time += dt;
    follow(dt);
    updateTrail();
    updateRoute();
  }

  // How far the jet is inside a cloud: 0 in clear air, 1 deep inside.
  function cloudCover() {
    let cover = 0;
    for (const c of W.cloudsIn(plane.x - 130, plane.y - 130, plane.x + 130, plane.y + 130, time)) {
      const depth = A.cloudDepth(A.cloudSprite(c.kind, c.variant), plane.x - c.x, plane.y - c.y, plane.z - c.z);
      cover = Math.max(cover, W.smooth(1.15, 0.45, depth) * (c.layer === "high" ? 0.45 : 1));
    }
    return cover;
  }

  function terrainAhead(x, y, vx, vy, speed) {
    let highest = W.elevation(x + vx * 48, y + vy * 48);
    for (const t of lookahead) {
      const d = Math.max(48, speed * t);
      highest = Math.max(highest, W.elevation(x + vx * d, y + vy * d));
    }
    return highest;
  }

  function updateTrail() {
    while (trail.length && time - trail[0].birth > 0.70) trail.shift();
    if (time < trailCredit) return;
    trailCredit = time + (boosting ? 0.016 : 0.031);
    const vx = Math.cos(plane.heading), vy = Math.sin(plane.heading);
    for (const port of A.enginePorts(plane.heading)) {
      trail.push({x:plane.x + port.x, y:plane.y + port.y, z:plane.z + port.z,
        vx, vy, birth:time, bright:boosting});
    }
  }

  // Each chunk carries its own road paths; every style is stroked across all chunks in turn so
  // the road edges sit under the road surfaces everywhere.
  const roadStyles = [
    ["country", 6, "#817451"], ["country", 4, "#c2b882"],
    ["city", 7, "#82928a"], ["city", 5, "#556b68"], ["city", 1, "#b0af89", [3, 7]]
  ];
  function drawRoads() {
    ctx.lineJoin = ctx.lineCap = "round";
    for (const [kind, width, color, dash] of roadStyles) {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.setLineDash(dash ?? []);
      for (const tile of frameList) ctx.stroke(tile.roads[kind]);
    }
    ctx.setLineDash([]);
  }

  function drawWater() {
    const crest = time * 1.75;
    for (const tile of frameList) {
      ctx.fillStyle = "#79bed0";
      ctx.globalAlpha = 0.30;
      for (const [x,y,phase,shallow] of tile.waves) {
        if (Math.sin(crest * 2.3 + phase * W.TAU) < (shallow ? -0.1 : 0.14)) continue;
        const drift = Math.floor((crest + phase * 4) % 5);
        ctx.fillRect(x + drift, y, phase > 0.91 ? 5 : phase > 0.72 ? 3 : 2, 1);
        if (phase > 0.95) ctx.fillRect(x + 3 + drift, y + 1, 3, 1);
      }
      ctx.globalAlpha = 1;
      for (const [x,y,shore,phase] of tile.foam) {
        const ripple = Math.sin(crest * 1.4 + phase * 4);
        if (shore < -3 - (ripple + 1) * 2 || phase + ripple * 0.22 < 0.10) continue;
        ctx.fillStyle = shore > -1.8 || phase > 0.77 ? "#e3f3cc" : "#a6e3cf";
        ctx.fillRect(x, y, 1 + Number(phase > 0.57), 1);
      }
    }
  }

  // Screen position of a point in the air. Ground-level things use plain groundY; things above it
  // are pushed away from the camera centre by their depth, so they grow and move with parallax.
  function project(x, y, z) {
    const k = W.depth(z);
    return [camera.x + (x - camera.x) * k, camera.y + (W.groundY(y, z) - camera.y) * k];
  }

  function drawSprite(sprite, x, y) {
    ctx.drawImage(sprite.image, Math.round(x - sprite.ox), Math.round(y - sprite.oy));
  }

  // Where a cloud's shadow lands: along the light, onto the ground under that point.
  function shadowSpot(cloud) {
    let travel = cloud.z;
    let x, y, ground;
    for (let i = 0; i < 2; i++) {
      x = cloud.x + A.LIGHT_X * travel;
      y = cloud.y + A.LIGHT_Y * travel;
      ground = W.elevation(x, y);
      travel = cloud.z - ground;
    }
    return [x, W.groundY(y, ground), travel];
  }

  // The clouds in or near view, each with its sprite, screen position, shadow position, and a
  // sort key at its middle height.
  function skyClouds(ox, oy) {
    const margin = 240, top = W.CEILING;
    const x0 = -ox - margin - A.LIGHT_X * top, x1 = -ox + canvas.width + margin;
    const y0 = (-oy - margin) / W.PITCH - A.LIGHT_Y * top;
    const y1 = (-oy + canvas.height + margin + top * W.LIFT) / W.PITCH;
    const visible = (sprite, x, y) => x - sprite.ox + ox < canvas.width && x - sprite.ox + sprite.image.width + ox > 0 &&
      y - sprite.oy + oy < canvas.height && y - sprite.oy + sprite.image.height + oy > 0;
    const list = [];
    for (const cloud of W.cloudsIn(x0, y0, x1, y1, time)) {
      const sprite = A.cloudSprite(cloud.kind, cloud.variant);
      const [sx, sy] = project(cloud.x, cloud.y, cloud.z);
      const [shadowX, shadowY, travel] = shadowSpot(cloud);
      const showCloud = visible(sprite, sx, sy);
      const showShadow = travel > 0 && visible(sprite.shadow, shadowX, shadowY);
      if (!showCloud && !showShadow) continue;
      list.push({...cloud, sprite, sx, sy, shadowX, shadowY, showCloud, showShadow,
        key: cloud.z + sprite.height * 0.5});
    }
    return list.sort((a, b) => a.key - b.key);
  }

  // Shadows multiply over the ground and its props, so they darken and cool whatever they
  // cross: deep blue on the sea, dark green on the forest. High wisps cast only faint ones.
  function drawCloudShadows(list) {
    ctx.globalCompositeOperation = "multiply";
    for (const c of list) {
      if (!c.showShadow) continue;
      ctx.globalAlpha = c.layer === "high" ? 0.22 : 0.82;
      drawSprite(c.sprite.shadow, c.shadowX, c.shadowY);
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }

  function drawExhaust() {
    for (const p of trail) {
      const age = time - p.birth;
      const [x, y] = project(p.x - p.vx * age * 34, p.y - p.vy * age * 34, p.z);
      const alpha = W.clamp(1 - age / (p.bright ? 0.53 : 0.31), 0, 1);
      if (!alpha) continue;
      const size = p.bright ? Math.ceil(4 * alpha) : Math.ceil(2 * alpha);
      ctx.fillStyle = age < 0.09 ? (p.bright ? "#ffe6ac" : "#c5fbef") :
        p.bright ? "#ee9e65" : "#9ad2d4";
      ctx.globalAlpha = alpha;
      ctx.fillRect(Math.round(x - size / 2), Math.round(y - size / 2), size + 1, size);
    }
    ctx.globalAlpha = 1;
  }

  // A cloud thins out as the jet flies into it, and a cloud drawn over the jet thins where it
  // covers it, so the jet always stays visible. High wisps are always partly see-through.
  function drawCloud(cloud, jet) {
    if (!cloud.showCloud) return;
    const {sprite} = cloud;
    let fade = 0;
    if (jet) {
      const depth = A.cloudDepth(sprite, plane.x - cloud.x, plane.y - cloud.y, plane.z - cloud.z);
      fade = W.smooth(3, 0.8, depth) * 0.7;
      if (jet.under) {
        const left = cloud.sx - sprite.ox, top = cloud.sy - sprite.oy;
        const gapX = Math.max(left - jet.x, 0, jet.x - left - sprite.image.width);
        const gapY = Math.max(top - jet.y, 0, jet.y - top - sprite.image.height);
        fade = Math.max(fade, W.smooth(34, 0, Math.hypot(gapX, gapY)) * 0.5);
      }
    }
    ctx.globalAlpha = (cloud.layer === "high" ? 0.62 : 1) * (1 - fade);
    drawSprite(sprite, cloud.sx, cloud.sy);
    ctx.globalAlpha = 1;
  }

  // Mountains nearer the viewer than the jet hide it. Each tile pixel knows which terrain row
  // painted it, so the pixels around the jet that came from ground south of the jet and higher
  // than it are copied back over it. A faint outline keeps the jet's position readable.
  let occluder = null;
  function occludeJet(jet, jx, jy) {
    const left = Math.round(jx - jet.ox), top = Math.round(jy - jet.oy);
    const w = jet.image.width, h = jet.image.height;
    const covering = frameList.filter(t => t.highest > plane.z - 4 && t.x < left + w && t.x + t.width > left &&
      t.top < top + h && t.top + t.height > top && t.y + W.CHUNK > plane.y);
    if (!covering.length) return false;
    if (!occluder || occluder.width < w || occluder.height < h) {
      occluder = A.canvas(Math.max(w, occluder?.width ?? 0), Math.max(h, occluder?.height ?? 0));
    }
    const c = occluder.getContext("2d");
    const image = c.createImageData(w, h);
    const out = new Uint32Array(image.data.buffer);
    let hidden = 0;
    for (const t of covering) {
      const x0 = Math.max(left, t.x), x1 = Math.min(left + w, t.x + t.width);
      const y0 = Math.max(top, t.top), y1 = Math.min(top + h, t.top + t.height);
      for (let py = y0; py < y1; py++) {
        const rowStart = (py - t.top) * t.width - t.x;
        for (let px = x0; px < x1; px++) {
          const painted = t.rows[rowStart + px];
          if (!painted) continue;
          const groundRow = t.y + painted - 1;
          if (groundRow <= plane.y + 2) continue;
          // The visible face's height at this pixel, from where its row sits on screen.
          if ((groundRow * W.PITCH - py) / W.LIFT < plane.z - 2) continue;
          out[(py - top) * w + px - left] = t.pixels[rowStart + px];
          hidden++;
        }
      }
    }
    if (!hidden) return false;
    c.clearRect(0, 0, occluder.width, occluder.height);
    c.putImageData(image, 0, 0);
    ctx.drawImage(occluder, 0, 0, w, h, left, top, w, h);
    ctx.globalAlpha = 0.3;
    drawSprite(jet.shadow, jx, jy);
    ctx.globalAlpha = 1;
    return true;
  }

  // Inside a cloud the view washes out to a dithered white haze.
  function drawHaze() {
    if (haze < 0.02) return;
    if (!hazePattern) {
      const tile = A.canvas(2, 2);
      const c = tile.getContext("2d");
      c.fillStyle = "#f6f8fc";
      c.fillRect(0, 0, 1, 1);
      c.fillRect(1, 1, 1, 1);
      hazePattern = ctx.createPattern(tile, "repeat");
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = haze * 0.5;
    ctx.fillStyle = "#e9eef7";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = haze * 0.75;
    ctx.fillStyle = hazePattern;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  }

  function drawFrame() {
    const ox = Math.round(canvas.width / 2 - camera.x);
    const oy = Math.round(canvas.height / 2 - camera.y);
    ctx.setTransform(1,0,0,1,0,0);
    ctx.fillStyle = "#204c74";
    ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.translate(ox, oy);
    for (const tile of frameList) ctx.drawImage(tile.image,tile.x,tile.top);
    drawWater();
    drawRoads();

    const props = [];
    for (const tile of frameList) {
      for (const prop of tile.props) {
        if (prop.x + ox < -33 || prop.x + ox > canvas.width + 33) continue;
        const y = W.groundY(prop.y, prop.z);
        if (y + oy < -33 || y + oy > canvas.height + 33) continue;
        props.push(prop);
      }
    }
    props.sort((a,b) => a.y - b.y);
    ctx.globalAlpha = 0.32;
    for (const p of props) drawSprite(p.sprite.shadow, p.x, W.groundY(p.y,p.z));
    ctx.globalAlpha = 1;
    for (const p of props) drawSprite(p.sprite, p.x, W.groundY(p.y,p.z));

    const activeClouds = skyClouds(ox, oy);
    drawCloudShadows(activeClouds);

    if (jetLoaded) {
      // The jet is drawn at its depth, but its shadow stays ground-sized, so the gap between
      // them and their difference in size show the height. The shadow fades as the jet climbs.
      const jet = A.aircraft(plane.heading, bank, pitch, W.depth(plane.z));
      const groundJet = A.aircraft(plane.heading, bank, pitch, 1);
      let travel = plane.z, shadowX, shadowY, ground;
      for (let i = 0; i < 2; i++) {
        shadowX = plane.x + travel * A.LIGHT_X;
        shadowY = plane.y + travel * A.LIGHT_Y;
        ground = W.elevation(shadowX,shadowY);
        travel = Math.max(0, plane.z - ground);
      }
      ctx.globalAlpha = 0.38 - W.clamp(travel * 0.00042, 0, 0.24);
      drawSprite(groundJet.shadow, shadowX, W.groundY(shadowY,ground));
      ctx.globalAlpha = 1;
      const above = activeClouds.findIndex(c => c.key > plane.z);
      const split = above < 0 ? activeClouds.length : above;
      const [jx, jy] = project(plane.x, plane.y, plane.z);
      const below = {x:jx, y:jy, under:false}, over = {x:jx, y:jy, under:true};
      for (let i = 0; i < split; i++) drawCloud(activeClouds[i], below);
      drawHaze();
      drawExhaust();
      drawSprite(jet, jx, jy);
      behindTerrain = occludeJet(jet, jx, jy);
      for (let i = split; i < activeClouds.length; i++) drawCloud(activeClouds[i], over);
    } else {
      for (const c of activeClouds) drawCloud(c, null);
    }
    drawWaypoint(ox,oy);
  }

  function drawWaypoint(ox, oy) {
    const label = $("waypoint");
    const goal = currentGoal();
    if (!ready || !goal || (paused && waypoint === 0)) {
      label.hidden = true;
      return;
    }
    const px = Math.round(goal.x);
    const py = W.groundY(goal.y,W.elevation(goal.x,goal.y)) - 5;
    const dx = (px + ox) * canvas.clientWidth / canvas.width;
    const dy = (py + oy) * canvas.clientHeight / canvas.height;
    const visible = dx > 52 && dx < canvas.clientWidth - 52 && dy > 83 && dy < canvas.clientHeight - 66;
    label.hidden = !visible;
    if (!visible) return;
    label.firstElementChild.textContent = goal.name;
    label.style.left = dx + "px";
    label.style.top = (dy - 17) + "px";
    ctx.strokeStyle = "#ffe4a7";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, py - 4);
    ctx.lineTo(px + 4, py);
    ctx.lineTo(px, py + 4);
    ctx.lineTo(px - 4, py);
    ctx.closePath();
    ctx.stroke();
  }

  // The navigation map stays centred on the jet, north up, and scrolls as it flies. It is
  // pieced together from tiles built in the background.
  function mapOrigin() {
    return [Math.round(plane.x / W.MAP_STEP - map.width / 2), Math.round(plane.y / W.MAP_STEP - map.height / 2)];
  }

  function wantedMapTiles() {
    const [gx, gy] = mapOrigin();
    const jobs = [];
    for (let ty = Math.floor(gy / W.MAP_TILE) - 1; ty <= Math.floor((gy + map.height) / W.MAP_TILE) + 1; ty++) {
      for (let tx = Math.floor(gx / W.MAP_TILE) - 1; tx <= Math.floor((gx + map.width) / W.MAP_TILE) + 1; tx++) {
        const id = "m:" + tx + "," + ty;
        if (mapTiles.has(id) || inFlight.has(id)) continue;
        const d = Math.hypot((tx + 0.5) * W.MAP_TILE - gx - map.width / 2, (ty + 0.5) * W.MAP_TILE - gy - map.height / 2);
        jobs.push({id, kind:"map", cx:tx, cy:ty, score:5000 + d});
      }
    }
    return jobs;
  }

  function drawMap() {
    const [gx, gy] = mapOrigin();
    const at = (x, y) => [x / W.MAP_STEP - gx, y / W.MAP_STEP - gy];
    mapCtx.fillStyle = "#193b4d";
    mapCtx.fillRect(0, 0, map.width, map.height);
    for (let ty = Math.floor(gy / W.MAP_TILE); ty <= Math.floor((gy + map.height) / W.MAP_TILE); ty++) {
      for (let tx = Math.floor(gx / W.MAP_TILE); tx <= Math.floor((gx + map.width) / W.MAP_TILE); tx++) {
        const tile = mapTiles.get("m:" + tx + "," + ty);
        if (tile) mapCtx.drawImage(tile.image, tx * W.MAP_TILE - gx, ty * W.MAP_TILE - gy);
      }
    }
    mapCtx.lineWidth = 1;
    mapCtx.strokeStyle = "#ffe2a3b8";
    mapCtx.setLineDash([2,3]);
    mapCtx.beginPath();
    W.route.forEach((point,index) => {
      const [x,y] = at(point.x,point.y);
      if (index === 0) mapCtx.moveTo(x,y);
      else mapCtx.lineTo(x,y);
    });
    mapCtx.stroke();
    mapCtx.setLineDash([]);
    const diamond = (x, y, fill, stroke, filled) => {
      mapCtx.save();
      mapCtx.translate(Math.round(x) + 0.5, Math.round(y) + 0.5);
      mapCtx.rotate(Math.PI / 4);
      mapCtx.fillStyle = fill;
      mapCtx.strokeStyle = stroke;
      if (filled) mapCtx.fillRect(-2,-2,4,4);
      else mapCtx.strokeRect(-2,-2,4,4);
      mapCtx.restore();
    };
    W.route.forEach((point,index) => {
      const [x,y] = at(point.x,point.y);
      diamond(x, y, index < waypoint ? "#9cccb0" : "#f5d599", "#f5d599", index <= waypoint);
    });
    // Found settlements are small squares; the next one to find is an open diamond.
    for (const s of settlementsWithin(900)) {
      if (!discovered.has(s.id)) continue;
      const [x, y] = at(s.x, s.y);
      mapCtx.fillStyle = "#20374599";
      mapCtx.fillRect(Math.round(x) - 2, Math.round(y) - 2, 5, 5);
      mapCtx.fillStyle = s.kind === "town" ? "#f0c27f" : "#e9dcb4";
      mapCtx.fillRect(Math.round(x) - 1, Math.round(y) - 1, 3, 3);
    }
    if (exploreGoal) {
      const [rx, ry] = at(exploreGoal.x, exploreGoal.y);
      const x = W.clamp(rx, 4, map.width - 4), y = W.clamp(ry, 4, map.height - 4);
      diamond(x, y, "#f5d599", "#f5d599", false);
    }

    const [x, y] = at(plane.x, plane.y);
    mapCtx.save();
    mapCtx.translate(x,y);
    mapCtx.rotate(plane.heading);
    mapCtx.beginPath();
    mapCtx.moveTo(6,0);
    mapCtx.lineTo(-4,-4);
    mapCtx.lineTo(-2,0);
    mapCtx.lineTo(-4,4);
    mapCtx.closePath();
    mapCtx.lineWidth = 2;
    mapCtx.strokeStyle = "#203745";
    mapCtx.stroke();
    mapCtx.fillStyle = "#ffffff";
    mapCtx.fill();
    mapCtx.restore();
  }

  function currentLocation() {
    const close = W.route.slice(1).find(p => Math.hypot(p.x - plane.x,p.y - plane.y) < p.radius * 1.4);
    if (close) return close.name;
    const town = settlementsWithin(300).find(s => Math.hypot((plane.x - s.x) / s.w, (plane.y - s.y) / s.h) < 1.4);
    if (town) return town.name;
    const shore = W.shoreline(plane.x, plane.y);
    const home = W.authoredWeight(plane.x, plane.y) > 0.5;
    if (shore < -300 && !home) return "Open sea";
    if (shore < -62) return "Offshore";
    if (shore < 0) return "Coastal waters";
    if (shore < 22) return "Shoreline";
    const high = W.elevation(plane.x, plane.y, shore) > 330;
    if (W.mountains(plane.x, plane.y) > 60) return home ? (high ? "Cedar Range peaks" : "Cedar Range") : high ? "High peaks" : "Highlands";
    const {dry, wet, cold} = W.biome(plane.x, plane.y);
    const forest = W.canopy(plane.x, plane.y, shore) > 0.34;
    if (cold > 0.6) return forest ? "Northern pines" : "Tundra";
    if (dry > 0.5) return "Dry plains";
    if (wet > 0.5 && forest) return "Wetwoods";
    return forest ? "Forest uplands" : "Inland";
  }

  function setText(node, value) {
    if (node.textContent !== String(value)) node.textContent = value;
  }

  const altimeter = {
    ground:document.querySelector(".alt-ground"), target:document.querySelector(".alt-target"),
    jet:document.querySelector(".alt-jet"), clouds:document.querySelector(".alt-clouds"),
    cirrus:document.querySelector(".alt-cirrus")
  };
  const altitudeShare = z => (W.clamp(z / W.CEILING, 0, 1) * 100).toFixed(1) + "%";

  // Marks each cloud layer on the altimeter, from its lowest base to its tallest top. This
  // also bakes every cloud sprite up front, so none is built mid-flight.
  function drawCloudBand() {
    for (const layer of W.CLOUD_LAYERS) {
      const kinds = layer.name === "high" ? ["wisp"] : ["puff", "cumulus", "tower", "bank"];
      let tallest = 0;
      for (const kind of kinds) {
        for (let v = 0; v < A.CLOUD_KINDS[kind].variants; v++) {
          tallest = Math.max(tallest, A.cloudSprite(kind, v).height);
        }
      }
      const band = layer.name === "high" ? altimeter.cirrus : altimeter.clouds;
      band.style.bottom = altitudeShare(layer.base[0]);
      band.style.height = `calc(${altitudeShare(layer.base[1] + tallest)} - ${altitudeShare(layer.base[0])})`;
    }
  }

  function drawHud() {
    const ground = W.elevation(plane.x,plane.y);
    const altitude = Math.round(plane.z - ground);
    const bearing = (Math.round(plane.heading * 180 / Math.PI) + 450) % 360;
    const compass = ["N","NE","E","SE","S","SW","W","NW"];
    const sector = Math.round(bearing / 45);
    compassMarks.forEach((mark,index) => setText(mark,compass[(sector + index + 7) % 8]));
    setText($("heading"), String(bearing).padStart(3,"0") + "°");
    setText($("speed"), Math.round(plane.speed));
    setText($("altitude"), altitude);
    setText($("msl"), Math.round(plane.z));
    const rate = paused ? 0 : Math.round(climb);
    setText($("climb"), (rate > 0 ? "+" : rate < 0 ? "−" : "") + Math.abs(rate));
    altimeter.ground.style.height = altitudeShare(ground);
    altimeter.jet.style.bottom = altitudeShare(plane.z);
    altimeter.target.style.bottom = altitudeShare(altitudeTarget);
    setText($("location"), currentLocation());
    setText($("route-count"), waypoint + " / " + W.route.length);
    const explore = $("explore");
    explore.hidden = waypoint < W.route.length;
    if (!explore.hidden) {
      const found = discovered.size + (discovered.size === 1 ? " place" : " places") + " found";
      setText(explore, exploreGoal ? "Next: " + exploreGoal.name + " \u00b7 " + found : found);
    }
    routeRows.forEach((row,index) => {
      row.classList.toggle("done",index < waypoint);
      row.classList.toggle("current",index === waypoint);
      if (index === waypoint) row.setAttribute("aria-current","step");
      else row.removeAttribute("aria-current");
    });
    const status = loadError ? "Aircraft asset unavailable" : !ready ? "Loading coast" :
      notice && performance.now() < notice.until ? notice.text :
      waypoint === W.route.length && paused ? "Route complete" : paused ? (time > 0 ? "Paused" : "Ready to fly") :
      pullUp ? "Pull up: terrain ahead" : altitude < 21 ? "Low terrain clearance" :
      haze > 0.4 ? "In cloud" : behindTerrain ? "Behind the ridge" : boosting ? "Boost active" :
      assist ? (waypoint === W.route.length ? "Exploring" : "Following route") : "Free flight";
    $("status").classList.toggle("warning", (altitude < 21 || pullUp) && !paused);
    setText($("status"),status);
    drawMap();
  }

  function tick(now) {
    const dt = Math.min(0.05, (now - (frameTime ?? now)) / 1000);
    frameTime = now;
    if (ready && !paused && dt > 0) {
      updateFlight(dt);
      dirty = true;
    }
    if (dirty || inFlight.size || queue.length) updateChunks(now);
    if (dirty) {
      drawFrame();
      dirty = false;
    }
    if (ready && !paused && now - lastHud > 95) {
      lastHud = now;
      drawHud();
    }
    requestAnimationFrame(tick);
  }

  // Aircraft selection. The choice comes from ?jet=<folder>, then the last saved pick, then the
  // default, and the current aircraft keeps flying while the next strip loads.
  const picker = $("aircraft");
  const jetIds = Object.keys(A.JETS);
  const storageKey = "coastal-flight:jet";
  let jetLoaded = false;
  let jetId = null;
  let jetRequest = 0;
  let notice = null;

  for (const id of jetIds) picker.add(new Option(A.JETS[id].name, id));

  function savedJet() {
    const fromUrl = new URLSearchParams(location.search).get("jet");
    if (A.JETS[fromUrl]) return fromUrl;
    try {
      const stored = localStorage.getItem(storageKey);
      if (A.JETS[stored]) return stored;
    } catch {}
    return A.DEFAULT_JET;
  }

  function announce(text) {
    notice = {text, until:performance.now() + 2200};
    drawHud();
    setTimeout(drawHud, 2300);
  }

  function chooseJet(id) {
    if (!A.JETS[id] || id === jetId) return Promise.resolve();
    const request = ++jetRequest;
    picker.value = id;
    return A.loadJet(id).then(() => {
      if (request !== jetRequest) return;
      jetId = id;
      trail = [];
      try { localStorage.setItem(storageKey, id); } catch {}
      if (!jetLoaded) {
        jetLoaded = true;
        ready = baseReady;
        refreshControls();
      } else {
        announce(A.JETS[id].name);
      }
      dirty = true;
      drawHud();
    }).catch(error => {
      if (request !== jetRequest) return;
      console.error(error);
      if (jetId) {
        picker.value = jetId;
        announce("Aircraft unavailable");
      } else if (id !== A.DEFAULT_JET) {
        return chooseJet(A.DEFAULT_JET);
      } else {
        loadError = error;
        drawHud();
      }
    });
  }

  function cycleJet(step) {
    const from = jetIds.indexOf(picker.value);
    chooseJet(jetIds[(from + step + jetIds.length) % jetIds.length]);
  }

  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  drawCloudBand();
  reset();
  startWorkers();
  bindControls();
  requestAnimationFrame(tick);
  chooseJet(savedJet());
})();

