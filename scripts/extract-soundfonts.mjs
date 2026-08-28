#!/usr/bin/env node
import { mkdirSync, writeFileSync, existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

const IDS = [
  "acoustic_grand_piano",
  "electric_piano_1",
  "drawbar_organ",
  "acoustic_guitar_nylon",
  "string_ensemble_1",
  "choir_aahs",
  "pad_2_warm",
];

const NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
function midiToName(m) {
  return `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

const pianoOld = "/workspace/public/soundfonts/piano";
const pianoNew = "/workspace/public/soundfonts/acoustic_grand_piano";
if (existsSync(pianoOld) && !existsSync(join(pianoNew, "C4.mp3"))) {
  mkdirSync("/workspace/public/soundfonts", { recursive: true });
  renameSync(pianoOld, pianoNew);
  console.log("moved piano samples → acoustic_grand_piano");
}

async function extract(id) {
  const outDir = `/workspace/public/soundfonts/${id}`;
  if (existsSync(join(outDir, "C4.mp3")) && existsSync(join(outDir, "notes.json"))) {
    const n = readdirSync(outDir).filter((f) => f.endsWith(".mp3")).length;
    console.log(`skip ${id} (${n} mp3s already)`);
    return;
  }
  const url = `https://cdn.jsdelivr.net/gh/gleitz/midi-js-soundfonts@gh-pages/FluidR3_GM/${id}-mp3.js`;
  console.log(`fetch ${id}…`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${id} ${res.status}`);
  const s = await res.text();
  const header = s.indexOf("MIDI.Soundfont.");
  const start = s.indexOf("=", header) + 2;
  const end = s.lastIndexOf(",");
  const json = JSON.parse(s.slice(start, end) + "}");
  mkdirSync(outDir, { recursive: true });
  const keep = [];
  for (let m = 33; m <= 84; m++) {
    const name = midiToName(m);
    const data = json[name];
    if (!data) continue;
    const b64 = data.slice(data.indexOf(",") + 1);
    writeFileSync(join(outDir, `${name}.mp3`), Buffer.from(b64, "base64"));
    keep.push(name);
  }
  writeFileSync(join(outDir, "notes.json"), JSON.stringify(keep));
  console.log(`wrote ${keep.length} mp3s → ${id}`);
}

await Promise.all(IDS.map((id) => extract(id)));
try {
  rmSync("/workspace/public/soundfonts/FluidR3_GM", { recursive: true, force: true });
} catch {
  /* ignore */
}
console.log("done");
