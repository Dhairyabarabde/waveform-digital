import { useRef, useState } from "react";
import type { DeckId } from "../types";
import { engine } from "../audio/engine";
import {
  autoLoop,
  bend,
  cueDown,
  cueUp,
  dropOnDeck,
  ejectDeck,
  importFiles,
  loadFileToDeck,
  loopIn,
  loopOut,
  resetPitch,
  scaleLoop,
  setPitch,
  toggleLoop,
  togglePlay,
  toggleSync,
} from "../actions";
import { patchDeck, useStore } from "../store";
import { fmtBytes, fmtDuration, fmtTime } from "../utils/format";
import { Fader } from "./controls";
import { DeckKnob } from "./DeckKnob";
import { JogWheel } from "./JogWheel";
import { Btn, Cap, Chip, DECK_COLORS, RafText } from "./ui";

const RANGES = [6, 10, 16, 25, 50];
const LOOPS: [number, string][] = [
  [0.5, "½"],
  [1, "1"],
  [2, "2"],
  [4, "4"],
  [8, "8"],
  [16, "16"],
];

const PlayIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
    <path d="M3 1.8v12.4L14 8z" />
  </svg>
);
const PauseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
    <rect x="3" y="2" width="3.6" height="12" rx="0.6" />
    <rect x="9.4" y="2" width="3.6" height="12" rx="0.6" />
  </svg>
);

export function Deck({ id }: { id: DeckId }) {
  const color = DECK_COLORS[id];
  const d = useStore((s) => s.decks[id]);
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const a = d.analysis;
  const t = d.track;
  const ready = d.status === "ready" && !!a;
  const rate = 1 + d.pitch / 100;

  const getElapsed = () => (ready ? fmtTime(engine.position(id, true)) : "--:--.-");
  const getRemain = () => (ready && a ? "-" + fmtTime(Math.max(0, a.duration - engine.position(id, true))) : "--:--.-");

  const onFiles = (files: FileList | null) => {
    if (!files || !files.length) return;
    const arr = Array.from(files);
    void loadFileToDeck(id, arr[0]);
    if (arr.length > 1) importFiles(arr.slice(1));
  };

  const pitchValue = (d.pitch / d.pitchRange + 1) / 2;
  const cycleRange = () => {
    const next = RANGES[(RANGES.indexOf(d.pitchRange) + 1) % RANGES.length];
    patchDeck(id, { pitchRange: next, pitch: Math.max(-next, Math.min(next, d.pitch)) });
  };
  const loopOn = d.loop.active;

  return (
    <div
      className="panel relative flex min-h-0 flex-col gap-2 p-2.5"
      style={{ borderTop: `2px solid ${color}` }}
      onDragEnter={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        dropOnDeck(id, e.dataTransfer);
      }}
    >
      <input ref={fileRef} type="file" accept="audio/*,.mp3,.wav,.flac,.ogg,.oga,.opus,.m4a,.aac" multiple className="hidden" onChange={(e) => { onFiles(e.target.files); e.target.value = ""; }} />

      {/* ------------------------------------------------ header / loader */}
      <div className="h-[86px] shrink-0">
        {d.status === "empty" && (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="group flex h-full w-full items-center justify-center gap-4 rounded-[4px] border border-dashed border-[#3a3a42] bg-[#0d0d0f] transition-colors hover:bg-[#121215]"
            style={{ borderColor: over ? color : undefined }}
          >
            <svg width="34" height="34" viewBox="0 0 34 34" fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M17 24V7M10 14l7-7 7 7M5 26v2h24v-2" />
            </svg>
            <div className="text-left">
              <div className="text-[13px] font-bold tracking-[0.12em]" style={{ color }}>
                DROP A TRACK ON DECK {id + 1}
              </div>
              <div className="mt-1 text-[10px] tracking-[0.1em] text-mute">MP3 · WAV · FLAC · OGG · M4A — or click to browse</div>
              <div className="mt-0.5 text-[9px] text-dim">Files are analysed locally and never uploaded.</div>
            </div>
          </button>
        )}

        {(d.status === "loading" || d.status === "analysing") && (
          <div className="flex h-full flex-col items-center justify-center gap-2 rounded-[4px] border border-line bg-[#0d0d0f] px-8">
            <div className="flex w-full items-center justify-between">
              <span className="text-[12px] font-bold tracking-[0.16em]" style={{ color }}>
                {d.status === "analysing" ? "ANALYSING" : "LOADING"} <span className="wf-pulse">…</span>
              </span>
              <span className="mono text-[11px] text-mute">
                {d.stage} · {Math.round(d.progress * 100)}%
              </span>
            </div>
            <div className="h-[6px] w-full overflow-hidden rounded-full bg-[#1c1c20]">
              <div className="wf-stripes h-full rounded-full transition-[width] duration-150" style={{ width: `${Math.max(3, d.progress * 100)}%`, backgroundColor: color }} />
            </div>
            <span className="text-[10px] text-dim">Decoding, waveform, tempo, beat grid, key and structure are computed locally.</span>
          </div>
        )}

        {d.status === "error" && (
          <div className="flex h-full items-center justify-between gap-4 rounded-[4px] border border-[#6d2f27] bg-[#160d0c] px-5">
            <div>
              <div className="text-[12px] font-bold tracking-[0.12em] text-[#ff7a64]">COULD NOT LOAD TRACK</div>
              <div className="mt-1 text-[11px] text-mute">{d.error}</div>
            </div>
            <Btn className="h-7" onClick={() => fileRef.current?.click()}>
              Try another file
            </Btn>
          </div>
        )}

        {ready && t && a && (
          <div className="flex h-full gap-3">
            <div className="relative h-[86px] w-[86px] shrink-0 overflow-hidden rounded-[3px] border border-line bg-[#0d0d0f]">
              {t.artwork ? (
                <img src={t.artwork} alt="Album artwork" className="h-full w-full object-cover" draggable={false} />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-1" style={{ background: `repeating-linear-gradient(135deg,#101012 0 6px,#0c0c0e 6px 12px)` }}>
                  <svg width="26" height="26" viewBox="0 0 26 26" fill="none" stroke={color} strokeWidth="1.5" opacity="0.8">
                    <circle cx="13" cy="13" r="10" />
                    <circle cx="13" cy="13" r="3" />
                    <path d="M13 3v4M13 19v4M3 13h4M19 13h4" opacity="0.5" />
                  </svg>
                  <span className="cap !text-[8px]">No artwork</span>
                </div>
              )}
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-between">
              <div className="min-w-0">
                <div className="truncate text-[16px] font-bold leading-tight text-white" title={t.title}>
                  {t.title}
                </div>
                <div className="truncate text-[11.5px] text-[#a8a8b0]">
                  {t.artist ?? <span className="text-dim">Unknown artist</span>}
                  {t.album && <span className="text-dim"> · {t.album}</span>}
                </div>
                <div className="truncate text-[9.5px] text-dim" title={t.fileName}>
                  {t.fileName}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <Chip tone="amber">{t.format}</Chip>
                <Chip>{t.sampleRate ? `${(t.sampleRate / 1000).toFixed(t.sampleRate % 1000 ? 1 : 0)} kHz` : "— kHz"}</Chip>
                {t.bitrate ? <Chip>{Math.round(t.bitrate / 1000)} kbps</Chip> : null}
                <Chip>{t.channels === 1 ? "MONO" : t.channels === 2 ? "STEREO" : `${t.channels} CH`}</Chip>
                <Chip>{fmtBytes(t.size)}</Chip>
                <Chip>{fmtDuration(t.duration)}</Chip>
              </div>
              <div className="flex items-center gap-1.5">
                <Btn className="h-[18px]" onClick={() => fileRef.current?.click()} title="Load another file">
                  Load
                </Btn>
                <Btn className="h-[18px]" onClick={() => ejectDeck(id)} title="Unload this track">
                  Eject
                </Btn>
              </div>
            </div>
            <div className="flex shrink-0 items-start gap-4 pr-1">
              <div className="w-[100px]">
                <Cap>BPM</Cap>
                <div className="mono whitespace-nowrap text-[26px] font-semibold leading-[1.1] text-white" title={`Detected ${a.bpm.toFixed(2)} BPM · grid confidence ${Math.round(a.bpmConfidence * 100)}%`}>
                  {a.bpmConfidence < 0.05 ? "—" : `${a.bpmUncertain ? "~" : ""}${(a.bpm * rate).toFixed(1)}`}
                </div>
                <div className="mt-0.5 flex items-center gap-1">
                  {a.bpmConfidence < 0.05 ? (
                    <Chip tone="warn" title="No steady beat could be detected in this track">NO BEAT</Chip>
                  ) : a.bpmUncertain ? (
                    <Chip tone="warn" title="Tempo detection is uncertain – value is an estimate">EST</Chip>
                  ) : (
                    <Chip tone="ok">{Math.round(a.bpmConfidence * 100)}%</Chip>
                  )}
                  {Math.abs(d.pitch) > 0.005 && <span className="mono text-[9px] text-mute">{a.bpm.toFixed(1)} orig</span>}
                </div>
              </div>
              <div className="w-[70px]">
                <Cap>Key</Cap>
                <div className="mono text-[28px] font-semibold leading-[1.05]" style={{ color: a.key ? "#fff" : "#5a5a63" }}>
                  {a.key ? (a.key.uncertain ? "~" : "") + a.key.camelot : "—"}
                </div>
                <div className="mt-0.5 flex items-center gap-1">
                  {a.key ? (
                    <>
                      <span className="text-[9px] text-mute">{a.key.name}</span>
                      {a.key.uncertain && <Chip tone="warn">EST</Chip>}
                    </>
                  ) : (
                    <span className="text-[9px] text-dim">not detected</span>
                  )}
                </div>
              </div>
              <div className="w-[58px]">
                <Cap>Energy</Cap>
                <div className="mono text-[28px] font-semibold leading-[1.05] text-white">{a.energy}</div>
                <div className="mt-1 flex gap-[2px]">
                  {Array.from({ length: 10 }, (_, i) => (
                    <div key={i} className="h-[6px] w-[3px] rounded-[1px]" style={{ background: i < a.energy ? color : "#26262b" }} />
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ------------------------------------------------ body */}
      <div className={`flex min-h-0 flex-1 gap-3 ${ready ? "" : "pointer-events-none opacity-45"}`}>
        {/* jog + transport */}
        <div className="flex shrink-0 flex-col items-center gap-2">
          <JogWheel id={id} size={166} />
          <div className="flex w-[166px] gap-1.5">
            <Btn
              className="h-[40px] flex-1 !text-[11px]"
              color={color}
              onDown={() => cueDown(id)}
              onUp={() => cueUp(id)}
              title="CUE – set cue point when paused, hold to preview, press while playing to return to cue"
            >
              Cue
            </Btn>
            <Btn className="h-[40px] flex-[1.3]" color={color} active={d.playing} onClick={() => togglePlay(id)} title="Play / pause">
              {d.playing ? <PauseIcon /> : <PlayIcon />}
            </Btn>
            <Btn className="h-[40px] flex-1 !text-[11px]" color={color} active={d.syncLock} onClick={() => toggleSync(id)} title="SYNC – match tempo and lock beat phase to the other deck">
              Sync
            </Btn>
          </div>
        </div>

        {/* time / knobs / loops */}
        <div className="flex min-w-0 flex-1 flex-col justify-between">
          <div className="flex items-end justify-between rounded-[3px] border border-line2 bg-[#0c0c0e] px-2.5 py-1.5">
            <div>
              <Cap>Position</Cap>
              <div className="mono text-[22px] font-semibold leading-none text-white">
                <RafText get={getElapsed} />
              </div>
            </div>
            <div className="text-right">
              <Cap>Remaining</Cap>
              <div className="mono text-[22px] font-semibold leading-none" style={{ color }}>
                <RafText get={getRemain} />
              </div>
            </div>
            <div className="text-right">
              <Cap>Length</Cap>
              <div className="mono text-[14px] leading-none text-mute">{ready && a ? fmtTime(a.duration, false) : "--:--"}</div>
            </div>
          </div>

          <div className="flex items-start justify-between px-1">
            <DeckKnob id={id} kind="gain" size={38} />
            <DeckKnob id={id} kind="high" size={38} />
            <DeckKnob id={id} kind="mid" size={38} />
            <DeckKnob id={id} kind="low" size={38} />
          </div>

          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-1">
              <Cap className="w-[34px]">Loop</Cap>
              {LOOPS.map(([n, label]) => (
                <Btn key={n} className="h-[22px] flex-1 !px-0" color={color} active={loopOn && d.loop.beats === n} onClick={() => autoLoop(id, n)} title={`${label} beat auto-loop`}>
                  {label}
                </Btn>
              ))}
            </div>
            <div className="flex items-center gap-1">
              <Cap className="w-[34px]">Edit</Cap>
              <Btn className="h-[22px] flex-1 !px-0" onClick={() => loopIn(id)} title="Set loop in point">
                In
              </Btn>
              <Btn className="h-[22px] flex-1 !px-0" onClick={() => loopOut(id)} title="Set loop out point and start looping">
                Out
              </Btn>
              <Btn className="h-[22px] flex-[1.4] !px-0" color="#58d69b" active={loopOn} onClick={() => toggleLoop(id)} title="Loop on / off">
                Loop
              </Btn>
              <Btn className="h-[22px] flex-1 !px-0" onClick={() => scaleLoop(id, 0.5)} title="Halve loop length">
                ½×
              </Btn>
              <Btn className="h-[22px] flex-1 !px-0" onClick={() => scaleLoop(id, 2)} title="Double loop length">
                2×
              </Btn>
            </div>
          </div>
        </div>

        {/* pitch */}
        <div className="flex w-[84px] shrink-0 flex-col items-center rounded-[3px] border border-line2 bg-[#0c0c0e] py-1.5">
          <Cap>Pitch</Cap>
          <div className="mt-1 flex items-start gap-1">
            <div className="mono flex h-[126px] flex-col justify-between py-1 text-[8px] text-dim">
              <span>+{d.pitchRange}</span>
              <span>0</span>
              <span>-{d.pitchRange}</span>
            </div>
            <Fader
              value={pitchValue}
              length={126}
              color={color}
              def={0.5}
              cap={26}
              onChange={(v) => setPitch(id, Math.abs(v - 0.5) < 0.012 ? 0 : (v * 2 - 1) * d.pitchRange)}
            />
          </div>
          <div className="mono mt-1 text-[13px] font-semibold" style={{ color: Math.abs(d.pitch) > 0.005 ? color : "#c9c9cf" }}>
            {d.pitch >= 0 ? "+" : ""}
            {d.pitch.toFixed(2)}%
          </div>
          <div className="mono text-[9px] text-mute" title="Playback speed (varispeed – pitch follows tempo)">
            ×{rate.toFixed(3)}
          </div>
          <div className="mt-1 flex w-full gap-1 px-1.5">
            <Btn className="h-[20px] flex-1 !px-0 !text-[9px]" onClick={cycleRange} title="Pitch fader range">
              ±{d.pitchRange}%
            </Btn>
            <Btn className="h-[20px] flex-1 !px-0 !text-[9px]" onClick={() => resetPitch(id)} title="Reset pitch to 0%">
              Rst
            </Btn>
          </div>
          <div className="mt-1 flex w-full gap-1 px-1.5">
            <Btn className="h-[20px] flex-1 !px-0" onDown={() => bend(id, -1)} onUp={() => bend(id, 0)} title="Pitch bend − (hold)">
              −
            </Btn>
            <Btn className="h-[20px] flex-1 !px-0" onDown={() => bend(id, 1)} onUp={() => bend(id, 0)} title="Pitch bend + (hold)">
              +
            </Btn>
          </div>
        </div>
      </div>

      {over && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-[6px] border-2 border-dashed bg-black/70 backdrop-blur-[1px]" style={{ borderColor: color }}>
          <div className="text-center">
            <div className="text-[18px] font-extrabold tracking-[0.2em]" style={{ color }}>
              DROP TO LOAD ON DECK {id + 1}
            </div>
            <div className="mt-1 text-[11px] text-mute">{t ? "This will replace the current track" : "The track will be analysed automatically"}</div>
          </div>
        </div>
      )}
    </div>
  );
}