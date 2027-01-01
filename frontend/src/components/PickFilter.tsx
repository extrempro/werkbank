import { useSearchParam } from "../router";
import { replaceParams } from "../modules/monitoring/fortigate/params";

/** Wert für „Meine Bereiche“ in der Adresse */
export const OWN_AREAS = "meine";
/** Wert für „Ohne Standort“ in der Adresse */
export const NO_SITE = "ohne";
export const SITE_PARAM = "standort";
export const AREA_PARAM = "bereich";
/** Abteilung; derselbe Name in allen Listen, damit die Seite einer Abteilung dorthin führen kann */
export const DEPT_PARAM = "abteilung";
/** Wert für „Ohne Abteilung“ in der Adresse */
export const NO_DEPT = "ohne";

export interface PickOption {
  value: string;
  label: string;
}

/** Filter, der in der Adresse steht: teilbar, und „Zurück“ findet ihn wieder. */
export function usePick(param: string): readonly [string, (value: string) => void] {
  const value = useSearchParam(param).slice(0, 40);
  return [value, (next: string) => replaceParams({ [param]: next })];
}

/**
 * Filter als Auswahl. Steht in der Adresse etwas, das es hier nicht gibt, bleibt es gewählt und
 * benannt: Sonst zeigte die Liste alles, obwohl ein Link nur einen Teil meint.
 */
export function PickField({
  label,
  all = "alle",
  value,
  options,
  onChange,
}: {
  label: string;
  /** Text für „ohne Filter“ */
  all?: string;
  value: string;
  options: readonly PickOption[];
  onChange: (value: string) => void;
}) {
  const known = value === "" || options.some((option) => option.value === value);
  return (
    <label className="filter-field">
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{all}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
        {!known && <option value={value}>hier nichts</option>}
      </select>
    </label>
  );
}

interface Named {
  id: number;
  name: string;
}

/** Auswahl der Pflegebereiche; „Meine Bereiche“ nur, wenn der Person einer freigegeben ist */
export function areaPicks(areas: readonly Named[], own: boolean): PickOption[] {
  return [
    ...(own ? [{ value: OWN_AREAS, label: "Meine Bereiche" }] : []),
    ...areas.map(({ id, name }) => ({ value: String(id), label: name })),
  ];
}

/** Ob ein Eintrag zum gewählten Pflegebereich gehört; `own`: die freigegebenen */
export function inArea(value: string, area: Named | null, own: readonly Named[]): boolean {
  if (value === "") {
    return true;
  }
  return (
    area !== null &&
    (value === OWN_AREAS ? own.some(({ id }) => id === area.id) : String(area.id) === value)
  );
}

/** Ob ein Eintrag zum gewählten Standort gehört */
export const atSite = (value: string, siteId: number | null | undefined) =>
  value === "" || (value === NO_SITE ? siteId == null : String(siteId) === value);

/** Standorte zur Auswahl, wie sie der Server zu einer Liste nennt */
export const siteOptions = (sites: readonly Named[] | undefined): PickOption[] => [
  ...(sites ?? []).map(({ id, name }) => ({ value: String(id), label: name })),
  { value: NO_SITE, label: "Ohne Standort" },
];

/** Abteilungen zur Auswahl */
export const deptOptions = (departments: readonly Named[] | undefined): PickOption[] => [
  ...(departments ?? []).map(({ id, name }) => ({ value: String(id), label: name })),
  { value: NO_DEPT, label: "Ohne Abteilung" },
];

/** Ob ein Eintrag zur gewählten Abteilung gehört */
export const inDept = (value: string, department: number | null | undefined) =>
  value === "" || (value === NO_DEPT ? department == null : String(department) === value);

/** Nummer, die es nie gibt: Eine unbekannte Angabe in der Adresse findet nichts */
const NOWHERE = 2_000_000_000;

/** Standort oder Abteilung für den Server: 0 heißt „ohne“, null alle */
export function siteParam(value: string): number | null {
  if (value === "") {
    return null;
  }
  if (value === NO_SITE) {
    return 0;
  }
  return /^[1-9]\d{0,8}$/.test(value) ? Number(value) : NOWHERE;
}

/** Adresse, mit der die Liste beim Zurückgehen wieder so dasteht */
export function listAddress(params: Record<string, string>): string {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== ""));
  return query.size > 0 ? `?${query}` : "";
}
