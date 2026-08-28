#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const src = "/workspace/public/soundfonts/FluidR3_GM/acoustic_grand_piano-mp3.js";
const outDir = "/workspace/public/soundfonts/piano";
const s = readFileSync(src, "utf8");
const header = s.indexOf("MIDI.Soundfont.");
const start = s.indexOf("=", header) + 2;
const end = s.lastIndexOf(",");
const json = JSON.parse(s.slice(start, end) + "}");

const NAMES = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
function midiToName(m) {
  return `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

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
console.log(`wrote ${keep.length} mp3s to ${outDir}`);
