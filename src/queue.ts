/** "Up next" queue: ordering, pre-loading the next song and auto-arranging. */
import type { DeckId, LibraryItem } from "./types";
import { loadLibraryTrackToDeck, seekDeck } from "./actions";
import { advise, arrange, type Advice } from "./audio/advisor";
import { getState, setAutomixSettings, setSettings, toast, useStore } from "./store";

const setQueue = (queue: string[]) => useStore.setState({ queue });

export function toggleQueued(id: string) {
  const q = getState().queue;
  setQueue(q.includes(id) ? q.filter((x) => x !== id) : [...q, id]);
}

/** move `id` to the position currently held by `beforeId` */
export function moveQueued(id: string, beforeId: string) {
  const q = getState().queue;
  const to = q.indexOf(beforeId);
  if (id === beforeId || to < 0 || !q.includes(id)) return;
  const next = q.filter((x) => x !== id);
  next.splice(to, 0, id);
  setQueue(next);
}

export function autoArrange(only?: string[]) {
  const s = getState();
  const onDeck = s.decks.map((d) => d.track?.id);
  const byId = new Map(s.library.map((i) => [i.id, i]));
  // arrange the queue, or the whole library when nothing is queued yet
  const source = only
    ? only.filter((id) => !onDeck.includes(id)).map((id) => byId.get(id))
    : s.queue.length
      ? s.queue.map((id) => byId.get(id))
      : s.library.filter((i) => !onDeck.includes(i.id) && (!s.folder || s.folderOf[i.id] === s.folder));
  const items = source.filter((i): i is LibraryItem => !!i && i.status === "ready");
  if (!items.length) return toast("No analysed songs to arrange yet.");
  const live = s.decks.find((d) => d.playing)?.track?.id;
  const ordered = arrange(items, live ? (byId.get(live) ?? null) : null).map((i) => i.id);
  setQueue([...ordered, ...getState().queue.filter((id) => !ordered.includes(id))]);
  toast(`Arranged ${ordered.length} songs, slowest to fastest.`);
}

let loading = false;

async function loadNext(deck: DeckId) {
  const s = getState();
  const byId = new Map(s.library.map((i) => [i.id, i]));
  const onDeck = s.decks.map((d) => d.track?.id);
  const nextId = s.queue.find((id) => byId.get(id)?.status === "ready" && !onDeck.includes(id));
  if (!nextId) return false;
  loading = true;
  try {
    await loadLibraryTrackToDeck(deck, nextId);
    const d = getState().decks[deck];
    // park the deck on the song's mix-in point
    if (d.track?.id === nextId && !d.playing && d.analysis && d.analysis.bpmConfidence >= 0.2) seekDeck(deck, getState().marks[nextId]?.mixIn ?? d.analysis.mixIn.start);
  } finally {
    loading = false;
  }
  return true;
}

const free = (deck: DeckId) => {
  const d = getState().decks[deck];
  return !d.playing && (d.status === "empty" || d.status === "error" || (d.status === "ready" && d.finished));
};

/** the PRE-LOAD NEXT button – never touches a playing deck */
export async function preloadNext() {
  if (loading) return;
  const { decks, queue } = getState();
  if (!queue.length) return toast("Add songs to Up Next first (+ button in the library).");
  if (decks[0].playing && decks[1].playing) return toast("Both decks are playing.", "error");
  const live = decks[0].playing ? 0 : decks[1].playing ? 1 : null;
  let target: DeckId;
  if (live !== null) {
    target = (1 - live) as DeckId;
    if (!free(target)) return toast(`DECK ${target + 1} already has a song ready. Eject it to load another.`);
  } else if (free(0)) target = 0;
  else if (free(1)) target = 1;
  else return toast("Both decks already have a song. Eject one first.");
  if (!(await loadNext(target))) toast("No analysed song is waiting in Up Next.");
}

/** with automix on, refill the idle deck from Up Next after each transition */
export function autoPreload() {
  if (loading) return;
  const s = getState();
  if (!s.automix.enabled || s.runtime.paused || !s.queue.length) return;
  if (s.runtime.phase !== "waiting" && s.runtime.phase !== "complete") return;
  const live = ([0, 1] as DeckId[]).filter((i) => s.decks[i].playing);
  if (live.length !== 1) return;
  const other = (1 - live[0]) as DeckId;
  // a failed load is left for the user to see, so it is not retried here
  if (free(other) && s.decks[other].status !== "error") void loadNext(other);
}

/** with "auto style" on, set the controls to the suggestion before each transition */
export function autoStyle() {
  const s = getState();
  if (!s.automix.enabled || !s.automix.autoStyle) return;
  if (s.runtime.phase !== "waiting" && s.runtime.phase !== "complete") return;
  const live = ([0, 1] as DeckId[]).filter((i) => s.decks[i].playing);
  if (live.length !== 1) return;
  const out = s.decks[live[0]];
  const inn = s.decks[1 - live[0]];
  if (!out.analysis || !inn.analysis || inn.finished) return;
  applyAdvice(advise(out.analysis, inn.analysis, 1 + out.pitch / 100));
}

export function applyAdvice(r: Advice) {
  const s = getState();
  if (s.automix.style !== r.style || s.automix.beatMatch !== r.beatMatch || s.automix.lengthSec !== r.lengthSec)
    setAutomixSettings({ style: r.style, beatMatch: r.beatMatch, lengthSec: r.lengthSec });
  if (r.maxTempo !== null && s.settings.maxTempo !== r.maxTempo) setSettings({ maxTempo: r.maxTempo });
}
