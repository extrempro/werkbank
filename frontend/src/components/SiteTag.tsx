import { paletteClass } from "../palette";
import { PHONE_QUERY, useMediaQuery } from "./FilterBar";
import { Icon } from "./Icon";
import { NO_SITE, PickField } from "./PickFilter";

/** Standort zur Auswahl, wie ihn der Server zu den Listen im Netz nennt */
export interface SiteOption {
  id: number;
  /** „Standort, Stadt“ */
  name: string;
  /** Ohne Stadt, solange es den Namen nur einmal gibt */
  short: string;
  /** Schlüssel aus palette.ts */
  color: string;
}

/** Was die Marke zeigt */
export interface SiteMark {
  name: string;
  short?: string;
  color?: string;
}

/** Marke zu einem Verweis: Kurzname und Farbe stehen nur einmal, an der Liste der Standorte */
export function siteMark(
  sites: readonly SiteOption[] | undefined,
  ref: { id: number; name: string } | null | undefined,
): SiteMark | null {
  return ref ? (sites?.find((site) => site.id === ref.id) ?? ref) : null;
}

/** Marke zu einer ID; null ohne Standort */
export const siteById = (
  sites: readonly SiteOption[] | undefined,
  id: number | null | undefined,
): SiteMark | null => sites?.find((site) => site.id === id) ?? null;

/**
 * Ein Standort: Gebäude, Name und Farbe, überall gleich (docs/design.md, „Standorte anzeigen“).
 * Der Name steht immer dabei, die Farbe ist nur Zusatz.
 */
export function SiteTag({
  site,
  none = "ohne Standort",
  small = false,
}: {
  site: SiteMark | null | undefined;
  /** Text, wo es keinen einzelnen Standort gibt */
  none?: string;
  /** Neben anderem in einer Zeile */
  small?: boolean;
}) {
  const size = small ? " is-small" : "";
  if (!site) {
    return <span className={`site-tag is-none${size}`}>{none}</span>;
  }
  return (
    <span className={`site-tag ${paletteClass(site.color)}${size}`}>
      <Icon name="ort-standort" />
      <span>{site.short ?? site.name}</span>
    </span>
  );
}

/** Mehr Knöpfe passen nicht in eine Zeile, dann wird daraus eine Auswahl */
const BUTTONS_MAX = 6;

/** Standorte über der Liste, je mit Anzahl; am Handy und bei vielen Standorten als Auswahl. */
export function SiteBar({
  value,
  onChange,
  sites,
  total,
  none = 0,
  note,
}: {
  /** ID, „ohne“ oder leer für alle; steht in der Adresse */
  value: string;
  onChange: (value: string) => void;
  sites: readonly (SiteOption & { count: number })[];
  total: number;
  /** Einträge ohne Standort; 0 zeigt die Möglichkeit nicht */
  none?: number;
  note?: string;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  const options = [
    ...sites.map((site) => ({
      value: String(site.id),
      label: site.short,
      count: site.count,
      color: paletteClass(site.color),
    })),
    ...(none > 0 || value === NO_SITE
      ? [{ value: NO_SITE, label: "Ohne Standort", count: none, color: "" }]
      : []),
  ];
  // Ein Link kann einen Standort meinen, den es hier nicht gibt: Das zeigt die Auswahl
  const known = value === "" || options.some((option) => option.value === value);
  if (sites.length === 0 && known && value === "") {
    return null;
  }
  if (phone || options.length > BUTTONS_MAX || !known) {
    return (
      <div className="site-bar">
        <PickField
          label="Standort"
          all={`alle (${total})`}
          value={value}
          options={options.map((option) => ({
            value: option.value,
            label: `${option.label} (${option.count})`,
          }))}
          onChange={onChange}
        />
        {note && <span className="small budget-muted">{note}</span>}
      </div>
    );
  }
  return (
    <div className="site-bar" role="group" aria-label="Standort">
      <span className="site-bar-label" aria-hidden="true">
        Standort
      </span>
      <button
        type="button"
        className="site-pick"
        aria-pressed={value === ""}
        onClick={() => onChange("")}
      >
        Alle <span className="site-count">{total}</span>
      </button>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`site-pick ${option.color}`.trim()}
          aria-pressed={value === option.value}
          onClick={() => onChange(value === option.value ? "" : option.value)}
        >
          {option.color && <Icon name="ort-standort" />}
          {option.label} <span className="site-count">{option.count}</span>
        </button>
      ))}
      {note && <span className="small budget-muted">{note}</span>}
    </div>
  );
}

/** Standorte mit Anzahl für `SiteBar`; ohne Einträge nur der gerade gewählte */
export const countedSites = (
  sites: readonly SiteOption[],
  value: string,
  count: (id: number) => number,
) =>
  sites
    .map((site) => ({ ...site, count: count(site.id) }))
    .filter((site) => site.count > 0 || String(site.id) === value);
