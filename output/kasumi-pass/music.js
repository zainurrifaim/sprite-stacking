// Kasumi Pass: music. An original eurobeat-style track, synthesized with the Web Audio API
// like the rest of the sound, so there are no audio files: 150 BPM four-on-the-floor kick,
// claps and open hats, the octave-jumping bass the style is known for, detuned-saw chord
// stabs, a 16th-note arpeggio and a lead melody written for this game.
//
// Players can also pick an audio file of their own. It plays from their device through the
// same volume control and is kept in this browser (IndexedDB) for the next visit. It is never
// uploaded anywhere.
//
// The game sets a level for each moment (garage, running, paused) with setLevel().
(function (root) {
  "use strict";

  const BPM = 150;
  const STEP = 60 / BPM / 4; // one 16th note
  const AHEAD = 0.15; // schedule this far ahead, in seconds

  let ctx = null;
  let noise = null;
  let bus = null; // music volume (level × enabled)
  let synthBus = null;
  let fileBus = null;
  let echo = null; // send into the lead's delay
  let enabled = true;
  let level = 0;
  let source = "synth"; // or "file"
  let fileName = "";
  let fileElement = null;
  let fileNode = null;
  let timer = 0;
  let nextTime = 0;
  let step = 0;
  const listeners = [];

  // ---- The track ----------------------------------------------------------------------------

  // Chords as [bass root, voicing], one per bar. A minor throughout.
  const CH = {
    Am: [45, [57, 60, 64]], F: [41, [57, 60, 65]], G: [43, [59, 62, 67]],
    Em: [40, [59, 64, 67]], E: [40, [56, 59, 64]], Dm: [38, [57, 62, 65]],
  };
  const VERSE = ["Am", "F", "G", "Em", "Am", "F", "Dm", "E"];
  const CHORUS = ["F", "G", "Em", "Am", "F", "G", "E", "Am"];
  // The lead: per bar, [16th step, MIDI note, length in 16ths].
  const LEAD = [
    [[0, 72, 3], [3, 74, 3], [6, 76, 2], [8, 77, 4], [12, 76, 2], [14, 74, 2]],
    [[0, 74, 3], [3, 71, 3], [6, 67, 2], [8, 71, 2], [10, 74, 2], [12, 79, 4]],
    [[0, 76, 6], [6, 74, 2], [8, 72, 2], [10, 71, 2], [12, 72, 2], [14, 74, 2]],
    [[0, 72, 4], [4, 69, 4], [8, 64, 2], [10, 69, 2], [12, 72, 4]],
    [[0, 77, 3], [3, 76, 3], [6, 72, 2], [8, 69, 4], [12, 72, 2], [14, 76, 2]],
    [[0, 79, 3], [3, 77, 3], [6, 74, 2], [8, 71, 4], [12, 74, 4]],
    [[0, 76, 3], [3, 80, 3], [6, 83, 2], [8, 80, 2], [10, 76, 2], [12, 74, 2], [14, 71, 2]],
    [[0, 81, 8], [8, 76, 4], [12, 69, 4]],
  ];
  // Song form, in bars: a 4-bar drum and bass intro, then verse, chorus, and the chorus again
  // an octave up, looping back to the verse.
  const INTRO = 4;
  const LOOP = 24;

  function bar(n) {
    if (n < INTRO) return {part: "intro", chord: "Am", index: n};
    const k = (n - INTRO) % LOOP;
    if (k < 8) return {part: "verse", chord: VERSE[k], index: k};
    return {part: k < 16 ? "chorus" : "lift", chord: CHORUS[k % 8], index: k % 8};
  }

  const freq = midi => 440 * Math.pow(2, (midi - 69) / 12);

  // ---- Instruments --------------------------------------------------------------------------

  function envelope(gain, t, peak, attack, decay) {
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  function voice(type, f, t, length, out, detune = 0) {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = f;
    osc.detune.value = detune;
    osc.connect(out);
    osc.start(t);
    osc.stop(t + length + 0.05);
    return osc;
  }

  function kick(t) {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.11);
    envelope(g, t, 0.85, 0.002, 0.26);
    osc.connect(g);
    g.connect(synthBus);
    osc.start(t);
    osc.stop(t + 0.3);
  }

  function hiss(t, type, f, q, peak, decay) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = f;
    filter.Q.value = q;
    const g = ctx.createGain();
    envelope(g, t, peak, 0.002, decay);
    src.connect(filter);
    filter.connect(g);
    g.connect(synthBus);
    src.start(t, Math.random() * 1.5);
    src.stop(t + decay + 0.05);
  }

  function bass(t, midi, length) {
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 5;
    filter.frequency.setValueAtTime(1400, t);
    filter.frequency.exponentialRampToValueAtTime(260, t + length);
    const g = ctx.createGain();
    envelope(g, t, 0.2, 0.004, length);
    voice("sawtooth", freq(midi), t, length, filter);
    voice("square", freq(midi - 12), t, length, filter);
    filter.connect(g);
    g.connect(synthBus);
  }

  // Three detuned saws per note: the wide, bright chord sound.
  function stab(t, notes, length, peak) {
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(5200, t);
    filter.frequency.exponentialRampToValueAtTime(1600, t + length);
    const g = ctx.createGain();
    envelope(g, t, peak, 0.006, length);
    for (const midi of notes) for (const d of [-14, 0, 14]) voice("sawtooth", freq(midi), t, length, filter, d);
    filter.connect(g);
    g.connect(synthBus);
  }

  function arp(t, midi) {
    const g = ctx.createGain();
    envelope(g, t, 0.045, 0.003, 0.09);
    voice("square", freq(midi), t, 0.1, g);
    g.connect(synthBus);
  }

  function lead(t, midi, length) {
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 4200;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.11, t + 0.01);
    g.gain.setValueAtTime(0.09, t + Math.max(0.02, length - 0.04));
    g.gain.exponentialRampToValueAtTime(0.0001, t + length + 0.08);
    const vibrato = ctx.createOscillator();
    vibrato.frequency.value = 5.5;
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(0, t);
    depth.gain.linearRampToValueAtTime(length > 0.3 ? 14 : 0, t + Math.min(length, 0.35));
    vibrato.connect(depth);
    for (const d of [-8, 8]) depth.connect(voice("sawtooth", freq(midi), t, length + 0.1, filter, d).detune);
    vibrato.start(t);
    vibrato.stop(t + length + 0.15);
    filter.connect(g);
    g.connect(synthBus);
    g.connect(echo);
  }

  // ---- Sequencer ----------------------------------------------------------------------------

  function play(n, t) {
    const b = bar(Math.floor(n / 16));
    const s = n % 16;
    const [root, notes] = CH[b.chord];
    const full = b.part !== "intro";
    // Drums: kick on every beat, clap on 2 and 4, an open hat on every off-beat.
    if (s % 4 === 0) kick(t);
    if (full && (s === 4 || s === 12)) hiss(t, "bandpass", 1700, 0.8, 0.34, 0.16);
    if (s % 4 === 2) hiss(t, "highpass", 7500, 0.7, 0.11, 0.1);
    if (full && s % 2 === 1) hiss(t, "highpass", 9000, 0.7, 0.04, 0.03);
    // Bass: eighth notes jumping between the root and its octave.
    if (s % 2 === 0) bass(t, root + (s % 4 === 2 ? 12 : 0), STEP * 1.8);
    if (!full) return;
    // Chords: off-beat stabs in the verse; in the chorus a long chord on the bar plus stabs.
    if (b.part === "verse") {
      if (s % 4 === 2) stab(t, notes, STEP * 1.6, 0.05);
      arp(t, notes[[0, 1, 2, 1][s % 4]] + 12);
    } else {
      if (s === 0) stab(t, notes, STEP * 12, 0.045);
      if (s === 6 || s === 10 || s === 14) stab(t, notes, STEP * 1.5, 0.04);
      const up = b.part === "lift" ? 12 : 0;
      for (const [at, midi, length] of LEAD[b.index]) {
        if (at === s) lead(t, midi + up, length * STEP);
      }
    }
  }

  function schedule() {
    if (!ctx || source !== "synth") return;
    // After a stall (a hidden tab), pick up just ahead instead of rushing to catch up.
    if (nextTime < ctx.currentTime - 0.05) nextTime = ctx.currentTime + 0.05;
    while (nextTime < ctx.currentTime + AHEAD) {
      play(step, nextTime);
      nextTime += STEP;
      step = (step + 1) % ((INTRO + LOOP * 8) * 16);
    }
  }

  // ---- Control ------------------------------------------------------------------------------

  // Run the sequencer (or the player's file) only while music can be heard.
  function refresh() {
    if (!ctx) return;
    const audible = enabled && level > 0.001;
    bus.gain.setTargetAtTime(enabled ? level : 0, ctx.currentTime, 0.4);
    const synth = audible && source === "synth";
    if (synth && !timer) {
      nextTime = ctx.currentTime + 0.1;
      timer = setInterval(schedule, 25);
    } else if (!synth && timer) {
      clearInterval(timer);
      timer = 0;
    }
    if (fileElement) {
      if (audible && source === "file") { if (fileElement.paused) fileElement.play().catch(() => {}); }
      else if (!fileElement.paused) fileElement.pause();
    }
  }

  function connectFile() {
    if (!ctx || !fileElement || fileNode) return;
    fileNode = ctx.createMediaElementSource(fileElement);
    fileNode.connect(fileBus);
  }

  root.PassAudio.onReady((context, out, noiseBuffer) => {
    ctx = context;
    noise = noiseBuffer;
    bus = ctx.createGain();
    bus.gain.value = 0;
    bus.connect(out);
    synthBus = ctx.createGain();
    synthBus.gain.value = 0.8;
    synthBus.connect(bus);
    fileBus = ctx.createGain();
    fileBus.gain.value = 0.9;
    fileBus.connect(bus);
    // A dotted-eighth echo on the lead.
    echo = ctx.createGain();
    echo.gain.value = 0.28;
    const delay = ctx.createDelay(1);
    delay.delayTime.value = STEP * 3;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.32;
    echo.connect(delay);
    delay.connect(feedback);
    feedback.connect(delay);
    delay.connect(synthBus);
    connectFile();
    refresh();
  });

  function changed() {
    for (const fn of listeners) fn();
  }

  function setLevel(value) {
    if (Math.abs(value - level) < 0.001) return;
    level = value;
    refresh();
  }

  function setEnabled(value) {
    enabled = !!value;
    refresh();
  }

  // ---- The player's own track, kept in IndexedDB --------------------------------------------

  function database() {
    return new Promise((resolve, reject) => {
      if (!root.indexedDB) { reject(new Error("no IndexedDB")); return; }
      const request = root.indexedDB.open("kasumi-pass", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("music");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function store(mode, action) {
    return database().then(db => new Promise((resolve, reject) => {
      const tx = db.transaction("music", mode);
      const request = action(tx.objectStore("music"));
      tx.oncomplete = () => resolve(request && request.result);
      tx.onerror = () => reject(tx.error);
    }));
  }

  function load(blob, name) {
    return new Promise((resolve, reject) => {
      if (!fileElement) {
        fileElement = new Audio();
        fileElement.loop = true;
        fileElement.preload = "auto";
      }
      const url = URL.createObjectURL(blob);
      const old = fileElement.src;
      fileElement.oncanplay = () => {
        fileElement.oncanplay = fileElement.onerror = null;
        if (old && old.startsWith("blob:")) URL.revokeObjectURL(old);
        fileName = name;
        source = "file";
        connectFile();
        refresh();
        changed();
        resolve();
      };
      fileElement.onerror = () => {
        fileElement.oncanplay = fileElement.onerror = null;
        URL.revokeObjectURL(url);
        reject(new Error("unplayable"));
      };
      fileElement.src = url;
      fileElement.load();
    });
  }

  function useFile(file) {
    return load(file, file.name).then(() => {
      store("readwrite", s => s.put({blob: file, name: file.name}, "track")).catch(() => {});
      store("readwrite", s => s.put({source: "file"}, "choice")).catch(() => {});
    });
  }

  function useBuiltIn() {
    source = "synth";
    refresh();
    changed();
    store("readwrite", s => s.put({source: "synth"}, "choice")).catch(() => {});
  }

  // Bring back the player's track (and their choice of it over the built-in one) from last time.
  function restore() {
    Promise.all([store("readonly", s => s.get("track")), store("readonly", s => s.get("choice"))])
      .then(([track, choice]) => {
        if (track && track.blob) {
          return load(track.blob, track.name).then(() => {
            if (choice && choice.source === "synth") useBuiltIn();
          });
        }
      }).catch(() => {});
  }

  // Switch back to the player's stored track after using the built-in one.
  function useOwn() {
    if (!fileName) return false;
    source = "file";
    refresh();
    changed();
    store("readwrite", s => s.put({source: "file"}, "choice")).catch(() => {});
    return true;
  }

  function info() {
    return {source, name: fileName, hasFile: !!fileName};
  }

  root.PassMusic = {
    setLevel, setEnabled, useFile, useBuiltIn, useOwn, restore, info,
    onChange: fn => listeners.push(fn),
    playing: () => !!timer || !!(fileElement && !fileElement.paused),
  };
})(globalThis);
