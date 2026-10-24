// Pointer interaction on the main canvas and the minimap.
(() => {
"use strict";

const { state, settings, markDirty, MIN_LENGTH } = WS.state;
const { checkpoint } = WS.history;
const dsp = WS.dsp;
const { screenToSample, screenToAmp, pxToSamples, panByPx, zoomAt, setView, viewSpan } = WS.view;
const { requestRender } = WS.render;

const MIN_DRAG_PX = 3;

let canvas = null;
let pointer = null; // { panning, last, tool } while a button is down
let onCommit = () => {};

function initTools(mainCanvas, minimap, callbacks) {
  canvas = mainCanvas;
  onCommit = callbacks.onCommit;
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("pointerleave", () => {
    if (pointer) return;
    state.hover = null;
    requestRender();
  });
  canvas.addEventListener("wheel", onWheel, { passive: false });
  initMinimap(minimap);
  updateCursor();
}

function updateCursor() {
  canvas.style.cursor = settings.tool === "pan" ? "grab" : "crosshair";
}

function brushSamples() {
  return Math.max(1, Math.round(pxToSamples(settings.brushPx)));
}

function localPos(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

function previewSpan(p) {
  const s0 = screenToSample(p.x0);
  const s1 = screenToSample(p.x1);
  return [Math.min(s0, s1), Math.max(s0, s1)];
}

// Returns false when forward-only mode rejects a backward move.
function drawSegment(from, to) {
  const s0 = screenToSample(from.x);
  const s1 = screenToSample(to.x);
  if (settings.forwardOnly && s1 < s0) return false;
  const a0 = screenToAmp(from.y);
  const a1 = screenToAmp(to.y);
  const lo = Math.max(0, Math.min(s0, s1));
  const hi = Math.min(state.samples.length - 1, Math.max(s0, s1));
  for (let s = lo; s <= hi; s++) {
    const t = s1 === s0 ? 1 : (s - s0) / (s1 - s0);
    state.samples[s] = a0 + t * (a1 - a0);
  }
  markDirty();
  return true;
}

// Brushes cover the whole segment between two pointer events, so fast drags leave no gaps.
function brush(from, to, tool) {
  const r = brushSamples();
  const s0 = screenToSample(from.x);
  const s1 = screenToSample(to.x);
  const start = Math.min(s0, s1) - r;
  const end = Math.max(s0, s1) + r + 1;
  if (tool === "erase") dsp.silence(state.samples, start, end);
  else dsp.smoothRange(state.samples, start, end, Math.max(0.5, r / 2.5), r);
  markDirty();
}

function onPointerDown(e) {
  if (pointer) return;
  const panning = e.button === 1 || e.button === 2 || (e.button === 0 && settings.tool === "pan");
  if (!panning && e.button !== 0) return;
  e.preventDefault();
  canvas.setPointerCapture(e.pointerId);
  const p = localPos(e);
  pointer = { panning, last: p, tool: settings.tool };

  if (panning) {
    canvas.style.cursor = "grabbing";
    return;
  }

  switch (pointer.tool) {
    case "freehand":
      checkpoint();
      drawSegment(p, p);
      break;
    case "smooth":
    case "erase":
      checkpoint();
      brush(p, p, pointer.tool);
      break;
    default: // stamp, select, loop
      state.dragPreview = { kind: pointer.tool, x0: p.x, x1: p.x, y: p.y };
  }
  requestRender();
}

function onPointerMove(e) {
  const p = localPos(e);
  state.hover = p;

  if (pointer?.panning) {
    panByPx(p.x - pointer.last.x);
    pointer.last = p;
  } else if (pointer) {
    switch (pointer.tool) {
      case "freehand":
        if (drawSegment(pointer.last, p)) pointer.last = p;
        break;
      case "smooth":
      case "erase":
        brush(pointer.last, p, pointer.tool);
        pointer.last = p;
        break;
      default:
        state.dragPreview.x1 = p.x;
        state.dragPreview.y = p.y;
    }
  }
  requestRender();
}

function onPointerUp() {
  if (!pointer) return;
  const { panning, tool } = pointer;
  pointer = null;
  updateCursor();
  if (panning) {
    requestRender();
    return;
  }

  const preview = state.dragPreview;
  state.dragPreview = null;
  const dragged = preview && Math.abs(preview.x1 - preview.x0) >= MIN_DRAG_PX;

  switch (tool) {
    case "freehand":
    case "smooth":
    case "erase":
      onCommit();
      break;
    case "stamp":
      if (dragged) {
        const [a, b] = previewSpan(preview);
        checkpoint();
        dsp.stamp(state.samples, a, b, settings.stamp, screenToAmp(preview.y));
        markDirty();
        onCommit();
      }
      break;
    case "select": {
      const [a, b] = dragged ? previewSpan(preview) : [0, 0];
      state.selection = b - a >= 2 ? { start: a, end: b } : null;
      break;
    }
    case "loop": {
      const [a, b] = dragged ? previewSpan(preview) : [0, 0];
      const valid = b - a >= MIN_LENGTH;
      state.loopStart = valid ? a : 0;
      state.loopEnd = valid ? b : state.samples.length;
      onCommit();
      break;
    }
  }
  requestRender();
}

function onWheel(e) {
  e.preventDefault();
  const scale = e.deltaMode === 1 ? 33 : 1; // line mode (Firefox) to pixels
  const dx = e.deltaX * scale;
  const dy = e.deltaY * scale;
  if (e.shiftKey || Math.abs(dx) > Math.abs(dy)) panByPx(-(dx || dy));
  else zoomAt(localPos(e).x, Math.exp(dy * 0.002));
  requestRender();
}

function initMinimap(mini) {
  let dragging = false;
  const seek = (e) => {
    const rect = mini.getBoundingClientRect();
    const t = (e.clientX - rect.left) / rect.width;
    setView(t * state.samples.length - viewSpan() / 2, viewSpan());
    requestRender();
  };
  mini.addEventListener("pointerdown", (e) => {
    dragging = true;
    mini.setPointerCapture(e.pointerId);
    seek(e);
  });
  mini.addEventListener("pointermove", (e) => {
    if (dragging) seek(e);
  });
  mini.addEventListener("pointerup", () => { dragging = false; });
  mini.addEventListener("pointercancel", () => { dragging = false; });
  mini.addEventListener("dblclick", () => {
    setView(0, state.samples.length);
    requestRender();
  });
}

WS.tools = { initTools, updateCursor, brushSamples };
})();
