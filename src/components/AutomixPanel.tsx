import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { automation, STYLES } from "../audio/automix";
import { crossfaderGains } from "../audio/engine";
import { advise } from "../audio/advisor";
import { applyAdvice } from "../queue";
import { setAutomixSettings, useStore, type State } from "../store";
import { fitCanvas } from "../utils/canvas";
import { fmtTime } from "../utils/format";
import { Btn, Cap, Led } from "./ui";

type Tone = "ok" | "busy" | "idle" | "err";

function deckLine(s: State, i: 0 | 1): [string, string, Tone] {
  const d = s.decks[i];
  const a = d.analysis;
  if (d.status === "empty") return ["No track loaded.", `Drop a file onto DECK ${i + 1}.`, "idle"];
  if (d.status === "loading") return ["Loading track…", d.stage.toLowerCase(), "busy"];
  if (d.status === "analysing") return ["Analysing track…", `${d.stage.toLowerCase()} · ${Math.round(d.progress * 100)}%`, "busy"];
  if (d.status === "error" || !a) return ["Load failed.", d.error ?? "", "err"];
  const rate = 1 + d.pitch / 100;
  const key = a.key ? `${a.key.uncertain ? "~" : ""}${a.key.camelot}` : "no key";
  const tempo =
    a.bpmConfidence < 0.05
      ? "no steady beat found"
      : `${a.bpmUncertain ? "~" : ""}${(a.bpm * rate).toFixed(1)} BPM${a.bpmUncertain ? " (est.)" : ""}`;
  return [
    "Track analysis complete.",
    `${tempo} · ${key} · energy ${a.energy}/10${a.bpmConfidence < 0.05 ? "" : ` · grid ${Math.round(a.bpmConfidence * 100)}%`}`,
    "ok",
  ];
}

function tempoLine(s: State): [string, string] {
  const p = s.runtime.plan;
  if (s.automix.enabled && p) {
    if (p.mode === "beatmatch") {
      const rel = p.relation === 1 ? "" : p.relation === 2 ? " · double-time match" : " · half-time match";
      return [
        `${p.outBpm.toFixed(1)} BPM → ${p.targetBpm.toFixed(1)} BPM`,
        `DECK ${p.inDeck + 1} ${p.tempoChangePct >= 0 ? "+" : ""}${p.tempoChangePct.toFixed(2)}% (native ${p.inBpm.toFixed(1)})${rel}`,
      ];
    }
    return [`${p.outBpm.toFixed(1)} BPM → ${p.inBpm.toFixed(1)} BPM`, "No tempo change – clean blend at native speeds"];
  }
  const [a, b] = s.decks;
  if (a.analysis && b.analysis) {
    const ba = a.analysis.bpm * (1 + a.pitch / 100);
    const bb = b.analysis.bpm * (1 + b.pitch / 100);
    return [`${ba.toFixed(1)} BPM · ${bb.toFixed(1)} BPM`, `Difference ${(Math.abs(ba - bb) / Math.min(ba, bb) * 100).toFixed(1)}%`];
  }
  return ["—", "Waiting for two analysed tracks."];
}

function syncLine(s: State): [string, Tone] {
  const p = s.runtime.plan;
  const locked = s.decks[0].syncLock || s.decks[1].syncLock;
  if (locked && s.phaseMs != null) return [`Beat alignment active · offset ${s.phaseMs >= 0 ? "+" : ""}${s.phaseMs.toFixed(1)} ms`, "ok"];
  if (locked) return ["Sync engaged – waiting for both decks to play.", "busy"];
  if (s.automix.enabled && p) {
    if (p.mode === "beatmatch") return ["Armed – phase lock engages when the incoming deck starts.", "busy"];
    return ["Beat sync not used – clean blend.", "idle"];
  }
  if (s.phaseMs != null) return [`Decks free-running · phase offset ${s.phaseMs >= 0 ? "+" : ""}${s.phaseMs.toFixed(1)} ms`, "idle"];
  return ["Decks free-running.", "idle"];
}

const CLS = { phrase: "8-bar phrase", "half-phrase": "4-bar phrase", bar: "bar line", none: "time-based" } as const;

function nextLine(s: State): [string, string] {
  const rt = s.runtime;
  const p = rt.plan;
  if (!s.automix.enabled) return ["Automix is off.", "Switch AUTOMIX on to plan transitions."];
  if (rt.paused) return ["Automix paused.", "Press RESUME AUTOMIX to continue."];
  if (!p || rt.phase === "complete") return [rt.message || "No transition planned.", ""];
  const tts = rt.timeToStart ?? 0;
  const where = `${p.barNumber != null ? `bar ${p.barNumber} · ` : ""}${fmtTime(p.outStart)} on DECK ${p.outDeck + 1}`;
  const len = p.lengthBars ? `${p.lengthBars} bars` : `${p.lengthSec.toFixed(0)} s`;
  if (rt.phase === "transitioning") return [`Mixing DECK ${p.outDeck + 1} → DECK ${p.inDeck + 1}`, `${STYLES.find((x) => x.id === p.style)?.label} · ${len}`];
  if (rt.phase === "preparing") return ["Preparing phrase alignment.", `Starts in ${Math.max(0, tts).toFixed(1)} s · ${where}`];
  return [`${CLS[p.phraseClass]} · ${where}`, `In ${Math.max(0, tts).toFixed(1)} s · ${len} · ${p.mode === "beatmatch" ? "beat-matched" : "clean blend"}`];
}

function xfadeLine(s: State): [string, Tone] {
  const rt = s.runtime;
  if (s.automix.enabled && rt.phase === "transitioning") {
    return [`In progress · ${Math.round(rt.progress * 100)}% · ${(rt.timeLeft ?? 0).toFixed(1)} s left${rt.manualCrossfader ? " · manual override" : ""}`, rt.manualCrossfader ? "err" : "busy"];
  }
  if (s.automix.enabled && rt.phase === "complete") return ["Complete.", "ok"];
  const cf = s.crossfader;
  return [`Idle · crossfader ${cf < -0.05 ? "toward DECK 1" : cf > 0.05 ? "toward DECK 2" : "centred"}`, "idle"];
}

const toneColor: Record<Tone, string> = { ok: "#58d69b", busy: "#ff9d2e", idle: "#4a4a52", err: "#ff6a55" };

function Row({ label, tone, main, sub }: { label: string; tone?: Tone; main: string; sub?: string }) {
  return (
    <div className="flex items-start gap-2.5 border-b border-line2 py-[5px] last:border-b-0">
      <div className="flex w-[78px] shrink-0 items-center gap-1.5 pt-[2px]">
        <Led on={tone !== undefined && tone !== "idle"} color={tone ? toneColor[tone] : "#444"} size={5} pulse={tone === "busy"} />
        <Cap>{label}</Cap>
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[11.5px] font-medium leading-tight text-[#e6e6ea]">{main}</div>
        {sub ? <div className="mono truncate text-[9.5px] leading-tight text-mute">{sub}</div> : null}
      </div>
    </div>
  );
}

function CurveView() {
  const ref = useRef<HTMLCanvasElement>(null);
  const style = useStore((s) => s.automix.style);
  const eq = useStore((s) => s.automix.autoEq);
  const curve = useStore((s) => s.settings.crossfaderCurve);
  const progress = useStore((s) => (s.runtime.phase === "transitioning" ? s.runtime.progress : -1));
  useEffect(() => {
    const cv = ref.current!;
    const f = fitCanvas(cv);
    if (!f) return;
    const g = cv.getContext("2d")!;
    const { w, h, u } = f;
    g.clearRect(0, 0, w, h);
    g.fillStyle = "#0a0a0c";
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "#1c1c20";
    g.lineWidth = u;
    for (let i = 1; i < 4; i++) {
      g.beginPath();
      g.moveTo((w * i) / 4, 0);
      g.lineTo((w * i) / 4, h);
      g.stroke();
    }
    const pad = 6 * u;
    const N = 80;
    const draw = (fn: (p: number) => number, color: string, width: number, dash?: number[]) => {
      g.beginPath();
      g.setLineDash(dash ? dash.map((x) => x * u) : []);
      for (let i = 0; i <= N; i++) {
        const p = i / N;
        const x = pad + p * (w - 2 * pad);
        const y = h - pad - fn(p) * (h - 2 * pad);
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.strokeStyle = color;
      g.lineWidth = width * u;
      g.stroke();
      g.setLineDash([]);
    };
    const gain = (p: number, which: 0 | 1) => {
      const fr = automation(style, p, eq);
      return crossfaderGains(fr.x * 2 - 1, curve)[which];
    };
    draw((p) => gain(p, 0), "#d9d9de", 1.6);
    draw((p) => gain(p, 1), "#ff9d2e", 1.8);
    if (eq) {
      draw((p) => 1 - Math.min(1, Math.max(0, 1 - automation(style, p, true).out.low * 2)), "#6a6a74", 1, [3, 3]);
      draw((p) => 1 - Math.min(1, Math.max(0, 1 - automation(style, p, true).inn.low * 2)), "#8a6a3a", 1, [3, 3]);
    }
    if (progress >= 0) {
      const x = pad + progress * (w - 2 * pad);
      g.fillStyle = "#ffffff";
      g.fillRect(x - u / 2, 0, Math.max(1, u), h);
    }
  }, [style, eq, curve, progress]);
  return <canvas ref={ref} className="h-[74px] w-full rounded-[3px] border border-line2" />;
}

function Suggestion() {
  const decks = useStore((s) => s.decks);
  const am = useStore((s) => s.automix);
  const maxTempo = useStore((s) => s.settings.maxTempo);
  const out = decks[1].playing && !decks[0].playing ? 1 : 0;
  const a = decks[out].analysis;
  const b = decks[1 - out].analysis;
  if (!a || !b) return <span className="text-dim">Load two songs to get a recommended mode, length and tempo limit.</span>;
  const r = advise(a, b, 1 + decks[out].pitch / 100);
  const applied = am.style === r.style && am.beatMatch === r.beatMatch && (r.style === "quick" || am.lengthSec === r.lengthSec) && (r.maxTempo === null || maxTempo === r.maxTempo);
  const apply = () => applyAdvice(r);
  return (
    <div className="flex flex-col gap-1">
      <div className="text-[10.5px] font-semibold text-white">{r.summary}</div>
      <div>{r.reason}</div>
      <div className="flex gap-1">
        <Btn className="h-[20px] flex-1" active={applied} onClick={apply} title="Set the transition controls to this recommendation">
          {applied ? "✓ Applied" : "Apply"}
        </Btn>
        <Btn className="h-[20px] flex-1" active={am.autoStyle} onClick={() => setAutomixSettings({ autoStyle: !am.autoStyle })} title="Let automix apply the suggestion before every transition">
          Auto {am.autoStyle ? "on" : "off"}
        </Btn>
      </div>
    </div>
  );
}

export function AutomixPanel() {
  const [tab, setTab] = useState<"suggest" | "why">("suggest");
  const enabled = useStore((s) => s.automix.enabled);
  const phase = useStore((s) => s.runtime.phase);
  const paused = useStore((s) => s.runtime.paused);
  const plan = useStore((s) => s.runtime.plan);
  const [d0h, d0s, d0t, d1h, d1s, d1t, t1, t2, sy, syt, n1, n2, x1, x1t] = useStore(
    useShallow((s) => {
      const a = deckLine(s, 0);
      const b = deckLine(s, 1);
      const t = tempoLine(s);
      const sync = syncLine(s);
      const n = nextLine(s);
      const x = xfadeLine(s);
      return [a[0], a[1], a[2], b[0], b[1], b[2], t[0], t[1], sync[0], sync[1], n[0], n[1], x[0], x[1]] as string[];
    }),
  );
  const status = !enabled ? "OFF" : paused ? "PAUSED" : phase === "transitioning" ? "MIXING" : phase === "preparing" ? "PREPARING" : phase === "complete" ? "COMPLETE" : "ARMED";
  return (
    <div className="panel flex min-h-0 flex-col p-2.5">
      <div className="mb-1 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Led on={enabled} color="#ff9d2e" pulse={enabled && (phase === "transitioning" || phase === "preparing") && !paused} />
          <Cap className="!text-[#d6d6da]">Automix engine</Cap>
        </div>
        <span className="mono text-[10px] font-bold tracking-[0.12em]" style={{ color: enabled ? "#ff9d2e" : "#5a5a63" }}>
          {status}
        </span>
      </div>
      <div className="flex min-h-0 flex-1 gap-3">
        <div className="min-w-0 flex-1 overflow-hidden">
          <Row label="Deck 1" tone={d0t as Tone} main={d0h} sub={d0s} />
          <Row label="Deck 2" tone={d1t as Tone} main={d1h} sub={d1s} />
          <Row label="Tempo" tone={enabled && plan ? "ok" : "idle"} main={t1} sub={t2} />
          <Row label="Sync" tone={syt as Tone} main={sy} />
          <Row label="Next mix" tone={enabled && plan ? (phase === "preparing" ? "busy" : "ok") : "idle"} main={n1} sub={n2} />
          <Row label="Crossfade" tone={x1t as Tone} main={x1} />
        </div>
        <div className="flex w-[178px] shrink-0 flex-col gap-1.5">
          <Cap>Fade curve · low-end swap</Cap>
          <CurveView />
          <div className="flex gap-1">
            <Btn className="h-[18px] flex-1 !text-[9px]" active={tab === "suggest"} onClick={() => setTab("suggest")}>
              Suggested
            </Btn>
            <Btn className="h-[18px] flex-1 !text-[9px]" active={tab === "why"} onClick={() => setTab("why")}>
              Why
            </Btn>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden text-[9.5px] leading-snug text-mute">
            {tab === "suggest" ? (
              <Suggestion />
            ) : enabled && plan ? (
              <>
                {plan.notes.slice(0, 4).map((n, i) => (
                  <div key={i} className="mb-[2px] flex gap-1">
                    <span className="text-amber">›</span>
                    <span>{n}</span>
                  </div>
                ))}
                <div className="mono mt-0.5 text-dim">
                  score {Math.round(plan.score * 100)}% · {plan.candidates} candidates
                </div>
              </>
            ) : (
              <span className="text-dim">The engine explains its choice here once a transition is planned.</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
