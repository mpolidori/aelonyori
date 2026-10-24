// Playback engine. Three modes: one-shot (loop off), seamless loop, and timed retrigger.
(() => {
"use strict";

const { state, settings, SAMPLE_RATE } = WS.state;

const LOOKAHEAD_SEC = 0.12;
const SCHEDULER_MS = 25;
const MAX_HIT_HISTORY = 16;

let ctx = null;
let master = null;
let playing = false;
const voices = new Set();

let schedulerTimer = null;
let nextHitTime = 0;
let hitTimes = [];

let buffer = null;
let bufferVersion = -1;

// Seamless-mode playhead, advanced each frame by tick().
let seamlessPos = 0;
let lastTickTime = 0;

let playStateListener = () => {};

const isPlaying = () => playing;
function onPlayStateChange(fn) {
  playStateListener = fn;
}

function ensureContext() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = settings.volume;
    master.connect(ctx.destination);
  }
  if (ctx.state === "suspended") ctx.resume();
}

// The AudioBuffer is tagged with SAMPLE_RATE, so pitch matches the exported WAV
// even when the device runs at 48 kHz.
function currentBuffer() {
  if (!buffer || bufferVersion !== state.version || buffer.length !== state.samples.length) {
    buffer = ctx.createBuffer(1, state.samples.length, SAMPLE_RATE);
    buffer.copyToChannel(state.samples, 0);
    bufferVersion = state.version;
  }
  return buffer;
}

function releaseVoice(voice) {
  try { voice.src.stop(); } catch { /* already stopped */ }
  voice.src.disconnect();
  if (voice.lfo) {
    try { voice.lfo.stop(); } catch { /* already stopped */ }
    voice.lfo.disconnect();
    voice.lfoGain.disconnect();
  }
}

function startVoice(when, offsetSec, loop) {
  const src = ctx.createBufferSource();
  src.buffer = currentBuffer();
  src.playbackRate.value = settings.rate;
  if (loop) {
    src.loop = true;
    src.loopStart = state.loopStart / SAMPLE_RATE;
    src.loopEnd = state.loopEnd / SAMPLE_RATE;
  }

  const voice = { src, lfo: null, lfoGain: null };
  if (settings.lfo.enabled) {
    voice.lfo = ctx.createOscillator();
    voice.lfoGain = ctx.createGain();
    voice.lfo.type = settings.lfo.shape;
    voice.lfo.frequency.value = settings.lfo.rate;
    voice.lfoGain.gain.value = settings.lfo.depth;
    voice.lfo.connect(voice.lfoGain).connect(src.detune);
    voice.lfo.start(when);
  }

  src.connect(master);
  src.onended = () => {
    voices.delete(voice);
    releaseVoice(voice);
    if (playing && !settings.loop && voices.size === 0) stop();
  };
  src.start(when, offsetSec);
  voices.add(voice);
}

function schedule() {
  // After a throttled background tab, skip missed hits instead of firing a burst.
  if (nextHitTime < ctx.currentTime - 0.05) nextHitTime = ctx.currentTime;
  const horizon = ctx.currentTime + LOOKAHEAD_SEC;
  while (nextHitTime < horizon) {
    startVoice(nextHitTime, 0, false);
    hitTimes.push(nextHitTime);
    nextHitTime += settings.intervalMs / 1000;
  }
  if (hitTimes.length > MAX_HIT_HISTORY) hitTimes.splice(0, hitTimes.length - MAX_HIT_HISTORY);
}

function stopVoices() {
  clearInterval(schedulerTimer);
  schedulerTimer = null;
  voices.forEach(releaseVoice);
  voices.clear();
  hitTimes = [];
}

function start() {
  ensureContext();
  stopVoices();
  playing = true;
  const now = ctx.currentTime;

  if (!settings.loop) {
    hitTimes = [now];
    startVoice(now, 0, false);
  } else if (settings.loopMode === "seamless") {
    seamlessPos = 0;
    lastTickTime = now;
    startVoice(now, 0, true);
  } else {
    nextHitTime = now + 0.01;
    schedule();
    schedulerTimer = setInterval(schedule, SCHEDULER_MS);
  }
  playStateListener(true);
}

function stop() {
  stopVoices();
  playing = false;
  state.playhead = -1;
  playStateListener(false);
}

function toggle() {
  if (playing) stop();
  else start();
}

function restart() {
  if (playing) start();
}

// Picks up sample, loop-region and LFO changes. Retrigger hits read the latest
// buffer on their own; a seamless loop has to restart at its current position.
function refresh() {
  if (!playing || !settings.loop || settings.loopMode !== "seamless") return;
  let pos = seamlessPos;
  if (pos >= state.loopEnd || pos >= state.samples.length) pos = state.loopStart;
  stopVoices();
  seamlessPos = pos;
  lastTickTime = ctx.currentTime;
  startVoice(ctx.currentTime, pos / SAMPLE_RATE, true);
}

function applyRate() {
  if (!ctx) return;
  voices.forEach((v) => v.src.playbackRate.setTargetAtTime(settings.rate, ctx.currentTime, 0.01));
}

function applyVolume() {
  if (!master) return;
  master.gain.setTargetAtTime(settings.volume, ctx.currentTime, 0.02);
}

function applyLfo() {
  if (!ctx) return;
  voices.forEach((v) => {
    if (!v.lfo) return;
    v.lfo.type = settings.lfo.shape;
    v.lfo.frequency.setTargetAtTime(settings.lfo.rate, ctx.currentTime, 0.01);
    v.lfoGain.gain.setTargetAtTime(settings.lfo.depth, ctx.currentTime, 0.01);
  });
}

// Updates state.playhead. Call once per animation frame while playing.
function tick() {
  if (!playing || !ctx) {
    state.playhead = -1;
    return;
  }
  const now = ctx.currentTime;

  if (settings.loop && settings.loopMode === "seamless") {
    seamlessPos += (now - lastTickTime) * settings.rate * SAMPLE_RATE;
    lastTickTime = now;
    if (seamlessPos >= state.loopEnd) {
      const span = state.loopEnd - state.loopStart;
      seamlessPos = state.loopStart + ((seamlessPos - state.loopStart) % span);
    }
    state.playhead = seamlessPos;
    return;
  }

  let latest = -1;
  for (const t of hitTimes) if (t <= now && t > latest) latest = t;
  const pos = latest < 0 ? -1 : (now - latest) * settings.rate * SAMPLE_RATE;
  state.playhead = pos >= 0 && pos < state.samples.length ? pos : -1;
}

WS.audio = { isPlaying, onPlayStateChange, start, stop, toggle, restart, refresh, applyRate, applyVolume, applyLfo, tick };
})();
