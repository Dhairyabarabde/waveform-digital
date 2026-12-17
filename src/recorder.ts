/** Records the master output (what you hear, including the limiter) straight to an MP3 file. */
import { Mp3Encoder } from "@breezystack/lamejs";
import { engine } from "./audio/engine";
import { toast, useStore } from "./store";

const KBPS = 192;
let session: { release: () => void; enc: Mp3Encoder; parts: Uint8Array[]; frames: number; sampleRate: number } | null = null;
let timer = 0;

const toInt16 = (f: Float32Array) => {
  const o = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) o[i] = Math.max(-1, Math.min(1, f[i])) * 32767;
  return o;
};

function finish() {
  const s = session;
  if (!s) return;
  session = null;
  clearInterval(timer);
  s.release();
  useStore.setState({ recording: null });
  const tail = s.enc.flush();
  if (tail.length) s.parts.push(new Uint8Array(tail));
  if (s.frames < s.sampleRate / 2) return toast("Nothing was recorded.", "error");
  const blob = new Blob(s.parts as BlobPart[], { type: "audio/mpeg" });
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `Waveform mix ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.mp3`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  toast(`Mix saved as MP3 (${(blob.size / 1048576).toFixed(1)} MB) – check your Downloads folder.`);
}

export function toggleRecording() {
  if (session) return finish();
  engine.resume();
  const parts: Uint8Array[] = [];
  let enc: Mp3Encoder | null = null;
  let frames = 0;
  const tap = engine.tapOutput((l, r) => {
    if (!enc) return;
    const out = enc.encodeBuffer(toInt16(l), toInt16(r));
    if (out.length) parts.push(new Uint8Array(out));
    frames += l.length;
    if (session) session.frames = frames;
  });
  enc = new Mp3Encoder(2, tap.sampleRate, KBPS);
  session = { release: tap.release, enc, parts, frames: 0, sampleRate: tap.sampleRate };
  const t0 = performance.now();
  useStore.setState({ recording: 0 });
  timer = window.setInterval(() => useStore.setState({ recording: (performance.now() - t0) / 1000 }), 500);
}
