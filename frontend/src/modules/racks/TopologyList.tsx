import { useState } from "react";
import { TodoPill } from "../../components/TodoPanel";
import { DetailSheet } from "../../components/DetailSheet";
import { GroupedList, type GroupDef, type SortDef } from "./GroupedList";
import {
  exitText,
  counted,
  endsText,
  isMerged,
  kindText,
  membersIn,
  placeText,
  sectionText,
  type Net,
  type NetRoom,
  type NetUnit,
  type Seen,
} from "./topology";
import { DeviceLinks, RoomFacts } from "./TopologyFacts";
import { UnitBody, useDetails, type UnitTab } from "./TopologyUnit";

/** Angaben wie in der Karte am Netzplan; Knöpfe hat das Blatt selbst */
/** Bleibt beim Blättern stehen, damit der Reiter derselbe bleibt */
function SheetUnit(
  props: Pick<Parameters<typeof UnitBody>[0], "net" | "unit" | "onRoom" | "onUnit">,
) {
  const [tab, setTab] = useState<UnitTab>("ueberblick");
  return <UnitBody {...props} tab={tab} onTab={setTab} details={useDetails(props.unit)} />;
}

type Sort = "ort" | "name" | "an" | "zweit" | "daran" | "aus";
type Group = "raum" | "abschnitt" | "an" | "keine";

const direct = (unit: NetUnit) => (unit.end_devices ?? 0) + unit.access_points + unit.devices;

/** Woran das Gerät hängt: Name und Anschlüsse */
function Way({ seen, note }: { seen: Seen; note?: string }) {
  return (
    <>
      <span className="dns-wrap">{seen.other.name}</span>
      <div className="cell-sub">{endsText(seen)}</div>
      {note && <div className="cell-sub">{note}</div>}
      {seen.link.status === "unbestaetigt" && <div className="cell-sub">nicht bestätigt</div>}
    </>
  );
}

function Direct({ unit }: { unit: NetUnit }) {
  const parts = [
    unit.end_devices !== null && counted(unit.end_devices, "Endgerät", "Endgeräte"),
    unit.access_points > 0 && counted(unit.access_points, "Access Point", "Access Points"),
    unit.devices > 0 && counted(unit.devices, "Infrastruktur-Gerät", "Infrastruktur-Geräte"),
  ].filter((part) => part !== false);
  return parts.length === 0 ? "–" : parts.map((part) => <div key={part}>{part}</div>);
}

function Lost({ unit }: { unit: NetUnit }) {
  if (unit.depth === null) {
    return <span className="budget-muted">nicht bekannt</span>;
  }
  const text = (count: number) =>
    count > 0 ? (
      <strong className="topo-lost">
        {counted(count, "weiteres Gerät", "weitere Geräte")} ohne Netz
      </strong>
    ) : (
      "nur was direkt daran hängt"
    );
  if (!unit.ha) {
    return text(unit.lost.length);
  }
  return (
    <>
      {membersIn(unit).map(({ device_id, name, lost }) => (
        <div key={device_id}>
          {isMerged(unit) ? `nur ${name}: ` : "allein: "}
          {lost.length > 0 ? text(lost.length) : "der Verbund läuft weiter"}
        </div>
      ))}
      <div>ganzer Verbund: {text(unit.ha.lost.length)}</div>
    </>
  );
}

/** Alle Geräte des Netzplans als Liste: woran sie hängen, was daran hängt, was mit ihnen ausfällt */
export function TopologyList({
  net,
  vlan,
  selected,
  room,
  onSelect,
  onRoom,
  onPlan,
  onExport,
}: {
  net: Net;
  vlan: ReadonlySet<number> | null;
  selected: NetUnit | null;
  /** Raum, dessen Ausfall zu sehen ist */
  room: NetRoom | null;
  onSelect: (id: number | null) => void;
  onRoom: (id: number) => void;
  /** Gerät im Netzplan zeigen */
  onPlan: () => void;
  onExport: (ids: number[] | null) => void;
}) {
  const { units } = net.data;
  const rows = vlan ? units.filter((unit) => vlan.has(unit.id)) : units;
  const place = new Map(units.map((unit, index) => [unit.id, index]));
  const upper = (unit: NetUnit, index: number) => net.up(unit)[index]?.other.name ?? "";
  // Wer nichts hat, steht hinten
  const byText = (textOf: (unit: NetUnit) => string) => (a: NetUnit, b: NetUnit) => {
    const [left, right] = [textOf(a), textOf(b)];
    return left && right
      ? left.localeCompare(right, "de", { numeric: true })
      : Number(!left) - Number(!right);
  };
  const letters = { up: "A bis Z", down: "Z bis A" };
  const numbers = { up: "wenige zuerst", down: "viele zuerst" };
  const sorts: SortDef<NetUnit, Sort>[] = [
    {
      key: "ort",
      label: "Ort",
      up: "wie im Gebäude",
      down: "umgekehrt",
      compare: (a, b) => (place.get(a.id) ?? 0) - (place.get(b.id) ?? 0),
    },
    { key: "name", label: "Gerät", ...letters, compare: byText((unit) => unit.name) },
    { key: "an", label: "Hängt an", ...letters, compare: byText((unit) => upper(unit, 0)) },
    {
      key: "zweit",
      label: "Zweite Leitung",
      ...letters,
      compare: byText((unit) => upper(unit, 1)),
    },
    { key: "daran", label: "Direkt daran", ...numbers, compare: (a, b) => direct(a) - direct(b) },
    {
      key: "aus",
      label: "Fällt es aus",
      ...numbers,
      compare: (a, b) => a.lost.length - b.lost.length,
    },
  ];
  const groups: GroupDef<NetUnit, Group>[] = [
    {
      key: "raum",
      label: "nach Raum",
      of: ({ room }) => (room ? `${placeText(room)}, ${room.name}` : "Ohne Raum"),
    },
    {
      key: "abschnitt",
      label: "nach Abschnitt",
      of: ({ room }) => (room ? sectionText(room) : "Ohne Raum"),
    },
    {
      key: "an",
      label: "nach „Hängt an“",
      of: (unit) => (upper(unit, 0) ? `Hängt an ${upper(unit, 0)}` : "Oben oder ohne Verbindung"),
    },
    { key: "keine", label: "nicht gruppieren" },
  ];

  return (
    <GroupedList<NetUnit, Sort, Group>
      rows={rows}
      noun={["Gerät", "Geräte"]}
      storageKey="werkbank-netzplan-ansicht"
      placeholder="Name, Raum, Modell, hängt an …"
      searchIn={(unit) => [
        unit.name,
        unit.model,
        kindText(unit),
        unit.room?.name,
        unit.room && placeText(unit.room),
        ...net.up(unit).map(({ other }) => other.name),
        ...net.tunnels(unit).flatMap(({ name, own }) => [name, ...own]),
      ]}
      filters={[
        { value: "alle", label: "Alle", test: () => true },
        {
          value: "eine",
          label: "Nur eine Leitung",
          test: (unit) =>
            unit.kind === "switch" && unit.up.length === 1 && net.peers(unit).length === 0,
        },
        { value: "reihe", label: "In Reihe", test: (unit) => net.inRow(unit) },
        { value: "ohne", label: "Ohne Verbindung", test: (unit) => unit.depth === null },
        { value: "klaeren", label: "Zu klären", test: (unit) => net.issues(unit).length > 0 },
      ]}
      sorts={sorts}
      groups={groups}
      start={{ sort: { key: "ort", up: true }, group: "raum" }}
      title={{ label: "Gerät", sort: "name" }}
      sub={(unit) => (
        <>
          <div className="cell-sub">{kindText(unit)}</div>
          {net.issues(unit).length > 0 && <TodoPill count={net.issues(unit).length} />}
        </>
      )}
      target={(unit) => ({ open: () => onSelect(unit.id), current: unit.id === selected?.id })}
      sheet={(shown) => {
        if (room) {
          return (
            <DetailSheet label={room.room.name} onClose={() => onSelect(null)}>
              <div className="detail-body topo-sheet">
                <header>
                  <p className="module-label">Raum, {placeText(room.room)}</p>
                  <h2 className="dns-wrap">{room.room.name}</h2>
                </header>
                <RoomFacts net={net} room={room} onUnit={onSelect} />
                <div className="actions">
                  <button type="button" className="button button-primary" onClick={onPlan}>
                    Im Netzplan zeigen
                  </button>
                </div>
              </div>
            </DetailSheet>
          );
        }
        if (!selected) {
          return null;
        }
        const at = shown.findIndex((unit) => unit.id === selected.id);
        const step = (index: number) => {
          const next = at < 0 ? undefined : shown[index];
          return next ? () => onSelect(next.id) : null;
        };
        return (
          <DetailSheet
            label={selected.name}
            onClose={() => onSelect(null)}
            paging={{
              position: at + 1,
              total: shown.length,
              onPrev: step(at - 1),
              onNext: step(at + 1),
            }}
            foot={
              <>
                <button type="button" className="button button-primary" onClick={onPlan}>
                  Im Netzplan zeigen
                </button>
                <DeviceLinks unit={selected} />
              </>
            }
          >
            <div className="detail-body topo-sheet">
              <header>
                <p className="module-label">{kindText(selected)}</p>
                <h2 className="dns-wrap">{selected.name}</h2>
              </header>
              <SheetUnit net={net} unit={selected} onRoom={onRoom} onUnit={onSelect} />
            </div>
          </DetailSheet>
        );
      }}
      columns={[
        {
          label: "Ort",
          sort: "ort",
          wide: true,
          cell: ({ room }) =>
            room ? (
              <>
                {room.name}
                <div className="cell-sub">{placeText(room)}</div>
              </>
            ) : (
              "–"
            ),
        },
        {
          label: "Hängt an",
          sort: "an",
          cell: (unit) => {
            const [first] = net.up(unit);
            if (first) {
              return <Way seen={first} note={net.inRow(unit) ? "in Reihe" : undefined} />;
            }
            return unit.depth === null && net.tunnels(unit).length === 0 && !exitText(unit) ? (
              <span className="budget-muted">nicht bekannt</span>
            ) : (
              <>
                {unit.depth === null ? "keine Leitung bekannt" : "oben im Plan"}
                {exitText(unit) && <div className="cell-sub">{exitText(unit)}</div>}
                {net.tunnels(unit).map(({ other, name, way, kind }) => (
                  <div key={`${other.id}-${kind}`} className="cell-sub">
                    VPN zu {name}
                    {way && `, über ${way}`}
                  </div>
                ))}
              </>
            );
          },
        },
        {
          label: "Zweite Leitung",
          sort: "zweit",
          cell: (unit) => {
            const second = net.up(unit)[1] ?? (unit.up.length > 0 ? net.peers(unit)[0] : undefined);
            return second ? (
              <Way seen={second} />
            ) : unit.up.length > 0 ? (
              <span className="budget-muted">keine</span>
            ) : (
              "–"
            );
          },
        },
        {
          label: "Direkt daran",
          sort: "daran",
          wide: true,
          cell: (unit) => <Direct unit={unit} />,
        },
        { label: "Fällt es aus", sort: "aus", cell: (unit) => <Lost unit={unit} /> },
      ]}
      onExport={(ids) => onExport(ids ?? (vlan ? rows.map((unit) => unit.id) : null))}
    />
  );
}
