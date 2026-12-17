/**
 * WAVEFORM audio engine.
 *
 * Signal flow (one strip per deck – the HTML audio element is NOT used):
 *
 *   AudioBufferSourceNode -> srcGain (click-free envelope) -> trim
 *     -> EQ low shelf -> EQ mid peak -> EQ high shelf -> low-pass -> high-pass
 *     -> channel fader -> [meter tap] -> crossfader gain -> MASTER bus
 *   MASTER -> master gain -> limiter (compressor) -> soft clipper -> destination (+ L/R meters)
 *
 * Position is derived from the audio clock (ctx.currentTime) – never from a timer.
 */
import type { DeckId } from "../types";
import { clamp } from "./grid";

export interface DeckMix {
  trim: number;
  low: number; // dB
  mid: number; // dB
  high: number; // dB
  filter: number; // -1..1
  echo: number; // send 0..1
  echoTime: number; // seconds
  fader: number; // linear gain
  xfade: number; // linear gain
}

export interface MixerParams {
  decks: [DeckMix, DeckMix];
  master: number;
  limiter: boolean;
}

export interface LevelInfo {
  peak: number;
  rms: number;
}

interface LoopRange {
  active: boolean;
  start: number;
  end: number;
}

interface DeckCh {
  id: DeckId;
  buffer: AudioBuffer | null;
  trim: GainNode;
  low: BiquadFilterNode;
  mid: BiquadFilterNode;
  high: BiquadFilterNode;
  lp: BiquadFilterNode;
  hp: BiquadFilterNode;
  fader: GainNode;
  send: GainNode;
  delay: DelayNode;
  meter: AnalyserNode;
  xfade: GainNode;
  source: AudioBufferSourceNode | null;
  srcGain: GainNode | null;
  playing: boolean;
  startCtx: number;
  startPos: number;
  baseRate: number;
  bend: number;
  jog: number | null;
  corr: number;
  rate: number;
  loop: LoopRange;
  lastGrain: number;
}

/** EQ knob (0..1, 0.5 = flat) to dB. Full left is a near-kill. */
export function eqKnobToDb(v: number): number {
  if (v >= 0.5) return (v - 0.5) * 2 * 6;
  const t = 1 - v * 2;
  return -Math.pow(t, 1.5) * 40;
}

/** crossfader position (-1..1) to the two channel gains */
export function crossfaderGains(x: number, curve: "smooth" | "linear" | "sharp"): [number, number] {
  const p = clamp((x + 1) / 2, 0, 1);
  if (curve === "linear") return [1 - p, p];
  if (curve === "sharp") return [clamp((1 - p) * 4, 0, 1), clamp(p * 4, 0, 1)];
  return [Math.cos((p * Math.PI) / 2), Math.sin((p * Math.PI) / 2)];
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  decks: DeckCh[] = [];
  private master!: GainNode;
  private comp!: DynamicsCompressorNode;
  private clip!: WaveShaperNode;
  private anaL!: AnalyserNode;
  private anaR!: AnalyserNode;
  private buf = new Float32Array(1024);
  private lastMixer: MixerParams | null = null;

  onEnded: ((id: DeckId) => void) | null = null;
  onPlayState: ((id: DeckId, playing: boolean) => void) | null = null;
  onContextState: ((state: string) => void) | null = null;

  ensure(): AudioContext {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC({ latencyHint: "interactive" });
    this.ctx = ctx;
    ctx.onstatechange = () => this.onContextState?.(ctx.state);

    this.master = ctx.createGain();
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -1.5;
    this.comp.knee.value = 0;
    this.comp.ratio.value = 20;
    this.comp.attack.value = 0.001;
    this.comp.release.value = 0.12;
    this.clip = ctx.createWaveShaper();
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1;
      const ax = Math.abs(x);
      curve[i] = ax < 0.8 ? x : Math.sign(x) * (0.8 + 0.19 * Math.tanh((ax - 0.8) / 0.19));
    }
    this.clip.curve = curve;
    this.clip.oversample = "2x";
    const split = ctx.createChannelSplitter(2);
    this.anaL = ctx.createAnalyser();
    this.anaR = ctx.createAnalyser();
    this.anaL.fftSize = 1024;
    this.anaR.fftSize = 1024;
    this.anaL.smoothingTimeConstant = 0;
    this.anaR.smoothingTimeConstant = 0;
    this.master.connect(this.comp);
    this.comp.connect(this.clip);
    this.clip.connect(ctx.destination);
    this.clip.connect(split);
    split.connect(this.anaL, 0);
    split.connect(this.anaR, 1);

    for (const id of [0, 1] as DeckId[]) {
      const trim = ctx.createGain();
      const low = ctx.createBiquadFilter();
      low.type = "lowshelf";
      low.frequency.value = 220;
      const mid = ctx.createBiquadFilter();
      mid.type = "peaking";
      mid.frequency.value = 1100;
      mid.Q.value = 0.6;
      const high = ctx.createBiquadFilter();
      high.type = "highshelf";
      high.frequency.value = 3600;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 22000;
      lp.Q.value = 0.5;
      const hp = ctx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 10;
      hp.Q.value = 0.5;
      const fader = ctx.createGain();
      const meter = ctx.createAnalyser();
      meter.fftSize = 1024;
      meter.smoothingTimeConstant = 0;
      const xfade = ctx.createGain();
      trim.connect(low);
      low.connect(mid);
      mid.connect(high);
      high.connect(lp);
      lp.connect(hp);
      hp.connect(fader);
      fader.connect(meter);
      fader.connect(xfade);
      // echo taps before the crossfader, so its tail keeps ringing after the deck is cut
      const send = ctx.createGain();
      send.gain.value = 0;
      const delay = ctx.createDelay(2);
      const feedback = ctx.createGain();
      feedback.gain.value = 0.55;
      fader.connect(send);
      send.connect(delay);
      delay.connect(feedback);
      feedback.connect(delay);
      delay.connect(this.master);
      xfade.connect(this.master);
      this.decks[id] = {
        id,
        buffer: null,
        trim,
        low,
        mid,
        high,
        lp,
        hp,
        fader,
        send,
        delay,
        meter,
        xfade,
        source: null,
        srcGain: null,
        playing: false,
        startCtx: 0,
        startPos: 0,
        baseRate: 1,
        bend: 1,
        jog: null,
        corr: 0,
        rate: 1,
        loop: { active: false, start: 0, end: 0 },
        lastGrain: 0,
      };
    }
    if (this.lastMixer) this.applyMixer(this.lastMixer, true);
    return ctx;
  }

  resume() {
    const ctx = this.ensure();
    if (ctx.state !== "running") void ctx.resume();
  }

  async decode(data: ArrayBuffer): Promise<AudioBuffer> {
    const ctx = this.ensure();
    return ctx.decodeAudioData(data);
  }

  // ------------------------------------------------------------------ mixer parameters
  applyMixer(m: MixerParams, immediate = false) {
    this.lastMixer = m;
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const tc = immediate ? 0.001 : 0.02;
    const set = (p: AudioParam, v: number, k = tc) => p.setTargetAtTime(v, t, k);
    for (const id of [0, 1] as DeckId[]) {
      const d = this.decks[id];
      const x = m.decks[id];
      set(d.trim.gain, x.trim);
      set(d.low.gain, x.low);
      set(d.mid.gain, x.mid);
      set(d.high.gain, x.high);
      set(d.fader.gain, x.fader, 0.012);
      set(d.xfade.gain, x.xfade, 0.012);
      set(d.send.gain, x.echo);
      set(d.delay.delayTime, Math.min(2, x.echoTime));
      const f = x.filter;
      const a = Math.abs(f);
      if (a < 0.02) {
        set(d.lp.frequency, 22000);
        set(d.hp.frequency, 10);
        set(d.lp.Q, 0.5);
        set(d.hp.Q, 0.5);
      } else if (f < 0) {
        set(d.lp.frequency, Math.min(22000, 20000 * Math.pow(0.01, a)));
        set(d.lp.Q, 0.5 + 4.5 * a * a);
        set(d.hp.frequency, 10);
        set(d.hp.Q, 0.5);
      } else {
        set(d.hp.frequency, 20 * Math.pow(400, a));
        set(d.hp.Q, 0.5 + 4.5 * a * a);
        set(d.lp.frequency, 22000);
        set(d.lp.Q, 0.5);
      }
    }
    set(this.master.gain, m.master, 0.015);
    this.comp.threshold.setTargetAtTime(m.limiter ? -1.5 : 0, t, 0.01);
    this.comp.ratio.setTargetAtTime(m.limiter ? 20 : 1, t, 0.01);
  }

  // ------------------------------------------------------------------ buffers
  loadBuffer(id: DeckId, buffer: AudioBuffer | null) {
    this.ensure();
    const d = this.decks[id];
    this.stopSource(d, 0.005);
    d.playing = false;
    d.buffer = buffer;
    d.startPos = 0;
    d.loop = { active: false, start: 0, end: 0 };
    d.corr = 0;
    d.bend = 1;
    d.jog = null;
    d.rate = d.baseRate;
  }

  getBuffer(id: DeckId) {
    return this.decks[id]?.buffer ?? null;
  }

  duration(id: DeckId) {
    return this.decks[id]?.buffer?.duration ?? 0;
  }

  // ------------------------------------------------------------------ transport
  private audibleTime(): number {
    const ctx = this.ctx!;
    try {
      const ts = ctx.getOutputTimestamp();
      if (ts && ts.contextTime && ts.performanceTime) {
        const t = ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
        if (Math.abs(t - ctx.currentTime) < 0.5) return t;
      }
    } catch {
      /* ignore */
    }
    return ctx.currentTime;
  }

  private posAt(d: DeckCh, t: number): number {
    if (!d.buffer) return 0;
    let p = d.startPos + Math.max(0, t - d.startCtx) * d.rate;
    const l = d.loop;
    if (l.active && l.end > l.start && p >= l.end) {
      const len = l.end - l.start;
      p = l.start + ((p - l.start) % len);
    }
    return clamp(p, 0, d.buffer.duration);
  }

  /** current track position in seconds. `audible` compensates for output latency (for display). */
  position(id: DeckId, audible = false): number {
    const d = this.decks[id];
    if (!d || !d.buffer) return 0;
    if (!this.ctx || !d.playing) return d.startPos;
    return this.posAt(d, audible ? this.audibleTime() : this.ctx.currentTime);
  }

  isPlaying(id: DeckId) {
    return !!this.decks[id]?.playing;
  }

  /** playing AND the (possibly scheduled) start time has been reached */
  isRunning(id: DeckId) {
    const d = this.decks[id];
    return !!d && d.playing && !!this.ctx && this.ctx.currentTime >= d.startCtx;
  }

  now() {
    return this.ctx ? this.ctx.currentTime : 0;
  }

  private startSource(d: DeckCh, when: number, offset: number, fade: number) {
    const ctx = this.ctx!;
    if (!d.buffer) return;
    const src = ctx.createBufferSource();
    src.buffer = d.buffer;
    src.playbackRate.value = d.rate;
    if (d.loop.active && d.loop.end > d.loop.start) {
      src.loop = true;
      src.loopStart = d.loop.start;
      src.loopEnd = d.loop.end;
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, when);
    g.gain.linearRampToValueAtTime(1, when + fade);
    src.connect(g);
    g.connect(d.trim);
    const off = clamp(offset, 0, Math.max(0, d.buffer.duration - 0.001));
    src.start(when, off);
    d.source = src;
    d.srcGain = g;
    d.startCtx = when;
    d.startPos = off;
    d.playing = true;
    src.onended = () => {
      if (d.source !== src) return;
      d.source = null;
      d.srcGain = null;
      d.playing = false;
      d.startPos = d.buffer ? d.buffer.duration : 0;
      this.onPlayState?.(d.id, false);
      this.onEnded?.(d.id);
    };
  }

  private stopSource(d: DeckCh, fade = 0.006) {
    const src = d.source;
    if (!src || !this.ctx) {
      d.source = null;
      return;
    }
    const t = this.ctx.currentTime;
    const g = d.srcGain;
    src.onended = null;
    d.source = null;
    d.srcGain = null;
    try {
      if (g) {
        g.gain.cancelScheduledValues(t);
        g.gain.setValueAtTime(g.gain.value, t);
        g.gain.linearRampToValueAtTime(0, t + fade);
      }
      src.stop(t + fade + 0.002);
    } catch {
      /* already stopped */
    }
  }

  play(id: DeckId) {
    const ctx = this.ensure();
    this.resume();
    const d = this.decks[id];
    if (!d.buffer || d.playing) return;
    let pos = d.startPos;
    if (pos >= d.buffer.duration - 0.05) pos = 0;
    this.startSource(d, ctx.currentTime + 0.002, pos, 0.006);
    this.onPlayState?.(id, true);
  }

  /** start playback at an exact audio-clock time from a given track position */
  playAt(id: DeckId, when: number, pos: number, fade = 0.002) {
    const ctx = this.ensure();
    const d = this.decks[id];
    if (!d.buffer) return;
    this.stopSource(d, 0.004);
    this.startSource(d, Math.max(when, ctx.currentTime + 0.001), pos, fade);
    this.onPlayState?.(id, true);
  }

  pause(id: DeckId) {
    const d = this.decks[id];
    if (!d || !d.playing) return;
    const p = this.position(id);
    this.stopSource(d, 0.008);
    d.playing = false;
    d.startPos = p;
    this.onPlayState?.(id, false);
  }

  seek(id: DeckId, pos: number) {
    const d = this.decks[id];
    if (!d || !d.buffer) return;
    const p = clamp(pos, 0, d.buffer.duration);
    if (d.playing && this.ctx) {
      this.stopSource(d, 0.004);
      this.startSource(d, this.ctx.currentTime + 0.001, p, 0.004);
    } else {
      d.startPos = p;
    }
  }

  /** play a short snippet (scrubbing while paused) */
  grain(id: DeckId, pos: number, dur = 0.1) {
    const d = this.decks[id];
    if (!d?.buffer || d.playing || !this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    if (t - d.lastGrain < 0.045) return;
    d.lastGrain = t;
    const src = ctx.createBufferSource();
    src.buffer = d.buffer;
    src.playbackRate.value = Math.max(0.25, d.baseRate);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + 0.008);
    g.gain.setValueAtTime(1, t + dur - 0.02);
    g.gain.linearRampToValueAtTime(0, t + dur);
    src.connect(g);
    g.connect(d.trim);
    src.start(t, clamp(pos, 0, d.buffer.duration - 0.01), dur + 0.05);
    src.stop(t + dur + 0.02);
  }

  // ------------------------------------------------------------------ rate
  rate(id: DeckId) {
    return this.decks[id]?.rate ?? 1;
  }

  /** rate without the phase-correction term – used as the sync reference */
  nominalRate(id: DeckId) {
    const d = this.decks[id];
    return d ? d.baseRate * d.bend * (d.jog ?? 1) : 1;
  }

  private commitRate(d: DeckCh) {
    const r = clamp(d.baseRate * d.bend * (d.jog ?? 1) * (1 + d.corr), 0, 4);
    if (Math.abs(r - d.rate) < 1e-7) return;
    const ctx = this.ctx;
    if (ctx && d.playing) {
      const now = ctx.currentTime;
      if (now >= d.startCtx) {
        d.startPos = this.posAt(d, now);
        d.startCtx = now;
      }
    }
    d.rate = r;
    if (d.source && ctx) d.source.playbackRate.setValueAtTime(r, ctx.currentTime);
  }

  setBaseRate(id: DeckId, r: number) {
    const d = this.decks[id];
    if (!d) return;
    d.baseRate = clamp(r, 0.1, 4);
    this.commitRate(d);
  }

  setBend(id: DeckId, f: number) {
    const d = this.decks[id];
    if (!d) return;
    d.bend = f;
    this.commitRate(d);
  }

  setJog(id: DeckId, f: number | null) {
    const d = this.decks[id];
    if (!d) return;
    d.jog = f;
    this.commitRate(d);
  }

  setCorr(id: DeckId, c: number) {
    const d = this.decks[id];
    if (!d) return;
    d.corr = clamp(c, -0.04, 0.04);
    this.commitRate(d);
  }

  // ------------------------------------------------------------------ loop
  setLoop(id: DeckId, loop: LoopRange) {
    const d = this.decks[id];
    if (!d) return;
    const ctx = this.ctx;
    if (ctx && d.playing) {
      const now = ctx.currentTime;
      if (now >= d.startCtx) {
        d.startPos = this.posAt(d, now);
        d.startCtx = now;
      }
    }
    d.loop = { ...loop };
    const valid = loop.active && loop.end > loop.start;
    if (d.source) {
      if (valid) {
        d.source.loopStart = loop.start;
        d.source.loopEnd = loop.end;
        d.source.loop = true;
        if (d.startPos >= loop.end) this.seek(id, loop.start);
      } else {
        d.source.loop = false;
      }
    } else if (!valid) {
      d.loop.active = false;
    }
  }

  // ------------------------------------------------------------------ metering / info
  private level(node: AnalyserNode): LevelInfo {
    node.getFloatTimeDomainData(this.buf as Float32Array<ArrayBuffer>);
    let peak = 0;
    let sum = 0;
    for (let i = 0; i < this.buf.length; i++) {
      const v = this.buf[i];
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
      sum += v * v;
    }
    return { peak, rms: Math.sqrt(sum / this.buf.length) };
  }

  deckLevel(id: DeckId): LevelInfo {
    if (!this.ctx) return { peak: 0, rms: 0 };
    return this.level(this.decks[id].meter);
  }

  masterLevel(): [LevelInfo, LevelInfo] {
    if (!this.ctx) return [{ peak: 0, rms: 0 }, { peak: 0, rms: 0 }];
    return [this.level(this.anaL), this.level(this.anaR)];
  }

  limiterReduction(): number {
    return this.ctx ? this.comp.reduction : 0;
  }

  info() {
    const ctx = this.ctx;
    if (!ctx) return { state: "idle", sampleRate: 0, latencyMs: 0 };
    const out = (ctx as unknown as { outputLatency?: number }).outputLatency ?? 0;
    return { state: ctx.state, sampleRate: ctx.sampleRate, latencyMs: (ctx.baseLatency + out) * 1000 };
  }

  async setSink(deviceId: string) {
    const ctx = this.ensure() as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (ctx.setSinkId) await ctx.setSinkId(deviceId === "default" ? "" : deviceId);
  }

  /** tap the final stereo output (after master volume and limiter); returns a function that stops it */
  tapOutput(onData: (l: Float32Array, r: Float32Array) => void): { sampleRate: number; release: () => void } {
    const ctx = this.ensure();
    const node = ctx.createScriptProcessor(4096, 2, 2);
    const mute = ctx.createGain();
    mute.gain.value = 0;
    node.onaudioprocess = (e) => onData(new Float32Array(e.inputBuffer.getChannelData(0)), new Float32Array(e.inputBuffer.getChannelData(1)));
    this.clip.connect(node);
    node.connect(mute);
    mute.connect(ctx.destination);
    return {
      sampleRate: ctx.sampleRate,
      release: () => {
        node.onaudioprocess = null;
        this.clip.disconnect(node);
        node.disconnect();
        mute.disconnect();
      },
    };
  }

  supportsSink() {
    return typeof AudioContext !== "undefined" && "setSinkId" in AudioContext.prototype;
  }
}

export const engine = new AudioEngine();
