import { useState, type ReactNode } from "react";
import { errorText } from "../../api";
import { ComboField } from "../../components/ComboField";
import { ErrorSummary, Field, RequiredNote, type Problem } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { useDirty } from "../../components/useDirty";
import { setLeaveGuard } from "../../router";
import type { ChoiceItem } from "../network/subnetsApi";
import {
  updatePort,
  moveDevice,
  searchAddresses,
  searchHardware,
  updateDevice,
  updateInfo,
  updatePorts,
  type Catalog,
  type DeviceDetail,
  type HardwareItem,
  type RacksData,
  type Poe,
  type Port,
  type PortGroup,
} from "./api";
import { HEIGHT_ERROR, KindField, SizeFields } from "./ModelFields";
import { MountFields, mountInput, mountProblems, useFreeUnits, type Mount } from "./MountFields";
import {
  countOf,
  heOf,
  NoteField,
  OwnerFields,
  ownerInput,
  ownerOf,
  ownerProblems,
  TextField,
} from "./parts";
import { portInput, portProblems, PortRows, portRows } from "./PortRows";
import { heText } from "./layout";
import { PoeFields } from "./PoeFields";
import { canHavePoe, groupPoe } from "./poe";

/** Prüfen, speichern, Fehler zeigen: gleich für alle Fenster zu einem Gerät */
export function useSave(onSaved: () => void) {
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = (found: Problem[], send: () => Promise<unknown>) => {
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    setBusy(true);
    setFailure(null);
    send().then(
      () => {
        setLeaveGuard(null);
        onSaved();
      },
      (problem: unknown) => {
        setFailure(errorText(problem, "Das ließ sich nicht speichern."));
        setBusy(false);
      },
    );
  };
  return { problems, failure, busy, save };
}

export function EditDialog({
  title,
  narrow = false,
  dirty,
  state,
  onSubmit,
  onCancel,
  extra,
  action = "Änderungen speichern",
  children,
}: {
  title: string;
  narrow?: boolean;
  dirty: boolean;
  state: ReturnType<typeof useSave>;
  onSubmit: () => void;
  onCancel: () => void;
  /** weiterer Knopf neben dem Speichern */
  extra?: ReactNode;
  /** null: nichts zu speichern, nur „Abbrechen“ */
  action?: string | null;
  children: ReactNode;
}) {
  return (
    <FormDialog
      title={title}
      narrow={narrow}
      dirty={dirty}
      busy={state.busy}
      error={state.failure}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      actions={
        <>
          {action !== null && (
            <button type="submit" className="button button-primary" disabled={state.busy}>
              {action}
            </button>
          )}
          {extra}
        </>
      }
    >
      <ErrorSummary problems={state.problems} />
      {children}
    </FormDialog>
  );
}

/** Anschlüsse, an denen ein Kabel steckt */
export const pluggedPorts = (detail: DeviceDetail) =>
  detail.ports.flatMap((group) => group.ports).filter((port) => port.connected).length;

interface EditProps {
  detail: DeviceDetail;
  onSaved: () => void;
  onCancel: () => void;
}

/** Name, Art, Größe, Verknüpfung, Bereich und Zuständige. */
export function DeviceForm({
  detail,
  catalog,
  racks,
  onSaved,
  onCancel,
  onDelete,
}: EditProps & { catalog: Catalog; racks: RacksData; onDelete: () => void }) {
  const { device } = detail;
  const [name, setName] = useState(device.name);
  const [kind, setKind] = useState(device.kind);
  const [model, setModel] = useState(device.model);
  const [units, setUnits] = useState(heText(device.units));
  const [half, setHalf] = useState(device.half_depth);
  const [hardware, setHardware] = useState<HardwareItem | null>(
    detail.hardware
      ? { id: detail.hardware.id, label: detail.hardware.label, detail: detail.hardware.serial }
      : null,
  );
  const [serial, setSerial] = useState(detail.serial);
  const [owner, setOwner] = useState(() => ownerOf(device, racks));
  const state = useSave(onSaved);
  const dirty = useDirty([
    name,
    kind,
    model,
    units,
    half,
    hardware?.id ?? "",
    serial,
    JSON.stringify(owner),
  ]);
  const submit = () => {
    const height = heOf(units, 0.5);
    const found: Problem[] = [];
    if (name.trim() === "") {
      found.push({ id: "geraet-name", label: "Name", text: "Gib dem Gerät einen Namen." });
    }
    if (height === undefined) {
      found.push({ id: "modell-hoehe", label: "Höhe", text: HEIGHT_ERROR });
    }
    found.push(...ownerProblems(owner, racks));
    state.save(found, () =>
      updateDevice(device.id, {
        name: name.trim(),
        kind,
        model: model.trim(),
        units: height ?? 0,
        half_depth: half,
        hardware_id: hardware?.id ?? null,
        serial: hardware ? "" : serial.trim(),
        ...ownerInput(owner),
      }),
    );
  };
  return (
    <EditDialog
      title={`${device.name} bearbeiten`}
      dirty={dirty}
      state={state}
      onSubmit={submit}
      onCancel={onCancel}
      extra={
        <button
          type="button"
          className="button button-secondary button-danger"
          disabled={state.busy}
          onClick={onDelete}
        >
          Gerät löschen
        </button>
      }
    >
      <RequiredNote />
      <div className="form-grid">
        <TextField
          label="Name"
          id="geraet-name"
          required
          max={80}
          value={name}
          onChange={setName}
          problems={state.problems}
        />
        <KindField value={kind} catalog={catalog} onChange={setKind} />
        <TextField label="Modell (freiwillig)" max={120} value={model} onChange={setModel} />
        <SizeFields
          units={units}
          half={half}
          problems={state.problems}
          onUnits={setUnits}
          onHalf={setHalf}
        />
      </div>
      <div className="field-wide">
        <ComboField<HardwareItem>
          label="Gerät im IT-Bestand (freiwillig)"
          value={hardware}
          onChange={setHardware}
          search={searchHardware}
          minLength={2}
          placeholder="Hostname, Modell oder Seriennummer …"
          hint="Verknüpft kommen Seriennummer, Garantie und Betriebssystem von dort."
          nothingFound={() => "Kein freies Gerät gefunden."}
        />
      </div>
      {!hardware && (
        <TextField
          label="Seriennummer (freiwillig)"
          wide
          max={80}
          value={serial}
          onChange={setSerial}
        />
      )}
      <OwnerFields owner={owner} rights={racks} problems={state.problems} onChange={setOwner} />
    </EditDialog>
  );
}

/** Einbauen, umsetzen oder ausbauen. */
export function MoveForm({ detail, racks, onSaved, onCancel }: EditProps & { racks: RacksData }) {
  const { device } = detail;
  const { place } = device;
  const [mount, setMount] = useState<Mount>({
    rack: place ? String(place.rack_id) : "",
    unit: place ? heText(place.unit) : null,
    side: place?.side ?? "vorn",
  });
  const cables = pluggedPorts(detail);
  const state = useSave(onSaved);
  const dirty = useDirty([JSON.stringify(mount)]);
  const free = useFreeUnits(mount, racks.racks, device, device.id);
  return (
    <EditDialog
      title={place ? `${device.name} umsetzen` : `${device.name} einbauen`}
      narrow
      dirty={dirty}
      state={state}
      action={place ? "Umsetzen" : "Einbauen"}
      onSubmit={() =>
        state.save(mountProblems(mount, free, true), () =>
          moveDevice(device.id, mountInput(mount, free)),
        )
      }
      onCancel={onCancel}
      extra={
        place && (
          <button
            type="button"
            className="button button-secondary"
            disabled={state.busy}
            onClick={() => state.save([], () => moveDevice(device.id, null))}
          >
            Ausbauen
          </button>
        )
      }
    >
      <p className="small field-wide">
        Das Gerät ist {heText(device.units)} HE hoch, {device.half_depth ? "halbe" : "ganze"} Tiefe.
        {device.linked &&
          (detail.syncs_room
            ? " Im IT-Bestand zieht es in denselben Raum um."
            : " Den Raum im IT-Bestand ändert, wer dort bearbeiten darf.")}
      </p>
      {cables > 0 && (
        <p className="hint-box hint-warn field-wide">
          Hier {cables === 1 ? "steckt 1 Kabel" : `stecken ${cables} Kabel`}. Beim Ausbauen und beim
          Umzug in einen anderen Raum {cables === 1 ? "wird es" : "werden sie"} getrennt.
        </p>
      )}
      <MountFields
        mount={mount}
        racks={racks.racks}
        free={free}
        problems={state.problems}
        onChange={setMount}
      />
    </EditDialog>
  );
}

/** Firmware, Wartung, Verwaltungsadresse, eigene Felder und Notiz. */
export function InfoForm({ detail, onSaved, onCancel }: EditProps) {
  const { device, active } = detail;
  const [firmware, setFirmware] = useState(detail.firmware);
  const [until, setUntil] = useState(device.maintenance_until ?? "");
  const [address, setAddress] = useState<ChoiceItem | null>(
    detail.address
      ? { id: detail.address.id, label: detail.address.address, detail: detail.address.name }
      : null,
  );
  const [fields, setFields] = useState<Record<string, string>>(() =>
    Object.fromEntries(detail.fields.map((field) => [field.id, field.value])),
  );
  const [note, setNote] = useState(detail.note);
  const state = useSave(onSaved);
  const dirty = useDirty([firmware, until, address?.id ?? "", JSON.stringify(fields), note]);
  return (
    <EditDialog
      title={`Geräteinfos von ${device.name}`}
      dirty={dirty}
      state={state}
      onSubmit={() =>
        state.save([], () =>
          updateInfo(device.id, {
            firmware: firmware.trim(),
            maintenance_until: until || null,
            host_id: address?.id ?? null,
            fields,
            note,
          }),
        )
      }
      onCancel={onCancel}
    >
      {(active || detail.fields.length > 0) && (
        <div className="form-grid">
          {active && (
            <>
              <TextField
                label="Firmware (freiwillig)"
                hint="Die Werkbank merkt sich, wann du sie eingetragen hast."
                max={80}
                value={firmware}
                onChange={setFirmware}
              />
              <Field label="Wartung bis (freiwillig)">
                {(control) => (
                  <input
                    {...control}
                    type="date"
                    value={until}
                    onChange={(event) => setUntil(event.target.value)}
                  />
                )}
              </Field>
            </>
          )}
          {detail.fields.map((field) => (
            <Field key={field.id} label={`${field.name} (freiwillig)`}>
              {(control) => (
                <input
                  {...control}
                  type={field.type === "datum" ? "date" : "text"}
                  value={fields[field.id] ?? ""}
                  maxLength={200}
                  autoComplete="off"
                  onChange={(event) => setFields({ ...fields, [field.id]: event.target.value })}
                />
              )}
            </Field>
          ))}
        </div>
      )}
      {active && detail.can_see_addresses && (
        <div className="field-wide">
          <ComboField<ChoiceItem>
            label="Verwaltungsadresse (freiwillig)"
            value={address}
            onChange={setAddress}
            search={searchAddresses}
            minLength={2}
            placeholder="Adresse oder Name …"
            hint="Zur Wahl stehen die Adressen, die unter „IP-Adressen“ vergeben sind."
            nothingFound={() => "Keine vergebene Adresse gefunden."}
          />
        </div>
      )}
      <NoteField value={note} max={4000} onChange={setNote} />
    </EditDialog>
  );
}

/** Anschlüsse des Geräts; was wegfällt, verliert seine Beschriftung. */
export function PortsForm({ detail, onSaved, onCancel }: EditProps) {
  const { device } = detail;
  const [rows, setRows] = useState(() =>
    portRows(
      detail.ports.map((group) => ({
        ...group,
        count: group.ports.length,
        poe: groupPoe(group.ports),
      })),
    ),
  );
  const state = useSave(onSaved);
  const dirty = useDirty([JSON.stringify(rows)]);
  const gone = detail.ports.flatMap((group) => {
    const row = rows.find((entry) => entry.id === group.id);
    const keep = row ? (countOf(row.count, 99) ?? group.ports.length) : 0;
    return group.ports.filter((port) => port.number > keep);
  });
  const lost = gone.filter((port) => port.label !== "").length;
  const cables = gone.filter((port) => port.connected).length;
  return (
    <EditDialog
      title={`Anschlüsse von ${device.name}`}
      dirty={dirty}
      state={state}
      onSubmit={() =>
        state.save(portProblems(rows, device.kind), () =>
          updatePorts(device.id, portInput(rows, device.kind)),
        )
      }
      onCancel={onCancel}
    >
      <PortRows rows={rows} deviceKind={device.kind} problems={state.problems} onChange={setRows} />
      {lost > 0 && (
        <p className="hint-box hint-warn field-wide" role="status">
          {lost === 1
            ? "Ein beschrifteter Anschluss fällt damit weg."
            : `${lost} beschriftete Anschlüsse fallen damit weg.`}
        </p>
      )}
      {cables > 0 && (
        <p className="hint-box hint-warn field-wide" role="status">
          {cables === 1 ? "1 Kabel wird" : `${cables} Kabel werden`} damit getrennt.
        </p>
      )}
    </EditDialog>
  );
}

/** Beschriftung und PoE eines Anschlusses. */
export function LabelForm({
  port,
  group,
  deviceKind,
  onSaved,
  onCancel,
}: {
  port: Port;
  group: PortGroup;
  deviceKind: string;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState(port.label);
  const [poe, setPoe] = useState<Poe>(port.poe);
  const [standard, setStandard] = useState(port.poe_standard);
  const state = useSave(onSaved);
  const dirty = useDirty([label, poe, standard]);
  return (
    <EditDialog
      title={`${group.kind_text} ${port.name}`}
      narrow
      dirty={dirty}
      state={state}
      action="Speichern"
      onSubmit={() =>
        state.save([], () =>
          updatePort(port.id, { label: label.trim(), poe, poe_standard: standard }),
        )
      }
      onCancel={onCancel}
    >
      <TextField
        label="Beschriftung (freiwillig)"
        wide
        hint="Wofür der Anschluss da ist, z. B. „Uplink“."
        max={80}
        value={label}
        onChange={setLabel}
      />
      {canHavePoe(group.kind) && (
        <div className="form-grid">
          <PoeFields
            role={poe}
            standard={standard}
            deviceKind={deviceKind}
            info
            onChange={(values) => {
              if (values.role !== undefined && values.role !== "gemischt") {
                setPoe(values.role);
              }
              setStandard(values.standard ?? standard);
            }}
          />
        </div>
      )}
    </EditDialog>
  );
}
