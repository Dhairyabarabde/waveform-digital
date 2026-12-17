import type { DeckId } from "../types";
import { getState, patchDeck, useStore, type State } from "../store";
import { crossfaderGains, eqKnobToDb, engine, type MixerParams } from "./engine";
import { dbToGain } from "./grid";
import { autoPreload, autoStyle } from "../queue";
import { automixTick } from "./runtime";
import { syncTick } from "./sync";

export function toMixer(s: State): MixerParams {
  const [gA, gB] = crossfaderGains(s.crossfader, s.settings.crossfaderCurve);
  const mk = (i: DeckId, x: number) => {
    const d = s.decks[i];
    return {
      trim: dbToGain(d.gainDb + d.autoGainDb),
      low: eqKnobToDb(d.low),
      mid: eqKnobToDb(d.mid),
      high: eqKnobToDb(d.high),
      filter: d.filter,
      echo: d.echo,
      // three quarters of a beat
      echoTime: d.analysis ? (0.75 * 60) / (d.analysis.bpm * (1 + d.pitch / 100)) : 0.375,
      fader: Math.pow(d.fader, 1.6),
      xfade: x,
    };
  };
  return { decks: [mk(0, gA), mk(1, gB)], master: Math.pow(s.master, 1.6), limiter: s.settings.limiter };
}

/** a timer that keeps running in background tabs (workers are not throttled like page timers) */
function startTicker(cb: () => void, ms: number) {
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(function(){postMessage(0)},${ms})`], { type: "text/javascript" }));
    const w = new Worker(url);
    w.onmessage = cb;
  } catch {
    setInterval(cb, ms);
  }
}

let started = false;

export function initBindings() {
  if (started) return;
  started = true;

  engine.onPlayState = (id, playing) => patchDeck(id, { playing });
  engine.onEnded = (id) => patchDeck(id, { playing: false, finished: true });
  engine.onContextState = (state) => useStore.setState({ audioState: state });

  const apply = (s: State) => engine.applyMixer(toMixer(s));
  apply(getState());
  useStore.subscribe((s, prev) => {
    if (s.decks !== prev.decks || s.crossfader !== prev.crossfader || s.master !== prev.master || s.settings !== prev.settings) {
      apply(s);
      for (const i of [0, 1] as DeckId[]) {
        if (s.decks[i].pitch !== prev.decks[i].pitch) engine.setBaseRate(i, 1 + s.decks[i].pitch / 100);
      }
    }
    if (s.settings.outputDeviceId !== prev.settings.outputDeviceId && engine.supportsSink()) {
      engine.setSink(s.settings.outputDeviceId).catch(() => undefined);
    }
  });

  let busy = false;
  startTicker(() => {
    if (busy) return;
    busy = true;
    try {
      if (engine.ctx) {
        syncTick(performance.now());
        automixTick();
      } else automixTick();
      autoPreload();
      autoStyle();
    } catch (e) {
      console.error("[waveform] tick error", e);
    } finally {
      busy = false;
    }
  }, 25);
}
