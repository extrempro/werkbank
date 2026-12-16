import { useEffect, useId, useState } from "react";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import type { HelpKey } from "../../help/terms";
import { Icon } from "../../components/Icon";

/* Bereiche im IT-Monitoring (spec.md 8b): Auswahl oben auf den Seiten von Zabbix und NetBird.
   Die Wahl steht in der Adresse (`?bereich=`) und wird je Quelle im Browser gemerkt. */

export interface AreaChoice {
  id: number;
  name: string;
  role: string;
  /** false: Bereich eines anderen Teams (andere Bereiche einsehen) */
  own: boolean;
  /** Zabbix: Umfang des Bereichs pflegen (Stufe „Pflegen“) */
  maintain?: boolean;
}

export interface AreaChoices {
  /** noch keine Bereiche angelegt: alles wie bisher */
  legacy: boolean;
  admin: boolean;
  others: boolean;
  areas: AreaChoice[];
}

function stored(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function initialArea(key: string): string {
  const fromAddress = new URLSearchParams(window.location.search).get("bereich");
  const value = fromAddress ?? stored(key);
  return /^\d{1,9}$/.test(value) ? value : "";
}

/** Gewählter Bereich ("" = alle eigenen) und die eigenen Bereiche. */
export function useAreaChoice(
  fetchMe: () => Promise<AreaChoices>,
  storageKey: string,
): {
  area: string;
  setArea: (next: string) => void;
  me: AreaChoices | null;
} {
  const [me, setMe] = useState<AreaChoices | null>(null);
  const [wanted, setWanted] = useState(() => initialArea(storageKey));

  useEffect(() => {
    let active = true;
    const legacy: AreaChoices = { legacy: true, admin: false, others: false, areas: [] };
    fetchMe().then(
      // Unerwartete Antwort: wie ohne Bereiche, der Server filtert ohnehin selbst
      (result) => active && setMe(Array.isArray(result?.areas) ? result : legacy),
      () => active && setMe(legacy),
    );
    return () => {
      active = false;
    };
  }, [fetchMe]);

  // Ein gemerkter Bereich, der nicht (mehr) freigegeben ist, zählt nicht
  const known = !me || me.admin || me.areas.some((entry) => String(entry.id) === wanted);
  // Erst mit den eigenen Bereichen wählen, sonst bliebe ein alter Wert kurz stehen
  const area = !me || me.legacy ? "" : known ? wanted : "";

  const setArea = (next: string) => {
    setWanted(next);
    try {
      window.localStorage.setItem(storageKey, next);
    } catch {
      // ohne Speicher im Browser gilt die Wahl nur für diese Seite
    }
    const url = new URL(window.location.href);
    if (next) {
      url.searchParams.set("bereich", next);
    } else {
      url.searchParams.delete("bereich");
    }
    window.history.replaceState(window.history.state, "", url);
  };

  return { area, setArea, me };
}

interface PickerProps {
  me: AreaChoices | null;
  area: string;
  onChange: (next: string) => void;
  /** nur Bereiche mit dieser Freigabe (Zabbix außer Berichten: „lesen“) */
  only?: string;
  term?: HelpKey;
  /** Zusatz zum Hinweis bei einem fremden Bereich */
  foreignNote?: string;
}

function choices(me: AreaChoices | null, only?: string) {
  if (!me || me.legacy) {
    return null;
  }
  const usable = me.areas.filter((entry) => !only || entry.role === only);
  const own = usable.filter((entry) => entry.own);
  const foreign = usable.filter((entry) => !entry.own);
  if (!me.admin && own.length <= 1 && foreign.length === 0) {
    return null;
  }
  return { own, foreign, admin: me.admin };
}

/** Auswahl „Bereich“ als Feld einer Filterleiste; ohne Bereiche oder mit nur einem eigenen
    Bereich unsichtbar. */
export function AreaSelect({ me, area, onChange, only, term = "monitoring.bereich" }: PickerProps) {
  const id = useId();
  const list = choices(me, only);
  if (!list) {
    return null;
  }
  return (
    <div className="filter-field mon-area-field no-print">
      <span className="field-info-head">
        <label htmlFor={id}>Bereich</label>
        <InfoTip term={term} />
      </span>
      <select id={id} value={area} onChange={(event) => onChange(event.target.value)}>
        <option value="">{list.admin ? "Alle Bereiche" : "Alle meine Bereiche"}</option>
        {list.own.length > 0 && (
          <optgroup label={list.admin ? "Bereiche" : "Meine Bereiche"}>
            {list.own.map((entry) => (
              <option key={entry.id} value={String(entry.id)}>
                {entry.name}
              </option>
            ))}
          </optgroup>
        )}
        {list.foreign.length > 0 && (
          <optgroup label="Andere Bereiche (nur lesen)">
            {list.foreign.map((entry) => (
              <option key={entry.id} value={String(entry.id)}>
                {entry.name}
              </option>
            ))}
          </optgroup>
        )}
      </select>
    </div>
  );
}

/** Hinweis, solange ein Bereich eines anderen Teams gewählt ist. */
export function ForeignAreaNote({ me, area, onChange, foreignNote = "" }: PickerProps) {
  const current = me?.areas.find((entry) => String(entry.id) === area);
  if (!current || current.own) {
    return null;
  }
  return (
    <p role="status" className="hint-box mon-area-foreign no-print">
      Du siehst den Bereich <strong>{current.name}</strong> eines anderen Teams, nur lesend.
      {foreignNote && ` ${foreignNote}`}{" "}
      <button
        type="button"
        className="button button-ghost button-dense with-icon"
        onClick={() => onChange("")}
      >
        <Icon name="zurueck" small />
        Zurück zu meinen Bereichen
      </button>
    </p>
  );
}

/** Auswahl mit Hinweis für Seiten ohne eigene Filterleiste: als schlichte Filterzeile. */
export function AreaPicker(props: PickerProps) {
  if (!choices(props.me, props.only)) {
    return <ForeignAreaNote {...props} />;
  }
  return (
    <>
      <div className="filter-bar filter-bar-plain mon-area no-print">
        <div className="filter-row">
          <AreaSelect {...props} />
        </div>
      </div>
      <ForeignAreaNote {...props} />
    </>
  );
}

/**
 * Link „Bereich … pflegen“ unter der Auswahl: nur für Personen ohne Verwaltung, die einen
 * eigenen Bereich pflegen dürfen (NetBird: „Bestätigen“, Zabbix: „Pflegen“). Bevorzugt den
 * gewählten Bereich.
 */
export function AreaScopeLink({
  me,
  area,
  to,
  can,
  what,
}: {
  me: AreaChoices | null;
  area: string;
  /** Pfad der Pflege-Seite */
  to: string;
  can: (choice: AreaChoice) => boolean;
  /** z. B. „Gruppen und Präfixe, die du bestätigst“ */
  what: string;
}) {
  const mine = me?.admin ? [] : (me?.areas ?? []).filter((entry) => entry.own && can(entry));
  const target = mine.find((entry) => String(entry.id) === area) ?? mine[0];
  if (!target) {
    return null;
  }
  return (
    <p className="small mon-area-scope-link no-print">
      <Link to={`${to}?bereich=${target.id}`}>Bereich „{target.name}“ pflegen</Link> – {what}.
    </p>
  );
}
