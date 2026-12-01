#!/usr/bin/env node
/**
 * Synthesises the caption SFX (whoosh, swoosh_soft, pop, sting) as 44.1 kHz mono 16-bit WAV.
 * Made from scratch here (seeded noise + sine sweeps), so they are our own work, dedicated to
 * the public domain under CC0 1.0 — no third-party sound licence to track. Deterministic: the
 * same script always writes the same bytes.
 *
 *   node scripts/video-studio/gen-sfx.mjs
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(ROOT, 'backend/src/modules/video-studio/captions/sfx');
const SR = 44100;

function rng(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Noise through a state-variable band-pass whose centre sweeps lo→hi→lo. */
function whoosh(sec, lo, hi, seed, peakAt = 0.55) {
  const n = Math.round(sec * SR);
  const r = rng(seed);
  const out = new Float32Array(n);
  let low = 0, band = 0;
  for (let i = 0; i < n; i++) {
    const p = i / n;
    const sweep = p < peakAt ? p / peakAt : 1 - (p - peakAt) / (1 - peakAt);
    const fc = lo + (hi - lo) * sweep * sweep;
    const f = 2 * Math.sin((Math.PI * fc) / SR);
    const q = 0.6;
    const x = r() * 2 - 1;
    low += f * band;
    const high = x - low - q * band;
    band += f * high;
    // Rise to the sweep peak, then tail off.
    const env = p < peakAt ? Math.sin((Math.PI / 2) * (p / peakAt)) ** 2 : Math.cos((Math.PI / 2) * ((p - peakAt) / (1 - peakAt))) ** 2;
    out[i] = band * env;
  }
  return out;
}

function pop(sec = 0.14) {
  const n = Math.round(sec * SR);
  const out = new Float32Array(n);
  const r = rng(11);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const freq = 320 + 900 * Math.exp(-t * 38);
    phase += (2 * Math.PI * freq) / SR;
    const env = Math.min(1, t * 900) * Math.exp(-t * 32);
    const click = i < 90 ? (r() * 2 - 1) * (1 - i / 90) * 0.35 : 0;
    out[i] = Math.sin(phase) * env + click;
  }
  return out;
}

function sting(sec = 1.1) {
  const n = Math.round(sec * SR);
  const out = new Float32Array(n);
  const r = rng(29);
  let p1 = 0, p2 = 0, p3 = 0, lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const boom = 45 + 60 * Math.exp(-t * 9);
    p1 += (2 * Math.PI * boom) / SR;
    p2 += (2 * Math.PI * 1318.5) / SR; // E6
    p3 += (2 * Math.PI * 1975.5) / SR; // B6
    lp += 0.08 * ((r() * 2 - 1) - lp);
    const att = Math.min(1, t * 400);
    const low = Math.sin(p1) * Math.exp(-t * 4.5) * 0.9;
    const noise = lp * Math.exp(-t * 14) * 2.2;
    const shimmer = (Math.sin(p2) * 0.18 + Math.sin(p3) * 0.12) * Math.exp(-t * 3.2) * Math.min(1, t * 30);
    out[i] = att * (low + noise + shimmer);
  }
  return out;
}

function normalize(buf, peak) {
  let m = 0;
  for (const v of buf) m = Math.max(m, Math.abs(v));
  const k = m > 0 ? peak / m : 1;
  // 5 ms fade-out so nothing clicks at the end.
  const fade = Math.round(0.005 * SR);
  return buf.map((v, i) => v * k * (i > buf.length - fade ? (buf.length - i) / fade : 1));
}

function wav(buf) {
  const data = Buffer.alloc(buf.length * 2);
  buf.forEach((v, i) => data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), i * 2));
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(SR, 24);
  h.writeUInt32LE(SR * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

mkdirSync(OUT, { recursive: true });
const sounds = {
  whoosh: normalize(whoosh(0.62, 300, 4200, 3), 0.9),
  swoosh_soft: normalize(whoosh(0.42, 900, 6000, 5, 0.4), 0.7),
  pop: normalize(pop(), 0.85),
  sting: normalize(sting(), 0.9),
};
for (const [name, buf] of Object.entries(sounds)) {
  writeFileSync(join(OUT, `${name}.wav`), wav(buf));
  console.log(`wrote ${name}.wav (${(buf.length / SR).toFixed(2)} s)`);
}
