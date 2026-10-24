(() => {
"use strict";

const { loadTheme, buildThemePanel } = WS.theme;
const { initRenderer, requestRender, renderNow } = WS.render;
const { initTools } = WS.tools;
const {
  initControls, updateStatus, commit, setTool, doUndo, doRedo, zoomAll, clearSelection,
} = WS.controls;
const audio = WS.audio;

const mainCanvas = document.getElementById("mainCanvas");
const minimap = document.getElementById("minimap");
const btnPlay = document.getElementById("btnPlay");

loadTheme();
initRenderer(mainCanvas, minimap, updateStatus);
initTools(mainCanvas, minimap, { onCommit: commit });
initControls();
buildThemePanel(document.getElementById("themeGrid"), requestRender);

function frame() {
  if (!audio.isPlaying()) return;
  audio.tick();
  renderNow();
  requestAnimationFrame(frame);
}

audio.onPlayStateChange((playing) => {
  btnPlay.textContent = playing ? "■ Stop" : "▶ Play";
  btnPlay.classList.toggle("active", playing);
  if (playing) requestAnimationFrame(frame);
  else requestRender();
});

// Drop focus after mouse use, so Space plays instead of re-clicking the last button.
document.addEventListener("pointerup", () => {
  const el = document.activeElement;
  if (el?.matches("button, input[type=checkbox], input[type=range]")) el.blur();
});
document.addEventListener("change", (e) => {
  if (e.target.matches("select")) e.target.blur();
});
mainCanvas.addEventListener("pointerdown", () => document.activeElement?.blur());

const TOOL_KEYS = { KeyF: "freehand", KeyS: "smooth", KeyE: "erase", KeyM: "select", KeyL: "loop", KeyH: "pan", KeyT: "stamp" };

window.addEventListener("keydown", (e) => {
  if (e.target.matches("input[type=number], input[type=text], select, textarea")) return;
  const mod = e.ctrlKey || e.metaKey;

  if (mod && e.code === "KeyZ") {
    e.preventDefault();
    if (e.shiftKey) doRedo();
    else doUndo();
  } else if (mod && e.code === "KeyY") {
    e.preventDefault();
    doRedo();
  } else if (mod || e.altKey) {
    return;
  } else if (e.code === "Space") {
    e.preventDefault();
    audio.toggle();
  } else if (e.code === "Escape") {
    clearSelection();
  } else if (e.code === "Digit0") {
    zoomAll();
  } else if (TOOL_KEYS[e.code]) {
    setTool(TOOL_KEYS[e.code]);
  }
});
})();
