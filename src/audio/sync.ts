/**
 * Deck synchronisation: tempo matching plus a phase-locked loop that nudges the follower's
 * playback rate so its beat grid stays aligned with the leader's.
 */
import type { DeckId } from "../types";
import { getState, patchDeck, useStore } from "../store";
import { engine } from "./engine";
import { clamp } from "./grid";

const RANGES = [6, 10, 16, 25, 50];

/** which beat relation (1:1, 2:1, 1:2) needs the smallest tempo change */
export function tempoRelation(effLeader: number, bpmFollower: number) {
  let best = { m: 1, rate: effLeader / bpmFollower };
  let bd = Math.abs(best.rate - 1);
  for (const m of [2, 0.5]) {
    const r = (effLeader * m) / bpmFollower;
    const d = Math.abs(r - 1) + 0.012;
    if (d < bd) {
      best = { m, rate: r };
      bd = d;
    }
  }
  return best;
}

/** beat phase of follower relative to leader, in leader beats, wrapped to [-0.5, 0.5) */
export function phaseError(f: DeckId, l: DeckId, m: number): number | null {
  const s = getState();
  const af = s.decks[f].analysis;
  const al = s.decks[l].analysis;
  if (!af || !al) return null;
  const bf = (engine.position(f) - af.firstBeat) / af.beatPeriod / m;
  const bl = (engine.position(l) - al.firstBeat) / al.beatPeriod;
  let d = bf - bl;
  d -= Math.round(d);
  return d;
}

/** instantly shift the follower so its beats line up with the leader's */
export function alignPhaseNow(f: DeckId) {
  const l = (1 - f) as DeckId;
  const s = getState();
  const af = s.decks[f].analysis;
  const al = s.decks[l].analysis;
  if (!af || !al || !engine.isPlaying(f) || !engine.isPlaying(l)) return;
  const rel = tempoRelation(al.bpm * engine.nominalRate(l), af.bpm);
  const phi = phaseError(f, l, rel.m);
  if (phi == null) return;
  engine.seek(f, engine.position(f) - phi * rel.m * af.beatPeriod);
}

let lastUi = 0;

export function syncTick(nowMs: number) {
  const s = getState();
  let shownMs: number | null = null;
  for (const f of [0, 1] as DeckId[]) {
    const l = (1 - f) as DeckId;
    const df = s.decks[f];
    const dl = s.decks[l];
    const af = df.analysis;
    const al = dl.analysis;
    if (!af || !al || df.status !== "ready" || dl.status !== "ready") {
      if (!df.syncLock) engine.setCorr(f, 0);
      continue;
    }
    const effL = al.bpm * engine.nominalRate(l);
    const rel = tempoRelation(effL, af.bpm);
    if (df.syncLock) {
      const pct = clamp((rel.rate - 1) * 100, -50, 50);
      if (Math.abs(pct - df.pitch) > 0.0005) {
        let range = df.pitchRange;
        while (Math.abs(pct) > range && range < 50) range = RANGES.find((r) => r > range) ?? 50;
        patchDeck(f, { pitch: pct, pitchRange: range });
      }
    }
    const both = engine.isRunning(f) && engine.isRunning(l);
    if (both) {
      const phi = phaseError(f, l, rel.m);
      if (phi != null) {
        const neutral = engine.decks[f].bend === 1 && engine.decks[f].jog == null;
        if (df.syncLock && neutral) {
          const corr = Math.abs(phi) < 0.0015 ? 0 : clamp((-phi * 37.5) / Math.max(40, effL), -0.03, 0.03);
          engine.setCorr(f, corr);
        } else engine.setCorr(f, 0);
        if (df.syncLock || (!dl.syncLock && f === 1)) shownMs = ((phi * 60) / Math.max(40, effL)) * 1000;
      }
    } else if (!df.syncLock) {
      engine.setCorr(f, 0);
    }
  }
  if (nowMs - lastUi > 100) {
    lastUi = nowMs;
    const cur = s.phaseMs;
    if ((cur == null) !== (shownMs == null) || (cur != null && shownMs != null && Math.abs(cur - shownMs) > 0.4)) {
      useStore.setState({ phaseMs: shownMs });
    }
  }
}
