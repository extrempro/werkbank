import { useState } from "react";
import { BULK_CLEAR, bulkValueOf, type BulkDone } from "../../components/Bulk";
import { Field } from "../../components/Field";
import { BulkDialog } from "../../components/BulkDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import { LeavingSoftware } from "../inventory/LeavingSoftware";
import {
  deviceProblems,
  DevicesError,
  devicesPart,
  PersonDevices,
  useLeavingDevices,
  type DeviceSource,
} from "../inventory/PersonDevices";
import {
  applyPositionBulk,
  PACKAGE_KIND_LABELS,
  previewPositionBulk,
  type Department,
  type Package,
  type PositionBulk,
  type PositionBulkField,
} from "./api";

/** Felder, die einen Wert brauchen; die übrigen leeren mit leerem Wert. */
const NEEDS_VALUE: readonly string[] = [
  "package_add",
  "package_remove",
  "outside_list",
  "department_id",
];

/** Ein Feld für mehrere Stellen setzen, in einem Fenster mit der Vorschau vom Server. */
export function PositionBulkDialog({
  ids,
  departments,
  packages,
  onClose,
  onDone,
  onMessage,
  onExport,
}: {
  ids: number[];
  departments: readonly Department[];
  packages: readonly Package[];
  onClose: () => void;
  onDone: (done: BulkDone) => void;
  onMessage: (message: FeedbackMessage) => void;
  onExport: () => void;
}) {
  const [field, setField] = useState<PositionBulkField | "">("");
  const [value, setValue] = useState("");
  const left: DeviceSource | null = field === "person_clear" ? { area: "lizenz", ids } : null;
  const leaving = useLeavingDevices(left);
  const noun = (count: number) => (count === 1 ? "1 Stelle" : `${count} Stellen`);
  const body: PositionBulk | null =
    field === "" ||
    deviceProblems(leaving.places, leaving.choices).length > 0 ||
    (NEEDS_VALUE.includes(field) && value === "")
      ? null
      : {
          ids,
          action: "setzen",
          field,
          value: bulkValueOf(value),
          ...devicesPart(leaving.places, leaving.choices),
        };
  return (
    <BulkDialog<PositionBulk>
      title={`${noun(ids.length)} bearbeiten`}
      sub="Ein Feld auf einmal."
      dirty={field !== ""}
      body={body}
      ready={leaving.ready}
      preview={previewPositionBulk}
      apply={applyPositionBulk}
      noun={noun}
      action="{n} ändern"
      verb="geändert"
      onClose={onClose}
      onDone={onDone}
      onMessage={onMessage}
      onExport={onExport}
      failText="Die Stellen ließen sich nicht ändern."
    >
      <Field label="Feld">
        {(control) => (
          <select
            {...control}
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
        )}
      </Field>
      {field === "package_add" || field === "package_remove" ? (
        <Field label="Welches Paket">
          {(control) => (
            <select {...control} value={value} onChange={(event) => setValue(event.target.value)}>
              <option value="">bitte wählen</option>
              {packages.map((pack) => (
                <option key={pack.id} value={pack.id}>
                  {pack.name} ({PACKAGE_KIND_LABELS[pack.kind]})
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : field === "outside_list" ? (
        <Field label="Neuer Wert">
          {(control) => (
            <select {...control} value={value} onChange={(event) => setValue(event.target.value)}>
              <option value="">bitte wählen</option>
              <option value="ja">nicht in der Liste erwartet</option>
              <option value="nein">in der Liste erwartet</option>
            </select>
          )}
        </Field>
      ) : field === "department_id" ? (
        <Field label="Welche Abteilung">
          {(control) => (
            <select {...control} value={value} onChange={(event) => setValue(event.target.value)}>
              <option value="">bitte wählen</option>
              <option value={BULK_CLEAR}>keine Abteilung</option>
              {departments.map((dept) => (
                <option key={dept.id} value={dept.id}>
                  {dept.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : (
        field &&
        field !== "package_clear" &&
        field !== "person_clear" && (
          <Field label="Neuer Wert">
            {(control) => (
              <input
                {...control}
                value={value}
                maxLength={field === "group_label" ? 40 : 120}
                placeholder="leer lassen zum Leeren"
                onChange={(event) => setValue(event.target.value)}
              />
            )}
          </Field>
        )
      )}
      {field === "person_clear" && (
        <PersonDevices
          places={leaving.places}
          choices={leaving.choices}
          onChange={leaving.setChoices}
          leaving={leaving.places.map((place) => place.id)}
        />
      )}
      <DevicesError error={leaving.error} reload={leaving.reload} />
      <LeavingSoftware source={left} />
      <p className="form-effect">
        <strong>Wirkt auf:</strong> Lizenzplanung und IT-Bestand. In Entra ändert sich nichts.
      </p>
    </BulkDialog>
  );
}
