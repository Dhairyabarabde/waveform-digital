/** AI stem splitter: song -> vocals + instrumental, fully inside the browser (HT-Demucs through ONNX Runtime). */
import { getTrackBlob, importFiles } from "./actions";
import { getState, toast, useStore } from "./store";

const ORT_VERSION = "1.31.1";
const SR = 44100;

function setSplit(v: { id: string; progress: number; stage: string } | null) {
  useStore.setState({ split: v });
}

async function decodeStereo(blob: Blob): Promise<[Float32Array, Float32Array]> {
  const raw = await blob.arrayBuffer();
  const ac = new AudioContext();
  const dec = await ac.decodeAudioData(raw);
  void ac.close();
  const off = new OfflineAudioContext(2, Math.max(1, Math.ceil(dec.duration * SR)), SR);
  const src = off.createBufferSource();
  src.buffer = dec;
  src.connect(off.destination);
  src.start();
  const out = await off.startRendering();
  return [out.getChannelData(0).slice(), out.getChannelData(1).slice()];
}

function wav16(l: Float32Array, r: Float32Array): Blob {
  const n = l.length;
  const buf = new ArrayBuffer(44 + n * 4);
  const v = new DataView(buf);
  const str = (o: number, t: string) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + n * 4, true);
  str(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, SR, true);
  v.setUint32(28, SR * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, n * 4, true);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (const ch of [l, r]) {
      const x = Math.max(-1, Math.min(1, ch[i]));
      v.setInt16(o, x < 0 ? x * 0x8000 : x * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([buf], { type: "audio/wav" });
}

export async function splitStems(trackId: string) {
  const st = getState();
  if (st.split) return toast("A split is already running – wait for it to finish.", "error");
  const item = st.library.find((i) => i.id === trackId);
  if (!item || item.status !== "ready") return toast("Wait until the song has finished analysing.", "error");
  const base = item.title.replace(/[^\p{L}\p{N} ._-]/gu, "").trim() || "Song";
  try {
    setSplit({ id: trackId, progress: 0, stage: "Reading song" });
    const blob = await getTrackBlob(trackId);
    if (!blob) throw new Error("The original file is no longer stored in this browser.");
    const [l, r] = await decodeStereo(blob);

    setSplit({ id: trackId, progress: 0.02, stage: "Loading AI model" });
    // the runtime is loaded from a CDN on first use so the app itself stays small
    const base_url = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
    const ort = await import(/* @vite-ignore */ `${base_url}ort.webgpu.min.mjs`);
    ort.env.wasm.wasmPaths = base_url;
    const { DemucsProcessor, CONSTANTS } = await import("demucs-web");
    const proc = new DemucsProcessor({
      ort,
      onDownloadProgress: (loaded: number, total: number) =>
        setSplit({ id: trackId, progress: 0.02 + 0.18 * (total ? loaded / total : 0), stage: total ? `Downloading model (first time only) ${Math.round((loaded / total) * 100)}%` : "Downloading model" }),
      onProgress: (p: { progress?: number } | number) => {
        const x = typeof p === "number" ? p : (p?.progress ?? 0);
        setSplit({ id: trackId, progress: 0.2 + 0.78 * Math.min(1, x > 1 ? x / 100 : x), stage: "Splitting vocals from music" });
      },
    });
    await proc.loadModel(CONSTANTS.DEFAULT_MODEL_URL);
    const res = await proc.separate(l, r);

    setSplit({ id: trackId, progress: 0.99, stage: "Saving to library" });
    const inst = { l: new Float32Array(l.length), r: new Float32Array(l.length) };
    for (const k of ["drums", "bass", "other"] as const) {
      const s = res[k];
      for (let i = 0; i < inst.l.length; i++) {
        inst.l[i] += s.left[i] ?? 0;
        inst.r[i] += s.right[i] ?? 0;
      }
    }
    const files = [
      new File([wav16(res.vocals.left, res.vocals.right)], `${base} (Vocals).wav`, { type: "audio/wav" }),
      new File([wav16(inst.l, inst.r)], `${base} (Instrumental).wav`, { type: "audio/wav" }),
    ];
    importFiles(files);
    toast("Done – Vocals and Instrumental were added to your library.");
  } catch (e) {
    toast(`Stem split failed: ${e instanceof Error ? e.message : "unknown error"}`, "error");
  } finally {
    setSplit(null);
  }
}
