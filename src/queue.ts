/** "Up next" queue: ordering, pre-loading the next song and auto-arranging. */
import type { DeckId, LibraryItem } from "./types";
import { loadLibraryTrackToDeck, seekDeck } from "./actions";
import { arrange } from "./audio/advisor";
import { getState, toast, useStore } from "./store";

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

export function autoArrange() {
  const s = getState();
  const onDeck = s.decks.map((d) => d.track?.id);
  const byId = new Map(s.library.map((i) => [i.id, i]));
  // arrange the queue, or the whole library when nothing is queued yet
  const source = s.queue.length ? s.queue.map((id) => byId.get(id)) : s.library.filter((i) => !onDeck.includes(i.id));
  const items = source.filter((i): i is LibraryItem => !!i && i.status === "ready");
  if (!items.length) return toast("No analysed songs to arrange yet.");
  const live = s.decks.find((d) => d.playing)?.track?.id;
  const ordered = arrange(items, live ? (byId.get(live) ?? null) : null).map((i) => i.id);
  setQueue([...ordered, ...s.queue.filter((id) => !ordered.includes(id))]);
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
    if (d.track?.id === nextId && !d.playing && d.analysis && d.analysis.bpmConfidence >= 0.2) seekDeck(deck, d.analysis.mixIn.start);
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
