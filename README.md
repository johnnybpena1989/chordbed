# Chordbed

Upload a song. Chordbed isolates the chord progression, traces the lead, and bounces MIDI, WAV, or MP3 with FluidR3 GM soundfonts.

Runs fully in the browser — no account, no server-side audio.

## Run locally

```bash
npm install
npm run dev
```

Dev prefers **port 8080**. If that port is busy, Vite uses the next free one. To pick a port yourself:

```bash
PORT=3000 npm run dev
```
- **Upload song** or **Load sample mix**
- Play the chord bed on a piano roll
- Toggle melody, voicing, and FluidR3 instruments
- Export MIDI / WAV / MP3

## Stack

TanStack Start, Vite, Tailwind, Web Audio, FluidR3 GM samples.
