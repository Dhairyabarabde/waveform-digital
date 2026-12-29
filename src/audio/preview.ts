/** Listen to a planned transition before using it. Runs on its own mini mixer, never touches the live decks. */
import type { DeckId } from "../types";
import { getState, toast, useStore } from "../store";
import { crossfaderGains, eqKnobToDb, engine } from "./engine";
import { automation, planTransition } from "./automix";
import { clamp, dbToGain, lerp } from "./grid";

let stopFns: (() => void)[] = [];
let endTimer = 0;
let previewContext: AudioContext | null = null;

async function getPreviewContext(deviceId: string): Promise<AudioContext> {
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = previewContext ?? new AC({ latencyHint: "interactive" });
  previewContext = ctx;
  try {
    const sinkCtx = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (sinkCtx.setSinkId) {
      await sinkCtx.setSinkId(deviceId === "default" ? "" : deviceId);
    } else if (deviceId !== "default") {
      throw new Error("Separate output unsupported");
    }
    if (ctx.state !== "running") await ctx.resume();
    return ctx;
  } catch (error) {
    if (previewContext === ctx) previewContext = null;
    void ctx.close().catch(() => undefined);
    throw error;
  }
}

export function stopPreview() {
  window.clearTimeout(endTimer);
  for (const f of stopFns) {
    try {
      f();
    } catch {
      /* already stopped */
    }
  }
  stopFns = [];
  if (previewContext) {
    const ctx = previewContext;
    previewContext = null;
    void ctx.close().catch(() => undefined);
  }
  if (getState().preview != null) useStore.setState({ preview: null });
}

export async function previewTransition(outId: DeckId) {
  if (getState().preview != null) return stopPreview();
  const inId: DeckId = outId === 0 ? 1 : 0;
  const s = getState();
  const dO = s.decks[outId];
  const dI = s.decks[inId];
  const bufA = engine.getBuffer(outId);
  const bufB = engine.getBuffer(inId);
  if (!dO.analysis || !dI.analysis || dO.status !== "ready" || dI.status !== "ready" || !bufA || !bufB)
    return toast("Load a song on both decks first.", "error");
  engine.ensure();
  let ctx: AudioContext;
  try {
    ctx = await getPreviewContext(s.settings.previewDeviceId);
  } catch {
    return toast("Could not open the headphone output. Check Settings and reconnect the device.", "error");
  }

  const rateA = Math.max(0.05, engine.nominalRate(outId));
  const plan = planTransition({
    outDeck: outId,
    inDeck: inId,
    out: dO.analysis,
    inn: dI.analysis,
    outId: dO.track!.id,
    inId: dI.track!.id,
    outPos: engine.position(outId),
    outRate: rateA,
    style: s.automix.style,
    lengthSec: s.automix.lengthSec,
    beatMatch: s.automix.beatMatch,
    maxTempoPct: s.settings.maxTempo,
    marks: { out: s.marks[dO.track!.id], inn: s.marks[dI.track!.id] },
    minLead: 0,
    immediate: false,
  });

  const lead = Math.min(plan.outStart, 8 * rateA);
  const a0 = plan.outStart - lead;
  const rateB = plan.mode === "beatmatch" ? plan.rateIn : 1;
  const T0 = ctx.currentTime + 0.25;
  const Ts = T0 + lead / rateA;
  const len = plan.lengthSec;
  const tail = 5;

  const master = ctx.createGain();
  master.gain.value = Math.pow(s.master, 1.6);
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp).connect(ctx.destination);
  const nodes: AudioNode[] = [master, comp];

  const echoT = (0.75 * 60) / (dO.analysis.bpm * rateA);
  const side = (id: DeckId) => {
    const buf = id === outId ? bufA : bufB;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const trim = ctx.createGain();
    const low = ctx.createBiquadFilter();
    low.type = "lowshelf";
    low.frequency.value = 220;
    const mid = ctx.createBiquadFilter();
    mid.type = "peaking";
    mid.frequency.value = 1100;
    mid.Q.value = 0.8;
    const high = ctx.createBiquadFilter();
    high.type = "highshelf";
    high.frequency.value = 3600;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 22000;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 10;
    const xf = ctx.createGain();
    const send = ctx.createGain();
    send.gain.value = 0;
    const delay = ctx.createDelay(2);
    delay.delayTime.value = Math.min(1.9, echoT);
    const fb = ctx.createGain();
    fb.gain.value = 0.55;
    src.connect(trim).connect(low).connect(mid).connect(high).connect(lp).connect(hp);
    hp.connect(send).connect(delay).connect(fb).connect(delay);
    delay.connect(master);
    hp.connect(xf).connect(master);
    nodes.push(trim, low, mid, high, lp, hp, xf, send, delay, fb);
    stopFns.push(() => src.stop());
    return { src, trim, low, mid, high, lp, hp, xf, send };
  };
  const A = side(outId);
  const B = side(inId);
  const dbA = dO.gainDb + dO.autoGainDb;
  A.trim.gain.value = dbToGain(dbA);
  const am = s.automix;
  const dbB = dI.gainDb + (am.autoGain ? clamp(dO.analysis.loudnessDb + dO.autoGainDb - dI.analysis.loudnessDb, -9, 6) : dI.autoGainDb);
  B.trim.gain.value = dbToGain(dbB);

  A.src.playbackRate.value = rateA;
  B.src.playbackRate.value = rateB;
  A.src.start(T0, a0);
  B.src.start(Ts, plan.inStart);
  const endT = Ts + len + tail;
  A.src.stop(endT);
  B.src.stop(endT);

  const setFilter = (n: ReturnType<typeof side>, f: number, t: number) => {
    const a = Math.min(1, Math.abs(f));
    if (Math.abs(f) < 0.02) {
      n.lp.frequency.setTargetAtTime(22000, t, 0.025);
      n.hp.frequency.setTargetAtTime(10, t, 0.025);
      n.lp.Q.setTargetAtTime(0.5, t, 0.025);
    } else if (f < 0) {
      n.lp.frequency.setTargetAtTime(Math.min(22000, 20000 * Math.pow(0.01, a)), t, 0.025);
      n.lp.Q.setTargetAtTime(0.5 + 4.5 * a * a, t, 0.025);
      n.hp.frequency.setTargetAtTime(10, t, 0.025);
    } else {
      n.hp.frequency.setTargetAtTime(20 * Math.pow(400, a), t, 0.025);
      n.lp.frequency.setTargetAtTime(22000, t, 0.025);
    }
  };

  const sideOf = (id: DeckId) => (id === 0 ? -1 : 1);
  const steps = Math.max(8, Math.round(len * 20));
  for (let i = 0; i <= steps; i++) {
    const p = i / steps;
    const t = Ts + p * len;
    const f = automation(plan.style, p, am.autoEq);
    const xp = lerp(sideOf(outId), sideOf(inId), f.x);
    const [g0, g1] = crossfaderGains(xp, s.settings.crossfaderCurve);
    const gA = outId === 0 ? g0 : g1;
    const gB = inId === 0 ? g0 : g1;
    A.xf.gain.setTargetAtTime(gA, t, 0.025);
    B.xf.gain.setTargetAtTime(gB, t, 0.025);
    for (const [n, e] of [[A, f.out], [B, f.inn]] as const) {
      n.low.gain.setTargetAtTime(eqKnobToDb(e.low), t, 0.025);
      n.mid.gain.setTargetAtTime(eqKnobToDb(e.mid), t, 0.025);
      n.high.gain.setTargetAtTime(eqKnobToDb(e.high), t, 0.025);
      n.send.gain.setTargetAtTime(e.echo, t, 0.025);
      setFilter(n, e.filter, t);
    }
  }
  // before the swap only the outgoing song is heard; after it only the incoming one
  A.xf.gain.setValueAtTime(1, T0);
  B.xf.gain.setValueAtTime(0, T0);
  stopFns.push(() => {
    for (const n of nodes) n.disconnect();
  });
  useStore.setState({ preview: outId });
  toast(`Preview ${outId + 1} → ${inId + 1} · ${plan.style} · ${plan.lengthSec.toFixed(0)} s`);
  endTimer = window.setTimeout(stopPreview, (endT - ctx.currentTime + 0.3) * 1000);
}
