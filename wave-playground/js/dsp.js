// Pure sample operations. Ranges are half-open: [start, end).
(() => {
"use strict";

const { SAMPLE_RATE } = WS.state;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// One period of a shape. phase is in [0, 1). Every shape except noise starts at 0
// (square starts high), so stamps join the existing wave without a jump.
// `width` moves the half-cycle point: pulse width for square, skew for the others.
function waveValue(shape, phase, width = 0.5) {
  const p = phase < width ? (0.5 * phase) / width : 0.5 + (0.5 * (phase - width)) / (1 - width);
  switch (shape) {
    case "sine": return Math.sin(2 * Math.PI * p);
    case "square": return p < 0.5 ? 1 : -1;
    case "triangle": return p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
    case "saw": return p < 0.5 ? 2 * p : 2 * p - 2;
    case "noise": return Math.random() * 2 - 1;
    default: return 0;
  }
}

// Amplitude envelope across a stamp, t in [0, 1]. depth 0 = flat, 1 = tapers to silence.
function taperGain(t, { taper, curve, depth }) {
  let g;
  switch (taper) {
    case "out": g = (1 - t) ** curve; break;
    case "in": g = t ** curve; break;
    case "swell": g = Math.sin(Math.PI * t) ** curve; break;
    default: return 1;
  }
  return 1 - depth * (1 - g);
}

// Phase (in cycles) at position t in [0, 1] of a stamp. `glide` is the pitch change
// from start to end in semitones; the stamp always holds exactly `cycles` cycles.
function stampPhase(t, cycles, glide) {
  if (!glide) return t * cycles;
  const k = 2 ** (glide / 12);
  return (cycles * (k ** t - 1)) / (k - 1);
}

function stamp(samples, start, end, opts, amp) {
  const { shape, cycles, width, blend, glide } = opts;
  const span = end - start;
  if (span < 1) return;
  for (let i = start; i < end; i++) {
    const t = (i - start) / span;
    const phase = stampPhase(t, cycles, glide) % 1;
    const v = waveValue(shape, phase, width) * amp * taperGain(t, opts);
    let out = v;
    if (blend === "add") out = samples[i] + v;
    else if (blend === "multiply") out = samples[i] * v;
    samples[i] = clamp(out, -1, 1);
  }
}

// Running-sum box blur with clamped edges.
function boxPass(src, dst, radius) {
  const last = src.length - 1;
  const width = 2 * radius + 1;
  let acc = 0;
  for (let k = -radius; k <= radius; k++) acc += src[clamp(k, 0, last)];
  for (let i = 0; i <= last; i++) {
    dst[i] = acc / width;
    acc += src[Math.min(last, i + radius + 1)] - src[Math.max(0, i - radius)];
  }
}

// Three box passes approximate a Gaussian in O(n), whatever the sigma.
function gaussianBlur(src, sigma) {
  const radius = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2));
  let a = Float32Array.from(src);
  let b = new Float32Array(src.length);
  for (let pass = 0; pass < 3; pass++) {
    boxPass(a, b, radius);
    [a, b] = [b, a];
  }
  return a;
}

// Blurs [start, end). The effect fades in over `feather` samples from each edge of
// the requested range (edges can sit outside the buffer, as with a brush near the ends).
function smoothRange(samples, start, end, sigma, feather = 0) {
  const n = samples.length;
  const from = clamp(Math.floor(start), 0, n);
  const to = clamp(Math.ceil(end), 0, n);
  if (to - from < 2) return;

  const pad = Math.ceil(sigma * 4) + 2;
  const lo = Math.max(0, from - pad);
  const hi = Math.min(n, to + pad);
  const blurred = gaussianBlur(samples.subarray(lo, hi), sigma);

  for (let i = from; i < to; i++) {
    let w = 1;
    if (feather > 0) {
      const d = Math.min(i - start, end - 1 - i);
      if (d < feather) w = 0.5 - 0.5 * Math.cos((Math.PI * Math.max(0, d)) / feather);
    }
    samples[i] += (blurred[i - lo] - samples[i]) * w;
  }
}

function silence(samples, start, end) {
  samples.fill(0, Math.max(0, start), Math.min(samples.length, end));
}

function invert(samples, start, end) {
  for (let i = start; i < end; i++) samples[i] = -samples[i];
}

function reverse(samples, start, end) {
  samples.subarray(start, end).reverse();
}

function normalize(samples, start, end, target = 0.999) {
  let peak = 0;
  for (let i = start; i < end; i++) peak = Math.max(peak, Math.abs(samples[i]));
  if (peak === 0) return;
  const gain = target / peak;
  for (let i = start; i < end; i++) samples[i] *= gain;
}

function fadeIn(samples, start, end) {
  const span = end - start;
  if (span < 2) return;
  for (let i = start; i < end; i++) samples[i] *= (i - start) / (span - 1);
}

function fadeOut(samples, start, end) {
  const span = end - start;
  if (span < 2) return;
  for (let i = start; i < end; i++) samples[i] *= (end - 1 - i) / (span - 1);
}

function removeDc(samples, start, end) {
  if (end <= start) return;
  let sum = 0;
  for (let i = start; i < end; i++) sum += samples[i];
  const mean = sum / (end - start);
  for (let i = start; i < end; i++) samples[i] = clamp(samples[i] - mean, -1, 1);
}

function resample(src, length) {
  // Low-pass first when shrinking, so the result does not alias.
  const input = length < src.length ? gaussianBlur(src, (0.5 * src.length) / length) : src;
  const out = new Float32Array(length);
  const last = input.length - 1;
  const ratio = length > 1 ? last / (length - 1) : 0;
  for (let i = 0; i < length; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(last, i0 + 1);
    out[i] = input[i0] + (input[i1] - input[i0]) * (pos - i0);
  }
  return out;
}

// "pad" keeps the content and pitch (crops or appends silence); "stretch" resamples.
function resizeBuffer(src, length, mode) {
  if (mode === "stretch") return resample(src, length);
  const out = new Float32Array(length);
  out.set(src.subarray(0, Math.min(length, src.length)));
  return out;
}

WS.dsp = { clamp, waveValue, taperGain, stamp, smoothRange, silence, invert, reverse, normalize, fadeIn, fadeOut, removeDc, resizeBuffer, stampPhase };
})();
