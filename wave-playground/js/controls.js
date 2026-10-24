// Toolbar bindings and the header status line.
(() => {
"use strict";

const {
  state, settings, SAMPLE_RATE, MIN_LENGTH, MAX_LENGTH,
  markDirty, replaceSamples, resetRegions, targetRange,
} = WS.state;
const dsp = WS.dsp;
const audio = WS.audio;
const { checkpoint, undo, redo, canUndo, canRedo } = WS.history;
const { requestRender } = WS.render;
const { setView } = WS.view;
const { updateCursor, brushSamples } = WS.tools;
const { encodeWav16, downloadBlob, decodeAudioFile } = WS.wav;
const { GENERATORS, GROUPS } = WS.generators;

const $ = (id) => document.getElementById(id);
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

const formatMs = (samples) => `${((samples / SAMPLE_RATE) * 1000).toFixed(1)} ms`;

function noteName(hz) {
  const midi = Math.round(69 + 12 * Math.log2(hz / 440));
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

// Call after any sample or loop-region change.
function commit() {
  audio.refresh();
  requestRender();
}

function applyToTarget(edit) {
  const [start, end] = targetRange();
  if (end - start < 1) return;
  checkpoint();
  edit(state.samples, start, end);
  markDirty();
  commit();
}

function doUndo() {
  if (undo()) commit();
}

function doRedo() {
  if (redo()) commit();
}

function zoomAll() {
  setView(0, state.samples.length);
  requestRender();
}

function clearSelection() {
  state.selection = null;
  requestRender();
}

function updateShapeButtons() {
  document.querySelectorAll(".shape-btn").forEach((b) => {
    const isShape = b.dataset.shape === settings.stamp.shape;
    b.classList.toggle("active", isShape && settings.tool === "stamp");
    b.classList.toggle("chosen", isShape && settings.tool !== "stamp");
  });
  $("stampWidth").disabled = settings.stamp.shape === "noise";
}

function setTool(tool) {
  settings.tool = tool;
  document.querySelectorAll(".tool-btn").forEach((b) => b.classList.toggle("active", b.dataset.tool === tool));
  updateShapeButtons();
  updateCursor();
  requestRender();
}

// Wires a range input to a readout. `onValue` stores the value and returns the label.
// Double-click resets the slider to its HTML default.
function bindRange(id, readoutId, onValue) {
  const input = $(id);
  const readout = readoutId && $(readoutId);
  const update = () => {
    const label = onValue(parseFloat(input.value));
    if (readout) readout.textContent = label;
  };
  input.addEventListener("input", update);
  input.addEventListener("dblclick", () => {
    input.value = input.defaultValue;
    update();
  });
  update();
}

function bindTransport() {
  $("btnPlay").addEventListener("click", audio.toggle);

  $("chkLoop").addEventListener("change", (e) => {
    settings.loop = e.target.checked;
    audio.restart();
    requestRender();
  });
  settings.loop = $("chkLoop").checked;

  const loopMode = $("selLoopMode");
  const syncLoopMode = () => {
    settings.loopMode = loopMode.value;
    $("intervalControls").style.display = settings.loopMode === "interval" ? "" : "none";
  };
  loopMode.addEventListener("change", () => {
    syncLoopMode();
    audio.restart();
    requestRender();
  });
  syncLoopMode();

  bindRange("loopInterval", "intervalVal", (ms) => {
    settings.intervalMs = ms;
    return `${ms} ms · ${Math.round(60000 / ms)} BPM`;
  });

  bindRange("pitch", "pitchVal", (st) => {
    settings.rate = 2 ** (st / 12);
    audio.applyRate();
    return `${st >= 0 ? "+" : ""}${st.toFixed(1)} st · ${settings.rate.toFixed(2)}x`;
  });

  bindRange("volume", "volumeVal", (v) => {
    settings.volume = v;
    audio.applyVolume();
    return `${Math.round(v * 100)}%`;
  });

  $("chkLfo").addEventListener("change", (e) => {
    settings.lfo.enabled = e.target.checked;
    audio.refresh();
  });
  settings.lfo.enabled = $("chkLfo").checked;

  const lfoShape = $("selLfoShape");
  lfoShape.addEventListener("change", () => {
    settings.lfo.shape = lfoShape.value;
    audio.applyLfo();
  });
  settings.lfo.shape = lfoShape.value;

  bindRange("lfoRate", "lfoRateVal", (hz) => {
    settings.lfo.rate = hz;
    audio.applyLfo();
    return `${hz.toFixed(2)} Hz`;
  });

  bindRange("lfoDepth", "lfoDepthVal", (cents) => {
    settings.lfo.depth = cents;
    audio.applyLfo();
    return `${cents} c`;
  });

  $("btnExport").addEventListener("click", () => {
    const [start, end] = targetRange();
    const name = state.selection ? "sculpted_wave_selection.wav" : "sculpted_wave.wav";
    downloadBlob(encodeWav16(state.samples.subarray(start, end)), name);
  });
}

function bindDrawTools() {
  document.querySelectorAll(".tool-btn").forEach((b) => {
    b.addEventListener("click", () => setTool(b.dataset.tool));
  });

  bindRange("brushPx", "brushPxVal", (px) => {
    settings.brushPx = px;
    requestRender();
    return `${px} px`;
  });

  $("chkForwardOnly").addEventListener("change", (e) => {
    settings.forwardOnly = e.target.checked;
  });
  settings.forwardOnly = $("chkForwardOnly").checked;

  $("btnUndo").addEventListener("click", doUndo);
  $("btnRedo").addEventListener("click", doRedo);
  $("btnZoomAll").addEventListener("click", zoomAll);
  $("btnZoomSel").addEventListener("click", () => {
    if (!state.selection) return;
    const { start, end } = state.selection;
    const pad = (end - start) * 0.05;
    setView(start - pad, end - start + 2 * pad);
    requestRender();
  });
}

function bindStamp() {
  document.querySelectorAll(".shape-btn").forEach((b) => {
    b.addEventListener("click", () => {
      settings.stamp.shape = b.dataset.shape;
      setTool("stamp");
    });
  });

  // The slider covers the common range; the number box takes any value up to 4096.
  const cyclesRange = $("stampCyclesRange");
  const cyclesNum = $("stampCycles");
  cyclesRange.addEventListener("input", () => {
    cyclesNum.value = cyclesRange.value;
    settings.stamp.cycles = parseFloat(cyclesRange.value);
  });
  cyclesNum.addEventListener("input", () => {
    const v = parseFloat(cyclesNum.value);
    if (!(v > 0)) return;
    settings.stamp.cycles = dsp.clamp(v, 0.5, 4096);
    cyclesRange.value = Math.min(256, v);
  });
  settings.stamp.cycles = parseFloat(cyclesNum.value);

  bindRange("stampWidth", "stampWidthVal", (w) => {
    settings.stamp.width = w;
    return `${Math.round(w * 100)}%`;
  });

  const taper = $("stampTaper");
  const syncTaper = () => {
    settings.stamp.taper = taper.value;
    $("stampCurve").disabled = taper.value === "none";
    $("stampDepth").disabled = taper.value === "none";
  };
  taper.addEventListener("change", syncTaper);
  syncTaper();

  bindRange("stampCurve", "stampCurveVal", (curve) => {
    settings.stamp.curve = curve;
    return curve.toFixed(2);
  });

  bindRange("stampGlide", "stampGlideVal", (st) => {
    settings.stamp.glide = st;
    return `${st > 0 ? "+" : ""}${st} st`;
  });

  bindRange("stampDepth", "stampDepthVal", (depth) => {
    settings.stamp.depth = depth;
    return `${Math.round(depth * 100)}%`;
  });

  const blend = $("stampBlend");
  blend.addEventListener("change", () => { settings.stamp.blend = blend.value; });
  settings.stamp.blend = blend.value;

  bindRange("fillAmp", "fillAmpVal", (amp) => {
    settings.stamp.fillAmp = amp;
    return `${Math.round(amp * 100)}%`;
  });

  $("btnFill").addEventListener("click", () => {
    applyToTarget((s, a, b) => dsp.stamp(s, a, b, settings.stamp, settings.stamp.fillAmp));
  });
}

function bindEdits() {
  const ops = {
    invert: dsp.invert,
    reverse: dsp.reverse,
    normalize: dsp.normalize,
    fadeIn: dsp.fadeIn,
    fadeOut: dsp.fadeOut,
    removeDc: dsp.removeDc,
    silence: dsp.silence,
    smooth: (s, a, b) => {
      const r = brushSamples();
      dsp.smoothRange(s, a, b, Math.max(0.5, r / 2.5), Math.min(r, (b - a) / 4));
    },
  };
  document.querySelectorAll("[data-op]").forEach((b) => {
    b.addEventListener("click", () => applyToTarget(ops[b.dataset.op]));
  });

  bindGenerators();

  $("btnCrop").addEventListener("click", () => {
    if (!state.selection) return;
    const { start, end } = state.selection;
    if (end - start < MIN_LENGTH) return;
    checkpoint();
    replaceSamples(state.samples.slice(start, end));
    resetRegions();
    commit();
  });

  $("btnClear").addEventListener("click", () => {
    checkpoint();
    state.samples.fill(0);
    markDirty();
    commit();
  });
}

function bindGenerators() {
  const select = $("genSelect");
  for (const group of GROUPS) {
    const optgroup = document.createElement("optgroup");
    optgroup.label = group.label;
    for (const [id, gen] of Object.entries(group.items)) {
      optgroup.append(new Option(`${gen.label} · ${gen.seconds} s`, id));
    }
    select.append(optgroup);
  }
  select.addEventListener("change", () => { settings.generator = select.value; });
  settings.generator = select.value;

  const fit = $("chkFitLength");
  fit.addEventListener("change", () => { settings.fitLength = fit.checked; });
  settings.fitLength = fit.checked;

  $("btnGenerate").addEventListener("click", () => {
    const gen = GENERATORS[settings.generator];
    // With no selection, "Fit length" sizes the buffer to the whole sound.
    if (!state.selection && settings.fitLength) {
      const n = dsp.clamp(Math.round(gen.seconds * SAMPLE_RATE), MIN_LENGTH, MAX_LENGTH);
      checkpoint();
      replaceSamples(gen.make(n));
      commit();
      return;
    }
    applyToTarget((s, a, b) => s.set(gen.make(b - a), a));
  });
}

function setLength(length) {
  const n = dsp.clamp(Math.round(length), MIN_LENGTH, MAX_LENGTH);
  if (!Number.isFinite(n) || n === state.samples.length) return;
  const mode = $("lenMode").value;
  const scale = n / state.samples.length;
  const { loopStart, loopEnd, selection } = state;
  checkpoint();
  replaceSamples(dsp.resizeBuffer(state.samples, n, mode));
  if (mode === "stretch") {
    // Keep regions on the same part of the sound.
    state.loopStart = Math.round(loopStart * scale);
    state.loopEnd = Math.min(n, Math.round(loopEnd * scale));
    if (state.loopEnd - state.loopStart < MIN_LENGTH) resetRegions();
    state.selection = selection && { start: Math.round(selection.start * scale), end: Math.min(n, Math.round(selection.end * scale)) };
  }
  commit();
}

function bindBuffer() {
  const lenInput = $("lenSamples");
  lenInput.max = MAX_LENGTH;
  lenInput.addEventListener("change", () => setLength(parseFloat(lenInput.value)));

  const preset = $("lenPreset");
  preset.addEventListener("change", () => {
    if (preset.value) setLength(parseInt(preset.value, 10));
    preset.value = "";
  });

  const fileInput = $("fileImport");
  $("btnImport").addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files[0];
    fileInput.value = "";
    if (!file) return;
    try {
      const { samples, truncated } = await decodeAudioFile(file);
      checkpoint();
      replaceSamples(samples);
      resetRegions();
      commit();
      if (truncated) alert(`The file is longer than ${MAX_LENGTH / SAMPLE_RATE} s. Only the start was imported.`);
    } catch (err) {
      alert(`Could not decode "${file.name}": ${err.message}`);
    }
  });
}

function initControls() {
  bindTransport();
  bindDrawTools();
  bindStamp();
  bindEdits();
  bindBuffer();
  setTool(settings.tool);
}

function setText(id, text) {
  const el = $(id);
  if (el.textContent !== text) el.textContent = text;
}

// Runs after every draw.
function updateStatus() {
  const n = state.samples.length;
  setText("statLength", `${n} spl · ${formatMs(n)}`);

  const loopLen = state.loopEnd - state.loopStart;
  const hz = (SAMPLE_RATE / loopLen) * settings.rate;
  setText("statLoop", `${loopLen} spl · ${hz.toFixed(1)} Hz ${noteName(hz)}`);

  const sel = state.selection;
  setText("statTarget", sel ? `Selection ${sel.end - sel.start} spl · ${formatMs(sel.end - sel.start)}` : "Whole buffer");

  const hover = state.hover;
  if (hover) {
    const i = Math.min(n - 1, Math.floor(state.viewStart + (hover.x / state.canvasWidth) * (state.viewEnd - state.viewStart)));
    const amp = 1 - (hover.y / state.canvasHeight) * 2;
    setText("statCursor", `${i} · ${amp.toFixed(2)}`);
  } else {
    setText("statCursor", "--");
  }

  $("btnUndo").disabled = !canUndo();
  $("btnRedo").disabled = !canRedo();
  $("btnCrop").disabled = !sel || sel.end - sel.start < MIN_LENGTH;
  $("btnZoomSel").disabled = !sel;
  setText("btnExport", sel ? "Export selection .WAV" : "Export .WAV");

  const lenInput = $("lenSamples");
  if (document.activeElement !== lenInput && lenInput.value !== String(n)) lenInput.value = n;
}

WS.controls = { commit, doUndo, doRedo, zoomAll, clearSelection, setTool, initControls, updateStatus };
})();
