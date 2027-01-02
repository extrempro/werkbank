import { errorText } from "../../api";
import type { FeedbackMessage } from "../../components/Feedback";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { siteById, SiteTag } from "../../components/SiteTag";
import { RACK_DEVICES_PATH } from "../../navigation";
import { replaceParams } from "../monitoring/fortigate/params";
import {
  exportCables,
  type Cable,
  type CableEnd,
  type CableNext,
  type Cables,
  type TechRoom,
} from "./api";
import { seatName } from "./cassettes";
import { CableSheet } from "./CableSheet";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { KindBar, kindPick } from "./KindBar";
import { CableIcon, deviceIcon, PlugTag, shortKind } from "./kindIcons";
import { placePicks } from "./placePicks";
import { fiberPick, fiberText, lookOf } from "./fiber";
import { GroupedList, type GroupDef, type SortDef } from "./GroupedList";
import { portTitle, roomLabel, roomPlace } from "./parts";

type Sort = "von" | "nach" | "bezeichnung" | "eingetragen";
type Group = "keine" | "raum" | "geraet" | "art";
/** Die Liste zeigt je Zeile einen Namen: was auf dem Kabel steht */
type Row = Cable & { name: string };

export const endTitle = (end: CableEnd) => portTitle(end.device, end.port);
const NO_LABEL = "Ohne Bezeichnung";
const text = (left: string, right: string) => left.localeCompare(right, "de", { numeric: true });
const letters = { up: "A bis Z", down: "Z bis A" };
const SORTS: SortDef<Row, Sort>[] = [
  {
    key: "von",
    label: "Von",
    ...letters,
    compare: (left, right) => text(endTitle(left.a), endTitle(right.a)),
  },
  {
    key: "nach",
    label: "Nach",
    ...letters,
    compare: (left, right) => text(endTitle(left.b), endTitle(right.b)),
  },
  {
    key: "bezeichnung",
    label: "Bezeichnung",
    ...letters,
    // Ohne Bezeichnung hinten
    compare: (left, right) =>
      left.label && right.label
        ? text(left.label, right.label)
        : Number(!left.label) - Number(!right.label),
  },
  {
    key: "eingetragen",
    label: "Eingetragen",
    up: "älteste zuerst",
    down: "neueste zuerst",
    compare: (left, right) => left.created_at.localeCompare(right.created_at),
  },
];
/** Beide Enden; gleich, außer bei einem Gerät ohne Rack */
const roomIds = ({ room_id: home, other_room_id: other }: Cable) =>
  other ? [home, other] : [home];
const roomOf = (rooms: readonly TechRoom[], id: number | null) =>
  rooms.find((room) => room.id === id);

/** Womit die Suche ein Patchkabel findet, auch über das, was hinter den Patchfeldern liegt */
export function cableTexts(cable: Cable, rooms: readonly TechRoom[]) {
  const onward = [cable.next, cable.back].filter((next) => next !== null);
  return [
    cable.label,
    cable.kind_text,
    fiberText(cable.fiber),
    cable.cassette && seatName(cable.cassette),
    ...[cable, ...onward].flatMap(({ room_id: id }) => {
      const room = roomOf(rooms, id);
      return room ? [roomLabel(room), roomPlace(room)] : [];
    }),
    ...[cable.a, cable.b, ...onward.map((next) => next.end)].flatMap((end) =>
      end ? [endTitle(end), end.label, end.place, end.plug] : [],
    ),
    ...onward.flatMap((next) => [...next.runs, next.access_point]),
  ];
}

/** Gerät, Anschluss, Platz und Stecker eines Endes */
function End({ end, kind }: { end: CableEnd; kind: string }) {
  return (
    <span className="cable-end">
      <Icon name={deviceIcon(end.device_kind)} />
      <span>
        <strong className="dns-wrap">{end.device}</strong>, {portTitle("", end.port)}
        <span className="cable-end-place">
          <span className="cell-sub">{end.place}</span>
          <PlugTag plug={end.plug} kind={kind} />
        </span>
      </span>
    </span>
  );
}

/** Letzte Station hinter einem Ende, auch der Access Point oder die Dose */
const farTitle = (end: CableEnd, next: CableNext | null) => {
  const last = next?.end ?? end;
  return (
    (next?.access_point && `Access Point ${next.access_point}`) ||
    (last.patch && last.label) ||
    last.device
  );
};

/** Wozu das Kabel gehört, wenn der Weg hinter einem Patchfeld weitergeht */
export function partOf({ a, b, next, back }: Cable): string {
  return next || back || (b.patch && b.label)
    ? `${farTitle(a, back)} bis ${farTitle(b, next)}`
    : "";
}

function Place({ cable, data }: { cable: Cable; data: Pick<Cables, "rooms" | "sites"> }) {
  const home = roomOf(data.rooms, cable.room_id);
  const other = roomOf(data.rooms, cable.other_room_id);
  return (
    <div className="cable-place">
      <span>
        {home ? roomLabel(home) : "Ohne Raum"}
        {other && ` und ${roomLabel(other)}`}
      </span>
      {home && <SiteTag site={siteById(data.sites, home.site_id)} small />}
    </div>
  );
}

/** Am Handy statt der Tabellenzeile: Bezeichnung, darunter beide Enden mit dem Kabel dazwischen */
function CableCard({
  cable,
  data,
  current,
  onOpen,
}: {
  cable: Row;
  data: Cables;
  current: boolean;
  onOpen: () => void;
}) {
  const home = roomOf(data.rooms, cable.room_id);
  const other = roomOf(data.rooms, cable.other_room_id);
  const rooms = [home, other].flatMap((room) => (room ? [roomLabel(room)] : []));
  return (
    <button
      type="button"
      className="cable-card"
      aria-haspopup="dialog"
      aria-current={current ? "true" : undefined}
      onClick={onOpen}
    >
      <span className="cable-card-head">
        <CableIcon kind={cable.kind} fiber={cable.fiber} />
        <strong className="dns-wrap">{cable.name}</strong>
        <span className="small">{fiberText(cable.fiber) || shortKind(cable.kind_text)}</span>
        {home && <SiteTag site={siteById(data.sites, home.site_id)} small />}
      </span>
      <span className="cable-card-ends" {...lookOf(cable.kind, cable.fiber)}>
        {[cable.a, cable.b].map((end) => (
          <span key={end.port_id}>
            <strong className="dns-wrap">{end.device}</strong>
            <span>{portTitle("", end.port)}</span>
            <PlugTag plug={end.plug} kind={cable.kind} />
          </span>
        ))}
      </span>
      <span className="small">
        {[rooms.join(" und ") || "Ohne Raum", partOf(cable)].filter(Boolean).join(" · ")}
      </span>
    </button>
  );
}

/** Reiter „Kabelliste“ der Seite „Kabel“: jedes Patchkabel für sich, mit seiner Bezeichnung vorn.
 *  Ein Klick zeigt den ganzen Weg im Blatt von rechts. */
export function CablesTab({
  data,
  round,
  search,
  selected,
  onMessage,
  onReload,
}: {
  data: Cables;
  /** zählt hoch, wenn sich etwas geändert hat */
  round: number;
  search: readonly [string, (value: string) => void];
  /** Kennung des Kabels im Blatt; 0: keins */
  selected: number;
  onMessage: (message: FeedbackMessage) => void;
  onReload: () => void;
}) {
  const { cables, rooms } = data;
  const phone = useMediaQuery(PHONE_QUERY);
  if (cables.length === 0) {
    return (
      <p className="panel panel-empty">
        Es ist noch kein Patchkabel eingetragen. Öffne ein Gerät unter{" "}
        <Link to={RACK_DEVICES_PATH}>Infrastruktur</Link>, klick auf einen Anschluss und verbinde
        ihn.
      </p>
    );
  }
  const rows = cables.map((cable): Row => ({ ...cable, name: cable.label || NO_LABEL }));
  const labels = new Map(rooms.map((room) => [room.id, roomLabel(room)]));
  const roomText = (row: Cable) => labels.get(row.room_id ?? 0) ?? "Ohne Raum";
  const groups: GroupDef<Row, Group>[] = [
    { key: "keine", label: "nicht gruppieren" },
    { key: "raum", label: "nach Raum", of: roomText },
    { key: "geraet", label: "nach Gerät", of: (row) => row.a.device },
    { key: "art", label: "nach Art", of: (row) => row.kind_text },
  ];
  const current = rows.find((row) => row.id === selected);
  const select = (id: number) => replaceParams({ auswahl: String(id) });
  const sheet = (shown: readonly Row[]) => {
    if (!current) {
      return null;
    }
    const at = shown.findIndex((row) => row.id === current.id);
    const stepTo = (index: number) => {
      const next = at < 0 ? undefined : shown[index];
      return next ? () => select(next.id) : null;
    };
    return (
      <CableSheet
        cable={current}
        room={roomText(current)}
        round={round}
        paging={{
          position: at + 1,
          total: shown.length,
          onPrev: stepTo(at - 1),
          onNext: stepTo(at + 1),
        }}
        onChanged={(message) => {
          onMessage({ kind: "status", text: message });
          onReload();
        }}
        onClose={() => replaceParams({ auswahl: "" })}
      />
    );
  };

  return (
    <>
      {selected > 0 && !current && (
        <p role="alert" className="panel panel-empty">
          Dieses Kabel gibt es nicht mehr.
        </p>
      )}
      <GroupedList<Row, Sort, Group>
        rows={rows}
        noun={["Patchkabel", "Patchkabel"]}
        storageKey="werkbank-patchkabel-ansicht"
        placeholder="Gerät, Anschluss, Bezeichnung …"
        search={search}
        searchIn={(row) => cableTexts(row, rooms)}
        filters={[
          { value: "alle", label: "Alle", test: () => true },
          { value: "ohne", label: NO_LABEL, test: (row) => !row.label, ifAny: true },
        ]}
        picks={[
          kindPick<Row>(),
          ...placePicks<Row>(
            data,
            rows,
            (row) => roomIds(row).map((id) => roomOf(rooms, id)),
            (row) => row.areas,
          ),
          fiberPick<Row>(rows, (row) => (row.kind === "lwl" ? [row.fiber] : [])),
        ]}
        chips={<KindBar kinds={rows.map((row) => row.kind)} />}
        sorts={SORTS}
        groups={groups}
        start={{ sort: { key: "bezeichnung", up: true }, group: "keine" }}
        title={{ label: "Bezeichnung", sort: "bezeichnung" }}
        lead={(row) => <CableIcon kind={row.kind} fiber={row.fiber} />}
        sub={(row) => (
          <div className="cell-sub">
            {[row.kind_text, fiberText(row.fiber), row.cassette && seatName(row.cassette)]
              .filter(Boolean)
              .join(", ")}
          </div>
        )}
        target={(row) => ({ open: () => select(row.id), current: row.id === selected })}
        card={
          phone
            ? (row) => (
                <CableCard
                  cable={row}
                  data={data}
                  current={row.id === selected}
                  onOpen={() => select(row.id)}
                />
              )
            : undefined
        }
        columns={[
          { label: "Von", sort: "von", cell: (row) => <End end={row.a} kind={row.kind} /> },
          { label: "Nach", sort: "nach", cell: (row) => <End end={row.b} kind={row.kind} /> },
          {
            label: "Raum",
            notBy: "raum",
            cell: (row) => <Place cable={row} data={data} />,
          },
          {
            label: "Teil der Verbindung",
            wide: true,
            info: <InfoTip term="racks.teil-der-verbindung" />,
            cell: (row) => partOf(row) || <span className="budget-muted">nur dieses Kabel</span>,
          },
        ]}
        onExport={(ids) =>
          void exportCables(ids).catch((problem: unknown) =>
            onMessage({
              kind: "alert",
              text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
            }),
          )
        }
        sheet={sheet}
      />
    </>
  );
}
