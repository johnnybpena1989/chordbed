export type ChordQuality =
  | "maj"
  | "min"
  | "7"
  | "m7"
  | "maj7"
  | "dim"
  | "aug"
  | "sus2"
  | "sus4"
  | "6"
  | "m6"
  | "9"
  | "m9"
  | "add9";

export type MidiNote = {
  midi: number;
  time: number;
  duration: number;
  velocity: number;
};

export type ChordEvent = {
  start: number;
  end: number;
  root: number;
  quality: ChordQuality;
  symbol: string;
  roman: string;
  confidence: number;
  bassPc: number;
};

export type ExtractResult = {
  bpm: number;
  keyRoot: number;
  keyScale: "major" | "minor";
  keyLabel: string;
  duration: number;
  chords: ChordEvent[];
  notes: MidiNote[];
  melodyNotes: MidiNote[];
  beats: number[];
};

export type Voicing = "close" | "open" | "guitar";

export type ProgressFn = (value: number, label: string) => void;

export const NOTE_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
] as const;

export const QUALITY_INTERVALS: Record<ChordQuality, number[]> = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  "7": [0, 4, 7, 10],
  m7: [0, 3, 7, 10],
  maj7: [0, 4, 7, 11],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  "6": [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  "9": [0, 4, 7, 10, 14],
  m9: [0, 3, 7, 10, 14],
  add9: [0, 4, 7, 14],
};

export function pcName(pc: number): string {
  return NOTE_NAMES[((pc % 12) + 12) % 12];
}

export function chordSymbol(root: number, quality: ChordQuality): string {
  const r = pcName(root);
  switch (quality) {
    case "maj":
      return r;
    case "min":
      return `${r}m`;
    case "7":
      return `${r}7`;
    case "m7":
      return `${r}m7`;
    case "maj7":
      return `${r}maj7`;
    case "dim":
      return `${r}dim`;
    case "aug":
      return `${r}aug`;
    case "sus2":
      return `${r}sus2`;
    case "sus4":
      return `${r}sus4`;
    case "6":
      return `${r}6`;
    case "m6":
      return `${r}m6`;
    case "9":
      return `${r}9`;
    case "m9":
      return `${r}m9`;
    case "add9":
      return `${r}add9`;
  }
}

export function midiNoteName(midi: number): string {
  return `${pcName(midi)}${Math.floor(midi / 12) - 1}`;
}
