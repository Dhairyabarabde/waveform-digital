import type { TrackAnalysis } from "../types";
import AnalysisWorker from "./analysis.worker?worker&inline";

type Pending = {
  resolve: (a: TrackAnalysis) => void;
  reject: (e: Error) => void;
  onProgress?: (v: number, stage: string) => void;
};

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, Pending>();

function getWorker(): Worker {
  if (worker) return worker;
  worker = new AnalysisWorker();
  worker.onmessage = (e: MessageEvent) => {
    const m = e.data as { type: string; id: number; value?: number; stage?: string; result?: TrackAnalysis; message?: string };
    const p = pending.get(m.id);
    if (!p) return;
    if (m.type === "progress") p.onProgress?.(m.value ?? 0, m.stage ?? "");
    else if (m.type === "done") {
      pending.delete(m.id);
      p.resolve(m.result as TrackAnalysis);
    } else if (m.type === "error") {
      pending.delete(m.id);
      p.reject(new Error(m.message));
    }
  };
  worker.onerror = (ev) => {
    for (const [id, p] of pending) {
      p.reject(new Error(ev.message || "Analysis worker failed"));
      pending.delete(id);
    }
    worker?.terminate();
    worker = null;
  };
  return worker;
}

/** Mixes the decoded buffer down to mono and analyses it in a Web Worker. */
export function analyzeBuffer(buffer: AudioBuffer, onProgress?: (v: number, stage: string) => void): Promise<TrackAnalysis> {
  const n = buffer.length;
  const mono = new Float32Array(n);
  const ch = buffer.numberOfChannels;
  for (let c = 0; c < ch; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < n; i++) mono[i] += data[i];
  }
  if (ch > 1) for (let i = 0; i < n; i++) mono[i] /= ch;
  const id = ++seq;
  return new Promise<TrackAnalysis>((resolve, reject) => {
    pending.set(id, { resolve, reject, onProgress });
    getWorker().postMessage({ id, samples: mono, sampleRate: buffer.sampleRate }, [mono.buffer]);
  });
}
