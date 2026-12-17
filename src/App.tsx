import { useEffect, useState, type ReactNode } from "react";
import { loadLibrary } from "./actions";
import { initBindings } from "./audio/bind";
import { AutomixPanel } from "./components/AutomixPanel";
import { Deck } from "./components/Deck";
import { Library } from "./components/Library";
import { Mixer } from "./components/Mixer";
import { SettingsModal } from "./components/Settings";
import { Toasts, TopBar } from "./components/TopBar";
import { TransitionControls } from "./components/TransitionControls";
import { WaveformPanel } from "./components/WaveformPanel";

const BASE_W = 1680;
const BASE_H = 940;

function calc() {
  const s = Math.min(2.4, Math.max(0.5, Math.min(window.innerWidth / BASE_W, window.innerHeight / BASE_H)));
  return { s, w: window.innerWidth / s, h: window.innerHeight / s };
}

/**
 * The workstation is designed for a 1680x940 (16:9) canvas and scales uniformly to the window,
 * so the whole console is always visible without scrolling. Extra space goes to the waveforms.
 */
function Stage({ children }: { children: ReactNode }) {
  const [dim, setDim] = useState(calc);
  useEffect(() => {
    const f = () => setDim(calc());
    window.addEventListener("resize", f);
    return () => window.removeEventListener("resize", f);
  }, []);
  return (
    <div className="absolute left-0 top-0 overflow-hidden bg-ink" style={{ width: dim.w, height: dim.h, transform: `scale(${dim.s})`, transformOrigin: "0 0" }}>
      {children}
    </div>
  );
}

export default function App() {
  useEffect(() => {
    initBindings();
    void loadLibrary();
    // keep the browser from navigating to a file that is dropped outside a drop zone
    const stop = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, []);

  return (
    <Stage>
      <div className="flex h-full w-full flex-col gap-2 p-2">
        <TopBar />
        <div className="grid h-[348px] shrink-0 grid-cols-[1fr_420px_1fr] gap-2">
          <Deck id={0} />
          <Mixer />
          <Deck id={1} />
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <WaveformPanel id={0} />
          <WaveformPanel id={1} />
        </div>
        <div className="grid h-[218px] shrink-0 grid-cols-[560px_470px_1fr] gap-2">
          <AutomixPanel />
          <TransitionControls />
          <Library />
        </div>
      </div>
      <SettingsModal />
      <Toasts />
    </Stage>
  );
}