export interface TreeItem<T> {
  row: T;
  /** Stufe: 0 steht ganz links */
  depth: number;
}

/**
 * Netze unter ihre übergeordneten Netze einsortieren, auf jeder Stufe in der gewählten
 * Reihenfolge. `rows` enthält zu jeder Zeile auch alles, worin sie liegt.
 */
export function arrange<T>(
  rows: readonly T[],
  {
    parentId,
    within,
    compare,
    isOpen,
  }: {
    /** Kennung eines übergeordneten Netzes, sonst null */
    parentId: (row: T) => number | null;
    /** Kennungen der übergeordneten Netze darum herum, das größte zuerst */
    within: (row: T) => readonly number[];
    compare: (left: T, right: T) => number;
    isOpen: (parent: number) => boolean;
  },
): TreeItem<T>[] {
  const children = new Map<number | null, T[]>();
  for (const row of rows) {
    const above = within(row).at(-1) ?? null;
    children.set(above, [...(children.get(above) ?? []), row]);
  }
  const out: TreeItem<T>[] = [];
  const add = (above: number | null, depth: number) => {
    for (const row of [...(children.get(above) ?? [])].sort(compare)) {
      out.push({ row, depth });
      const id = parentId(row);
      if (id !== null && isOpen(id)) {
        add(id, depth + 1);
      }
    }
  };
  add(null, 0);
  return out;
}
