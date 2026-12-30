import { errorText } from "../../api";
import type { FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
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
import { placePicks } from "./placePicks";
import { GroupedList, type GroupDef, type SortDef } from "./GroupedList";
import { portTitle, roomLabel, roomPlace } from "./parts";

type Sort = "von" | "nach" | "bezeichnung" | "eingetragen";
type Group = "keine" | "raum" | "geraet" | "art";
/** Die Liste zeigt je Zeile einen Namen: das vordere Ende */
type Row = Cable & { name: string };

export const endTitle = (end: CableEnd) => portTitle(end.device, end.port);
const text = (left: string, right: string) => left.localeCompare(right, "de", { numeric: true });
const letters = { up: "A bis Z", down: "Z bis A" };
const SORTS: SortDef<Row, Sort>[] = [
  { key: "von", label: "Von", ...letters, compare: (left, right) => text(left.name, right.name) },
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
const KINDS = [
  { value: "kupfer", label: "Kupfer" },
  { value: "lwl", label: "LWL" },
  { value: "strom", label: "Strom" },
];
const other = (cable: Cable) => !KINDS.some(({ value }) => value === cable.kind);

const roomOf = (rooms: readonly TechRoom[], id: number | null) =>
  rooms.find((room) => room.id === id);

/** Womit die Suche ein Patchkabel findet, auch über das, was hinter den Patchfeldern liegt */
export function cableTexts(cable: Cable, rooms: readonly TechRoom[]) {
  const onward = [cable.next, cable.back].filter((next) => next !== null);
  return [
    cable.label,
    cable.kind_text,
    cable.cassette && seatName(cable.cassette),
    ...[cable, ...onward].flatMap(({ room_id: id }) => {
      const room = roomOf(rooms, id);
      return room ? [roomLabel(room), roomPlace(room)] : [];
    }),
    ...[cable.a, cable.b, ...onward.map((next) => next.end)].flatMap((end) =>
      end ? [endTitle(end), end.label, end.place] : [],
    ),
    ...onward.flatMap((next) => [...next.runs, next.access_point]),
  ];
}

/** Hinter einem Patchfeld: Gerät am anderen Ende der festen Leitung oder Access Point */
function Onward({ next, rooms }: { next: CableNext; rooms: readonly TechRoom[] }) {
  const { end, access_point: point } = next;
  if (!end) {
    return <>Access Point {point}</>;
  }
  const room = roomOf(rooms, next.room_id);
  return (
    <>
      {endTitle(end)}
      <div className="cell-sub">
        {[
          `über ${next.runs.join(", ")}`,
          room && roomLabel(room),
          point && `Access Point ${point}`,
          end.patch && end.label,
          end.patch && !end.label && !point && !next.plugged && "dort steckt noch nichts",
        ]
          .filter(Boolean)
          .join(", ")}
      </div>
    </>
  );
}

function Next({ cable, rooms }: { cable: Cable; rooms: readonly TechRoom[] }) {
  const { next, back, a, b } = cable;
  return (
    <>
      {next ? <Onward next={next} rooms={rooms} /> : (b.patch && b.label) || (!back && "–")}
      {back && (
        <div>
          <span className="cell-sub">Hinter {endTitle(a)}: </span>
          <Onward next={back} rooms={rooms} />
        </div>
      )}
    </>
  );
}

/** Reiter „Patchkabel“ der Seite „Kabel“; ein Klick zeigt den ganzen Weg im Blatt von rechts. */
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
  if (cables.length === 0) {
    return (
      <p className="panel panel-empty">
        Es ist noch kein Patchkabel eingetragen. Öffne ein Gerät unter{" "}
        <Link to={RACK_DEVICES_PATH}>Rack-Geräte</Link>, klick auf einen Anschluss und verbinde ihn.
      </p>
    );
  }
  const rows = cables.map((cable): Row => ({ ...cable, name: endTitle(cable.a) }));
  const labels = new Map(rooms.map((room) => [room.id, roomLabel(room)]));
  const roomText = (row: Cable) => labels.get(row.room_id ?? 0) ?? "Ohne Raum";
  const groups: GroupDef<Row, Group>[] = [
    { key: "keine", label: "nicht gruppieren" },
    { key: "raum", label: "nach Raum", of: roomText },
    { key: "geraet", label: "nach Gerät", of: (row) => row.a.device },
    { key: "art", label: "nach Art", of: (row) => row.kind_text },
  ];
  const used = new Set(rows.map((row) => row.room_id));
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
          ...KINDS.map(({ value, label }) => ({
            value,
            label,
            test: (row: Row) => row.kind === value,
          })),
          ...(rows.some(other) ? [{ value: "andere", label: "Andere", test: other }] : []),
        ]}
        more={{
          label: "Raum",
          options: rooms
            .filter((room) => used.has(room.id))
            .map((room) => ({ value: String(room.id), label: roomLabel(room) })),
          test: (row, value) => String(row.room_id) === value,
        }}
        picks={placePicks<Row>(
          data,
          rows,
          (row) => [roomOf(rooms, row.room_id)],
          (row) => row.areas,
        )}
        sorts={SORTS}
        groups={groups}
        start={{ sort: { key: "von", up: true }, group: "keine" }}
        title={{ label: "Von", sort: "von" }}
        sub={(row) => (
          <div className="cell-sub">
            {roomText(row)}, {row.a.place}
          </div>
        )}
        target={(row) => ({ open: () => select(row.id), current: row.id === selected })}
        columns={[
          {
            label: "Nach",
            sort: "nach",
            cell: (row) => (
              <>
                {endTitle(row.b)}
                <div className="cell-sub">{row.b.place}</div>
              </>
            ),
          },
          {
            label: "Weiter nach",
            info: <InfoTip term="racks.weiter-nach" />,
            cell: (row) => <Next cable={row} rooms={rooms} />,
          },
          { label: "Art", wide: true, cell: (row) => row.kind_text },
          {
            label: "Bezeichnung",
            sort: "bezeichnung",
            cell: (row) => (
              <>
                {row.label || "–"}
                {row.cassette && <div className="cell-sub">{seatName(row.cassette)}</div>}
              </>
            ),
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
