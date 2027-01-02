import type { ComponentProps } from "react";
import { ListChoice } from "./ListChoice";
import { RECENT_DEPARTMENTS } from "./recentChoice";

/**
 * Abteilung aus den Stammdaten wählen. Jede Maske nutzt diesen Baustein, damit „Zuletzt
 * verwendet“ überall gleich ist (docs/design.md, „Masken und Suche“).
 */
export function DepartmentChoice({
  departments,
  ...choice
}: {
  departments: readonly { id: number; name: string }[];
} & Omit<ComponentProps<typeof ListChoice>, "options" | "unit" | "placeholder" | "recent">) {
  return (
    <ListChoice
      {...choice}
      unit="Abteilungen"
      placeholder="Name der Abteilung …"
      recent={RECENT_DEPARTMENTS}
      options={departments.map((entry) => ({ id: entry.id, label: entry.name }))}
    />
  );
}
