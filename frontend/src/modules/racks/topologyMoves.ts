import { useMemo, useRef, useState } from "react";
import { arrangeTopology, moveUnit, type Topology } from "./topology";
import type { Moves, Point } from "./topologyLayout";

/** So weit nimmt der Server Plätze an */
const FAR = 20_000;
/** Raster, auf dem verschobene Geräte einrasten */
const STEP = 6;

const NONE: Moves = {};

const snap = (value: number) => Math.max(-FAR, Math.min(FAR, Math.round(value / STEP) * STEP)) || 0;

/**
 * Von Hand verschobene Geräte. Der Platz gilt für alle und steht im Plan des Servers; was gerade
 * verschoben wurde, liegt darüber, bis er neu geladen ist.
 */
export function useMoves(data: Topology | null, onError: (problem: unknown) => void) {
  const [fresh, setFresh] = useState<{ data: Topology | null; moves: Moves }>({ data, moves: {} });
  // Nacheinander speichern: Der letzte Platz soll gelten, nicht der langsamste Aufruf
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const own = fresh.data === data ? fresh.moves : NONE;
  const moves = useMemo<Moves>(() => {
    const shared = (data?.units ?? []).filter(({ x, y }) => x || y);
    return {
      ...Object.fromEntries(shared.map(({ id, x, y }) => [String(id), [x, y] as Point])),
      ...own,
    };
  }, [data, own]);
  const movable = useMemo<ReadonlySet<number>>(
    () => new Set((data?.units ?? []).filter((unit) => unit.can_move).map((unit) => unit.id)),
    [data],
  );
  const moveTo = (id: number, to: Point, before: Point) => {
    setFresh({ data, moves: { ...own, [String(id)]: to } });
    queue.current = queue.current
      .then(() => moveUnit(id, to))
      .catch((problem: unknown) => {
        // Zurück an den alten Platz, wenn das Gerät nicht schon weitergezogen ist
        setFresh((now) =>
          now.moves[String(id)] === to
            ? { ...now, moves: { ...now.moves, [String(id)]: before } }
            : now,
        );
        onError(problem);
      });
  };
  return {
    moves,
    movable,
    /** Es gibt Verschobenes, das diese Person zurücknehmen darf */
    changed: Object.entries(moves).some(([id, [x, y]]) => movable.has(Number(id)) && (x || y)),
    moveBy: (id: number, [dx, dy]: Point) => {
      if (movable.has(id)) {
        const before: Point = moves[String(id)] ?? [0, 0];
        moveTo(id, [snap(before[0] + dx), snap(before[1] + dy)], before);
      }
    },
    reset: async () => {
      await queue.current;
      await arrangeTopology();
      const back = [...movable].map((id) => [String(id), [0, 0] as Point]);
      setFresh({ data, moves: { ...own, ...Object.fromEntries(back) } });
    },
  };
}

export type Places = ReturnType<typeof useMoves>;
