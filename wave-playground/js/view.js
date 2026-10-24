// Coordinate transforms between canvas pixels and sample index / amplitude.
(() => {
"use strict";

const { state } = WS.state;
const { clamp } = WS.dsp;

const MIN_VIEW_SPAN = 8;

const viewSpan = () => state.viewEnd - state.viewStart;

function screenToSample(x) {
  const t = clamp(x / state.canvasWidth, 0, 1);
  return Math.round(state.viewStart + t * viewSpan());
}

function sampleToScreen(i) {
  return ((i - state.viewStart) / viewSpan()) * state.canvasWidth;
}

function screenToAmp(y) {
  return clamp(1 - (y / state.canvasHeight) * 2, -1, 1);
}

function ampToScreen(amp) {
  return ((1 - amp) / 2) * state.canvasHeight;
}

function pxToSamples(px) {
  return (px * viewSpan()) / state.canvasWidth;
}

function setView(start, span) {
  const n = state.samples.length;
  span = clamp(span, Math.min(MIN_VIEW_SPAN, n), n);
  start = clamp(start, 0, n - span);
  state.viewStart = start;
  state.viewEnd = start + span;
}

function zoomAt(x, factor) {
  const t = x / state.canvasWidth;
  const anchor = state.viewStart + t * viewSpan();
  const span = viewSpan() * factor;
  setView(anchor - t * span, span);
}

function panByPx(dx) {
  setView(state.viewStart - pxToSamples(dx), viewSpan());
}

WS.view = { viewSpan, screenToSample, sampleToScreen, screenToAmp, ampToScreen, pxToSamples, setView, zoomAt, panByPx };
})();
