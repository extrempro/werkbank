import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { CreateActions } from "../../components/CreateActions";
import {
  ErrorSummary,
  problemFor,
  RequiredNote,
  Segmented,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { ListChoice } from "../../components/ListChoice";
import { Loading } from "../../components/Loading";
import { useDirty } from "../../components/useDirty";
import { RACK_DEVICES_PATH } from "../../navigation";
import { setLeaveGuard } from "../../router";
import { areaOptions, proposedArea } from "../network/ownArea";
import {
  createAccessPoint,
  deviceText,
  fetchSockets,
  heirOf,
  NAME_MAX,
  NOTE_MAX,
  roomAt,
  swapDevice,
  updateAccessPoint,
  type AccessPoint,
  type AccessPointDetail,
  type AccessPoints,
  type DeviceInput,
  type NewDevice,
  type PlanDevice,
  type Position,
  type Socket,
  type SocketPanel,
} from "../racks/accessPoints";
import { NoteField, TextField } from "../racks/parts";
import { POE_WAY_OUT } from "../racks/poe";
import type { Floor } from "./api";
import { roomTitle } from "./roomKinds";

const newOption = (device: NewDevice) => ({
  id: device.id,
  label: device.name || device.serial,
  detail: [
    device.model,
    device.serial,
    device.firewall,
    device.state === "offline" ? "offline" : "",
  ]
    .filter(Boolean)
    .join(" · "),
});

/** Name aus der FortiGate, solange ihn noch kein Platz trägt */
export function nameFrom(device: NewDevice | null, data: AccessPoints): string {
  const name = device?.name.slice(0, NAME_MAX) ?? "";
  const taken = data.places.some((place) => place.name.toLowerCase() === name.toLowerCase());
  return name && !taken ? name : data.next_name;
}

function HandFields({
  model,
  serial,
  problems,
  onModel,
  onSerial,
}: {
  model: string;
  serial: string;
  problems: Problem[];
  onModel: (value: string) => void;
  onSerial: (value: string) => void;
}) {
  return (
    <div className="form-grid">
      <TextField
        id="ap-modell"
        label="Modell"
        hint="Modell oder Seriennummer, am besten beides."
        max={80}
        value={model}
        onChange={onModel}
        problems={problems}
      />
      <TextField
        id="ap-serie"
        label="Seriennummer"
        hint="Meldet die FortiGate sie später, kommt der Status von dort."
        max={80}
        value={serial}
        onChange={onSerial}
        problems={problems}
      />
    </div>
  );
}

const HAND_MISSING: Problem = {
  id: "ap-modell",
  label: "Modell",
  text: "Trag Modell oder Seriennummer ein.",
};

function socketDetail(port: Socket): string {
  return [port.label, port.leads_to ? `führt zu ${port.leads_to}` : "nicht gesteckt", port.poe]
    .filter(Boolean)
    .join(" · ");
}

/** Was der gewählte Anschluss bedeutet, bevor man speichert */
function WireHint({ port, needsPoe }: { port: Socket | null; needsPoe: boolean }) {
  if (!port) {
    return <p className="small">Ohne Patchfeld geht es auch, dann fehlt nur der Weg zum Switch.</p>;
  }
  if (!port.leads_to) {
    return (
      <p className="hint-box">
        An diesem Anschluss steckt noch kein Kabel zum Switch. Speichern geht trotzdem.
      </p>
    );
  }
  const missing = needsPoe && !port.poe.startsWith("liefert");
  return (
    <p className={missing ? "hint-box hint-warn" : "hint-box"}>
      Führt zu {port.leads_to}
      {missing ? `. Dort ist kein PoE eingetragen. ${POE_WAY_OUT}` : `, ${port.poe || "ohne PoE"}.`}
    </p>
  );
}

function WireFields({
  panels,
  ownId,
  panel,
  port,
  needsPoe,
  problems,
  onPanel,
  onPort,
  onPoe,
}: {
  panels: SocketPanel[];
  /** Platz, der gerade bearbeitet wird: Sein eigener Anschluss gilt nicht als belegt */
  ownId: number | null;
  panel: string;
  port: string;
  needsPoe: boolean;
  problems: Problem[];
  onPanel: (value: string) => void;
  onPort: (value: string) => void;
  onPoe: (value: boolean) => void;
}) {
  const chosen = panels.find((entry) => String(entry.id) === panel);
  const taken = chosen?.ports.filter((entry) => entry.taken_by && entry.taken_by_id !== ownId);
  const free = chosen?.ports.filter((entry) => !taken?.includes(entry)) ?? [];
  return (
    <>
      {panels.length === 0 ? (
        <div className="hint-box field-wide" id="ap-patchfeld" tabIndex={-1}>
          <strong>Kein passendes Patchfeld.</strong> Zur Wahl steht nur eins, das in ein Rack
          eingebaut ist und einen Netzwerkanschluss ohne feste Leitung dahinter hat. Anlegen und
          einbauen kannst du es unter <Link to={RACK_DEVICES_PATH}>Infrastruktur</Link>.
        </div>
      ) : (
        <ListChoice
          id="ap-patchfeld"
          label="Patchfeld (freiwillig)"
          hint="Die nächstgelegenen stehen oben."
          unit="Patchfelder"
          placeholder="Patchfeld, Rack oder Raum …"
          none="noch nicht angeschlossen"
          options={panels.map((entry) => ({
            id: entry.id,
            label: entry.name,
            detail: [entry.room, entry.place, entry.same_floor ? "gleiche Etage" : ""]
              .filter(Boolean)
              .join(" · "),
          }))}
          value={panel}
          onChange={onPanel}
        />
      )}
      {chosen && (
        <ListChoice
          key={chosen.id}
          id="ap-anschluss"
          label="Anschluss am Patchfeld"
          required
          error={problemFor(problems, "ap-anschluss")}
          hint={
            taken && taken.length > 0
              ? `Schon belegt: ${taken.map((entry) => `${entry.name} (${entry.taken_by})`).join(", ")}`
              : undefined
          }
          unit="Anschlüsse"
          placeholder="Nummer oder Beschriftung …"
          options={free.map((entry) => ({
            id: entry.id,
            label: `Anschluss ${entry.name}`,
            detail: socketDetail(entry),
          }))}
          value={port}
          onChange={onPort}
        />
      )}
      <div className="ap-poe">
        <label className="check-label">
          <input
            type="checkbox"
            checked={needsPoe}
            onChange={(event) => onPoe(event.target.checked)}
          />
          Braucht Strom über das Netzwerkkabel (PoE)
        </label>
        <InfoTip term="racks.poe" />
      </div>
      <div role="status">
        {panels.length > 0 && (
          <WireHint
            port={free.find((entry) => String(entry.id) === port) ?? null}
            needsPoe={needsPoe}
          />
        )}
      </div>
    </>
  );
}

type Source = DeviceInput["source"];

/** Platz für einen Access Point anlegen oder seine Angaben ändern (im Fenster). */
export function AccessPointForm({
  floor,
  data,
  place = null,
  position = null,
  stock,
  toPort = false,
  onSaved,
  onCancel,
}: {
  floor: Floor;
  data: AccessPoints;
  /** null: neuer Platz */
  place?: AccessPointDetail | null;
  /** Stelle im Grundriss; null: Etage ohne Grundriss */
  position?: Position | null;
  /** Recht „IT-Bestand“: Die Notiz ist zu sehen */
  stock: boolean;
  /** „Anschluss wählen“: gleich zum Patchfeld springen */
  toPort?: boolean;
  onSaved: (saved: { id: number; name: string }, next: boolean) => void;
  onCancel: () => void;
}) {
  const [suggested, setSuggested] = useState(() => nameFrom(null, data));
  const [name, setName] = useState(place?.name ?? suggested);
  const [area, setArea] = useState(() =>
    place ? String(place.area?.id ?? "") : proposedArea(data.own_areas),
  );
  const [source, setSource] = useState<Source>(
    data.sees_new && data.new_devices.length === 0 ? "ohne" : "hand",
  );
  const [device, setDevice] = useState("");
  const [model, setModel] = useState("");
  const [serial, setSerial] = useState("");
  const [panels, setPanels] = useState<SocketPanel[] | null>(null);
  const [panel, setPanel] = useState("");
  const [port, setPort] = useState(place?.port ? String(place.port.id) : "");
  const [needsPoe, setNeedsPoe] = useState(place?.needs_poe ?? true);
  const [note, setNote] = useState(place?.note ?? "");
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useDirty([
    name === suggested ? "" : name,
    area,
    source,
    device,
    model,
    serial,
    port,
    needsPoe,
    note,
  ]);
  const ownPort = place?.port?.id ?? null;

  useEffect(() => {
    let active = true;
    fetchSockets(floor.id).then(
      (found) => {
        if (active) {
          setPanels(found);
          const own = found.find((entry) => entry.ports.some((one) => one.id === ownPort));
          setPanel(own ? String(own.id) : "");
        }
      },
      (problem: unknown) =>
        active && setFailure(errorText(problem, "Die Patchfelder konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [floor.id, ownPort]);

  const loaded = panels !== null;
  useEffect(() => {
    if (toPort && loaded) {
      const field = document.getElementById("ap-patchfeld");
      field?.focus({ preventScroll: true });
      field?.scrollIntoView?.({ block: "center" });
    }
  }, [toPort, loaded]);

  const pickDevice = (value: string) => {
    setDevice(value);
    const next = nameFrom(data.new_devices.find((one) => String(one.id) === value) ?? null, data);
    if (name === "" || name === suggested) {
      setName(next);
    }
    setSuggested(next);
  };

  const check = (): Problem[] => {
    const found: Problem[] = [];
    if (name.trim() === "") {
      found.push({ id: "ap-name", label: "Name", text: "Gib dem Access Point einen Namen." });
    }
    if (!area && data.areas.length > 0) {
      found.push({ id: "ap-bereich", label: "Bereich", text: "Wähl einen deiner Bereiche." });
    }
    if (!place && source === "fortigate" && !device) {
      found.push({ id: "ap-geraet", label: "Gerät", text: "Wähl das Gerät, das hier hängt." });
    }
    if (!place && source === "hand" && !model.trim() && !serial.trim()) {
      found.push(HAND_MISSING);
    }
    if (panel && !port) {
      found.push({ id: "ap-anschluss", label: "Anschluss", text: "Wähl den Anschluss." });
    }
    return found;
  };

  const save = (next: boolean) => {
    const found = check();
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    const input = {
      name: name.trim(),
      area_id: area ? Number(area) : null,
      port_id: port ? Number(port) : null,
      needs_poe: needsPoe,
      note: stock ? note : null,
    };
    const chosen: DeviceInput =
      source === "fortigate"
        ? { source, device_id: Number(device) }
        : source === "hand"
          ? { source, model: model.trim(), serial: serial.trim() }
          : { source };
    setBusy(true);
    setFailure(null);
    (place
      ? updateAccessPoint(place.id, input)
      : createAccessPoint({ ...input, floor_id: floor.id, position, device: chosen })
    ).then(
      ({ id }) => {
        setLeaveGuard(null);
        onSaved({ id, name: input.name }, next);
      },
      (problem: unknown) => {
        setFailure(errorText(problem, "Der Access Point ließ sich nicht speichern."));
        setBusy(false);
      },
    );
  };

  const room = position && roomAt(floor, position);
  const where = position ? (room ? roomTitle(room.name) : "außerhalb der Räume") : "ohne Grundriss";
  const sources: { value: Source; label: string }[] = [
    ...(data.new_devices.length > 0
      ? [{ value: "fortigate" as const, label: "Aus der FortiGate" }]
      : []),
    { value: "hand", label: "Von Hand" },
    { value: "ohne", label: "Noch keins" },
  ];

  return (
    <FormDialog
      title={place ? `${place.name} bearbeiten` : "Access Point eintragen"}
      sub={place ? `${floor.site} › ${floor.name}` : `${floor.site} › ${floor.name} · ${where}`}
      dirty={dirty}
      busy={busy}
      error={failure}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        save(false);
      }}
      actions={
        place || !position ? (
          <button type="submit" className="button button-primary" disabled={busy}>
            {place ? "Änderungen speichern" : "Eintragen"}
          </button>
        ) : (
          <CreateActions
            label="Eintragen"
            nextLabel="Eintragen und nächsten setzen"
            busy={busy}
            onNext={() => save(true)}
          />
        )
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      {!place && (
        <>
          <Segmented<Source>
            label="Gerät"
            info={<InfoTip term="racks.ap-geraet" />}
            value={source}
            options={sources}
            onChange={setSource}
            hint={
              source === "ohne"
                ? "Der Platz bleibt leer, das Gerät trägst du später ein."
                : undefined
            }
          />
          {source === "fortigate" && (
            <ListChoice
              id="ap-geraet"
              label="Noch nicht eingezeichnet"
              required
              error={problemFor(problems, "ap-geraet")}
              hint="Modell und Seriennummer kommen aus der FortiGate."
              unit="Geräte"
              placeholder="Name, Modell oder Seriennummer …"
              options={data.new_devices.map(newOption)}
              value={device}
              onChange={pickDevice}
            />
          )}
          {source === "hand" && (
            <HandFields
              model={model}
              serial={serial}
              problems={problems}
              onModel={setModel}
              onSerial={setSerial}
            />
          )}
        </>
      )}
      <TextField
        id="ap-name"
        label="Name"
        required
        hint={place ? "So, wie er am Gerät oder an der Decke steht." : "Vorschlag, änderbar."}
        max={NAME_MAX}
        value={name}
        onChange={setName}
        problems={problems}
      />
      {data.own_areas.length > 0 && (
        <ListChoice
          id="ap-bereich"
          label="Bereich"
          required
          error={problemFor(problems, "ap-bereich")}
          hint="Wer den Bereich pflegt, darf ihn ändern, verschieben und tauschen."
          unit="Bereiche"
          placeholder="Name des Bereichs …"
          options={areaOptions(data.own_areas)}
          value={area}
          onChange={setArea}
        />
      )}
      {panels === null ? (
        !failure && <Loading text="Patchfelder werden geladen …" />
      ) : (
        <WireFields
          panels={panels}
          ownId={place?.id ?? null}
          panel={panel}
          port={port}
          needsPoe={needsPoe}
          problems={problems}
          onPanel={(value) => {
            setPanel(value);
            setPort("");
          }}
          onPort={setPort}
          onPoe={setNeedsPoe}
        />
      )}
      {stock && <NoteField value={note} max={NOTE_MAX} onChange={setNote} />}
    </FormDialog>
  );
}

/** Was mit einem Gerät geschieht, das von seinem Platz genommen wird */
export function afterwards(device: PlanDevice): string {
  const name = device.serial || device.model;
  return device.by_hand || device.state === "fehlt"
    ? `${name} steht danach nur noch im Verlauf.`
    : `${name} steht danach wieder unter „Noch nicht eingezeichnet“.`;
}

type SwapSource = "neu" | "platz" | "hand";

/** Gerät an einem Platz tauschen oder einsetzen (im Fenster). */
export function SwapForm({
  place,
  data,
  onSaved,
  onCancel,
}: {
  place: AccessPoint;
  data: AccessPoints;
  onSaved: (message: string) => void;
  onCancel: () => void;
}) {
  const old = place.device;
  const heir = heirOf(data, place.id);
  const others = data.places.filter(
    (entry) => entry.id !== place.id && entry.can_edit && entry.device,
  );
  const sources: { value: SwapSource; label: string }[] = [
    ...(data.new_devices.length > 0 ? [{ value: "neu" as const, label: "Neues Gerät" }] : []),
    ...(others.length > 0 ? [{ value: "platz" as const, label: "Von anderem Platz" }] : []),
    { value: "hand", label: "Von Hand" },
  ];
  const [source, setSource] = useState<SwapSource>(sources[0]?.value ?? "hand");
  const [device, setDevice] = useState(heir ? String(heir.id) : "");
  const [other, setOther] = useState("");
  const [model, setModel] = useState("");
  const [serial, setSerial] = useState("");
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useDirty([source, device, other, model, serial]);
  const partner = others.find((entry) => String(entry.id) === other) ?? null;
  // Das neue Gerät mit gleichem Namen steht oben, danach die von Firewalls dieses Standorts
  const rank = (entry: NewDevice) =>
    entry.id === heir?.id ? 2 : Number(entry.site_ids.includes(place.site_id));
  const fresh = [...data.new_devices].sort((a, b) => rank(b) - rank(a));

  const summary = (() => {
    if (source === "platz") {
      if (!partner?.device) {
        return "";
      }
      return old
        ? `Beide wechseln: ${deviceText(partner.device)} kommt zu ${place.name}, ${deviceText(old)} zu ${partner.name}. Namen, Lage und Anschlüsse bleiben.`
        : `${deviceText(partner.device)} kommt zu ${place.name}, der Platz ${partner.name} ist danach leer.`;
    }
    return old ? afterwards(old) : "";
  })();

  const save = () => {
    const id = source === "neu" ? device : source === "platz" ? partner?.device?.id : null;
    const missing: Problem[] =
      source === "hand"
        ? model.trim() || serial.trim()
          ? []
          : [HAND_MISSING]
        : id
          ? []
          : [{ id: "ap-tausch", label: "Gerät", text: "Wähl das Gerät, das jetzt hier hängt." }];
    setProblems(missing);
    if (missing.length > 0) {
      return;
    }
    setBusy(true);
    setFailure(null);
    swapDevice(
      place.id,
      source === "hand"
        ? { source, model: model.trim(), serial: serial.trim() }
        : {
            source: "fortigate",
            device_id: Number(id),
            ...(source === "platz" && partner && { from_place_id: partner.id }),
          },
    ).then(
      () => {
        setLeaveGuard(null);
        onSaved(
          partner && source === "platz" && old
            ? `${place.name} und ${partner.name} haben die Geräte gewechselt.`
            : `Das Gerät hängt jetzt bei ${place.name}.`,
        );
      },
      (problem: unknown) => {
        setFailure(errorText(problem, "Der Tausch ließ sich nicht speichern."));
        setBusy(false);
      },
    );
  };

  return (
    <FormDialog
      narrow
      title={`${place.name}: Gerät ${old ? "tauschen" : "einsetzen"}`}
      sub={old ? `Bisher ${deviceText(old)}` : "Der Platz ist leer."}
      dirty={dirty}
      busy={busy}
      error={failure}
      summary={summary || undefined}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          {old ? "Tauschen" : "Einsetzen"}
        </button>
      }
    >
      <ErrorSummary problems={problems} />
      {sources.length > 1 && (
        <Segmented<SwapSource>
          label="Welches Gerät hängt jetzt hier?"
          value={source}
          options={sources}
          onChange={setSource}
        />
      )}
      {source === "neu" && (
        <ListChoice
          id="ap-tausch"
          label="Noch nicht eingezeichnet"
          required
          error={problemFor(problems, "ap-tausch")}
          unit="Geräte"
          placeholder="Name, Modell oder Seriennummer …"
          options={fresh.map(newOption)}
          value={device}
          onChange={setDevice}
        />
      )}
      {source === "platz" && (
        <ListChoice
          id="ap-tausch"
          label="Platz"
          required
          error={problemFor(problems, "ap-tausch")}
          unit="Plätze"
          placeholder="Name, Etage oder Seriennummer …"
          options={others.map((entry) => ({
            id: entry.id,
            label: entry.name,
            detail: [
              entry.device && deviceText(entry.device),
              entry.device?.firewall,
              entry.site,
              entry.floor,
            ]
              .filter(Boolean)
              .join(" · "),
          }))}
          value={other}
          onChange={setOther}
        />
      )}
      {source === "hand" && (
        <HandFields
          model={model}
          serial={serial}
          problems={problems}
          onModel={setModel}
          onSerial={setSerial}
        />
      )}
    </FormDialog>
  );
}
