import { STYLES } from "../audio/automix";
import { setAutomixEnabled, skipTransition, startAutomix, togglePauseAutomix } from "../audio/runtime";
import { setAutomixSettings, setSettings, useStore } from "../store";
import { Btn, Cap, Led } from "./ui";
import { previewTransition, stopPreview } from "../audio/preview";

function Toggle({ label, on, onClick, title }: { label: string; on: boolean; onClick: () => void; title: string }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="btn-press flex h-[28px] flex-1 items-center justify-between rounded-[3px] border bg-[#1a1a1e] px-2.5 text-left transition-colors hover:bg-[#202025]"
      style={on ? { borderColor: "#ff9d2e99", background: "#ff9d2e14" } : { borderColor: "#2a2a2f" }}
    >
      <span className="text-[10px] font-semibold uppercase tracking-[0.1em]" style={{ color: on ? "#ffb04f" : "#a9a9b2" }}>
        {label}
      </span>
      <Led on={on} size={6} />
    </button>
  );
}

export function TransitionControls() {
  const am = useStore((s) => s.automix);
  const maxTempo = useStore((s) => s.settings.maxTempo);
  const paused = useStore((s) => s.runtime.paused);
  const phase = useStore((s) => s.runtime.phase);
  const refBpm = useStore((s) => {
    const playing = s.decks.find((d) => d.playing && d.analysis) ?? s.decks.find((d) => d.analysis);
    return playing?.analysis ? playing.analysis.bpm * (1 + playing.pitch / 100) : null;
  });
  const style = STYLES.find((x) => x.id === am.style)!;
  const effLen = am.style === "long" ? Math.min(64, Math.max(am.lengthSec * 2, 24)) : am.style === "quick" ? null : am.lengthSec;
  const bars = refBpm && effLen ? (effLen / 60) * (refBpm / 4) : null;
  const mixing = phase === "transitioning";
  const preview = useStore((s) => s.preview);

  return (
    <div className="panel flex min-h-0 flex-col justify-between gap-1.5 p-2.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Cap className="!text-[#d6d6da]">Transition control</Cap>
          {([0, 1] as const).map((d) => (
            <Btn
              key={d}
              className="h-[20px] !px-2 !text-[9px]"
              active={preview === d}
              title="Listen to the transition (with your marks) before using it. Pause both decks first."
              onClick={() => (preview === d ? stopPreview() : void previewTransition(d))}
            >
              {preview === d ? "■ STOP" : `▶ ${d + 1}→${d === 0 ? 2 : 1}`}
            </Btn>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setAutomixEnabled(!am.enabled)}
          title="Switch the automix engine on or off"
          className="btn-press flex h-[22px] items-center gap-2 rounded-full border px-2.5 transition-colors"
          style={am.enabled ? { borderColor: "#ff9d2e", background: "#ff9d2e18" } : { borderColor: "#2a2a2f", background: "#1a1a1e" }}
        >
          <span className="text-[10px] font-bold tracking-[0.14em]" style={{ color: am.enabled ? "#ffb04f" : "#8c8c95" }}>
            AUTOMIX {am.enabled ? "ON" : "OFF"}
          </span>
          <span className="relative h-[12px] w-[24px] rounded-full" style={{ background: am.enabled ? "#ff9d2e" : "#2c2c32" }}>
            <span className="absolute top-[2px] h-[8px] w-[8px] rounded-full bg-white transition-all" style={{ left: am.enabled ? 14 : 2 }} />
          </span>
        </button>
      </div>

      <div className="flex gap-1.5">
        <Btn className="h-[32px] flex-[1.3] !text-[11px]" active={am.enabled && !paused && phase !== "off"} onClick={startAutomix} title="Enable automix and start playing from the first loaded deck">
          ▶ Start automix
        </Btn>
        <Btn className="h-[32px] flex-1 !text-[10.5px]" active={paused} onClick={togglePauseAutomix} title="Pause both decks and freeze the automix engine – press again to resume exactly where it stopped">
          {paused ? "Resume automix" : "Pause automix"}
        </Btn>
        <Btn className="h-[32px] flex-1 !text-[10.5px]" active={mixing} onClick={skipTransition} title="Start the mix right now on the next bar line, or finish a running transition quickly">
          Skip transition
        </Btn>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <div className="flex items-center justify-between">
            <Cap>Transition length</Cap>
            <span className="mono text-[10px] text-white">
              {effLen ? `${effLen.toFixed(0)} s` : "1 bar"}
              {bars ? <span className="text-mute"> ≈ {bars.toFixed(bars < 10 ? 1 : 0)} bars</span> : null}
            </span>
          </div>
          <input
            type="range"
            className="wf-range"
            min={4}
            max={64}
            step={1}
            value={am.lengthSec}
            disabled={am.style === "quick"}
            onChange={(e) => setAutomixSettings({ lengthSec: parseInt(e.target.value, 10) })}
            title="Overlap length – snapped to whole bars when beat-matching"
          />
        </div>
        <div>
          <div className="flex items-center justify-between">
            <Cap>Max tempo change</Cap>
            <span className="mono text-[10px] text-white">±{maxTempo}%</span>
          </div>
          <input
            type="range"
            className="wf-range"
            min={2}
            max={16}
            step={0.5}
            value={maxTempo}
            onChange={(e) => setSettings({ maxTempo: parseFloat(e.target.value) })}
            title="Beyond this tempo difference the engine prefers a clean blend over forced beat-matching"
          />
        </div>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <Cap>Transition style</Cap>
          <span className="truncate pl-3 text-[9.5px] text-mute">{style.desc}</span>
        </div>
        <div className="grid grid-cols-8 gap-1">
          {STYLES.map((st) => (
            <Btn key={st.id} className="h-[32px] !px-0 !tracking-normal" active={am.style === st.id} onClick={() => setAutomixSettings({ style: st.id })} title={st.desc}>
              <span className="flex flex-col items-center text-[8.5px] leading-[1.15]">
                {st.label.split(" ").map((w, i) => (
                  <span key={i}>{w}</span>
                ))}
              </span>
            </Btn>
          ))}
        </div>
      </div>

      <div className="flex gap-1.5">
        <Toggle label="Beat match" on={am.beatMatch} onClick={() => setAutomixSettings({ beatMatch: !am.beatMatch })} title="Match the incoming tempo to the outgoing track and lock the beat grids" />
        <Toggle label="Auto EQ" on={am.autoEq} onClick={() => setAutomixSettings({ autoEq: !am.autoEq })} title="Automate low-end swap, mid/high blend and filter sweeps during the transition" />
        <Toggle label="Auto gain" on={am.autoGain} onClick={() => setAutomixSettings({ autoGain: !am.autoGain })} title="Match the incoming track's loudness to the outgoing track" />
      </div>
    </div>
  );
}
