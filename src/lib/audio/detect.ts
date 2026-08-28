import { buildChordEvent, chordsToNotes, detectKey, matchChord, mergeChords, recomputeRomans } from "./chords";
import { fft, hann } from "./fft";
import { packSpectrum, SPEC_BINS, trackMelody } from "./melody";
import type { ExtractResult, ProgressFn, Voicing } from "./types";

const ANALYSIS_SR = 22050;
const FFT_SIZE = 4096;
const HOP = 1024;
const MAX_SECONDS = 240;

function yieldThread(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

async function toMono22050(buffer: AudioBuffer): Promise<Float32Array> {
  const dur = Math.min(buffer.duration, MAX_SECONDS);
  const length = Math.max(1, Math.floor(dur * ANALYSIS_SR));
  const offline = new OfflineAudioContext(1, length, ANALYSIS_SR);
  const src = offline.createBufferSource();
  const trim = offline.createBuffer(buffer.numberOfChannels, Math.floor(dur * buffer.sampleRate), buffer.sampleRate);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    trim.copyToChannel(buffer.getChannelData(c).subarray(0, trim.length), c);
  }
  src.buffer = trim;
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();
  return rendered.getChannelData(0).slice();
}

function buildChromaMaps(fftSize: number, sr: number) {
  const bins = fftSize / 2;
  const pcIdx: number[] = new Array(bins);
  const weight: Float32Array = new Float32Array(bins);
  for (let i = 1; i < bins; i++) {
    const freq = (i * sr) / fftSize;
    if (freq < 55 || freq > 4200) {
      pcIdx[i] = -1;
      continue;
    }
    const midi = 69 + 12 * Math.log2(freq / 440);
    const pc = ((Math.round(midi) % 12) + 12) % 12;
    pcIdx[i] = pc;
    // Isolate the harmonic bed: boost bass/mid, crush typical vocal/cymbal band.
    let w = 1;
    if (freq < 180) w *= 1.55;
    else if (freq < 500) w *= 1.15;
    else if (freq < 1200) w *= 0.55;
    else if (freq < 2500) w *= 0.12; // vocal formants
    else w *= 0.08;
    // Soft triangular bin-to-pc interpolation via fractional midi
    const frac = midi - Math.round(midi);
    w *= 1 - Math.min(0.5, Math.abs(frac));
    weight[i] = w;
  }
  return { pcIdx, weight };
}

function detectTempo(flux: Float32Array, hopTime: number): { bpm: number; period: number } {
  const n = flux.length;
  const minLag = Math.round(60 / 180 / hopTime);
  const maxLag = Math.min(n - 1, Math.round(60 / 70 / hopTime));
  let bestLag = Math.round(60 / 120 / hopTime);
  let best = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let acc = 0;
    let count = 0;
    for (let i = 0; i < n - lag; i++) {
      acc += flux[i]! * flux[i + lag]!;
      count++;
    }
    const score = count ? acc / count : 0;
    // Prefer tempi near 100–130 with a gentle prior
    const bpm = 60 / (lag * hopTime);
    const prior = Math.exp(-Math.pow((bpm - 112) / 50, 2));
    const s = score * prior;
    if (s > best) {
      best = s;
      bestLag = lag;
    }
  }
  let bpm = 60 / (bestLag * hopTime);
  while (bpm < 75) bpm *= 2;
  while (bpm > 160) bpm /= 2;
  return { bpm, period: 60 / bpm };
}

function beatTimes(flux: Float32Array, hopTime: number, period: number, duration: number): number[] {
  const window = Math.max(1, Math.round((period * 0.4) / hopTime));
  let bestOff = 0;
  let best = -1;
  const step = Math.max(1, Math.round(period / hopTime));
  for (let off = 0; off < step; off++) {
    let acc = 0;
    for (let i = off; i < flux.length; i += step) acc += flux[i]!;
    if (acc > best) {
      best = acc;
      bestOff = off;
    }
  }
  const beats: number[] = [];
  for (let t = bestOff * hopTime; t < duration - 0.05; t += period) {
    const idx = Math.round(t / hopTime);
    let peak = idx;
    let peakVal = -1;
    for (let k = idx - window; k <= idx + window; k++) {
      if (k < 0 || k >= flux.length) continue;
      if (flux[k]! > peakVal) {
        peakVal = flux[k]!;
        peak = k;
      }
    }
    beats.push(Math.min(duration, Math.max(0, peak * hopTime)));
  }
  if (beats.length === 0) {
    for (let t = 0; t < duration; t += period) beats.push(t);
  }
  return beats;
}

export async function extractChordBed(
  buffer: AudioBuffer,
  voicing: Voicing,
  onProgress: ProgressFn,
): Promise<ExtractResult> {
  onProgress(0.04, "Decoding and preparing the mix");
  const samples = await toMono22050(buffer);
  const duration = samples.length / ANALYSIS_SR;
  if (duration < 1.2) {
    throw new Error("That clip is too short — try at least a couple of bars.");
  }

  onProgress(0.12, "Isolating the harmonic bed");
  const window = hann(FFT_SIZE);
  const { pcIdx, weight } = buildChromaMaps(FFT_SIZE, ANALYSIS_SR);
  const frameCount = Math.max(1, Math.floor((samples.length - FFT_SIZE) / HOP));
  const real = new Float32Array(FFT_SIZE);
  const imag = new Float32Array(FFT_SIZE);
  const mag = new Float32Array(FFT_SIZE / 2);
  const prevMag = new Float32Array(FFT_SIZE / 2);
  const flux = new Float32Array(frameCount);
  const chromaFrames: number[][] = new Array(frameCount);
  const bassFrames: number[][] = new Array(frameCount);
  const spec = new Uint8Array(frameCount * SPEC_BINS);
  const framePeak = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const off = f * HOP;
    for (let i = 0; i < FFT_SIZE; i++) {
      real[i] = (samples[off + i] ?? 0) * window[i]!;
      imag[i] = 0;
    }
    fft(real, imag);
    let fluxAcc = 0;
    const chroma = new Array<number>(12).fill(0);
    const bass = new Array<number>(12).fill(0);
    for (let k = 1; k < FFT_SIZE / 2; k++) {
      const m = Math.hypot(real[k]!, imag[k]!);
      mag[k] = m;
      const d = m - prevMag[k]!;
      if (d > 0) fluxAcc += d;
      prevMag[k] = m;
      const pc = pcIdx[k]!;
      if (pc < 0) continue;
      const w = weight[k]! * m;
      chroma[pc] += w;
      const freq = (k * ANALYSIS_SR) / FFT_SIZE;
      if (freq < 220) bass[pc] += w;
    }
    flux[f] = fluxAcc;
    chromaFrames[f] = chroma;
    bassFrames[f] = bass;
    framePeak[f] = packSpectrum(mag, spec, f * SPEC_BINS);
    if (f % 80 === 0) {
      onProgress(0.12 + 0.48 * (f / frameCount), "Isolating the harmonic bed");
      await yieldThread();
    }
  }

  onProgress(0.64, "Finding tempo");
  // Smooth flux
  const smooth = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    let s = 0;
    let c = 0;
    for (let k = -3; k <= 3; k++) {
      const j = i + k;
      if (j >= 0 && j < frameCount) {
        s += flux[j]!;
        c++;
      }
    }
    smooth[i] = c ? s / c : 0;
  }
  const hopTime = HOP / ANALYSIS_SR;
  const { bpm, period } = detectTempo(smooth, hopTime);
  const beats = beatTimes(smooth, hopTime, period, duration);

  onProgress(0.74, "Matching chords");
  const globalChroma = new Array<number>(12).fill(0);
  for (const ch of chromaFrames) {
    for (let i = 0; i < 12; i++) globalChroma[i] += ch[i]!;
  }
  const key = detectKey(globalChroma);

  const rawChords = [];
  const energies: number[] = [];
  const step = 2; // half-bar windows in 4/4 — melody notes average out
  for (let b = 0; b < beats.length; b += step) {
    const start = beats[b]!;
    const endIdx = Math.min(beats.length - 1, b + step);
    const end = b + step < beats.length ? beats[endIdx]! : Math.min(duration, start + period * step);
    const i0 = Math.max(0, Math.floor(start / hopTime));
    const i1 = Math.min(frameCount, Math.ceil(end / hopTime));
    const chroma = new Array<number>(12).fill(0);
    const bass = new Array<number>(12).fill(0);
    for (let i = i0; i < i1; i++) {
      const ch = chromaFrames[i]!;
      const ba = bassFrames[i]!;
      for (let p = 0; p < 12; p++) {
        chroma[p] += ch[p]!;
        bass[p] += ba[p]!;
      }
    }
    const energy = chroma.reduce((a, v) => a + v, 0);
    energies.push(energy);
    const matched = matchChord(chroma);
    let bassPc = 0;
    let bassPeak = -1;
    for (let p = 0; p < 12; p++) {
      if (bass[p]! > bassPeak) {
        bassPeak = bass[p]!;
        bassPc = p;
      }
    }
    const toneSet = new Set(
      [0, 3, 4, 7, 10, 11].map((iv) => (matched.root + iv) % 12),
    );
    if (!toneSet.has(bassPc)) bassPc = matched.root;
    rawChords.push(
      buildChordEvent(
        start,
        end,
        matched.root,
        matched.quality,
        Math.max(0, Math.min(1, (matched.score + 1) / 2)),
        bassPc,
        key.root,
        key.scale,
      ),
    );
  }

  const peakEnergy = Math.max(...energies, 1e-9);
  const gated = rawChords.filter((_, i) => energies[i]! > peakEnergy * 0.08);

  onProgress(0.88, "Tracing the lead line");
  const chords = recomputeRomans(mergeChords(gated, period * 1.1), key.root, key.scale);
  const notes = chordsToNotes(chords, voicing);
  const melodyNotes = trackMelody(spec, framePeak, frameCount, hopTime, duration, chords, beats, notes);
  onProgress(1, "Done");

  return {
    bpm: Math.round(bpm * 10) / 10,
    keyRoot: key.root,
    keyScale: key.scale,
    keyLabel: key.label,
    duration,
    chords,
    notes,
    melodyNotes,
    beats,
  };
}
