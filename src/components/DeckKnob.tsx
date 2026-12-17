import type { DeckId } from "../types";
import { eqKnobToDb } from "../audio/engine";
import { patchDeck, useStore } from "../store";
import { Knob } from "./controls";
import { DECK_COLORS } from "./ui";

export type KnobKind = "gain" | "low" | "mid" | "high" | "filter";

const LABELS: Record<KnobKind, string> = { gain: "GAIN", low: "LOW", mid: "MID", high: "HIGH", filter: "FILTER" };

const fmtDb = (db: number) => (db <= -38 ? "-∞ dB" : `${db > 0 ? "+" : ""}${db.toFixed(1)} dB`);

/** knob bound to a deck parameter – the same state is used by the deck panel and the mixer strip */
export function DeckKnob({ id, kind, size = 36 }: { id: DeckId; kind: KnobKind; size?: number }) {
  const raw = useStore((s) => {
    const d = s.decks[id];
    return kind === "gain" ? d.gainDb : d[kind];
  });
  const color = DECK_COLORS[id];
  if (kind === "gain") {
    return (
      <Knob
        label={LABELS.gain}
        size={size}
        color={color}
        bipolar
        def={0.5}
        value={raw / 24 + 0.5}
        onChange={(v) => patchDeck(id, { gainDb: (v - 0.5) * 24 })}
        format={(v) => fmtDb((v - 0.5) * 24)}
      />
    );
  }
  if (kind === "filter") {
    return (
      <Knob
        label={LABELS.filter}
        size={size}
        color={color}
        bipolar
        def={0.5}
        value={(raw + 1) / 2}
        onChange={(v) => patchDeck(id, { filter: v * 2 - 1 })}
        format={(v) => {
          const f = v * 2 - 1;
          if (Math.abs(f) < 0.02) return "OFF";
          return f < 0 ? `LP ${Math.round(20000 * Math.pow(0.01, -f))} Hz` : `HP ${Math.round(20 * Math.pow(400, f))} Hz`;
        }}
      />
    );
  }
  return (
    <Knob
      label={LABELS[kind]}
      size={size}
      color={color}
      bipolar
      def={0.5}
      value={raw}
      onChange={(v) => patchDeck(id, { [kind]: v })}
      format={(v) => fmtDb(eqKnobToDb(v))}
    />
  );
}
