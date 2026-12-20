/** Hand-placed transition points: where the incoming track starts, where it drops, where the outgoing one leaves. */
import type { DeckId, TrackMarks } from "./types";
import { engine } from "./audio/engine";
import { barNumber, snapBar } from "./audio/grid";
import { seekDeck } from "./actions";
import { getState, toast, useStore } from "./store";
import { fmtTime } from "./utils/format";

export type MarkKind = keyof TrackMarks;
export const MARK_LABEL: Record<MarkKind, string> = { mixIn: "IN", drop: "DROP", mixOut: "OUT" };

/** put a point at the playhead, snapped to the nearest bar line */
export function setMark(id: DeckId, kind: MarkKind) {
  const d = getState().decks[id];
  const a = d.analysis;
  if (!d.track || !a || d.status !== "ready") return toast(`Load a song on DECK ${id + 1} first.`, "error");
  let t = engine.position(id);
  const snapped = a.bpmConfidence >= 0.2;
  if (snapped) t = snapBar(a, t, "nearest");
  t = Math.min(a.duration, Math.max(0, t));
  const trackId = d.track.id;
  useStore.setState((s) => ({ marks: { ...s.marks, [trackId]: { ...s.marks[trackId], [kind]: t } } }));
  toast(`DECK ${id + 1} · ${MARK_LABEL[kind]} set at ${fmtTime(t)}${snapped ? ` (bar ${barNumber(a, t)})` : ""}`);
}

export function clearMark(trackId: string, kind: MarkKind) {
  useStore.setState((s) => {
    const cur = { ...s.marks[trackId] };
    delete cur[kind];
    const marks = { ...s.marks };
    if (Object.keys(cur).length) marks[trackId] = cur;
    else delete marks[trackId];
    return { marks };
  });
}

export function clearAllMarks(trackId: string) {
  useStore.setState((s) => {
    const marks = { ...s.marks };
    delete marks[trackId];
    return { marks };
  });
}

export const jumpToMark = (id: DeckId, t: number) => seekDeck(id, t);
