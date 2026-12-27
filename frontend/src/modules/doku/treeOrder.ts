import type { Place, TreePage, TreeSpace } from "./api";

/** Ziel unter dem Zeiger: ein Platz, oder der Grund, warum es hier nicht geht. */
export type DropTarget =
  | { kind: "between"; place: Place; depth: number }
  | { kind: "inside"; place: Place }
  | { kind: "none"; reason: string };

/** Wo der Zeiger in einer Zeile steht: am oberen Rand, in der Mitte, am unteren Rand. */
export type RowPart = "before" | "inside" | "after";

const none = (reason: string): DropTarget => ({ kind: "none", reason });

/** Reihenfolge wie in `buildTree`; bei Gleichstand bleibt es bei der des Servers */
const byPosition = (a: TreePage, b: TreePage) => a.position - b.position;

export const canOrder = (space: TreeSpace, page: TreePage) =>
  page.can_edit && !page.locked && !space.archived;

export const samePlace = (a: Place, b: Place) =>
  a.parent_id === b.parent_id && a.before_id === b.before_id;

/** Seiten eines Arbeitsbereichs mit ihren Plätzen, wie im Menü zu sehen. */
export class PageOrder {
  private readonly byId: Map<string, TreePage>;

  constructor(readonly space: TreeSpace) {
    this.byId = new Map(space.pages.map((page) => [page.id, page]));
  }

  page(id: string | null): TreePage | undefined {
    return id === null ? undefined : this.byId.get(id);
  }

  children(parentId: string | null): TreePage[] {
    return this.space.pages.filter((page) => page.parent_id === parentId).sort(byPosition);
  }

  place(page: TreePage): Place {
    const siblings = this.children(page.parent_id);
    const next = siblings[siblings.findIndex((entry) => entry.id === page.id) + 1];
    return { parent_id: page.parent_id, before_id: next?.id ?? null };
  }

  depth(page: TreePage): number {
    let depth = 0;
    for (let above = this.page(page.parent_id); above; above = this.page(above.parent_id)) {
      depth += 1;
    }
    return depth;
  }

  isWithin(page: TreePage, root: TreePage): boolean {
    for (let entry: TreePage | undefined = page; entry; entry = this.page(entry.parent_id)) {
      if (entry.id === root.id) {
        return true;
      }
    }
    return false;
  }

  /** Darf die Person hier Seiten ablegen? Oben nur mit Bearbeiten im Arbeitsbereich. */
  canDrop(parentId: string | null): boolean {
    return parentId === null
      ? this.space.role === "edit" || this.space.role === "manage"
      : this.page(parentId)?.can_edit === true;
  }

  /** „Unter „Server“, vor „Updates““ bzw. „Oben in „IT“, am Ende“ */
  describe(place: Place): string {
    const parent = this.page(place.parent_id);
    const next = this.page(place.before_id);
    const where = parent ? `Unter „${parent.title}“` : `Oben in „${this.space.name}“`;
    return `${where}, ${next ? `vor „${next.title}“` : "am Ende"}`;
  }

  private between(moved: TreePage, place: Place, depth: number): DropTarget {
    if (!this.canDrop(place.parent_id)) {
      return none(
        place.parent_id === null
          ? "Oben darfst du nichts ablegen"
          : "Hier darfst du nichts ablegen",
      );
    }
    return samePlace(place, this.place(moved))
      ? none("Alter Platz")
      : { kind: "between", place, depth };
  }

  /** Ganz oben, über der ersten Seite */
  first(moved: TreePage): DropTarget {
    const next = this.children(null).find((page) => page.id !== moved.id);
    return this.between(moved, { parent_id: null, before_id: next?.id ?? null }, 0);
  }

  /**
   * Ziel an einer Zeile. Am Ende einer Ebene sind mehrere Plätze an derselben Stelle möglich
   * (letzte Unterseite oder schon nach der Seite darüber); dann entscheidet `levels`, wie viele
   * Ebenen weit der Zeiger seit dem Anfang nach links oder rechts gezogen wurde.
   */
  target(
    moved: TreePage,
    row: TreePage,
    part: RowPart,
    levels: number,
    isOpen: (id: string) => boolean,
  ): DropTarget {
    if (this.isWithin(row, moved)) {
      return none(row.id === moved.id ? "Alter Platz" : "Nicht unter sich selbst");
    }
    const others = (parentId: string | null) =>
      this.children(parentId).filter((page) => page.id !== moved.id);
    if (part === "inside") {
      if (!this.canDrop(row.id)) {
        return none("Hier darfst du nichts ablegen");
      }
      const place = { parent_id: row.id, before_id: null };
      return samePlace(place, this.place(moved)) ? none("Alter Platz") : { kind: "inside", place };
    }
    if (part === "before") {
      const place = { parent_id: row.parent_id, before_id: row.id };
      return this.between(moved, place, this.depth(row));
    }
    const firstChild = isOpen(row.id) ? others(row.id)[0] : undefined;
    if (firstChild) {
      const place = { parent_id: row.id, before_id: firstChild.id };
      return this.between(moved, place, this.depth(row) + 1);
    }
    const wanted = this.depth(moved) + levels;
    let level = row;
    for (
      let above = this.page(level.parent_id);
      above && this.depth(level) > wanted && others(above.id).at(-1)?.id === level.id;
      above = this.page(level.parent_id)
    ) {
      level = above;
    }
    const siblings = others(level.parent_id);
    const next = siblings[siblings.findIndex((page) => page.id === level.id) + 1];
    const place = { parent_id: level.parent_id, before_id: next?.id ?? null };
    return this.between(moved, place, this.depth(level));
  }
}

/** Wege zu einer Seite: alle Seiten darüber (zum Aufklappen). */
export function ancestors(spaces: TreeSpace[], id: string | null): Set<string> {
  const result = new Set<string>();
  if (!id) {
    return result;
  }
  for (const space of spaces) {
    const byId = new Map(space.pages.map((page) => [page.id, page]));
    let current = byId.get(id);
    if (!current) {
      continue;
    }
    result.add(`s${space.id}`);
    while (current?.parent_id) {
      result.add(current.parent_id);
      current = byId.get(current.parent_id);
    }
  }
  return result;
}
