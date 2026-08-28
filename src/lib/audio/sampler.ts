import type { MidiNote } from "./types";
import { FALLBACK_INSTRUMENT, INSTRUMENTS, instrumentById, sampleDir } from "./instruments";

const NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"] as const;
const MIDI_MIN = 33;
const MIDI_MAX = 84;

type Pcm = { sampleRate: number; channels: Float32Array[] };

const pcmBank = new Map<string, Pcm>();
const pcmJobs = new Map<string, Promise<Pcm | null>>();
const rawBank = new Map<string, ArrayBuffer>();
const noteSets = new Map<string, Set<string>>();
const bufferCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
let activeId = FALLBACK_INSTRUMENT;
let preloadPromise: Promise<void> | null = null;

export type SoundfontPreload = {
  loaded: number;
  total: number;
  label: string;
  ready: boolean;
};

let preloadState: SoundfontPreload = {
  loaded: 0,
  total: 0,
  label: "FluidR3 GM",
  ready: false,
};
const preloadListeners = new Set<(s: SoundfontPreload) => void>();

export function getSoundfontPreload(): SoundfontPreload {
  return preloadState;
}

export function subscribeSoundfontPreload(fn: (s: SoundfontPreload) => void): () => void {
  preloadListeners.add(fn);
  fn(preloadState);
  return () => {
    preloadListeners.delete(fn);
  };
}

function emitPreload(partial: Partial<SoundfontPreload>) {
  preloadState = { ...preloadState, ...partial };
  for (const fn of preloadListeners) fn(preloadState);
}

function decoder(): OfflineAudioContext {
  return new OfflineAudioContext(1, 1, 44100);
}

export function midiToNoteName(midi: number): string {
  const m = Math.round(midi);
  return `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

function pcmKey(id: string, name: string): string {
  return `${id}:${name}`;
}

export function sanitizeNotes(notes: MidiNote[]): MidiNote[] {
  const out: MidiNote[] = [];
  for (const n of notes) {
    if (!n) continue;
    const midi = Math.round(Number(n.midi));
    const time = Number(n.time);
    const duration = Number(n.duration);
    const velocity = Number(n.velocity);
    if (!Number.isFinite(midi) || midi < 0 || midi > 127) continue;
    if (!Number.isFinite(time) || time < 0) continue;
    if (!Number.isFinite(duration) || duration <= 0 || duration > 30) continue;
    if (!Number.isFinite(velocity)) continue;
    out.push({
      midi: Math.max(MIDI_MIN, Math.min(MIDI_MAX, midi)),
      time,
      duration: Math.max(0.05, Math.min(16, duration)),
      velocity: Math.max(0.05, Math.min(1, velocity)),
    });
  }
  return out;
}

async function notesFor(id: string): Promise<Set<string>> {
  const hit = noteSets.get(id);
  if (hit) return hit;
  try {
    const res = await fetch(`${sampleDir(id)}/notes.json`);
    const names = (await res.json()) as string[];
    const set = new Set(names);
    noteSets.set(id, set);
    return set;
  } catch {
    const empty = new Set<string>();
    noteSets.set(id, empty);
    return empty;
  }
}

function nearestName(names: Set<string>, midi: number): { name: string; sampleMidi: number } | null {
  const exact = midiToNoteName(midi);
  if (names.has(exact)) return { name: exact, sampleMidi: Math.round(midi) };
  for (let d = 1; d <= 12; d++) {
    for (const sign of [1, -1] as const) {
      const m = Math.round(midi) + sign * d;
      const n = midiToNoteName(m);
      if (names.has(n)) return { name: n, sampleMidi: m };
    }
  }
  return null;
}

async function fetchRaw(id: string, name: string): Promise<ArrayBuffer | null> {
  const key = pcmKey(id, name);
  const cached = rawBank.get(key);
  if (cached) return cached;
  try {
    const res = await fetch(`${sampleDir(id)}/${name}.mp3`);
    if (!res.ok) return null;
    const raw = await res.arrayBuffer();
    rawBank.set(key, raw);
    return raw;
  } catch {
    return null;
  }
}

async function decodeToPcm(decodeCtx: BaseAudioContext | null, id: string, name: string): Promise<Pcm | null> {
  const key = pcmKey(id, name);
  const hit = pcmBank.get(key);
  if (hit) return hit;
  const pending = pcmJobs.get(key);
  if (pending) return pending;
  const job = (async () => {
    try {
      const raw = await fetchRaw(id, name);
      if (!raw) return null;
      const ctx = decodeCtx ?? decoder();
      const audio = await ctx.decodeAudioData(raw.slice(0));
      const channels: Float32Array[] = [];
      for (let c = 0; c < audio.numberOfChannels; c++) {
        const src = audio.getChannelData(c);
        const copy = new Float32Array(src.length);
        copy.set(src);
        channels.push(copy);
      }
      if (!channels[0]?.length || !audio.sampleRate) return null;
      const pcm: Pcm = { sampleRate: audio.sampleRate, channels };
      pcmBank.set(key, pcm);
      rawBank.delete(key);
      return pcm;
    } catch {
      return null;
    } finally {
      pcmJobs.delete(key);
    }
  })();
  pcmJobs.set(key, job);
  return job;
}

async function mapPool<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const item = items[i++]!;
      await fn(item);
    }
  });
  await Promise.all(workers);
}

export async function preloadInstrument(id: string, onNote?: () => void): Promise<boolean> {
  const names = [...(await notesFor(id))];
  if (!names.length) return false;
  await mapPool(names, 6, async (name) => {
    await decodeToPcm(null, id, name);
    onNote?.();
  });
  const ok = names.filter((n) => pcmBank.has(pcmKey(id, n))).length;
  if (ok >= Math.ceil(names.length * 0.5)) {
    activeId = id;
    return true;
  }
  return false;
}

export function startSoundfontPreload(priorityId = FALLBACK_INSTRUMENT): Promise<void> {
  if (preloadPromise) return preloadPromise;
  preloadPromise = (async () => {
    const order = [
      instrumentById(priorityId).id,
      ...INSTRUMENTS.map((i) => i.id).filter((id) => id !== instrumentById(priorityId).id),
    ];
    let total = 0;
    const lists: { id: string; names: string[] }[] = [];
    for (const id of order) {
      const names = [...(await notesFor(id))];
      lists.push({ id, names });
      total += names.length;
    }
    emitPreload({ loaded: 0, total, label: instrumentById(order[0]!).label, ready: false });
    let loaded = 0;
    for (const { id, names } of lists) {
      emitPreload({ label: instrumentById(id).label, loaded, total, ready: false });
      await mapPool(names, 6, async (name) => {
        await decodeToPcm(null, id, name);
        loaded += 1;
        emitPreload({ loaded, total, label: instrumentById(id).label, ready: false });
      });
      if (names.filter((n) => pcmBank.has(pcmKey(id, n))).length >= names.length * 0.5) {
        activeId = id;
      }
    }
    emitPreload({ loaded, total, label: "FluidR3 GM", ready: true });
  })().catch(() => {
    emitPreload({ ready: false, label: "FluidR3 GM" });
  });
  return preloadPromise;
}

function materialize(ctx: BaseAudioContext, key: string, pcm: Pcm): AudioBuffer | null {
  let map = bufferCache.get(ctx);
  if (!map) {
    map = new Map();
    bufferCache.set(ctx, map);
  }
  const hit = map.get(key);
  if (hit) return hit;
  try {
    const nch = pcm.channels.length;
    const len = pcm.channels[0]!.length;
    if (!nch || !len || !pcm.sampleRate) return null;
    const buf = ctx.createBuffer(nch, len, pcm.sampleRate);
    for (let c = 0; c < nch; c++) {
      buf.getChannelData(c).set(pcm.channels[c]!);
    }
    map.set(key, buf);
    return buf;
  } catch {
    return null;
  }
}

async function loadFrom(
  decodeCtx: AudioContext,
  id: string,
  midis: number[],
): Promise<boolean> {
  const names = await notesFor(id);
  if (names.size === 0) return false;
  const unique = [...new Set(midis.map((m) => Math.round(m)).filter((m) => Number.isFinite(m)))];
  if (!unique.length) return false;
  const results = await Promise.all(
    unique.map(async (midi) => {
      const near = nearestName(names, midi);
      if (!near) return false;
      return (await decodeToPcm(decodeCtx, id, near.name)) !== null;
    }),
  );
  const ok = results.filter(Boolean).length;
  return ok >= Math.max(1, Math.ceil(unique.length * 0.5));
}

export async function loadInstrumentNotes(
  decodeCtx: AudioContext,
  instrumentId: string,
  midis: number[],
): Promise<boolean> {
  if (decodeCtx.state === "suspended") await decodeCtx.resume();
  const id = instrumentById(instrumentId).id;
  if (await loadFrom(decodeCtx, id, midis)) {
    activeId = id;
    return true;
  }
  if (id !== FALLBACK_INSTRUMENT && (await loadFrom(decodeCtx, FALLBACK_INSTRUMENT, midis))) {
    activeId = FALLBACK_INSTRUMENT;
    return true;
  }
  return false;
}

function bankFor(instrumentId: string, notes: MidiNote[]): string {
  const requested = instrumentById(instrumentId).id;
  const namesRequested = noteSets.get(requested);
  if (
    namesRequested &&
    notes.some((n) => {
      const near = nearestName(namesRequested, n.midi);
      return near ? pcmBank.has(pcmKey(requested, near.name)) : false;
    })
  ) {
    return requested;
  }
  return activeId;
}

export function scheduleSamples(
  ctx: BaseAudioContext,
  dest: AudioNode,
  rawNotes: MidiNote[],
  origin: number,
  fromTime: number,
  instrumentId = activeId,
): Array<() => void> {
  const notes = sanitizeNotes(rawNotes);
  const bankId = bankFor(instrumentId, notes);
  const names = noteSets.get(bankId) ?? new Set<string>();
  const sustain = instrumentById(bankId).sustain;
  const stops: Array<() => void> = [];
  const now = typeof (ctx as AudioContext).currentTime === "number" ? (ctx as AudioContext).currentTime : 0;

  for (const n of notes) {
    if (n.time + n.duration < fromTime - 0.02) continue;
    const near = nearestName(names, n.midi);
    if (!near) continue;
    const key = pcmKey(bankId, near.name);
    const pcm = pcmBank.get(key);
    if (!pcm) continue;
    const buf = materialize(ctx, key, pcm);
    if (!buf) continue;

    const when = origin + Math.max(0, n.time - fromTime);
    const startAt = when < now + 0.01 ? now + 0.02 : when;
    const alreadyElapsed = Math.max(0, now - (origin + (n.time - fromTime)));
    const dur = Math.max(0.12, n.duration - alreadyElapsed);
    if (dur < 0.05) continue;

    try {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      if (n.midi !== near.sampleMidi) {
        src.playbackRate.value = 2 ** ((n.midi - near.sampleMidi) / 12);
      }
      if (sustain && buf.duration > 0.35) {
        const ls = Math.min(0.08, buf.duration * 0.1);
        const le = Math.min(buf.duration - 0.02, Math.max(ls + 0.15, buf.duration * 0.8));
        if (le > ls) {
          src.loop = true;
          src.loopStart = ls;
          src.loopEnd = le;
        }
      }
      const g = ctx.createGain();
      const peak = 0.88 * Math.max(0.3, Math.min(1, n.velocity));
      g.gain.value = peak;
      try {
        g.gain.setValueAtTime(peak, startAt);
        g.gain.setValueAtTime(peak, startAt + Math.max(0.05, dur - 0.12));
        g.gain.linearRampToValueAtTime(0.0001, startAt + dur);
      } catch {
        g.gain.value = peak;
      }
      src.connect(g);
      g.connect(dest);
      try {
        src.start(startAt);
      } catch {
        src.start();
      }
      try {
        src.stop(startAt + dur + 0.08);
      } catch {
        /* let the envelope end the voice */
      }
      stops.push(() => {
        try {
          const t = (ctx as AudioContext).currentTime ?? startAt;
          g.gain.cancelScheduledValues(t);
          g.gain.value = 0;
          src.stop(t);
        } catch {
          /* already stopped */
        }
      });
    } catch {
      /* skip a bad voice */
    }
  }
  return stops;
}

let htmlUnlock: HTMLAudioElement | null = null;

function voiceHost(): HTMLElement {
  let host = document.getElementById("chordbed-voices");
  if (!host) {
    host = document.createElement("div");
    host.id = "chordbed-voices";
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = "position:absolute;left:0;bottom:0;width:0;height:0;overflow:hidden;";
    document.body.appendChild(host);
  }
  return host;
}

export function unlockHtmlAudio() {
  try {
    const src = `${sampleDir(FALLBACK_INSTRUMENT)}/C4.mp3`;
    if (!htmlUnlock) {
      htmlUnlock = new Audio(src);
      htmlUnlock.preload = "auto";
      htmlUnlock.crossOrigin = "anonymous";
      htmlUnlock.setAttribute("playsinline", "");
      htmlUnlock.setAttribute("webkit-playsinline", "");
      voiceHost().appendChild(htmlUnlock);
    }
    htmlUnlock.muted = false;
    htmlUnlock.volume = 0.001;
    const p = htmlUnlock.play();
    if (p) {
      p.then(() => {
        try {
          htmlUnlock?.pause();
          if (htmlUnlock) htmlUnlock.currentTime = 0;
        } catch {
          /* ignore */
        }
      }).catch(() => {});
    }
  } catch {
    /* play() will retry */
  }
}

export function scheduleHtmlSamples(
  rawNotes: MidiNote[],
  fromTime: number,
  instrumentId: string,
): Array<() => void> {
  const notes = sanitizeNotes(rawNotes);
  let bankId = instrumentById(instrumentId).id;
  let names = noteSets.get(bankId);
  if (!names || names.size === 0) {
    bankId = FALLBACK_INSTRUMENT;
    names = noteSets.get(bankId) ?? new Set<string>();
  }
  const sustain = instrumentById(bankId).sustain;
  const timers: number[] = [];
  const live: HTMLAudioElement[] = [];
  const host = voiceHost();

  const stopLive = () => {
    for (const el of live) {
      try {
        el.pause();
        el.remove();
      } catch {
        /* ignore */
      }
    }
    live.length = 0;
  };

  const startChord = (chordNotes: MidiNote[]) => {
    stopLive();
    for (const n of chordNotes) {
      const near =
        names && names.size
          ? nearestName(names, n.midi)
          : { name: midiToNoteName(n.midi), sampleMidi: Math.round(n.midi) };
      if (!near) continue;
      const el = new Audio();
      el.preload = "auto";
      el.crossOrigin = "anonymous";
      el.setAttribute("playsinline", "");
      el.setAttribute("webkit-playsinline", "");
      el.src = `${sampleDir(bankId)}/${near.name}.mp3`;
      if (n.midi !== near.sampleMidi) {
        try {
          el.playbackRate = Math.max(0.5, Math.min(2, 2 ** ((n.midi - near.sampleMidi) / 12)));
        } catch {
          /* keep 1 */
        }
      }
      el.muted = false;
      el.volume = Math.max(0.16, Math.min(0.55, n.velocity * 0.5));
      if (sustain) el.loop = true;
      host.appendChild(el);
      const play = el.play();
      if (play) play.catch(() => {});
      live.push(el);
    }
  };

  const groups = new Map<number, MidiNote[]>();
  for (const n of notes) {
    if (n.time + n.duration < fromTime - 0.02) continue;
    const key = Math.round(n.time * 8) / 8;
    const arr = groups.get(key) ?? [];
    arr.push(n);
    groups.set(key, arr);
  }
  const starts = [...groups.keys()].sort((a, b) => a - b);
  for (let i = 0; i < starts.length; i++) {
    const t = starts[i]!;
    const chordNotes = groups.get(t)!;
    const nextT =
      i + 1 < starts.length
        ? starts[i + 1]!
        : t + Math.max(...chordNotes.map((n) => n.duration));
    const delay = Math.max(0, (t - fromTime) * 1000);
    const hold = Math.max(160, (nextT - t) * 1000 - 50);
    const fire = () => {
      startChord(chordNotes);
      timers.push(window.setTimeout(stopLive, hold));
    };
    if (delay < 25) fire();
    else timers.push(window.setTimeout(fire, delay));
  }

  return [
    () => {
      for (const t of timers) window.clearTimeout(t);
      stopLive();
    },
  ];
}

export function peakAmplitude(buffer: AudioBuffer): number {
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    const step = Math.max(1, Math.floor(data.length / 48000));
    for (let i = 0; i < data.length; i += step) {
      const a = Math.abs(data[i]!);
      if (a > peak) peak = a;
    }
  }
  return peak;
}
