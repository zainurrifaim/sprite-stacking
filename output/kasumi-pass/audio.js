
// Kasumi Pass: sound, synthesized with the Web Audio API, so there are no audio files.
//
// - Engine: a four-cylinder fires twice per crank turn, so the note is rpm / 30 Hz. Three
//   oscillators (the note, its octave and a sub) are soft-clipped and run through a low-pass
//   filter that opens with throttle and revs. Intake hiss rides on top under power. Shifts
//   duck the engine for a moment.
// - Tyres: a squeal from a wavering tone plus band-passed noise, as loud as the tyres scrub.
// - Road and wind: low-passed noise that rises with speed.
// - Hits: a thump of filtered noise, plus a ringing clang off a guardrail.
// - Countdown: three short beeps and a higher one for GO.
//
// Browsers only start audio after a key press or click, so unlock() is called from those.
(function (root) {
  "use strict";

  let ctx = null;
  let master = null;
  let noise = null;
  let parts = null;
  let muted = false;
  let volume = 0.7;
  let lastGear = 1;
  let meter = null;
  let limiter = null;
  const readyHooks = [];

  // Output level (RMS, 0 to 1), for checking that sound is actually being made.
  function level() {
    if (!meter) return 0;
    const data = new Float32Array(meter.fftSize);
    meter.getFloatTimeDomainData(data);
    let sum = 0;
    for (const v of data) sum += v * v;
    return Math.sqrt(sum / data.length);
  }

  function noiseBuffer() {
    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  function loopNoise() {
    const source = ctx.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    source.start();
    return source;
  }

  function softClip() {
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = i / (curve.length - 1) * 2 - 1;
      curve[i] = Math.tanh(x * 2.2);
    }
    shaper.curve = curve;
    return shaper;
  }

  function build() {
    master = ctx.createGain();
    master.gain.value = muted ? 0 : volume;
    limiter = ctx.createDynamicsCompressor();
    master.connect(limiter);
    limiter.connect(ctx.destination);
    meter = ctx.createAnalyser();
    meter.fftSize = 1024;
    limiter.connect(meter);
    noise = noiseBuffer();

    // Engine.
    const engine = ctx.createGain();
    engine.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 3;
    const shaper = softClip();
    const mixGain = ctx.createGain();
    mixGain.gain.value = 0.5;
    const oscs = [["sawtooth", 1, 0.5], ["sawtooth", 2, 0.22], ["square", 0.5, 0.25]].map(([type, ratio, level]) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      const gain = ctx.createGain();
      gain.gain.value = level;
      osc.connect(gain);
      gain.connect(mixGain);
      osc.start();
      return {osc, ratio};
    });
    oscs[1].osc.detune.value = 7;
    mixGain.connect(shaper);
    shaper.connect(filter);
    filter.connect(engine);
    engine.connect(master);

    const intake = ctx.createGain();
    intake.gain.value = 0;
    const intakeFilter = ctx.createBiquadFilter();
    intakeFilter.type = "bandpass";
    intakeFilter.Q.value = 1.2;
    loopNoise().connect(intakeFilter);
    intakeFilter.connect(intake);
    intake.connect(master);

    // Tyre squeal.
    const squeal = ctx.createGain();
    squeal.gain.value = 0;
    const tone = ctx.createOscillator();
    tone.type = "triangle";
    tone.frequency.value = 880;
    const wobble = ctx.createOscillator();
    wobble.frequency.value = 7;
    const wobbleDepth = ctx.createGain();
    wobbleDepth.gain.value = 35;
    wobble.connect(wobbleDepth);
    wobbleDepth.connect(tone.frequency);
    const toneGain = ctx.createGain();
    toneGain.gain.value = 0.35;
    tone.connect(toneGain);
    toneGain.connect(squeal);
    const hiss = ctx.createBiquadFilter();
    hiss.type = "bandpass";
    hiss.frequency.value = 1500;
    hiss.Q.value = 5;
    loopNoise().connect(hiss);
    hiss.connect(squeal);
    squeal.connect(master);
    tone.start();
    wobble.start();

    // Road and wind.
    const road = ctx.createGain();
    road.gain.value = 0;
    const roadFilter = ctx.createBiquadFilter();
    roadFilter.type = "lowpass";
    roadFilter.frequency.value = 400;
    loopNoise().connect(roadFilter);
    roadFilter.connect(road);
    road.connect(master);

    parts = {engine, filter, oscs, intake, intakeFilter, squeal, tone, road, roadFilter};
    for (const hook of readyHooks.splice(0)) hook(ctx, limiter, noise);
  }

  // For the music (music.js): called with the context, the output bus (after the sound
  // switch, so the Sound toggle doesn't silence the music) and a noise buffer, once audio
  // is unlocked.
  function onReady(hook) {
    if (ctx && limiter) hook(ctx, limiter, noise);
    else readyHooks.push(hook);
  }

  function unlock() {
    if (!ctx) {
      const Context = root.AudioContext || root.webkitAudioContext;
      if (!Context) return;
      ctx = new Context();
      build();
    }
    if (ctx.state === "suspended") ctx.resume();
  }

  // Smoothly move an AudioParam to a value.
  function glide(param, value, time = 0.05) {
    param.setTargetAtTime(value, ctx.currentTime, time);
  }

  // Called every frame with the car and whether the game is running.
  function update(car, input, active) {
    if (!parts) return;
    const p = parts;
    const on = active && !muted;
    const rpm = car.rpm;
    const note = rpm / 30;
    for (const {osc, ratio} of p.oscs) glide(osc.frequency, note * ratio, 0.03);
    const load = input.throttle ? 1 : 0;
    glide(p.filter.frequency, 260 + rpm * 0.22 + load * 1400, 0.06);
    if (car.gear !== lastGear) {
      // A shift: the note dips while the clutch is out.
      p.engine.gain.cancelScheduledValues(ctx.currentTime);
      p.engine.gain.setTargetAtTime(0.05, ctx.currentTime, 0.02);
      lastGear = car.gear;
    }
    glide(p.engine.gain, on ? 0.16 + load * 0.16 + rpm / 7600 * 0.08 : 0, car.shift > 0.12 ? 0.08 : 0.05);
    glide(p.intakeFilter.frequency, note * 5, 0.05);
    glide(p.intake.gain, on ? load * 0.05 * (rpm / 7600) : 0, 0.08);
    const scrub = Math.max(car.skidRear, car.skidFront) * Math.min(1, car.speed / 6);
    glide(p.squeal.gain, on ? Math.pow(scrub, 1.4) * 0.22 : 0, 0.04);
    glide(p.tone.frequency, 760 + scrub * 260 + car.speed * 2, 0.08);
    glide(p.road.gain, on ? Math.min(0.12, car.speed / 50 * 0.1) * (car.surface === "grass" ? 2 : 1) : 0, 0.1);
    glide(p.roadFilter.frequency, 300 + car.speed * 22, 0.1);
  }

  // A barrier hit: a thump for every hit, and a clang off a guardrail.
  function impact(strength, rail) {
    if (!parts || muted || strength < 1.2) return;
    const t = ctx.currentTime;
    const level = Math.min(1, strength / 10);
    const thump = ctx.createBufferSource();
    thump.buffer = noise;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 500 + level * 900;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.5 * level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    thump.connect(lp);
    lp.connect(g);
    g.connect(master);
    thump.start(t, Math.random());
    thump.stop(t + 0.3);
    if (rail) {
      for (const [f, d] of [[520, 0.5], [1310, 0.3]]) {
        const osc = ctx.createOscillator();
        osc.type = "triangle";
        osc.frequency.value = f * (0.95 + Math.random() * 0.1);
        const og = ctx.createGain();
        og.gain.setValueAtTime(0.16 * level, t);
        og.gain.exponentialRampToValueAtTime(0.001, t + d);
        osc.connect(og);
        og.connect(master);
        osc.start(t);
        osc.stop(t + d);
      }
    }
  }

  function beep(go) {
    if (!parts || muted) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = "square";
    osc.frequency.value = go ? 1046 : 523;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (go ? 0.45 : 0.16));
    osc.connect(g);
    g.connect(master);
    osc.start(t);
    osc.stop(t + 0.5);
  }

  function setMuted(value) {
    muted = value;
    if (master) glide(master.gain, muted ? 0 : volume, 0.05);
  }

  function state() {
    return ctx ? ctx.state : "locked";
  }

  root.PassAudio = {unlock, update, impact, beep, setMuted, state, level, onReady, isMuted: () => muted};
})(globalThis);
