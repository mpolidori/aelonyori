// Theme tokens: CSS custom properties plus the colors the canvases read.
(() => {
"use strict";

const STORAGE_KEY = "wave-playground.theme";
const HEX = /^#[0-9a-f]{6}$/i;

const THEME_TOKENS = [
  { key: "bg", label: "Background", value: "#0d0e12" },
  { key: "panel", label: "Panels / canvas", value: "#15171e" },
  { key: "control", label: "Controls", value: "#20222b" },
  { key: "border", label: "Borders", value: "#262936" },
  { key: "text", label: "Text", value: "#e6e8ee" },
  { key: "muted", label: "Muted text", value: "#858b9e" },
  { key: "grid", label: "Grid lines", value: "#2f3342" },
  { key: "accent", label: "Accent / wave", value: "#00ffb3" },
  { key: "playhead", label: "Playhead", value: "#ffb703" },
  { key: "loop", label: "Loop region", value: "#7000ff" },
  { key: "selection", label: "Selection", value: "#3d9bff" },
  { key: "danger", label: "Danger", value: "#ff4d6d" },
];

const current = {};

const colors = () => current;

function withAlpha(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

// Dark text on light accents, white text on dark accents.
function contrastText(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? "#050508" : "#ffffff";
}

function apply() {
  const root = document.documentElement.style;
  for (const { key } of THEME_TOKENS) root.setProperty(`--${key}`, current[key]);
  root.setProperty("--on-accent", contrastText(current.accent));
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Storage can be unavailable (private mode); the theme still works for this session.
  }
}

function setDefaults() {
  for (const { key, value } of THEME_TOKENS) current[key] = value;
}

function loadTheme() {
  setDefaults();
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    for (const { key } of THEME_TOKENS) {
      if (HEX.test(saved[key])) current[key] = saved[key];
    }
  } catch {
    // Ignore unreadable storage and keep the defaults.
  }
  apply();
}

function buildThemePanel(container, onChange) {
  const inputs = {};
  for (const token of THEME_TOKENS) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "color";
    input.value = current[token.key];
    input.addEventListener("input", () => {
      current[token.key] = input.value;
      apply();
      save();
      onChange();
    });
    label.append(input, token.label);
    container.append(label);
    inputs[token.key] = input;
  }

  const reset = document.createElement("button");
  reset.textContent = "Reset to defaults";
  reset.addEventListener("click", () => {
    setDefaults();
    for (const { key } of THEME_TOKENS) inputs[key].value = current[key];
    apply();
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nothing stored to remove.
    }
    onChange();
  });
  container.append(reset);
}

WS.theme = { THEME_TOKENS, colors, withAlpha, loadTheme, buildThemePanel };
})();
