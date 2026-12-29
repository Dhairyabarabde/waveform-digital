import { useEffect, useState } from "react";
import { engine } from "../audio/engine";
import { removeFromLibrary } from "../actions";
import { getState, setSettings, toast, useStore } from "../store";
import { Btn } from "./ui";

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 border-b border-line2 py-2.5">
      <div className="min-w-0">
        <div className="text-[12px] font-semibold text-[#e4e4e8]">{label}</div>
        {hint && <div className="mt-0.5 text-[10.5px] leading-snug text-mute">{hint}</div>}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">{children}</div>
    </div>
  );
}

export function SettingsModal() {
  const open = useStore((s) => s.settingsOpen);
  const st = useStore((s) => s.settings);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceMessage, setDeviceMessage] = useState("");
  const sinkOk = engine.supportsSink();

  const refreshDevices = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      setDeviceMessage("Audio device detection is unavailable in this browser.");
      return;
    }
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const outputs = list.filter((d) => d.kind === "audiooutput");
      setDevices(outputs);
      setDeviceMessage(outputs.some((d) => d.deviceId !== "default" && !d.label)
        ? "Some device names are hidden. Click Allow device names."
        : outputs.length <= 1 ? "No separate output detected. Connect Bluetooth headphones and refresh." : "");
    } catch {
      setDeviceMessage("Could not detect audio outputs.");
    }
  };

  const allowDeviceNames = async () => {
    try {
      // Microphone permission can unlock named audio outputs on browsers that hide them.
      // Immediately stop the temporary stream; it is never used or recorded.
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Unavailable");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      stream.getTracks().forEach((track) => track.stop());
      await refreshDevices();
    } catch {
      setDeviceMessage("Permission not granted. Check browser microphone permission, then refresh.");
    }
  };

  useEffect(() => {
    if (!open) return;
    void refreshDevices();
    const media = navigator.mediaDevices;
    media?.addEventListener?.("devicechange", refreshDevices);
    return () => media?.removeEventListener?.("devicechange", refreshDevices);
  }, [open]);

  if (!open) return null;
  const close = () => useStore.setState({ settingsOpen: false });
  const info = engine.info();

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/70 backdrop-blur-[2px]" onPointerDown={close}>
      <div className="wf-in max-h-[86%] w-[600px] overflow-y-auto rounded-[8px] border border-line bg-[#101012] p-5 shadow-2xl" onPointerDown={(e) => e.stopPropagation()}>
        <div className="mb-1 flex items-center justify-between">
          <div>
            <div className="text-[15px] font-extrabold tracking-[0.28em] text-white">SETTINGS</div>
            <div className="mt-0.5 text-[10px] tracking-[0.14em] text-dim">WAVEFORM — YOUR MUSIC. YOUR MIX. YOUR MACHINE.</div>
          </div>
          <Btn className="h-7" onClick={close}>
            Close
          </Btn>
        </div>

        <div className="flex items-center gap-2 py-2">
          <Btn className="h-7 px-3" onClick={() => void refreshDevices()}>Refresh devices</Btn>
          <Btn className="h-7 px-3" onClick={() => void allowDeviceNames()}>Allow device names</Btn>
        </div>
        {deviceMessage && <div className="text-[10.5px] text-mute">{deviceMessage}</div>}
        <Row label="Audio output" hint={sinkOk ? `Choose your laptop speakers for the master. Engine: ${info.sampleRate ? info.sampleRate + " Hz" : "not started"}, ~${info.latencyMs.toFixed(0)} ms latency.` : "This browser always uses the system default output device."}>
          {sinkOk ? (
            <select
              value={st.outputDeviceId}
              onChange={(e) => setSettings({ outputDeviceId: e.target.value })}
              className="h-7 max-w-[220px] rounded-[3px] border border-line bg-[#1a1a1e] px-2 text-[11px] text-white outline-none"
            >
              <option value="default">System default</option>
              {devices
                .filter((d) => d.deviceId !== "default")
                .map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Unnamed audio output ${i + 1}`}
                  </option>
                ))}
            </select>
          ) : (
            <span className="mono text-[11px] text-mute">System default</span>
          )}
        </Row>
        <Row label="Transition preview output" hint={sinkOk ? "Choose your Bluetooth headphones for live transition preview." : "Separate audio outputs are not supported by this browser."}>
          {sinkOk ? (
            <select
              value={st.previewDeviceId}
              onChange={(e) => setSettings({ previewDeviceId: e.target.value })}
              className="h-7 max-w-[220px] rounded-[3px] border border-line bg-[#1a1a1e] px-2 text-[11px] text-white outline-none"
            >
              <option value="default">System default</option>
              {devices
                .filter((d) => d.deviceId !== "default")
                .map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Unnamed audio output ${i + 1}`}
                  </option>
                ))}
            </select>
          ) : (
            <span className="mono text-[11px] text-mute">System default</span>
          )}
        </Row>

        <Row label="Crossfader curve" hint="Smooth = equal-power blend, Linear = straight volume ramp, Cut = sharp scratch curve.">
          {(["smooth", "linear", "sharp"] as const).map((c) => (
            <Btn key={c} className="h-7 px-3" active={st.crossfaderCurve === c} onClick={() => setSettings({ crossfaderCurve: c })}>
              {c === "sharp" ? "Cut" : c}
            </Btn>
          ))}
        </Row>

        <Row label="Maximum tempo change" hint="Automix will only beat-match when the incoming track needs less than this speed change. Otherwise it prefers a clean blend.">
          <input type="range" className="wf-range w-[150px]" min={2} max={16} step={0.5} value={st.maxTempo} onChange={(e) => setSettings({ maxTempo: parseFloat(e.target.value) })} />
          <span className="mono w-[44px] text-right text-[12px] text-white">±{st.maxTempo}%</span>
        </Row>

        <Row label="Return to native tempo after a mix" hint="After a beat-matched transition the new track eases back to its own tempo.">
          <Btn className="h-7 px-4" active={st.restoreTempo} onClick={() => setSettings({ restoreTempo: !st.restoreTempo })}>
            {st.restoreTempo ? "On" : "Off"}
          </Btn>
        </Row>

        <Row label="Master limiter" hint="Brick-wall limiter and soft clipper on the master bus to protect against clipping.">
          <Btn className="h-7 px-4" active={st.limiter} onClick={() => setSettings({ limiter: !st.limiter })}>
            {st.limiter ? "On" : "Off"}
          </Btn>
        </Row>

        <Row label="Waveform colour">
          {(["color", "mono"] as const).map((c) => (
            <Btn key={c} className="h-7 px-3" active={st.waveformStyle === c} onClick={() => setSettings({ waveformStyle: c })}>
              {c === "color" ? "3-band" : "Mono"}
            </Btn>
          ))}
        </Row>

        <Row label="Beat grid overlay">
          <Btn className="h-7 px-4" active={st.showGrid} onClick={() => setSettings({ showGrid: !st.showGrid })}>
            {st.showGrid ? "Visible" : "Hidden"}
          </Btn>
        </Row>

        <Row label="Default pitch range" hint="Applied to newly loaded tracks.">
          {[6, 8, 10, 16, 25, 50].map((r) => (
            <Btn key={r} className="h-7 px-2.5" active={st.defaultPitchRange === r} onClick={() => setSettings({ defaultPitchRange: r })}>
              ±{r}
            </Btn>
          ))}
        </Row>

        <Row label="Local library" hint="Tracks are stored only in this browser (IndexedDB). Nothing is uploaded.">
          <Btn
            className="h-7 px-3"
            onClick={() => {
              const items = getState().library;
              items.forEach((i) => void removeFromLibrary(i.id));
              toast(`Removed ${items.length} track${items.length === 1 ? "" : "s"} from the library.`);
            }}
          >
            Clear library
          </Btn>
        </Row>

        <div className="mt-4 text-[10.5px] leading-relaxed text-dim">
          All decoding, waveform generation, tempo, beat-grid, key and structure analysis runs locally in your browser. Tempo changes use varispeed playback (pitch follows tempo, like a turntable).
        </div>
      </div>
    </div>
  );
}
