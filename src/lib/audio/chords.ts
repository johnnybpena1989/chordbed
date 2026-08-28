import {
  type ChordEvent,
  type ChordQuality,
  type MidiNote,
  type Voicing,
  NOTE_NAMES,
  QUALITY_INTERVALS,
  chordSymbol,
} from "./types";

type Template = { quality: ChordQuality; weights: number[] };

function tpl(quality: ChordQuality, highs: number[]): Template {
  const weights = new Array<number>(12).fill(-0.25);
  for (const [i, w] of highs.entries()) {
    if (w) weights[i] = w;
  }
  return { quality, weights };
}

/** Positive weights on chord tones; mild penalty elsewhere. */
const TEMPLATES: Template[] = [
  tpl("maj", [1.0, 0, 0, 0, 0.85, 0, 0, 0.9, 0, 0, 0, 0]),
  tpl("min", [1.0, 0, 0, 0.85, 0, 0, 0, 0.9, 0, 0, 0, 0]),
  tpl("7", [1.0, 0, 0, 0, 0.8, 0, 0, 0.85, 0, 0, 0.75, 0]),
  tpl("m7", [1.0, 0, 0, 0.8, 0, 0, 0, 0.85, 0, 0, 0.75, 0]),
  tpl("maj7", [1.0, 0, 0, 0, 0.8, 0, 0, 0.85, 0, 0, 0, 0.75]),
  tpl("dim", [1.0, 0, 0, 0.85, 0, 0, 0.8, 0, 0, 0, 0, 0]),
  tpl("aug", [1.0, 0, 0, 0, 0.85, 0, 0, 0, 0.8, 0, 0, 0]),
  tpl("sus2", [1.0, 0, 0.8, 0, 0, 0, 0, 0.9, 0, 0, 0, 0]),
  tpl("sus4", [1.0, 0, 0, 0, 0, 0.8, 0, 0.9, 0, 0, 0, 0]),
  tpl("6", [1.0, 0, 0, 0, 0.8, 0, 0, 0.85, 0, 0.7, 0, 0]),
  tpl("m6", [1.0, 0, 0, 0.8, 0, 0, 0, 0.85, 0, 0.7, 0, 0]),
  tpl("add9", [1.0, 0, 0.7, 0, 0.8, 0, 0, 0.85, 0, 0, 0, 0]),
];

function rotate(vec: number[], k: number): number[] {
  const out = new Array<number>(12);
  for (let i = 0; i < 12; i++) out[i] = vec[(i - k + 12) % 12]!;
  return out;
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < 12; i++) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na < 1e-12 || nb < 1e-12) return 0;
  return dot / Math.sqrt(na * nb);
}

export function matchChord(chroma: number[]): {
  root: number;
  quality: ChordQuality;
  score: number;
} {
  let best = { root: 0, quality: "maj" as ChordQuality, score: -1 };
  let bestTriad = { root: 0, quality: "maj" as ChordQuality, score: -1 };
  for (let root = 0; root < 12; root++) {
    for (const t of TEMPLATES) {
      const score = cosine(chroma, rotate(t.weights, root));
      if (score > best.score) {
        best = { root, quality: t.quality, score };
      }
      if (
        (t.quality === "maj" ||
          t.quality === "min" ||
          t.quality === "dim" ||
          t.quality === "aug" ||
          t.quality === "sus2" ||
          t.quality === "sus4") &&
        score > bestTriad.score
      ) {
        bestTriad = { root, quality: t.quality, score };
      }
    }
  }
  // Prefer a triad unless an extension clearly wins — stops 7/add9 flicker.
  if (best.quality !== bestTriad.quality && best.score - bestTriad.score < 0.08) {
    return bestTriad;
  }
  return best;
}

const MAJOR_PROFILE = [
  6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88,
];
const MINOR_PROFILE = [
  6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17,
];

export function detectKey(chroma: number[]): {
  root: number;
  scale: "major" | "minor";
  label: string;
} {
  let best: { root: number; scale: "major" | "minor"; score: number } = {
    root: 0,
    scale: "major",
    score: -Infinity,
  };
  for (let root = 0; root < 12; root++) {
    const maj = cosine(chroma, rotate(MAJOR_PROFILE, root));
    const min = cosine(chroma, rotate(MINOR_PROFILE, root));
    if (maj > best.score) best = { root, scale: "major", score: maj };
    if (min > best.score) {
      best = { root, scale: "minor", score: min };
    }
  }
  const name = NOTE_NAMES[best.root];
  return {
    root: best.root,
    scale: best.scale,
    label: `${name} ${best.scale}`,
  };
}

const MAJOR_DEGREE = ["I", "bII", "II", "bIII", "III", "IV", "#IV", "V", "bVI", "VI", "bVII", "VII"];
const MINOR_DEGREE = ["i", "bII", "II", "III", "iv", "v", "bVI", "VI", "bVII", "VII", "bVII", "VII"];

export function romanNumeral(
  root: number,
  quality: ChordQuality,
  keyRoot: number,
  keyScale: "major" | "minor",
): string {
  const deg = ((root - keyRoot) % 12 + 12) % 12;
  const base =
    keyScale === "major" ? MAJOR_DEGREE[deg]! : MINOR_DEGREE[deg]!;
  const isMinorish = quality === "min" || quality === "m7" || quality === "m6" || quality === "m9";
  let numeral = base;
  if (keyScale === "major") {
    if (isMinorish) numeral = numeral.toLowerCase();
    else if (quality === "maj" || quality === "maj7" || quality === "6" || quality === "add9") {
      numeral = numeral.toUpperCase();
    }
  }
  if (quality === "7" || quality === "m7") numeral += "7";
  if (quality === "maj7") numeral += "maj7";
  if (quality === "dim") numeral += "°";
  if (quality === "aug") numeral += "+";
  if (quality === "sus2" || quality === "sus4") numeral += quality;
  return numeral;
}

function clampMidi(n: number): number {
  return Math.max(24, Math.min(96, n));
}

function placePc(pc: number, low: number, high: number): number {
  let m = pc;
  while (m < low) m += 12;
  while (m > high) m -= 12;
  if (m < low) m += 12;
  return clampMidi(m);
}

export function voiceChord(
  chord: ChordEvent,
  voicing: Voicing,
): { midi: number; vel: number }[] {
  const intervals = QUALITY_INTERVALS[chord.quality];
  const pcs = intervals.map((iv) => (chord.root + iv) % 12);
  const bassPc = chord.bassPc;
  const bass = placePc(bassPc, 36, 47);
  const notes: { midi: number; vel: number }[] = [{ midi: bass, vel: 0.86 }];

  if (voicing === "guitar") {
    const shapes = pcs.map((pc, i) => placePc(pc, 40 + i, 52 + i * 3));
    const unique = [...new Set(shapes)].sort((a, b) => a - b).slice(0, 5);
    for (const [i, m] of unique.entries()) {
      if (m % 12 === bass % 12 && m < 50) continue;
      notes.push({ midi: m, vel: 0.72 - i * 0.04 });
    }
    return notes;
  }

  if (voicing === "open") {
    notes.push({ midi: placePc(pcs[0]!, 48, 59), vel: 0.7 });
    if (pcs[2] !== undefined) notes.push({ midi: placePc(pcs[2], 55, 67), vel: 0.68 });
    if (pcs[1] !== undefined) notes.push({ midi: placePc(pcs[1], 60, 72), vel: 0.66 });
    if (pcs[3] !== undefined) notes.push({ midi: placePc(pcs[3], 62, 76), vel: 0.58 });
    return notes;
  }

  // close
  const start = placePc(pcs[0]!, 52, 64);
  const cluster: number[] = [];
  for (const pc of pcs) {
    let m = pc;
    while (m < start) m += 12;
    while (cluster.some((x) => Math.abs(x - m) < 1)) m += 12;
    if (m > 79) m -= 12;
    cluster.push(clampMidi(m));
  }
  cluster.sort((a, b) => a - b);
  for (const [i, m] of cluster.entries()) {
    notes.push({ midi: m, vel: 0.7 - i * 0.04 });
  }
  return notes;
}

export function chordsToNotes(
  chords: ChordEvent[],
  voicing: Voicing,
): MidiNote[] {
  const notes: MidiNote[] = [];
  for (const chord of chords) {
    const dur = Math.max(0.08, chord.end - chord.start);
    const voiced = voiceChord(chord, voicing);
    for (const [i, v] of voiced.entries()) {
      const stagger = i * 0.012;
      notes.push({
        midi: v.midi,
        time: chord.start + stagger,
        duration: Math.max(0.08, dur - stagger),
        velocity: Math.max(0.35, Math.min(0.95, v.vel * (0.75 + chord.confidence * 0.35))),
      });
    }
  }
  return notes;
}

export function buildChordEvent(
  start: number,
  end: number,
  root: number,
  quality: ChordQuality,
  confidence: number,
  bassPc: number,
  keyRoot: number,
  keyScale: "major" | "minor",
): ChordEvent {
  return {
    start,
    end,
    root,
    quality,
    symbol: chordSymbol(root, quality),
    roman: romanNumeral(root, quality, keyRoot, keyScale),
    confidence,
    bassPc,
  };
}

export function mergeChords(raw: ChordEvent[], minDur = 0.35): ChordEvent[] {
  if (raw.length === 0) return [];

  // Snap single-beat blips to neighbors when both sides agree.
  const roots = raw.map((c) => c.root);
  for (let i = 1; i < roots.length - 1; i++) {
    if (roots[i - 1] === roots[i + 1] && roots[i] !== roots[i - 1]) {
      roots[i] = roots[i - 1]!;
    }
  }

  type Bucket = ChordEvent[];
  const groups: Bucket[] = [];
  let bucket: Bucket = [{ ...raw[0]!, root: roots[0]! }];
  for (let i = 1; i < raw.length; i++) {
    if (roots[i] === bucket[0]!.root) {
      bucket.push({ ...raw[i]!, root: roots[i]! });
    } else {
      groups.push(bucket);
      bucket = [{ ...raw[i]!, root: roots[i]! }];
    }
  }
  groups.push(bucket);

  const collapsed: ChordEvent[] = groups.map((g) => {
    const scores = new Map<ChordQuality, number>();
    for (const c of g) {
      scores.set(c.quality, (scores.get(c.quality) ?? 0) + c.confidence);
    }
    let quality = g[0]!.quality;
    let best = -1;
    for (const [q, s] of scores) {
      if (s > best) {
        best = s;
        quality = q;
      }
    }
    const conf =
      g.reduce((a, c) => a + c.confidence, 0) / Math.max(1, g.length);
    const first = g[0]!;
    const last = g[g.length - 1]!;
    return {
      ...first,
      end: last.end,
      quality,
      confidence: conf,
      symbol: chordSymbol(first.root, quality),
      roman: first.roman,
    };
  });

  // Recompute roman later by caller if needed; preserve first's roman scale via
  // a second pass using the first event's quality context from raw[0].
  // Absorb short groups into the previous chord.
  const out: ChordEvent[] = [];
  for (const c of collapsed) {
    if (c.end - c.start < minDur && out.length) {
      const prev = out[out.length - 1]!;
      prev.end = c.end;
    } else {
      out.push({ ...c });
    }
  }
  return out;
}

export function recomputeRomans(
  chords: ChordEvent[],
  keyRoot: number,
  keyScale: "major" | "minor",
): ChordEvent[] {
  return chords.map((c) => ({
    ...c,
    symbol: chordSymbol(c.root, c.quality),
    roman: romanNumeral(c.root, c.quality, keyRoot, keyScale),
  }));
}
