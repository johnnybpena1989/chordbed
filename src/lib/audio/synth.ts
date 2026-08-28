/** Additive piano used when a FluidR3 soundfont cannot load. */

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function playSynthNote(
  ctx: BaseAudioContext,
  dest: AudioNode,
  midi: number,
  time: number,
  duration: number,
  velocity: number,
): () => void {
  const freq = midiToHz(midi);
  const vel = Math.max(0.05, Math.min(1, velocity));
  const start = Math.max(ctx.currentTime, time);
  const peak = 0.18 * vel * (midi < 48 ? 1.15 : midi > 72 ? 0.7 : 1);
  const decay = Math.min(4.2, 0.9 + duration * 0.85);

  const out = ctx.createGain();
  out.gain.setValueAtTime(1, start);
  out.connect(dest);

  const partials = [1, 2, 3, 4, 5, 6, 8];
  const gains = [1, 0.55, 0.32, 0.18, 0.12, 0.08, 0.05];
  const oscs: OscillatorNode[] = [];

  for (let i = 0; i < partials.length; i++) {
    const inharm = 1 + 0.00035 * partials[i]! * partials[i]!;
    const osc = ctx.createOscillator();
    osc.type = i === 0 ? "triangle" : "sine";
    osc.frequency.setValueAtTime(freq * partials[i]! * inharm, start);
    const g = ctx.createGain();
    const p = peak * gains[i]! * (1 - i * 0.04 * (1 - vel));
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(p, start + 0.008 + i * 0.002);
    g.gain.linearRampToValueAtTime(0.0001, start + decay * (1 - i * 0.08));
    osc.connect(g);
    g.connect(out);
    osc.start(start);
    osc.stop(start + decay + 0.05);
    oscs.push(osc);
  }

  // Hammer noise
  const noiseLen = Math.floor(ctx.sampleRate * 0.04);
  const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < noiseLen; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / noiseLen);
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuf;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = freq * 3.2;
  bp.Q.value = 1.2;
  const ng = ctx.createGain();
  ng.gain.setValueAtTime(0.04 * vel, start);
  ng.gain.linearRampToValueAtTime(0.0001, start + 0.04);
  noise.connect(bp);
  bp.connect(ng);
  ng.connect(out);
  noise.start(start);

  return () => {
    try {
      const t = ctx.currentTime;
      out.gain.cancelScheduledValues(t);
      out.gain.setTargetAtTime(0, t, 0.03);
      for (const o of oscs) o.stop(t + 0.08);
    } catch {
      /* already stopped */
    }
  };
}

export function scheduleSynth(
  ctx: BaseAudioContext,
  dest: AudioNode,
  notes: { midi: number; time: number; duration: number; velocity: number }[],
  origin: number,
  offset: number,
): Array<() => void> {
  const stops: Array<() => void> = [];
  for (const n of notes) {
    if (n.time + n.duration < offset - 0.02) continue;
    const when = origin + Math.max(0, n.time - offset);
    try {
      stops.push(playSynthNote(ctx, dest, n.midi, when, n.duration, n.velocity));
    } catch {
      /* skip a bad voice */
    }
  }
  return stops;
}
