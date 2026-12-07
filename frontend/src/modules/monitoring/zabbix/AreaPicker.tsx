import { useEffect, useState } from "react";
import { Field } from "../../../components/Field";
import { InfoTip } from "../../../components/InfoTip";
import { fetchMyAreas, type MyAreas } from "./api";

/* Monitoring-Bereiche (spec.md 8b, „Monitoring-Bereiche“): Auswahl oben in Übersicht, Hosts, Wartungen und Berichten.
   Die Wahl steht in der Adresse (`?bereich=`) und wird im Browser gemerkt. */

const STORAGE_KEY = "werkbank.zabbix.bereich";

function stored(): string {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function initialArea(): string {
  const fromAddress = new URLSearchParams(window.location.search).get("bereich");
  const value = fromAddress ?? stored();
  return /^\d{1,9}$/.test(value) ? value : "";
}

/** Gewählter Bereich ("" = alle eigenen) und die eigenen Bereiche. */
export function useMonitoringArea(): {
  area: string;
  setArea: (next: string) => void;
  me: MyAreas | null;
} {
  const [me, setMe] = useState<MyAreas | null>(null);
  const [wanted, setWanted] = useState(initialArea);

  useEffect(() => {
    let active = true;
    const legacy: MyAreas = { legacy: true, admin: false, others: false, areas: [] };
    fetchMyAreas().then(
      // Unerwartete Antwort: wie ohne Bereiche, der Server filtert ohnehin selbst
      (result) => active && setMe(Array.isArray(result?.areas) ? result : legacy),
      () => active && setMe(legacy),
    );
    return () => {
      active = false;
    };
  }, []);

  // Ein gemerkter Bereich, der nicht (mehr) freigegeben ist, zählt nicht
  const known = !me || me.admin || me.areas.some((entry) => String(entry.id) === wanted);
  // Erst mit den eigenen Bereichen wählen, sonst bliebe ein alter Wert kurz stehen
  const area = !me || me.legacy ? "" : known ? wanted : "";

  const setArea = (next: string) => {
    setWanted(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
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
}: {
  me: MyAreas | null;
  area: string;
  onChange: (next: string) => void;
  /** nur Bereiche mit dieser Freigabe (Seiten außer Berichten: „lesen“) */
  only?: "lesen";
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
    <div className="zbx-area no-print">
      <Field label="Bereich" info={<InfoTip term="monitoring.bereich" />}>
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
        <p role="status" className="hint-box zbx-area-foreign">
          Du siehst den Bereich <strong>{current.name}</strong> eines anderen Teams, nur lesend.{" "}
          <button type="button" className="button-link" onClick={() => onChange("")}>
            Zurück zu meinen Bereichen
          </button>
        </p>
      )}
    </div>
  );
}
