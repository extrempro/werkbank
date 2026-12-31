import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { Loading } from "../../components/Loading";
import { leaveMessage } from "../../components/nextMessage";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Segmented } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { placePicks } from "./placePicks";
import { INVENTORY_LOCATIONS_PATH, RACK_DEVICES_PATH } from "../../navigation";
import { navigate, useSearchParam } from "../../router";
import { readView, saveView } from "../../views";
import { replaceParams } from "../monitoring/fortigate/params";
import { exportRacks, fetchRacks, ROOM_KINDS, roomPath, type Rack, type RacksData } from "./api";
import type { Chosen } from "../network/ownArea";
import { BulkBar } from "./BulkBar";
import { GroupedList, type GroupDef, type SortDef } from "./GroupedList";
import {
  lacksDepartment,
  Responsible,
  responsibleGroup,
  responsibleWords,
} from "../network/Responsible";
import { roomPlace } from "./parts";
import { RackForm } from "./RackForm";
import { RoomsOverview } from "./RoomsOverview";
import { byPlace } from "./rackOrder";
import { heText } from "./layout";

type Sort = "platz" | "name" | "belegung" | "eingetragen";
type Group = "raum" | "standort" | "bereich" | "zustaendig" | "keine";

const share = (rack: Rack) => rack.used / rack.units;
const SORTS: SortDef<Rack, Sort>[] = [
  {
    key: "platz",
    label: "Platz im Raum",
    up: "von links nach rechts",
    down: "von rechts nach links",
    compare: byPlace,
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
    key: "eingetragen",
    label: "Eingetragen",
    up: "älteste zuerst",
    down: "neueste zuerst",
    compare: (left, right) => left.created_at.localeCompare(right.created_at),
  },
];
const GROUPS: GroupDef<Rack, Group>[] = [
  { key: "raum", label: "nach Raum", of: (rack) => `${rack.room.name}, ${roomPlace(rack.room)}` },
  { key: "standort", label: "nach Standort", of: (rack) => rack.room.site },
  { key: "bereich", label: "nach Bereich", of: (rack) => rack.area?.name ?? "Ohne Bereich" },
  {
    key: "zustaendig",
    label: "nach Abteilung",
    of: (rack) => responsibleGroup(rack.responsible),
  },
  { key: "keine", label: "nicht gruppieren" },
];

type PageView = "raeume" | "racks";
const VIEW_KEY = "werkbank-racks-seite";
const viewOf = (value: string | null): PageView | null =>
  value === "racks" || value === "raeume" ? value : null;

/**
 * Räume oder alle Racks: in der Adresse (`?liste=racks`) und am Konto gemerkt. Suche
 * und Filter in der Adresse gehören zur Liste der Racks, z. B. „ohne Bereich“ aus den Bereichen.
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

/** IT-Bestand › Racks: die Technikräume, auf Wunsch alle Racks mit Belegung und Zuständigen. */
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
  const [view, setView] = usePageView();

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
  const own = data !== null && data.own_areas.length > 0 && !data.can_manage;

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Racks &amp; Kabel</p>
          <h1>Racks</h1>
          <p className="page-sub">
            Racks in Serverräumen und Etagenverteilern. Was darin steckt, findest du auch unter{" "}
            <Link to={RACK_DEVICES_PATH}>Rack-Geräte</Link>.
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
      {data && data.rooms.length > 0 && data.racks.length > 0 && (
        <Segmented<PageView>
          compact
          label="Ansicht"
          value={view}
          options={[
            { value: "raeume", label: "Räume" },
            { value: "racks", label: "Alle Racks" },
          ]}
          onChange={setView}
        />
      )}
      {data && data.rooms.length > 0 && (view === "raeume" || data.racks.length === 0) && (
        <RoomsOverview data={data} />
      )}
      {data && view === "racks" && data.racks.length > 0 && (
        <GroupedList<Rack, Sort, Group>
          rows={data.racks}
          noun={["Rack", "Racks"]}
          storageKey="werkbank-racks-ansicht"
          placeholder="Rack, Raum, Standort, Bereich …"
          searchIn={(rack) => [
            rack.name,
            rack.room.name,
            rack.room.description,
            roomPlace(rack.room),
            rack.area?.name,
            ...responsibleWords(rack.responsible),
            rack.note,
          ]}
          filters={[
            { value: "alle", label: "Alle", test: () => true },
            ...(own
              ? [{ value: "meine", label: "Pflege ich", test: (r: Rack) => r.can_edit }]
              : []),
            {
              value: "serverraum",
              label: "Serverräume",
              test: (rack) => rack.room.kind === "serverraum",
            },
            {
              value: "verteiler",
              label: "Etagenverteiler",
              test: (rack) => rack.room.kind === "verteiler",
            },
            ...(data.areas.length > 0
              ? [
                  {
                    value: "ohne-bereich",
                    label: "Ohne Bereich",
                    test: (row: Rack) => !row.area,
                    ifAny: true,
                  },
                ]
              : []),
            ...(data.departments.length > 0
              ? [
                  {
                    value: "ohne-abteilung",
                    label: "Ohne Abteilung",
                    test: (row: Rack) => lacksDepartment(row.responsible),
                    ifAny: true,
                  },
                ]
              : []),
          ]}
          picks={placePicks<Rack>(
            data,
            data.racks,
            (rack) => [rack.room],
            (rack) => [rack.area?.id],
          )}
          sorts={SORTS}
          groups={GROUPS}
          start={{ sort: { key: "platz", up: true }, group: "raum" }}
          title={{ label: "Rack", sort: "name" }}
          sub={(rack) => (
            <div className="cell-sub when-narrow dns-wrap">
              {rack.room.name}, {rack.room.floor}
            </div>
          )}
          target={(rack) => ({ to: roomPath(rack.room.id, { rack: rack.id }) })}
          columns={[
            {
              label: "Raum",
              wide: true,
              cell: (rack) => (
                <>
                  {rack.room.name}
                  <div className="cell-sub">
                    {ROOM_KINDS[rack.room.kind]}, {roomPlace(rack.room)}
                  </div>
                </>
              ),
            },
            {
              label: "Belegt",
              sort: "belegung",
              cell: (rack) => (
                <>
                  {heText(rack.used)} von {rack.units} HE
                  <div className="cell-sub">
                    {rack.devices === 1 ? "1 Gerät" : `${rack.devices} Geräte`}
                  </div>
                </>
              ),
            },
            { label: "Zuständig", cell: (rack) => <Responsible value={rack.responsible} /> },
            ...(data.areas.length > 0
              ? [
                  {
                    label: "Bereich",
                    cell: (rack: Rack) =>
                      rack.area?.name ?? <span className="budget-muted">–</span>,
                  },
                ]
              : []),
          ]}
          canPick={(rack) => rack.can_edit}
          onExport={exportRows}
          selectionBar={(selection, total) => (
            <BulkBar
              kind="rack"
              selection={selection}
              total={total}
              rights={data}
              onExport={exportRows}
              onMessage={setMessage}
              onDone={reload}
            />
          )}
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
