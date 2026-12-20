/**
 * Automix runtime – a state machine driven by the audio clock.
 *
 *   waiting -> preparing -> transitioning -> complete
 *
 * Transition progress is derived from the OUTGOING deck's playback position (not a wall-clock timer),
 * so seeking, pitch changes, pausing and tempo ramps can never desynchronise the crossfade.
 */
import type { AutomixPhase, DeckId, DeckState, TransitionPlan } from "../types";
import { getState, patchDeck, setAutomixSettings, setRuntime, toast, useStore, type State } from "../store";
import { automation, planTransition } from "./automix";
import { crossfaderGains, engine } from "./engine";
import { clamp, lerp, smoothstep } from "./grid";
import { fmtTime } from "../utils/format";

const PREP_LEAD = 12; // seconds before the start to begin preparing the incoming deck
const LOOKAHEAD = 0.45; // schedule the incoming start this far ahead (audio clock)
const MIN_LEAD = 3; // earliest the planner may start a transition after "now"

interface EqSnap {
  low: number;
  mid: number;
  high: number;
  filter: number;
  echo: number;
}

const eqOf = (d: DeckState): EqSnap => ({ low: d.low, mid: d.mid, high: d.high, filter: d.filter, echo: d.echo });
const outSide = (d: DeckId) => (d === 0 ? -1 : 1);

let plan: TransitionPlan | null = null;
let sig = "";
let snap: { out: EqSnap; inn: EqSnap } | null = null;
let manualX = false;
let startCtx = 0;
let finishRamp: { t0: number; p0: number; dur: number } | null = null;
let xRamp: { from: number; to: number; t0: number; dur: number } | null = null;
let restore: { deck: DeckId; from: number; t0: number; dur: number; last: number } | null = null;
let pausedList: DeckId[] = [];
let prevPhase: AutomixPhase = "waiting";

const ready = (s: State, i: number) => s.decks[i].status === "ready" && !!s.decks[i].analysis;

function audibility(s: State, i: DeckId) {
  const g = crossfaderGains(s.crossfader, s.settings.crossfaderCurve)[i];
  return g * Math.pow(s.decks[i].fader, 1.6);
}

function setCrossfader(v: number) {
  const x = clamp(v, -1, 1);
  if (Math.abs(getState().crossfader - x) > 1e-4) useStore.setState({ crossfader: x });
}

function patchEq(id: DeckId, f: EqSnap) {
  const d = getState().decks[id];
  if (
    Math.abs(d.low - f.low) > 0.002 ||
    Math.abs(d.mid - f.mid) > 0.002 ||
    Math.abs(d.high - f.high) > 0.002 ||
    Math.abs(d.filter - f.filter) > 0.002 ||
    Math.abs(d.echo - f.echo) > 0.002
  )
    patchDeck(id, { low: f.low, mid: f.mid, high: f.high, filter: f.filter, echo: f.echo });
}

function neededRange(pct: number, cur: number) {
  let r = cur;
  for (const c of [6, 10, 16, 25, 50]) {
    if (Math.abs(pct) <= r) break;
    if (c > r) r = c;
  }
  return r;
}

function signature(s: State, outId: DeckId, inId: DeckId) {
  const a = s.automix;
  return [
    s.decks[outId].track?.id,
    s.decks[inId].track?.id,
    a.style,
    a.lengthSec,
    a.beatMatch,
    s.settings.maxTempo,
    engine.nominalRate(outId).toFixed(3),
    JSON.stringify(s.marks[s.decks[outId].track?.id ?? ""] ?? 0),
    JSON.stringify(s.marks[s.decks[inId].track?.id ?? ""] ?? 0),
  ].join("|");
}

function cancelPrep() {
  if (plan && snap) {
    patchDeck(plan.inDeck, { ...snap.inn, syncLock: false });
    patchDeck(plan.outDeck, { ...snap.out });
  }
  snap = null;
  xRamp = null;
  setRuntime({ phase: "waiting", progress: 0 });
}

function hardReset(phase: AutomixPhase, message: string) {
  const rt = getState().runtime;
  if (plan && snap && (rt.phase === "preparing" || rt.phase === "transitioning")) {
    patchDeck(plan.inDeck, { ...snap.inn, syncLock: false });
    patchDeck(plan.outDeck, { ...snap.out });
    engine.setCorr(plan.inDeck, 0);
  }
  plan = null;
  snap = null;
  sig = "";
  finishRamp = null;
  xRamp = null;
  manualX = false;
  setRuntime({
    phase,
    plan: null,
    progress: 0,
    timeToStart: null,
    timeLeft: null,
    manualCrossfader: false,
    phaseErrorMs: null,
    message,
  });
}

// ---------------------------------------------------------------------------- phases

function prepare(s: State, p: TransitionPlan) {
  const dOut = s.decks[p.outDeck];
  const dIn = s.decks[p.inDeck];
  const am = s.automix;
  snap = { out: eqOf(dOut), inn: eqOf(dIn) };
  manualX = false;
  finishRamp = null;
  restore = null;
  const target = outSide(p.outDeck);
  if (Math.abs(s.crossfader - target) > 0.01) xRamp = { from: s.crossfader, to: target, t0: performance.now(), dur: 1200 };
  engine.setLoop(p.inDeck, { active: false, start: 0, end: 0 });
  engine.seek(p.inDeck, p.inStart);
  const patch: Partial<DeckState> = {
    finished: false,
    syncLock: p.mode === "beatmatch",
    loop: { active: false, start: 0, end: 0, beats: null },
  };
  const pct = p.mode === "beatmatch" ? (p.rateIn - 1) * 100 : 0;
  patch.pitch = pct;
  patch.pitchRange = neededRange(pct, dIn.pitchRange);
  if (am.autoGain && dOut.analysis && dIn.analysis)
    patch.autoGainDb = clamp(dOut.analysis.loudnessDb + dOut.autoGainDb - dIn.analysis.loudnessDb, -9, 6);
  if (dIn.fader < 0.5) patch.fader = 1;
  if (am.autoEq) Object.assign(patch, automation(p.style, 0, true).inn);
  patchDeck(p.inDeck, patch);
  patchDeck(p.outDeck, { syncLock: false });
  setRuntime({ phase: "preparing", manualCrossfader: false, progress: 0, message: "Preparing phrase alignment." });
}

function startTransition(p: TransitionPlan) {
  const posOut = engine.position(p.outDeck);
  const rate = Math.max(0.05, engine.nominalRate(p.outDeck));
  const tts = Math.max(0.004, (p.outStart - posOut) / rate);
  startCtx = engine.now() + tts;
  engine.playAt(p.inDeck, startCtx, p.inStart, 0.002);
  setRuntime({ phase: "transitioning", progress: 0, message: "Crossfade in progress." });
}

function abort(msg: string) {
  toast(`Automix: ${msg}`, "error");
  hardReset("waiting", msg);
}

function complete() {
  const p = plan;
  if (!p) return;
  const s = getState();
  const out = p.outDeck;
  const inn = p.inDeck;
  let outStillPlaying = false;
  if (manualX) {
    const g = crossfaderGains(s.crossfader, s.settings.crossfaderCurve)[out] * Math.pow(s.decks[out].fader, 1.6);
    outStillPlaying = g > 0.02 && engine.isPlaying(out);
  }
  if (!outStillPlaying) engine.pause(out);
  const am = s.automix;
  patchDeck(out, { ...(snap && am.autoEq ? snap.out : {}), finished: !outStillPlaying, syncLock: false });
  patchDeck(inn, { ...(snap && am.autoEq ? snap.inn : {}), syncLock: false });
  engine.setCorr(inn, 0);
  if (!manualX) setCrossfader(outSide(inn));
  const cur = getState().decks[inn].pitch;
  if (s.settings.restoreTempo && p.mode === "beatmatch" && Math.abs(cur) > 0.02)
    restore = { deck: inn, from: cur, t0: performance.now(), dur: 14000, last: cur };
  const done = s.runtime.completed + 1;
  plan = null;
  snap = null;
  sig = "";
  finishRamp = null;
  setRuntime({
    phase: "complete",
    plan: null,
    progress: 1,
    timeToStart: null,
    timeLeft: null,
    completed: done,
    manualCrossfader: false,
    message: `Transition complete – DECK ${inn + 1} is now live.`,
  });
}

function tickTransition(s: State) {
  const p = plan!;
  const now = engine.now();
  const out = p.outDeck;
  const inn = p.inDeck;
  const posOut = engine.position(out);
  const rate = Math.max(0.05, engine.nominalRate(out));
  let prog = now < startCtx ? 0 : clamp((posOut - p.outStart) / (p.outEnd - p.outStart), 0, 1);
  if (finishRamp) {
    const q = clamp((performance.now() - finishRamp.t0) / finishRamp.dur, 0, 1);
    prog = Math.max(prog, lerp(finishRamp.p0, 1, q));
  }
  if (now > startCtx + 0.4) {
    if (!engine.isPlaying(inn)) return abort("the incoming deck was stopped.");
    if (!engine.isPlaying(out) && prog < 1) {
      if (posOut >= engine.duration(out) - 0.6) prog = 1;
      else return abort("the outgoing deck was stopped.");
    }
  }
  const fr = automation(p.style, prog, s.automix.autoEq);
  if (!manualX && !xRamp) setCrossfader(lerp(outSide(out), outSide(inn), fr.x));
  if (s.automix.autoEq) {
    patchEq(out, fr.out);
    patchEq(inn, fr.inn);
  }
  setRuntime({
    progress: Math.round(prog * 500) / 500,
    timeLeft: Math.round(Math.max(0, (p.outEnd - posOut) / rate) * 10) / 10,
    timeToStart: 0,
    manualCrossfader: manualX,
  });
  if (prog >= 1) complete();
}

function tickPlanning(s: State) {
  const rt = s.runtime;
  const decks = s.decks;
  let outId: DeckId | null = null;
  if (plan && rt.phase === "preparing") outId = plan.outDeck;
  else {
    const pl = ([0, 1] as DeckId[]).filter((i) => decks[i].playing && ready(s, i));
    if (pl.length === 1) outId = pl[0];
    else if (pl.length === 2) outId = audibility(s, 0) >= audibility(s, 1) ? 0 : 1;
  }
  const keepComplete = rt.phase === "complete";
  const idle = (message: string) => {
    if (plan && rt.phase === "preparing") cancelPrep();
    plan = null;
    sig = "";
    setRuntime({
      phase: keepComplete ? "complete" : "waiting",
      plan: null,
      timeToStart: null,
      timeLeft: null,
      progress: keepComplete ? 1 : 0,
      message: keepComplete && rt.message.startsWith("Transition complete") ? rt.message : message,
    });
  };
  if (outId === null) {
    const n = [0, 1].filter((i) => ready(s, i)).length;
    return idle(n === 0 ? "Load tracks onto both decks." : "Press START AUTOMIX or play a deck.");
  }
  const inId = (1 - outId) as DeckId;
  const dIn = decks[inId];
  if (dIn.status === "loading" || dIn.status === "analysing") return idle(`DECK ${inId + 1} is still being analysed.`);
  if (!ready(s, inId)) return idle(`Load a track onto DECK ${inId + 1} to continue the mix.`);
  if (dIn.finished) return idle(`DECK ${inId + 1} has finished – load a new track or rewind it.`);
  if (dIn.playing) return idle("Both decks are playing – automix waits for a free deck.");

  const aOut = decks[outId].analysis!;
  const aIn = dIn.analysis!;
  const pos = engine.position(outId);
  const rate = Math.max(0.05, engine.nominalRate(outId));
  const newSig = signature(s, outId, inId);
  if (plan && sig !== newSig) {
    if (rt.phase === "preparing") cancelPrep();
    plan = null;
  }
  const build = (minLead: number, immediate = false) =>
    planTransition({
      outDeck: outId!,
      inDeck: inId,
      out: aOut,
      inn: aIn,
      outId: decks[outId!].track!.id,
      inId: dIn.track!.id,
      outPos: pos,
      outRate: rate,
      style: s.automix.style,
      lengthSec: s.automix.lengthSec,
      beatMatch: s.automix.beatMatch,
      maxTempoPct: s.settings.maxTempo,
      marks: { out: s.marks[decks[outId!].track!.id], inn: s.marks[dIn.track!.id] },
      minLead,
      immediate,
    });
  if (!plan || (rt.phase !== "preparing" && (plan.outStart - pos) / rate < 1.0)) {
    plan = build(MIN_LEAD);
    sig = newSig;
  }
  const p = plan;
  const tts = (p.outStart - pos) / rate;
  const phase: AutomixPhase = rt.phase === "complete" || rt.phase === "off" ? "waiting" : rt.phase;
  setRuntime({ plan: p, timeToStart: Math.round(tts * 10) / 10, timeLeft: null, phase: phase, message: "" });
  if (phase === "waiting" && tts <= PREP_LEAD) prepare(s, p);
  else if (phase === "preparing") {
    if (tts < -0.15) {
      cancelPrep();
      plan = null;
    } else if (tts <= LOOKAHEAD) startTransition(p);
  }
}

function stepRestore(s: State) {
  if (!restore) return;
  const d = s.decks[restore.deck];
  if (Math.abs(d.pitch - restore.last) > 0.01) {
    restore = null;
    return;
  }
  const q = clamp((performance.now() - restore.t0) / restore.dur, 0, 1);
  const v = restore.from * (1 - smoothstep(q));
  restore.last = v;
  patchDeck(restore.deck, { pitch: v });
  if (q >= 1) restore = null;
}

function stepXRamp() {
  if (!xRamp) return;
  const q = clamp((performance.now() - xRamp.t0) / xRamp.dur, 0, 1);
  setCrossfader(lerp(xRamp.from, xRamp.to, smoothstep(q)));
  if (q >= 1) xRamp = null;
}

export function automixTick() {
  const s = getState();
  stepRestore(s);
  stepXRamp();
  const rt = s.runtime;
  if (!s.automix.enabled) {
    if (rt.phase !== "off") hardReset("off", "Automix is off.");
    return;
  }
  if (rt.paused) return;
  if (rt.phase === "off") setRuntime({ phase: "waiting", message: "Automix armed." });
  if (plan && rt.phase === "transitioning") return tickTransition(s);
  tickPlanning(s);
}

// ---------------------------------------------------------------------------- user controls

export function setAutomixEnabled(on: boolean) {
  if (on) {
    setAutomixSettings({ enabled: true });
    setRuntime({ phase: "waiting", paused: false, message: "Automix armed." });
  } else {
    setAutomixSettings({ enabled: false });
    pausedList = [];
    hardReset("off", "Automix is off.");
    setRuntime({ paused: false });
  }
}

export function startAutomix() {
  const s = getState();
  engine.ensure();
  engine.resume();
  if (s.runtime.paused) return togglePauseAutomix();
  if (!s.automix.enabled) setAutomixEnabled(true);
  const readyIds = ([0, 1] as DeckId[]).filter((i) => ready(s, i));
  if (!readyIds.length) {
    toast("Drop a track onto a deck first.", "error");
    return;
  }
  if (!readyIds.some((i) => s.decks[i].playing)) {
    const first = readyIds.find((i) => !s.decks[i].finished) ?? readyIds[0];
    const d = s.decks[first];
    const dur = engine.duration(first);
    let pos = engine.position(first);
    if (pos >= dur - 2) pos = d.cue;
    engine.seek(first, pos);
    patchDeck(first, { finished: false });
    setCrossfader(outSide(first));
    engine.play(first);
  }
  if (readyIds.length < 2) toast("Load a second track so automix has something to mix into.");
}

export function togglePauseAutomix() {
  const s = getState();
  const rt = s.runtime;
  if (!s.automix.enabled) {
    toast("Turn AUTOMIX on first.");
    return;
  }
  if (!rt.paused) {
    pausedList = ([0, 1] as DeckId[]).filter((i) => engine.isPlaying(i));
    if (plan && rt.phase === "transitioning" && engine.now() < startCtx) {
      // incoming start was scheduled but has not happened yet – cancel it and re-schedule on resume
      engine.pause(plan.inDeck);
      pausedList = pausedList.filter((d) => d !== plan!.inDeck);
      prevPhase = "preparing";
    } else prevPhase = rt.phase === "paused" ? "waiting" : rt.phase;
    for (const d of pausedList) engine.pause(d);
    setRuntime({ paused: true, message: "Automix paused." });
  } else {
    engine.resume();
    const when = engine.now() + 0.1;
    for (const d of pausedList) engine.playAt(d, when, engine.position(d), 0.01);
    pausedList = [];
    setRuntime({ paused: false, phase: prevPhase === "paused" ? "waiting" : prevPhase, message: "" });
  }
}

export function skipTransition() {
  const s = getState();
  const rt = s.runtime;
  if (!s.automix.enabled) {
    toast("Turn AUTOMIX on first.");
    return;
  }
  if (rt.paused) {
    toast("Resume automix first.");
    return;
  }
  if (plan && rt.phase === "transitioning") {
    if (!finishRamp) finishRamp = { t0: performance.now(), p0: rt.progress, dur: 1400 };
    return;
  }
  const pl = ([0, 1] as DeckId[]).filter((i) => s.decks[i].playing && ready(s, i));
  if (!pl.length) {
    toast("Nothing is playing – press START AUTOMIX.");
    return;
  }
  const outId = pl.length === 1 ? pl[0] : audibility(s, 0) >= audibility(s, 1) ? 0 : 1;
  const inId = (1 - outId) as DeckId;
  if (!ready(s, inId) || s.decks[inId].playing) {
    toast(`Load a track onto DECK ${inId + 1} to mix into.`, "error");
    return;
  }
  if (rt.phase === "preparing") cancelPrep();
  const rate = Math.max(0.05, engine.nominalRate(outId));
  plan = planTransition({
    outDeck: outId,
    inDeck: inId,
    out: s.decks[outId].analysis!,
    inn: s.decks[inId].analysis!,
    outId: s.decks[outId].track!.id,
    inId: s.decks[inId].track!.id,
    outPos: engine.position(outId),
    outRate: rate,
    style: s.automix.style,
    lengthSec: s.automix.lengthSec,
    beatMatch: s.automix.beatMatch,
    maxTempoPct: s.settings.maxTempo,
    marks: { out: s.marks[s.decks[outId].track!.id], inn: s.marks[s.decks[inId].track!.id] },
    minLead: 1.2,
    immediate: true,
  });
  sig = signature(s, outId, inId);
  setRuntime({ plan, timeToStart: (plan.outStart - engine.position(outId)) / rate });
  prepare(getState(), plan);
}

export function noteManualCrossfader() {
  const rt = getState().runtime;
  xRamp = null;
  if (rt.phase === "transitioning" || rt.phase === "preparing") {
    manualX = true;
    setRuntime({ manualCrossfader: true });
  }
}

export function fmtPlanTime(t: number) {
  return fmtTime(t);
}
