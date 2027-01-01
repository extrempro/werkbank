/** Nachfolge an einer besetzten Stelle: Übergabezeit zu zweit und der Wechsel danach. */
import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { ErrorSummary, Field, problemFor, RequiredNote } from "../../components/Field";
import type { Problem } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { InfoTip } from "../../components/InfoTip";
import { ListChoice } from "../../components/ListChoice";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { fetchPosition, formatDate, today, type Position } from "./api";
import {
  successionText,
  takeOver,
  type Entry,
  type OccupiedPosition,
  type Succession,
} from "./entriesApi";
import { LeavingSoftware } from "./LeavingSoftware";
import {
  deviceProblems,
  DevicesError,
  PersonDevices,
  toDeviceChoices,
  useLeavingDevices,
  type DeviceSource,
} from "./PersonDevices";
import { useSave } from "./useSave";

/** Letzter Tag der bisherigen Person, mit dem, was er für die Übergabe heißt. */
export function LeaveField({
  holder,
  value,
  firstDay,
  onChange,
  error,
}: {
  holder: string;
  value: string;
  firstDay: string;
  onChange: (day: string) => void;
  error: string | null;
}) {
  return (
    <>
      <Field
        label={`Letzter Tag von ${holder}`}
        id="eintritt-letzter-tag"
        required
        hint="Lässt sich später ändern."
        error={error}
      >
        {(control) => (
          <input
            {...control}
            type="date"
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
      </Field>
      {value && firstDay && (
        <p className="field-wide hint-box" role="status">
          {successionText(firstDay, value)}.{" "}
          {value >= firstDay
            ? `Die neue Person bekommt eigene Geräte und eine eigene Lizenz. ${holder} bleibt an der Stelle, bis du sie übergibst.`
            : "Dazwischen arbeitet niemand an der Stelle."}
        </p>
      )}
    </>
  );
}

/** Besetzte Stelle wählen und den letzten Tag der bisherigen Person angeben. */
export function OccupiedFields({
  positions,
  positionId,
  onPosition,
  leave,
  onLeave,
  firstDay,
  problems,
}: {
  positions: readonly OccupiedPosition[];
  positionId: string;
  onPosition: (id: string) => void;
  leave: string;
  onLeave: (day: string) => void;
  firstDay: string;
  problems: readonly Problem[];
}) {
  const chosen = positions.find((row) => String(row.id) === positionId);
  if (positions.length === 0) {
    return (
      <p className="field-wide hint-box">Gerade ist keine besetzte Stelle ohne Nachfolge da.</p>
    );
  }
  return (
    <>
      <ListChoice
        label="Besetzte Stelle"
        id="eintritt-stelle"
        required
        unit="Stellen"
        placeholder="Nummer, Bezeichnung, Abteilung oder Person"
        error={problemFor(problems, "eintritt-stelle")}
        options={positions.map((row) => ({
          id: row.id,
          label: `${row.number} ${row.name}`,
          detail: [row.department, row.holder].filter(Boolean).join(" · "),
        }))}
        value={positionId}
        onChange={onPosition}
      />
      {chosen && (
        <LeaveField
          holder={chosen.holder}
          value={leave}
          firstDay={firstDay}
          onChange={onLeave}
          error={problemFor(problems, "eintritt-letzter-tag")}
        />
      )}
    </>
  );
}

/** Zeile unter der Stelle im Eintritt. */
export function SuccessionNote({
  firstDay,
  succession,
}: {
  firstDay: string;
  succession: Succession;
}) {
  return (
    <span className="fg-sub">
      Nachfolge für <PersonName oid={succession.replaces_oid} name={succession.replaces} />.{" "}
      {succession.taken_over
        ? "Die Stelle ist übergeben."
        : `${successionText(firstDay, succession.leave_on)}.`}
    </span>
  );
}

/** Wer jetzt an der Stelle steht, mit den Geräten; beides kann sich seit dem Anlegen geändert haben. */
function usePosition(id: number | null) {
  const [position, setPosition] = useState<Position | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState(0);
  useEffect(() => {
    if (id === null) {
      return;
    }
    let active = true;
    fetchPosition(id).then(
      (found) => {
        if (active) {
          setPosition(found);
          setError(null);
        }
      },
      (problem: unknown) =>
        active && setError(errorText(problem, "Die Stelle konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [id, run]);
  return { position, error, reload: () => setRun((value) => value + 1) };
}

/** Wer dort steht, genau wie der Server es nennt (leer: frei). */
function holderOf({ person, person_text: text }: Position): string {
  return person ? person.name || person.upn || "Person ohne Namen" : (text ?? "").trim();
}

/** „Stelle übergeben“: Die neue Person steht danach an der Stelle, die bisherige nicht mehr. */
export function TakeoverDialog({
  entry,
  onSaved,
  onClose,
}: {
  entry: Entry;
  onSaved: (entry: Entry) => void;
  onClose: () => void;
}) {
  const spot = entry.position?.id ?? null;
  const { position, error: loadError, reload } = usePosition(spot);
  const left: DeviceSource | null = position?.person
    ? { area: "bestand", ids: [position.id] }
    : null;
  const leaving = useLeavingDevices(left);
  const [tried, setTried] = useState(false);
  const { busy, error, save } = useSave(onSaved, "Die Stelle konnte nicht übergeben werden.");
  const holder = position ? holderOf(position) : "";
  const devices = (position?.hardware_list ?? []).filter((row) => row.status !== "ausgemustert");
  const own = devices.filter((row) => row.owner_oid && row.owner_oid === entry.person_oid);
  // Ohne Konto gibt es keine Rückgabe: Was dort hängt, geht mit der Stelle über
  const passing = position?.person ? [] : devices.filter((row) => !row.owner_oid);
  const leave = entry.succession?.leave_on ?? "";
  const all = deviceProblems(leaving.places, leaving.choices);
  const problems = tried ? all : [];
  const ready = position !== null && (!position.person || leaving.ready);
  return (
    <FormDialog
      title="Stelle übergeben"
      sub={entry.position ? `${entry.position.number} ${entry.position.name}` : entry.name}
      dirty={Object.keys(leaving.choices).length > 0}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (position && ready && all.length === 0) {
          save(
            takeOver(
              entry.id,
              { person_oid: position.person?.oid ?? null, holder },
              toDeviceChoices(leaving.places, leaving.choices),
            ).catch((problem: unknown) => {
              // Vielleicht steht dort inzwischen jemand anderes, oder ein Gerät kam dazu
              reload();
              leaving.reload();
              throw problem;
            }),
          );
        }
      }}
      actions={
        <button type="submit" className="button button-primary" disabled={busy || !ready}>
          Übergeben
        </button>
      }
    >
      {leaving.places.length > 0 && <RequiredNote />}
      <ErrorSummary problems={problems} />
      <DevicesError error={loadError} reload={reload} />
      {!position && !loadError && <Loading />}
      {position && (
        <>
          <p>
            {holder ? (
              <>
                <strong>{entry.name}</strong> steht danach an der Stelle, {holder} nicht mehr.
              </>
            ) : (
              <>
                Die Stelle ist inzwischen frei. <strong>{entry.name}</strong> steht danach dort.
              </>
            )}{" "}
            <InfoTip term="bestand.nachfolge" />
          </p>
          {holder && leave > today() && (
            <p className="hint-box hint-warn">
              Der letzte Tag von {entry.succession?.replaces} ist erst am {formatDate(leave)}.
              Übergibst du jetzt, endet die Übergabezeit heute.
            </p>
          )}
          <div className="form-grid">
            <PersonDevices
              places={leaving.places}
              choices={leaving.choices}
              onChange={leaving.setChoices}
              successor={entry.name}
              problems={problems}
              disabled={busy}
            />
            <LeavingSoftware source={left} />
          </div>
          {position.person && leaving.ready && leaving.places.length === 0 && (
            <p className="small">An der Stelle hängt kein Gerät von {holder}.</p>
          )}
          {passing.length > 0 && (
            <p className="hint-box">
              Diese Geräte bleiben an der Stelle, {entry.name} übernimmt sie:{" "}
              {passing.map((row) => row.name).join(", ")}.
              {holder && ` ${holder} hat kein Konto in Entra, deshalb entsteht keine Rückgabe.`}
            </p>
          )}
          {own.length > 0 && (
            <p className="small">
              Schon ausgegeben an {entry.name}: {own.map((device) => device.name).join(", ")}. Diese
              Geräte bleiben an der Stelle.
            </p>
          )}
        </>
      )}
      <DevicesError error={leaving.error} reload={leaving.reload} />
      <p className="form-effect">
        <strong>Wirkt auf:</strong> IT-Bestand, Zuständigkeiten und Lizenzplanung. In Entra ändert
        sich nichts: Das Konto der bisherigen Person und ihre Gruppen räumt der Austritt auf.
      </p>
    </FormDialog>
  );
}
