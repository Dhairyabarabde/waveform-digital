/** Computer-keyboard controls: every letter, number and symbol key does something. Ignored while typing in a text box. */
import type { DeckId } from "./types";
import { autoLoop, bend, cueDown, cueUp, resetPitch, scaleLoop, seekDeck, setCrossfader, setPitch, toggleSync, togglePlay } from "./actions";
import { STYLES } from "./audio/automix";
import { engine } from "./audio/engine";
import { previewTransition, stopPreview } from "./audio/preview";
import { skipTransition, startAutomix, togglePauseAutomix } from "./audio/runtime";
import { setMark, type MarkKind } from "./marks";
import { toggleRecording } from "./recorder";
import { getState, patchDeck, setAutomixSettings, useStore } from "./store";

/** [keys, what it does] – shown in the cheat sheet */
export const KEY_HELP: [string, string][] = [
  ["Q W E R T", "Deck 1: play · cue (hold) · sync · loop 4 beats on/off · set IN"],
  ["A S D F G", "Deck 1: slower · faster (hold) · back 8 s · forward 8 s · set DROP"],
  ["Z X C V B", "Deck 1: kill low · mid · high  |  V = auto gain  |  B = set OUT"],
  ["P O I U Y", "Deck 2: play · cue (hold) · sync · loop 4 beats on/off · set IN"],
  ["L K J ; H", "Deck 2: faster · slower (hold) · back 8 s · forward 8 s · set DROP"],
  ["M , . / N", "Deck 2: kill low · mid · high  |  / = REC  |  N = set OUT"],
  ["Shift + A S / K L", "Pitch −/+ 0.2 %  (Shift+Q / P = reset pitch)"],
  ["Shift + R T / U Y", "Loop ½× / 2×"],
  ["← →  [ ]  \\", "Crossfader (Shift = bigger steps) · hard left / right · centre"],
  ["↑ ↓", "Master volume"],
  ["1 – 8", "Transition style: Smooth, Beat-matched, Long, Quick, Energy, Drop, Echo, Smart"],
  ["9  0  − =", "Beat match · Auto EQ · shorter / longer transition"],
  ["Space · Tab", "Start / pause automix · skip transition"],
  ["Enter · Shift+Enter · Esc", "Preview 1→2 · preview 2→1 · stop preview"],
];

const D1: Record<string, string> = { q: "play", w: "cue", e: "sync", r: "loop", t: "in", a: "slow", s: "fast", d: "back", f: "fwd", g: "drop", z: "low", x: "mid", c: "high", b: "out" };
const D2: Record<string, string> = { p: "play", o: "cue", i: "sync", u: "loop", y: "in", k: "slow", l: "fast", j: "back", ";": "fwd", h: "drop", m: "low", ",": "mid", ".": "high", n: "out" };
const MARK: Record<string, MarkKind> = { in: "mixIn", drop: "drop", out: "mixOut" };

function kill(id: DeckId, band: "low" | "mid" | "high") {
  const d = getState().decks[id];
  patchDeck(id, { [band]: d[band] < 0.05 ? 0.5 : 0 });
}

function deckKey(id: DeckId, act: string, e: KeyboardEvent) {
  const pitch = getState().decks[id].pitch;
  if (e.shiftKey) {
    if (act === "slow") return setPitch(id, Math.max(-8, pitch - 0.2));
    if (act === "fast") return setPitch(id, Math.min(8, pitch + 0.2));
    if (act === "play" || act === "cue") return resetPitch(id);
    if (act === "loop") return scaleLoop(id, 0.5);
    if (act === "in") return scaleLoop(id, 2);
  }
  switch (act) {
    case "play": return e.repeat ? undefined : togglePlay(id);
    case "cue": return e.repeat ? undefined : cueDown(id);
    case "sync": return e.repeat ? undefined : toggleSync(id);
    case "loop": return e.repeat ? undefined : autoLoop(id, 4);
    case "slow": return bend(id, -1);
    case "fast": return bend(id, 1);
    case "back": return seekDeck(id, Math.max(0, engine.position(id) - 8));
    case "fwd": return seekDeck(id, engine.position(id) + 8);
    case "low": case "mid": case "high": return e.repeat ? undefined : kill(id, act);
    case "in": case "drop": case "out": return e.repeat ? undefined : setMark(id, MARK[act]);
  }
}

export function initKeys() {
  const typing = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (!t) return false;
    if (t.tagName === "INPUT") return !/range|checkbox|button/.test((t as HTMLInputElement).type);
    return t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable;
  };
  const down = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const s = getState();
    const step = e.shiftKey ? 0.25 : 0.08;
    let used = true;
    if (k in D1) deckKey(0, D1[k], e);
    else if (k in D2) deckKey(1, D2[k], e);
    else if (k === "ArrowLeft") setCrossfader(s.crossfader - step);
    else if (k === "ArrowRight") setCrossfader(s.crossfader + step);
    else if (k === "[") setCrossfader(-1);
    else if (k === "]") setCrossfader(1);
    else if (k === "\\") setCrossfader(0);
    else if (k === "ArrowUp") useStore.setState({ master: Math.min(1, s.master + 0.03) });
    else if (k === "ArrowDown") useStore.setState({ master: Math.max(0, s.master - 0.03) });
    else if (k >= "1" && k <= "8" && k.length === 1) setAutomixSettings({ style: STYLES[Number(k) - 1].id });
    else if (k === "9") setAutomixSettings({ beatMatch: !s.automix.beatMatch });
    else if (k === "0") setAutomixSettings({ autoEq: !s.automix.autoEq });
    else if (k === "v") setAutomixSettings({ autoGain: !s.automix.autoGain });
    else if (k === "-") setAutomixSettings({ lengthSec: Math.max(4, s.automix.lengthSec - 2) });
    else if (k === "=" || k === "+") setAutomixSettings({ lengthSec: Math.min(64, s.automix.lengthSec + 2) });
    else if (k === "/") { if (!e.repeat) toggleRecording(); }
    else if (k === " ") { if (!e.repeat) (s.runtime.phase === "off" || !s.automix.enabled ? startAutomix : togglePauseAutomix)(); }
    else if (k === "Tab") { if (!e.repeat) skipTransition(); }
    else if (k === "Enter") { if (!e.repeat) void previewTransition(e.shiftKey ? 1 : 0); }
    else if (k === "Escape") stopPreview();
    else used = false;
    if (used) e.preventDefault();
  };
  const up = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    if (D1[k] === "cue") cueUp(0);
    else if (D2[k] === "cue") cueUp(1);
    else if (k in D1 && (D1[k] === "slow" || D1[k] === "fast")) bend(0, 0);
    else if (k in D2 && (D2[k] === "slow" || D2[k] === "fast")) bend(1, 0);
  };
  window.addEventListener("keydown", down);
  window.addEventListener("keyup", up);
  return () => {
    window.removeEventListener("keydown", down);
    window.removeEventListener("keyup", up);
  };
}
