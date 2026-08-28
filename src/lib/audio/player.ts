import type { MidiNote } from "./types";
import { instrumentById } from "./instruments";
import { loadInstrumentNotes, peakAmplitude, sanitizeNotes, scheduleHtmlSamples, scheduleSamples, unlockHtmlAudio } from "./sampler";
import { scheduleSynth } from "./synth";

let audioCtx: AudioContext | null = null;
let master: GainNode | null = null;
let stops: Array<() => void> = [];
let playing = false;
let prefetching = false;
let prefetchKey = "";
let media: HTMLAudioElement | null = null;
let mediaUrl: string | null = null;
let wallOrigin = 0;
let wallFrom = 0;

function ensureContext(): AudioContext {
  if (!audioCtx) {
    try {
      audioCtx = new AudioContext({ latencyHint: "interactive" });
    } catch {
      audioCtx = new AudioContext();
    }
    master = audioCtx.createGain();
    master.gain.value = 1;
    master.connect(audioCtx.destination);
  }
  return audioCtx;
}

export async function getAudioContext(): Promise<AudioContext> {
  const ctx = ensureContext();
  if (ctx.state === "suspended" || ctx.state === "interrupted") {
    try {
      await ctx.resume();
    } catch {
      /* start() may still work */
    }
  }
  return ctx;
}

export function unlockAudio(): void {
  try {
    const ctx = ensureContext();
    if (ctx.state === "suspended" || ctx.state === "interrupted") void ctx.resume();
    const silent = ctx.createOscillator();
    const g = ctx.createGain();
    g.gain.value = 0.00008;
    silent.connect(g);
    g.connect(ctx.destination);
    silent.start();
    silent.stop(ctx.currentTime + 0.08);
  } catch {
    /* play will retry */
  }
  unlockHtmlAudio();
}

export function getMaster(): GainNode {
  if (!master || !audioCtx) throw new Error("Audio not ready");
  return master;
}

function stopMedia() {
  if (media) {
    try {
      media.pause();
      media.removeAttribute("src");
      media.load();
    } catch {
      /* ignore */
    }
    media = null;
  }
  if (mediaUrl) {
    URL.revokeObjectURL(mediaUrl);
    mediaUrl = null;
  }
}

export function stopPlayback() {
  playing = false;
  wallOrigin = 0;
  stopMedia();
  for (const s of stops) {
    try {
      s();
    } catch {
      /* ignore */
    }
  }
  stops = [];
}

export function isPlaying(): boolean {
  return playing;
}

export function getMediaElement(): HTMLAudioElement | null {
  return media;
}

export async function prefetchNotes(midis: number[], instrumentId?: string): Promise<void> {
  const id = instrumentId ?? "acoustic_grand_piano";
  const unique = [...new Set(midis.filter((m) => Number.isFinite(m)))].sort((a, b) => a - b);
  const key = `${id}:${unique.join(",")}`;
  if (prefetching && prefetchKey === key) return;
  prefetching = true;
  prefetchKey = key;
  try {
    const ctx = audioCtx ?? (typeof AudioContext !== "undefined" ? ensureContext() : null);
    if (!ctx) return;
    await loadInstrumentNotes(ctx, id, unique);
  } catch {
    /* play will retry */
  } finally {
    prefetching = false;
  }
}

export async function playNotes(
  notes: MidiNote[],
  instrumentId: string,
  fromTime: number,
): Promise<{ startedAt: number; context: AudioContext; usedSoundfont: boolean }> {
  unlockHtmlAudio();
  unlockAudio();
  stopPlayback();
  playing = true;
  const clean = sanitizeNotes(notes);
  wallFrom = fromTime;
  wallOrigin = performance.now();
  stops = scheduleHtmlSamples(clean, fromTime, instrumentId);
  const ctx = ensureContext();
  if (ctx.state === "suspended" || ctx.state === "interrupted") void ctx.resume();
  return { startedAt: ctx.currentTime, context: ctx, usedSoundfont: true };
}

function cloneToContext(ctx: AudioContext, src: AudioBuffer): AudioBuffer {
  const dst = ctx.createBuffer(src.numberOfChannels, src.length, src.sampleRate);
  for (let c = 0; c < src.numberOfChannels; c++) {
    dst.getChannelData(c).set(src.getChannelData(c));
  }
  return dst;
}

export async function playSourceBuffer(
  buffer: AudioBuffer,
  fromTime: number,
): Promise<{ startedAt: number; context: AudioContext }> {
  const ctx = await getAudioContext();
  stopPlayback();
  playing = true;
  const src = ctx.createBufferSource();
  try {
    src.buffer = cloneToContext(ctx, buffer);
  } catch {
    src.buffer = buffer;
  }
  const gain = ctx.createGain();
  gain.gain.value = 1;
  src.connect(gain);
  gain.connect(getMaster());
  const offset = Math.max(0, Math.min(Math.max(0, buffer.duration - 0.02), fromTime));
  const origin = ctx.currentTime + 0.02;
  src.start(origin, offset);
  stops.push(() => {
    try {
      src.stop();
    } catch {
      /* already stopped */
    }
  });
  return { startedAt: origin, context: ctx };
}

export async function playOriginal(
  blob: Blob,
  fromTime: number,
): Promise<{ startedAt: number; context: AudioContext; media: HTMLAudioElement }> {
  const ctx = await getAudioContext();
  stopPlayback();
  playing = true;
  const url = URL.createObjectURL(blob);
  mediaUrl = url;
  const el = new Audio();
  el.preload = "auto";
  el.src = url;
  el.volume = 1;
  try {
    el.currentTime = Math.max(0, fromTime);
  } catch {
    /* set after loadedmetadata */
    el.addEventListener(
      "loadedmetadata",
      () => {
        try {
          el.currentTime = Math.max(0, fromTime);
        } catch {
          /* ignore */
        }
      },
      { once: true },
    );
  }
  media = el;
  try {
    await el.play();
  } catch {
    /* try again after a tick */
    await new Promise((r) => setTimeout(r, 40));
    await el.play();
  }
  stops.push(() => stopMedia());
  return { startedAt: ctx.currentTime, context: ctx, media: el };
}

export function readPlaybackTime(fromTime: number, origin: number, ctx: AudioContext | null): number {
  if (media && !media.paused && Number.isFinite(media.currentTime)) return media.currentTime;
  if (wallOrigin) return wallFrom + (performance.now() - wallOrigin) / 1000;
  if (ctx) return fromTime + Math.max(0, ctx.currentTime - origin);
  return fromTime;
}

async function renderOffline(
  notes: MidiNote[],
  duration: number,
  instrumentId: string | null,
): Promise<AudioBuffer> {
  const tail = 1.8;
  const total = Math.max(0.5, duration + tail);
  const sr = 44100;
  const offline = new OfflineAudioContext(2, Math.ceil(total * sr), sr);
  const gain = offline.createGain();
  gain.gain.value = 1;
  gain.connect(offline.destination);
  if (instrumentId) {
    scheduleSamples(offline, gain, notes, 0, 0, instrumentId);
  } else {
    scheduleSynth(offline, gain, notes, 0, 0);
  }
  return offline.startRendering();
}

export async function bounceNotes(
  notes: MidiNote[],
  instrumentId: string,
  duration: number,
  format: "wav" | "mp3",
  onStatus?: (label: string) => void,
): Promise<Blob> {
  const live = await getAudioContext();
  const def = instrumentById(instrumentId);
  const clean = sanitizeNotes(notes);
  onStatus?.(`Loading FluidR3 ${def.label.toLowerCase()}`);
  let ready = false;
  try {
    ready = await loadInstrumentNotes(live, instrumentId, clean.map((n) => n.midi));
  } catch {
    ready = false;
  }

  onStatus?.("Bouncing chord bed");
  let buffer = await renderOffline(clean, duration, ready ? instrumentId : null);
  if (peakAmplitude(buffer) < 0.01) {
    onStatus?.("Rendering fallback piano");
    buffer = await renderOffline(clean, duration, null);
  }
  if (peakAmplitude(buffer) < 0.01) {
    throw new Error("Bounce produced silence — try Play first, then export again.");
  }

  onStatus?.(format === "mp3" ? "Encoding MP3" : "Encoding WAV");
  const { encodeMp3, encodeWav16 } = await import("./encode");
  return format === "mp3" ? encodeMp3(buffer) : encodeWav16(buffer);
}
