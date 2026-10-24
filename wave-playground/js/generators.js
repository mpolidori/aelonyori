// Sound generators: drum-machine voices, simple synth tones and game-style effects.
// Each one is time-based, so a shorter target cuts the sound off (with a short fade).
(() => {
"use strict";

const { SAMPLE_RATE } = WS.state;
const { clamp } = WS.dsp;

const SR = SAMPLE_RATE;
const TAU = 2 * Math.PI;

const noise = () => Math.random() * 2 - 1;
const square = (phase) => (phase % 1 < 0.5 ? 1 : -1);
const saw = (phase) => 2 * (phase % 1) - 1;
const softClip = (x, drive) => Math.tanh(x * drive) / Math.tanh(drive);

// RBJ biquad. Call .set(freq) per sample for filter sweeps.
function biquad(type, freq, q = 0.707) {
  let b0, b1, b2, a1, a2;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const process = (x) => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
  process.set = (f) => {
    const w = (TAU * clamp(f, 10, SR * 0.49)) / SR;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    let n0, n1, n2;
    if (type === "lowpass") { n0 = (1 - cos) / 2; n1 = 1 - cos; n2 = n0; }
    else if (type === "highpass") { n0 = (1 + cos) / 2; n1 = -(1 + cos); n2 = n0; }
    else { n0 = alpha; n1 = 0; n2 = -alpha; } // bandpass, 0 dB peak
    const a0 = 1 + alpha;
    b0 = n0 / a0; b1 = n1 / a0; b2 = n2 / a0; a1 = (-2 * cos) / a0; a2 = (1 - alpha) / a0;
  };
  process.set(freq);
  return process;
}

// The six square oscillators of a TR-808 cymbal / hat (Hz).
const METAL_FREQS = [205.3, 304.4, 369.6, 522.7, 540, 800];
function metal(t, scale = 1) {
  let sum = 0;
  for (const f of METAL_FREQS) sum += square(f * scale * t);
  return sum / METAL_FREQS.length;
}

// Runs fn(t, i) for every sample, then normalizes and fades the last 2 ms.
function render(n, fn) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = fn(i / SR, i);
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
  const gain = peak > 0 ? 0.95 / peak : 0;
  const fade = Math.min(88, Math.floor(n / 4));
  for (let i = 0; i < n; i++) {
    const tail = n - 1 - i;
    out[i] = clamp(out[i] * gain * (tail < fade ? tail / fade : 1), -1, 1);
  }
  return out;
}

// Integrates a frequency function into a phase in cycles.
function phasor() {
  let phase = 0;
  return (freq) => (phase += freq / SR);
}

const DRUMS = {
  kick: { label: "Kick", seconds: 0.45, make(n) {
    const ph = phasor();
    const hp = biquad("highpass", 2000);
    return render(n, (t) => {
      const f = 48 + 190 * Math.exp(-t * 32) + 500 * Math.exp(-t * 300);
      const body = Math.sin(TAU * ph(f)) * Math.exp(-t * 8);
      const click = hp(noise()) * Math.exp(-t * 500) * 0.6;
      return softClip(body * 1.4 + click, 1.8);
    });
  } },

  boom808: { label: "808 boom (long sub)", seconds: 1.4, make(n) {
    const ph = phasor();
    return render(n, (t) => {
      const f = 44 + 80 * Math.exp(-t * 18);
      return softClip(Math.sin(TAU * ph(f)) * Math.exp(-t * 2.2), 2.5);
    });
  } },

  snare: { label: "Snare", seconds: 0.3, make(n) {
    const ph = phasor();
    return render(n, (t) => {
      const tone = Math.sin(TAU * ph(240 * Math.exp(-t * 32) + 130)) * Math.exp(-t * 18);
      const hiss = noise() * Math.exp(-t * 11);
      return tone * 0.45 + hiss * 0.75;
    });
  } },

  clap: { label: "Clap", seconds: 0.4, make(n) {
    const bp = biquad("bandpass", 1200, 1.2);
    const bursts = [0, 0.011, 0.022, 0.033];
    return render(n, (t) => {
      let env = 0;
      for (const b of bursts) if (t >= b) env = Math.max(env, Math.exp(-(t - b) * 220));
      if (t >= 0.033) env = Math.max(env, 0.6 * Math.exp(-(t - 0.033) * 14));
      return bp(noise()) * env;
    });
  } },

  hatClosed: { label: "Closed hat", seconds: 0.1, make(n) {
    return render(n, (t) => {
      const ring = Math.sin(TAU * 7200 * t) * 0.3 + Math.sin(TAU * 9400 * t) * 0.3;
      return (noise() * 0.7 + ring) * Math.exp(-t * 85);
    });
  } },

  hatOpen: { label: "Open hat", seconds: 0.6, make(n) {
    const hp = biquad("highpass", 7000);
    return render(n, (t) => hp(metal(t, 1.6) * 0.7 + noise() * 0.5) * Math.exp(-t * 7));
  } },

  crash: { label: "Crash cymbal", seconds: 1.6, make(n) {
    const hp = biquad("highpass", 4500);
    return render(n, (t) => hp(metal(t) * 0.5 + noise() * 0.8) * Math.exp(-t * 2.5));
  } },

  tom: { label: "Tom", seconds: 0.5, make(n) {
    const ph = phasor();
    return render(n, (t) => {
      const f = 105 + 70 * Math.exp(-t * 14);
      return Math.sin(TAU * ph(f)) * Math.exp(-t * 7) + noise() * Math.exp(-t * 200) * 0.2;
    });
  } },

  rim: { label: "Rimshot", seconds: 0.08, make(n) {
    const bp = biquad("bandpass", 1700, 3);
    return render(n, (t) => {
      const tone = Math.sin(TAU * 1700 * t) * 0.6 + Math.sin(TAU * 480 * t) * 0.4;
      return (tone + bp(noise()) * 2) * Math.exp(-t * 70);
    });
  } },

  cowbell: { label: "Cowbell", seconds: 0.35, make(n) {
    const bp = biquad("bandpass", 800, 1.5);
    return render(n, (t) => {
      const env = 0.6 * Math.exp(-t * 30) + 0.4 * Math.exp(-t * 7);
      return bp(square(540 * t) + square(800 * t)) * env;
    });
  } },
};

const TONES = {
  pluck: { label: "Pluck (Karplus-Strong)", seconds: 0.9, make(n) {
    const delay = Math.round(SR / 196); // G3
    const line = Float32Array.from({ length: delay }, noise);
    return render(n, (t, i) => {
      const k = i % delay;
      const out = line[k];
      line[k] = 0.996 * 0.5 * (line[k] + line[(k + 1) % delay]);
      return out;
    });
  } },

  bassPluck: { label: "Filter bass", seconds: 0.5, make(n) {
    const lp = biquad("lowpass", 2000, 6);
    return render(n, (t) => {
      lp.set(120 + 2400 * Math.exp(-t * 14));
      return lp(saw(55 * t)) * Math.exp(-t * 4);
    });
  } },

  bell: { label: "FM bell", seconds: 2, make(n) {
    const c = 520;
    return render(n, (t) => {
      const index = 5 * Math.exp(-t * 2.5);
      return Math.sin(TAU * c * t + index * Math.sin(TAU * c * 1.4 * t)) * Math.exp(-t * 1.6);
    });
  } },

  metalClank: { label: "Metal clank", seconds: 0.8, make(n) {
    return render(n, (t) => {
      const ring = Math.sin(TAU * 820 * t) * Math.sin(TAU * 1137 * t);
      const partials = Math.sin(TAU * 2310 * t) * 0.4 + Math.sin(TAU * 3571 * t) * 0.25;
      return (ring + partials * Math.exp(-t * 6)) * Math.exp(-t * 5);
    });
  } },

  boing: { label: "Boing (rubbery)", seconds: 0.7, make(n) {
    const ph = phasor();
    return render(n, (t) => {
      const f = 180 * (1 + 0.4 * Math.sin(TAU * 11 * t) * Math.exp(-t * 4));
      const p = ph(f) % 1;
      const tri = p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
      return tri * Math.exp(-t * 4);
    });
  } },

  bubble: { label: "Bubble (bloop)", seconds: 0.12, make(n) {
    const ph = phasor();
    return render(n, (t) => {
      const f = 350 * Math.exp(t * 14);
      return Math.sin(TAU * ph(f)) * Math.min(1, t * 400) * Math.exp(-t * 22);
    });
  } },
};

const EFFECTS = {
  laser: { label: "Laser / zap", seconds: 0.3, make(n) {
    const ph = phasor();
    return render(n, (t) => square(ph(1700 * Math.exp(-t * 10) + 90)) * Math.exp(-t * 8) * 0.6);
  } },

  coin: { label: "Coin / pickup", seconds: 0.35, make(n) {
    return render(n, (t) => {
      const f = t < 0.07 ? 988 : 1319; // B5 then E6
      return square(f * t) * Math.exp(-Math.max(0, t - 0.07) * 9) * 0.5;
    });
  } },

  jump: { label: "Jump", seconds: 0.3, make(n) {
    const ph = phasor();
    return render(n, (t) => square(ph(220 + 1600 * t)) * Math.exp(-t * 7) * 0.5);
  } },

  powerUp: { label: "Power-up", seconds: 0.7, make(n) {
    const ph = phasor();
    return render(n, (t) => {
      const step = Math.floor(t * 18); // quick rising arpeggio
      const f = 300 * 2 ** (step / 12 * 2) * (1 + 0.02 * Math.sin(TAU * 25 * t));
      return square(ph(f)) * (1 - t / 0.7) * 0.5;
    });
  } },

  hit: { label: "Hit / hurt", seconds: 0.2, make(n) {
    const ph = phasor();
    return render(n, (t) => (square(ph(160 * Math.exp(-t * 6))) * 0.5 + noise() * 0.5) * Math.exp(-t * 18));
  } },

  blip: { label: "Blip / select", seconds: 0.08, make(n) {
    return render(n, (t) => square(880 * t) * Math.exp(-t * 30) * 0.5);
  } },

  explosion: { label: "Explosion", seconds: 1.5, make(n) {
    const lp = biquad("lowpass", 3000, 1);
    return render(n, (t) => {
      lp.set(80 + 3500 * Math.exp(-t * 4));
      return softClip(lp(noise()) * 2 * Math.exp(-t * 2.5), 2);
    });
  } },

  riser: { label: "Riser / sweep", seconds: 1.5, make(n) {
    const bp = biquad("bandpass", 200, 4);
    const ph = phasor();
    return render(n, (t) => {
      const x = t / 1.5;
      bp.set(200 * 40 ** x);
      return (bp(noise()) * 2 + saw(ph(80 * 8 ** x)) * 0.2) * x * x;
    });
  } },
};

const GROUPS = [
  { label: "Drums", items: DRUMS },
  { label: "Tones", items: TONES },
  { label: "Effects", items: EFFECTS },
];

const GENERATORS = Object.assign({}, DRUMS, TONES, EFFECTS);

WS.generators = { GENERATORS, GROUPS };
})();
