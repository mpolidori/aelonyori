// Shared app state. All sample math assumes SAMPLE_RATE, for playback and export.
window.WS = {};

(() => {
"use strict";

const SAMPLE_RATE = 44100;
const MIN_LENGTH = 16;
const MAX_LENGTH = SAMPLE_RATE * 10;
const DEFAULT_LENGTH = 2048;

const state = {
  samples: new Float32Array(DEFAULT_LENGTH),
  version: 0, // bumped on every sample change so audio knows to rebuild its buffer
  viewStart: 0, // view bounds are fractional sample positions
  viewEnd: DEFAULT_LENGTH,
  loopStart: 0,
  loopEnd: DEFAULT_LENGTH,
  selection: null, // { start, end } half-open, or null for the whole buffer
  canvasWidth: 1,
  canvasHeight: 1,
  hover: null, // { x, y } in canvas px
  dragPreview: null, // { kind, x0, x1, y } while dragging stamp / select / loop
  playhead: -1,
};

// Initial values here are placeholders; controls.js syncs them from the HTML inputs.
const settings = {
  tool: "freehand",
  brushPx: 24,
  forwardOnly: true,
  stamp: { shape: "sine", cycles: 1, width: 0.5, blend: "replace", fillAmp: 1, taper: "none", curve: 2, depth: 1, glide: 0 },
  generator: "kick",
  fitLength: true,
  loop: true,
  loopMode: "interval",
  intervalMs: 250,
  rate: 1,
  volume: 0.7,
  lfo: { enabled: false, shape: "sine", rate: 4, depth: 120 },
};

function markDirty() {
  state.version++;
}

function replaceSamples(next) {
  const oldLength = state.samples.length;
  state.samples = next;
  state.version++;
  if (next.length === oldLength) return;

  const n = next.length;
  state.viewStart = 0;
  state.viewEnd = n;

  state.loopEnd = state.loopEnd >= oldLength ? n : Math.min(state.loopEnd, n);
  if (state.loopEnd - state.loopStart < MIN_LENGTH) {
    state.loopStart = 0;
    state.loopEnd = n;
  }

  if (state.selection) {
    const end = Math.min(state.selection.end, n);
    state.selection = end - state.selection.start >= 2 ? { start: state.selection.start, end } : null;
  }
}

function resetRegions() {
  state.loopStart = 0;
  state.loopEnd = state.samples.length;
  state.selection = null;
}

function targetRange() {
  const s = state.selection;
  return s ? [s.start, s.end] : [0, state.samples.length];
}

WS.state = { SAMPLE_RATE, MIN_LENGTH, MAX_LENGTH, state, settings, markDirty, replaceSamples, resetRegions, targetRange };
})();
