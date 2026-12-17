import { parseBlob, selectCover } from "music-metadata";
import type { TrackAnalysis, TrackInfo } from "../types";
import { db, type RawMeta, type TrackRecord } from "../lib/db";
import { analyzeBuffer } from "./analyze";
import { ANALYSIS_VERSION } from "./analysisCore";
import { engine } from "./engine";

export const AUDIO_EXT = /\.(mp3|wav|wave|flac|ogg|oga|opus|m4a|aac|mp4|webm|aif|aiff)$/i;

export function isAudioFile(f: File): boolean {
  return f.type.startsWith("audio/") || AUDIO_EXT.test(f.name);
}

export function fileId(f: { name: string; size: number; lastModified?: number }): string {
  return `${f.name}|${f.size}|${f.lastModified ?? 0}`;
}

export async function readMeta(blob: Blob): Promise<RawMeta> {
  const empty: RawMeta = {
    title: null,
    artist: null,
    album: null,
    artwork: null,
    container: null,
    codec: null,
    sampleRate: null,
    bitrate: null,
    channels: 2,
    lossless: false,
  };
  try {
    const m = await parseBlob(blob, { skipPostHeaders: true });
    const cover = selectCover(m.common.picture);
    return {
      title: m.common.title ?? null,
      artist: m.common.artist ?? null,
      album: m.common.album ?? null,
      artwork: cover ? new Blob([new Uint8Array(cover.data)], { type: cover.format || "image/jpeg" }) : null,
      container: m.format.container ?? null,
      codec: m.format.codec ?? null,
      sampleRate: m.format.sampleRate ?? null,
      bitrate: m.format.bitrate ?? null,
      channels: m.format.numberOfChannels ?? 2,
      lossless: !!m.format.lossless,
    };
  } catch {
    return empty;
  }
}

function stripExt(name: string) {
  return name.replace(/\.[a-z0-9]{2,5}$/i, "");
}

function formatLabel(fileName: string, meta: RawMeta): string {
  const ext = /\.([a-z0-9]{2,5})$/i.exec(fileName)?.[1]?.toUpperCase() ?? meta.container?.toUpperCase() ?? "AUDIO";
  return ext === "WAVE" ? "WAV" : ext === "OGA" ? "OGG" : ext;
}

export function buildInfo(id: string, fileName: string, size: number, meta: RawMeta, analysis: TrackAnalysis): TrackInfo {
  return {
    id,
    fileName,
    title: meta.title?.trim() || stripExt(fileName),
    artist: meta.artist?.trim() || null,
    album: meta.album?.trim() || null,
    artwork: meta.artwork ? URL.createObjectURL(meta.artwork) : null,
    format: formatLabel(fileName, meta),
    container: meta.container,
    codec: meta.codec,
    sampleRate: meta.sampleRate,
    bitrate: meta.bitrate,
    channels: meta.channels,
    size,
    duration: analysis.duration,
    lossless: meta.lossless,
  };
}

export function summarize(a: TrackAnalysis): TrackRecord["summary"] {
  return {
    duration: a.duration,
    bpm: a.bpmConfidence >= 0.05 ? a.bpm : 0,
    bpmUncertain: a.bpmUncertain,
    key: a.key?.camelot ?? null,
    keyName: a.key?.name ?? null,
    keyUncertain: a.key?.uncertain ?? true,
    energy: a.energy,
  };
}

export interface Prepared {
  info: TrackInfo;
  buffer: AudioBuffer | null;
  analysis: TrackAnalysis;
  meta: RawMeta;
  record: TrackRecord;
  cached: boolean;
}

export interface PrepareOpts {
  needBuffer: boolean;
  addedAt?: number;
  onStage?: (stage: "loading" | "analysing", label: string, progress: number) => void;
}

/**
 * Decode + analyse a file (or reuse the cached analysis from the local library).
 * All processing happens locally in the browser.
 */
export async function prepareTrack(blob: Blob, fileName: string, id: string, opts: PrepareOpts): Promise<Prepared> {
  const { needBuffer, onStage } = opts;
  const rec = await db.getTrack(id);
  let analysis = rec ? await db.getAnalysis(id) : undefined;
  if (analysis && analysis.version !== ANALYSIS_VERSION) analysis = undefined;
  let meta: RawMeta;
  const cached = !!(rec && analysis);
  if (rec && analysis) meta = rec.meta;
  else {
    onStage?.("loading", "READING TAGS", 0.02);
    meta = await readMeta(blob);
  }

  let buffer: AudioBuffer | null = null;
  if (needBuffer || !analysis) {
    onStage?.("loading", "DECODING AUDIO", 0.05);
    const data = await blob.arrayBuffer();
    try {
      buffer = await engine.decode(data);
    } catch {
      throw new Error("This browser could not decode the file. Try MP3, WAV, FLAC, OGG or M4A.");
    }
  }
  if (!analysis) {
    onStage?.("analysing", "ANALYSING", 0.1);
    analysis = await analyzeBuffer(buffer!, (v, s) => onStage?.("analysing", s, 0.1 + 0.9 * v));
  }
  const record: TrackRecord = rec ?? {
    id,
    fileName,
    size: blob.size,
    addedAt: opts.addedAt ?? Date.now(),
    meta,
    summary: summarize(analysis),
  };
  record.summary = summarize(analysis);
  if (!cached) {
    await db.putBlob(id, blob);
    await db.putAnalysis(id, analysis);
    await db.putTrack(record);
  }
  return {
    info: buildInfo(id, fileName, blob.size, meta, analysis),
    buffer: needBuffer ? buffer : null,
    analysis,
    meta,
    record,
    cached,
  };
}
