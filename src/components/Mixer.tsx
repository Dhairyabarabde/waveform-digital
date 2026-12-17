import { useEffect, useRef } from "react";
import type { DeckId } from "../types";
import { engine } from "../audio/engine";
import { noteManualCrossfader } from "../audio/runtime";
import { setCrossfader } from "../actions";
import { setSettings, useStore } from "../store";
import { Fader, Knob, Meter } from "./controls";
import { DeckKnob } from "./DeckKnob";
import { Btn, Cap, DECK_COLORS, Led } from "./ui";

function SyncCell({ id }: { id: DeckId }) {
  const locked = useStore((s) => s.decks[id].syncLock);
  const phaseMs = useStore((s) => s.phaseMs);
  const color = DECK_COLORS[id];
  const inPhase = phaseMs != null && Math.abs(phaseMs) < 4;
  return (
    <div className="flex h-[46px] flex-col items-center gap-[3px]" title="Sync indicator: lit when this deck is tempo-locked and phase-locked to the other deck">
      <div className="flex h-[22px] w-[22px] items-center justify-center rounded-full border border-line bg-[#0d0d0f]">
        <Led on={locked} color={color} size={9} />
      </div>
      <span className="cap leading-none" style={locked ? { color } : undefined}>
        {locked && inPhase ? "LOCK" : "SYNC"}
      </span>
      <span className="mono h-[9px] text-[8px] leading-none text-mute">{phaseMs != null && (locked || id === 1) ? `${phaseMs > 0 ? "+" : ""}${phaseMs.toFixed(1)}ms` : ""}</span>
    </div>
  );
}

function Channel({ id }: { id: DeckId }) {
  const color = DECK_COLORS[id];
  const fader = useStore((s) => s.decks[id].fader);
  const setFader = (v: number) =>
    useStore.setState((s) => {
      const decks = [...s.decks] as typeof s.decks;
      decks[id] = { ...decks[id], fader: v };
      return { decks };
    });
  return (
    <div className="flex min-h-0 flex-col items-center gap-1 rounded-[4px] border border-line2 bg-[#0c0c0e] px-1 py-1.5">
      <div className="mono text-[10px] font-bold leading-none tracking-[0.16em]" style={{ color }}>
        CH {id + 1}
      </div>
      <div className={`flex flex-1 gap-1.5 ${id === 1 ? "flex-row-reverse" : ""}`}>
        <div className="flex flex-col justify-between">
          <DeckKnob id={id} kind="gain" size={32} />
          <DeckKnob id={id} kind="high" size={32} />
          <DeckKnob id={id} kind="mid" size={32} />
          <DeckKnob id={id} kind="low" size={32} />
          <DeckKnob id={id} kind="filter" size={32} />
        </div>
        <div className="flex flex-col items-center justify-between">
          <SyncCell id={id} />
          <div className={`flex items-end gap-1 ${id === 1 ? "flex-row-reverse" : ""}`}>
            <Fader value={fader} onChange={setFader} length={166} color={color} def={1} />
            <Meter read={() => engine.deckLevel(id).peak} width={9} height={166} segments={30} />
          </div>
        </div>
      </div>
    </div>
  );
}

function MasterStatus() {
  const head = useRef<HTMLSpanElement>(null);
  const clip = useRef<HTMLSpanElement>(null);
  const lim = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    let peakHold = 0;
    let peakAt = 0;
    let clipAt = -1e9;
    let last = "";
    const loop = (t: number) => {
      const [l, r] = engine.masterLevel();
      const p = Math.max(l.peak, r.peak);
      if (p >= peakHold || t - peakAt > 1500) {
        peakHold = p;
        peakAt = t;
      }
      if (p > 0.985) clipAt = t;
      const db = peakHold > 0.0001 ? -20 * Math.log10(peakHold) : 99;
      const txt = db > 90 ? "— dB" : `${db.toFixed(1)} dB`;
      if (head.current && txt !== last) {
        head.current.textContent = txt;
        last = txt;
        head.current.style.color = db < 1.5 ? "#ff6a55" : db < 6 ? "#ffb04f" : "#d9d9dd";
      }
      if (clip.current) clip.current.style.background = t - clipAt < 1200 ? "#ff4a38" : "#2a2a2f";
      if (lim.current) lim.current.style.background = engine.limiterReduction() < -0.6 ? "#ffb04f" : "#2a2a2f";
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="flex w-full flex-col items-center gap-[3px]">
      <Cap>Headroom</Cap>
      <span ref={head} className="mono text-[12px] font-semibold leading-none text-[#d9d9dd]">
        — dB
      </span>
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1" title="Clip indicator – lights if the output peaks above -0.1 dBFS">
          <span ref={clip} className="inline-block h-[7px] w-[7px] rounded-full bg-[#2a2a2f]" />
          <span className="cap !text-[8px]">Clip</span>
        </div>
        <div className="flex items-center gap-1" title="Output limiter is reducing gain">
          <span ref={lim} className="inline-block h-[7px] w-[7px] rounded-full bg-[#2a2a2f]" />
          <span className="cap !text-[8px]">Lim</span>
        </div>
      </div>
    </div>
  );
}

const DB_MARKS = [0, -6, -12, -24, -48];

function MasterColumn() {
  const master = useStore((s) => s.master);
  return (
    <div className="flex min-h-0 flex-col items-center justify-between rounded-[4px] border border-line2 bg-[#0c0c0e] px-1 py-1.5">
      <div className="mono text-[10px] font-bold leading-none tracking-[0.16em] text-[#d6d6da]">MASTER</div>
      <Knob label="VOLUME" size={42} color="#ffffff" value={master} def={0.85} onChange={(v) => useStore.setState({ master: v })} format={(v) => `${Math.round(v * 100)}%`} />
      <div className="flex items-stretch gap-1">
        <Meter read={() => engine.masterLevel()[0].peak} width={10} height={106} segments={26} />
        <div className="relative w-[18px]">
          {DB_MARKS.map((db) => (
            <span key={db} className="mono absolute left-0 right-0 text-center text-[7px] leading-none text-dim" style={{ top: `${(1 - (db + 54) / 57) * 100 - 3}%` }}>
              {db === 0 ? "0" : -db}
            </span>
          ))}
        </div>
        <Meter read={() => engine.masterLevel()[1].peak} width={10} height={106} segments={26} />
      </div>
      <MasterStatus />
    </div>
  );
}

export function Mixer() {
  const cf = useStore((s) => s.crossfader);
  const curve = useStore((s) => s.settings.crossfaderCurve);
  const phase = useStore((s) => s.runtime.phase);
  const manual = useStore((s) => s.runtime.manualCrossfader);
  const am = useStore((s) => s.automix.enabled);
  const auto = am && (phase === "transitioning" || phase === "preparing");
  return (
    <div className="panel flex min-h-0 flex-col gap-2 p-2.5">
      <div className="grid min-h-0 flex-1 grid-cols-[1fr_92px_1fr] gap-1.5">
        <Channel id={0} />
        <MasterColumn />
        <Channel id={1} />
      </div>
      <div className="rounded-[4px] border border-line2 bg-[#0c0c0e] px-2 py-1">
        <div className="mb-0.5 flex items-center justify-between">
          <div className="flex items-center gap-1">
            <Cap>Crossfader</Cap>
            {(["smooth", "linear", "sharp"] as const).map((c) => (
              <Btn key={c} className="h-[15px] !px-1.5 !text-[8px]" active={curve === c} onClick={() => setSettings({ crossfaderCurve: c })} title="Crossfader curve">
                {c === "smooth" ? "Smooth" : c === "linear" ? "Linear" : "Cut"}
              </Btn>
            ))}
          </div>
          <div className="flex items-center gap-1.5">
            {auto && <span className={`mono text-[8.5px] font-bold tracking-[0.12em] ${manual ? "text-[#ff7a64]" : "wf-pulse text-amber"}`}>{manual ? "MANUAL OVERRIDE" : "AUTOMIX"}</span>}
            <Btn
              className="h-[15px] !px-1.5 !text-[8px]"
              onClick={() => {
                noteManualCrossfader();
                setCrossfader(0);
              }}
              title="Centre the crossfader"
            >
              Centre
            </Btn>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="mono text-[13px] font-bold" style={{ color: DECK_COLORS[0] }}>
            1
          </span>
          <div className="flex flex-1 justify-center">
            <Fader
              orientation="h"
              length={318}
              value={(cf + 1) / 2}
              onGrab={noteManualCrossfader}
              onChange={(v) => setCrossfader(Math.abs(v - 0.5) < 0.012 ? 0 : v * 2 - 1)}
              def={0.5}
              color="#ffffff"
              cap={34}
            />
          </div>
          <span className="mono text-[13px] font-bold" style={{ color: DECK_COLORS[1] }}>
            2
          </span>
        </div>
      </div>
    </div>
  );
}
