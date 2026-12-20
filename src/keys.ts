/** Computer-keyboard controls. Ignored while typing in a text box. */
import type { DeckId } from "./types";
import { bend, cueDown, cueUp, setCrossfader, toggleSync, togglePlay } from "./actions";
import { skipTransition, startAutomix, togglePauseAutomix } from "./audio/runtime";
import { getState, useStore } from "./store";

export const KEY_HELP: [string, string][] = [
  ["Q / P", "Play – deck 1 / 2"],
  ["W / O", "Cue (hold) – deck 1 / 2"],
  ["E / I", "Sync – deck 1 / 2"],
  ["A S / K L", "Nudge slower / faster (hold) – deck 1 / 2"],
  ["← →  or  Z X", "Crossfader (C = centre)"],
  ["↑ ↓", "Master volume"],
  ["Space", "Start / pause automix"],
  ["N", "Skip transition"],
];

const PLAY: Record<string, DeckId> = { q: 0, p: 1 };
const CUE: Record<string, DeckId> = { w: 0, o: 1 };
const SYNC: Record<string, DeckId> = { e: 0, i: 1 };
const BEND: Record<string, [DeckId, number]> = { a: [0, -1], s: [0, 1], k: [1, -1], l: [1, 1] };

export function initKeys() {
  const typing = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable) && !(t as HTMLInputElement).type?.match(/range|checkbox/);
  };
  const down = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const step = e.shiftKey ? 0.2 : 0.08;
    const s = getState();
    let used = true;
    if (k in PLAY) {
      if (!e.repeat) togglePlay(PLAY[k]);
    } else if (k in CUE) {
      if (!e.repeat) cueDown(CUE[k]);
    } else if (k in SYNC) {
      if (!e.repeat) toggleSync(SYNC[k]);
    } else if (k in BEND) bend(BEND[k][0], BEND[k][1]);
    else if (k === "ArrowLeft" || k === "z") setCrossfader(s.crossfader - step);
    else if (k === "ArrowRight" || k === "x") setCrossfader(s.crossfader + step);
    else if (k === "c") setCrossfader(0);
    else if (k === "ArrowUp") useStore.setState({ master: Math.min(1, s.master + 0.03) });
    else if (k === "ArrowDown") useStore.setState({ master: Math.max(0, s.master - 0.03) });
    else if (k === " ") {
      if (!e.repeat) (s.runtime.phase === "off" || !s.automix.enabled ? startAutomix : togglePauseAutomix)();
    } else if (k === "n") {
      if (!e.repeat) skipTransition();
    } else used = false;
    if (used) e.preventDefault();
  };
  const up = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    if (k in CUE) cueUp(CUE[k]);
    else if (k in BEND) bend(BEND[k][0], 0);
  };
  window.addEventListener("keydown", down);
  window.addEventListener("keyup", up);
  return () => {
    window.removeEventListener("keydown", down);
    window.removeEventListener("keyup", up);
  };
}
