import type { ExtractResult, MidiNote } from "./types";

const PPQ = 480;

const PROGRAMS: Record<string, number> = {
  acoustic_grand_piano: 0,
  bright_acoustic_piano: 1,
  electric_piano_1: 4,
  electric_piano_2: 5,
  drawbar_organ: 16,
  acoustic_guitar_nylon: 24,
  acoustic_guitar_steel: 25,
  string_ensemble_1: 48,
  choir_aahs: 52,
  pad_2_warm: 89,
};

const SHARPS = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];

function vlq(value: number): number[] {
  const bytes = [value & 0x7f];
  let n = value >>> 7;
  while (n > 0) {
    bytes.unshift((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  return bytes;
}

function strBytes(s: string): number[] {
  return Array.from(s).map((c) => c.charCodeAt(0) & 0xff);
}

function u16(n: number): number[] {
  return [(n >> 8) & 0xff, n & 0xff];
}

function u32(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function trackChunk(events: number[]): number[] {
  return [...strBytes("MTrk"), ...u32(events.length), ...events];
}

type MidiEvt = { tick: number; bytes: number[]; order: number };

function noteTrack(
  name: string,
  notes: MidiNote[],
  program: number,
  channel: number,
  toTick: (sec: number) => number,
): number[] {
  const nm = strBytes(name);
  const evts: MidiEvt[] = [
    { tick: 0, bytes: [0xff, 0x03, nm.length, ...nm], order: 0 },
    { tick: 0, bytes: [0xc0 | (channel & 0x0f), program], order: 1 },
  ];
  let seq = 2;
  const onStatus = 0x90 | (channel & 0x0f);
  const offStatus = 0x80 | (channel & 0x0f);
  for (const n of notes) {
    const on = toTick(n.time);
    const off = toTick(n.time + Math.max(0.05, n.duration));
    const vel = Math.max(1, Math.min(127, Math.round(n.velocity * 127)));
    evts.push({ tick: on, bytes: [onStatus, n.midi & 0x7f, vel], order: seq++ });
    evts.push({ tick: off, bytes: [offStatus, n.midi & 0x7f, 0x40], order: seq++ });
  }
  evts.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const noteBytes: number[] = [];
  let last = 0;
  for (const e of evts) {
    noteBytes.push(...vlq(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  noteBytes.push(...vlq(0), 0xff, 0x2f, 0x00);
  return noteBytes;
}

export function buildMidi(
  result: ExtractResult,
  instrumentId: string,
  includeMelody = false,
): Uint8Array {
  const bpm = result.bpm || 120;
  const tempo = Math.round(60000000 / bpm);
  const program = PROGRAMS[instrumentId] ?? 0;
  const ticksPerSec = (bpm / 60) * PPQ;
  const toTick = (sec: number) => Math.max(0, Math.round(sec * ticksPerSec));

  const keyIdx = SHARPS.indexOf(((result.keyRoot % 12) + 12) % 12);
  const sf = keyIdx <= 6 ? keyIdx : keyIdx - 12;
  const mi = result.keyScale === "minor" ? 1 : 0;

  const meta: number[] = [
    ...vlq(0), 0xff, 0x51, 0x03, (tempo >> 16) & 0xff, (tempo >> 8) & 0xff, tempo & 0xff,
    ...vlq(0), 0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08,
    ...vlq(0), 0xff, 0x59, 0x02, sf & 0xff, mi,
    ...vlq(0), 0xff, 0x2f, 0x00,
  ];

  const chordTrack = noteTrack("Chord bed", result.notes, program, 0, toTick);
  const melody = includeMelody ? (result.melodyNotes ?? []) : [];
  const tracks = [trackChunk(meta), trackChunk(chordTrack)];
  if (melody.length) {
    tracks.push(trackChunk(noteTrack("Melody", melody, program, 1, toTick)));
  }

  const bytes = [
    ...strBytes("MThd"),
    ...u32(6),
    ...u16(1),
    ...u16(tracks.length),
    ...u16(PPQ),
    ...tracks.flat(),
  ];
  return Uint8Array.from(bytes);
}

export function midiToBlob(data: Uint8Array): Blob {
  const copy = new ArrayBuffer(data.byteLength);
  new Uint8Array(copy).set(data);
  return new Blob([copy], { type: "audio/midi" });
}
