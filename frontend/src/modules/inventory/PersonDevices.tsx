/**
 * Personenwechsel an einer Stelle: je Gerät der bisherigen Person eine Entscheidung.
 *
 * Es gibt keine Vorauswahl; ohne Wahl lässt sich nicht speichern (der Server verlangt sie auch).
 * Genutzt überall, wo eine Person ihre Stelle verlässt: Stellen im IT-Bestand und in der
 * Lizenzverwaltung, Mehrfachbearbeitung, Vorgänge und Abgleich mit der Personalliste.
 */
import { useEffect, useState } from "react";
import { errorText, getJson, postJson } from "../../api";
import { Field, problemFor, type Problem } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";

export interface LeavingDevice {
  id: number;
  name: string;
  kind: string;
  inventory_no: string | null;
  /** Nummer der offenen Rückgabe, in der das Gerät schon steht (leer: Entscheidung nötig) */
  return_number: string;
}

export interface PositionDevices {
  id: number;
  number: string;
  name: string;
  person_oid: string;
  person_name: string;
  devices: LeavingDevice[];
  /** Andere Stellen derselben Person */
  others: { id: number; number: string; name: string }[];
}

export interface DeviceChoice {
  hardware_id: number;
  person_oid: string;
  action: "zurueck" | "bleibt" | "mit";
  position_id: number | null;
}

/** Wahl je Gerät: „zurueck“, „bleibt“, „mit“ (neue Stelle) oder „mit:<Stelle>“. */
export type DeviceChoices = Readonly<Record<number, string>>;

/** Wo die Geräte abgefragt werden: Stellen im IT-Bestand oder in der Lizenzverwaltung. */
export type DeviceSource = { area: "bestand" | "lizenz"; ids: readonly number[] };

function fetchDevices(area: DeviceSource["area"], ids: number[]): Promise<PositionDevices[]> {
  if (area === "lizenz") {
    return postJson("/api/licensing/positions/devices", { ids }, { quiet: true });
  }
  return getJson<PositionDevices | null>(`/api/inventory/positions/${ids[0]}/devices`).then(
    (found) => (found ? [found] : []),
  );
}

interface Loaded {
  key: string;
  places: PositionDevices[] | null;
  choices: DeviceChoices;
  error: string | null;
}

const EMPTY: Loaded = { key: "", places: [], choices: {}, error: null };

/** Geräte laden, sobald eine Person ihre Stelle verlässt; `null`: kein Wechsel. */
export function useLeavingDevices(source: DeviceSource | null) {
  const key = source?.ids.length ? `${source.area}|${source.ids.join(",")}` : "";
  const [state, setState] = useState<Loaded>(EMPTY);
  const [run, setRun] = useState(0);
  useEffect(() => {
    if (!key) {
      return;
    }
    const [area, ids] = key.split("|") as [DeviceSource["area"], string];
    let active = true;
    fetchDevices(area, ids.split(",").map(Number)).then(
      (places) =>
        active &&
        // Beim erneuten Laden bleibt stehen, was schon gewählt ist
        setState((current) => ({
          key,
          places,
          choices: current.key === key ? current.choices : {},
          error: null,
        })),
      (problem: unknown) =>
        active &&
        setState({
          key,
          places: null,
          choices: {},
          error: errorText(problem, "Die Geräte der Person ließen sich nicht laden."),
        }),
    );
    return () => {
      active = false;
    };
  }, [key, run]);
  const loaded = key === "" ? EMPTY : state.key === key ? state : null;
  return {
    places: loaded?.places ?? [],
    choices: loaded?.choices ?? {},
    /** Geräte bekannt; vorher lässt sich nicht speichern */
    ready: loaded !== null && loaded.places !== null,
    error: loaded?.error ?? null,
    /** Neu laden, z. B. wenn das Speichern scheitert, weil ein Gerät dazukam */
    reload: () => setRun((value) => value + 1),
    setChoices: (choices: DeviceChoices) => setState((current) => ({ ...current, choices })),
  };
}

/** Meldung, wenn sich die Geräte nicht laden ließen, mit „Erneut versuchen“. */
export function DevicesError({ error, reload }: { error: string | null; reload: () => void }) {
  if (!error) {
    return null;
  }
  return (
    <div role="alert" className="hint-box hint-bad">
      <p>{error}</p>
      <button type="button" className="button button-secondary" onClick={reload}>
        Erneut versuchen
      </button>
    </div>
  );
}

const fieldId = (device: number) => `geraet-wahl-${device}`;

function open(places: readonly PositionDevices[]): LeavingDevice[] {
  return places.flatMap((place) => place.devices.filter((device) => !device.return_number));
}

/** Geräte ohne Entscheidung als Angaben für die Fehlerübersicht der Maske. */
export function deviceProblems(
  places: readonly PositionDevices[],
  choices: DeviceChoices,
): Problem[] {
  return open(places)
    .filter((device) => !choices[device.id])
    .map((device) => ({
      id: fieldId(device.id),
      label: device.name,
      text: "Wähle, was mit diesem Gerät passiert.",
    }));
}

/** Teil der Anfrage mit den Entscheidungen; ohne Geräte leer. */
export function devicesPart(
  places: readonly PositionDevices[],
  choices: DeviceChoices,
): { devices?: DeviceChoice[] } {
  const devices = toDeviceChoices(places, choices);
  return devices.length > 0 ? { devices } : {};
}

export function toDeviceChoices(
  places: readonly PositionDevices[],
  choices: DeviceChoices,
): DeviceChoice[] {
  return places.flatMap((place) =>
    place.devices.flatMap((device): DeviceChoice[] => {
      const value = device.return_number ? "" : choices[device.id];
      if (!value) {
        return [];
      }
      const [action, target] = value.split(":");
      return [
        {
          hardware_id: device.id,
          person_oid: place.person_oid,
          action: action as DeviceChoice["action"],
          position_id: target ? Number(target) : null,
        },
      ];
    }),
  );
}

export function PersonDevices({
  places,
  choices,
  onChange,
  successor = "",
  moving = false,
  leaving = [],
  problems = [],
  disabled = false,
}: {
  places: readonly PositionDevices[];
  choices: DeviceChoices;
  onChange: (next: DeviceChoices) => void;
  /** Name der neuen Person; leer: Die Stelle wird frei */
  successor?: string;
  /** Umsetzen auf eine andere Stelle: Geräte können dorthin mit */
  moving?: boolean;
  /** Stellen, die im selben Vorgang auch frei werden */
  leaving?: readonly number[];
  problems?: readonly Problem[];
  disabled?: boolean;
}) {
  const [all, setAll] = useState("");
  const pending = open(places);
  const [first] = places;
  if (!first) {
    return null;
  }
  const stays = successor ? `bleibt hier, ${successor} übernimmt` : "bleibt an der freien Stelle";
  return (
    <fieldset className="seg-field field-wide person-devices">
      <legend>
        {places.length === 1
          ? `Geräte von ${first.person_name || "der bisherigen Person"}`
          : "Geräte der bisherigen Personen"}{" "}
        <InfoTip term="stellenplan.personenwechsel" />
      </legend>
      {pending.length > 3 && (
        <div className="actions">
          <label className="filter-field">
            Für alle {pending.length} Geräte
            <select
              value={all}
              disabled={disabled}
              onChange={(event) => setAll(event.target.value)}
            >
              <option value="">bitte wählen</option>
              <option value="zurueck">zurückgeben (Rückgabe anlegen)</option>
              <option value="bleibt">{stays}</option>
              {moving && <option value="mit">geht mit zur neuen Stelle</option>}
            </select>
          </label>
          <button
            type="button"
            className="button button-secondary"
            disabled={disabled || !all}
            onClick={() =>
              onChange({
                ...choices,
                ...Object.fromEntries(pending.map((device) => [device.id, all])),
              })
            }
          >
            Setzen
          </button>
        </div>
      )}
      {places.map((place) => (
        <div key={place.id} className="form-stack">
          {places.length > 1 && (
            <p className="small">
              <strong>
                {place.number} {place.name}
              </strong>
              {place.person_name && `, ${place.person_name}`}
            </p>
          )}
          {place.devices.map((device) =>
            device.return_number ? (
              <p key={device.id} className="small">
                {device.name}: steht schon in Rückgabe {device.return_number}.
              </p>
            ) : (
              <Field
                key={device.id}
                id={fieldId(device.id)}
                label={[device.name, device.inventory_no].filter(Boolean).join(" · ")}
                hint={device.kind}
                required
                error={problemFor(problems, fieldId(device.id))}
              >
                {(control) => (
                  <select
                    {...control}
                    value={choices[device.id] ?? ""}
                    disabled={disabled}
                    onChange={(event) => onChange({ ...choices, [device.id]: event.target.value })}
                  >
                    <option value="">bitte wählen</option>
                    <option value="zurueck">zurückgeben (Rückgabe anlegen)</option>
                    <option value="bleibt">{stays}</option>
                    {moving && <option value="mit">geht mit zur neuen Stelle</option>}
                    {place.others
                      .filter((other) => !leaving.includes(other.id))
                      .map((other) => (
                        <option key={other.id} value={`mit:${other.id}`}>
                          geht mit zu {other.number} {other.name}
                        </option>
                      ))}
                  </select>
                )}
              </Field>
            ),
          )}
        </div>
      ))}
    </fieldset>
  );
}
