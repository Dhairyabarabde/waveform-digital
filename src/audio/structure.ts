/** Song structure for display and planning, derived from the analysis (no re-analysis needed). */
import type { TrackAnalysis } from "../types";
import { barDuration } from "./grid";

export type SegType = "intro" | "build" | "drop" | "breakdown" | "outro";

export interface Segment {
  type: SegType;
  start: number;
  end: number;
}

export const SEG_COLORS: Record<SegType, string> = {
  intro: "#5aa9ff",
  build: "#58d69b",
  drop: "#ffb347",
  breakdown: "#b19cff",
  outro: "#ff6a5a",
};

const cache = new WeakMap<TrackAnalysis, Segment[]>();

export function structureOf(a: TrackAnalysis): Segment[] {
  const hit = cache.get(a);
  if (hit) return hit;
  const bar = a.bpmConfidence >= 0.15 ? barDuration(a) : 2;
  const out: Segment[] = [];
  for (const s of a.sections) if (s.type === "intro" || s.type === "outro" || s.type === "breakdown") out.push({ type: s.type, start: s.start, end: s.end });
  const outro = a.sections.find((s) => s.type === "outro");
  const limit = outro ? outro.start : a.audioEnd;
  const evs = [...a.events].sort((x, y) => x.time - y.time);
  const breaks = out.filter((s) => s.type === "breakdown");
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i];
    const next = evs[i + 1];
    if (e.type === "build") {
      const drop = evs.slice(i + 1).find((x) => x.type === "drop" && x.time - e.time <= bar * 16);
      out.push({ type: "build", start: e.time, end: Math.min(limit, drop ? drop.time : e.time + bar * 8) });
    } else if (e.type === "drop") {
      const stop = [next?.time, ...breaks.filter((b) => b.start > e.time + bar).map((b) => b.start), limit].filter((v): v is number => v != null && v > e.time + bar);
      out.push({ type: "drop", start: e.time, end: Math.min(e.time + bar * 16, ...stop) });
    } else if (!breaks.some((b) => e.time >= b.start - bar && e.time <= b.end)) {
      out.push({ type: "breakdown", start: e.time, end: Math.min(limit, next ? next.time : e.time + bar * 8) });
    }
  }
  out.sort((x, y) => x.start - y.start || x.end - y.end);
  // no overlaps: a segment ends where the next one starts
  for (let i = 0; i < out.length - 1; i++) if (out[i].end > out[i + 1].start) out[i] = { ...out[i], end: out[i + 1].start };
  const res = out.filter((s) => s.end - s.start >= 0.5);
  cache.set(a, res);
  return res;
}

/** first drop after the intro, or null */
export function firstDrop(a: TrackAnalysis): number | null {
  const bar = a.bpmConfidence >= 0.15 ? barDuration(a) : 2;
  const d = a.events.find((e) => e.type === "drop" && e.time > a.audioStart + bar * 3);
  return d ? d.time : null;
}
