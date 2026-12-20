import { useEffect, useRef } from "react";
import type { DeckId, TrackAnalysis } from "../types";
import { engine } from "../audio/engine";
import { nudgeGrid, seekDeck } from "../actions";
import { getState, useStore } from "../store";
import { fitCanvas } from "../utils/canvas";
import { fmtTime } from "../utils/format";
import { Btn, Chip, DECK_COLORS, RafText } from "./ui";
import { SEG_COLORS, structureOf } from "../audio/structure";
import { MARK_LABEL, clearAllMarks, clearMark, jumpToMark, setMark, type MarkKind } from "../marks";

const MARK_COLORS: Record<MarkKind, string> = { mixIn: "#58d69b", drop: "#ffd24a", mixOut: "#ff6a5a" };

export const ZOOMS = [4, 8, 16, 32, 64];

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgba = (hex: string, a: number) => {
  const [r, g, b] = rgb(hex);
  return `rgba(${r},${g},${b},${a})`;
};

const ZONE_COLORS = { in: "#3fb68b", out: "#e0705f", break: "#9a82ea" } as const;
const EVENT_COLORS = { drop: "#ffb347", build: "#7ed6a8", break: "#b19cff" } as const;

let colBuf = { n: 0, p: new Float32Array(0), m: new Float32Array(0), h: new Float32Array(0) };

// ------------------------------------------------------------------------------------ main canvas

function drawMain(g: CanvasRenderingContext2D, W: number, H: number, u: number, id: DeckId, color: string, pos: number) {
  const s = getState();
  const d = s.decks[id];
  const a = d.analysis;
  g.fillStyle = "#0a0a0c";
  g.fillRect(0, 0, W, H);
  const top = 15 * u;
  const bot = 7 * u;
  const body = H - top - bot;
  const mid = top + body / 2;
  const amp = body / 2 - 2 * u;
  g.font = `600 ${9 * u}px "JetBrains Mono", monospace`;
  g.textBaseline = "alphabetic";

  if (!a || d.status !== "ready") {
    g.fillStyle = "#1c1c20";
    g.fillRect(0, mid, W, Math.max(1, u));
    g.fillStyle = "#6a6a74";
    g.textAlign = "center";
    g.font = `600 ${11 * u}px "Inter", sans-serif`;
    const msg =
      d.status === "analysing"
        ? `ANALYSING · ${d.stage} · ${Math.round(d.progress * 100)}%`
        : d.status === "loading"
          ? `LOADING · ${d.stage}`
          : `DROP A TRACK ON DECK ${id + 1}`;
    g.fillText(msg, W / 2, mid + 4 * u);
    if (d.status === "analysing" || d.status === "loading") {
      g.fillStyle = "#1c1c20";
      g.fillRect(W * 0.3, mid + 14 * u, W * 0.4, 3 * u);
      g.fillStyle = color;
      g.fillRect(W * 0.3, mid + 14 * u, W * 0.4 * d.progress, 3 * u);
    }
    g.textAlign = "left";
    return;
  }

  const gridOn = a.bpmConfidence >= 0.15;
  const P = gridOn ? a.beatPeriod : 0.5;
  const viewSec = s.zoom * P;
  const pps = W / viewSec;
  const phX = Math.floor(W * 0.35);
  const tL = pos - phX / pps;
  const tR = tL + viewSec;
  const X = (t: number) => phX + (t - pos) * pps;
  const am = s.automix;
  const rt = s.runtime;
  const plan = am.enabled ? rt.plan : null;
  const planRegion =
    plan && (plan.outDeck === id || plan.inDeck === id)
      ? plan.outDeck === id
        ? { t0: plan.outStart, t1: plan.outEnd, out: true }
        : { t0: plan.inStart, t1: plan.inEnd, out: false }
      : null;

  // transition region (fill behind the waveform)
  if (planRegion) {
    const x0 = Math.max(0, X(planRegion.t0));
    const x1 = Math.min(W, X(planRegion.t1));
    if (x1 > x0) {
      g.fillStyle = "rgba(255,157,46,0.12)";
      g.fillRect(x0, top, x1 - x0, body);
      if (rt.phase === "transitioning") {
        const xp = Math.min(W, Math.max(0, X(planRegion.t0 + (planRegion.t1 - planRegion.t0) * rt.progress)));
        g.fillStyle = "rgba(255,157,46,0.16)";
        g.fillRect(x0, top, Math.max(0, xp - x0), body);
      }
    }
  }

  // centre line
  g.fillStyle = "#1a1a1e";
  g.fillRect(0, Math.floor(mid), W, Math.max(1, u));

  // ---- waveform columns
  const wf = a.waveform;
  const bps = wf.binsPerSecond;
  const nb = wf.peak.length;
  if (colBuf.n < W) colBuf = { n: W, p: new Float32Array(W), m: new Float32Array(W), h: new Float32Array(W) };
  const { p: cp, m: cm, h: ch } = colBuf;
  for (let x = 0; x < W; x++) {
    const t0 = tL + x / pps;
    let i0 = Math.floor(t0 * bps);
    let i1 = Math.max(i0 + 1, Math.ceil((t0 + 1 / pps) * bps));
    if (i1 <= 0 || i0 >= nb) {
      cp[x] = cm[x] = ch[x] = 0;
      continue;
    }
    if (i0 < 0) i0 = 0;
    if (i1 > nb) i1 = nb;
    let mp = 0;
    let ml = 0;
    let mh = 0;
    for (let i = i0; i < i1; i++) {
      const pv = wf.peak[i];
      if (pv > mp) mp = pv;
      const lv = wf.low[i] > wf.mid[i] ? wf.low[i] : wf.mid[i];
      if (lv > ml) ml = lv;
      if (wf.high[i] > mh) mh = wf.high[i];
    }
    cp[x] = mp / 255;
    cm[x] = ml / 255;
    ch[x] = mh / 255;
  }
  const mono = s.settings.waveformStyle === "mono";
  const layers: { arr: Float32Array; played: string; ahead: string; scale: number }[] = mono
    ? [{ arr: cp, played: rgba(color, 0.32), ahead: rgba(color, 0.92), scale: 1 }]
    : [
        { arr: cp, played: rgba(color, 0.2), ahead: rgba(color, 0.42), scale: 1 },
        { arr: cm, played: rgba(color, 0.5), ahead: rgba(color, 0.95), scale: 1 },
        { arr: ch, played: "rgba(255,255,255,0.3)", ahead: "rgba(255,255,255,0.85)", scale: 1 },
      ];
  for (const L of layers) {
    for (let pass = 0; pass < 2; pass++) {
      const xa = pass === 0 ? 0 : phX;
      const xb = pass === 0 ? phX : W;
      g.fillStyle = pass === 0 ? L.played : L.ahead;
      for (let x = xa; x < xb; x++) {
        const v = L.arr[x];
        if (v <= 0) continue;
        const hh = Math.max(0.6 * u, v * amp * L.scale);
        g.fillRect(x, mid - hh, 1, hh * 2);
      }
    }
  }

  // ---- beat grid
  if (gridOn && s.settings.showGrid) {
    const pxBeat = P * pps;
    const k0 = Math.ceil((tL - a.firstBeat) / P);
    const k1 = Math.floor((tR - a.firstBeat) / P);
    const barOffset = Math.round((a.phraseOrigin - a.firstDownbeat) / (4 * P));
    for (let k = k0; k <= k1; k++) {
      const t = a.firstBeat + k * P;
      const x = Math.round(X(t));
      const rel = k - a.downbeatPhase;
      const isDown = ((rel % 4) + 4) % 4 === 0;
      if (!isDown) {
        if (pxBeat < 7 * u) continue;
        g.fillStyle = "rgba(255,255,255,0.11)";
        g.fillRect(x, top, Math.max(1, u * 0.8), body);
        continue;
      }
      const barIdx = rel / 4;
      const isPhrase = (((barIdx - barOffset) % 8) + 8) % 8 === 0;
      if (isPhrase) {
        g.fillStyle = "rgba(255,157,46,0.95)";
        g.fillRect(x, 3 * u, Math.max(2, u * 1.6), H - 3 * u - bot + 3 * u);
        g.fillStyle = "#ffb04f";
        g.textAlign = "left";
        g.fillText(String(barIdx + 1), x + 4 * u, 11 * u);
      } else {
        g.fillStyle = "rgba(255,255,255,0.34)";
        g.fillRect(x, top - 4 * u, Math.max(1, u), body + 4 * u);
        if (pxBeat * 4 > 62 * u) {
          g.fillStyle = "rgba(255,255,255,0.5)";
          g.textAlign = "left";
          g.fillText(String(barIdx + 1), x + 4 * u, 11 * u);
        }
      }
    }
  }

  // ---- analysis zones along the bottom edge
  for (const z of a.zones) {
    const x0 = Math.max(0, X(z.start));
    const x1 = Math.min(W, X(z.end));
    if (x1 <= x0) continue;
    g.fillStyle = rgba(ZONE_COLORS[z.kind], 0.85);
    g.fillRect(x0, H - bot + 2 * u, x1 - x0, 3 * u);
  }

  // ---- silent / inaudible regions (leading + trailing silence and silent gaps)
  {
    const silent: [number, number][] = [];
    if (a.audioStart > 0.2) silent.push([0, a.audioStart]);
    if (a.duration - a.audioEnd > 0.2) silent.push([a.audioEnd, a.duration]);
    for (const sct of a.sections) if (sct.type === "silence") silent.push([sct.start, sct.end]);
    g.fillStyle = "rgba(10,10,12,0.55)";
    for (const [s0, s1] of silent) {
      const x0 = Math.max(0, X(s0));
      const x1 = Math.min(W, X(s1));
      if (x1 <= x0) continue;
      g.fillRect(x0, top, x1 - x0, body);
      g.fillStyle = "rgba(160,160,172,0.5)";
      g.fillRect(x0, top, x1 - x0, 2 * u);
      if (x1 - x0 > 60 * u) {
        g.font = `700 ${7.5 * u}px "JetBrains Mono", monospace`;
        g.fillText("SILENCE", x0 + 6 * u, top + 12 * u);
        g.font = `600 ${9 * u}px "JetBrains Mono", monospace`;
      }
      g.fillStyle = "rgba(10,10,12,0.55)";
    }
  }

  // ---- intensity events
  g.textAlign = "left";
  for (const e of a.events) {
    const x = X(e.time);
    if (x < -40 * u || x > W + 40 * u) continue;
    g.fillStyle = EVENT_COLORS[e.type];
    g.beginPath();
    g.moveTo(x - 4 * u, 1 * u);
    g.lineTo(x + 4 * u, 1 * u);
    g.lineTo(x, 8 * u);
    g.closePath();
    g.fill();
    if (pps * 4 * P > 60 * u) {
      g.font = `700 ${7.5 * u}px "JetBrains Mono", monospace`;
      g.fillText(e.type.toUpperCase(), x + 6 * u, 7.5 * u);
      g.font = `600 ${9 * u}px "JetBrains Mono", monospace`;
    }
  }

  // ---- loop
  if (d.loop.end > d.loop.start) {
    const x0 = X(d.loop.start);
    const x1 = X(d.loop.end);
    g.fillStyle = d.loop.active ? "rgba(88,214,155,0.2)" : "rgba(88,214,155,0.06)";
    g.fillRect(Math.max(0, x0), top, Math.min(W, x1) - Math.max(0, x0), body);
    g.fillStyle = d.loop.active ? "#58d69b" : "rgba(88,214,155,0.5)";
    g.fillRect(x0, top, 2 * u, body);
    g.fillRect(x1 - 2 * u, top, 2 * u, body);
    if (d.loop.active) {
      g.fillText("LOOP" + (d.loop.beats ? ` ${d.loop.beats < 1 ? "1/2" : d.loop.beats}` : ""), Math.max(2 * u, x0) + 6 * u, top + 11 * u);
    }
  }

  // ---- detected song sections (intro / build / drop / breakdown / outro)
  {
    const sh = 9 * u;
    for (const sg of structureOf(a)) {
      const x0 = Math.max(0, X(sg.start));
      const x1 = Math.min(W, X(sg.end));
      if (x1 <= x0) continue;
      g.fillStyle = rgba(SEG_COLORS[sg.type], 0.82);
      g.fillRect(x0, top, x1 - x0, sh);
      g.fillStyle = "rgba(0,0,0,0.6)";
      g.fillRect(x0, top, 1, sh);
      g.font = `700 ${7 * u}px "JetBrains Mono", monospace`;
      const lab = sg.type.toUpperCase();
      if (x1 - x0 > g.measureText(lab).width + 8 * u) {
        g.fillStyle = "#0a0a0c";
        g.fillText(lab, Math.max(x0, 0) + 4 * u, top + 7 * u);
      }
    }
    g.font = `600 ${9 * u}px "JetBrains Mono", monospace`;
  }

  // ---- manual transition points
  {
    const mk = s.marks[d.track!.id];
    if (mk) {
      for (const k of ["mixIn", "drop", "mixOut"] as MarkKind[]) {
        const t = mk[k];
        if (t == null) continue;
        const x = X(t);
        if (x < -40 * u || x > W + 40 * u) continue;
        g.fillStyle = MARK_COLORS[k];
        g.fillRect(x - u, top, 2 * u, body);
        g.font = `800 ${8 * u}px "JetBrains Mono", monospace`;
        const lab = MARK_LABEL[k];
        const tw = g.measureText(lab).width;
        g.fillRect(x, top + body - 12 * u, tw + 8 * u, 12 * u);
        g.fillStyle = "#0a0a0c";
        g.fillText(lab, x + 4 * u, top + body - 3 * u);
      }
      g.font = `600 ${9 * u}px "JetBrains Mono", monospace`;
    }
  }

  // ---- transition region borders + label
  if (planRegion) {
    const x0 = X(planRegion.t0);
    const x1 = X(planRegion.t1);
    const c0 = Math.max(0, x0);
    const c1 = Math.min(W, x1);
    if (c1 > c0) {
      g.fillStyle = "rgba(255,157,46,0.95)";
      g.fillRect(c0, top, c1 - c0, 2 * u);
      g.fillRect(c0, top + body - 2 * u, c1 - c0, 2 * u);
      if (x0 >= 0 && x0 <= W) g.fillRect(x0, top, 2 * u, body);
      if (x1 >= 0 && x1 <= W) g.fillRect(x1 - 2 * u, top, 2 * u, body);
      const label = `${planRegion.out ? "MIX OUT" : "MIX IN"} · ${plan!.lengthBars ? plan!.lengthBars + " BARS" : plan!.lengthSec.toFixed(0) + " S"} · ${plan!.mode === "beatmatch" ? "BEAT-MATCHED" : "BLEND"}`;
      g.font = `700 ${8.5 * u}px "JetBrains Mono", monospace`;
      const tw = g.measureText(label).width;
      if (c1 - c0 > tw + 16 * u) {
        g.fillStyle = "rgba(0,0,0,0.55)";
        g.fillRect(Math.max(c0, 0) + 5 * u, top + 12 * u, tw + 10 * u, 14 * u);
        g.fillStyle = "#ffb04f";
        g.fillText(label, Math.max(c0, 0) + 10 * u, top + 22 * u);
      }
      g.font = `600 ${9 * u}px "JetBrains Mono", monospace`;
    }
  }

  // ---- cue marker
  {
    const x = X(d.cue);
    if (x > -20 * u && x < W + 20 * u) {
      g.fillStyle = "#ff6a3d";
      g.fillRect(x, top, Math.max(1, u * 1.5), body);
      g.fillRect(x, H - bot - 11 * u, 12 * u, 11 * u);
      g.fillStyle = "#000";
      g.textAlign = "center";
      g.fillText("C", x + 6 * u, H - bot - 2.5 * u);
      g.textAlign = "left";
    }
  }

  // ---- playhead
  g.fillStyle = "#ffffff";
  g.fillRect(phX - Math.floor(u * 0.75), 0, Math.max(2, Math.round(u * 1.5)), H);
  g.beginPath();
  g.moveTo(phX - 5 * u, 0);
  g.lineTo(phX + 5 * u, 0);
  g.lineTo(phX, 7 * u);
  g.closePath();
  g.fill();
  g.beginPath();
  g.moveTo(phX - 5 * u, H);
  g.lineTo(phX + 5 * u, H);
  g.lineTo(phX, H - 7 * u);
  g.closePath();
  g.fill();
}

// ------------------------------------------------------------------------------------ overview

interface OvCache {
  key: TrackAnalysis | null;
  w: number;
  h: number;
  color: string;
  canvas: HTMLCanvasElement | null;
}

function buildOverview(cache: OvCache, a: TrackAnalysis, W: number, H: number, u: number, color: string) {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  g.fillStyle = "#0a0a0c";
  g.fillRect(0, 0, W, H);
  const wf = a.waveform;
  const nb = wf.peak.length;
  const mid = (H - 4 * u) / 2;
  const amp = mid - 1 * u;
  for (let x = 0; x < W; x++) {
    const i0 = Math.floor((x / W) * nb);
    const i1 = Math.max(i0 + 1, Math.floor(((x + 1) / W) * nb));
    let mp = 0;
    let ml = 0;
    for (let i = i0; i < i1 && i < nb; i++) {
      if (wf.peak[i] > mp) mp = wf.peak[i];
      const lv = wf.low[i] > wf.mid[i] ? wf.low[i] : wf.mid[i];
      if (lv > ml) ml = lv;
    }
    const hp = Math.max(0.5 * u, (mp / 255) * amp);
    const hl = (ml / 255) * amp;
    g.fillStyle = rgba(color, 0.4);
    g.fillRect(x, mid - hp, 1, hp * 2);
    g.fillStyle = rgba(color, 0.9);
    g.fillRect(x, mid - hl, 1, hl * 2);
  }
  const sx = (t: number) => (t / a.duration) * W;
  for (const sg of structureOf(a)) {
    g.fillStyle = rgba(SEG_COLORS[sg.type], 0.95);
    g.fillRect(sx(sg.start), H - 4 * u, Math.max(1, sx(sg.end) - sx(sg.start)), 4 * u);
  }
  for (const e of a.events) {
    g.fillStyle = EVENT_COLORS[e.type];
    g.fillRect(sx(e.time), 0, Math.max(1, u), 4 * u);
  }
  cache.canvas = c;
  cache.key = a;
  cache.w = W;
  cache.h = H;
  cache.color = color;
}

function drawOverview(g: CanvasRenderingContext2D, W: number, H: number, u: number, id: DeckId, color: string, pos: number, cache: OvCache) {
  const s = getState();
  const d = s.decks[id];
  const a = d.analysis;
  if (!a || d.status !== "ready") {
    g.fillStyle = "#0a0a0c";
    g.fillRect(0, 0, W, H);
    g.fillStyle = "#16161a";
    g.fillRect(0, H / 2 - u / 2, W, Math.max(1, u));
    return;
  }
  if (cache.key !== a || cache.w !== W || cache.h !== H || cache.color !== color || !cache.canvas) buildOverview(cache, a, W, H, u, color);
  g.drawImage(cache.canvas!, 0, 0);
  const sx = (t: number) => (t / a.duration) * W;
  const px = sx(pos);
  g.fillStyle = "rgba(0,0,0,0.5)";
  g.fillRect(0, 0, px, H);
  const plan = s.automix.enabled ? s.runtime.plan : null;
  if (plan && (plan.outDeck === id || plan.inDeck === id)) {
    const out = plan.outDeck === id;
    const x0 = sx(out ? plan.outStart : plan.inStart);
    const x1 = sx(out ? plan.outEnd : plan.inEnd);
    g.fillStyle = "rgba(255,157,46,0.28)";
    g.fillRect(x0, 0, Math.max(2 * u, x1 - x0), H);
    g.fillStyle = "#ff9d2e";
    g.fillRect(x0, 0, Math.max(2 * u, x1 - x0), 2 * u);
    g.fillRect(x0, H - 2 * u, Math.max(2 * u, x1 - x0), 2 * u);
  }
  if (d.loop.end > d.loop.start) {
    g.fillStyle = d.loop.active ? "rgba(88,214,155,0.5)" : "rgba(88,214,155,0.2)";
    g.fillRect(sx(d.loop.start), 0, Math.max(2 * u, sx(d.loop.end) - sx(d.loop.start)), H);
  }
  const mk = s.marks[d.track!.id];
  if (mk) {
    for (const k of ["mixIn", "drop", "mixOut"] as MarkKind[]) {
      if (mk[k] == null) continue;
      g.fillStyle = MARK_COLORS[k];
      g.fillRect(sx(mk[k]!) - u, 0, Math.max(2, 2 * u), H);
    }
  }
  g.fillStyle = "#ff6a3d";
  g.fillRect(sx(d.cue), 0, Math.max(1, u * 1.5), H);
  g.fillStyle = "#fff";
  g.fillRect(px - u, 0, Math.max(2, u * 2), H);
}

// ------------------------------------------------------------------------------------ component

export function WaveformPanel({ id }: { id: DeckId }) {
  const color = DECK_COLORS[id];
  const mainRef = useRef<HTMLCanvasElement>(null);
  const ovRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; pos: number; pps: number; view: number } | null>(null);
  const ovDrag = useRef(false);
  const cache = useRef<OvCache>({ key: null, w: 0, h: 0, color: "", canvas: null });
  const track = useStore((s) => s.decks[id].track);
  const analysis = useStore((s) => s.decks[id].analysis);
  const status = useStore((s) => s.decks[id].status);
  const pitch = useStore((s) => s.decks[id].pitch);
  const zoom = useStore((s) => s.zoom);
  const plan = useStore((s) => (s.automix.enabled ? s.runtime.plan : null));

  useEffect(() => {
    const cv = mainRef.current!;
    const ov = ovRef.current!;
    const g = cv.getContext("2d")!;
    const go = ov.getContext("2d")!;
    let raf = 0;
    const loop = () => {
      const pos = drag.current ? drag.current.view : engine.position(id, true);
      const f = fitCanvas(cv);
      if (f) drawMain(g, f.w, f.h, f.u, id, color, pos);
      const f2 = fitCanvas(ov);
      if (f2) drawOverview(go, f2.w, f2.h, f2.u, id, color, ovDrag.current ? engine.position(id) : pos, cache.current);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [id, color]);

  const getPos = () => engine.position(id);
  const getRemaining = () => (analysis ? "-" + fmtTime(Math.max(0, analysis.duration - engine.position(id, true))) : "--:--.-");
  const getElapsed = () => (analysis ? fmtTime(engine.position(id, true)) : "--:--.-");

  const setZoom = (dir: number) => {
    const i = ZOOMS.indexOf(zoom);
    const n = Math.min(ZOOMS.length - 1, Math.max(0, (i < 0 ? 2 : i) + dir));
    useStore.setState({ zoom: ZOOMS[n] });
  };

  const downMain = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (status !== "ready" || !analysis) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    const P = analysis.bpmConfidence >= 0.15 ? analysis.beatPeriod : 0.5;
    drag.current = { x: e.clientX, pos: getPos(), pps: rect.width / (getState().zoom * P), view: getPos() };
  };
  const moveMain = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const dr = drag.current;
    if (!dr || !analysis) return;
    dr.view = Math.min(analysis.duration, Math.max(0, dr.pos - (e.clientX - dr.x) / dr.pps));
    if (!engine.isPlaying(id)) {
      engine.seek(id, dr.view);
      engine.grain(id, dr.view);
    }
  };
  const upMain = () => {
    const dr = drag.current;
    drag.current = null;
    if (dr && engine.isPlaying(id) && Math.abs(dr.view - dr.pos) > 0.001) seekDeck(id, dr.view);
  };

  const ovSeek = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!analysis) return;
    const r = e.currentTarget.getBoundingClientRect();
    seekDeck(id, Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * analysis.duration);
  };

  const bpmNow = analysis ? analysis.bpm * (1 + pitch / 100) : null;
  return (
    <div className="panel flex min-h-0 flex-1 flex-col overflow-hidden" style={{ borderTop: `2px solid ${color}` }}>
      <div className="flex h-[26px] shrink-0 items-center gap-3 border-b border-line2 px-2.5">
        <span className="mono text-[10px] font-bold tracking-[0.14em]" style={{ color }}>
          DECK {id + 1}
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-[#d6d6da]">
          {track ? (
            <>
              <span className="font-semibold text-white">{track.title}</span>
              {track.artist && <span className="text-mute"> — {track.artist}</span>}
            </>
          ) : (
            <span className="text-dim">No track loaded</span>
          )}
        </span>
        {analysis && bpmNow != null && (
          <span className="mono flex items-center gap-1.5 text-[10px] text-[#c9c9cf]">
            {analysis.bpmConfidence < 0.05 ? "NO BEAT GRID" : `${bpmNow.toFixed(1)} BPM`}
            {analysis.bpmUncertain && analysis.bpmConfidence >= 0.05 && <Chip tone="warn" title="Tempo detection is uncertain – result is an estimate">EST</Chip>}
          </span>
        )}
        {plan && (plan.outDeck === id || plan.inDeck === id) && (
          <Chip tone="amber">{plan.outDeck === id ? "MIX OUT" : "MIX IN"}</Chip>
        )}
        <span className="mono w-[64px] text-right text-[11px] font-semibold text-white">
          <RafText get={getElapsed} />
        </span>
        <span className="mono w-[64px] text-right text-[11px] text-mute">
          <RafText get={getRemaining} />
        </span>
        <div className="flex items-center gap-1">
          <span className="cap mr-0.5">Grid</span>
          <Btn className="h-[18px] w-[22px] !px-0" title="Nudge beat grid 5 ms earlier" disabled={!analysis} onClick={() => nudgeGrid(id, -5)}>
            ◂
          </Btn>
          <Btn className="h-[18px] w-[22px] !px-0" title="Nudge beat grid 5 ms later" disabled={!analysis} onClick={() => nudgeGrid(id, 5)}>
            ▸
          </Btn>
        </div>
        <div className="flex items-center gap-1">
          <span className="cap mr-0.5">Zoom</span>
          <Btn className="h-[18px] w-[22px] !px-0" title="Zoom out" disabled={zoom >= ZOOMS[ZOOMS.length - 1]} onClick={() => setZoom(1)}>
            −
          </Btn>
          <span className="mono w-[38px] text-center text-[10px] text-[#c9c9cf]">{zoom} BT</span>
          <Btn className="h-[18px] w-[22px] !px-0" title="Zoom in" disabled={zoom <= ZOOMS[0]} onClick={() => setZoom(-1)}>
            +
          </Btn>
        </div>
      </div>
      <MarksBar id={id} />
      <canvas
        ref={mainRef}
        className="min-h-0 w-full flex-1 touch-none"
        style={{ cursor: status === "ready" ? "ew-resize" : "default" }}
        onPointerDown={downMain}
        onPointerMove={moveMain}
        onPointerUp={upMain}
        onPointerCancel={upMain}
        onWheel={(e) => setZoom(e.deltaY > 0 ? 1 : -1)}
      />
      <canvas
        ref={ovRef}
        className="h-[28px] w-full shrink-0 cursor-pointer touch-none border-t border-line2"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          ovDrag.current = true;
          ovSeek(e);
        }}
        onPointerMove={(e) => ovDrag.current && ovSeek(e)}
        onPointerUp={() => (ovDrag.current = false)}
        onPointerCancel={() => (ovDrag.current = false)}
      />
    </div>
  );
}

function MarksBar({ id }: { id: DeckId }) {
  const trackId = useStore((s) => s.decks[id].track?.id);
  const ready = useStore((s) => s.decks[id].status === "ready");
  const marks = useStore((s) => (trackId ? s.marks[trackId] : undefined));
  const has = !!marks && (marks.mixIn != null || marks.drop != null || marks.mixOut != null);
  const kinds: MarkKind[] = ["mixIn", "drop", "mixOut"];
  return (
    <div className="flex h-[22px] shrink-0 items-center gap-1.5 overflow-hidden border-b border-line2 px-2.5">
      <span className="cap">Marks</span>
      {kinds.map((k) => (
        <span key={k} className="flex items-center gap-0.5">
          <Btn
            className="h-[16px] !px-1.5 !text-[8.5px]"
            disabled={!ready}
            title={`Put the ${MARK_LABEL[k]} point at the playhead (snaps to the nearest bar)`}
            onClick={() => setMark(id, k)}
          >
            <span style={{ color: MARK_COLORS[k] }}>●</span> SET {MARK_LABEL[k]}
          </Btn>
          {trackId && marks?.[k] != null && (
            <span className="mono flex items-center text-[9px]" style={{ color: MARK_COLORS[k] }}>
              <button className="px-0.5 hover:underline" title="Jump here" onClick={() => jumpToMark(id, marks[k]!)}>
                {fmtTime(marks[k]!)}
              </button>
              <button className="px-0.5 text-mute hover:text-white" title="Remove" onClick={() => clearMark(trackId, k)}>
                ×
              </button>
            </span>
          )}
        </span>
      ))}
      {has && trackId && (
        <button className="mono text-[8.5px] text-mute hover:text-white" onClick={() => clearAllMarks(trackId)}>
          CLEAR
        </button>
      )}
      <span className="ml-auto hidden items-center gap-2 text-[8px] text-mute lg:flex">
        {(Object.keys(SEG_COLORS) as (keyof typeof SEG_COLORS)[]).map((k) => (
          <span key={k} className="flex items-center gap-0.5">
            <i className="inline-block h-[6px] w-[6px] rounded-sm" style={{ background: SEG_COLORS[k] }} />
            {k}
          </span>
        ))}
      </span>
    </div>
  );
}
