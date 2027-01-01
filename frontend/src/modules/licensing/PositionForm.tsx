import { useState, type FormEvent } from "react";
import { errorText } from "../../api";
import {
  CheckChips,
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { INVENTORY_MASTER_PATH, LICENSING_PACKAGES_PATH } from "../../navigation";
import { setLeaveGuard } from "../../router";
import type { Person } from "../inventory/api";
import { LeavingSoftware } from "../inventory/LeavingSoftware";
import {
  deviceProblems,
  DevicesError,
  devicesPart,
  PersonDevices,
  useLeavingDevices,
  type DeviceSource,
} from "../inventory/PersonDevices";
import { PersonPicker } from "../inventory/PersonPicker";
import {
  createPosition,
  searchLicensePeople,
  updatePosition,
  type Department,
  type Package,
  type PositionDetail,
  type PositionUpdate,
} from "./api";
import { PlacesHint } from "./PlacesHint";

function emptyForm(departmentId: number | null): PositionUpdate {
  return {
    title: "",
    department_id: departmentId,
    staff_group: "",
    group_label: "",
    person: null,
    person_text: "",
    package_ids: [],
    note: "",
  };
}

function formOf(position: PositionDetail): PositionUpdate {
  return {
    title: position.title,
    department_id: position.department_id,
    staff_group: position.staff_group,
    group_label: position.group_label,
    person: position.person_oid
      ? { oid: position.person_oid, name: position.person_name, upn: position.person_upn }
      : null,
    person_text: position.person_text,
    package_ids: position.package_ids,
    note: position.note,
    outside_list: position.list_status === "ausserhalb",
  };
}

/** Stelle anlegen oder bearbeiten, im Dialog. */
export function PositionForm({
  detail,
  departments,
  packages,
  defaultDepartment,
  onSaved,
  onCancel,
}: {
  /** null: neue Stelle */
  detail: PositionDetail | null;
  departments: readonly Department[];
  packages: readonly Package[];
  defaultDepartment: number | null;
  onSaved: (saved: PositionDetail, created: boolean) => void;
  onCancel: () => void;
}) {
  const id = detail?.id ?? null;
  const [initial] = useState<PositionUpdate>(() =>
    detail ? formOf(detail) : emptyForm(defaultDepartment),
  );
  const [form, setForm] = useState<PositionUpdate>(initial);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const kindOf = (id: number) => packages.find((pack) => pack.id === id)?.kind;
  const basisOf = (ids: readonly number[]) => ids.find((id) => kindOf(id) === "basis");
  const set = <K extends keyof PositionUpdate>(key: K, value: PositionUpdate[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const before = detail?.person_oid ?? null;
  const left: DeviceSource | null =
    id !== null && before && form.person?.oid !== before ? { area: "lizenz", ids: [id] } : null;
  const leaving = useLeavingDevices(left);
  const person: Person | null = form.person
    ? { oid: form.person.oid, name: form.person.name, upn: form.person.upn }
    : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Problem[] = [];
    if (!form.title.trim()) {
      found.push({ id: "lz-stelle", label: "Stelle", text: "Trag ein, um welche Stelle es geht." });
    }
    found.push(...deviceProblems(leaving.places, leaving.choices));
    setProblems(found);
    if (found.length) {
      return;
    }
    const body: PositionUpdate = {
      ...form,
      title: form.title.trim(),
      staff_group: form.staff_group.trim(),
      group_label: form.group_label.trim(),
      person_text: form.person ? "" : form.person_text.trim(),
      note: form.note.trim(),
      ...devicesPart(leaving.places, leaving.choices),
    };
    setBusy(true);
    setError(null);
    (id === null ? createPosition(body) : updatePosition(id, body)).then(
      (saved) => {
        setLeaveGuard(null);
        onSaved(saved, id === null);
      },
      (problem: unknown) => {
        setBusy(false);
        setError(errorText(problem, "Die Stelle konnte nicht gespeichert werden."));
        leaving.reload();
      },
    );
  };

  const input = (
    key: "title" | "staff_group" | "group_label" | "note",
    label: string,
    fieldId: string,
    max: number,
    extra: { required?: boolean; hint?: string; wide?: boolean } = {},
  ) => (
    <Field
      label={label}
      id={fieldId}
      required={extra.required}
      hint={extra.hint}
      wide={extra.wide}
      error={problemFor(problems, fieldId)}
    >
      {(control) => (
        <input
          {...control}
          type="text"
          value={form[key]}
          maxLength={max}
          onChange={(event) => set(key, event.target.value)}
        />
      )}
    </Field>
  );

  const planned = packages
    .filter((pack) => form.package_ids.includes(pack.id))
    .map((pack) => pack.name);
  const moreCount = (form.note.trim() ? 1 : 0) + (form.outside_list ? 1 : 0);

  return (
    <FormDialog
      title={detail ? `${detail.number} ${detail.title} bearbeiten` : "Stelle anlegen"}
      sub={
        detail
          ? undefined
          : "Die Stelle bekommt eine Nummer aus dem Nummernkreis „Stellen“ und gilt auch im IT-Bestand."
      }
      dirty={JSON.stringify(form) !== JSON.stringify(initial)}
      busy={busy}
      error={error}
      onSubmit={submit}
      onClose={onCancel}
      summary={
        <p>
          Plant: <strong>{planned.join(", ") || "keine Lizenz"}</strong>
        </p>
      }
      actions={
        <button type="submit" className="button button-primary" disabled={busy || !leaving.ready}>
          {detail ? "Änderungen speichern" : "Stelle anlegen"}
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <div className="lz-form-parts">
        <section aria-labelledby="lz-teil-stelle">
          <h3 id="lz-teil-stelle">Stelle</h3>
          {input("title", "Stelle", "lz-stelle", 120, { required: true })}
          <Field
            label="Abteilung"
            id="lz-abteilung"
            hint={
              departments.length === 0 ? (
                <>
                  Abteilungen entstehen beim Abgleich mit der Personalliste oder unter{" "}
                  <Link to={INVENTORY_MASTER_PATH}>Stammdaten</Link> im IT-Bestand.
                </>
              ) : undefined
            }
          >
            {(control) => (
              <select
                {...control}
                value={form.department_id ?? ""}
                onChange={(event) =>
                  set("department_id", event.target.value ? Number(event.target.value) : null)
                }
              >
                <option value="">keine Abteilung</option>
                {departments.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {input("group_label", "Gruppe", "lz-gruppe-text", 40, { hint: "z. B. Gruppe 1" })}
          {input("staff_group", "Beschäftigungsgruppe", "lz-beschaeftigung", 120)}
        </section>
        <section aria-labelledby="lz-teil-person">
          <h3 id="lz-teil-person">Person</h3>
          <PersonPicker
            id="lz-person"
            label="Person auf der Stelle"
            hint="Person aus Entra; leer lassen, wenn die Stelle frei ist."
            find={searchLicensePeople}
            value={person}
            onChange={(next) =>
              set("person", next ? { oid: next.oid, name: next.name, upn: next.upn } : null)
            }
          />
          {form.person?.oid !== before && <PlacesHint person={form.person} positionId={id} />}
          {!form.person && (
            <Field
              label="Name ohne Konto in Entra"
              hint="Nur, wenn die Person kein Konto hat, z. B. weil sie erst anfängt."
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  value={form.person_text}
                  maxLength={200}
                  onChange={(event) => set("person_text", event.target.value)}
                />
              )}
            </Field>
          )}
          <PersonDevices
            places={leaving.places}
            choices={leaving.choices}
            onChange={leaving.setChoices}
            successor={form.person?.name ?? form.person_text.trim()}
            problems={problems}
          />
          <DevicesError error={leaving.error} reload={leaving.reload} />
          <LeavingSoftware source={left} />
        </section>
        <section aria-labelledby="lz-teil-lizenzen">
          <h3 id="lz-teil-lizenzen">Lizenzen</h3>
          <Field
            label="Basispaket"
            info={<InfoTip term="lizenzen.paket" />}
            hint={
              packages.length === 0 ? (
                <>
                  Noch keine Pakete; leg sie unter <Link to={LICENSING_PACKAGES_PATH}>Pakete</Link>{" "}
                  an.
                </>
              ) : undefined
            }
          >
            {(control) => (
              <select
                {...control}
                value={basisOf(form.package_ids) ?? ""}
                onChange={(event) =>
                  set("package_ids", [
                    ...form.package_ids.filter((id) => kindOf(id) !== "basis"),
                    ...(event.target.value ? [Number(event.target.value)] : []),
                  ])
                }
              >
                <option value="">kein Basispaket</option>
                {packages
                  .filter((pack) => pack.kind === "basis")
                  .map((pack) => (
                    <option key={pack.id} value={pack.id}>
                      {pack.name}
                      {pack.sku_name ? ` (${pack.sku_name})` : ""}
                    </option>
                  ))}
              </select>
            )}
          </Field>
          {packages.some((pack) => pack.kind === "zusatz") && (
            <CheckChips
              legend="Zusatzpakete"
              value={form.package_ids.filter((id) => kindOf(id) === "zusatz")}
              options={packages
                .filter((pack) => pack.kind === "zusatz")
                .map((pack) => ({ value: pack.id, label: pack.name }))}
              onChange={(chosen) =>
                set("package_ids", [
                  ...form.package_ids.filter((id) => kindOf(id) !== "zusatz"),
                  ...chosen,
                ])
              }
              hint="Zusätzlich zum Basispaket, z. B. für mehr Sicherheit."
            />
          )}
        </section>
      </div>
      <details className="more" open={Boolean(initial.note || initial.outside_list)}>
        <summary>Weitere Angaben{moreCount > 0 ? ` (${moreCount})` : ""}</summary>
        <div className="settings-form">
          {input("note", "Notiz", "lz-notiz", 500, { wide: true })}
          <fieldset className="seg-field field-wide">
            <legend>
              Personalliste <InfoTip term="stellenplan.nicht_in_liste" />
            </legend>
            <label className="check-label">
              <input
                type="checkbox"
                className="check"
                checked={Boolean(form.outside_list)}
                onChange={(event) => set("outside_list", event.target.checked)}
              />
              <span>
                Steht absichtlich nicht in der Personalliste (z. B. Funktionskonto, Externe)
              </span>
            </label>
          </fieldset>
        </div>
      </details>
      <p className="form-effect">
        <strong>Wirkt auf:</strong> Lizenzplanung und IT-Bestand (Bezeichnung, Abteilung und Person
        gelten in beiden). In Entra ändert sich nichts.
      </p>
    </FormDialog>
  );
}
