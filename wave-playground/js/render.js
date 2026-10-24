(() => {
"use strict";

const { state, settings } = WS.state;
const { colors, withAlpha } = WS.theme;
const { ampToScreen, sampleToScreen, screenToAmp } = WS.view;
const { waveValue, taperGain, stampPhase } = WS.dsp;

let mainCanvas, mainCtx, miniCanvas, miniCtx;
let miniWidth = 1;
let miniHeight = 1;
let afterDraw = () => {};
let pending = false;

function initRenderer(main, mini, onDraw) {
  mainCanvas = main;
  miniCanvas = mini;
  mainCtx = main.getContext("2d");
  miniCtx = mini.getContext("2d");
  afterDraw = onDraw;
  new ResizeObserver(resize).observe(main);
  resize();
}

function fitCanvas(canvas, g) {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(rect.width * dpr));
  canvas.height = Math.max(1, Math.round(rect.height * dpr));
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return rect;
}

function resize() {
  const rect = fitCanvas(mainCanvas, mainCtx);
  state.canvasWidth = Math.max(1, rect.width);
  state.canvasHeight = Math.max(1, rect.height);
  const miniRect = fitCanvas(miniCanvas, miniCtx);
  miniWidth = Math.max(1, miniRect.width);
  miniHeight = Math.max(1, miniRect.height);
  renderNow();
}

// Coalesces many change events into one draw per frame.
function requestRender() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    renderNow();
  });
}

function renderNow() {
  drawMain();
  drawMinimap();
  afterDraw();
}

function drawRegionPx(g, x0, x1, color, alpha, w, h) {
  const xa = Math.max(-1, Math.min(x0, x1));
  const xb = Math.min(w + 1, Math.max(x0, x1));
  if (xb <= xa) return;
  g.fillStyle = withAlpha(color, alpha);
  g.fillRect(xa, 0, xb - xa, h);
  g.strokeStyle = withAlpha(color, 0.7);
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(xa + 0.5, 0);
  g.lineTo(xa + 0.5, h);
  g.moveTo(xb - 0.5, 0);
  g.lineTo(xb - 0.5, h);
  g.stroke();
}

// Min/max envelope per pixel column, so dense buffers still show their peaks.
function drawEnvelope(g, samples, from, to, w, toY) {
  const n = samples.length;
  const perPx = (to - from) / w;
  g.beginPath();
  for (let x = 0; x < w; x++) {
    const i0 = Math.max(0, Math.floor(from + x * perPx));
    const i1 = Math.min(n, Math.floor(from + (x + 1) * perPx) + 1);
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = i0; i < i1; i++) {
      const v = samples[i];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    if (lo > hi) continue;
    const top = toY(hi);
    g.moveTo(x + 0.5, top);
    g.lineTo(x + 0.5, Math.max(top + 1, toY(lo)));
  }
  g.stroke();
}

function drawWave(g, w, c) {
  const s = state.samples;
  const n = s.length;
  const perPx = (state.viewEnd - state.viewStart) / w;
  g.strokeStyle = c.accent;
  g.fillStyle = c.accent;
  g.lineWidth = 1.5;

  if (perPx > 1) {
    drawEnvelope(g, s, state.viewStart, state.viewEnd, w, ampToScreen);
    return;
  }

  const first = Math.max(0, Math.floor(state.viewStart) - 1);
  const last = Math.min(n - 1, Math.ceil(state.viewEnd) + 1);
  g.beginPath();
  for (let i = first; i <= last; i++) {
    const x = sampleToScreen(i);
    const y = ampToScreen(s[i]);
    if (i === first) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.stroke();

  // Show individual sample points when they are far enough apart to grab.
  if (perPx < 0.15) {
    for (let i = first; i <= last; i++) {
      g.beginPath();
      g.arc(sampleToScreen(i), ampToScreen(s[i]), 2.5, 0, Math.PI * 2);
      g.fill();
    }
  }
}

const previewNoise = (k) => {
  const v = Math.sin(k * 12.9898) * 43758.5453;
  return (v - Math.floor(v)) * 2 - 1;
};

function drawStampPreview(g, p, c) {
  const xa = Math.min(p.x0, p.x1);
  const xb = Math.max(p.x0, p.x1);
  if (xb - xa < 1) return;
  const amp = screenToAmp(p.y);
  const top = ampToScreen(Math.abs(amp));
  const bottom = ampToScreen(-Math.abs(amp));

  g.fillStyle = withAlpha(c.accent, 0.08);
  g.fillRect(xa, top, xb - xa, bottom - top);

  const { shape, cycles, width, glide } = settings.stamp;
  const steps = Math.min(8000, Math.max(xb - xa, cycles * 32));
  g.strokeStyle = withAlpha(c.accent, 0.85);
  g.lineWidth = 1;
  g.setLineDash([4, 3]);
  g.beginPath();
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const v = shape === "noise" ? previewNoise(k) : waveValue(shape, stampPhase(t, cycles, glide) % 1, width);
    const x = xa + t * (xb - xa);
    const y = ampToScreen(v * amp * taperGain(t, settings.stamp));
    if (k === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.stroke();
  g.setLineDash([]);
}

function drawBrush(g, h, c) {
  if (!state.hover || state.dragPreview) return;
  if (settings.tool !== "smooth" && settings.tool !== "erase") return;
  const r = settings.brushPx;
  g.fillStyle = withAlpha(c.text, 0.05);
  g.fillRect(state.hover.x - r, 0, r * 2, h);
  g.strokeStyle = withAlpha(c.text, 0.25);
  g.setLineDash([3, 3]);
  g.strokeRect(state.hover.x - r + 0.5, 0.5, r * 2 - 1, h - 1);
  g.setLineDash([]);
}

function drawPlayhead(g, x, h, c) {
  g.strokeStyle = c.playhead;
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(x, 0);
  g.lineTo(x, h);
  g.stroke();
}

function drawMain() {
  const g = mainCtx;
  const w = state.canvasWidth;
  const h = state.canvasHeight;
  const c = colors();
  const n = state.samples.length;

  g.fillStyle = c.panel;
  g.fillRect(0, 0, w, h);

  const loopActive = settings.loop && settings.loopMode === "seamless";
  if (loopActive || state.loopStart > 0 || state.loopEnd < n) {
    drawRegionPx(g, sampleToScreen(state.loopStart), sampleToScreen(state.loopEnd), c.loop, loopActive ? 0.14 : 0.05, w, h);
  }
  if (state.selection) {
    drawRegionPx(g, sampleToScreen(state.selection.start), sampleToScreen(state.selection.end), c.selection, 0.16, w, h);
  }

  g.lineWidth = 1;
  g.strokeStyle = withAlpha(c.grid, 0.55);
  g.beginPath();
  g.moveTo(0, h * 0.25);
  g.lineTo(w, h * 0.25);
  g.moveTo(0, h * 0.75);
  g.lineTo(w, h * 0.75);
  g.stroke();
  g.strokeStyle = c.grid;
  g.beginPath();
  g.moveTo(0, h / 2);
  g.lineTo(w, h / 2);
  g.stroke();

  drawWave(g, w, c);

  const p = state.dragPreview;
  if (p?.kind === "stamp") drawStampPreview(g, p, c);
  else if (p) drawRegionPx(g, p.x0, p.x1, p.kind === "loop" ? c.loop : c.selection, 0.2, w, h);

  drawBrush(g, h, c);

  if (state.playhead >= 0) {
    const x = sampleToScreen(state.playhead);
    if (x >= 0 && x <= w) drawPlayhead(g, x, h, c);
  }
}

function drawMinimap() {
  const g = miniCtx;
  const w = miniWidth;
  const h = miniHeight;
  const c = colors();
  const n = state.samples.length;
  const toX = (i) => (i / n) * w;

  g.fillStyle = c.bg;
  g.fillRect(0, 0, w, h);

  if (state.loopStart > 0 || state.loopEnd < n) {
    g.fillStyle = withAlpha(c.loop, 0.25);
    g.fillRect(toX(state.loopStart), 0, toX(state.loopEnd) - toX(state.loopStart), h);
  }
  if (state.selection) {
    g.fillStyle = withAlpha(c.selection, 0.25);
    g.fillRect(toX(state.selection.start), 0, toX(state.selection.end) - toX(state.selection.start), h);
  }

  g.strokeStyle = withAlpha(c.accent, 0.6);
  g.lineWidth = 1;
  drawEnvelope(g, state.samples, 0, n, w, (amp) => ((1 - amp) / 2) * h);

  const vx0 = toX(state.viewStart);
  const vw = Math.max(2, toX(state.viewEnd) - vx0);
  g.fillStyle = withAlpha(c.accent, 0.12);
  g.strokeStyle = withAlpha(c.accent, 0.7);
  g.fillRect(vx0, 0, vw, h);
  g.strokeRect(vx0 + 0.5, 0.5, vw - 1, h - 1);

  if (state.playhead >= 0) drawPlayhead(g, toX(state.playhead), h, c);
}

WS.render = { initRenderer, requestRender, renderNow };
})();
