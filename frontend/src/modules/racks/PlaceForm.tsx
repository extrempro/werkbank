import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { problemFor, RequiredNote } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { FixedChoice, ListChoice } from "../../components/ListChoice";
import { useDirty } from "../../components/useDirty";
import { withLeaveGuard } from "../../router";
import {
  fetchDevices,
  fetchRacks,
  moveDevice,
  type Device,
  type RacksData,
  type RackView,
} from "./api";
import { DeviceCreateForm, type Preset } from "./DeviceCreateForm";
import { EditDialog, useSave } from "./DeviceForms";
import { closest, freeUnits, heText } from "./layout";
import {
  MountFields,
  mountFor,
  mountInput,
  mountProblems,
  freeIn,
  useRackView,
  type Mount,
} from "./MountFields";

type Kind = "vorhanden" | "neu";

interface Props {
  /** Der angetippte Platz */
  preset: Preset;
  /** Das Rack dazu, um zu zeigen, was nicht mehr hineinpasst */
  view: RackView | null;
  notice: string | null;
  /** next: Die Maske bleibt für das nächste Gerät offen (nur beim Anlegen). */
  onCreated: (id: number, name: string, next: boolean) => void;
  onMounted: (device: Device, rack: number) => void;
  onCancel: () => void;
}

/** Zuerst die Frage, ob es das Gerät schon gibt */
function KindChoice({ value, onChange }: { value: Kind; onChange: (value: Kind) => void }) {
  return (
    <FixedChoice<Kind>
      label="Was baust du ein?"
      wide
      hint={
        value === "vorhanden"
          ? "Zur Wahl stehen Rack-Geräte, die noch nirgends eingebaut sind und die du bearbeiten darfst."
          : "Das Gerät wird angelegt und gleich eingebaut."
      }
      value={value}
      options={[
        { value: "vorhanden", label: "vorhandenes Gerät" },
        { value: "neu", label: "neues Gerät" },
      ]}
      onChange={(next) => {
        // Eingetragenes geht nicht ohne Nachfrage verloren
        if (next !== value) {
          withLeaveGuard(() => onChange(next));
        }
      }}
    />
  );
}

/**
 * Freier Platz in der Rackansicht: ein vorhandenes Rack-Gerät einbauen oder ein neues anlegen.
 * Gibt es keins ohne Rack, geht es ohne die Frage gleich ans Anlegen.
 */
export function PlaceForm({ preset, view, notice, onCreated, onMounted, onCancel }: Props) {
  const [lists, setLists] = useState<{ racks: RacksData; devices: Device[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  // Nach „Anlegen und nächstes eintragen“ geht es mit dem Anlegen weiter
  const [kind, setKind] = useState<Kind>(notice ? "neu" : "vorhanden");
  useEffect(() => {
    let active = true;
    Promise.all([fetchRacks(), fetchDevices()]).then(
      ([racks, { devices }]) =>
        active &&
        setLists({ racks, devices: devices.filter((entry) => !entry.place && entry.can_edit) }),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Rack-Geräte konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);
  if (!lists) {
    return (
      <FormDialog
        title="Gerät einbauen"
        dirty={false}
        error={failed}
        onClose={onCancel}
        onSubmit={(event) => event.preventDefault()}
        actions={null}
      >
        {!failed && <p role="status">Wird geladen …</p>}
      </FormDialog>
    );
  }
  const none = lists.devices.length === 0;
  if (kind === "neu" || none) {
    return (
      <DeviceCreateForm
        preset={preset}
        notice={notice}
        lead={none ? null : <KindChoice value="neu" onChange={setKind} />}
        onSaved={onCreated}
        onCancel={onCancel}
      />
    );
  }
  return (
    <ExistingForm
      {...lists}
      preset={preset}
      view={view}
      onKind={setKind}
      onMounted={onMounted}
      onCancel={onCancel}
    />
  );
}

function ExistingForm({
  racks,
  devices,
  preset,
  view,
  onKind,
  onMounted,
  onCancel,
}: Pick<Props, "preset" | "view" | "onMounted" | "onCancel"> & {
  racks: RacksData;
  devices: Device[];
  onKind: (kind: Kind) => void;
}) {
  const [chosen, setChosen] = useState("");
  const [wanted, setWanted] = useState<Mount>({
    rack: String(preset.rack),
    unit: null,
    side: preset.side,
    edge: "",
  });
  const device = devices.find((entry) => String(entry.id) === chosen) ?? null;
  const own = mountFor(wanted, device?.kind ?? "");
  const sight = useRackView(own, racks.racks);
  const free = freeIn(sight, own, device);
  // Bis jemand das Feld ändert: der Platz, der dem angetippten am nächsten liegt
  const near =
    preset.unit !== undefined && own.rack === String(preset.rack)
      ? free
        ? closest(free, preset.unit)
        : preset.unit
      : null;
  const mount = { ...own, unit: own.unit ?? (near === null ? null : heText(near)) };
  const state = useSave(() => device && onMounted(device, Number(mount.rack)));
  const dirty = useDirty([chosen, JSON.stringify(wanted)]);

  /** Senkrechte Leisten brauchen keine Höheneinheit und passen auch in ein volles Rack */
  const tooBig = (entry: Device) =>
    view !== null &&
    entry.kind !== "leiste" &&
    (["vorn", "hinten"] as const).every(
      (side) => freeUnits(view.rack.units, view.devices, entry, side).length === 0,
    );

  const submit = () =>
    state.save(
      device
        ? mountProblems(mount, free, true)
        : [{ id: "einbau-geraet", label: "Gerät", text: "Wähl ein Gerät." }],
      () => (device ? moveDevice(device.id, mountInput(mount, free), null) : Promise.resolve()),
    );
  return (
    <EditDialog
      title="Gerät einbauen"
      dirty={dirty}
      state={state}
      action="Einbauen"
      onSubmit={submit}
      onCancel={onCancel}
    >
      <RequiredNote />
      <MountFields
        lead={
          <>
            <KindChoice value="vorhanden" onChange={onKind} />
            <ListChoice
              id="einbau-geraet"
              label="Welches Gerät?"
              required
              error={problemFor(state.problems, "einbau-geraet")}
              unit="Geräte"
              placeholder="Name, Art oder Modell …"
              options={devices.map((entry) => ({
                id: entry.id,
                label: entry.name,
                detail: [
                  `${entry.kind_text}, ${heText(entry.units)} HE`,
                  entry.model,
                  tooBig(entry) && `passt nicht in Rack ${view?.rack.name}`,
                ]
                  .filter(Boolean)
                  .join(" · "),
              }))}
              value={chosen}
              onChange={(id) => {
                setChosen(id);
                // Ein anderes Gerät ist anders groß; was vor der ersten Wahl eingetragen ist, bleibt
                setWanted((current) => ({ ...current, unit: chosen ? null : current.unit }));
              }}
            />
          </>
        }
        mount={mount}
        kind={device?.kind ?? ""}
        racks={racks.racks}
        free={free}
        sight={sight}
        size={device}
        name={device?.name ?? ""}
        problems={state.problems}
        onChange={(next) =>
          // Der Vorschlag gilt nicht als eingetragen: Mit der Seite oder dem Rack ändert er sich
          setWanted(own.unit === null && next.unit === mount.unit ? { ...next, unit: null } : next)
        }
      />
    </EditDialog>
  );
}
