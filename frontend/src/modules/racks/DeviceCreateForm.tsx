import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { ComboField } from "../../components/ComboField";
import { CreateActions, CreatedNote } from "../../components/CreateActions";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { FixedChoice, ListChoice } from "../../components/ListChoice";
import { Loading } from "../../components/Loading";
import { useDirty } from "../../components/useDirty";
import { setLeaveGuard } from "../../router";
import type { Ref } from "../network/subnetsApi";
import {
  createDevice,
  fetchCatalog,
  fetchInventoryKinds,
  fetchRacks,
  searchHardware,
  type Catalog,
  type HardwareItem,
  type RacksData,
  type Side,
} from "./api";
import {
  ModelFields,
  modelDraft,
  modelInput,
  modelProblems,
  roleDraft,
  RoleField,
  roleInput,
  roleProblems,
} from "./ModelFields";
import { mountFor } from "./MountFields";
import {
  DeviceOwnerFields,
  deviceOwnerInput,
  deviceOwnerProblems,
  heOf,
  ownerIn,
  ownerOf,
  TextField,
} from "./parts";
import { heText } from "./layout";
import { portInput } from "./PortRows";
import { modelPorts, useSeat, type Seat } from "./seat";
import { SeatFields } from "./SeatFields";

/** Vorgewählter Platz aus der Rackansicht */
export interface Preset {
  rack: number;
  unit?: number;
  side: Side;
}

interface Lists {
  racks: RacksData;
  catalog: Catalog;
  kinds: Ref[];
}

type Source = "ohne" | "vorhanden" | "neu";

interface FormProps {
  preset?: Preset | null;
  /** Vorgeschlagener Name, z. B. wie sich das Gerät meldet */
  name?: string;
  /** Vorgeschlagene Art für ein neues Modell */
  modelKind?: string;
  notice?: string | null;
  /** next: Die Maske bleibt für das nächste Gerät offen. */
  onSaved: (id: number, name: string, next: boolean) => void;
  onCancel: () => void;
}

/** Gerät anlegen (im Fenster); lädt vorher Racks, Modelle und Hardware-Arten. */
export function DeviceCreateForm(props: FormProps) {
  const [lists, setLists] = useState<Lists | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    Promise.all([fetchRacks(), fetchCatalog(), fetchInventoryKinds()]).then(
      ([racks, catalog, kinds]) => active && setLists({ racks, catalog, kinds }),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Racks und Modelle konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);
  if (!lists) {
    return (
      <FormDialog
        title="Gerät anlegen"
        dirty={false}
        error={failed}
        onClose={props.onCancel}
        onSubmit={(event) => event.preventDefault()}
        actions={null}
      >
        {!failed && <Loading />}
      </FormDialog>
    );
  }
  return <LoadedForm {...props} lists={lists} />;
}

function LoadedForm({
  lists,
  preset = null,
  name: proposedName = "",
  modelKind,
  notice = null,
  onSaved,
  onCancel,
}: FormProps & { lists: Lists }) {
  const { racks: data, catalog, kinds } = lists;
  const [fresh, setFresh] = useState(catalog.models.length === 0);
  const [model, setModel] = useState("");
  const [draft, setDraft] = useState(() => modelDraft(null, modelKind));
  const [name, setName] = useState(proposedName);
  const [source, setSource] = useState<Source>("ohne");
  const [hardware, setHardware] = useState<HardwareItem | null>(null);
  const [kind, setKind] = useState("");
  const [serial, setSerial] = useState("");
  const [role, setRole] = useState(() => roleDraft(null, catalog.roles));
  const [wanted, setSeat] = useState<Seat>({
    way: data.racks.length > 0 ? "rack" : "offen",
    mount: {
      rack: preset ? String(preset.rack) : "",
      unit: preset?.unit ? heText(preset.unit) : null,
      side: preset?.side ?? "vorn",
      edge: "",
    },
    room: "",
    spot: "",
    link: "",
    own: null,
    target: "",
    fiber: "",
  });
  const [owner, setOwner] = useState(() => ownerOf(null, data));
  const chosen = catalog.models.find((entry) => String(entry.id) === model);
  const deviceKind = fresh ? draft.kind : (chosen?.kind ?? "");
  const passive = fresh ? draft.passive : !!chosen?.passive;
  const seat = { ...wanted, mount: mountFor(wanted.mount, deviceKind) };
  const height = heOf(draft.units, 0.5);
  const size = fresh
    ? height === undefined
      ? null
      : { units: height, half_depth: draft.half }
    : (chosen ?? null);
  const ports = modelPorts(fresh ? portInput(draft.ports, draft.kind) : (chosen?.ports ?? []));
  const view = useSeat(seat, { kind: deviceKind, size, ports }, data.racks);
  // Bis jemand den Bereich selbst wählt, folgt er dem Rack
  const [ownArea, setOwnArea] = useState(false);
  const rackArea = data.racks.find((entry) => String(entry.id) === view.mount.rack)?.area?.id;
  const proposed = data.own_areas.some((area) => area.id === rackArea)
    ? String(rackArea)
    : ownerOf(null, data).area;
  const placed = ownArea ? owner : ownerIn(owner, proposed, data);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useDirty([
    fresh,
    model,
    JSON.stringify(draft),
    name,
    source,
    hardware?.id ?? "",
    kind,
    serial,
    JSON.stringify(role),
    JSON.stringify(wanted),
    JSON.stringify(owner),
  ]);

  const pickHardware = (item: HardwareItem | null) => {
    setHardware(item);
    if (item && name.trim() === "") {
      setName(item.label.slice(0, 80));
    }
    if (item?.model_id && !fresh && !model) {
      setModel(String(item.model_id));
    }
  };

  const save = (next: boolean) => {
    const found: Problem[] = [];
    if (fresh) {
      found.push(...modelProblems(draft));
    } else if (!model) {
      found.push({ id: "geraet-modell", label: "Modell", text: "Wähl ein Modell." });
    }
    if (source === "vorhanden" && !hardware) {
      found.push({ id: "geraet-bestand", label: "Gerät im IT-Bestand", text: "Wähl das Gerät." });
    }
    if (source === "neu" && !kind) {
      found.push({ id: "geraet-art", label: "Hardware-Art", text: "Wähl die Hardware-Art." });
    }
    if (name.trim() === "") {
      found.push({ id: "geraet-name", label: "Name", text: "Gib dem Gerät einen Namen." });
    }
    found.push(...roleProblems(role, catalog.roles));
    found.push(...view.problems, ...deviceOwnerProblems(placed, data, deviceKind, passive));
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    const clean = name.trim();
    setBusy(true);
    setFailure(null);
    createDevice({
      name: clean,
      model_id: fresh ? null : Number(model),
      new_model: fresh ? modelInput(draft) : null,
      hardware_id: source === "vorhanden" ? (hardware?.id ?? null) : null,
      inventory: source === "neu" ? { kind_id: Number(kind) } : null,
      ...roleInput(role),
      serial: source === "vorhanden" ? "" : serial.trim(),
      place: view.place,
      link: view.linkInput,
      ...deviceOwnerInput(placed, deviceKind, passive),
    }).then(
      ({ id }) => {
        setLeaveGuard(null);
        onSaved(id, clean, next);
      },
      (problem: unknown) => {
        setFailure(errorText(problem, "Das Gerät ließ sich nicht anlegen."));
        setBusy(false);
      },
    );
  };

  return (
    <FormDialog
      title="Gerät anlegen"
      dirty={dirty}
      busy={busy}
      error={failure}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        save(false);
      }}
      actions={
        <CreateActions
          label="Gerät anlegen"
          nextLabel="Anlegen und nächstes eintragen"
          busy={busy}
          onNext={() => save(true)}
        />
      }
    >
      <CreatedNote text={notice} />
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <FixedChoice<Source>
        label="IT-Bestand"
        wide
        hint={
          source === "ohne"
            ? "Reicht für Patchfelder, Steckdosenleisten und alles, was dort nicht geführt wird."
            : source === "vorhanden"
              ? "Modell, Seriennummer und Garantie kommen von dort. Der Raum wird dort mitgeführt."
              : "Das Gerät entsteht hier und in der Hardware-Liste."
        }
        value={source}
        options={[
          { value: "ohne", label: "nur hier" },
          { value: "vorhanden", label: "schon im IT-Bestand" },
          ...(kinds.length > 0 ? [{ value: "neu", label: "dort auch anlegen" } as const] : []),
        ]}
        onChange={setSource}
      />
      {source === "vorhanden" && (
        <div className="field-wide">
          <ComboField<HardwareItem>
            label="Gerät im IT-Bestand"
            id="geraet-bestand"
            required
            error={problemFor(problems, "geraet-bestand")}
            value={hardware}
            onChange={pickHardware}
            search={searchHardware}
            minLength={2}
            placeholder="Hostname, Modell oder Seriennummer …"
            hint="Zur Wahl stehen aktive Geräte, die niemandem zugeordnet sind."
            nothingFound={() =>
              "Kein freies Gerät gefunden. Was schon unter „Infrastruktur“ steht, fehlt hier."
            }
          />
        </div>
      )}
      {source === "neu" && (
        <Field
          label="Hardware-Art"
          id="geraet-art"
          required
          wide
          error={problemFor(problems, "geraet-art")}
        >
          {(control) => (
            <select {...control} value={kind} onChange={(event) => setKind(event.target.value)}>
              <option value="">bitte wählen</option>
              {kinds.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      <FixedChoice<"wahl" | "neu">
        label="Modell"
        wide
        hint="Von ihm kommen Größe und Anschlüsse. Am Gerät lässt sich beides später anpassen."
        value={fresh ? "neu" : "wahl"}
        options={[
          { value: "wahl", label: "vorhandenes Modell" },
          { value: "neu", label: "neues Modell" },
        ]}
        onChange={(value) => setFresh(value === "neu")}
      />
      {fresh ? (
        <ModelFields draft={draft} catalog={catalog} problems={problems} onChange={setDraft} />
      ) : (
        <ListChoice
          id="geraet-modell"
          label="Welches Modell?"
          required
          error={problemFor(problems, "geraet-modell")}
          unit="Modelle"
          placeholder="Modell oder Art …"
          options={catalog.models.map((entry) => ({
            id: entry.id,
            label: entry.name,
            detail: [`${entry.kind_text}, ${heText(entry.units)} HE`, entry.ports_text]
              .filter(Boolean)
              .join(" · "),
          }))}
          value={model}
          onChange={setModel}
        />
      )}
      <div className="form-grid">
        <TextField
          label="Name"
          id="geraet-name"
          required
          hint="Meist der Hostname, z. B. „switch-01“."
          max={80}
          value={name}
          onChange={setName}
          problems={problems}
        />
        {source !== "vorhanden" && (
          <TextField
            label="Seriennummer (freiwillig)"
            max={80}
            value={serial}
            onChange={setSerial}
          />
        )}
      </div>
      <RoleField value={role} catalog={catalog} problems={problems} onChange={setRole} />
      <SeatFields
        seat={seat}
        view={view}
        kind={deviceKind}
        racks={data.racks}
        size={size}
        ports={ports}
        name={name.trim() || "Neues Gerät"}
        problems={problems}
        onChange={setSeat}
      />
      <DeviceOwnerFields
        kind={deviceKind}
        passive={passive}
        owner={placed}
        rights={data}
        problems={problems}
        onChange={(next) => {
          setOwnArea(ownArea || next.area !== placed.area);
          setOwner(next);
        }}
      />
    </FormDialog>
  );
}
