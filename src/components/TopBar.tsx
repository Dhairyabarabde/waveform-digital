import { useEffect, useState } from "react";
import { getSession, onAuthChange, refreshSession, signOut, isCommonLibraryAdmin, type WaveformSession } from "../lib/auth";
import { engine } from "../audio/engine";
import { setAutomixEnabled } from "../audio/runtime";
import { useStore } from "../store";
import { cn } from "../utils/cn";
import { toggleRecording } from "../recorder";
import { Led } from "./ui";

function Logo() {
  const bars = [0.35, 0.6, 0.9, 0.55, 1, 0.7, 0.4, 0.75, 0.3];
  return (
    <div className="flex items-center gap-3">
      <svg width="34" height="22" viewBox="0 0 34 22">
        {bars.map((h, i) => (
          <rect key={i} x={i * 3.8} y={11 - h * 10} width="2.2" height={h * 20} rx="0.6" fill={i === 4 ? "#ff9d2e" : "#f2f2f4"} opacity={i === 4 ? 1 : 0.9} />
        ))}
      </svg>
      <div className="leading-none">
        <div className="text-[15px] font-extrabold tracking-[0.34em] text-white">WAVEFORM</div>
        <div className="mt-[3px] text-[7.5px] font-medium tracking-[0.2em] text-dim">YOUR MUSIC. YOUR MIX. YOUR MACHINE.</div>
      </div>
    </div>
  );
}

function IconBtn({ children, onClick, title, active }: { children: React.ReactNode; onClick: () => void; title: string; active?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        "btn-press flex h-[28px] w-[28px] items-center justify-center rounded-[3px] border border-line bg-[#1a1a1e] text-[#c9c9cf] transition-colors hover:border-[#44444c] hover:bg-[#202025] hover:text-white",
        active && "border-amber/60 text-amber",
      )}
    >
      {children}
    </button>
  );
}

export function TopBar({ onAccount }: { onAccount: () => void }) {
  const enabled = useStore((s) => s.automix.enabled);
  const phase = useStore((s) => s.runtime.phase);
  const paused = useStore((s) => s.runtime.paused);
  const progress = useStore((s) => s.runtime.progress);
  const audioState = useStore((s) => s.audioState);
  const master = useStore((s) => s.master);
  const recording = useStore((s) => s.recording);
  const [info, setInfo] = useState(engine.info());
  const [full, setFull] = useState(!!document.fullscreenElement);
  const [session, setSession] = useState<WaveformSession | null>(getSession());
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    const sync = async () => {
      const next = await refreshSession();
      setSession(next);
      setAdmin(next ? await isCommonLibraryAdmin() : false);
    };
    void sync();
    const off = onAuthChange(() => void sync());
    return off;
  }, []);

  useEffect(() => {
    const t = setInterval(() => setInfo(engine.info()), 800);
    const f = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", f);
    return () => {
      clearInterval(t);
      document.removeEventListener("fullscreenchange", f);
    };
  }, []);

  let status = "OFF";
  let tone = "#5a5a63";
  if (enabled) {
    if (paused) {
      status = "PAUSED";
      tone = "#ffb04f";
    } else if (phase === "transitioning") {
      status = `MIXING ${Math.round(progress * 100)}%`;
      tone = "#ff9d2e";
    } else if (phase === "preparing") {
      status = "PREPARING";
      tone = "#ff9d2e";
    } else if (phase === "complete") {
      status = "COMPLETE";
      tone = "#58d69b";
    } else {
      status = "ARMED";
      tone = "#58d69b";
    }
  }
  const state = audioState === "idle" ? info.state : audioState;
  const running = state === "running";
  const ledColor = running ? "#58d69b" : state === "idle" ? "#5a5a63" : "#ffb04f";
  const stateLabel = state === "running" ? "ACTIVE" : state === "suspended" ? "SUSPENDED" : state === "idle" ? "STANDBY" : state.toUpperCase();

  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  };

  return (
    <header className="flex h-[46px] shrink-0 items-center justify-between rounded-[6px] border border-line2 bg-panel px-3.5">
      <Logo />

      <button
        type="button"
        onClick={() => setAutomixEnabled(!enabled)}
        title={enabled ? "Automix is on – click to switch off" : "Automix is off – click to switch on"}
        className="group relative flex h-[30px] min-w-[236px] items-center gap-3 overflow-hidden rounded-[3px] border border-line bg-[#0d0d0f] px-3 transition-colors hover:border-[#44444c]"
      >
        <Led on={enabled} color={tone} pulse={enabled && (phase === "transitioning" || phase === "preparing") && !paused} size={7} />
        <span className="cap !text-[9px]">Automix</span>
        <span className="mono ml-auto text-[11px] font-bold tracking-[0.1em]" style={{ color: tone }}>
          {status}
        </span>
        {enabled && phase === "transitioning" && <span className="absolute bottom-0 left-0 h-[2px] bg-amber" style={{ width: `${progress * 100}%` }} />}
      </button>

      <div className="flex items-center gap-5">
        <div className="flex items-center gap-2" title={`Audio context: ${state} · ${info.sampleRate ? info.sampleRate + " Hz" : "not started"}`}>
          <Led on size={7} color={ledColor} />
          <div className="leading-tight">
            <div className="cap !text-[8px]">Output · {stateLabel}</div>
            <div className="mono text-[10px] text-[#c9c9cf]">
              {info.sampleRate ? `${(info.sampleRate / 1000).toFixed(info.sampleRate % 1000 ? 1 : 0)} kHz · ${info.latencyMs.toFixed(0)} ms` : "waiting for first sound"}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={toggleRecording}
          title={recording === null ? "Record the mix as an MP3" : "Stop and save the recording"}
          className={cn("btn-press flex h-[28px] items-center gap-2 rounded-[3px] border px-2.5 transition-colors", recording === null ? "border-line bg-[#1a1a1e] hover:border-[#44444c]" : "border-[#ff5a4a] bg-[#ff5a4a1a]")}
        >
          <span className={cn("h-[9px] w-[9px]", recording === null ? "rounded-full bg-[#ff5a4a]" : "wf-pulse rounded-[1px] bg-[#ff5a4a]")} />
          <span className="mono text-[10.5px] font-bold tracking-[0.1em] text-white">
            {recording === null ? "REC" : `${String(Math.floor(recording / 60)).padStart(2, "0")}:${String(Math.floor(recording % 60)).padStart(2, "0")}`}
          </span>
        </button>

        <div className="flex items-center gap-2">
          <span className="cap">Master</span>
          <input
            type="range"
            className="wf-range w-[110px]"
            min={0}
            max={1}
            step={0.005}
            value={master}
            onChange={(e) => useStore.setState({ master: parseFloat(e.target.value) })}
            onDoubleClick={() => useStore.setState({ master: 0.85 })}
            title="Master volume (double-click to reset)"
          />
          <span className="mono w-[34px] text-right text-[11px] text-white">{Math.round(master * 100)}%</span>
        </div>

        <div className="flex items-center gap-1.5">
          {session ? (
            <>
              <span className="mono max-w-[120px] truncate text-[9px] text-mute" title={session.user.email ?? ""}>
                {admin ? "ADMIN · " : ""}{session.user.email}
              </span>
              <button type="button" onClick={() => void signOut()} className="btn-press h-[28px] rounded-[3px] border border-line bg-[#1a1a1e] px-2 text-[9px] font-semibold tracking-wider text-[#c9c9cf] hover:text-white">
                SIGN OUT
              </button>
            </>
          ) : (
            <button type="button" onClick={onAccount} className="btn-press h-[28px] rounded-[3px] border border-amber/40 bg-amber/10 px-2.5 text-[9px] font-bold tracking-wider text-amber hover:bg-amber/15">
              SIGN IN / SIGN UP
            </button>
          )}
          <IconBtn title="Settings" onClick={() => useStore.setState({ settingsOpen: true })}>
            <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
              <circle cx="8" cy="8" r="2.2" />
              <path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" />
            </svg>
          </IconBtn>
          <IconBtn title={full ? "Exit fullscreen" : "Fullscreen"} onClick={toggleFull} active={full}>
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              {full ? <path d="M6 2v4H2M10 2v4h4M6 14v-4H2M10 14v-4h4" /> : <path d="M2 6V2h4M14 6V2h-4M2 10v4h4M14 10v4h-4" />}
            </svg>
          </IconBtn>
        </div>
      </div>
    </header>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="pointer-events-none absolute bottom-4 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={cn(
            "wf-in rounded-[4px] border bg-[#141416]/95 px-4 py-2 text-[12px] shadow-2xl backdrop-blur",
            t.kind === "error" ? "border-[#7a352b] text-[#ff9a88]" : "border-line text-[#e4e4e8]",
          )}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}
