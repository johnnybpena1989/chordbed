#!/usr/bin/env node
/** Writes a real stereo WAV of an original I–V–vi–IV mix (bass, chords, melody). */
import { writeFileSync, mkdirSync } from "node:fs";

const SR = 44100;
const BPM = 112;
const BEAT = 60 / BPM;
const BARS = 4;
const DURATION = BARS * 4 * BEAT + 0.35;
const N = Math.ceil(DURATION * SR);

function midiHz(m) {
  return 440 * 2 ** ((m - 69) / 12);
}

const L = new Float32Array(N);
const R = new Float32Array(N);

function addTone(midi, start, dur, gain, type) {
  const f = midiHz(midi);
  const i0 = Math.max(0, Math.floor(start * SR));
  const i1 = Math.min(N, Math.floor((start + dur) * SR));
  const len = i1 - i0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env =
      t < 0.02
        ? t / 0.02
        : t > dur * 0.75
          ? Math.max(0, 1 - (t - dur * 0.75) / (dur * 0.25 + 0.001))
          : 1;
    let s;
    const ph = 2 * Math.PI * f * t;
    if (type === "sine") s = Math.sin(ph);
    else if (type === "tri") {
      const x = (f * t) % 1;
      s = 4 * Math.abs(x - 0.5) - 1;
    } else {
      // band-limited-ish saw
      s = 0;
      for (let h = 1; h <= 8; h++) s += Math.sin(h * ph) / h;
      s *= 0.45;
    }
    const pan = type === "saw" ? 0.15 : 0;
    const v = s * gain * env;
    L[i0 + i] += v * (1 - pan);
    R[i0 + i] += v * (1 + pan);
  }
}

const progression = [
  { bass: 48, chord: [60, 64, 67] },
  { bass: 43, chord: [59, 62, 67] },
  { bass: 45, chord: [60, 64, 69] },
  { bass: 41, chord: [60, 65, 69] },
];
const melody = [
  [76, 79, 76, 74],
  [71, 74, 71, 69],
  [72, 76, 72, 71],
  [69, 72, 69, 67],
];

for (let bar = 0; bar < BARS; bar++) {
  const t0 = bar * 4 * BEAT;
  const p = progression[bar];
  addTone(p.bass, t0, 4 * BEAT * 0.96, 0.34, "sine");
  addTone(p.bass + 12, t0, 4 * BEAT * 0.96, 0.12, "tri");
  for (const n of p.chord) addTone(n, t0, 4 * BEAT * 0.95, 0.16, "tri");
  for (let i = 0; i < 4; i++) {
    addTone(melody[bar][i], t0 + i * BEAT, BEAT * 0.85, 0.07, "saw");
  }
}

function pcm16(x) {
  const s = Math.max(-1, Math.min(1, x));
  return s < 0 ? (s * 0x8000) | 0 : (s * 0x7fff) | 0;
}

const dataSize = N * 2 * 2;
const buf = Buffer.alloc(44 + dataSize);
buf.write("RIFF", 0);
buf.writeUInt32LE(36 + dataSize, 4);
buf.write("WAVE", 8);
buf.write("fmt ", 12);
buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20);
buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * 4, 28);
buf.writeUInt16LE(4, 32);
buf.writeUInt16LE(16, 34);
buf.write("data", 36);
buf.writeUInt32LE(dataSize, 40);
let o = 44;
for (let i = 0; i < N; i++) {
  buf.writeInt16LE(pcm16(L[i]), o);
  buf.writeInt16LE(pcm16(R[i]), o + 2);
  o += 4;
}

mkdirSync("/workspace/public/samples", { recursive: true });
writeFileSync("/workspace/public/samples/studio-loop.wav", buf);
console.log(`wrote studio-loop.wav ${(buf.length / 1024).toFixed(1)} KB, ${DURATION.toFixed(2)}s`);
