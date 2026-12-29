import type { DeckId, LibraryItem, LoopState } from "./types";
import { engine } from "./audio/engine";
import { snapBeat } from "./audio/grid";
import { alignPhaseNow } from "./audio/sync";
import { fileId, isAudioFile, prepareTrack } from "./audio/trackLoader";
import { createFolder, moveToFolder } from "./folders";
import { db, type TrackRecord } from "./lib/db";
import { fetchCommonAudio, fetchCommonTracks, isCloudLibraryConfigured } from "./lib/cloudLibrary";
import { fetchPersonalAudio, fetchPersonalTracks, deletePersonalTrack } from "./lib/personalLibrary";
import { emptyDeck, getState, patchDeck, toast, useStore } from "./store";

const stripExt = (n: string) => n.replace(/\.[a-z0-9]{2,5}$/i, "");

function ensureAudio() {
  engine.ensure();
  engine.resume();
}

// ================================================================== library

const pendingFiles = new Map<string, Blob>();
const busy = new Set<string>();
let queueRunning = false;

function patchLib(id: string, patch: Partial<LibraryItem>) {
  useStore.setState((s) => ({ library: s.library.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
}

function libFromRecord(r: TrackRecord): LibraryItem {
  return {
    id: r.id,
    fileName: r.fileName,
    title: r.meta.title?.trim() || stripExt(r.fileName),
    artist: r.meta.artist?.trim() || null,
    duration: r.summary.duration,
    bpm: r.summary.bpm > 0 ? r.summary.bpm : null,
    bpmUncertain: r.summary.bpmUncertain,
    key: r.summary.key,
    keyName: r.summary.keyName,
    keyUncertain: r.summary.keyUncertain,
    energy: r.summary.energy,
    size: r.size,
    addedAt: r.addedAt,
    status: "ready",
    progress: 1,
  };
}

export async function loadLibrary() {
  const recs = await db.allTracks();
  recs.sort((a, b) => b.addedAt - a.addedAt);
  const localItems = recs.map(libFromRecord);
  let commonItems: LibraryItem[] = [];
  let personalItems: LibraryItem[] = [];

  if (isCloudLibraryConfigured) {
    try {
      const tracks = await fetchCommonTracks();
      commonItems = tracks.map((track) => ({
        id: track.id,
        source: "common",
        audioUrl: track.audioUrl,
        fileName: track.fileName,
        title: track.title,
        artist: track.artist,
        duration: track.duration,
        bpm: track.bpm,
        bpmUncertain: track.bpmUncertain,
        key: track.key,
        keyName: track.keyName,
        keyUncertain: track.keyUncertain,
        energy: track.energy,
        size: track.size,
        addedAt: track.addedAt,
        status: "ready",
        progress: 1,
      }));
    } catch (e) {
      toast(e instanceof Error ? `Common library: ${e.message}` : "Could not load the common library.", "error");
    }
  }

  try {
    const personalTracks = await fetchPersonalTracks();
    personalItems = personalTracks.map((track) => ({
      id: `personal:${track.id}`, source: "personal", audioUrl: track.storage_path,
      fileName: track.file_name, title: track.title, artist: track.artist,
      duration: track.duration, bpm: track.bpm, bpmUncertain: track.bpm_uncertain,
      key: track.key, keyName: track.key_name, keyUncertain: track.key_uncertain,
      energy: track.energy, size: track.size_bytes, addedAt: Date.parse(track.created_at) || Date.now(),
      status: "ready", progress: 1,
    }));
  } catch (e) {
    toast(e instanceof Error ? `Personal library: ${e.message}` : "Could not load personal library.", "error");
  }

  useStore.setState((s) => {
    const merged = new Map<string, LibraryItem>();
    for (const item of localItems) merged.set(item.id, item);
    for (const item of commonItems) merged.set(item.id, item);
    for (const item of personalItems) merged.set(item.id, item);
    for (const item of s.library) if (!merged.has(item.id) && item.source !== "personal") merged.set(item.id, item);
    return { library: [...merged.values()].sort((a, b) => b.addedAt - a.addedAt) };
  });
}

function addQueued(blob: Blob, fileName: string, id: string): boolean {
  if (getState().library.some((i) => i.id === id)) return false;
  pendingFiles.set(id, blob);
  const item: LibraryItem = {
    id,
    fileName,
    title: stripExt(fileName),
    artist: null,
    duration: null,
    bpm: null,
    bpmUncertain: true,
    key: null,
    keyName: null,
    keyUncertain: true,
    energy: null,
    size: blob.size,
    addedAt: Date.now(),
    status: "queued",
    progress: 0,
  };
  useStore.setState((s) => ({ library: [item, ...s.library] }));
  return true;
}

async function processQueue() {
  if (queueRunning) return;
  queueRunning = true;
  try {
    for (;;) {
      const item = getState().library.find((i) => i.status === "queued" && !busy.has(i.id));
      if (!item) break;
      const blob = pendingFiles.get(item.id);
      if (!blob) {
        patchLib(item.id, { status: "error", error: "File no longer available" });
        continue;
      }
      busy.add(item.id);
      patchLib(item.id, { status: "analysing", progress: 0 });
      let last = 0;
      try {
        const prep = await prepareTrack(blob, item.fileName, item.id, {
          needBuffer: false,
          addedAt: item.addedAt,
          onStage: (_s, _l, p) => {
            if (p - last > 0.03) {
              last = p;
              patchLib(item.id, { progress: p });
            }
          },
        });
        if (prep.info.artwork) URL.revokeObjectURL(prep.info.artwork);
        patchLib(item.id, libFromRecord(prep.record));
        pendingFiles.delete(item.id);
      } catch (e) {
        patchLib(item.id, { status: "error", error: e instanceof Error ? e.message : "Analysis failed" });
      } finally {
        busy.delete(item.id);
      }
    }
  } finally {
    queueRunning = false;
  }
}

export function importFiles(files: File[]): number {
  const audio = files.filter(isAudioFile);
  if (!audio.length) {
    if (files.length) toast("No supported audio files found (MP3, WAV, FLAC, OGG, M4A).", "error");
    return 0;
  }
  ensureAudio();
  let added = 0;
  for (const f of audio) if (addQueued(f, f.name, fileId(f))) added++;
  // songs imported while a folder is open, or from a folder on disk, are filed automatically
  for (const f of audio) {
    const dir = f.webkitRelativePath.split("/").slice(-2, -1)[0];
    const name = dir ? createFolder(dir) : getState().folder;
    if (name) moveToFolder([fileId(f)], name);
  }
  if (added) toast(`Importing ${added} track${added > 1 ? "s" : ""} – analysing locally.`);
  void processQueue();
  return audio.length;
}

export async function removeFromLibrary(id: string) {
  const item = getState().library.find((entry) => entry.id === id);
  if (item?.source === "common") return;
  if (item?.source === "personal" && item.audioUrl) {
    try {
      await deletePersonalTrack(id.replace(/^personal:/, ""), item.audioUrl);
      useStore.setState((s) => ({ library: s.library.filter((i) => i.id !== id), queue: s.queue.filter((q) => q !== id) }));
    } catch (e) { toast(e instanceof Error ? e.message : "Could not remove personal track.", "error"); }
    return;
  }
  pendingFiles.delete(id);
  useStore.setState((s) => ({ library: s.library.filter((i) => i.id !== id), queue: s.queue.filter((q) => q !== id) }));
  await db.remove(id);
}

// ================================================================== deck loading

const loadTokens = [0, 0];

export async function loadBlobToDeck(id: DeckId, blob: Blob, fileName: string, trackId: string) {
  const st = getState();
  const rt = st.runtime;
  if (rt.plan && (rt.phase === "transitioning" || rt.phase === "preparing") && (rt.plan.outDeck === id || rt.plan.inDeck === id) && rt.phase === "transitioning") {
    toast("This deck is part of the running transition.", "error");
    return;
  }
  ensureAudio();
  const token = ++loadTokens[id];
  const old = st.decks[id].track?.artwork;
  if (engine.isPlaying(id)) engine.pause(id);
  engine.loadBuffer(id, null);
  if (old) URL.revokeObjectURL(old);
  const base = emptyDeck(st.settings.defaultPitchRange);
  patchDeck(id, {
    ...base,
    low: st.decks[id].low,
    mid: st.decks[id].mid,
    high: st.decks[id].high,
    filter: st.decks[id].filter,
    gainDb: st.decks[id].gainDb,
    fader: st.decks[id].fader,
    status: "loading",
    stage: "READING",
    progress: 0.01,
  });
  addQueued(blob, fileName, trackId);
  busy.add(trackId);
  try {
    const prep = await prepareTrack(blob, fileName, trackId, {
      needBuffer: true,
      onStage: (stage, label, p) => {
        if (token !== loadTokens[id]) return;
        const cur = getState().decks[id];
        if (cur.stage !== label || Math.abs(cur.progress - p) > 0.02) patchDeck(id, { status: stage, stage: label, progress: p });
      },
    });
    if (token !== loadTokens[id]) {
      if (prep.info.artwork) URL.revokeObjectURL(prep.info.artwork);
      return;
    }
    engine.loadBuffer(id, prep.buffer);
    const cue = Math.max(0, prep.analysis.audioStart);
    patchDeck(id, {
      status: "ready",
      stage: "",
      progress: 1,
      track: prep.info,
      analysis: prep.analysis,
      cue,
      pitch: 0,
      pitchRange: st.settings.defaultPitchRange,
    });
    engine.seek(id, cue);
    const existingItem = getState().library.find((item) => item.id === trackId);
    patchLib(trackId, {
      ...libFromRecord(prep.record),
      ...(existingItem?.source ? { source: existingItem.source, audioUrl: existingItem.audioUrl } : {}),
    });
    pendingFiles.delete(trackId);
  } catch (e) {
    if (token === loadTokens[id]) {
      patchDeck(id, { status: "error", error: e instanceof Error ? e.message : "Failed to load track" });
      patchLib(trackId, { status: "error", error: e instanceof Error ? e.message : "Failed" });
      toast(e instanceof Error ? e.message : "Failed to load track", "error");
    }
  } finally {
    busy.delete(trackId);
    void processQueue();
  }
}

export async function loadFileToDeck(id: DeckId, file: File) {
  if (!isAudioFile(file)) {
    toast("That doesn't look like an audio file (MP3, WAV, FLAC, OGG, M4A).", "error");
    return;
  }
  await loadBlobToDeck(id, file, file.name, fileId(file));
}

export async function loadLibraryTrackToDeck(id: DeckId, trackId: string) {
  const item = getState().library.find((i) => i.id === trackId);
  if (!item) return;
  let blob = pendingFiles.get(trackId) ?? (await db.getBlob(trackId));
  if (!blob && item.source === "personal" && item.audioUrl) {
    try { blob = await fetchPersonalAudio(item.audioUrl); }
    catch (e) { toast(e instanceof Error ? e.message : "Could not fetch this personal track.", "error"); return; }
  }
  if (!blob && item.source === "common" && item.audioUrl) {
    try {
      blob = await fetchCommonAudio(item.audioUrl);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not fetch this common track.", "error");
      return;
    }
  }
  if (!blob) {
    toast("The original file is no longer stored in this browser.", "error");
    return;
  }
  useStore.setState((s) => ({ queue: s.queue.filter((q) => q !== trackId) }));
  await loadBlobToDeck(id, blob, item.fileName, trackId);
}

export function dropOnDeck(id: DeckId, dt: DataTransfer) {
  const libId = dt.getData("application/x-waveform-track");
  if (libId) {
    void loadLibraryTrackToDeck(id, libId);
    return;
  }
  const files = Array.from(dt.files);
  const audio = files.filter(isAudioFile);
  if (!audio.length) {
    if (files.length) toast("Unsupported file type – use MP3, WAV, FLAC, OGG or M4A.", "error");
    return;
  }
  void loadFileToDeck(id, audio[0]);
  if (audio.length > 1) importFiles(audio.slice(1));
}

export function ejectDeck(id: DeckId) {
  const st = getState();
  const rt = st.runtime;
  if (rt.phase === "transitioning" && rt.plan && (rt.plan.outDeck === id || rt.plan.inDeck === id)) {
    toast("Cannot eject a deck during a transition.", "error");
    return;
  }
  loadTokens[id]++;
  engine.pause(id);
  engine.loadBuffer(id, null);
  const art = st.decks[id].track?.artwork;
  if (art) URL.revokeObjectURL(art);
  const d = st.decks[id];
  patchDeck(id, { ...emptyDeck(st.settings.defaultPitchRange), low: d.low, mid: d.mid, high: d.high, filter: d.filter, gainDb: d.gainDb, fader: d.fader });
}

// ================================================================== transport

function readyDeck(id: DeckId) {
  const d = getState().decks[id];
  return d.status === "ready" && d.analysis ? d : null;
}

export function togglePlay(id: DeckId) {
  if (!readyDeck(id)) return;
  ensureAudio();
  if (engine.isPlaying(id)) engine.pause(id);
  else {
    patchDeck(id, { finished: false });
    engine.play(id);
  }
}

const cuePreview = [false, false];

export function cueDown(id: DeckId) {
  const d = readyDeck(id);
  if (!d) return;
  ensureAudio();
  if (engine.isPlaying(id)) {
    engine.pause(id);
    engine.seek(id, d.cue);
    return;
  }
  const pos = engine.position(id);
  if (Math.abs(pos - d.cue) > 0.03) {
    patchDeck(id, { cue: pos });
  } else {
    patchDeck(id, { finished: false });
    engine.play(id);
    cuePreview[id] = true;
  }
}

export function cueUp(id: DeckId) {
  if (!cuePreview[id]) return;
  cuePreview[id] = false;
  engine.pause(id);
  engine.seek(id, getState().decks[id].cue);
}

export function seekDeck(id: DeckId, t: number) {
  if (!readyDeck(id)) return;
  ensureAudio();
  engine.seek(id, t);
  if (getState().decks[id].finished) patchDeck(id, { finished: false });
}

export function skipBy(id: DeckId, sec: number) {
  seekDeck(id, engine.position(id) + sec);
}

// ================================================================== pitch / jog

export function setPitch(id: DeckId, pct: number) {
  patchDeck(id, { pitch: pct, syncLock: false });
}

export function resetPitch(id: DeckId) {
  patchDeck(id, { pitch: 0, syncLock: false });
}

export function bend(id: DeckId, dir: number) {
  engine.setBend(id, dir === 0 ? 1 : 1 + dir * 0.05);
}

export function jogMove(id: DeckId, deltaSec: number, dt: number) {
  if (!readyDeck(id)) return;
  if (engine.isPlaying(id)) {
    const base = 1 + getState().decks[id].pitch / 100;
    const v = deltaSec / Math.max(dt, 0.006);
    engine.setJog(id, Math.max(0, Math.min(3, v / base)));
  } else {
    const pos = Math.max(0, Math.min(engine.duration(id), engine.position(id) + deltaSec));
    engine.seek(id, pos);
    engine.grain(id, pos);
  }
}

export function jogEnd(id: DeckId) {
  engine.setJog(id, null);
}

// ================================================================== loops

function applyLoop(id: DeckId, loop: LoopState) {
  patchDeck(id, { loop });
  engine.setLoop(id, { active: loop.active, start: loop.start, end: loop.end });
}

export function autoLoop(id: DeckId, beats: number) {
  const d = readyDeck(id);
  if (!d) return;
  if (d.loop.active && d.loop.beats === beats) {
    applyLoop(id, { ...d.loop, active: false });
    return;
  }
  const a = d.analysis!;
  const pos = engine.position(id);
  const period = a.bpmConfidence >= 0.15 ? a.beatPeriod : 0.5;
  const start = a.bpmConfidence >= 0.15 ? Math.max(0, snapBeat(a, pos, "nearest")) : pos;
  const end = Math.min(engine.duration(id), start + beats * period);
  if (end - start < 0.02) return;
  ensureAudio();
  applyLoop(id, { active: true, start, end, beats });
}

export function loopIn(id: DeckId) {
  const d = readyDeck(id);
  if (!d) return;
  const pos = engine.position(id);
  applyLoop(id, { active: false, start: pos, end: 0, beats: null });
}

export function loopOut(id: DeckId) {
  const d = readyDeck(id);
  if (!d) return;
  const pos = engine.position(id);
  let start = d.loop.start;
  if (d.loop.end > 0 || pos <= start + 0.02) start = Math.max(0, pos - d.analysis!.beatPeriod * 4);
  if (pos - start < 0.02) return;
  applyLoop(id, { active: true, start, end: pos, beats: null });
}

export function toggleLoop(id: DeckId) {
  const d = readyDeck(id);
  if (!d) return;
  if (d.loop.end > d.loop.start) applyLoop(id, { ...d.loop, active: !d.loop.active });
  else toast("Set a loop with IN / OUT, or pick a beat length.");
}

export function scaleLoop(id: DeckId, f: number) {
  const d = readyDeck(id);
  if (!d || !(d.loop.end > d.loop.start)) {
    toast("No loop set yet.");
    return;
  }
  const len = (d.loop.end - d.loop.start) * f;
  if (len < 0.02) return;
  const end = Math.min(engine.duration(id), d.loop.start + len);
  applyLoop(id, { ...d.loop, end, beats: d.loop.beats ? d.loop.beats * f : null });
}

// ================================================================== sync / grid

export function toggleSync(id: DeckId) {
  const st = getState();
  const d = st.decks[id];
  const other = st.decks[(1 - id) as DeckId];
  if (d.syncLock) {
    patchDeck(id, { syncLock: false });
    engine.setCorr(id, 0);
    return;
  }
  if (!d.analysis || !other.analysis) {
    toast("SYNC needs both decks loaded and analysed.");
    return;
  }
  ensureAudio();
  patchDeck((1 - id) as DeckId, { syncLock: false });
  patchDeck(id, { syncLock: true });
  alignPhaseNow(id);
}

export function nudgeGrid(id: DeckId, ms: number) {
  const d = getState().decks[id];
  const a = d.analysis;
  if (!a || !d.track) return;
  const dt = ms / 1000;
  const next = { ...a, firstBeat: a.firstBeat + dt, firstDownbeat: a.firstDownbeat + dt, phraseOrigin: a.phraseOrigin + dt };
  patchDeck(id, { analysis: next });
  void db.putAnalysis(d.track.id, next);
}

export function setCrossfader(v: number) {
  useStore.setState({ crossfader: Math.max(-1, Math.min(1, v)) });
}

/** the original audio file of a library song (for stem splitting) */
export async function getTrackBlob(trackId: string): Promise<Blob | null> {
  return pendingFiles.get(trackId) ?? (await db.getBlob(trackId)) ?? null;
}
