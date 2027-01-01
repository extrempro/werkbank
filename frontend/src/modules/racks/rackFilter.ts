import { AREA_PARAM, DEPT_PARAM, SITE_PARAM, usePick } from "../../components/PickFilter";
import { countedSites } from "../../components/SiteTag";
import { useKept, viewParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { lacksDepartment, responsibleWords } from "../network/Responsible";
import type { ListedRack, RacksData, TechRoom } from "./api";
import { textMatch } from "./GroupedList";
import { deptPick, placePicks } from "./placePicks";
import { slotHits } from "./rackSpace";
import { matchesRoom } from "./roomList";

/** Räume mit ihren Racks oder alle Racks als Tabelle */
export type PageView = "raeume" | "racks";

/** Größe eines Geräts, das einen Platz sucht (`?platz=4`) */
const SPACE_PARAM = "platz";
const SPACES = [1, 2, 3, 4, 6, 10, 20];
/** So hoch kann ein Rack sein */
const UNITS_MAX = 60;

/** Höheneinheiten aus der Adresse; 0: kein Filter. Unsinn passt nirgends, statt still alles zu zeigen */
function neededUnits(value: string): number {
  if (value === "") {
    return 0;
  }
  const units = /^\d{1,2}$/.test(value) ? Number(value) : 0;
  return units >= 1 && units <= UNITS_MAX ? units : Infinity;
}

const STATUS = [
  "alle",
  "meine",
  "serverraum",
  "verteiler",
  "ohne-rack",
  "ohne-bereich",
  "ohne-abteilung",
] as const;
type Status = (typeof STATUS)[number];

interface StatusDef {
  value: Status;
  label: string;
  /** Steht nur zur Wahl, solange er etwas findet */
  ifAny?: boolean;
  test: (rack: ListedRack) => boolean;
}

/** Was zur Wahl steht, hängt an den Rechten und daran, ob es Bereiche und Abteilungen gibt. */
function statusDefs(data: RacksData): StatusDef[] {
  const own = data.own_areas.length > 0 && !data.can_manage;
  const defs: (StatusDef | false)[] = [
    { value: "alle", label: "Alle", test: () => true },
    own && { value: "meine", label: "Pflege ich", test: (rack) => rack.can_edit },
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
    { value: "ohne-rack", label: "Ohne Rack", test: () => false },
    data.areas.length > 0 && {
      value: "ohne-bereich",
      label: "Ohne Bereich",
      ifAny: true,
      test: (rack) => !rack.area,
    },
    data.departments.length > 0 && {
      value: "ohne-abteilung",
      label: "Ohne Abteilung",
      ifAny: true,
      test: (rack) => lacksDepartment(rack.responsible),
    },
  ];
  return defs.filter((def) => def !== false);
}

/** Räume ohne Rack zeigt nur die Übersicht, und nur nach dem, was der Raum selbst weiß. */
const emptyRoomFits = (room: TechRoom, status: Status) =>
  status === "alle" || status === "ohne-rack" || status === room.kind;

/** Trifft die Suche das Rack selbst, seinen Raum oder ein Gerät darin? */
function matchesRack(rack: ListedRack, search: string): boolean {
  return (
    matchesRoom(rack.room, search, true) ||
    textMatch(search)([
      rack.name,
      rack.area?.name,
      ...responsibleWords(rack.responsible),
      rack.note,
    ]) ||
    slotHits(rack, search).length > 0
  );
}

/**
 * Suche und Filter der Seite „Racks“. Sie gelten für die Übersicht und die Tabelle, damit beim
 * Umschalten dasselbe zu sehen ist. `data` null: noch nicht geladen.
 */
export function useRackFilter(data: RacksData | null, view: PageView) {
  const [search, setSearch] = useKept(
    "suche",
    new URLSearchParams(window.location.search).get("q") ?? "",
  );
  const [kept, setStatus] = useKept("anzeigen", viewParam(STATUS, "alle"));
  const [site, setSite] = usePick(SITE_PARAM);
  const [area, setArea] = usePick(AREA_PARAM);
  const [department, setDepartment] = usePick(DEPT_PARAM);
  const [space, setSpace] = usePick(SPACE_PARAM);
  const need = neededUnits(space);

  const racks = data?.racks ?? [];
  const defs = (data ? statusDefs(data) : []).filter(
    ({ value }) => view === "raeume" || value !== "ohne-rack",
  );
  const def = defs.find(({ value }) => value === kept);
  const status = def?.value ?? "alle";
  const used = new Set(racks.map((rack) => rack.room.id));
  const picks = data
    ? [
        ...placePicks<ListedRack>(
          data,
          racks,
          (rack) => [rack.room],
          (rack) => [rack.area?.id],
        ),
        deptPick<ListedRack>(data.departments),
      ]
    : [];
  const values: Record<string, string> = {
    [SITE_PARAM]: site,
    [AREA_PARAM]: area,
    [DEPT_PARAM]: department,
  };
  const placed = (rack: ListedRack) =>
    picks.every((pick) => !values[pick.param] || pick.test(rack, values[pick.param] ?? ""));

  /** Alles außer „Platz für“: In der Übersicht bleiben zu volle Racks blass daneben stehen */
  const near = racks.filter(
    (rack) => placed(rack) && (def?.test(rack) ?? true) && matchesRack(rack, search),
  );
  const hits = need > 0 ? near.filter((rack) => rack.gap >= need) : near;
  const withHits = new Set(hits.map((rack) => rack.room.id));
  const rooms = (data?.rooms ?? []).filter((room) =>
    used.has(room.id)
      ? withHits.has(room.id)
      : need === 0 &&
        area === "" &&
        department === "" &&
        (site === "" || String(room.site_id) === site) &&
        emptyRoomFits(room, status) &&
        matchesRoom(room, search, true),
  );

  const count = (entry: StatusDef) => {
    const found = racks.filter(entry.test);
    if (view === "racks") {
      return found.length;
    }
    const empty = (data?.rooms ?? []).filter(
      (room) => !used.has(room.id) && emptyRoomFits(room, entry.value),
    );
    return new Set(found.map((rack) => rack.room.id)).size + empty.length;
  };

  const entries = view === "racks" ? racks.map((rack) => rack.room) : (data?.rooms ?? []);
  return {
    search,
    setSearch,
    /** Standorte mit der Zahl ihrer Räume bzw. Racks */
    sites: countedSites(
      data?.sites ?? [],
      site,
      (id) => entries.filter((room) => room.site_id === id).length,
    ),
    total: entries.length,
    status,
    setStatus,
    statuses: defs
      .map((entry) => ({ ...entry, count: count(entry) }))
      // Der gewählte bleibt, auch wenn der letzte Treffer gerade erledigt ist
      .filter((entry) => !entry.ifAny || entry.count > 0 || entry.value === status)
      .map(({ value, label, count: total }) => ({ value, label, count: total })),
    site,
    setSite,
    area,
    setArea,
    areas: picks.find(({ param }) => param === AREA_PARAM)?.options ?? [],
    department,
    setDepartment,
    departments: picks.find(({ param }) => param === DEPT_PARAM)?.options ?? [],
    need,
    space,
    setSpace,
    /** Übliche Größen, dazu die aus einem Link */
    spaces: [...new Set([...SPACES, need])]
      .filter((units) => units > 0 && units < Infinity)
      .sort((left, right) => left - right),
    /** Ändert sich mit jedem Filter: Lange Listen beginnen dann wieder beim ersten Schritt */
    key: `${search.trim()}|${status}|${site}|${area}|${department}|${space}`,
    near,
    hits,
    rooms,
    filtered:
      search.trim() !== "" ||
      status !== "alle" ||
      site !== "" ||
      area !== "" ||
      department !== "" ||
      need > 0,
    reset: () => {
      setSearch("");
      setStatus("alle");
      replaceParams({ [SITE_PARAM]: "", [AREA_PARAM]: "", [DEPT_PARAM]: "", [SPACE_PARAM]: "" });
    },
  };
}

export type RackFilter = ReturnType<typeof useRackFilter>;
