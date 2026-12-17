import { analyzeSamples } from "../src/audio/analysisCore";

const sr = Number(process.env.SR ?? 44100);
const bpm = Number(process.env.BPM ?? 124);
const offset = Number(process.env.OFFSET ?? 0.35);
const period = 60 / bpm;
const bar = period * 4;
// structure in bars: intro 8, main 24, break 8, main 16, outro 8
const plan = [
  { bars: 8, kind: "intro" },
  { bars: 24, kind: "main" },
  { bars: 8, kind: "break" },
  { bars: 16, kind: "main" },
  { bars: 8, kind: "outro" },
];
const totalBars = plan.reduce((a, p) => a + p.bars, 0);
const dur = offset + totalBars * bar + 1.5;
const x = new Float32Array(Math.floor(dur * sr));
let seed = 12345;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296 - 0.5;
};
function add(t: number, len: number, fn: (tt: number) => number, amp: number) {
  const i0 = Math.floor(t * sr);
  const n = Math.floor(len * sr);
  for (let i = 0; i < n && i0 + i < x.length; i++) x[i0 + i] += amp * fn(i / sr);
}
const kick = (tt: number) => Math.sin(2 * Math.PI * (50 * tt + 14 * (1 - Math.exp(-tt * 30)) / 30 * 5)) * Math.exp(-tt * 14);
let prevN = 0;
const hat = () => {
  const n = rnd();
  const v = n - prevN;
  prevN = n;
  return v;
};
let barIdx = 0;
for (const sec of plan) {
  for (let b = 0; b < sec.bars; b++, barIdx++) {
    const t0 = offset + barIdx * bar;
    for (let beat = 0; beat < 4; beat++) {
      const t = t0 + beat * period;
      if (sec.kind !== "break") add(t, 0.3, kick, sec.kind === "intro" ? 0.35 : 0.8);
      // off-beat hat
      add(t + period / 2, 0.04, (tt) => hat() * Math.exp(-tt * 80), sec.kind === "outro" ? 0.12 : 0.25);
      if (sec.kind === "main" && (beat === 1 || beat === 3)) add(t, 0.1, (tt) => rnd() * Math.exp(-tt * 30), 0.4);
    }
    if (sec.kind === "main" || sec.kind === "break") {
      add(t0, bar, (tt) => 0.5 * (Math.sin(2 * Math.PI * 220 * tt) + Math.sin(2 * Math.PI * 261.63 * tt) + Math.sin(2 * Math.PI * 329.63 * tt)) / 3 * (sec.kind === "break" ? 1.4 : 0.8), 0.3);
    }
    if (sec.kind === "main") add(t0, 0.45, (tt) => Math.sin(2 * Math.PI * 55 * tt) * Math.exp(-tt * 3), 0.55);
  }
}
let mx = 0;
for (let i = 0; i < x.length; i++) mx = Math.max(mx, Math.abs(x[i]));
for (let i = 0; i < x.length; i++) x[i] /= mx * 1.05;

const t = Date.now();
const a = analyzeSamples(x, sr);
console.log("analysis took", Date.now() - t, "ms for", dur.toFixed(1), "s of audio");
console.log("expected bpm", bpm, "firstBeat", (offset % period).toFixed(4));
console.log("bpm", a.bpm.toFixed(3), "conf", a.bpmConfidence.toFixed(2), "uncertain", a.bpmUncertain);
console.log("firstBeat", a.firstBeat.toFixed(4), "(err ms:", ((((a.firstBeat - offset) % period) + period * 1.5) % period - period / 2) * 1000, ")");
console.log("downbeatPhase", a.downbeatPhase, "conf", a.downbeatConfidence.toFixed(2), "firstDownbeat", a.firstDownbeat.toFixed(3));
console.log("phraseOrigin", a.phraseOrigin.toFixed(3), "expected phrase boundaries at", offset.toFixed(3), "+ n*", (bar * 8).toFixed(3));
console.log("key", a.key);
console.log("energy", a.energy, "loudness", a.loudnessDb.toFixed(1), "peak", a.peakDb.toFixed(1));
console.log("audio", a.audioStart.toFixed(2), a.audioEnd.toFixed(2));
console.log("introEnd", a.introEnd.toFixed(2), "expected", (offset + 8 * bar).toFixed(2));
console.log("outroStart", a.outroStart.toFixed(2), "detected", a.mixOut.detected, "expected", (offset + 56 * bar).toFixed(2));
console.log("sections", a.sections.map((s) => `${s.type}:${s.start.toFixed(1)}-${s.end.toFixed(1)}`).join(" "), "expected break", (offset + 32 * bar).toFixed(1), "-", (offset + 40 * bar).toFixed(1));
console.log("events", a.events.map((e) => `${e.type}@${e.time.toFixed(1)}(${e.magnitude.toFixed(1)})`).join(" "));
console.log("mixIn", a.mixIn, "mixOut", a.mixOut);
