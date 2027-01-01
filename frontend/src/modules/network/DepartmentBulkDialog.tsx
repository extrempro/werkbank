import type { ComponentProps, ReactNode } from "react";
import { useState } from "react";
import { BulkDialog } from "../../components/BulkDialog";
import { ListChoice } from "../../components/ListChoice";
import type { DepartmentBulk } from "./api";
import type { DepartmentRef } from "./subnetsApi";

/** Mehreren DNS-Zonen oder öffentlichen Blöcken dieselbe zuständige Abteilung geben. */
export function DepartmentBulkDialog({
  ids,
  departments,
  children,
  ...dialog
}: {
  ids: number[];
  departments: readonly DepartmentRef[];
  /** Auswahl der Einträge, wenn sie erst im Fenster entsteht */
  children?: ReactNode;
} & Omit<ComponentProps<typeof BulkDialog<DepartmentBulk>>, "body" | "dirty" | "action" | "verb">) {
  const [value, setValue] = useState("");
  return (
    <BulkDialog<DepartmentBulk>
      {...dialog}
      dirty={value !== ""}
      body={
        value === "" || ids.length === 0 ? null : { ids, action: "abteilung", value: Number(value) }
      }
      action="{n} ändern"
      verb="geändert"
    >
      {children}
      <ListChoice
        label="Neue zuständige Abteilung"
        unit="Abteilungen"
        placeholder="Name der Abteilung …"
        options={departments.map((entry) => ({ id: entry.id, label: entry.name }))}
        value={value}
        onChange={setValue}
      />
    </BulkDialog>
  );
}
