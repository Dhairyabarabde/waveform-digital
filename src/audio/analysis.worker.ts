import { analyzeSamples } from "./analysisCore";

const ctx = self as unknown as {
  postMessage: (m: unknown, t?: Transferable[]) => void;
  onmessage: ((e: MessageEvent) => void) | null;
};

ctx.onmessage = (e: MessageEvent) => {
  const { id, samples, sampleRate } = e.data as { id: number; samples: Float32Array; sampleRate: number };
  try {
    const result = analyzeSamples(samples, sampleRate, (value, stage) => ctx.postMessage({ type: "progress", id, value, stage }));
    const w = result.waveform;
    ctx.postMessage({ type: "done", id, result }, [
      w.peak.buffer,
      w.low.buffer,
      w.mid.buffer,
      w.high.buffer,
      result.bars.energyDb.buffer,
    ]);
  } catch (err) {
    ctx.postMessage({ type: "error", id, message: err instanceof Error ? err.message : String(err) });
  }
};
