import type { ChordEvent, MidiNote } from "./types";

const FFT_SIZE = 4096;
const SR = 22050;
const MEL_LO = 55;
const MEL_HI = 84;
const N_PITCH = MEL_HI - MEL_LO + 1;
const UNVOICED = N_PITCH;
export const SPEC_K0 = Math.max(1, Math.floor((90 * FFT_SIZE) / SR));
export const SPEC_K1 = Math.min(FFT_SIZE / 2, Math.ceil((2200 * FFT_SIZE) / SR));
export const SPEC_BINS = SPEC_K1 - SPEC_K0;

function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

function magAt(work: Float32Array, freq: number): number {
  const k = (freq * FFT_SIZE) / SR - SPEC_K0;
  const i = Math.floor(k);
  const frac = k - i;
  if (i < 0 || i >= work.length - 1) return 0;
  return work[i]! * (1 - frac) + work[i + 1]! * frac;
}

export function packSpectrum(mag: Float32Array, out: Uint8Array, offset: number): number {
  let peak = 1e-12;
  for (let k = SPEC_K0; k < SPEC_K1; k++) {
    const m = mag[k]!;
    if (m > peak) peak = m;
  }
  for (let i = 0; i < SPEC_BINS; i++) {
    out[offset + i] = Math.min(255, (mag[SPEC_K0 + i]! / peak) * 255);
  }
  return peak;
}

function unpack(spec: Uint8Array, frame: number, work: Float32Array, peak: number) {
  const off = frame * SPEC_BINS;
  const scale = peak / 255;
  for (let i = 0; i < SPEC_BINS; i++) work[i] = spec[off + i]! * scale;
}

function subtractF0(work: Float32Array, midi: number, amount: number, maxH = 8) {
  const f0 = midiToHz(midi);
  const harmonics = Math.max(1, maxH);
  for (let h = 1; h <= harmonics; h++) {
    const freq = f0 * h;
    const k = (freq * FFT_SIZE) / SR - SPEC_K0;
    const width = Math.max(1.1, 0.014 * Math.max(1, k));
    const i0 = Math.max(0, Math.floor(k - 2.1 * width));
    const i1 = Math.min(work.length - 1, Math.ceil(k + 2.1 * width));
    for (let i = i0; i <= i1; i++) {
      const x = (i - k) / width;
      const g = Math.exp(-0.5 * x * x);
      work[i] *= Math.max(0.04, 1 - amount * g);
    }
  }
}

function bassMidi(work: Float32Array): number | null {
  let best = 0;
  let bestM = 0;
  for (let m = 36; m <= 55; m++) {
    const f0 = midiToHz(m);
    let s = 0;
    for (let h = 1; h <= 4; h++) s += magAt(work, f0 * h) / h;
    if (s > best) {
      best = s;
      bestM = m;
    }
  }
  return best > 0 ? bestM : null;
}

function salience(work: Float32Array, out: Float32Array) {
  for (let p = 0; p < N_PITCH; p++) {
    const midi = MEL_LO + p;
    const f0 = midiToHz(midi);
    let s = 0;
    for (let h = 1; h <= 5; h++) {
      const freq = f0 * h;
      const fund = h === 1 ? 2.4 : Math.pow(0.72, h - 1);
      const tilt = Math.pow(Math.max(freq, 80) / 520, h === 1 ? 0.95 : 0.35);
      s += magAt(work, freq) * fund * tilt;
    }
    let register = 1;
    if (midi >= 67 && midi <= 79) register = 1.5;
    else if (midi >= 62 && midi < 67) register = 0.85;
    else if (midi < 62) register = 0.38;
    else register = 0.48;
    out[p] = s * register;
  }
  for (let p = N_PITCH - 1; p >= 12; p--) {
    if (out[p]! > out[p - 12]! * 0.95) out[p - 12]! *= 0.2;
  }
}

function transCost(a: number, b: number): number {
  if (a === UNVOICED && b === UNVOICED) return 0.2;
  if (a === UNVOICED || b === UNVOICED) return 2.6;
  const d = Math.abs(a - b);
  if (d === 0) return 0;
  if (d === 1) return 0.22;
  if (d === 2) return 0.7;
  if (d === 12) return 2.4;
  return 0.55 + d * 1.25;
}

function viterbi(salFrames: Float32Array[], voiced: Uint8Array): Int16Array {
  const n = salFrames.length;
  const nState = N_PITCH + 1;
  const bp = new Int16Array(n * nState);
  let prev = new Float32Array(nState);
  let curr = new Float32Array(nState);
  prev.fill(-1e12);
  prev[UNVOICED] = 0;

  for (let f = 0; f < n; f++) {
    curr.fill(-1e12);
    const sal = salFrames[f]!;
    let maxS = 1e-12;
    for (let p = 0; p < N_PITCH; p++) if (sal[p]! > maxS) maxS = sal[p]!;
    const v = voiced[f]!;
    for (let s = 0; s < nState; s++) {
      let emit = 0;
      if (s === UNVOICED) emit = v ? 0.05 : 1.6;
      else emit = v ? Math.log(1 + (sal[s]! / maxS) * 12) : -2.5;
      let best = -1e12;
      let bestFrom = UNVOICED;
      for (let from = 0; from < nState; from++) {
        const sc = prev[from]! - transCost(from, s) + emit;
        if (sc > best) {
          best = sc;
          bestFrom = from;
        }
      }
      curr[s] = best;
      bp[f * nState + s] = bestFrom;
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  let end = UNVOICED;
  let best = -1e12;
  for (let s = 0; s < nState; s++) {
    if (prev[s]! > best) {
      best = prev[s]!;
      end = s;
    }
  }
  const path = new Int16Array(n);
  for (let f = n - 1; f >= 0; f--) {
    path[f] = end;
    end = bp[f * nState + end]!;
  }
  return path;
}

function smoothPath(path: Int16Array): Int16Array {
  const n = path.length;
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const a = path[Math.max(0, i - 2)]!;
    const b = path[i]!;
    const c = path[Math.min(n - 1, i + 2)]!;
    if (b === UNVOICED) {
      out[i] = b;
      continue;
    }
    const vals = [a, b, c].filter((x) => x !== UNVOICED).sort((x, y) => x - y);
    out[i] = vals.length ? vals[Math.floor(vals.length / 2)]! : b;
  }
  return out;
}

function pathToNotes(
  path: Int16Array,
  energy: Float32Array,
  hopTime: number,
  duration: number,
  beats: number[],
): MidiNote[] {
  if (beats.length >= 4) {
    return notesFromBeats(path, energy, hopTime, duration, beats);
  }
  return notesFromContour(path, energy, hopTime, duration);
}

function notesFromBeats(
  path: Int16Array,
  energy: Float32Array,
  hopTime: number,
  duration: number,
  beats: number[],
): MidiNote[] {
  const period = (beats[beats.length - 1]! - beats[0]!) / Math.max(1, beats.length - 1);
  let peakE = 1e-12;
  for (let i = 0; i < energy.length; i++) if (energy[i]! > peakE) peakE = energy[i]!;
  const notes: MidiNote[] = [];
  for (let b = 0; b < beats.length; b++) {
    const t0 = beats[b]!;
    const t1 = b + 1 < beats.length ? beats[b + 1]! : Math.min(duration, t0 + period);
    const i0 = Math.max(0, Math.floor(t0 / hopTime));
    const i1 = Math.min(path.length, Math.ceil(t1 / hopTime));
    const hist = new Float32Array(N_PITCH + 1);
    let e = 0;
    let n = 0;
    for (let i = i0; i < i1; i++) {
      const st = path[i]!;
      const w = 0.4 + energy[i]!;
      hist[st]! += w;
      e += energy[i]!;
      n++;
    }
    let best = UNVOICED;
    let bestV = 0;
    for (let s = 0; s < N_PITCH; s++) {
      if (hist[s]! > bestV) {
        bestV = hist[s]!;
        best = s;
      }
    }
    if (best === UNVOICED || bestV < hist[UNVOICED]! * 0.55) continue;
    const midi = MEL_LO + best;
    const vel = Math.max(0.58, Math.min(0.98, 0.64 + (e / Math.max(1, n) / peakE) * 0.34));
    const dur = Math.max(0.1, (t1 - t0) * 0.9);
    const prev = notes[notes.length - 1];
    if (prev && prev.midi === midi && t0 <= prev.time + prev.duration + 0.03) {
      prev.duration = Math.max(prev.duration, t0 + dur - prev.time);
      prev.velocity = Math.max(prev.velocity, vel);
      continue;
    }
    notes.push({ midi, time: t0, duration: dur, velocity: vel });
  }
  return notes.length > 280
    ? notes
        .sort((a, b) => b.velocity * b.duration - a.velocity * a.duration)
        .slice(0, 280)
        .sort((a, b) => a.time - b.time)
    : notes;
}

function notesFromContour(
  path: Int16Array,
  energy: Float32Array,
  hopTime: number,
  duration: number,
): MidiNote[] {
  const n = path.length;
  let peakE = 1e-12;
  for (let i = 0; i < n; i++) if (energy[i]! > peakE) peakE = energy[i]!;
  const notes: MidiNote[] = [];
  let i = 0;
  while (i < n) {
    const st = path[i]!;
    if (st === UNVOICED) {
      i++;
      continue;
    }
    const pitch = MEL_LO + st;
    const start = i;
    i++;
    while (i < n && path[i] === st) i++;
    const t0 = start * hopTime;
    const t1 = Math.min(duration, i * hopTime);
    if (t1 - t0 < 0.07) continue;
    let e = 0;
    for (let k = start; k < i; k++) e += energy[k]!;
    e /= Math.max(1, i - start);
    notes.push({
      midi: pitch,
      time: t0,
      duration: Math.min(4, t1 - t0),
      velocity: Math.max(0.55, Math.min(0.98, 0.62 + (e / peakE) * 0.36)),
    });
  }
  return notes;
}

function chordAt(chords: ChordEvent[], t: number): ChordEvent | null {
  for (const c of chords) {
    if (t >= c.start && t < c.end) return c;
  }
  return chords[chords.length - 1] ?? null;
}

export function trackMelody(
  spec: Uint8Array,
  framePeak: Float32Array,
  frameCount: number,
  hopTime: number,
  duration: number,
  chords: ChordEvent[],
  beats: number[],
  chordNotes: MidiNote[] = [],
): MidiNote[] {
  if (frameCount < 4 || spec.length < SPEC_BINS) return [];
  const work = new Float32Array(SPEC_BINS);
  const salFrames: Float32Array[] = new Array(frameCount);
  const voiced = new Uint8Array(frameCount);
  const energy = new Float32Array(frameCount);

  let globalMax = 1e-12;
  for (let f = 0; f < frameCount; f++) if (framePeak[f]! > globalMax) globalMax = framePeak[f]!;

  for (let f = 0; f < frameCount; f++) {
    unpack(spec, f, work, framePeak[f]! || 1);
    const t = f * hopTime;
    const bass = bassMidi(work);
    if (bass !== null) {
      subtractF0(work, bass, 0.92, 6);
      if (bass + 12 < 60) subtractF0(work, bass + 12, 0.7, 2);
    }
    for (const n of chordNotes) {
      if (t >= n.time - 0.02 && t < n.time + n.duration + 0.02) {
        subtractF0(work, n.midi, 0.88, n.midi < 55 ? 5 : 1);
      }
    }
    const ch = chordAt(chords, t);
    if (ch) {
      for (const iv of [0, 3, 4, 7]) {
        const pc = (ch.root + iv) % 12;
        for (let oct = 2; oct <= 3; oct++) {
          const midi = oct * 12 + pc;
          if (midi >= 36 && midi <= 59) subtractF0(work, midi, 0.75, 2);
        }
      }
    }
    const sal = new Float32Array(N_PITCH);
    salience(work, sal);
    salFrames[f] = sal;
    let maxS = 0;
    let maxP = 0;
    for (let p = 0; p < N_PITCH; p++) {
      if (sal[p]! > maxS) {
        maxS = sal[p]!;
        maxP = p;
      }
    }
    energy[f] = maxS;
    const lead = MEL_LO + maxP >= 64;
    voiced[f] = maxS > 1e-8 && framePeak[f]! > globalMax * 0.05 && lead ? 1 : 0;
  }

  const path = smoothPath(viterbi(salFrames, voiced));
  return pathToNotes(path, energy, hopTime, duration, beats);
}
