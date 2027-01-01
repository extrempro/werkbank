import { FiberField } from "./FiberField";
import { problemFor, Segmented, type Problem } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { FixedChoice, ListChoice } from "../../components/ListChoice";
import { Loading } from "../../components/Loading";
import type { Rack } from "./api";
import type { Size } from "./layout";
import { MountFields } from "./MountFields";
import { TextField } from "./parts";
import {
  effects,
  onlyInRack,
  type LinkWay,
  type OwnPort,
  type RoomChoice,
  type Seat,
  type SeatView,
  type SeatWay,
} from "./seat";

/** Auswahl aus allen Räumen der Standorte; solange sie laden, ein Hinweis darauf */
export function RoomField({
  rooms,
  failed = false,
  problems,
  value = "",
  onChange = () => undefined,
}: {
  /** aus `useRoomChoices` */
  rooms: readonly RoomChoice[] | null;
  failed?: boolean;
  problems: Problem[];
  value?: string;
  onChange?: (room: string) => void;
}) {
  if (failed) {
    return (
      <p role="alert" className="hint-box hint-bad field-wide">
        Die Räume konnten nicht geladen werden.
      </p>
    );
  }
  if (!rooms) {
    return <Loading text="Räume werden geladen …" />;
  }
  return (
    <ListChoice
      id="platz-raum"
      label="Raum"
      required
      error={problemFor(problems, "platz-raum")}
      hint="Alle Räume der Standorte. Büros erscheinen nur mit ihrer Nummer."
      unit="Räume"
      placeholder="Raum, Etage oder Standort …"
      options={rooms}
      value={value}
      onChange={onChange}
    />
  );
}

/** Raum, Stelle darin und womit das Gerät am Netz hängt */
function RoomFields({
  seat,
  view,
  kind,
  site,
  ports,
  problems,
  onChange,
}: {
  seat: Seat;
  view: SeatView;
  kind: string;
  site?: string;
  ports: readonly OwnPort[];
  problems: Problem[];
  onChange: (seat: Seat) => void;
}) {
  const { link, rooms } = view;
  const linked = ports.some((port) => port.connected);
  const heading = kind === "switch" ? "Uplink" : "Netzwerkkabel";
  if (!rooms) {
    return <RoomField rooms={rooms} failed={view.roomsFailed} problems={problems} />;
  }
  const effect = effects(view, kind, linked, site);
  return (
    <>
      <RoomField
        rooms={rooms}
        problems={problems}
        value={seat.room}
        onChange={(room) => onChange({ ...seat, room })}
      />
      <TextField
        id="platz-stelle"
        label="Wo im Raum (freiwillig)"
        wide
        hint="Zum Beispiel „Regal links neben der Tür“. Bitte keine Namen von Personen."
        max={80}
        value={seat.spot}
        onChange={(spot) => onChange({ ...seat, spot })}
      />
      {view.uplink ? (
        <FixedChoice<LinkWay>
          label={heading}
          wide
          hint={
            link === "patchfeld"
              ? "Die Leitung aus dem Raum endet hinten am Patchfeld. Ein Patchfeld im Büro brauchst du nicht."
              : link === "direkt"
                ? "Im selben Raum, oder wenn das Kabel ohne Patchfeld dorthin geht."
                : linked
                  ? "Was bis in den Raum reicht, bleibt verbunden."
                  : "Das geht jederzeit am Gerät."
          }
          value={link}
          options={[
            { value: "", label: linked ? "Bleibt, wie es ist" : "Später eintragen" },
            { value: "patchfeld", label: "Über ein Patchfeld" },
            { value: "direkt", label: "Direkt an ein Gerät" },
          ]}
          onChange={(value) => onChange({ ...seat, link: value, target: "" })}
        />
      ) : (
        <p className="small field-wide">Kabel und feste Leitungen trägst du danach am Gerät ein.</p>
      )}
      {link && <LinkFields {...{ seat, view, ports, problems, onChange }} />}
      {effect.length > 0 && (
        <p className="form-effect field-wide" role="status">
          <strong>Danach:</strong> {effect.join(" ")}
        </p>
      )}
    </>
  );
}

function LinkFields({
  seat,
  view,
  ports,
  problems,
  onChange,
}: {
  seat: Seat;
  view: SeatView;
  ports: readonly OwnPort[];
  problems: Problem[];
  onChange: (seat: Seat) => void;
}) {
  const { link, room, own, targets } = view;
  const panel = link === "patchfeld";
  const later = ports.some((port) => port.connected) ? "Bleibt, wie es ist" : "Später eintragen";
  const without = `Mit „${later}“ kannst du trotzdem speichern.`;
  return (
    <>
      <ListChoice
        id="platz-eigen"
        label="Anschluss am Gerät"
        required
        unit="Anschlüsse"
        placeholder="Nummer oder Bezeichnung …"
        options={ports.map((port, index) => ({
          id: index + 1,
          label: port.title,
          detail: port.connected ? `jetzt an ${port.connected}` : undefined,
        }))}
        value={own ? String(ports.indexOf(own) + 1) : ""}
        // Ohne Wahl gilt wieder der Vorschlag
        onChange={(value) => onChange({ ...seat, own: ports[Number(value) - 1]?.key ?? null })}
      />
      {!room && <p className="small field-wide">Wähl zuerst den Raum, dann das andere Ende.</p>}
      {room && view.targetsFailed && (
        <p role="alert" className="hint-box hint-bad field-wide">
          Die freien Anschlüsse konnten nicht geladen werden. {without}
        </p>
      )}
      {room && !targets && !view.targetsFailed && <Loading text="Anschlüsse werden geladen …" />}
      {targets?.length === 0 && (
        <p className="hint-box field-wide" id="platz-ziel" tabIndex={-1}>
          {panel
            ? "An diesem Standort ist hinten an keinem Patchfeld ein passender Anschluss frei."
            : "An diesem Standort gibt es keinen freien Anschluss, der passt."}{" "}
          {without}
        </p>
      )}
      {targets && targets.length > 0 && (
        <ListChoice
          key={link}
          id="platz-ziel"
          label={panel ? "Anschluss am Patchfeld" : "Anschluss am anderen Gerät"}
          required
          error={problemFor(problems, "platz-ziel")}
          unit="Anschlüsse"
          placeholder={panel ? "Patchfeld oder Nummer …" : "Gerät, Raum oder Nummer …"}
          options={targets}
          value={seat.target}
          onChange={(target) => onChange({ ...seat, target })}
        />
      )}
      {!panel && own?.kind === "lwl" && targets && targets.length > 0 && (
        <FiberField value={seat.fiber} onChange={(fiber) => onChange({ ...seat, fiber })} />
      )}
    </>
  );
}

export const WAYS: readonly { value: SeatWay; label: string }[] = [
  { value: "rack", label: "Im Rack" },
  { value: "raum", label: "Im Raum, ohne Rack" },
  { value: "offen", label: "Noch offen" },
];

/** Platz eines Geräts: im Rack, ohne Rack in einem Raum oder noch offen. */
export function SeatFields({
  seat,
  view,
  kind,
  racks,
  size,
  ports,
  own,
  site,
  name,
  problems,
  open = true,
  onChange,
}: {
  seat: Seat;
  /** aus `useSeat` */
  view: SeatView;
  kind: string;
  racks: readonly Rack[];
  size: Size | null;
  ports: readonly OwnPort[];
  /** Das Gerät selbst, wenn es schon eines gibt */
  own?: number;
  /** Bisheriger Standort */
  site?: string;
  name: string;
  problems: Problem[];
  /** „Noch offen“ anbieten; bei einem Gerät ohne Platz wäre das keine Änderung */
  open?: boolean;
  onChange: (seat: Seat) => void;
}) {
  const rackOnly = onlyInRack(kind);
  const ways = WAYS.filter(
    ({ value }) =>
      (value !== "raum" || !rackOnly) &&
      (value !== "offen" || open) &&
      (value !== "rack" || racks.length > 0 || rackOnly),
  );
  return (
    <>
      {ways.length > 1 && (
        <Segmented<SeatWay>
          label="Platz"
          wide
          info={<InfoTip term="racks.ohneRack" />}
          hint={rackOnly ? "Geräte dieser Art gibt es nur im Rack." : undefined}
          value={view.way}
          options={ways}
          onChange={(way) => onChange({ ...seat, way })}
        />
      )}
      {view.way === "rack" && (
        <MountFields
          mount={view.mount}
          kind={kind}
          racks={racks}
          free={view.free}
          sight={view.sight}
          size={size}
          own={own}
          name={name}
          problems={problems}
          onChange={(mount) => onChange({ ...seat, mount })}
        />
      )}
      {view.way === "raum" && (
        <RoomFields {...{ seat, view, kind, site, ports, problems, onChange }} />
      )}
      {view.way === "offen" && (
        <p className="small field-wide">
          Ohne Raum gibt es keinen Standort und kein Kabel. Das lässt sich später nachtragen.
        </p>
      )}
    </>
  );
}
