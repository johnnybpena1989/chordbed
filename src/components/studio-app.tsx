import { useCallback, useEffect, useRef, useState } from "react";
import {
  Download,
  Pause,
  Play,
  Square,
  Upload,
  AudioLines,
  RotateCcw,
  Music2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Slider } from "@/components/ui/slider";
import { PianoRoll } from "@/components/piano-roll";
import { useAppStore } from "@/lib/store";
import { INSTRUMENTS, instrumentById } from "@/lib/audio/instruments";
import { bounceNotes, playNotes, playOriginal, playSourceBuffer, readPlaybackTime, stopPlayback, unlockAudio } from "@/lib/audio/player";
import { startSoundfontPreload, subscribeSoundfontPreload, type SoundfontPreload } from "@/lib/audio/sampler";
import { midiToBlob } from "@/lib/audio/midi-file";
import { downloadBlob, formatTime, slugify, cn } from "@/lib/utils";
import type { ChordEvent, Voicing } from "@/lib/audio/types";

const ACCEPT = "audio/*,.mp3,.wav,.m4a,.aac,.ogg,.flac,.aiff,.aif,.webm";

export function StudioApp() {
  const fileRef = useRef<HTMLInputElement>(null);
  const rafRef = useRef<number>(0);
  const playOrigin = useRef(0);
  const playOffset = useRef(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const listenModeRef = useRef<"bed" | "source">("bed");

  const [listenMode, setListenMode] = useState<"bed" | "source">("bed");
  const [soundfontNote, setSoundfontNote] = useState("Loading FluidR3 GM…");
  const [preload, setPreload] = useState<SoundfontPreload>({
    loaded: 0,
    total: 0,
    label: "FluidR3 GM",
    ready: false,
  });

  const status = useAppStore((s) => s.status);
  const progress = useAppStore((s) => s.progress);
  const progressLabel = useAppStore((s) => s.progressLabel);
  const error = useAppStore((s) => s.error);
  const fileName = useAppStore((s) => s.fileName);
  const result = useAppStore((s) => s.result);
  const midiBytes = useAppStore((s) => s.midiBytes);
  const instrumentId = useAppStore((s) => s.instrumentId);
  const voicing = useAppStore((s) => s.voicing);
  const isPlaying = useAppStore((s) => s.isPlaying);
  const currentTime = useAppStore((s) => s.currentTime);
  const bounceStatus = useAppStore((s) => s.bounceStatus);
  const sourceBuffer = useAppStore((s) => s.sourceBuffer);
  const sourceBlob = useAppStore((s) => s.sourceBlob);
  const melodyOn = useAppStore((s) => s.melodyOn);
  const setInstrument = useAppStore((s) => s.setInstrument);
  const setVoicing = useAppStore((s) => s.setVoicing);
  const setMelodyOn = useAppStore((s) => s.setMelodyOn);
  const setPlaying = useAppStore((s) => s.setPlaying);
  const setCurrentTime = useAppStore((s) => s.setCurrentTime);
  const setBounceStatus = useAppStore((s) => s.setBounceStatus);
  const analyzeFile = useAppStore((s) => s.analyzeFile);
  const runDemo = useAppStore((s) => s.runDemo);
  const reset = useAppStore((s) => s.reset);

  const duration = result?.duration ?? 0;

  const stopClock = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
  }, []);

  const stopAll = useCallback(() => {
    stopPlayback();
    stopClock();
    setPlaying(false);
  }, [setPlaying, stopClock]);

  const tick = useCallback(() => {
    const ctx = audioCtxRef.current;
    const t = readPlaybackTime(playOffset.current, playOrigin.current, ctx);
    const dur = useAppStore.getState().result?.duration ?? 0;
    if (t >= dur - 0.02) {
      stopPlayback();
      stopClock();
      setPlaying(false);
      setCurrentTime(dur);
      return;
    }
    setCurrentTime(t);
    rafRef.current = requestAnimationFrame(tick);
  }, [setCurrentTime, setPlaying, stopClock]);

  const startFrom = useCallback(
    async (from: number) => {
      const res = useAppStore.getState().result;
      const inst = useAppStore.getState().instrumentId;
      const source = useAppStore.getState().sourceBuffer;
      const blob = useAppStore.getState().sourceBlob;
      if (!res) return;
      unlockAudio();
      try {
        if (listenModeRef.current === "source" && (blob || source)) {
          setSoundfontNote("Original mix");
          if (blob) {
            const { startedAt, context } = await playOriginal(blob, from);
            audioCtxRef.current = context;
            playOrigin.current = startedAt;
            playOffset.current = from;
          } else if (source) {
            const { startedAt, context } = await playSourceBuffer(source, from);
            audioCtxRef.current = context;
            playOrigin.current = startedAt;
            playOffset.current = from;
          }
          setPlaying(true);
          stopClock();
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        setSoundfontNote("Loading FluidR3 soundfont…");
        const melody = useAppStore.getState().melodyOn ? (res.melodyNotes ?? []) : [];
        const voices = melody.length ? [...res.notes, ...melody] : res.notes;
        const { startedAt, context, usedSoundfont } = await playNotes(voices, inst, from);
        audioCtxRef.current = context;
        playOrigin.current = startedAt;
        playOffset.current = from;
        setPlaying(true);
        setSoundfontNote(
          usedSoundfont
            ? `FluidR3 ${instrumentById(inst).label}`
            : "Built-in piano (samples unavailable)",
        );
        stopClock();
        rafRef.current = requestAnimationFrame(tick);
      } catch (err) {
        console.error(err);
        stopPlayback();
        stopClock();
        setPlaying(false);
        setSoundfontNote("Playback failed — try again");
      }
    },
    [setPlaying, stopClock, tick],
  );

  const togglePlay = useCallback(async () => {
    if (!result) return;
    if (isPlaying) {
      stopPlayback();
      stopClock();
      setPlaying(false);
      return;
    }
    const from = currentTime >= duration - 0.05 ? 0 : currentTime;
    await startFrom(from);
  }, [result, isPlaying, currentTime, duration, startFrom, setPlaying, stopClock]);

  const seek = useCallback(
    async (t: number) => {
      setCurrentTime(t);
      if (useAppStore.getState().isPlaying) {
        stopPlayback();
        await startFrom(t);
      }
    },
    [setCurrentTime, startFrom],
  );

  useEffect(() => {
    return () => {
      stopPlayback();
      stopClock();
    };
  }, [stopClock]);

  useEffect(() => {
    const unsub = subscribeSoundfontPreload((s) => {
      setPreload(s);
      if (s.ready) setSoundfontNote(`FluidR3 ${s.label} ready`);
      else if (s.total) setSoundfontNote(`Loading FluidR3 ${s.label}… ${s.loaded}/${s.total}`);
      else setSoundfontNote("Loading FluidR3 GM…");
    });
    void startSoundfontPreload();
    return unsub;
  }, []);

  useEffect(() => {
    if (preload.ready) setSoundfontNote(`FluidR3 ${instrumentById(instrumentId).label} ready`);
  }, [instrumentId, preload.ready]);

  const onFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    stopAll();
    setListenMode("bed");
    listenModeRef.current = "bed";
    void analyzeFile(file);
  };

  const exportMidi = () => {
    if (!midiBytes) return;
    downloadBlob(midiToBlob(midiBytes), `${slugify(fileName ?? "chordbed")}-chords.mid`);
  };

  const exportAudio = async (format: "wav" | "mp3") => {
    if (!result) return;
    setBounceStatus(format === "mp3" ? "Bouncing MP3" : "Bouncing WAV");
    try {
      const blob = await bounceNotes(
        melodyOn && result.melodyNotes?.length
          ? [...result.notes, ...result.melodyNotes]
          : result.notes,
        instrumentId,
        result.duration,
        format,
        (label) => setBounceStatus(label),
      );
      downloadBlob(blob, `${slugify(fileName ?? "chordbed")}-chords.${format}`);
      const kb = Math.max(1, Math.round(blob.size / 1024));
      setBounceStatus(`${format.toUpperCase()} ready · ${kb} KB`);
      window.setTimeout(() => {
        if (useAppStore.getState().bounceStatus?.includes("ready")) {
          setBounceStatus(null);
        }
      }, 2800);
    } catch (err) {
      console.error(err);
      setBounceStatus("Bounce failed");
      window.setTimeout(() => setBounceStatus(null), 2400);
    }
  };

  const ready = status === "ready" && result;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background text-foreground">
      <header className="flex shrink-0 items-center justify-between gap-3 px-4 pb-3 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6">
        <div className="min-w-0">
          <p className="font-display text-xl italic tracking-tight sm:text-2xl">Chordbed</p>
          <p className="hidden text-xs text-muted sm:block">Strip a song to its chord bed. MIDI in, melody out.</p>
        </div>
        <select
          id="instrument"
          className="hidden h-11 max-w-[11rem] rounded-md bg-card-2 px-3 text-sm shadow-[0_0_0_1px_rgba(255,255,255,0.06)] sm:block"
          value={instrumentId}
          aria-label="Soundfont"
          onChange={(e) => {
            stopAll();
            setInstrument(e.target.value);
          }}
        >
          {INSTRUMENTS.map((i) => (
            <option key={i.id} value={i.id}>
              {i.label}
            </option>
          ))}
        </select>
      </header>

      <input
        ref={fileRef}
        type="file"
        accept={ACCEPT}
        hidden
        aria-hidden
        onChange={(e) => onFiles(e.target.files)}
      />

      <main className="flex min-h-0 flex-1 flex-col gap-3 px-4 sm:px-6">
        {!ready && (
          <section className="relative flex flex-1 flex-col items-center justify-center overflow-hidden rounded-2xl bg-card px-6 text-center shadow-[0_0_0_1px_rgba(255,255,255,0.08)]">
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(110,168,160,0.12),transparent_55%)]" />
            <div className="relative max-w-md">
              <AudioLines className="mx-auto mb-4 size-8 text-primary" />
              <h1 className="font-display text-3xl italic tracking-tight sm:text-4xl">
                Drop in a track. Keep the harmony.
              </h1>
              <p className="mt-3 text-sm text-muted">
                Upload a song. Chordbed isolates the chord progression, traces the lead, and
                bounces MIDI, WAV, or MP3 with FluidR3 soundfonts.
              </p>
              {status === "working" ? (
                <div className="mx-auto mt-8 w-full max-w-xs">
                  <Progress value={progress * 100} />
                  <p className="mt-3 text-xs text-muted">{progressLabel}</p>
                </div>
              ) : (
                <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                  <Button onClick={() => fileRef.current?.click()}>
                    <Upload />
                    Upload song
                  </Button>
                  <Button variant="secondary" onClick={() => void runDemo()}>
                    Load sample mix
                  </Button>
                </div>
              )}
              {error && <p className="mt-4 text-sm text-destructive">{error}</p>}
              <div className="mx-auto mt-6 w-full max-w-xs">
                <Progress
                  value={preload.total ? (preload.loaded / preload.total) * 100 : preload.ready ? 100 : 8}
                />
                <p className="mt-2 font-mono text-[11px] text-muted">
                  {preload.ready
                    ? "FluidR3 GM soundfonts ready"
                    : preload.total
                      ? `Preloading ${preload.label} · ${preload.loaded}/${preload.total}`
                      : "Preloading FluidR3 GM soundfonts…"}
                </p>
              </div>
            </div>
          </section>
        )}

        {ready && result && (
          <>
            <section className="shrink-0 space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{fileName}</p>
                  <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-muted">
                    <span>{formatTime(duration)}</span>
                    <span>{result.bpm} BPM</span>
                    <span>{result.keyLabel}</span>
                    <span>{result.chords.length} chords</span>
                    {result.melodyNotes?.length ? (
                      <span>{result.melodyNotes.length} melody notes</span>
                    ) : null}
                    <span>MIDI {midiBytes ? (midiBytes.byteLength / 1024).toFixed(1) : "0"} KB</span>
                    <span>{soundfontNote}</span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    className="h-11 flex-1 rounded-md bg-card-2 px-3 text-sm sm:hidden"
                    value={instrumentId}
                    aria-label="Soundfont"
                    onChange={(e) => {
                      stopAll();
                      setInstrument(e.target.value);
                    }}
                  >
                    {INSTRUMENTS.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.label}
                      </option>
                    ))}
                  </select>
                  <ListenToggle
                    value={listenMode}
                    hasSource={!!(sourceBuffer || sourceBlob)}
                    onChange={(mode) => {
                      unlockAudio();
                      const wasPlaying = useAppStore.getState().isPlaying;
                      const t = useAppStore.getState().currentTime;
                      stopPlayback();
                      stopClock();
                      setPlaying(false);
                      listenModeRef.current = mode;
                      setListenMode(mode);
                      if (wasPlaying) void startFrom(t);
                    }}
                  />
                  <MelodyToggle
                    on={melodyOn}
                    disabled={!result.melodyNotes?.length}
                    pitches={(result.melodyNotes ?? []).map((n) => n.midi).join(",")}
                    onChange={(v) => {
                      const wasPlaying = useAppStore.getState().isPlaying;
                      const t = useAppStore.getState().currentTime;
                      stopPlayback();
                      stopClock();
                      setPlaying(false);
                      setMelodyOn(v);
                      if (wasPlaying) void startFrom(t);
                    }}
                  />
                  <VoicingToggle
                    value={voicing}
                    onChange={(v) => {
                      stopAll();
                      setVoicing(v);
                    }}
                  />
                  <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>
                    <Upload />
                    Replace
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      stopAll();
                      setListenMode("bed");
                      listenModeRef.current = "bed";
                      reset();
                    }}
                  >
                    <RotateCcw />
                    Reset
                  </Button>
                </div>
              </div>
            </section>

            <ChordStrip chords={result.chords} currentTime={currentTime} duration={duration} />

            <section className="relative min-h-[220px] flex-1 overflow-hidden rounded-2xl shadow-[0_0_0_1px_rgba(255,255,255,0.08)]">
              <PianoRoll
                notes={result.notes}
                melodyNotes={result.melodyNotes}
                showMelody={melodyOn}
                chords={result.chords}
                beats={result.beats}
                duration={duration}
                currentTime={currentTime}
                onSeek={(t) => void seek(t)}
              />
            </section>
          </>
        )}
      </main>

      <footer className="flex shrink-0 flex-col gap-3 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 sm:px-6">
        <div className="flex items-center gap-3">
          <Button
            variant="secondary"
            size="icon"
            aria-label={isPlaying ? "Pause" : "Play"}
            disabled={!ready}
            onPointerDown={() => unlockAudio()}
            onClick={() => void togglePlay()}
          >
            {isPlaying ? <Pause /> : <Play />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Stop"
            disabled={!ready}
            onClick={() => {
              stopAll();
              setCurrentTime(0);
            }}
          >
            <Square />
          </Button>
          <Slider
            min={0}
            max={Math.max(0.01, duration)}
            step={0.01}
            value={[currentTime]}
            disabled={!ready}
            onValueChange={(v) => setCurrentTime(v[0] ?? 0)}
            onValueCommit={(v) => void seek(v[0] ?? 0)}
            className="flex-1"
          />
          <span className="w-16 text-right font-mono text-xs text-muted">
            {formatTime(currentTime)}
            <span className="text-faint"> / {formatTime(duration)}</span>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" disabled={!ready} onClick={exportMidi}>
            <Download />
            MIDI
          </Button>
          <Button variant="secondary" size="sm" disabled={!ready} onClick={() => void exportAudio("wav")}>
            <Download />
            WAV
          </Button>
          <Button variant="secondary" size="sm" disabled={!ready} onClick={() => void exportAudio("mp3")}>
            <Download />
            MP3
          </Button>
          {bounceStatus && <span className="text-xs text-muted">{bounceStatus}</span>}
        </div>
      </footer>
    </div>
  );
}

function MelodyToggle({
  on,
  disabled,
  pitches,
  onChange,
}: {
  on: boolean;
  disabled?: boolean;
  pitches?: string;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={on}
      aria-label={on ? "Hide melody" : "Show melody"}
      data-melody-pitches={pitches ?? ""}
      onClick={() => onChange(!on)}
      className={cn(
        "inline-flex h-11 items-center gap-2 rounded-md px-3 text-xs font-medium shadow-[0_0_0_1px_rgba(255,255,255,0.06)] transition-colors duration-150 disabled:opacity-40",
        on ? "bg-card text-foreground" : "bg-card-2 text-muted hover:text-foreground",
      )}
    >
      <Music2 className="size-4" />
      Melody
    </button>
  );
}

function ListenToggle({
  value,
  hasSource,
  onChange,
}: {
  value: "bed" | "source";
  hasSource: boolean;
  onChange: (v: "bed" | "source") => void;
}) {
  return (
    <div
      role="group"
      aria-label="Listen"
      className="inline-flex rounded-md bg-card-2 p-0.5 shadow-[0_0_0_1px_rgba(255,255,255,0.06)]"
    >
      {(
        [
          ["bed", "Chord bed"],
          ["source", "Original"],
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          disabled={id === "source" && !hasSource}
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={cn(
            "h-10 rounded-[6px] px-3 text-xs font-medium transition-colors disabled:opacity-40",
            value === id ? "bg-card text-foreground" : "text-muted hover:text-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function VoicingToggle({
  value,
  onChange,
}: {
  value: Voicing;
  onChange: (v: Voicing) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Voicing"
      className="inline-flex rounded-md bg-card-2 p-0.5 shadow-[0_0_0_1px_rgba(255,255,255,0.06)]"
    >
      {(
        [
          ["close", "Close"],
          ["open", "Open"],
          ["guitar", "Guitar"],
        ] as const
      ).map(([id, label]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={cn(
            "h-10 rounded-[6px] px-3 text-xs font-medium transition-colors",
            value === id ? "bg-card text-foreground" : "text-muted hover:text-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function ChordStrip({
  chords,
  currentTime,
  duration,
}: {
  chords: ChordEvent[];
  currentTime: number;
  duration: number;
}) {
  return (
    <div className="flex shrink-0 gap-1 overflow-x-auto pb-1">
      {chords.map((ch, i) => {
        const active = currentTime >= ch.start && currentTime < ch.end;
        const w = Math.max(72, ((ch.end - ch.start) / Math.max(0.001, duration)) * 420);
        return (
          <div
            key={`${ch.start}-${i}`}
            className={cn(
              "flex h-14 min-w-[4.5rem] flex-col justify-center rounded-xl px-3",
              active ? "bg-primary/20 text-foreground" : "bg-card-2 text-muted",
            )}
            style={{ width: w }}
          >
            <span className="text-sm font-medium text-foreground">{ch.symbol}</span>
            <span className="font-mono text-[10px]">{ch.roman}</span>
          </div>
        );
      })}
    </div>
  );
}
