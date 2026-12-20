import { useState } from "react";
import { PersonPicker } from "../inventory/PersonPicker";
import type { Person } from "../inventory/api";
import { searchPeople, type PersonRef } from "./api";
import { PositionPicker, type PositionItem } from "./PositionPicker";

/** Ziel einer Mehrfachaktion: eine Stelle (Regel) oder eine Person direkt. */
export type Target = { kind: "stelle"; item: PositionItem } | { kind: "person"; person: Person };

export function targetRef(target: Target): PersonRef {
  return target.kind === "stelle"
    ? { kind: "stelle", position_id: target.item.position.id }
    : { kind: "person", oid: target.person.oid, name: target.person.name };
}

/** Wahl „Stelle“ oder „Person direkt“, darunter die passende Suche. */
export function TargetPicker({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  value: Target | null;
  onChange: (target: Target | null) => void;
}) {
  const [kind, setKind] = useState<Target["kind"]>(value?.kind ?? "stelle");
  return (
    <span className="zk-target">
      <label className="filter-field">
        {`Art für „${label}“`}
        <select
          value={kind}
          onChange={(event) => {
            setKind(event.target.value as Target["kind"]);
            onChange(null);
          }}
        >
          <option value="stelle">Stelle</option>
          <option value="person">Person direkt</option>
        </select>
      </label>
      {kind === "stelle" ? (
        <PositionPicker
          label={label}
          value={value?.kind === "stelle" ? value.item : null}
          onChange={(item) => onChange(item ? { kind: "stelle", item } : null)}
        />
      ) : (
        <PersonPicker
          label={label}
          hint={hint ?? "Person aus Entra"}
          value={value?.kind === "person" ? value.person : null}
          onChange={(person) => onChange(person ? { kind: "person", person } : null)}
          find={searchPeople}
        />
      )}
    </span>
  );
}
