
// Kasumi Pass: the rival. It drives the same car model as you, through the same keys, so it can
// only be as fast as the physics allows. Each step it:
//  - aims at a point down the road, offset into its chosen lane, steering against its slide;
//  - plans its speed from the corners ahead: the most it can carry through each one at its
//    pace's grip, and the speed from which it can brake down to that in time;
//  - moves to the other lane to pass when you are in its way, and holds back when it can't.
// It never reads your keys or cheats on grip, so a pace level is simply how close to the limit
// it is willing to drive.
(function (root) {
  "use strict";

  const T = PassTrack;
  const {M, clamp} = T;

  // `grip` is the cornering it plans for (m/s²), `brake` the braking it plans for, `top` a
  // speed cap in m/s. Times are its clean runs from the summit line, measured offline.
  const PACES = {
    easy: {name: "Easy", grip: 6.0, brake: 6.0, top: 27},
    medium: {name: "Medium", grip: 7.3, brake: 7.0, top: 34},
    hard: {name: "Hard", grip: 8.7, brake: 7.6, top: 60},
  };
  const LANE = 1.9;   // metres either side of the centre line

  // `lane` is where it starts: on the grid it sits in the right-hand lane beside you.
  function create(pace = "medium", lane = 0) {
    return {pace, lane, stuck: 0, finishTime: null};
  }

  // Signed lateral offset of a car from the centre line, in metres (+ is right).
  function lateral(car) {
    return T.nearestAround(car.x, car.y, car.s, 20).side / M;
  }

  // The keys the rival presses this step. `other` is your car.
  function drive(brain, car, other) {
    const pace = PACES[brain.pace] || PACES.medium;

    // Lane choice:
    //  - side by side (within 9 m), keep to its own side of you;
    //  - you just ahead and in its way, move to the side away from you to pass;
    //  - otherwise drift back to the centre line.
    const ahead = other ? other.s - car.s : Infinity;
    const mine = lateral(car), theirs = other ? lateral(other) : 0;
    let wantLane = 0;
    let blocked = false;
    if (Math.abs(ahead) < 9) {
      wantLane = mine >= theirs ? LANE : -LANE;
    } else if (ahead > 0 && ahead < 26 && Math.abs(theirs - mine) < 2.4) {
      wantLane = theirs > 0.3 ? -LANE : theirs < -0.3 ? LANE : mine >= 0 ? LANE : -LANE;
      // Too close to get round yet: hold station behind, but keep creeping so two cars can
      // never wait on each other for ever.
      blocked = ahead < 12 && Math.abs(theirs - mine) < 1.7;
    }
    brain.lane += clamp(wantLane - brain.lane, -0.04, 0.04);

    // Steering: pure pursuit to a point ahead in the chosen lane, aiming the velocity (not
    // the nose) at it so a slide is caught.
    const look = Math.min(T.COUNT - 1, car.s + 3.5 + car.speed * 0.22);
    const p = T.at(look);
    const tx = p.x - Math.sin(p.heading) * brain.lane * M, ty = p.y + Math.cos(p.heading) * brain.lane * M;
    const want = Math.atan2(ty - car.y, tx - car.x);
    const error = want - car.heading - car.slip * 0.7;
    const diff = Math.atan2(Math.sin(error), Math.cos(error));

    // Speed: the lowest of the corner limits ahead, each relaxed by the distance left to
    // brake for it.
    let need = pace.top;
    const end = Math.min(T.COUNT - 1, car.s + 12 + car.speed * car.speed / (2 * pace.brake));
    for (let s = Math.floor(car.s); s < end; s++) {
      const k = Math.abs(T.ks[s]);
      if (k === 0) continue;
      const corner = Math.sqrt(pace.grip / k);
      need = Math.min(need, Math.sqrt(corner * corner + 2 * pace.brake * Math.max(0, s - car.s - 4)));
    }
    if (blocked) need = Math.min(need, Math.max(3, other.speed - 0.5));

    return {
      left: diff < -0.03,
      right: diff > 0.03,
      throttle: car.speed < need - 0.3,
      brake: car.speed > need + 1,
      handbrake: false,
    };
  }

  root.PassRival = {PACES, LANE, create, drive, lateral};
})(globalThis);
