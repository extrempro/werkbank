import { SiteBar, siteMark, SiteTag } from "../../components/SiteTag";
import { useEffect, useState, type ReactNode } from "react";
import { errorText } from "../../api";
import { Loading } from "../../components/Loading";
import { leaveMessage } from "../../components/nextMessage";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { INVENTORY_LOCATIONS_PATH, RACK_DEVICES_PATH } from "../../navigation";
import { navigate, useSearchParam } from "../../router";
import { readView, saveView } from "../../views";
import { replaceParams } from "../monitoring/fortigate/params";
import { exportRacks, fetchRacks, roomPath, type ListedRack, type RacksData } from "./api";
import type { Chosen } from "../network/ownArea";
import { BulkBar } from "./BulkBar";
import { GroupedList, type GroupDef, type SortDef } from "./GroupedList";
import { Responsible, responsibleGroup, responsibleHead } from "../network/Responsible";
import { RackForm } from "./RackForm";
import { RackFilterBar, RackViews } from "./RackFilterBar";
import { useRackFilter, type PageView, type RackFilter } from "./rackFilter";
import { RacksOverview } from "./RacksOverview";
import { freeOf, slotHits } from "./rackSpace";
import { byRank, roomRanks } from "./rackOrder";
import { heText } from "./layout";
import { kindText } from "./parts";

type Sort = "platz" | "name" | "belegung" | "luecke" | "eingetragen";
type Group = "raum" | "standort" | "bereich" | "zustaendig" | "keine";

const share = (rack: ListedRack) => rack.used / rack.units;
const sortsWith = (ranks: ReadonlyMap<number, number>): SortDef<ListedRack, Sort>[] => [
  {
    key: "platz",
    label: "Raum und Platz",
    up: "wie in der Übersicht",
    down: "umgekehrt",
    compare: byRank(ranks),
  },
  {
    key: "name",
    label: "Name",
    up: "A bis Z",
    down: "Z bis A",
    compare: (left, right) => left.name.localeCompare(right.name, "de", { numeric: true }),
  },
  {
    key: "belegung",
    label: "Belegung",
    up: "leerste zuerst",
    down: "vollste zuerst",
    compare: (left, right) => share(left) - share(right),
  },
  {
    key: "luecke",
    label: "Platz am Stück",
    up: "kleinster zuerst",
    down: "größter zuerst",
    compare: (left, right) => left.gap - right.gap,
  },
  {
    key: "eingetragen",
    label: "Eingetragen",
    up: "älteste zuerst",
    down: "neueste zuerst",
    compare: (left, right) => left.created_at.localeCompare(right.created_at),
  },
];
/** Köpfe nach Raum und Standort tragen die Marke, dafür fehlt die Spalte „Standort“ */
const groupsWith = (
  ranks: ReadonlyMap<number, number>,
  tag: (rack: ListedRack) => ReactNode,
): GroupDef<ListedRack, Group>[] => [
  {
    key: "raum",
    label: "nach Raum",
    // Gruppen stehen nach diesem Text: Raumnummern wiederholen sich in jedem Standort
    of: (rack) => String(ranks.get(rack.room.id) ?? "").padStart(6, "0"),
    head: (rack) => (
      <span className="rack-room-head">
        {rack.room.name} · {rack.room.section} › {rack.room.floor} {tag(rack)}
      </span>
    ),
  },
  { key: "standort", label: "nach Standort", of: (rack) => rack.room.site, head: tag },
  { key: "bereich", label: "nach Bereich", of: (rack) => rack.area?.name ?? "Ohne Bereich" },
  {
    key: "zustaendig",
    label: "nach Abteilung",
    of: (rack) => responsibleGroup(rack.responsible),
    head: (rack) => responsibleHead(rack.responsible),
  },
  { key: "keine", label: "nicht gruppieren" },
];

const VIEW_KEY = "werkbank-racks-seite";
const viewOf = (value: string | null): PageView | null =>
  value === "racks" || value === "raeume" ? value : null;

/**
 * Übersicht oder Tabelle: in der Adresse (`?liste=racks`) und am Konto gemerkt. Links mit Suche
 * oder Filter öffnen die Tabelle, z. B. „ohne Bereich“ aus den Bereichen: Dort wird bearbeitet.
 */
function usePageView() {
  const address = viewOf(useSearchParam("liste"));
  const [forRacks] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    return query.has("ansicht") || query.has("q");
  });
  const [stored, setStored] = useState<PageView | null>(() => viewOf(readView(VIEW_KEY)));
  const change = (value: PageView) => {
    setStored(value);
    saveView(VIEW_KEY, value);
    replaceParams({ liste: value });
  };
  return [address ?? (forRacks ? "racks" : (stored ?? "raeume")), change] as const;
}

/** Alle Racks zum Sortieren, Bearbeiten und Exportieren */
function RackTable({
  data,
  filter,
  views,
  onExport,
  onMessage,
  onDone,
}: {
  data: RacksData;
  filter: RackFilter;
  views: ReactNode;
  onExport: (ids: number[] | null) => void;
  onMessage: (message: FeedbackMessage) => void;
  onDone: () => void;
}) {
  const tag = ({ room }: ListedRack, small = false) => (
    <SiteTag site={siteMark(data.sites, { id: room.site_id, name: room.site })} small={small} />
  );
  const ranks = roomRanks(data.rooms);
  return (
    <GroupedList<ListedRack, Sort, Group>
      rows={filter.hits}
      noun={["Rack", "Racks"]}
      storageKey="werkbank-racks-ansicht"
      frame={{
        bar: ({ fields, changed, reset }) => (
          <RackFilterBar filter={filter} fields={fields} changed={changed} onReset={reset} />
        ),
        lead: views,
        key: filter.key,
        filtered: filter.filtered,
      }}
      sorts={sortsWith(ranks)}
      groups={groupsWith(ranks, (rack) => tag(rack, true))}
      // Nach Raum bekäme fast jedes Rack einen eigenen Kopf: Viele Räume haben nur eins
      start={{ sort: { key: "platz", up: true }, group: "standort" }}
      compact
      title={{ label: "Rack", sort: "name" }}
      sub={(rack, _inStack, group) =>
        group !== "raum" && (
          <div className="cell-sub when-narrow dns-wrap">
            {rack.room.name} · {rack.room.section} › {rack.room.floor}{" "}
            {group !== "standort" && tag(rack, true)}
          </div>
        )
      }
      target={(rack) => ({ to: roomPath(rack.room.id, { rack: rack.id }) })}
      columns={[
        {
          label: "Zuständig",
          noCard: true,
          notBy: "zustaendig",
          cell: (rack) => <Responsible value={rack.responsible} />,
        },
        { label: "Standort", wide: true, notBy: ["raum", "standort"], cell: (rack) => tag(rack) },
        {
          label: "Raum",
          wide: true,
          notBy: "raum",
          cell: (rack) => (
            <>
              {rack.room.name}
              <div className="cell-sub">
                {kindText(rack.room)}, {rack.room.section} › {rack.room.floor}
              </div>
            </>
          ),
        },
        {
          label: "Belegt",
          sort: "belegung",
          cell: (rack) => (
            <div className="rack-fill">
              <div>
                {heText(rack.used)} von {rack.units} HE
                {/* In der kurzen Karte fehlt die Spaltenüberschrift */}
                <span className="card-word"> belegt</span>
              </div>
              <span aria-hidden="true">
                <i style={{ width: `${share(rack) * 100}%` }} />
              </span>
            </div>
          ),
        },
        {
          label: "Platz am Stück",
          sort: "luecke",
          cell: (rack) =>
            rack.gap === 0 ? (
              "voll"
            ) : (
              <>
                {heText(rack.gap)} HE
                <div className="cell-sub">{heText(freeOf(rack))} HE frei</div>
              </>
            ),
        },
        {
          label: "Geräte",
          noCard: true,
          cell: (rack) => {
            const hits = slotHits(rack, filter.search);
            return (
              <>
                {rack.devices}
                {hits.length > 0 && (
                  <div className="cell-sub dns-wrap rack-hits">
                    {hits
                      .slice(0, 3)
                      .map((slot) => slot.name)
                      .join(", ")}
                    {hits.length > 3 && `, + ${hits.length - 3} weitere`}
                  </div>
                )}
              </>
            );
          },
        },
        ...(data.areas.length > 0
          ? [
              {
                label: "Bereich",
                noCard: true,
                notBy: "bereich",
                cell: (rack: ListedRack) =>
                  rack.area?.name ?? <span className="budget-muted">–</span>,
              },
            ]
          : []),
      ]}
      canPick={(rack) => rack.can_edit}
      onExport={onExport}
      selectionBar={(selection, total) => (
        <BulkBar
          kind="rack"
          selection={selection}
          total={total}
          rights={data}
          onExport={onExport}
          onMessage={onMessage}
          onDone={onDone}
        />
      )}
    />
  );
}

/** IT-Bestand › Racks: die Technikräume mit ihren Racks, auf Wunsch alle Racks als Tabelle. */
export function RacksPage() {
  const [data, setData] = useState<RacksData | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [created, setCreated] = useState<{
    round: number;
    notice: string | null;
    room?: number;
    kept?: Chosen;
  }>({
    round: 0,
    notice: null,
  });
  const selected = useSearchParam("auswahl");
  const [chosen, setView] = usePageView();
  // Ohne Rack gibt es keine Tabelle, auch wenn sie gemerkt ist
  const view = data?.racks.length === 0 ? "raeume" : chosen;
  const filter = useRackFilter(data, view);

  useEffect(() => {
    let active = true;
    fetchRacks().then(
      (result) => {
        if (active) {
          setData(result);
          setFailed(false);
        }
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [round]);

  const reload = () => setRound((current) => current + 1);
  const close = () => {
    setCreated({ round: 0, notice: null });
    replaceParams({ auswahl: "" });
  };
  const exportRows = (ids: number[] | null) =>
    void exportRacks(ids).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  const canCreate = (data?.can_create ?? false) && (data?.rooms.length ?? 0) > 0;

  const table = data !== null && view === "racks";
  const views = data && <RackViews data={data} filter={filter} view={view} onView={setView} />;

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Racks &amp; Kabel</p>
          <h1>Racks</h1>
          <p className="page-sub">
            Racks in Serverräumen und Etagenverteilern. Was darin steckt, findest du auch unter{" "}
            <Link to={RACK_DEVICES_PATH}>Infrastruktur</Link>.
          </p>
        </div>
        {canCreate && (
          <button
            type="button"
            className="button button-primary"
            onClick={() => replaceParams({ auswahl: "neu" })}
          >
            Rack anlegen
          </button>
        )}
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Racks konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data && data.areas.length > 0 && !data.can_manage && (
        <p className="small">
          {data.own_areas.length > 0
            ? `Du pflegst: ${data.own_areas.map((area) => area.name).join(", ")}.`
            : "Du siehst alle Racks. Pflegen kannst du sie, wenn dir ein Bereich freigegeben ist."}{" "}
          <InfoTip term="racks.bereich" />
        </p>
      )}
      {data && data.rooms.length === 0 && (
        <p className="panel panel-empty">
          Racks stehen in Serverräumen und Etagenverteilern, bisher ist kein Raum so gekennzeichnet.
          Das macht unter <Link to={INVENTORY_LOCATIONS_PATH}>Standorte</Link>, wer sie verwalten
          darf: beim Einzeichnen oder später am Raum unter „Art des Raums“.
        </p>
      )}
      {data && data.rooms.length > 0 && data.racks.length === 0 && (
        <p className="panel panel-empty">
          Es ist noch kein Rack eingetragen.{canCreate && " Leg das erste an."}
        </p>
      )}
      {data && data.rooms.length > 0 && (
        <SiteBar
          value={filter.site}
          onChange={filter.setSite}
          sites={filter.sites}
          total={filter.total}
        />
      )}
      {data && data.rooms.length > 0 && !table && (
        <>
          <RackFilterBar filter={filter} />
          {views}
          <RacksOverview filter={filter} sites={data.sites} />
        </>
      )}
      {data && table && (
        <RackTable
          data={data}
          filter={filter}
          views={views}
          onExport={exportRows}
          onMessage={setMessage}
          onDone={reload}
        />
      )}
      {data && canCreate && selected === "neu" && (
        <RackForm
          key={created.round}
          rack={null}
          rooms={data.rooms}
          rights={data}
          room={created.room}
          notice={created.notice}
          kept={created.kept}
          onCancel={close}
          onSaved={(saved, next, kept) => {
            const done = `Rack ${saved.name} ist angelegt.`;
            if (next) {
              setCreated({ round: created.round + 1, notice: done, room: saved.room, kept });
            } else {
              // Gleich ins neue Rack, um Geräte einzusetzen
              leaveMessage(done);
              navigate(roomPath(saved.room, { rack: saved.id }));
              return;
            }
            reload();
          }}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
