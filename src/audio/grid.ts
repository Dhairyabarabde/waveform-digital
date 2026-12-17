import type { TrackAnalysis } from "../types";

/** Pure helpers for working with a track's beat grid. All times are in seconds of track time. */

export const barDuration = (a: TrackAnalysis) => a.beatPeriod * 4;
export const phraseDuration = (a: TrackAnalysis) => a.beatPeriod * 32;

/** fractional beat count since the first grid beat */
export const beatAt = (a: TrackAnalysis, t: number) => (t - a.firstBeat) / a.beatPeriod;
export const timeOfBeat = (a: TrackAnalysis, k: number) => a.firstBeat + k * a.beatPeriod;

/** fractional bar count relative to the first downbeat */
export const barAt = (a: TrackAnalysis, t: number) => (t - a.firstDownbeat) / barDuration(a);
export const timeOfBar = (a: TrackAnalysis, i: number) => a.firstDownbeat + i * barDuration(a);

/** fractional phrase (8 bar) count relative to phrase origin */
export const phraseAt = (a: TrackAnalysis, t: number) => (t - a.phraseOrigin) / phraseDuration(a);

export function snapBeat(a: TrackAnalysis, t: number, mode: "nearest" | "floor" | "ceil" = "nearest") {
  const k = beatAt(a, t);
  const r = mode === "nearest" ? Math.round(k) : mode === "floor" ? Math.floor(k + 1e-6) : Math.ceil(k - 1e-6);
  return timeOfBeat(a, r);
}

export function snapBar(a: TrackAnalysis, t: number, mode: "nearest" | "floor" | "ceil" = "nearest") {
  const k = barAt(a, t);
  const r = mode === "nearest" ? Math.round(k) : mode === "floor" ? Math.floor(k + 1e-6) : Math.ceil(k - 1e-6);
  return timeOfBar(a, r);
}

export function snapPhrase(a: TrackAnalysis, t: number, mode: "nearest" | "floor" | "ceil" = "nearest") {
  const k = phraseAt(a, t);
  const r = mode === "nearest" ? Math.round(k) : mode === "floor" ? Math.floor(k + 1e-6) : Math.ceil(k - 1e-6);
  return a.phraseOrigin + r * phraseDuration(a);
}

/** classify a bar-aligned time as phrase / half phrase / plain bar */
export function classifyBar(a: TrackAnalysis, t: number): "phrase" | "half-phrase" | "bar" | "none" {
  const bi = (t - a.phraseOrigin) / barDuration(a);
  const r = Math.round(bi);
  if (Math.abs(bi - r) > 0.06) return "none";
  const m = ((r % 8) + 8) % 8;
  if (m === 0) return "phrase";
  if (m === 4) return "half-phrase";
  return "bar";
}

/** 1-based bar number for display */
export const barNumber = (a: TrackAnalysis, t: number) => Math.round(barAt(a, t)) + 1;

/** mean bar energy (dB) between two times */
export function meanEnergyDb(a: TrackAnalysis, t0: number, t1: number): number {
  const { start, dur, energyDb } = a.bars;
  if (!energyDb.length) return -60;
  const i0 = Math.max(0, Math.floor((t0 - start) / dur));
  const i1 = Math.min(energyDb.length - 1, Math.max(i0, Math.ceil((t1 - start) / dur) - 1));
  let sum = 0;
  let n = 0;
  for (let i = i0; i <= i1; i++) {
    sum += Math.pow(10, energyDb[i] / 10);
    n++;
  }
  return n ? 10 * Math.log10(sum / n + 1e-12) : -60;
}

export const dbToGain = (db: number) => Math.pow(10, db / 20);
export const gainToDb = (g: number) => 20 * Math.log10(Math.max(g, 1e-6));
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (t: number) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};

/** Camelot wheel compatibility: same key, adjacent number (same letter) or relative major/minor */
export function camelotDistance(a: string, b: string): number {
  const pa = /^(\d+)([AB])$/.exec(a);
  const pb = /^(\d+)([AB])$/.exec(b);
  if (!pa || !pb) return 99;
  const na = parseInt(pa[1], 10);
  const nb = parseInt(pb[1], 10);
  let d = Math.abs(na - nb);
  d = Math.min(d, 12 - d);
  if (pa[2] === pb[2]) return d;
  return d + 1;
}
