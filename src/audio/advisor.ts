/** Pure helpers: order songs for a set and recommend transition settings. */
import type { LibraryItem, TrackAnalysis, TransitionStyle } from "../types";
import { camelotDistance } from "./grid";

/** slowest to fastest, bending by up to 3% when a neighbour matches key / energy better */
export function arrange(items: LibraryItem[], after: LibraryItem | null): LibraryItem[] {
  // the detector can read a fast song at half speed, so compare those doubled
  const rest = items
    .filter((i) => i.bpm)
    .map((i) => ({ ...i, bpm: i.bpm! < 75 ? i.bpm! * 2 : i.bpm! }))
    .sort((a, b) => a.bpm - b.bpm);
  const out: LibraryItem[] = [];
  let prev = after;
  while (rest.length) {
    const ceiling = rest[0].bpm! * 1.03;
    let best = 0;
    let bestCost = Infinity;
    for (let i = 0; i < rest.length && rest[i].bpm! <= ceiling; i++) {
      const c = rest[i];
      const key = prev?.key && c.key ? Math.min(4, camelotDistance(prev.key, c.key)) : 2;
      const energy = prev?.energy != null && c.energy != null ? Math.abs(c.energy - prev.energy) : 2;
      const cost = key + energy * 0.5 + (c.bpm! / rest[0].bpm! - 1) * 30;
      if (cost < bestCost) {
        best = i;
        bestCost = cost;
      }
    }
    prev = rest.splice(best, 1)[0];
    out.push(prev);
  }
  // songs without a detected tempo go last
  return [...out, ...items.filter((i) => !i.bpm)];
}

export interface Advice {
  style: TransitionStyle;
  /** value for the transition length slider (seconds) */
  lengthSec: number;
  maxTempo: number | null;
  beatMatch: boolean;
  summary: string;
  reason: string;
}

export function advise(out: TrackAnalysis, inn: TrackAnalysis, outRate: number, hints?: { hasDrop?: boolean }): Advice {
  const bpm = out.bpm * outRate;
  const gap = Math.min(...[1, 2, 0.5].map((m) => Math.abs((bpm * m) / inn.bpm - 1))) * 100;
  const bars = (n: number) => Math.round((n * 240) / bpm);
  if (out.bpmConfidence < 0.25 || inn.bpmConfidence < 0.25)
    return { style: "smooth", lengthSec: 8, maxTempo: null, beatMatch: false, summary: "Smooth Blend · 8 s · no beat match", reason: "The beat is unclear in one song, so keep the overlap short." };
  if (gap > 6)
    return { style: "echo", lengthSec: bars(4), maxTempo: null, beatMatch: false, summary: "Echo Out · 4 bars · keep tempo", reason: `Tempo gap ${gap.toFixed(1)}% is too big to stretch.` };
  const maxTempo = gap <= 3 ? 3 : 6;
  const tail = `±${maxTempo}%`;
  const clash = !!out.key && !!inn.key && !out.key.uncertain && !inn.key.uncertain && camelotDistance(out.key.camelot, inn.key.camelot) > 1;
  if (hints?.hasDrop || (!clash && inn.energy >= out.energy && inn.events.some((e) => e.type === "drop")))
    return { style: "drop", lengthSec: bars(16), maxTempo, beatMatch: true, summary: `Drop Swap · 16 bars · ${tail}`, reason: hints?.hasDrop ? "You marked a drop to land on." : "The next song has a drop to land on." };
  const builds = inn.energy >= out.energy + 2 && inn.events.some((e) => e.type === "build");
  if (builds)
    return { style: "energy", lengthSec: bars(8), maxTempo, beatMatch: true, summary: `Energy Build · 8 bars · ${tail}`, reason: "The next song is stronger and has a build or drop." };
  if (gap <= 3 && !clash)
    // Long Blend doubles the slider value, so ask for half of 16 bars
    return { style: "long", lengthSec: Math.round(bars(16) / 2), maxTempo, beatMatch: true, summary: `Long Blend · 16 bars · ${tail}`, reason: `Tempos are close (${gap.toFixed(1)}% apart).` };
  return { style: "beatmatch", lengthSec: bars(8), maxTempo, beatMatch: true, summary: `Beatmatched · 8 bars · ${tail}`, reason: clash ? "Keys clash, so keep the overlap short." : `Tempo gap is ${gap.toFixed(1)}%.` };
}
