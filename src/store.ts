import { create } from "zustand";
import type {
  AppSettings,
  AutomixRuntime,
  AutomixSettings,
  DeckId,
  DeckState,
  LibraryItem,
  TrackMarks,
} from "./types";

export function emptyDeck(pitchRange = 8): DeckState {
  return {
    status: "empty",
    stage: "",
    progress: 0,
    error: null,
    track: null,
    analysis: null,
    playing: false,
    finished: false,
    cue: 0,
    pitch: 0,
    pitchRange,
    syncLock: false,
    gainDb: 0,
    autoGainDb: 0,
    low: 0.5,
    mid: 0.5,
    high: 0.5,
    filter: 0,
    echo: 0,
    fader: 1,
    loop: { active: false, start: 0, end: 0, beats: null },
  };
}

const SETTINGS_KEY = "waveform.settings.v1";
const AUTOMIX_KEY = "waveform.automix.v1";
const QUEUE_KEY = "waveform.queue.v1";
const FOLDERS_KEY = "waveform.folders.v1";
const MARKS_KEY = "waveform.marks.v1";

const defaultSettings: AppSettings = {
  crossfaderCurve: "smooth",
  maxTempo: 8,
  restoreTempo: true,
  limiter: true,
  showGrid: true,
  waveformStyle: "color",
  defaultPitchRange: 8,
  outputDeviceId: "default",
  previewDeviceId: "default",
};

const defaultAutomix: AutomixSettings = {
  enabled: false,
  style: "beatmatch",
  lengthSec: 16,
  beatMatch: true,
  autoEq: true,
  autoGain: true,
  autoStyle: false,
};

function load<T extends object>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw) return { ...fallback, ...(JSON.parse(raw) as Partial<T>) };
  } catch {
    /* ignore */
  }
  return fallback;
}

export const initialRuntime: AutomixRuntime = {
  phase: "off",
  paused: false,
  plan: null,
  progress: 0,
  timeToStart: null,
  timeLeft: null,
  manualCrossfader: false,
  phaseErrorMs: null,
  message: "Automix is off.",
  completed: 0,
};

export interface Toast {
  id: number;
  text: string;
  kind: "info" | "error";
}

export interface State {
  decks: [DeckState, DeckState];
  crossfader: number;
  master: number;
  automix: AutomixSettings;
  runtime: AutomixRuntime;
  settings: AppSettings;
  library: LibraryItem[];
  /** library ids waiting to be played, first = next */
  queue: string[];
  /** genre folders, and which folder each track is in */
  folders: string[];
  folderOf: Record<string, string>;
  /** folder shown in the library, "" = all */
  folder: string;
  /** hand-placed mix-in / drop / mix-out points, by track id */
  marks: Record<string, TrackMarks>;
  /** which direction is being previewed (the OUTGOING deck), null when not previewing */
  preview: DeckId | null;
  /** AI stem split that is running right now */
  split: { id: string; progress: number; stage: string } | null;
  /** seconds recorded so far, null when not recording */
  recording: number | null;
  /** beats visible in the scrolling waveforms */
  zoom: number;
  toasts: Toast[];
  audioState: string;
  settingsOpen: boolean;
  /** live beat-phase offset between decks (ms) – null when unknown */
  phaseMs: number | null;
}

const savedSettings = load(SETTINGS_KEY, defaultSettings);
const savedAutomix = { ...load(AUTOMIX_KEY, defaultAutomix), enabled: false };

export const useStore = create<State>(() => ({
  decks: [emptyDeck(savedSettings.defaultPitchRange), emptyDeck(savedSettings.defaultPitchRange)],
  crossfader: -1,
  master: 0.85,
  automix: savedAutomix,
  runtime: initialRuntime,
  settings: savedSettings,
  library: [],
  queue: load<{ ids: string[] }>(QUEUE_KEY, { ids: [] }).ids,
  ...load<{ folders: string[]; folderOf: Record<string, string> }>(FOLDERS_KEY, { folders: [], folderOf: {} }),
  folder: "",
  marks: load<{ m: Record<string, TrackMarks> }>(MARKS_KEY, { m: {} }).m,
  preview: null,
    split: null,
  recording: null,
  zoom: 16,
  toasts: [],
  audioState: "idle",
  settingsOpen: false,
  phaseMs: null,
}));

useStore.subscribe((s, prev) => {
  try {
    if (s.settings !== prev.settings) localStorage.setItem(SETTINGS_KEY, JSON.stringify(s.settings));
    if (s.automix !== prev.automix) localStorage.setItem(AUTOMIX_KEY, JSON.stringify(s.automix));
    if (s.queue !== prev.queue) localStorage.setItem(QUEUE_KEY, JSON.stringify({ ids: s.queue }));
    if (s.marks !== prev.marks) localStorage.setItem(MARKS_KEY, JSON.stringify({ m: s.marks }));
    if (s.folders !== prev.folders || s.folderOf !== prev.folderOf)
      localStorage.setItem(FOLDERS_KEY, JSON.stringify({ folders: s.folders, folderOf: s.folderOf }));
  } catch {
    /* storage unavailable */
  }
});

export const getState = () => useStore.getState();

export function patchDeck(id: DeckId, patch: Partial<DeckState>) {
  useStore.setState((s) => {
    const decks = [...s.decks] as [DeckState, DeckState];
    decks[id] = { ...decks[id], ...patch };
    return { decks };
  });
}

export function setAutomixSettings(patch: Partial<AutomixSettings>) {
  useStore.setState((s) => ({ automix: { ...s.automix, ...patch } }));
}

export function setSettings(patch: Partial<AppSettings>) {
  useStore.setState((s) => ({ settings: { ...s.settings, ...patch } }));
}

export function setRuntime(patch: Partial<AutomixRuntime>) {
  const cur = useStore.getState().runtime;
  let changed = false;
  for (const k of Object.keys(patch) as (keyof AutomixRuntime)[]) {
    if (cur[k] !== patch[k]) {
      changed = true;
      break;
    }
  }
  if (changed) useStore.setState({ runtime: { ...cur, ...patch } });
}

let toastId = 1;
export function toast(text: string, kind: "info" | "error" = "info") {
  const id = toastId++;
  useStore.setState((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, kind }] }));
  setTimeout(() => useStore.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 4500);
}
