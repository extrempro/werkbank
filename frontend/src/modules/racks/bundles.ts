import type { StackRef } from "./api";

/** Zeilen, die in der Liste zusammenstehen: ein Stack oder Cluster oder (ohne `stack`) einzelne Einträge */
export interface Block<T> {
  stack: StackRef | null;
  rows: T[];
}

/**
 * Rückt die Mitglieder eines Stacks an die Stelle des ersten, nach ihrer Nummer im Stack. Die
 * übrigen Zeilen behalten ihre Reihenfolge.
 */
export function keepTogether<T>(
  rows: readonly T[],
  stackOf: (row: T) => StackRef | null,
): Block<T>[] {
  const blocks: Block<T>[] = [];
  const stacks = new Map<number, T[]>();
  for (const row of rows) {
    const stack = stackOf(row);
    const last = blocks.at(-1);
    if (stack) {
      const members = stacks.get(stack.id);
      if (members) {
        members.push(row);
      } else {
        const fresh = [row];
        stacks.set(stack.id, fresh);
        blocks.push({ stack, rows: fresh });
      }
    } else if (last && !last.stack) {
      last.rows.push(row);
    } else {
      blocks.push({ stack: null, rows: [row] });
    }
  }
  for (const members of stacks.values()) {
    members.sort((left, right) => (stackOf(left)?.number ?? 0) - (stackOf(right)?.number ?? 0));
  }
  return blocks;
}

/** Die ersten `limit` Zeilen; ein angefangener Stack kommt ganz mit. */
export function cutWhole<T>(
  rows: readonly T[],
  limit: number,
  together: (left: T, right: T) => boolean,
): T[] {
  let end = Math.min(limit, rows.length);
  while (end > 0 && end < rows.length) {
    const [last, next] = [rows[end - 1], rows[end]];
    if (last === undefined || next === undefined || !together(last, next)) {
      break;
    }
    end += 1;
  }
  return rows.slice(0, end);
}

/**
 * Umfang im Kopf eines Stacks: „3 Switches“, „2 von 3 hier“ (die übrigen stehen in einer anderen
 * Gruppe), „1 von 3 passt“ (Suche oder Filter lassen welche weg) oder beides.
 */
export function stackSize(
  shown: number,
  inGroup: number,
  count: number,
  [one, many]: readonly [string, string] = ["Switch", "Switches"],
): string {
  const parts = [
    inGroup < count && `${inGroup} von ${count} hier`,
    shown < inGroup && `${shown} von ${inGroup} ${shown === 1 ? "passt" : "passen"}`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", davon ") : `${count} ${count === 1 ? one : many}`;
}
