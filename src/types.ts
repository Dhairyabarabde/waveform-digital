export type DeckId = 0 | 1;

export interface KeyResult {
  /** e.g. "A minor" */
  name: string;
  /** e.g. "8A" */
  camelot: string;
  /** correlation based confidence 0..1 */
  confidence: number;
  /** true when the detector is not confident */
  uncertain: boolean;
}

export type SectionType = "intro" | "outro" | "breakdown" | "silence" | "main";

export interface Section {
  type: SectionType;
  start: number;
  end: number;
  /** false when the section is a structural fallback rather than a detected feature */
  detected: boolean;
}

export interface IntensityEvent {
  time: number;
  type: "build" | "drop" | "break";
  /** change in dB */
  magnitude: number;
}

export interface Zone {
  kind: "in" | "out" | "break";
  start: number;
  end: number;
}

export interface Waveform {
  binsPerSecond: number;
  /** 0..255 peak amplitude per bin */
  peak: Uint8Array;
  low: Uint8Array;
  mid: Uint8Array;
  high: Uint8Array;
}

export interface TrackAnalysis {
  version: number;
  duration: number;
  sampleRate: number;
  // tempo / grid
  bpm: number;
  bpmConfidence: number;
  bpmUncertain: boolean;
  beatPeriod: number;
  /** time of the first beat of the grid (0 <= t < beatPeriod) */
  firstBeat: number;
  /** index (0..3) of the downbeat within the 4 beat cycle starting at firstBeat */
  downbeatPhase: number;
  downbeatConfidence: number;
  firstDownbeat: number;
  /** time of a phrase (8 bar) boundary */
  phraseOrigin: number;
  // key
  key: KeyResult | null;
  // loudness / energy
  energy: number;
  loudnessDb: number;
  peakDb: number;
  // structure
  audioStart: number;
  audioEnd: number;
  sections: Section[];
  events: IntensityEvent[];
  zones: Zone[];
  mixIn: { start: number; end: number };
  mixOut: { start: number; end: number; detected: boolean };
  introEnd: number;
  outroStart: number;
  bars: { start: number; dur: number; energyDb: Float32Array };
  waveform: Waveform;
  analysisMs: number;
}

export interface TrackInfo {
  id: string;
  fileName: string;
  title: string;
  artist: string | null;
  album: string | null;
  artwork: string | null;
  format: string;
  container: string | null;
  codec: string | null;
  sampleRate: number | null;
  bitrate: number | null;
  channels: number;
  size: number;
  duration: number;
  lossless: boolean;
}

export interface LoopState {
  active: boolean;
  start: number;
  end: number;
  beats: number | null;
}

export type DeckStatus = "empty" | "loading" | "analysing" | "ready" | "error";

export interface DeckState {
  status: DeckStatus;
  stage: string;
  progress: number;
  error: string | null;
  track: TrackInfo | null;
  analysis: TrackAnalysis | null;
  playing: boolean;
  finished: boolean;
  cue: number;
  pitch: number;
  pitchRange: number;
  syncLock: boolean;
  gainDb: number;
  autoGainDb: number;
  low: number;
  mid: number;
  high: number;
  filter: number;
  /** send level into the beat-synced echo, 0..1 */
  echo: number;
  fader: number;
  loop: LoopState;
}

export type TransitionStyle = "smooth" | "beatmatch" | "long" | "quick" | "energy" | "drop" | "echo" | "smart";

/** Points the user placed by hand on a track's timeline (seconds, snapped to bar lines). */
export interface TrackMarks {
  /** where this track starts when it is the incoming one */
  mixIn?: number;
  /** the drop this track should land on when it is the incoming one */
  drop?: number;
  /** where the transition starts when this track is the outgoing one */
  mixOut?: number;
}

export interface TransitionPlan {
  outDeck: DeckId;
  inDeck: DeckId;
  style: TransitionStyle;
  mode: "beatmatch" | "blend";
  /** B beats per A beat (1, 2 or 0.5) */
  relation: number;
  outBpm: number;
  inBpm: number;
  targetBpm: number;
  rateIn: number;
  tempoChangePct: number;
  /** position in out track (sec) where the transition starts / ends */
  outStart: number;
  outEnd: number;
  /** position in incoming track where it must start */
  inStart: number;
  inEnd: number;
  lengthBars: number | null;
  lengthSec: number;
  phraseClass: "phrase" | "half-phrase" | "bar" | "none";
  barNumber: number | null;
  score: number;
  candidates: number;
  energyOut: number;
  energyIn: number;
  keyNote: string | null;
  notes: string[];
  /** the style was picked by Smart Mix */
  smart: boolean;
  /** which of your own points were used */
  manual: ("in" | "drop" | "out")[];
  outTrackId: string;
  inTrackId: string;
}

export type AutomixPhase = "off" | "waiting" | "preparing" | "transitioning" | "complete" | "paused";

export interface AutomixSettings {
  enabled: boolean;
  style: TransitionStyle;
  lengthSec: number;
  beatMatch: boolean;
  autoEq: boolean;
  autoGain: boolean;
  /** apply the suggested style before every transition */
  autoStyle: boolean;
}

export interface AutomixRuntime {
  phase: AutomixPhase;
  paused: boolean;
  plan: TransitionPlan | null;
  progress: number;
  timeToStart: number | null;
  timeLeft: number | null;
  manualCrossfader: boolean;
  phaseErrorMs: number | null;
  message: string;
  completed: number;
}

export interface AppSettings {
  crossfaderCurve: "smooth" | "linear" | "sharp";
  maxTempo: number;
  restoreTempo: boolean;
  limiter: boolean;
  showGrid: boolean;
  waveformStyle: "color" | "mono";
  defaultPitchRange: number;
  outputDeviceId: string;
  /** Separate output used only by the transition preview. */
  previewDeviceId: string;
}

export interface LibraryItem {
  id: string;
  source?: "common" | "personal";
  audioUrl?: string;
  fileName: string;
  title: string;
  artist: string | null;
  duration: number | null;
  bpm: number | null;
  bpmUncertain: boolean;
  key: string | null;
  keyName: string | null;
  keyUncertain: boolean;
  energy: number | null;
  size: number;
  addedAt: number;
  status: "queued" | "analysing" | "ready" | "error";
  progress: number;
  error?: string;
}
