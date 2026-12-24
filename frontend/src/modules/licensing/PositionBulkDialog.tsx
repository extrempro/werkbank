import { useState, type FormEvent } from "react";
import { FormDialog } from "../../components/FormDialog";
import {
  deviceProblems,
  DevicesError,
  devicesPart,
  PersonDevices,
  useLeavingDevices,
} from "../inventory/PersonDevices";
import {
  PACKAGE_KIND_LABELS,
  type Department,
  type Package,
  type PositionBulk,
  type PositionBulkField,
} from "./api";

/** Felder, die einen Wert brauchen; die übrigen leeren mit leerem Wert. */
const NEEDS_VALUE: readonly string[] = ["package_add", "package_remove", "outside_list"];

/** Ein Feld für mehrere Stellen setzen, im Dialog; danach kommt die Vorschau vom Server. */
export function PositionBulkDialog({
  ids,
  departments,
  packages,
  busy,
  error,
  onPreview,
  onClose,
}: {
  ids: number[];
  departments: readonly Department[];
  packages: readonly Package[];
  busy: boolean;
  /** Fehler vom Server, steht im Dialog */
  error: string | null;
  onPreview: (body: PositionBulk) => void;
  onClose: () => void;
}) {
  const [field, setField] = useState<PositionBulkField | "">("");
  const [value, setValue] = useState("");
  const leaving = useLeavingDevices(field === "person_clear" ? { area: "lizenz", ids } : null);
  const noun = `${ids.length} ${ids.length === 1 ? "Stelle" : "Stellen"}`;
  const ready =
    field !== "" &&
    !busy &&
    leaving.ready &&
    deviceProblems(leaving.places, leaving.choices).length === 0 &&
    !(NEEDS_VALUE.includes(field) && value === "");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (ready) {
      onPreview({
        ids,
        action: "setzen",
        field,
        value,
        ...devicesPart(leaving.places, leaving.choices),
      });
    }
  };
  return (
    <FormDialog
      narrow
      title={`${noun} bearbeiten`}
      sub="Ein Feld auf einmal. Vor dem Speichern siehst du, was sich ändert."
      dirty={field !== ""}
      busy={busy}
      error={error}
      onSubmit={submit}
      onClose={onClose}
      actions={
        <button type="submit" className="button button-primary" disabled={!ready}>
          Vorschau und bestätigen
        </button>
      }
    >
      <label className="filter-field">
        Feld
        <select
          value={field}
          onChange={(event) => {
            setField(event.target.value as PositionBulkField | "");
            setValue("");
          }}
        >
          <option value="">bitte wählen</option>
          <option value="package_add">Paket hinzufügen</option>
          <option value="package_remove">Paket entfernen</option>
          <option value="package_clear">Keine Lizenz</option>
          <option value="department_id">Abteilung</option>
          <option value="group_label">Gruppe</option>
          <option value="staff_group">Beschäftigungsgruppe</option>
          <option value="person_clear">Person entfernen</option>
          <option value="outside_list">Personalliste</option>
        </select>
      </label>
      {field === "package_add" || field === "package_remove" ? (
        <label className="filter-field">
          Welches Paket
          <select value={value} onChange={(event) => setValue(event.target.value)}>
            <option value="">bitte wählen</option>
            {packages.map((pack) => (
              <option key={pack.id} value={pack.id}>
                {pack.name} ({PACKAGE_KIND_LABELS[pack.kind]})
              </option>
            ))}
          </select>
        </label>
      ) : field === "outside_list" ? (
        <label className="filter-field">
          Neuer Wert
          <select value={value} onChange={(event) => setValue(event.target.value)}>
            <option value="">bitte wählen</option>
            <option value="ja">nicht in der Liste erwartet</option>
            <option value="nein">in der Liste erwartet</option>
          </select>
        </label>
      ) : field === "department_id" ? (
        <label className="filter-field">
          Welche Abteilung
          <select value={value} onChange={(event) => setValue(event.target.value)}>
            <option value="">keine Abteilung</option>
            {departments.map((dept) => (
              <option key={dept.id} value={dept.id}>
                {dept.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        field &&
        field !== "package_clear" &&
        field !== "person_clear" && (
          <label className="filter-field">
            Neuer Wert
            <input
              value={value}
              maxLength={field === "group_label" ? 40 : 120}
              placeholder="leer lassen zum Leeren"
              onChange={(event) => setValue(event.target.value)}
            />
          </label>
        )
      )}
      {field === "person_clear" && (
        <PersonDevices
          places={leaving.places}
          choices={leaving.choices}
          onChange={leaving.setChoices}
          leaving={leaving.places.map((place) => place.id)}
          disabled={busy}
        />
      )}
      <DevicesError error={leaving.error} reload={leaving.reload} />
      <p className="form-effect">
        <strong>Wirkt auf:</strong> Lizenzplanung und IT-Bestand. In Entra ändert sich nichts.
      </p>
    </FormDialog>
  );
}
