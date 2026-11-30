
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
  const cacheLimit = 68;
  const tiles = new Map();
  let queue = [];
  let pending = null;
  let worker;
  const plane = {};
  const camera = {};
  let clouds;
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
  let boosting;
  let scale = 1;
  let dirty = true;
  let lastHud = -Infinity;
  let frameTime;
  let trail;
  let trailCredit;
  let frameList = [];
  let mapBackground;
  let roadPaths;

  function reset() {
    Object.assign(plane, W.start);
    time = 0;
    waypoint = 0;
    paused = true;
    assist = false;
    altitudeTarget = plane.z;
    throttle = plane.speed;
    bank = 0;
    boosting = false;
    trail = [];
    trailCredit = 0;
    clouds = W.cloudStarts.map(([x,y,z,variant], index) =>
      ({x, y, z, wind:3.5 + (index % 4) * 0.62, sprite:A.get("cloud", variant)}));
    follow(0, true);
    dirty = true;
    refreshControls();
    drawHud();
  }

  function follow(dt, snap = false) {
    const x = plane.x + Math.cos(plane.heading) * 132;
    const y = (plane.y + Math.sin(plane.heading) * 109) * W.PITCH - plane.z * W.LIFT * 0.63;
    const t = snap ? 1 : 1 - Math.exp(-dt * 3.2);
    camera.x = snap ? x : W.mix(camera.x, x, t);
    camera.y = snap ? y : W.mix(camera.y, y, t);
  }

  function refreshControls() {
    $("pause").textContent = paused ? "Resume" : "Pause";
    $("pause").setAttribute("aria-pressed", String(paused));
    $("assist").textContent = assist ? "Take control" : waypoint === W.route.length ? "Repeat route" : "Follow route";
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
      if (waypoint === W.route.length) reset();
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
    tiles.set(id, {image:tile, x:data.x, top:data.top, foam:data.foam, waves:data.waves,
      props:data.props.map(p => ({...p, sprite:A.get(p.asset, p.variant)})), touched:performance.now()});
    pending = null;
    dirty = true;
    if (tiles.size > cacheLimit) {
      const oldest = [...tiles].sort(([, a], [, b]) => a.touched - b.touched)[0];
      tiles.delete(oldest[0]);
    }
  }

  function startWorker() {
    if (location.protocol === "file:" || typeof Worker === "undefined") return;
    try {
      worker = new Worker("terrain-worker.js");
      worker.onmessage = ({data}) => finishChunk(data.id, data.tile);
      worker.onerror = () => {
        worker.terminate();
        worker = undefined;
        pending = null;
      };
    } catch {
      worker = undefined;
    }
  }

  function pumpChunks() {
    if (pending || !queue.length) return;
    pending = queue[0];
    if (worker) {
      worker.postMessage(pending);
      return;
    }
    const request = pending;
    setTimeout(() => finishChunk(request.id, W.terrainChunk(request.cx, request.cy)), 0);
  }

  function updateChunks(now) {
    const size = W.CHUNK;
    const minX = Math.floor((camera.x - canvas.width / 2 - 42) / size);
    const maxX = Math.floor((camera.x + canvas.width / 2 + 42) / size);
    const minY = Math.floor((camera.y - canvas.height / 2 - 50) / (size * W.PITCH));
    const maxY = Math.floor((camera.y + canvas.height / 2 + 82) / (size * W.PITCH));
    const leadX = camera.x + Math.cos(plane.heading) * (size * 0.68 + plane.speed * 0.55);
    const leadY = camera.y + Math.sin(plane.heading) * (size * 0.68 + plane.speed * 0.55) * W.PITCH;
    const draw = [];
    queue = [];
    let visibleMissing = 0;
    for (let cy = minY - 1; cy <= maxY + 1; cy++) {
      for (let cx = minX - 1; cx <= maxX + 1; cx++) {
        const id = chunkId(cx, cy);
        const visible = cx >= minX && cx <= maxX && cy >= minY && cy <= maxY;
        const tile = tiles.get(id);
        if (tile) {
          if (visible) {
            tile.touched = now;
            draw.push(tile);
          }
        } else {
          if (visible) visibleMissing++;
          if (pending?.id === id) continue;
          const dx = (cx + 0.5) * size - (visible ? camera.x : leadX);
          const dy = (cy + 0.5) * size * W.PITCH - (visible ? camera.y : leadY);
          queue.push({id, cx, cy, score:Math.hypot(dx,dy) + (visible ? 0 : 10000)});
        }
      }
    }
    queue.sort((a,b) => a.score - b.score);
    frameList = draw;
    if (!baseReady && visibleMissing === 0 && draw.length) {
      baseReady = true;
      ready = !loadError && jetLoaded;
      refreshControls();
      drawHud();
    }
    pumpChunks();
  }

  function updateRoute() {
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
      const goal = W.route[waypoint];
      if (goal) {
        const dx = goal.x - plane.x, dy = goal.y - plane.y;
        const diff = W.angleDifference(Math.atan2(dy, dx), plane.heading);
        turn = W.clamp(diff * 1.9, -1, 1);
        throttle = Math.abs(diff) > 0.65 ? 91 : 148;
        const nextShore = W.elevation(plane.x + Math.cos(plane.heading) * 120, plane.y + Math.sin(plane.heading) * 120);
        const clearance = [95, 72, 66, 60, 71][waypoint];
        const local = W.elevation(plane.x, plane.y);
        altitudeTarget = Math.max(local, nextShore) + clearance;
      }
    } else {
      throttle = W.clamp(throttle + throttleInput * 83 * dt, minSpeed, maxSpeed);
      altitudeTarget = W.clamp(altitudeTarget + climbInput * 83 * dt, 0, 290);
    }

    const response = 1 - Math.exp(-dt * 3.4);
    const targetSpeed = boosting ? 245 : throttle;
    plane.speed = W.mix(plane.speed, targetSpeed, response);
    const turnRate = W.mix(2.65, 1.28, W.clamp((plane.speed - 65) / 180, 0, 1));
    plane.heading = W.angleDifference(plane.heading + turn * turnRate * dt, 0);
    const vx = Math.cos(plane.heading), vy = Math.sin(plane.heading);
    const x = plane.x + vx * plane.speed * dt, y = plane.y + vy * plane.speed * dt;
    const localFloor = W.elevation(x, y) + minClearance;
    const leadFloor = W.elevation(x + vx * 48, y + vy * 48) + minClearance;
    const targetAltitude = Math.max(altitudeTarget, localFloor, leadFloor);
    plane.z = Math.max(localFloor, W.mix(plane.z, targetAltitude, 1 - Math.exp(-dt * 3.9)));
    plane.x = x;
    plane.y = y;
    bank = W.mix(bank, turn, 1 - Math.exp(-dt * 6));
    time += dt;
    follow(dt);
    updateTrail();
    updateRoute();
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

  function buildRoads() {
    const paths = {country:new Path2D(), city:new Path2D()};
    for (const {kind, points} of W.roads) {
      const path = paths[kind];
      let drawing = false;
      for (let i = 1; i < points.length; i++) {
        const [x0, y0] = points[i - 1], [x1, y1] = points[i];
        const steps = Math.ceil(Math.hypot(x1-x0,y1-y0) / 4);
        for (let j = 0; j <= steps; j++) {
          const t = j / steps, x = W.mix(x0,x1,t), y = W.mix(y0,y1,t);
          const shore = W.shoreline(x, y);
          if (shore < 6) {
            drawing = false;
            continue;
          }
          const sy = y * W.PITCH - W.elevation(x, y, shore) * W.LIFT;
          if (drawing) path.lineTo(x,sy);
          else path.moveTo(x,sy);
          drawing = true;
        }
      }
    }
    return paths;
  }

  function drawRoads() {
    ctx.lineJoin = ctx.lineCap = "round";
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#817451";
    ctx.stroke(roadPaths.country);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#c2b882";
    ctx.stroke(roadPaths.country);
    ctx.lineWidth = 7;
    ctx.strokeStyle = "#82928a";
    ctx.stroke(roadPaths.city);
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#556b68";
    ctx.stroke(roadPaths.city);
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#b0af89";
    ctx.setLineDash([3, 7]);
    ctx.stroke(roadPaths.city);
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

  function drawSprite(sprite, x, y) {
    ctx.drawImage(sprite.image, Math.round(x - sprite.ox), Math.round(y - sprite.oy));
  }

  function castCloudShadow(cloud) {
    let travel = cloud.z;
    let x, y, ground;
    for (let i = 0; i < 2; i++) {
      x = cloud.x + A.LIGHT_X * travel;
      y = cloud.y + A.LIGHT_Y * travel;
      ground = W.elevation(x, y);
      travel = cloud.z - ground;
    }
    if (travel > 0) drawSprite(cloud.sprite.shadow, x, W.groundY(y, ground));
  }

  function drawExhaust() {
    for (const p of trail) {
      const age = time - p.birth;
      const x = p.x - p.vx * age * 34;
      const y = W.groundY(p.y - p.vy * age * 34, p.z);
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

  function drawCloud(cloud) {
    const distance = Math.hypot(plane.x - cloud.x, plane.y - cloud.y);
    const zDiff = Math.abs(plane.z - cloud.z - cloud.sprite.height * 0.5);
    ctx.globalAlpha = W.mix(0.53, 1, Math.max(W.smooth(20, 51, zDiff), W.smooth(25, 63, distance)));
    drawSprite(cloud.sprite, cloud.x, W.groundY(cloud.y, cloud.z));
    ctx.globalAlpha = 1;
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

    const activeClouds = [];
    for (const item of clouds) {
      const x = item.x + time * item.wind, y = item.y + time * item.wind * 0.44;
      if (x + ox < -220 || x + ox > canvas.width + 220 ||
        y * W.PITCH + oy < -150 || y * W.PITCH + oy > canvas.height + 230) continue;
      activeClouds.push({...item,x,y});
    }
    activeClouds.sort((a,b) => a.z + a.sprite.height * 0.48 - b.z - b.sprite.height * 0.48);
    ctx.globalAlpha = 0.36;
    for (const c of activeClouds) castCloudShadow(c);
    ctx.globalAlpha = 1;

    if (jetLoaded) {
      const jet = A.aircraft(plane.heading, bank);
      const shadowX = plane.x + plane.z * A.LIGHT_X;
      const shadowY = plane.y + plane.z * A.LIGHT_Y;
      const ground = W.elevation(shadowX,shadowY);
      ctx.globalAlpha = 0.37 - W.clamp((plane.z - ground) * 0.0007, 0, 0.22);
      drawSprite(jet.shadow, shadowX, W.groundY(shadowY,ground));
      ctx.globalAlpha = 1;
      const above = activeClouds.findIndex(c => c.z + c.sprite.height * 0.48 > plane.z);
      const split = above < 0 ? activeClouds.length : above;
      for (let i = 0; i < split; i++) drawCloud(activeClouds[i]);
      drawExhaust();
      drawSprite(jet, plane.x, W.groundY(plane.y,plane.z));
      for (let i = split; i < activeClouds.length; i++) drawCloud(activeClouds[i]);
    } else {
      for (const c of activeClouds) drawCloud(c);
    }
    drawWaypoint(ox,oy);
  }

  function drawWaypoint(ox, oy) {
    const label = $("waypoint");
    const goal = W.route[waypoint];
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

  const bounds = {x:-843, y:-720, step:7.1};
  function mapPosition(x,y) {
    return [(x - bounds.x) / bounds.step, (y - bounds.y) / bounds.step];
  }

  function buildMap() {
    const background = A.canvas(map.width,map.height);
    const c = background.getContext("2d");
    const img = c.createImageData(map.width,map.height);
    const data = new Uint32Array(img.data.buffer);
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const wx = Math.round(bounds.x + x * bounds.step), wy = Math.round(bounds.y + y * bounds.step);
        const shore = W.shoreline(wx,wy);
        const h = W.elevation(wx,wy,shore);
        const palette = shore < -80 ? 0x203f55 : shore < -11 ? 0x275469 : shore < 0 ? 0x418789 :
          shore < 14 ? 0xa29e74 : h > 70 ? 0x659071 : 0x477461;
        const color = W.tint(palette, x % 26 === 0 || y % 26 === 0 ? 6 : 0);
        data[y * map.width + x] = 0xff000000 | ((color & 255) << 16) | (color & 0xff00) | (color >> 16);
      }
    }
    c.putImageData(img,0,0);
    return background;
  }

  function drawMap() {
    mapCtx.drawImage(mapBackground,0,0);
    mapCtx.lineWidth = 1;
    mapCtx.strokeStyle = "#ffe2a3b8";
    mapCtx.setLineDash([2,3]);
    mapCtx.beginPath();
    W.route.forEach((point,index) => {
      const [x,y] = mapPosition(point.x,point.y);
      if (index === 0) mapCtx.moveTo(x,y);
      else mapCtx.lineTo(x,y);
    });
    mapCtx.stroke();
    mapCtx.setLineDash([]);
    W.route.forEach((point,index) => {
      const [x,y] = mapPosition(point.x,point.y);
      mapCtx.save();
      mapCtx.translate(Math.round(x) + 0.5,Math.round(y) + 0.5);
      mapCtx.rotate(Math.PI / 4);
      mapCtx.fillStyle = index < waypoint ? "#9cccb0" : "#f5d599";
      mapCtx.strokeStyle = "#f5d599";
      if (index <= waypoint) mapCtx.fillRect(-2,-2,4,4);
      else mapCtx.strokeRect(-2,-2,4,4);
      mapCtx.restore();
    });

    const [rawX,rawY] = mapPosition(plane.x,plane.y);
    const x = W.clamp(rawX,5,map.width - 5), y = W.clamp(rawY,5,map.height - 5);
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
    const shore = W.shoreline(plane.x, plane.y);
    if (shore < -62) return "Offshore";
    if (shore < 0) return "Coastal waters";
    if (shore < 22) return "Shoreline";
    return W.canopy(plane.x, plane.y, shore) > 0.34 ? "Forest uplands" : "Inland";
  }

  function setText(node, value) {
    if (node.textContent !== String(value)) node.textContent = value;
  }

  function drawHud() {
    const altitude = Math.round(plane.z - W.elevation(plane.x,plane.y));
    const bearing = (Math.round(plane.heading * 180 / Math.PI) + 450) % 360;
    const compass = ["N","NE","E","SE","S","SW","W","NW"];
    const sector = Math.round(bearing / 45);
    compassMarks.forEach((mark,index) => setText(mark,compass[(sector + index + 7) % 8]));
    setText($("heading"), String(bearing).padStart(3,"0") + "°");
    setText($("speed"), Math.round(plane.speed));
    setText($("altitude"), altitude);
    setText($("location"), currentLocation());
    setText($("route-count"), waypoint + " / " + W.route.length);
    routeRows.forEach((row,index) => {
      row.classList.toggle("done",index < waypoint);
      row.classList.toggle("current",index === waypoint);
      if (index === waypoint) row.setAttribute("aria-current","step");
      else row.removeAttribute("aria-current");
    });
    const status = loadError ? "Aircraft asset unavailable" : !ready ? "Loading coast" :
      notice && performance.now() < notice.until ? notice.text :
      waypoint === W.route.length && paused ? "Route complete" : paused ? (time > 0 ? "Paused" : "Ready to fly") :
      altitude < 21 ? "Low terrain clearance" : boosting ? "Boost active" : assist ? "Following route" : "Free flight";
    $("status").classList.toggle("warning", altitude < 21 && !paused);
    setText($("status"),status);
    if (mapBackground) drawMap();
  }

  function tick(now) {
    const dt = Math.min(0.05, (now - (frameTime ?? now)) / 1000);
    frameTime = now;
    if (ready && !paused && dt > 0) {
      updateFlight(dt);
      dirty = true;
    }
    if (dirty || pending || queue.length) updateChunks(now);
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
  roadPaths = buildRoads();
  mapBackground = buildMap();
  reset();
  startWorker();
  bindControls();
  requestAnimationFrame(tick);
  chooseJet(savedJet());
})();

