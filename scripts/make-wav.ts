import { writeFileSync } from "node:fs";

// usage: tsx scripts/make-wav.ts out.wav bpm offset rootHz
const [out, bpmS, offS, rootS] = process.argv.slice(2);
const sr = 44100;
const bpm = Number(bpmS);
const offset = Number(offS);
const root = Number(rootS);
const period = 60 / bpm;
const bar = period * 4;
const plan = [
  { bars: 8, kind: "intro" },
  { bars: 16, kind: "main" },
  { bars: 8, kind: "break" },
  { bars: 8, kind: "main" },
  { bars: 8, kind: "outro" },
];
const totalBars = plan.reduce((a, p) => a + p.bars, 0);
const dur = offset + totalBars * bar + 1.2;
const L = new Float32Array(Math.floor(dur * sr));
const R = new Float32Array(L.length);
let seed = 4242 + Math.round(bpm);
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296 - 0.5;
};
function add(t: number, len: number, fn: (tt: number) => number, amp: number, pan = 0) {
  const i0 = Math.floor(t * sr);
  const n = Math.floor(len * sr);
  for (let i = 0; i < n && i0 + i < L.length; i++) {
    const v = amp * fn(i / sr);
    L[i0 + i] += v * (1 - Math.max(0, pan));
    R[i0 + i] += v * (1 + Math.min(0, pan));
  }
}
const kick = (tt: number) => Math.sin(2 * Math.PI * (48 * tt + 16 * (1 - Math.exp(-tt * 28)) / 28 * 5)) * Math.exp(-tt * 13);
let prevN = 0;
const hat = () => {
  const n = rnd();
  const v = n - prevN;
  prevN = n;
  return v;
};
const ratio = (semi: number) => Math.pow(2, semi / 12);
let barIdx = 0;
for (const sec of plan) {
  for (let b = 0; b < sec.bars; b++, barIdx++) {
    const t0 = offset + barIdx * bar;
    for (let beat = 0; beat < 4; beat++) {
      const t = t0 + beat * period;
      if (sec.kind !== "break") add(t, 0.3, kick, sec.kind === "intro" ? 0.4 : 0.85);
      add(t + period / 2, 0.04, (tt) => hat() * Math.exp(-tt * 80), sec.kind === "outro" ? 0.12 : 0.22, beat % 2 ? 0.3 : -0.3);
      if (sec.kind === "main" && (beat === 1 || beat === 3)) add(t, 0.12, (tt) => rnd() * Math.exp(-tt * 28), 0.38);
    }
    if (sec.kind === "main" || sec.kind === "break") {
      const f = [root * 2, root * 2 * ratio(3), root * 2 * ratio(7)];
      add(t0, bar, (tt) => (f.reduce((a, hz) => a + Math.sin(2 * Math.PI * hz * tt), 0) / 3) * 0.9, sec.kind === "break" ? 0.34 : 0.22);
    }
    if (sec.kind === "main") {
      add(t0, 0.45, (tt) => Math.sin(2 * Math.PI * (root / 2) * tt) * Math.exp(-tt * 3), 0.55);
      add(t0 + period * 2.5, 0.2, (tt) => Math.sin(2 * Math.PI * (root / 2) * ratio(3) * tt) * Math.exp(-tt * 6), 0.25);
    }
  }
}
let mx = 0;
for (let i = 0; i < L.length; i++) mx = Math.max(mx, Math.abs(L[i]), Math.abs(R[i]));
const g = 0.8 / mx;
const n = L.length;
const buf = Buffer.alloc(44 + n * 4);
buf.write("RIFF", 0);
buf.writeUInt32LE(36 + n * 4, 4);
buf.write("WAVE", 8);
buf.write("fmt ", 12);
buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20);
buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(sr, 24);
buf.writeUInt32LE(sr * 4, 28);
buf.writeUInt16LE(4, 32);
buf.writeUInt16LE(16, 34);
buf.write("data", 36);
buf.writeUInt32LE(n * 4, 40);
for (let i = 0; i < n; i++) {
  buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(L[i] * g * 32767))), 44 + i * 4);
  buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(R[i] * g * 32767))), 46 + i * 4);
}
writeFileSync(out, buf);
console.log("wrote", out, dur.toFixed(1), "s", bpm, "bpm");
