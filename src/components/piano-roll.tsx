import { useEffect, useRef } from "react";
import type { ChordEvent, MidiNote } from "@/lib/audio/types";
import { midiNoteName } from "@/lib/audio/types";

const LOW = 36;
const HIGH = 84;
const KEYS = HIGH - LOW + 1;

const BLACK = new Set([1, 3, 6, 8, 10]);

type Props = {
  notes: MidiNote[];
  melodyNotes?: MidiNote[];
  showMelody?: boolean;
  chords: ChordEvent[];
  beats: number[];
  duration: number;
  currentTime: number;
  onSeek: (t: number) => void;
};

function readToken(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

export function PianoRoll({
  notes,
  melodyNotes = [],
  showMelody = false,
  chords,
  beats,
  duration,
  currentTime,
  onSeek,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const draw = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = wrap.clientWidth;
      const cssH = wrap.clientHeight;
      if (cssW < 8 || cssH < 8) return;
      const pxW = Math.floor(cssW * dpr);
      const pxH = Math.floor(cssH * dpr);
      if (canvas.width !== pxW || canvas.height !== pxH) {
        canvas.width = pxW;
        canvas.height = pxH;
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const bg = readToken("--color-card", "#141416");
      const bg2 = readToken("--color-card-2", "#1c1c1f");
      const border = readToken("--color-border", "#2c2c30");
      const muted = readToken("--color-muted", "#8c8a84");
      const faint = readToken("--color-faint", "#5e5c58");
      const noteCol = readToken("--color-note", "#6ea8a0");
      const noteDim = readToken("--color-note-dim", "#3d625e");
      const melodyCol = readToken("--color-melody", "#d9cbb3");
      const melodyDim = readToken("--color-melody-dim", "#8a7d66");
      const playhead = readToken("--color-playhead", "#d9cbb3");
      const fg = readToken("--color-foreground", "#eceae4");
      const keyW = readToken("--color-key-white", "#e6e2d8");
      const keyB = readToken("--color-key-black", "#161618");

      const keyWdt = cssW < 480 ? 36 : 52;
      const laneH = 28;
      const rollH = cssH - laneH;
      const rowH = rollH / KEYS;
      const tMax = Math.max(duration, 0.001);
      const innerW = cssW - keyWdt;

      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, cssW, cssH);

      // Chord lane
      ctx.fillStyle = bg2;
      ctx.fillRect(keyWdt, 0, innerW, laneH);
      for (const ch of chords) {
        const x = keyWdt + (ch.start / tMax) * innerW;
        const w = Math.max(2, ((ch.end - ch.start) / tMax) * innerW - 1);
        ctx.fillStyle = "rgba(110,168,160,0.16)";
        ctx.fillRect(x, 3, w, laneH - 6);
        ctx.fillStyle = fg;
        ctx.font = "500 11px Outfit, sans-serif";
        ctx.textBaseline = "middle";
        if (w > 28) {
          ctx.fillText(ch.symbol, x + 6, laneH / 2 - 5);
          ctx.fillStyle = muted;
          ctx.font = "400 10px IBM Plex Mono, monospace";
          ctx.fillText(ch.roman, x + 6, laneH / 2 + 7);
        }
      }

      // Keyboard + rows
      for (let i = 0; i < KEYS; i++) {
        const midi = HIGH - i;
        const y = laneH + i * rowH;
        const isBlack = BLACK.has(midi % 12);
        ctx.fillStyle = isBlack ? "rgba(255,255,255,0.025)" : "rgba(255,255,255,0.05)";
        ctx.fillRect(keyWdt, y, innerW, rowH);
        ctx.fillStyle = isBlack ? keyB : keyW;
        ctx.fillRect(0, y, keyWdt - 1, rowH - 0.5);
        if (midi % 12 === 0) {
          ctx.fillStyle = isBlack ? muted : "#3a3834";
          ctx.font = "500 9px IBM Plex Mono, monospace";
          ctx.textBaseline = "middle";
          ctx.fillText(midiNoteName(midi), 6, y + rowH / 2);
        }
      }

      // Beat grid
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      for (let b = 0; b < beats.length; b++) {
        const x = keyWdt + (beats[b]! / tMax) * innerW;
        ctx.globalAlpha = b % 4 === 0 ? 0.7 : 0.28;
        ctx.beginPath();
        ctx.moveTo(x, laneH);
        ctx.lineTo(x, cssH);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      const paintNotes = (list: MidiNote[], live: string, dim: string) => {
        for (const n of list) {
          const row = HIGH - n.midi;
          if (row < 0 || row >= KEYS) continue;
          const x = keyWdt + (n.time / tMax) * innerW;
          const w = Math.max(3, (n.duration / tMax) * innerW - 1);
          const y = laneH + row * rowH;
          const active = currentTime >= n.time && currentTime <= n.time + n.duration;
          ctx.fillStyle = active ? live : dim;
          const r = Math.min(4, rowH * 0.35);
          roundRect(ctx, x, y + 1, w, Math.max(2, rowH - 2), r);
          ctx.fill();
        }
      };

      paintNotes(notes, noteCol, noteDim);
      if (showMelody) paintNotes(melodyNotes, melodyCol, melodyDim);

      // Playhead
      const px = keyWdt + (currentTime / tMax) * innerW;
      ctx.strokeStyle = playhead;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, cssH);
      ctx.stroke();
      ctx.fillStyle = playhead;
      ctx.beginPath();
      ctx.moveTo(px - 5, 0);
      ctx.lineTo(px + 5, 0);
      ctx.lineTo(px, 7);
      ctx.closePath();
      ctx.fill();

      // Divider
      ctx.fillStyle = border;
      ctx.fillRect(keyWdt - 1, 0, 1, cssH);
      ctx.fillStyle = faint;
      ctx.fillRect(0, laneH - 1, cssW, 1);
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [notes, melodyNotes, showMelody, chords, beats, duration, currentTime]);

  function timeFromEvent(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return 0;
    const rect = canvas.getBoundingClientRect();
    const keyWdt = rect.width < 480 ? 36 : 52;
    const x = e.clientX - rect.left;
    const t = ((x - keyWdt) / Math.max(1, rect.width - keyWdt)) * duration;
    return Math.max(0, Math.min(duration, t));
  }

  return (
    <div ref={wrapRef} className="absolute inset-0 overflow-hidden bg-card">
      <canvas
        ref={canvasRef}
        className="block h-full w-full touch-none"
        onPointerDown={(e) => {
          (e.target as HTMLCanvasElement).setPointerCapture(e.pointerId);
          onSeek(timeFromEvent(e));
        }}
        onPointerMove={(e) => {
          if (e.buttons) onSeek(timeFromEvent(e));
        }}
        aria-label="Piano roll"
        role="img"
      />
    </div>
  );
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}
