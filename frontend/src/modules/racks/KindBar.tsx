import { PickField } from "../../components/PickFilter";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import type { PickDef } from "./GroupedList";
import { CableIcon } from "./kindIcons";

export const KIND_PARAM = "art";
/** Alles, was weder Kupfer, LWL noch Strom ist */
const OTHER = "andere";
const KINDS = [
  { value: "kupfer", label: "Kupfer" },
  { value: "lwl", label: "LWL" },
  { value: "strom", label: "Strom" },
  { value: OTHER, label: "Andere" },
];

export const useKind = () => useSearchParam(KIND_PARAM).slice(0, 40);

export const hasKind = (kind: string, value: string) =>
  value === "" || (value === OTHER ? !KINDS.some((entry) => entry.value === kind) : kind === value);

/** Filter dazu in einer `GroupedList`; gewählt wird über `KindBar` */
export const kindPick = <T extends { kind: string }>(): PickDef<T> => ({
  param: KIND_PARAM,
  label: "Art",
  options: KINDS,
  test: (row, value) => hasKind(row.kind, value),
  outside: true,
});

/** Kabelarten als Chips, je mit Anzahl. Der Strich ist zugleich die Legende der Zeichnung; ein
 *  zweiter Klick hebt die Wahl auf. Am Handy steht die Auswahl bei den weiteren Filtern. */
export function KindBar({
  kinds,
}: {
  /** Art jedes Eintrags, auf den die übrigen Filter passen */
  kinds: readonly string[];
}) {
  const value = useKind();
  const phone = useMediaQuery(PHONE_QUERY);
  const change = (next: string) => replaceParams({ [KIND_PARAM]: next });
  const shown = KINDS.map((entry) => ({
    ...entry,
    count: kinds.filter((kind) => hasKind(kind, entry.value)).length,
  })).filter((entry) => entry.count > 0 || entry.value === value);
  if (phone) {
    return (
      <PickField
        label="Art"
        value={value}
        options={shown.map((entry) => ({
          value: entry.value,
          label: `${entry.label} (${entry.count})`,
        }))}
        onChange={change}
      />
    );
  }
  return (
    <div className="chips filter-chips" role="group" aria-label="Art">
      {shown.map((entry) => (
        <button
          key={entry.value}
          type="button"
          className="chip chip-filter cable-chip"
          aria-pressed={value === entry.value}
          onClick={() => change(value === entry.value ? "" : entry.value)}
        >
          <CableIcon kind={entry.value} />
          <span className="cable-line" data-art={entry.value} aria-hidden="true" />
          {entry.label} · {entry.count}
        </button>
      ))}
    </div>
  );
}
