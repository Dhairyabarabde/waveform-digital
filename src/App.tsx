import { useEffect, useState, type ReactNode } from "react";
import { loadLibrary } from "./actions";
import { initBindings } from "./audio/bind";
import { initKeys } from "./keys";
import { AutomixPanel } from "./components/AutomixPanel";
import { Deck } from "./components/Deck";
import { Library } from "./components/Library";
import { Mixer } from "./components/Mixer";
import { SettingsModal } from "./components/Settings";
import { Toasts, TopBar } from "./components/TopBar";
import { TransitionControls } from "./components/TransitionControls";
import { WaveformPanel } from "./components/WaveformPanel";
import { AuthModal } from "./components/AuthModal";
import { onAuthChange } from "./lib/auth";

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
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  useEffect(() => {
    initBindings();
    const offKeys = initKeys();
    void loadLibrary();
    const offAuth = onAuthChange(() => void loadLibrary());
    // keep the browser from navigating to a file that is dropped outside a drop zone
    const stop = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      offKeys();
      offAuth();
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, []);

  return (
    <Stage>
      <div className="flex h-full w-full flex-col gap-2 p-2">
        <TopBar onAccount={() => setAuthOpen(true)} />
        <div className="grid h-[348px] shrink-0 grid-cols-[minmax(0,1fr)_420px_minmax(0,1fr)] gap-2">
          <Deck id={0} />
          <Mixer />
          <Deck id={1} />
        </div>
        {/* when the library is expanded it takes the right column all the way up to the decks */}
        <div className="grid min-h-0 flex-1 grid-cols-[560px_470px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_218px] gap-2">
          <div className={`row-start-1 flex min-h-0 min-w-0 flex-col gap-2 ${libraryOpen ? "col-span-2" : "col-span-3"}`}>
            <WaveformPanel id={0} />
            <WaveformPanel id={1} />
          </div>
          <AutomixPanel />
          <TransitionControls />
          <div className={`col-start-3 grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] ${libraryOpen ? "row-span-2 row-start-1" : "row-start-2"}`}>
            <Library expanded={libraryOpen} onToggle={() => setLibraryOpen((v) => !v)} />
          </div>
        </div>
      </div>
      <SettingsModal />
      <Toasts />
      {authOpen && <AuthModal onClose={() => setAuthOpen(false)} />}
    </Stage>
  );
}