/**
 * Local-only persistence (IndexedDB). Music files never leave the browser.
 *   tracks   – metadata + library summary
 *   analysis – full analysis (waveform, grid, structure)
 *   blobs    – the original audio files
 */
import type { TrackAnalysis } from "../types";

export interface RawMeta {
  title: string | null;
  artist: string | null;
  album: string | null;
  artwork: Blob | null;
  container: string | null;
  codec: string | null;
  sampleRate: number | null;
  bitrate: number | null;
  channels: number;
  lossless: boolean;
}

export interface TrackRecord {
  id: string;
  fileName: string;
  size: number;
  addedAt: number;
  meta: RawMeta;
  summary: {
    duration: number;
    bpm: number;
    bpmUncertain: boolean;
    key: string | null;
    keyName: string | null;
    keyUncertain: boolean;
    energy: number;
  };
}

const DB_NAME = "waveform-library";
let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("IndexedDB unavailable"));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("tracks", { keyPath: "id" });
      db.createObjectStore("analysis");
      db.createObjectStore("blobs");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export const db = {
  allTracks: () => run<TrackRecord[]>("tracks", "readonly", (s) => s.getAll()).catch(() => [] as TrackRecord[]),
  getTrack: (id: string) => run<TrackRecord | undefined>("tracks", "readonly", (s) => s.get(id)).catch(() => undefined),
  putTrack: (r: TrackRecord) => run("tracks", "readwrite", (s) => s.put(r)).catch(() => undefined),
  getAnalysis: (id: string) => run<TrackAnalysis | undefined>("analysis", "readonly", (s) => s.get(id)).catch(() => undefined),
  putAnalysis: (id: string, a: TrackAnalysis) => run("analysis", "readwrite", (s) => s.put(a, id)).catch(() => undefined),
  getBlob: (id: string) => run<Blob | undefined>("blobs", "readonly", (s) => s.get(id)).catch(() => undefined),
  putBlob: (id: string, b: Blob) => run("blobs", "readwrite", (s) => s.put(b, id)).catch(() => undefined),
  async remove(id: string) {
    await Promise.all([
      run("tracks", "readwrite", (s) => s.delete(id)).catch(() => undefined),
      run("analysis", "readwrite", (s) => s.delete(id)).catch(() => undefined),
      run("blobs", "readwrite", (s) => s.delete(id)).catch(() => undefined),
    ]);
  },
};
