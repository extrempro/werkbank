import { useState } from "react";
import type { Moves, Point } from "./topologyLayout";

const KEY = "werkbank-netzplan-lage";
/** Weiter weg hat jemand den Speicher verändert; damit ließe sich nichts mehr zeichnen */
const FAR = 20_000;
/** Raster, auf dem verschobene Geräte einrasten */
const STEP = 6;

function stored(): Moves {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? "{}");
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return Object.fromEntries(
        Object.entries(value).filter(
          (entry): entry is [string, [number, number]] =>
            Array.isArray(entry[1]) &&
            entry[1].length === 2 &&
            entry[1].every((value) => typeof value === "number" && Math.abs(value) <= FAR),
        ),
      );
    }
  } catch {
    // Speicher gesperrt oder kaputt: automatische Anordnung
  }
  return {};
}

/** Von Hand verschobene Geräte, je Person im Browser gemerkt */
export function useMoves() {
  const [moves, setMoves] = useState(stored);
  const save = (next: Moves) => {
    setMoves(next);
    try {
      window.localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // ohne Speicher eben nicht gemerkt
    }
  };
  return {
    moves,
    moveBy: (id: number, [dx, dy]: Point) => {
      const [x, y] = moves[String(id)] ?? [0, 0];
      const snap = (value: number) => Math.round(value / STEP) * STEP;
      save({ ...moves, [String(id)]: [snap(x + dx), snap(y + dy)] });
    },
    reset: () => save({}),
  };
}
