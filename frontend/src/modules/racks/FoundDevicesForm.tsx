import { useEffect, useState } from "react";
import { errorText } from "../../api";
import {
  ErrorSummary,
  problemFor,
  RequiredNote,
  Segmented,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { FormStep } from "../../components/FormStep";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { FixedChoice, ListChoice } from "../../components/ListChoice";
import { Loading } from "../../components/Loading";
import { useDirty } from "../../components/useDirty";
import { INVENTORY_LOCATIONS_PATH, RACKS_PATH } from "../../navigation";
import { setLeaveGuard } from "../../router";
import {
  fetchCatalog,
  fetchRacks,
  fetchRoom,
  type RackModel,
  type RacksData,
  type RackView,
  type Side,
} from "./api";
import {
  createFound,
  seatsFor,
  typeKey,
  type FoundDevice,
  type FoundType,
  type Seeker,
} from "./foundDevices";
import { heText } from "./layout";
import { HEIGHT_ERROR } from "./ModelFields";
import { SIDE_OPTIONS } from "./MountFields";
import { useRoomChoices, type SeatWay } from "./seat";
import { RoomField, WAYS } from "./SeatFields";
import {
  geraete,
  heOf,
  OwnerFields,
  ownerIn,
  ownerInput,
  ownerOf,
  ownerProblems,
  TextField,
} from "./parts";

/** Modell eines Typs: vorhandenes oder neues aus den gelesenen Anschlüssen */
interface ModelChoice {
  fresh: boolean;
  model: string;
  name: string;
  units: string;
  light: string;
}

interface Row {
  name: string;
  /** null: folgt dem Vorschlag, bis jemand das Feld selbst ändert */
  unit: string | null;
}

interface Lists {
  racks: RacksData;
  models: RackModel[];
}

interface FormProps {
  devices: readonly FoundDevice[];
  types: readonly FoundType[];
  onSaved: (count: number) => void;
  onCancel: () => void;
}

/** Zahl der LWL-Anschlüsse; undefined, wenn der Text keine ist oder es mehr sind als Anschlüsse */
const lightOf = (text: string, ports: number) =>
  /^\d{1,3}$/.test(text.trim()) && Number(text) <= ports ? Number(text) : undefined;

const TITLE = "Gefundene Geräte anlegen";

/** Gefundene Switches und Firewalls gesammelt als Rack-Geräte anlegen (im Fenster) */
export function FoundDevicesForm(props: FormProps) {
  const [lists, setLists] = useState<Lists | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    Promise.all([fetchRacks(), fetchCatalog()]).then(
      ([racks, { models }]) => active && setLists({ racks, models }),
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
        title={TITLE}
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
  return <LoadedForm {...props} {...lists} />;
}

/** Das gewählte Rack mit allem, was schon darin sitzt; null, solange es nicht bekannt ist */
function useRackView(racks: RacksData["racks"], id: string): RackView | null {
  const rack = racks.find((entry) => String(entry.id) === id);
  const roomId = rack?.room.id;
  const [views, setViews] = useState<{ room: number; racks: RackView[] } | null>(null);
  useEffect(() => {
    if (roomId === undefined) {
      return;
    }
    let active = true;
    fetchRoom(roomId).then(
      (room) => active && setViews({ room: roomId, racks: room.racks }),
      () => active && setViews(null),
    );
    return () => {
      active = false;
    };
  }, [roomId]);
  return (
    (views?.room === roomId && views?.racks.find((entry) => entry.rack.id === rack?.id)) || null
  );
}

const sizeOf = (choice: ModelChoice, models: readonly RackModel[]) => {
  if (!choice.fresh) {
    return models.find((entry) => String(entry.id) === choice.model) ?? null;
  }
  const units = heOf(choice.units, 0.5);
  return units === undefined ? null : { units, half_depth: false };
};

// Zusammen lesbar: Felder, Prüfung und Senden gehören zu genau dieser Maske
function LoadedForm({ devices, types, racks: data, models, onSaved, onCancel }: FormProps & Lists) {
  const used = types.filter((type) =>
    devices.some((device) => typeKey(device) === typeKey({ kind: type.kind, type: type.key })),
  );
  const keyOf = (type: FoundType) => typeKey({ kind: type.kind, type: type.key });
  const [choices, setChoices] = useState<Record<string, ModelChoice>>(() =>
    Object.fromEntries(
      used.map((type) => [
        keyOf(type),
        {
          fresh: !models.some((model) => model.kind === type.kind),
          model: String(type.model_id ?? ""),
          name: type.name,
          units: "1",
          light: String(type.light),
        },
      ]),
    ),
  );
  const [rows, setRows] = useState<Record<string, Row>>(() =>
    Object.fromEntries(devices.map(({ serial, name }) => [serial, { name, unit: null }])),
  );
  const [way, setWay] = useState<SeatWay>(data.racks.length > 0 ? "rack" : "offen");
  const [chosenRack, setRack] = useState("");
  const rack = way === "rack" ? chosenRack : "";
  const [room, setRoom] = useState("");
  const { rooms, failed: roomsFailed } = useRoomChoices(way === "raum");
  const [side, setSide] = useState<Side>("vorn");
  const [owner, setOwner] = useState(() => ownerOf(null, data));
  // Bis jemand den Bereich selbst wählt, folgt er dem Rack
  const [ownArea, setOwnArea] = useState(false);
  const rackArea = data.racks.find((entry) => String(entry.id) === rack)?.area?.id;
  const proposed = data.own_areas.some((area) => area.id === rackArea)
    ? String(rackArea)
    : ownerOf(null, data).area;
  const placed = ownArea ? owner : ownerIn(owner, proposed, data);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useDirty([JSON.stringify([choices, rows, way, rack, room, side, owner])]);

  const view = useRackView(data.racks, rack);
  const seekers: Seeker[] = devices.map((device) => {
    const text = rows[device.serial]!.unit;
    return {
      size: sizeOf(choices[typeKey(device)]!, models),
      wanted: text === null ? null : (heOf(text, 1) ?? null),
    };
  });
  const seats = view ? seatsFor(view.rack.units, view.devices, side, seekers) : null;
  const unitText = (index: number) => {
    const text = rows[devices[index]!.serial]!.unit;
    const unit = seats?.[index]?.unit;
    return text ?? (unit ? heText(unit) : "");
  };

  const setChoice = (key: string, values: Partial<ModelChoice>) =>
    setChoices({ ...choices, [key]: { ...choices[key]!, ...values } });
  const setRow = (serial: string, values: Partial<Row>) =>
    setRows({ ...rows, [serial]: { ...rows[serial]!, ...values } });

  const check = (): Problem[] => {
    const found: Problem[] = [];
    used.forEach((type, index) => {
      const choice = choices[keyOf(type)]!;
      if (!choice.fresh) {
        if (!choice.model) {
          const text = `Wähl ein Modell für ${type.key}.`;
          found.push({ id: `typ-modell-${index}`, label: `Modell für ${type.key}`, text });
        }
        return;
      }
      if (choice.name.trim() === "") {
        const text = "Gib dem Modell einen Namen.";
        found.push({ id: `typ-name-${index}`, label: `Modell für ${type.key}`, text });
      }
      if (heOf(choice.units, 0.5) === undefined) {
        const label = `Höhe von ${type.key}`;
        found.push({ id: `typ-hoehe-${index}`, label, text: HEIGHT_ERROR });
      }
      if (lightOf(choice.light, type.ports) === undefined) {
        const text = `Trag eine Zahl von 0 bis ${type.ports} ein.`;
        found.push({ id: `typ-lwl-${index}`, label: `LWL-Anschlüsse von ${type.key}`, text });
      }
    });
    const names = devices.map(({ serial }) => rows[serial]!.name.trim().toLocaleLowerCase("de"));
    devices.forEach(({ name }, index) => {
      const problem = !names[index]
        ? "Gib dem Gerät einen Namen."
        : names.indexOf(names[index]!) < index
          ? "Diesen Namen hat schon ein anderes Gerät in dieser Liste."
          : null;
      if (problem) {
        found.push({ id: `fund-name-${index}`, label: `Name von ${name}`, text: problem });
      }
      if (rack && (heOf(unitText(index), 1) === undefined || seats?.[index]?.free === false)) {
        const text = unitText(index)
          ? "Dort ist kein Platz."
          : "Kein freier Platz bekannt. Trag eine Höheneinheit ein oder nimm ein anderes Rack.";
        found.push({ id: `fund-he-${index}`, label: `Höheneinheit von ${name}`, text });
      }
    });
    if (way === "rack" && !rack) {
      found.push({ id: "fund-rack", label: "Rack", text: "Wähl ein Rack." });
    }
    if (way === "raum" && !room) {
      found.push({ id: "platz-raum", label: "Raum", text: "Wähl einen Raum." });
    }
    return [...found, ...ownerProblems(placed, data)];
  };

  const save = () => {
    const found = check();
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    setBusy(true);
    setFailure(null);
    createFound({
      ...ownerInput(placed),
      rack_id: rack ? Number(rack) : null,
      room_id: way === "raum" ? Number(room) : null,
      side,
      types: used.map((type) => {
        const choice = choices[keyOf(type)]!;
        return {
          kind: type.kind,
          key: type.key,
          model_id: choice.fresh ? null : Number(choice.model),
          new_model: choice.fresh
            ? {
                name: choice.name.trim(),
                units: heOf(choice.units, 0.5) ?? 0,
                light: lightOf(choice.light, type.ports) ?? 0,
              }
            : null,
        };
      }),
      devices: devices.map(({ serial }, index) => ({
        serial,
        name: rows[serial]!.name.trim(),
        unit: rack ? (heOf(unitText(index), 1) ?? null) : null,
      })),
    }).then(
      ({ ids }) => {
        setLeaveGuard(null);
        onSaved(ids.length);
      },
      (problem: unknown) => {
        setFailure(errorText(problem, "Die Geräte ließen sich nicht anlegen."));
        setBusy(false);
      },
    );
  };

  const several = devices.length > 1;
  return (
    <FormDialog
      title={TITLE}
      sub={`${geraete(devices.length)} aus dem IT-Monitoring`}
      dirty={dirty}
      busy={busy}
      error={failure}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          {several ? `${devices.length} Geräte anlegen` : "Gerät anlegen"}
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      {used.map((type, index) => (
        <ModelStep
          key={keyOf(type)}
          type={type}
          index={index}
          count={devices.filter((device) => typeKey(device) === keyOf(type)).length}
          choice={choices[keyOf(type)]!}
          models={models.filter((model) => model.kind === type.kind)}
          problems={problems}
          onChange={(values) => setChoice(keyOf(type), values)}
        />
      ))}
      <Segmented<SeatWay>
        label="Platz"
        wide
        info={<InfoTip term="racks.ohneRack" />}
        hint={several ? "Gilt für alle gewählten Geräte." : undefined}
        value={way}
        options={WAYS.filter(({ value }) => value !== "rack" || data.racks.length > 0)}
        onChange={setWay}
      />
      {way === "raum" && (
        <>
          <RoomField
            rooms={rooms}
            failed={roomsFailed}
            problems={problems}
            value={room}
            onChange={setRoom}
          />
          <p className="small field-wide">
            Den Uplink trägst du danach am Gerät unter „Platz ändern“ ein.
          </p>
        </>
      )}
      {way === "rack" && (
        <ListChoice
          id="fund-rack"
          label="Rack"
          required
          error={problemFor(problems, "fund-rack")}
          hint={several ? "Alle gewählten Geräte kommen in dieses Rack." : undefined}
          unit="Racks"
          placeholder="Rack, Raum oder Standort …"
          options={data.racks.map((entry) => ({
            id: entry.id,
            label: `Rack ${entry.name}`,
            detail: `${entry.room.name}, ${entry.room.site}`,
          }))}
          value={rack}
          onChange={(next) => {
            setRack(next);
            setRows(
              Object.fromEntries(
                Object.entries(rows).map(([key, row]) => [key, { ...row, unit: null }]),
              ),
            );
          }}
        />
      )}
      {way === "offen" && (
        <p className="hint-box field-wide">
          Fehlt der Raum oder das Rack noch, leg die Geräte trotzdem an: Sie stehen dann schon in
          der Topologie, einbauen kannst du sie später auf ihrer Seite. Räume entstehen unter{" "}
          <Link to={INVENTORY_LOCATIONS_PATH}>Standorte</Link>, Racks unter{" "}
          <Link to={RACKS_PATH}>Racks</Link>.
        </p>
      )}
      {rack && (
        <FixedChoice<Side>
          label="Eingebaut"
          hint="Seite, an der die Geräte festgeschraubt sind."
          value={side}
          options={SIDE_OPTIONS}
          onChange={setSide}
        />
      )}
      <FormStep title={rack ? "Namen und Plätze" : "Namen"}>
        <div className="port-rows-list field-wide">
          {devices.map((device, index) => (
            <div key={device.serial} className="port-row found-row">
              <TextField
                label="Name"
                about={device.name}
                id={`fund-name-${index}`}
                required
                max={80}
                hint={`Seriennummer ${device.serial}`}
                value={rows[device.serial]!.name}
                onChange={(name) => setRow(device.serial, { name })}
                problems={problems}
              />
              {rack && (
                <TextField
                  label="Unterste Höheneinheit"
                  about={device.name}
                  id={`fund-he-${index}`}
                  required
                  decimal
                  max={4}
                  value={unitText(index)}
                  onChange={(unit) => setRow(device.serial, { unit })}
                  problems={problems}
                />
              )}
            </div>
          ))}
        </div>
      </FormStep>
      <OwnerFields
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

/** Modell für alle gewählten Geräte eines Typs */
function ModelStep({
  type,
  index,
  count,
  choice,
  models,
  problems,
  onChange,
}: {
  type: FoundType;
  index: number;
  count: number;
  choice: ModelChoice;
  models: readonly RackModel[];
  problems: Problem[];
  onChange: (values: Partial<ModelChoice>) => void;
}) {
  return (
    <FormStep title={`Modell für ${type.key}`} hint={geraete(count)}>
      {models.length > 0 && (
        <FixedChoice<"wahl" | "neu">
          label="Modell"
          wide
          hint="Du wählst es einmal je Typ. Beim nächsten Gerät dieses Typs ist es schon vorgewählt."
          value={choice.fresh ? "neu" : "wahl"}
          options={[
            { value: "wahl", label: "vorhandenes Modell" },
            { value: "neu", label: "neues Modell" },
          ]}
          onChange={(value) => onChange({ fresh: value === "neu" })}
        />
      )}
      {!choice.fresh ? (
        <ListChoice
          id={`typ-modell-${index}`}
          label="Welches Modell?"
          required
          error={problemFor(problems, `typ-modell-${index}`)}
          unit="Modelle"
          placeholder="Name des Modells …"
          options={models.map((entry) => ({
            id: entry.id,
            label: entry.name,
            detail: [`${heText(entry.units)} HE`, entry.ports_text].filter(Boolean).join(" · "),
          }))}
          value={choice.model}
          onChange={(model) => onChange({ model })}
        />
      ) : (
        <>
          <div className="form-grid">
            <TextField
              label="Name des Modells"
              id={`typ-name-${index}`}
              required
              max={80}
              value={choice.name}
              onChange={(name) => onChange({ name })}
              problems={problems}
            />
            <TextField
              label="Höhe in Höheneinheiten"
              id={`typ-hoehe-${index}`}
              required
              decimal
              max={4}
              info={index === 0 ? <InfoTip term="racks.he" /> : undefined}
              value={choice.units}
              onChange={(units) => onChange({ units })}
              problems={problems}
            />
            {type.kind === "switch" && type.ports > 0 && (
              <TextField
                label="Davon LWL-Anschlüsse"
                id={`typ-lwl-${index}`}
                required
                numeric
                max={3}
                hint={`Von ${type.ports} Anschlüssen, es sind die letzten.`}
                value={choice.light}
                onChange={(light) => onChange({ light })}
                problems={problems}
              />
            )}
          </div>
          <p className="field-hint">
            {type.ports > 0
              ? `Gelesen: ${type.ports_text}. Das Modell bekommt diese Anschlüsse; ändern kannst du sie später.`
              : "Anschlüsse hat die FortiGate nicht gemeldet. Trag sie später am Modell oder am Gerät ein."}
          </p>
        </>
      )}
    </FormStep>
  );
}
