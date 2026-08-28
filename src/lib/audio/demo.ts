/** Original 8-bar I–V–vi–IV with a high melody that should be stripped. */

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function tone(
  ctx: OfflineAudioContext,
  dest: AudioNode,
  midi: number,
  start: number,
  dur: number,
  type: OscillatorType,
  gain: number,
  filterHz?: number,
) {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.value = midiToHz(midi);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, start);
  g.gain.linearRampToValueAtTime(gain, start + 0.02);
  g.gain.setValueAtTime(gain, start + dur * 0.7);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  if (filterHz) {
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = filterHz;
    osc.connect(f);
    f.connect(g);
  } else {
    osc.connect(g);
  }
  g.connect(dest);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

export async function generateDemoBuffer(): Promise<AudioBuffer> {
  const sr = 44100;
  const bpm = 112;
  const beat = 60 / bpm;
  const bars = 4;
  const duration = bars * 4 * beat + 0.4;
  const ctx = new OfflineAudioContext(2, Math.ceil(duration * sr), sr);
  const master = ctx.createGain();
  master.gain.value = 0.85;
  master.connect(ctx.destination);

  const progression = [
    { bass: 48, chord: [60, 64, 67] }, // C
    { bass: 43, chord: [59, 62, 67] }, // G
    { bass: 45, chord: [60, 64, 69] }, // Am
    { bass: 41, chord: [60, 65, 69] }, // F
  ];
  const melody = [
    [76, 79, 76, 74],
    [71, 74, 71, 69],
    [72, 76, 72, 71],
    [69, 72, 69, 67],
  ];

  for (let bar = 0; bar < bars; bar++) {
    const t0 = bar * 4 * beat;
    const p = progression[bar]!;
    tone(ctx, master, p.bass, t0, 4 * beat * 0.96, "sine", 0.34, 420);
    tone(ctx, master, p.bass + 12, t0, 4 * beat * 0.96, "triangle", 0.12, 800);
    for (const n of p.chord) {
      tone(ctx, master, n, t0, 4 * beat * 0.95, "triangle", 0.16, 1800);
    }
    const mel = melody[bar]!;
    for (let i = 0; i < 4; i++) {
      const t = t0 + i * beat;
      tone(ctx, master, mel[i]!, t, beat * 0.85, "sawtooth", 0.07, 3200);
    }
  }

  return ctx.startRendering();
}

export const DEMO_META = {
  name: "Studio loop — I V vi IV",
  bpm: 112,
};
