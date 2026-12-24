/**
 * Abgleich mit der Personalliste, Schritt 4: Stellen, die nicht in der Liste stehen.
 *
 * Vorgabe „lassen“; je Stelle oder für alle angezeigten wählbar: Person entfernen (die Stelle
 * wird frei), löschen (nur ohne Hardware, Arbeitsplatz, Ausgabe und Pakete) oder „nicht in der
 * Liste erwartet“ (z. B. Funktionskonten, Externe). Vermutliche Dubletten tragen einen Hinweis:
 * die führt man besser unter „Zusammenführung prüfen“ zusammen.
 */
import { useState } from "react";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { PersonDevices, type DeviceChoices } from "./PersonDevices";
import { leavingPlaces, type ExtraAction, type ExtraRef } from "./staffImportApi";

const STEP = 50;

type Kind = "alle" | ExtraRef["kind"];

const KIND_LABELS: Record<ExtraRef["kind"], string> = {
  konto: "mit Konto",
  name: "Name ohne Konto",
  frei: "frei",
};

export const EXTRA_LABELS: Record<ExtraAction, string> = {
  lassen: "Lassen",
  frei: "Person entfernen",
  loeschen: "Stelle löschen",
  erwartet: "Nicht in der Liste erwartet",
};

function person(item: ExtraRef): string {
  if (item.kind === "frei") {
    return "frei";
  }
  return item.kind === "name" ? `${item.person_name} (ohne Konto)` : item.person_name;
}

function attached(item: ExtraRef): string {
  const parts = [
    item.hardware ? `${item.hardware} ${item.hardware === 1 ? "Gerät" : "Geräte"}` : "",
    item.workplaces
      ? `${item.workplaces} ${item.workplaces === 1 ? "Arbeitsplatz" : "Arbeitsplätze"}`
      : "",
    item.packages ? `${item.packages} ${item.packages === 1 ? "Paket" : "Pakete"}` : "",
  ].filter(Boolean);
  return parts.join(", ") || "nichts";
}

/** Welche Entscheidungen zu einer Stelle passen. */
function options(item: ExtraRef): ExtraAction[] {
  const result: ExtraAction[] = ["lassen"];
  if (item.kind !== "frei") {
    result.push("frei");
  }
  if (!item.blocker) {
    result.push("loeschen");
  }
  result.push("erwartet");
  return result;
}

export function StaffImportExtras({
  extra,
  expected,
  reviewsOpen,
  mergePath,
  choices,
  busy,
  onChange,
  deviceChoices,
  onDevices,
}: {
  extra: ExtraRef[];
  expected: number;
  reviewsOpen: number;
  mergePath: string;
  choices: Record<number, ExtraAction>;
  busy: boolean;
  onChange: (next: Record<number, ExtraAction>) => void;
  deviceChoices: DeviceChoices;
  onDevices: (next: DeviceChoices) => void;
}) {
  const [kind, setKind] = useState<Kind>("alle");
  const [dept, setDept] = useState("");
  const [bulk, setBulk] = useState<ExtraAction | "">("");
  const departments = [...new Set(extra.map((item) => item.department))].sort((a, b) =>
    a.localeCompare(b, "de"),
  );
  const shown = extra.filter(
    (item) => (kind === "alle" || item.kind === kind) && (dept === "" || item.department === dept),
  );
  const paging = useShowMore(STEP, `${kind}|${dept}`);
  const twins = extra.filter((item) => item.duplicate_of.length > 0).length;
  const decided = Object.values(choices).filter((action) => action !== "lassen").length;

  const setOne = (id: number, action: ExtraAction) => {
    const next = { ...choices };
    if (action === "lassen") {
      delete next[id];
    } else {
      next[id] = action;
    }
    onChange(next);
  };

  const applyBulk = () => {
    if (!bulk) {
      return;
    }
    const next = { ...choices };
    for (const item of shown) {
      if (bulk === "lassen") {
        delete next[item.id];
      } else if (options(item).includes(bulk)) {
        next[item.id] = bulk;
      }
    }
    onChange(next);
    setBulk("");
  };

  return (
    <section aria-labelledby="bs-import-extra" className="bs-import-extra">
      <h3 id="bs-import-extra">
        Nicht in der Personalliste ({extra.length}) <InfoTip term="stellenplan.nicht_in_liste" />
      </h3>
      <p className="small">
        Diese Stellen kommen in der Liste nicht vor. Ohne Entscheidung bleiben sie, wie sie sind.
        {expected > 0 &&
          ` ${expected} ${expected === 1 ? "Stelle steht" : "Stellen stehen"} absichtlich nicht in der Liste und ${expected === 1 ? "fehlt" : "fehlen"} hier.`}
      </p>
      {reviewsOpen > 0 && (
        <p className="hint-box hint-warn">
          {reviewsOpen} {reviewsOpen === 1 ? "Vorgang ist" : "Vorgänge sind"} unter{" "}
          <Link to={mergePath}>Zusammenführung prüfen</Link> offen. Führ doppelte Stellen zuerst
          dort zusammen; dabei wandern Geräte, Arbeitsplätze und Pakete mit.
        </p>
      )}
      {twins > 0 && (
        <p className="small">
          {twins} {twins === 1 ? "Stelle ist" : "Stellen sind"} vermutlich doppelt (Hinweis in der
          Zeile). Löschen oder leeren trifft dann womöglich die falsche Hälfte.
        </p>
      )}
      {extra.length > 0 && (
        <div className="bs-import-extra-tools">
          <label className="filter-field">
            Art
            <select value={kind} onChange={(event) => setKind(event.target.value as Kind)}>
              <option value="alle">alle</option>
              {(Object.keys(KIND_LABELS) as ExtraRef["kind"][]).map((key) => (
                <option key={key} value={key}>
                  {KIND_LABELS[key]}
                </option>
              ))}
            </select>
          </label>
          <label className="filter-field">
            Abteilung
            <select value={dept} onChange={(event) => setDept(event.target.value)}>
              <option value="">alle</option>
              {departments.map((name) => (
                <option key={name} value={name}>
                  {name || "ohne Abteilung"}
                </option>
              ))}
            </select>
          </label>
          <label className="filter-field">
            Für alle {shown.length} angezeigten
            <select
              value={bulk}
              disabled={busy || shown.length === 0}
              onChange={(event) => setBulk(event.target.value as ExtraAction | "")}
            >
              <option value="">wählen …</option>
              {(Object.keys(EXTRA_LABELS) as ExtraAction[]).map((key) => (
                <option key={key} value={key}>
                  {EXTRA_LABELS[key]}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="button button-secondary"
            disabled={busy || !bulk}
            onClick={applyBulk}
          >
            Setzen
          </button>
          {decided > 0 && (
            <p className="small" role="status">
              {decided} {decided === 1 ? "Entscheidung" : "Entscheidungen"} gesetzt.
            </p>
          )}
        </div>
      )}
      {extra.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Stelle</th>
                <th scope="col">Person</th>
                <th scope="col">Hängt daran</th>
                <th scope="col">Entscheidung</th>
              </tr>
            </thead>
            <tbody>
              {shown.slice(0, paging.limit).map((item) => (
                <tr key={item.id}>
                  <td>
                    {item.number} {item.name}
                    {item.department && <span className="fg-sub">{item.department}</span>}
                  </td>
                  <td>
                    {person(item)}
                    {item.duplicate_of.length > 0 && (
                      <span className="fg-sub bs-import-twin">
                        Vermutlich doppelt zu {item.duplicate_of.join(", ")}
                      </span>
                    )}
                  </td>
                  <td>
                    {attached(item)}
                    {item.blocker && (
                      <span className="fg-sub">Löschen nicht möglich: {item.blocker}</span>
                    )}
                  </td>
                  <td>
                    <select
                      aria-label={`Entscheidung für ${item.number}`}
                      value={choices[item.id] ?? "lassen"}
                      disabled={busy}
                      onChange={(event) => setOne(item.id, event.target.value as ExtraAction)}
                    >
                      {options(item).map((action) => (
                        <option key={action} value={action}>
                          {EXTRA_LABELS[action]}
                        </option>
                      ))}
                    </select>
                    {choices[item.id] === "frei" && (
                      <PersonDevices
                        places={leavingPlaces([item])}
                        choices={deviceChoices}
                        onChange={onDevices}
                        disabled={busy}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ShowMore
        shown={Math.min(paging.limit, shown.length)}
        total={shown.length}
        onMore={paging.more}
        onAll={paging.all}
      />
    </section>
  );
}
