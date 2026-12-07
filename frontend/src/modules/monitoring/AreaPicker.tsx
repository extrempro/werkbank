import { useEffect, useState } from "react";
import { Field } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import type { HelpKey } from "../../help/terms";

/* Bereiche im IT-Monitoring (spec.md 8b): Auswahl oben auf den Seiten von Zabbix und NetBird.
   Die Wahl steht in der Adresse (`?bereich=`) und wird je Quelle im Browser gemerkt. */

export interface AreaChoice {
  id: number;
  name: string;
  role: string;
  /** false: Bereich eines anderen Teams (andere Bereiche einsehen) */
  own: boolean;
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

/** Auswahl der Bereiche; ohne Bereiche oder mit nur einem eigenen Bereich unsichtbar. */
export function AreaPicker({
  me,
  area,
  onChange,
  only,
  term = "monitoring.bereich",
  foreignNote = "",
}: {
  me: AreaChoices | null;
  area: string;
  onChange: (next: string) => void;
  /** nur Bereiche mit dieser Freigabe (Zabbix außer Berichten: „lesen“) */
  only?: string;
  term?: HelpKey;
  /** Zusatz zum Hinweis bei einem fremden Bereich */
  foreignNote?: string;
}) {
  if (!me || me.legacy) {
    return null;
  }
  const usable = me.areas.filter((entry) => !only || entry.role === only);
  const own = usable.filter((entry) => entry.own);
  const foreign = usable.filter((entry) => !entry.own);
  const current = me.areas.find((entry) => String(entry.id) === area);
  if (!me.admin && own.length <= 1 && foreign.length === 0) {
    return null;
  }
  return (
    <div className="mon-area no-print">
      <Field label="Bereich" info={<InfoTip term={term} />}>
        {(control) => (
          <select {...control} value={area} onChange={(event) => onChange(event.target.value)}>
            <option value="">{me.admin ? "Alle Bereiche" : "Alle meine Bereiche"}</option>
            {own.length > 0 && (
              <optgroup label={me.admin ? "Bereiche" : "Meine Bereiche"}>
                {own.map((entry) => (
                  <option key={entry.id} value={String(entry.id)}>
                    {entry.name}
                  </option>
                ))}
              </optgroup>
            )}
            {foreign.length > 0 && (
              <optgroup label="Andere Bereiche (nur lesen)">
                {foreign.map((entry) => (
                  <option key={entry.id} value={String(entry.id)}>
                    {entry.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        )}
      </Field>
      {current && !current.own && (
        <p role="status" className="hint-box mon-area-foreign">
          Du siehst den Bereich <strong>{current.name}</strong> eines anderen Teams, nur lesend.
          {foreignNote && ` ${foreignNote}`}{" "}
          <button type="button" className="button-link" onClick={() => onChange("")}>
            Zurück zu meinen Bereichen
          </button>
        </p>
      )}
    </div>
  );
}
