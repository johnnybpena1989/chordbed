import { create } from "zustand";
import type { ExtractResult, Voicing } from "@/lib/audio/types";
import { chordsToNotes } from "@/lib/audio/chords";
import { extractChordBed } from "@/lib/audio/detect";
import { generateDemoBuffer } from "@/lib/audio/demo";
import { buildMidi } from "@/lib/audio/midi-file";
import { INSTRUMENTS } from "@/lib/audio/instruments";

export type Status = "idle" | "working" | "ready" | "error";

const SAMPLE_URL = "/samples/studio-loop.wav";
const MAX_FILE_BYTES = 80 * 1024 * 1024;

type AppState = {
  status: Status;
  progress: number;
  progressLabel: string;
  error: string | null;
  fileName: string | null;
  sourceDuration: number;
  sourceBuffer: AudioBuffer | null;
  sourceBlob: Blob | null;
  result: ExtractResult | null;
  midiBytes: Uint8Array | null;
  instrumentId: string;
  voicing: Voicing;
  isPlaying: boolean;
  currentTime: number;
  usedSoundfont: boolean;
  bounceStatus: string | null;
  melodyOn: boolean;
  setInstrument: (id: string) => void;
  setVoicing: (v: Voicing) => void;
  setMelodyOn: (v: boolean) => void;
  setPlaying: (v: boolean) => void;
  setCurrentTime: (t: number) => void;
  setUsedSoundfont: (v: boolean) => void;
  setBounceStatus: (s: string | null) => void;
  analyzeBuffer: (buffer: AudioBuffer, name: string) => Promise<void>;
  analyzeFile: (file: File) => Promise<void>;
  runDemo: () => Promise<void>;
  reset: () => void;
};

async function decodeFile(file: File): Promise<AudioBuffer> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error("That file is over 80 MB. Try a shorter clip.");
  }
  if (file.size < 256) {
    throw new Error("That file is empty or too small to be audio.");
  }
  const raw = await file.arrayBuffer();
  const offline = new OfflineAudioContext(1, 128, 44100);
  return offline.decodeAudioData(raw.slice(0));
}

export const useAppStore = create<AppState>((set, get) => ({
  status: "idle",
  progress: 0,
  progressLabel: "",
  error: null,
  fileName: null,
  sourceDuration: 0,
  sourceBuffer: null,
  sourceBlob: null,
  result: null,
  midiBytes: null,
  instrumentId: INSTRUMENTS[0]!.id,
  voicing: "close",
  isPlaying: false,
  currentTime: 0,
  usedSoundfont: false,
  bounceStatus: null,
  melodyOn: false,

  setInstrument: (id) => {
    set({ instrumentId: id });
    const { result, melodyOn } = get();
    if (result) {
      set({ midiBytes: buildMidi(result, id, melodyOn) });
    }
  },
  setVoicing: (v) => {
    const { result, instrumentId, melodyOn } = get();
    set({ voicing: v });
    if (!result) return;
    const notes = chordsToNotes(result.chords, v);
    const next = { ...result, notes };
    set({ result: next, midiBytes: buildMidi(next, instrumentId, melodyOn), currentTime: 0 });
  },
  setMelodyOn: (v) => {
    const { result, instrumentId } = get();
    set({ melodyOn: v });
    if (result) set({ midiBytes: buildMidi(result, instrumentId, v) });
  },
  setPlaying: (v) => set({ isPlaying: v }),
  setCurrentTime: (t) => set({ currentTime: t }),
  setUsedSoundfont: (v) => set({ usedSoundfont: v }),
  setBounceStatus: (s) => set({ bounceStatus: s }),

  analyzeBuffer: async (buffer, name) => {
    set({
      status: "working",
      progress: 0.02,
      progressLabel: "Preparing audio",
      error: null,
      fileName: name,
      sourceDuration: buffer.duration,
      sourceBuffer: buffer,
      sourceBlob: get().sourceBlob,
      result: null,
      midiBytes: null,
      isPlaying: false,
      currentTime: 0,
    });
    try {
      const result = await extractChordBed(buffer, get().voicing, (value, label) => {
        set({ progress: value, progressLabel: label });
      });
      if (result.chords.length === 0 || result.notes.length === 0) {
        throw new Error("No harmonic content found. Try a clearer mix or a longer clip.");
      }
      set({
        status: "ready",
        progress: 1,
        progressLabel: "Done",
        result,
        midiBytes: buildMidi(result, get().instrumentId, get().melodyOn),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not extract chords from that file.";
      set({ status: "error", error: message, progress: 0 });
    }
  },

  analyzeFile: async (file) => {
    set({
      status: "working",
      progress: 0.02,
      progressLabel: "Decoding file",
      error: null,
      fileName: file.name,
      result: null,
      midiBytes: null,
      sourceBuffer: null,
      sourceBlob: file,
      isPlaying: false,
      currentTime: 0,
    });
    try {
      const buffer = await decodeFile(file);
      await get().analyzeBuffer(buffer, file.name);
    } catch (err) {
      const message =
        err instanceof Error && err.message && !err.message.includes("decode")
          ? err.message
          : "That file could not be decoded. Try MP3, WAV, M4A, or AAC.";
      set({
        status: "error",
        error: message,
        progress: 0,
      });
    }
  },

  runDemo: async () => {
    set({
      status: "working",
      progress: 0.02,
      progressLabel: "Loading sample mix",
      error: null,
      isPlaying: false,
      currentTime: 0,
    });
    try {
      const res = await fetch(SAMPLE_URL);
      if (res.ok) {
        const blob = await res.blob();
        const file = new File([blob], "studio-loop.wav", { type: "audio/wav" });
        await get().analyzeFile(file);
        return;
      }
    } catch {
      /* fall through to in-browser render */
    }
    try {
      const buffer = await generateDemoBuffer();
      await get().analyzeBuffer(buffer, "studio-loop.wav");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Sample mix failed to load.";
      set({ status: "error", error: message, progress: 0 });
    }
  },

  reset: () =>
    set({
      status: "idle",
      progress: 0,
      progressLabel: "",
      error: null,
      fileName: null,
      sourceDuration: 0,
      sourceBuffer: null,
      sourceBlob: null,
      result: null,
      midiBytes: null,
      isPlaying: false,
      currentTime: 0,
      bounceStatus: null,
      melodyOn: false,
    }),
}));
