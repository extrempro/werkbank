import { useMemo, useState, type ReactNode } from "react";
import { errorText } from "../../api";
import { ComboField } from "../../components/ComboField";
import { useConfirm } from "../../components/ConfirmDialog";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { useDirty } from "../../components/useDirty";
import { setLeaveGuard } from "../../router";
import {
  updatePort,
  moveDevice,
  searchHardware,
  updateDevice,
  updateInfo,
  updatePorts,
  type Catalog,
  type Device,
  type DeviceDetail,
  type HardwareItem,
  type RacksData,
  type Poe,
  type Port,
  type PortGroup,
} from "./api";
import {
  HEIGHT_ERROR,
  roleDraft,
  RoleField,
  roleInput,
  roleProblems,
  SizeFields,
} from "./ModelFields";
import {
  countOf,
  heOf,
  DeviceOwnerFields,
  deviceOwnerInput,
  deviceOwnerProblems,
  NoteField,
  ownerOf,
  TextField,
} from "./parts";
import { portInput, portProblems, PortRows, portRows } from "./PortRows";
import { hasNetwork, isActive } from "./activity";
import { KindField } from "./KindField";
import { heText } from "./layout";
import {
  ModelChoice,
  modelChangeInput,
  modelChangeProblems,
  modelOf,
  useModelChange,
  type ModelDraft,
} from "./ModelChoice";
import { whereText } from "./placeText";
import { PoeFields } from "./PoeFields";
import { canHavePoe, groupPoe } from "./poe";
import { hasVlans } from "./portVlans";
import { isOne, lostText } from "./rackReturn";
import { onlyInRack, portsOf, proposedPort, useSeat, type Seat } from "./seat";
import { SeatFields } from "./SeatFields";
import { LockNote } from "./Shared";

/** Prüfen, speichern, Fehler zeigen: gleich für alle Fenster zu einem Gerät */
export function useSave(onSaved: () => void) {
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Das Ergebnis endet nach dem Speichern, auch wenn es scheitert: für den Bestätigungsdialog */
  const save = (found: Problem[], send: () => Promise<unknown>, done = onSaved) => {
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    setBusy(true);
    setFailure(null);
    return send().then(
      () => {
        setLeaveGuard(null);
        done();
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
  closeLabel,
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
  /** statt „Abbrechen“ */
  closeLabel?: string;
  children: ReactNode;
}) {
  return (
    <FormDialog
      title={title}
      narrow={narrow}
      dirty={dirty}
      busy={state.busy}
      error={state.failure}
      closeLabel={closeLabel}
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

/** Kabel an den Anschlüssen; eins zwischen zwei eigenen Anschlüssen (Patchfeld) zählt nur einmal */
export const cableCount = ({ device, ports }: DeviceDetail) => {
  const all = ports.flatMap((group) => group.ports);
  const plugged = all.filter((port) => port.connected);
  const own = plugged.filter((port) => port.connected.startsWith(`${device.name}, `)).length;
  // Am Patchfeld dazu die Leitungen in die Räume, die hinten aufgelegt sind
  return plugged.length - Math.floor(own / 2) + all.filter((port) => port.line).length;
};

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
  const [choice, setChoice] = useState({
    kind: device.kind,
    passive: device.kind === "sonstiges" && !device.active,
  });
  const { kind, passive } = choice;
  const [model, setModel] = useState(() => modelOf(device, catalog));
  const preview = useModelChange(device.id, model.id);
  const [role, setRole] = useState(() => roleDraft(device.role, catalog.roles));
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
    passive,
    JSON.stringify(model),
    JSON.stringify(role),
    units,
    half,
    hardware?.id ?? "",
    serial,
    JSON.stringify(owner),
  ]);
  const template = catalog.models.find((entry) => String(entry.id) === model.id);
  const takesPorts = model.take && preview?.change?.same === false;
  const network = hasNetwork(takesPorts && template ? template.ports : detail.ports);
  const pickModel = (next: ModelDraft) => {
    setModel(next);
    if (next.take || model.take) {
      // Ohne Übernehmen gilt wieder, was am Gerät steht
      const source = next.take
        ? catalog.models.find((entry) => String(entry.id) === next.id)
        : { ...device, passive: device.kind === "sonstiges" && !device.active };
      if (source) {
        setChoice({ kind: source.kind, passive: source.passive });
        setUnits(heText(source.units));
        setHalf(source.half_depth);
      }
    }
  };
  const turnsPassive = device.active && !isActive(catalog.kinds, kind, { passive, network });
  const submit = () => {
    const height = heOf(units, 0.5);
    const found: Problem[] = [];
    if (name.trim() === "") {
      found.push({ id: "geraet-name", label: "Name", text: "Gib dem Gerät einen Namen." });
    }
    if (height === undefined) {
      found.push({ id: "modell-hoehe", label: "Höhe", text: HEIGHT_ERROR });
    }
    found.push(
      ...modelChangeProblems(model, preview),
      ...roleProblems(role, catalog.roles),
      ...deviceOwnerProblems(owner, racks, kind, passive),
    );
    state.save(found, () =>
      updateDevice(device.id, {
        name: name.trim(),
        kind,
        passive,
        ...modelChangeInput(model, preview, device, catalog),
        units: height ?? 0,
        half_depth: half,
        hardware_id: hardware?.id ?? null,
        ...roleInput(role),
        serial: hardware ? "" : serial.trim(),
        ...deviceOwnerInput(owner, kind, passive),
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
          disabled={state.busy || device.locked}
          onClick={onDelete}
        >
          Gerät löschen
        </button>
      }
    >
      {device.locked && (
        <LockNote
          cables={cableCount(detail)}
          text="Löschen darf"
          more="Auch Art und Anschlüsse bleiben so lange, wie sie sind."
        />
      )}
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
      </div>
      <ModelChoice
        detail={detail}
        catalog={catalog}
        draft={model}
        preview={preview}
        size={{ units, half }}
        error={problemFor(state.problems, "geraet-modell")}
        onChange={pickModel}
      />
      <div className="form-grid">
        <KindField value={choice} kinds={catalog.kinds} network={network} onChange={setChoice} />
        <SizeFields
          units={units}
          half={half}
          problems={state.problems}
          onUnits={setUnits}
          onHalf={setHalf}
        />
      </div>
      {turnsPassive && detail.addresses.length > 0 && (
        <p className="hint-box hint-warn field-wide" role="status">
          An dem Gerät hängen noch IP-Adressen. Löse sie zuerst unter „Geräteinfos“, dann kann es
          passiv werden.
        </p>
      )}
      {turnsPassive && (detail.firmware || device.maintenance_until) && (
        <p className="hint-box field-wide" role="status">
          Firmware und Wartung bleiben gespeichert, sind aber nicht mehr zu sehen, solange das Gerät
          passiv ist.
        </p>
      )}
      {kind !== "switch" && detail.ports.some((group) => group.ports.some(hasVlans)) && (
        <p className="hint-box hint-warn field-wide" role="status">
          VLANs gibt es nur an Switches. Die an den Anschlüssen eingetragenen fallen damit weg.
        </p>
      )}
      <RoleField value={role} catalog={catalog} problems={state.problems} onChange={setRole} />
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
      <DeviceOwnerFields
        kind={kind}
        passive={passive}
        current={device}
        owner={owner}
        rights={racks}
        problems={state.problems}
        onChange={setOwner}
      />
    </EditDialog>
  );
}

/** Was mit den vorhandenen Kabeln geschieht, je nachdem, wohin das Gerät soll */
function CableNote({ cables, seat, standing }: { cables: number; seat: Seat; standing: boolean }) {
  if (cables === 0) {
    return null;
  }
  const many = cables > 1;
  const here = `Hier ${many ? `stecken ${cables} Kabel` : "steckt 1 Kabel"}.`;
  const cut = `${many ? "werden sie" : "wird es"} getrennt`;
  return (
    <p className="hint-box hint-warn field-wide">
      {here}{" "}
      {seat.way === "raum"
        ? "Netzwerkkabel bleiben, solange der Raum am selben Standort ist. Strom, Stacking und Kabel aus einer Kassette bleiben nur im selben Raum. Alles andere wird getrennt."
        : seat.way === "offen"
          ? `Ohne Raum ${cut}.`
          : standing
            ? "Im Rack bleiben nur Kabel zu Geräten im selben Raum. Alles andere wird getrennt, auch eine Leitung zum Patchfeld."
            : `Beim Umzug in einen anderen Raum ${cut}, außer Netzwerkkabel zu Geräten ohne Rack am selben Standort.`}
    </p>
  );
}

/** Platz ändern: in ein Rack, ohne Rack in einen Raum oder nirgends (ausbauen). */
export function MoveForm({
  detail,
  racks,
  cables,
  uplink = false,
  onSaved,
  onRemoved,
  onStale,
  onCancel,
}: EditProps & {
  racks: RacksData;
  /** Kabel, die am Gerät stecken oder aus seinen Kassetten kommen */
  cables: number;
  /** Geöffnet, um den Uplink einzutragen */
  uplink?: boolean;
  /** Ausgebaut; `lost` nennt, was dabei getrennt wurde */
  onRemoved: (device: Device, lost: string) => void;
  /** Ausbauen ging nicht: Vielleicht sitzt das Gerät inzwischen woanders */
  onStale: () => void;
}) {
  const { device } = detail;
  const { place, standing } = device;
  const ports = useMemo(() => portsOf(detail), [detail]);
  const adds = uplink && standing !== null && device.uplink === "fehlt";
  const free = ports.filter((port) => !port.connected);
  const site =
    standing?.room.site ?? racks.racks.find((rack) => rack.id === place?.rack_id)?.room.site;
  const [seat, setSeat] = useState<Seat>({
    way:
      standing || (!place && !onlyInRack(device.kind) && racks.racks.length === 0)
        ? "raum"
        : "rack",
    mount: {
      rack: place ? String(place.rack_id) : "",
      unit: place && place.unit !== null ? heText(place.unit) : null,
      side: place?.side ?? "vorn",
      edge: place?.edge ?? "",
    },
    room: standing ? String(standing.room.id) : "",
    spot: standing?.spot ?? "",
    // Der Uplink ist freiwillig, außer jemand will genau ihn eintragen
    link: adds ? "patchfeld" : "",
    // Was schon steckt, ist dann kein Uplink und bleibt: also ein freier Anschluss
    own: adds ? (proposedPort(free, device.kind)?.key ?? null) : null,
    target: "",
    fiber: "",
  });
  const state = useSave(onSaved);
  const dirty = useDirty([JSON.stringify(seat)]);
  const view = useSeat(
    seat,
    { kind: device.kind, size: device, ports, id: device.id },
    racks.racks,
  );
  const [ask, confirmDialog] = useConfirm();
  const accessPoints = detail.ports
    .flatMap((group) => group.ports)
    .filter((port) => port.access_point).length;
  const lost = lostText(cables, accessPoints);
  const remove = () => {
    // Mit dem bisherigen Platz: Hat ihn inzwischen jemand geändert, bliebe „Wieder einbauen“ falsch
    const before = place
      ? { rack_id: place.rack_id, unit: place.unit, side: place.side, edge: place.edge }
      : standing && { room_id: standing.room.id, spot: standing.spot };
    const run = () =>
      state.save(
        [],
        () =>
          moveDevice(device.id, null, before).catch((problem: unknown) => {
            onStale();
            throw problem;
          }),
        () => onRemoved(device, lost),
      );
    if (!lost) {
      void run();
      return;
    }
    const one = isOne(lost);
    ask(
      {
        title: `${device.name} ausbauen?`,
        text: `Am Gerät ${one ? "hängt" : "hängen"} noch ${lost}. Beim Ausbauen ${one ? "wird die Verbindung" : "werden die Verbindungen"} getrennt. Baust du das Gerät danach wieder ein, musst du es neu verbinden.`,
        action: "Ausbauen",
      },
      run,
    );
  };
  const leaves = view.way === "offen";
  // Im selben Raum bleiben die Kabel stecken; alles andere kann sie lösen
  const target =
    view.way === "rack"
      ? racks.racks.find((rack) => String(rack.id) === view.mount.rack)?.room.id
      : Number(seat.room) || undefined;
  const stays =
    !leaves &&
    (target === undefined ||
      (target === (place ?? standing)?.room.id && (view.way === "rack") === (place !== null)));
  const locked = device.locked && !stays;
  return (
    <EditDialog
      title={`${device.name}: Platz ändern`}
      dirty={dirty}
      state={state}
      action={locked ? null : leaves ? "Ausbauen" : "Speichern"}
      onSubmit={() =>
        leaves
          ? remove()
          : state.save(view.problems, () =>
              moveDevice(device.id, view.place, undefined, view.linkInput),
            )
      }
      onCancel={onCancel}
    >
      <p className="small field-wide">
        Bisher: {whereText(device)}.{" "}
        {view.way === "rack" &&
          !view.mount.edge &&
          `Das Gerät ist ${heText(device.units)} HE hoch, ${device.half_depth ? "halbe" : "ganze"} Tiefe.`}
        {device.linked &&
          !leaves &&
          (detail.syncs_room
            ? " Im IT-Bestand zieht es in denselben Raum um."
            : " Den Raum im IT-Bestand ändert, wer dort bearbeiten darf.")}
      </p>
      <SeatFields
        seat={seat}
        view={view}
        kind={device.kind}
        racks={racks.racks}
        size={device}
        ports={ports}
        own={device.id}
        site={site}
        name={device.name}
        problems={state.problems}
        open={place !== null || standing !== null}
        onChange={setSeat}
      />
      {locked ? (
        <LockNote
          cables={cables}
          text={leaves ? "Ausbauen darf" : "In einen anderen Raum bringen darf"}
        />
      ) : (
        <CableNote cables={cables} seat={{ ...seat, way: view.way }} standing={standing !== null} />
      )}
      {confirmDialog}
    </EditDialog>
  );
}

/** Firmware, Wartung, eigene Felder und Notiz. */
export function InfoForm({ detail, onSaved, onCancel }: EditProps) {
  const { device, active } = detail;
  const [firmware, setFirmware] = useState(detail.firmware);
  const [until, setUntil] = useState(device.maintenance_until ?? "");
  const [fields, setFields] = useState<Record<string, string>>(() =>
    Object.fromEntries(detail.fields.map((field) => [field.id, field.value])),
  );
  const [note, setNote] = useState(detail.note);
  const state = useSave(onSaved);
  const dirty = useDirty([firmware, until, JSON.stringify(fields), note]);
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
  // Weg sind sie auch, wo aus der Gruppe Stromanschlüsse werden
  const vlans = detail.ports
    .flatMap((group) =>
      rows.find((entry) => entry.id === group.id)?.kind === "strom" ? group.ports : [],
    )
    .concat(gone)
    .filter(hasVlans);
  const without = new Set(vlans.map((port) => port.id)).size;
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
      {without > 0 && (
        <p className="hint-box hint-warn field-wide" role="status">
          Die VLANs an {without === 1 ? "einem Anschluss" : `${without} Anschlüssen`} fallen damit
          weg.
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
