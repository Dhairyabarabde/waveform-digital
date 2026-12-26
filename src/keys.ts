/** Computer-keyboard controls: every letter, number and symbol key does something. Ignored while typing in a text box. */
import type { DeckId } from "./types";
import { autoLoop, bend, cueDown, cueUp, resetPitch, scaleLoop, seekDeck, setCrossfader, setPitch, toggleSync, togglePlay } from "./actions";
import { barAt, timeOfBar } from "./audio/grid";
import { structureOf } from "./audio/structure";
import { STYLES } from "./audio/automix";
import { engine } from "./audio/engine";
import { previewTransition, stopPreview } from "./audio/preview";
import { skipTransition, startAutomix, togglePauseAutomix } from "./audio/runtime";
import { MARK_LABEL, setMark, type MarkKind } from "./marks";
import { toggleRecording } from "./recorder";
import { getState, patchDeck, setAutomixSettings, toast, useStore } from "./store";

/** [keys, what it does] – shown in the cheat sheet */
export const KEY_HELP: [string, string][] = [
  ["Q W E R", "Deck 1: play · cue (hold) · sync · loop on/off at the chosen size"],
  ["Shift+R / Shift+E", "Deck 1: loop smaller / bigger (½ 1 2 4 8 16 32 beats)"],
  ["T G B", "Deck 1: jump to IN / DROP / OUT mark (sets it first if empty); Shift+T/G/B = set mark here"],
  ["D F  /  Shift+D F", "Deck 1: back / forward 1 bar  /  8 bars"],
  ["Shift+Z X C", "Deck 1: previous section · next section · restart song"],
  ["A S / Z X C", "Deck 1: slower · faster (hold)  /  kill low · mid · high"],
  ["P O I U", "Deck 2: same as deck 1 (play · cue · sync · loop); Shift+U / Shift+I = loop smaller / bigger"],
  ["Y H N", "Deck 2: IN / DROP / OUT marks; J ; = back / forward 1 bar; K L = slower / faster"],
  ["Shift+M < >", "Deck 2: previous section · next section · restart song"],
  ["Shift + A S / K L", "Pitch −/+ 0.2 %  (Shift+Q / P = reset pitch)"],
  ["← →  [ ]  \\", "Crossfader (Shift = bigger steps) · hard left / right · centre"],
  ["↑ ↓", "Master volume"],
  ["1 – 8", "Transition style: Smooth, Beat-matched, Long, Quick, Energy, Drop, Echo, Smart"],
  ["9  0  − =", "Beat match · Auto EQ · shorter / longer transition"],
  ["Space · Tab", "Start / pause automix · skip transition"],
  ["Enter · Shift+Enter · Esc", "Preview 1→2 · preview 2→1 · stop preview"],
];

const D1: Record<string, string> = { q: "play", w: "cue", e: "sync", r: "loop", t: "in", a: "slow", s: "fast", d: "back", f: "fwd", g: "drop", z: "low", x: "mid", c: "high", b: "out" };
const LOOP_SIZES = [0.5, 1, 2, 4, 8, 16, 32];
const loopIdx: [number, number] = [3, 3];
const D2_SHIFT_ALIAS: Record<string, string> = { "<": ",", ">": ".", ":": ";" };
const D2: Record<string, string> = { p: "play", o: "cue", i: "sync", u: "loop", y: "in", k: "slow", l: "fast", j: "back", ";": "fwd", h: "drop", m: "low", ",": "mid", ".": "high", n: "out" };
const MARK: Record<string, MarkKind> = { in: "mixIn", drop: "drop", out: "mixOut" };

function kill(id: DeckId, band: "low" | "mid" | "high") {
  const d = getState().decks[id];
  patchDeck(id, { [band]: d[band] < 0.05 ? 0.5 : 0 });
}

function seekBars(id: DeckId, n: number) {
  const a = getState().decks[id].analysis;
  if (!a) return;
  const pos = engine.position(id);
  if (a.bpmConfidence < 0.15) return seekDeck(id, Math.max(0, pos + n * 2));
  const k = barAt(a, pos);
  const base = n > 0 ? Math.floor(k + 1e-6) : Math.ceil(k - 1e-6);
  seekDeck(id, Math.max(0, timeOfBar(a, base + n)));
}

function seekSection(id: DeckId, dir: 1 | -1) {
  const a = getState().decks[id].analysis;
  if (!a) return;
  const pos = engine.position(id);
  const starts = [0, ...structureOf(a).map((x) => x.start)].sort((x, y) => x - y);
  const t = dir > 0 ? starts.find((x) => x > pos + 0.4) : [...starts].reverse().find((x) => x < pos - 1.2);
  if (t != null) seekDeck(id, t);
  else if (dir < 0) seekDeck(id, 0);
}

function markKey(id: DeckId, kind: MarkKind, forceSet: boolean) {
  const d = getState().decks[id];
  const t = d.track ? getState().marks[d.track.id]?.[kind] : undefined;
  if (!forceSet && t != null) {
    seekDeck(id, t);
    toast(`Deck ${id + 1} → ${MARK_LABEL[kind]}`);
  } else setMark(id, kind);
}

function loopSize(id: DeckId, dir: 1 | -1) {
  const i = Math.max(0, Math.min(LOOP_SIZES.length - 1, loopIdx[id] + dir));
  if (i === loopIdx[id]) return;
  loopIdx[id] = i;
  const d = getState().decks[id];
  if (d.loop.active) scaleLoop(id, dir > 0 ? 2 : 0.5);
  toast(`Deck ${id + 1} loop: ${LOOP_SIZES[i]} beat${LOOP_SIZES[i] === 1 ? "" : "s"}`);
}

function deckKey(id: DeckId, act: string, e: KeyboardEvent) {
  const pitch = getState().decks[id].pitch;
  if (e.shiftKey) {
    if (act === "slow") return setPitch(id, Math.max(-8, pitch - 0.2));
    if (act === "fast") return setPitch(id, Math.min(8, pitch + 0.2));
    if (act === "play" || act === "cue") return resetPitch(id);
    if (act === "loop") return loopSize(id, -1);
    if (act === "sync") return loopSize(id, 1);
    if (act === "back") return seekBars(id, -8);
    if (act === "fwd") return seekBars(id, 8);
    if (act === "low") return seekSection(id, -1);
    if (act === "mid") return seekSection(id, 1);
    if (act === "high") return seekDeck(id, 0);
    if (act === "in" || act === "drop" || act === "out") return e.repeat ? undefined : markKey(id, MARK[act], true);
    return;
  }
  switch (act) {
    case "play": return e.repeat ? undefined : togglePlay(id);
    case "cue": return e.repeat ? undefined : cueDown(id);
    case "sync": return e.repeat ? undefined : toggleSync(id);
    case "loop": return e.repeat ? undefined : autoLoop(id, LOOP_SIZES[loopIdx[id]]);
    case "slow": return bend(id, -1);
    case "fast": return bend(id, 1);
    case "back": return seekBars(id, -1);
    case "fwd": return seekBars(id, 1);
    case "low": case "mid": case "high": return e.repeat ? undefined : kill(id, act);
    case "in": case "drop": case "out": return e.repeat ? undefined : markKey(id, MARK[act], false);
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
    let k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (e.shiftKey && k in D2_SHIFT_ALIAS) k = D2_SHIFT_ALIAS[k];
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
