/** Records the master output to a file (what you hear, including the limiter). */
import { engine } from "./audio/engine";
import { toast, useStore } from "./store";

let rec: MediaRecorder | null = null;
let chunks: Blob[] = [];
let timer = 0;
let t0 = 0;
let release: (() => void) | null = null;

function pickType() {
  for (const t of ["audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"])
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t)) return t;
  return "";
}

export function toggleRecording() {
  if (rec) {
    rec.stop();
    return;
  }
  if (typeof MediaRecorder === "undefined") return toast("This browser can't record audio.", "error");
  engine.resume();
  const tap = engine.tapOutput();
  const type = pickType();
  try {
    rec = new MediaRecorder(tap.stream, type ? { mimeType: type, audioBitsPerSecond: 256000 } : undefined);
  } catch {
    tap.release();
    return toast("Recording could not start.", "error");
  }
  release = tap.release;
  chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.onstop = () => {
    const mime = rec?.mimeType || type || "audio/webm";
    clearInterval(timer);
    release?.();
    rec = null;
    useStore.setState({ recording: null });
    const blob = new Blob(chunks, { type: mime });
    chunks = [];
    if (blob.size < 2000) return toast("Nothing was recorded.", "error");
    const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm";
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `Waveform mix ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    toast(`Mix saved (${(blob.size / 1048576).toFixed(1)} MB) – check your Downloads folder.`);
  };
  rec.start(1000);
  t0 = performance.now();
  useStore.setState({ recording: 0 });
  timer = window.setInterval(() => useStore.setState({ recording: (performance.now() - t0) / 1000 }), 500);
}
