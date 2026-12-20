/**
 * Automix planner – pure functions, no audio side effects.
 *
 * Given the outgoing track (position + tempo) and the incoming track, find the best
 * phrase-aligned transition window, decide whether the tempos can be beat-matched,
 * and describe the automation curves for the chosen transition style.
 */
import type { DeckId, TrackAnalysis, TrackMarks, TransitionPlan, TransitionStyle } from "../types";
import { advise } from "./advisor";
import {
  barAt,
  barDuration,
  barNumber,
  camelotDistance,
  classifyBar,
  clamp,
  lerp,
  meanEnergyDb,
  smoothstep,
  snapPhrase,
  timeOfBar,
} from "./grid";

export const STYLES: { id: TransitionStyle; label: string; desc: string }[] = [
  { id: "smooth", label: "Smooth Blend", desc: "Equal-power crossfade with a soft low-end hand-over." },
  { id: "beatmatch", label: "Beatmatched Mix", desc: "Tempo-locked mix on phrase boundaries with a hard bass swap." },
  { id: "long", label: "Long Blend", desc: "Double-length S-curve blend with filter sweeps." },
  { id: "quick", label: "Quick Cut", desc: "One-bar cut on the downbeat of a phrase boundary." },
  { id: "energy", label: "Energy Build", desc: "Incoming track enters filtered, then drops in at the end." },
  { id: "drop", label: "Drop Swap", desc: "Build both tracks, then swap exactly on the incoming drop." },
  { id: "echo", label: "Echo Out", desc: "Outgoing track echoes away as the new one slams in." },
  { id: "smart", label: "Smart Mix", desc: "Reads both songs' structure and picks the style, length and timing for you. Uses your IN / DROP / OUT points." },
];

export interface PlanInput {
  outDeck: DeckId;
  inDeck: DeckId;
  out: TrackAnalysis;
  inn: TrackAnalysis;
  outId: string;
  inId: string;
  outPos: number;
  outRate: number;
  style: TransitionStyle;
  lengthSec: number;
  beatMatch: boolean;
  maxTempoPct: number;
  /** minimum wall-clock seconds before the transition may begin */
  minLead: number;
  /** choose the earliest possible start instead of the best scoring one */
  immediate?: boolean;
  /** points placed by hand on the two tracks */
  marks?: { out?: TrackMarks; inn?: TrackMarks };
}

const BAR_OPTIONS = [1, 2, 4, 8, 16, 32, 64];

function nearestBars(x: number, min: number) {
  let best = BAR_OPTIONS[0];
  let bd = Infinity;
  for (const o of BAR_OPTIONS) {
    if (o < min) continue;
    const d = Math.abs(Math.log2(o / Math.max(0.25, x)));
    if (d < bd) {
      bd = d;
      best = o;
    }
  }
  return best;
}

const CLS_SCORE = { phrase: 1, "half-phrase": 0.75, bar: 0.45, none: 0.15 } as const;

export function planTransition(inp: PlanInput): TransitionPlan {
  const A = inp.out;
  const B = inp.inn;
  const rateA = Math.max(0.05, inp.outRate);
  const notes: string[] = [];
  const mOut = inp.marks?.out?.mixOut;
  const mIn = inp.marks?.inn?.mixIn;
  const mDrop = inp.marks?.inn?.drop;
  const manual: ("in" | "drop" | "out")[] = [];
  const smart = inp.style === "smart";
  let style: TransitionStyle = inp.style;
  let lengthSecIn = inp.lengthSec;
  let beatMatchOn = inp.beatMatch;
  let maxTempoPct = inp.maxTempoPct;
  if (smart) {
    const r = advise(A, B, rateA, { hasDrop: mDrop != null });
    style = r.style;
    lengthSecIn = r.lengthSec;
    beatMatchOn = r.beatMatch;
    if (r.maxTempo !== null) maxTempoPct = Math.min(maxTempoPct, r.maxTempo);
    notes.push(`Smart Mix chose ${r.summary}`, r.reason);
  }
  const effA = A.bpm * rateA;
  const gridOk = A.bpmConfidence >= 0.25 && B.bpmConfidence >= 0.25;

  // ---------------------------------------------------------------- tempo relation
  let mode: "beatmatch" | "blend" = "blend";
  let relation = 1;
  let rateB = 1;
  if (beatMatchOn && gridOk) {
    let best = { m: 1, rate: effA / B.bpm, dev: Infinity };
    for (const m of [1, 2, 0.5]) {
      const r = (effA * m) / B.bpm;
      const dev = Math.abs(r - 1) + (m === 1 ? 0 : 0.012);
      if (dev < best.dev) best = { m, rate: r, dev };
    }
    const pct = Math.abs(best.rate - 1) * 100;
    if (pct <= maxTempoPct + 1e-6) {
      mode = "beatmatch";
      relation = best.m;
      rateB = best.rate;
      const rel = best.m === 1 ? "" : best.m === 2 ? " (double-time relation)" : " (half-time relation)";
      notes.push(`Tempo shift of ${pct.toFixed(1)}% is within the ±${maxTempoPct}% limit${rel}`);
    } else {
      notes.push(`Tempo gap ${pct.toFixed(1)}% exceeds ±${maxTempoPct}% – clean blend, beat-matching skipped`);
    }
  } else if (!beatMatchOn) {
    notes.push("Beat match is off – clean blend at native tempo");
  } else {
    notes.push("Beat-grid confidence too low – clean blend, no forced beat-match");
  }

  // ---------------------------------------------------------------- length
  const barA = barDuration(A);
  const barWall = barA / rateA;
  let targetWall = lengthSecIn;
  if (style === "long") targetWall = clamp(Math.max(lengthSecIn * 2, 24), 8, 64);
  if (style === "quick") targetWall = barWall;
  const kA = A.key;
  const kB = B.key;
  let keyNote: string | null = null;
  if (kA && kB) {
    const dist = camelotDistance(kA.camelot, kB.camelot);
    const sure = !kA.uncertain && !kB.uncertain;
    if (dist <= 1) keyNote = `Keys ${kA.camelot} → ${kB.camelot} are harmonically compatible`;
    else if (sure && style !== "quick") {
      keyNote = `Keys ${kA.camelot} → ${kB.camelot} clash – overlap shortened`;
      targetWall = Math.max(4, targetWall * 0.65);
    } else keyNote = `Keys ${kA.camelot} → ${kB.camelot} (estimated)`;
    notes.push(keyNote);
  }

  let lengthBars: number | null = null;
  let lenA: number;
  const barsOpts = (min: number) => nearestBars(targetWall / barWall, min);
  if (mode === "beatmatch") {
    lengthBars = style === "quick" ? 1 : barsOpts(2);
    lenA = lengthBars * barA;
  } else {
    lenA = Math.max(style === "quick" ? 1.5 : 4, targetWall) * rateA;
  }

  // IN + DROP points fix the overlap length: the swap lands exactly on your drop
  const landF = style === "drop" ? 0.75 : style === "energy" ? 1 : null;
  if (landF && mIn != null && mDrop != null && mDrop > mIn) {
    const wantWall = (mDrop - mIn) / landF / rateB;
    if (wantWall >= 3 && wantWall <= 90) {
      lenA = wantWall * rateA;
      if (mode === "beatmatch") lengthBars = Math.max(1, Math.round(lenA / barA));
      notes.push(`Overlap length (${wantWall.toFixed(0)} s) is set by your IN and DROP points`);
    } else notes.push("Your IN and DROP points are too close or too far apart for one transition – automatic length used");
  }

  // ---------------------------------------------------------------- candidates
  const minStart = inp.outPos + inp.minLead * rateA;
  // a transition may run slightly past the last audible sample (the tail is silence anyway)
  const endLimit = A.audioEnd + Math.min(barA * 0.75, 2.5);
  const gridA = A.bpmConfidence >= 0.2;
  const enumerate = (len: number) => {
    const list: { t: number; cls: keyof typeof CLS_SCORE }[] = [];
    if (gridA) {
      const i0 = Math.ceil(barAt(A, minStart) - 1e-6);
      for (let i = i0; i < i0 + 5000; i++) {
        const t = timeOfBar(A, i);
        if (t + len > endLimit) break;
        if (t < 0) continue;
        list.push({ t, cls: classifyBar(A, t) });
      }
    } else {
      for (let t = Math.max(0, minStart); t + len <= endLimit; t += 1) list.push({ t, cls: "none" });
    }
    return list;
  };
  let cands = enumerate(lenA);
  let outForced = false;
  if (mOut != null) {
    if (mOut >= inp.outPos + 0.6 * rateA && mOut < endLimit) {
      cands = [{ t: mOut, cls: gridA ? classifyBar(A, mOut) : "none" }];
      outForced = true;
      manual.push("out");
      notes.push("Your OUT point is where the mix starts");
    } else notes.push("Your OUT point has already passed – automatic start used");
  }
  if (!cands.length) {
    // not enough track left: shrink the overlap
    if (mode === "beatmatch" && lengthBars) {
      for (let b = lengthBars; b >= 1 && !cands.length; b = Math.floor(b / 2)) {
        lengthBars = b;
        lenA = b * barA;
        cands = enumerate(lenA);
        if (b === 1) break;
      }
    } else {
      for (let f = 0.75; f > 0.15 && !cands.length; f -= 0.15) {
        lenA = Math.max(1.5, lenA * f);
        cands = enumerate(lenA);
      }
    }
    if (cands.length) notes.push("Track end is close – overlap shortened to fit");
  }
  if (!cands.length) {
    const t = Math.max(0, Math.min(minStart, A.audioEnd - 1));
    lenA = Math.max(0.5, A.audioEnd - t);
    cands = [{ t, cls: "none" }];
    notes.push("Outgoing track is about to end – starting the mix immediately");
  }

  // ---------------------------------------------------------------- incoming start point
  const lenWall = lenA / rateA;
  const lenB = lenWall * rateB;
  let inStart = Math.max(0, B.bpmConfidence >= 0.2 ? B.mixIn.start : B.audioStart);
  if (style === "energy" && B.bpmConfidence >= 0.2 && mDrop == null) {
    const drop = B.events.find((e) => (e.type === "drop" || e.type === "build") && e.time > B.audioStart + barDuration(B) * 3);
    if (drop) {
      const cand = snapPhrase(B, drop.time - lenB, "nearest");
      if (cand >= Math.max(0, B.audioStart - 0.25) && cand < drop.time) {
        inStart = cand;
        notes.push("Incoming build/drop lands at the end of the transition");
      }
    }
  }
  if (style === "drop" && B.bpmConfidence >= 0.2 && mDrop == null) {
    // the swap happens three quarters of the way through, so put the drop there
    const drop = B.events.find((e) => e.type === "drop" && e.time - lenB * 0.75 >= Math.max(0, B.audioStart - 0.25));
    if (drop) {
      inStart = Math.max(0, drop.time - lenB * 0.75);
      notes.push("Swap lands on the incoming drop");
    } else notes.push("No drop detected – swapping on the beat instead");
  }
  if (mIn != null) {
    inStart = mIn;
    manual.push("in");
    notes.push("Your IN point is where the new song starts");
  }
  if (mDrop != null) {
    if (landF) {
      if (mIn == null) inStart = Math.max(0, mDrop - lenB * landF);
      manual.push("drop");
      notes.push("The swap lands exactly on your DROP point");
    } else notes.push("Your DROP point is used by Drop Swap, Energy Build and Smart Mix");
  }
  const eB = meanEnergyDb(B, inStart, inStart + lenB);

  // ---------------------------------------------------------------- scoring
  let best = cands[0];
  let bestScore = -Infinity;
  let bestParts = { phrase: 0, structure: 0, endFit: 0, energy: 0, eA: 0 };
  const hasBreak = (t0: number, t1: number) => A.zones.some((z) => z.kind === "break" && z.start < t1 && z.end > t0);
  for (const c of cands) {
    const aEnd = c.t + lenA;
    const phrase = mode === "beatmatch" || gridA ? CLS_SCORE[c.cls] : 0.4;
    const inOutro = c.t >= A.mixOut.start - barA * 0.5;
    const prog = c.t / Math.max(1, A.audioEnd);
    const structure = inOutro ? 1 : Math.max(clamp((prog - 0.4) / 0.5, 0, 1) * 0.6, hasBreak(c.t, aEnd) ? 0.65 : 0);
    const gap = A.audioEnd - aEnd;
    const endFit = Math.exp(-Math.max(0, gap) / (barA * 8));
    const eA = meanEnergyDb(A, c.t, aEnd);
    const d = eB - eA;
    let energy: number;
    if (style === "energy") energy = d >= 0 ? (d <= 8 ? 1 : 0.7) : Math.exp(-Math.pow(d / 5, 2));
    else energy = Math.exp(-Math.pow(d / 7, 2));
    let extra = 0;
    if (smart && !outForced) {
      // two drops on top of each other sound bad; starting right after a breakdown sounds good
      if (A.events.some((e) => e.type === "drop" && e.time > c.t + barA && e.time < c.t + lenA * 0.85)) extra -= 0.22;
      if (A.sections.some((x) => x.type === "breakdown" && Math.abs(x.end - c.t) <= barA * 1.5)) extra += 0.08;
    }
    const total = 0.3 * phrase + 0.3 * structure + 0.2 * endFit + 0.2 * energy + extra - c.t * 1e-6;
    const score = inp.immediate ? -c.t : total;
    if (score > bestScore) {
      bestScore = score;
      best = c;
      bestParts = { phrase, structure, endFit, energy, eA };
    }
  }

  const outStart = best.t;
  const outEnd = outStart + lenA;
  const eA = bestParts.eA;
  if (best.cls === "phrase") notes.push(`Starts on an 8-bar phrase boundary (bar ${barNumber(A, outStart)})`);
  else if (best.cls === "half-phrase") notes.push(`Starts on a 4-bar boundary (bar ${barNumber(A, outStart)})`);
  else if (best.cls === "bar") notes.push(`Starts on a bar line (bar ${barNumber(A, outStart)})`);
  else notes.push("No usable bar grid on the outgoing track – time-based start");
  if (outStart >= A.mixOut.start - barA * 0.5) notes.push(A.mixOut.detected ? "Overlaps the detected outro of the outgoing track" : "Uses the final phrases of the outgoing track");
  const dE = eB - eA;
  notes.push(`Energy ${eA.toFixed(1)} dB → ${eB.toFixed(1)} dB (${dE >= 0 ? "+" : ""}${dE.toFixed(1)} dB)`);

  const phraseClass: TransitionPlan["phraseClass"] = best.cls;
  return {
    outDeck: inp.outDeck,
    inDeck: inp.inDeck,
    style: style,
    mode,
    relation,
    outBpm: effA,
    inBpm: B.bpm,
    targetBpm: mode === "beatmatch" ? effA : B.bpm,
    rateIn: rateB,
    tempoChangePct: (rateB - 1) * 100,
    outStart,
    outEnd,
    inStart,
    inEnd: inStart + lenB,
    lengthBars,
    lengthSec: lenWall,
    phraseClass,
    barNumber: gridA ? barNumber(A, outStart) : null,
    score: clamp(bestScore + best.t * 1e-6, 0, 1),
    candidates: cands.length,
    energyOut: eA,
    energyIn: eB,
    keyNote,
    notes,
    smart,
    manual,
    outTrackId: inp.outId,
    inTrackId: inp.inId,
  };
}

// ---------------------------------------------------------------------- automation curves

export interface EqFrame {
  low: number;
  mid: number;
  high: number;
  filter: number;
  echo: number;
}

export interface AutoFrame {
  /** 0..1 – where the crossfader is between the outgoing (0) and incoming (1) side */
  x: number;
  out: EqFrame;
  inn: EqFrame;
}

const FLAT: EqFrame = { low: 0.5, mid: 0.5, high: 0.5, filter: 0, echo: 0 };

const ramp = (p: number, a: number, b: number) => smoothstep((p - a) / (b - a));

export function automation(style: TransitionStyle, pRaw: number, eq: boolean): AutoFrame {
  const p = clamp(pRaw, 0, 1);
  let x = p;
  const out: EqFrame = { ...FLAT };
  const inn: EqFrame = { ...FLAT };
  switch (style) {
    case "smooth":
      x = p;
      inn.low = lerp(0.18, 0.5, ramp(p, 0.3, 0.7));
      out.low = lerp(0.5, 0.18, ramp(p, 0.3, 0.7));
      inn.high = lerp(0.35, 0.5, ramp(p, 0, 0.4));
      out.high = lerp(0.5, 0.35, ramp(p, 0.6, 1));
      break;
    case "smart":
    case "beatmatch":
      x = p;
      inn.low = p < 0.5 ? 0 : lerp(0, 0.5, ramp(p, 0.5, 0.54));
      out.low = p < 0.5 ? 0.5 : lerp(0.5, 0, ramp(p, 0.5, 0.54));
      inn.mid = lerp(0.35, 0.5, ramp(p, 0, 0.5));
      out.mid = lerp(0.5, 0.35, ramp(p, 0.5, 1));
      inn.high = lerp(0.3, 0.5, ramp(p, 0, 0.5));
      out.high = lerp(0.5, 0.3, ramp(p, 0.5, 1));
      break;
    case "long":
      x = smoothstep(p);
      inn.low = lerp(0.1, 0.5, ramp(p, 0.42, 0.68));
      out.low = lerp(0.5, 0.1, ramp(p, 0.42, 0.68));
      inn.filter = 0.4 * (1 - ramp(p, 0, 0.55));
      out.filter = -0.5 * ramp(p, 0.6, 1);
      break;
    case "quick":
      x = smoothstep((p - 0.2) / 0.6);
      inn.low = p < 0.45 ? 0 : 0.5;
      out.low = p < 0.45 ? 0.5 : 0;
      break;
    case "energy":
      x = Math.pow(p, 2);
      inn.filter = 0.8 * (1 - ramp(p, 0, 0.9));
      inn.low = p < 0.88 ? 0 : lerp(0, 0.5, ramp(p, 0.88, 0.92));
      out.low = p < 0.88 ? 0.5 : lerp(0.5, 0, ramp(p, 0.88, 0.92));
      out.filter = -0.75 * ramp(p, 0.2, 1);
      break;
    case "drop":
      x = p < 0.73 ? 0.45 * ramp(p, 0, 0.35) : lerp(0.45, 1, ramp(p, 0.73, 0.75));
      inn.low = p < 0.75 ? 0 : 0.5;
      inn.filter = p < 0.75 ? 0.55 * (1 - ramp(p, 0, 0.75)) : 0;
      out.low = p < 0.75 ? 0.5 : 0;
      out.filter = 0.65 * ramp(p, 0.45, 0.75);
      break;
    case "echo":
      x = ramp(p, 0.73, 0.77);
      out.echo = p < 0.76 ? 0.85 * ramp(p, 0.45, 0.65) : 0;
      out.low = lerp(0.5, 0.15, ramp(p, 0.55, 0.75));
      break;
  }
  if (!eq) return { x, out: { ...FLAT }, inn: { ...FLAT } };
  return { x, out, inn };
}
