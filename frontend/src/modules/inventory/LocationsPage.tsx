import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Segmented, Field } from "../../components/Field";
import { errorText } from "../../api";
import { BulkSummary } from "../../components/Bulk";
import { BackLink } from "../../components/BackLink";
import { ColorChoice } from "../../components/ColorChoice";
import { ConfirmButton, useConfirm } from "../../components/ConfirmDialog";
import { FileDrop } from "../../components/FileDrop";
import { Icon } from "../../components/Icon";
import { IconButton } from "../../components/IconButton";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { INVENTORY_ROLES, RACK_ROLES } from "../../navigation";
import { navigate, useSearchParam } from "../../router";
import { PALETTE_OPTIONS, paletteClass, paletteColor, type PaletteColor } from "../../palette";
import { readView, saveView } from "../../views";
import {
  fetchOpenFloor,
  fetchOpenLocations,
  fetchRacks,
  FROM_LOCATIONS,
  roomPath,
  type Rack,
} from "../racks/api";
import { heText } from "../racks/layout";
import { geraete } from "../racks/parts";
import { PlanBar, type PlanSwitch } from "./PlanBar";
import { RoomKey } from "./RoomKey";
import { isHallway, isTech, roomTitle } from "./roomKinds";
import { RoomList } from "./RoomList";
import { PlanEditor } from "./PlanEditor";
import { planRatio, planSpots, PlanView } from "./PlanView";
import { PlanZoom } from "./PlanZoom";
import { AccessPointList } from "./AccessPointPanel";
import { accessPointListPath } from "../racks/accessPoints";
import { floorsBelow } from "./DrawAccessPoints";
import { useFloorDevices } from "./useFloorDevices";
import { accessPointHits, useFloorPoints } from "./useFloorPoints";
import {
  applyRoomSplit,
  clampRect,
  createFloor,
  createLevel,
  deleteLevel,
  deletePlan,
  deleteRoom,
  fetchFloor,
  fetchLocations,
  firstFloorId,
  lastLocationPath,
  rememberLocation,
  LOCATIONS_ADMIN_ROLE,
  levelPath,
  locationPath,
  PLAN_ROTATIONS,
  PLAN_TYPES,
  previewRoomSplit,
  rectToPlan,
  rectToView,
  renameLevel,
  rotatePlan,
  searchLocations,
  splitRoomName,
  updateFloor,
  updateRoom,
  uploadPlan,
  workplacePath,
  type Floor,
  type FloorBrief,
  type FloorHit,
  type FloorSpot,
  type LocationLevel,
  type Locations,
  type PlanRotation,
  type Room,
  ROOM_KIND_OPTIONS,
  ROOM_SHOW_OPTIONS,
  roomFits,
  roomKindText,
  showRooms,
  type RoomBody,
  type RoomKind,
  type RoomShow,
} from "./api";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";

/** Beschriftung der Drehung des Grundrisses */
const ROTATION_LABELS: Record<PlanRotation, string> = {
  0: "Wie hochgeladen",
  90: "90° nach rechts gedreht",
  180: "Auf dem Kopf (180°)",
  270: "90° nach links gedreht",
};

/** Feste leere Liste */
const NO_POINTS: never[] = [];

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

const rooms = (count: number, show: RoomShow) =>
  show === "technik"
    ? plural(count, "Technikraum", "Technikräume")
    : plural(count, "Raum", "Räume");

/** Art und Nutzung in einer Zeile; ohne Art „Büro & übrige“, wenn sonst nichts bekannt ist. */
const roomLine = (room: Room, full: boolean) =>
  [roomKindText(room.kind) || (full ? "" : "Büro & übrige"), room.description]
    .filter(Boolean)
    .join(" · ");

/** Baum ein- oder ausgeblendet (in diesem Browser gemerkt). */
const TREE_KEY = "werkbank-standortbaum";

function readTreeHidden(): boolean {
  try {
    return window.localStorage.getItem(TREE_KEY) === "aus";
  } catch {
    return false;
  }
}

/** Ansicht des Standortbaums: eine Zeile je Eintrag oder mit Kennzahlen darunter. */
export type TreeView = "kompakt" | "ausfuehrlich";

export const TREE_VIEW_KEY = "werkbank-standortbaum-ansicht";
const TREE_VIEWS: readonly { value: TreeView; label: string }[] = [
  { value: "kompakt", label: "Kompakt" },
  { value: "ausfuehrlich", label: "Ausführlich" },
];

export function readTreeView(): TreeView {
  return readView(TREE_VIEW_KEY) === "kompakt" ? "kompakt" : "ausfuehrlich";
}

function saveTreeView(view: TreeView): void {
  saveView(TREE_VIEW_KEY, view);
  try {
    // Frühere Einstellung „Abstände im Baum“ (bis 0.116.0) aufräumen
    window.localStorage.removeItem("werkbank-standortbaum-abstand");
  } catch {
    // Speicher gesperrt: gilt nur bis zum Neuladen
  }
}

function saveTreeHidden(hidden: boolean): void {
  try {
    window.localStorage.setItem(TREE_KEY, hidden ? "aus" : "an");
  } catch {
    // Speicher gesperrt: gilt nur bis zum Neuladen
  }
}

/** Arbeitsplätze im Grundriss zeigen (wie die übrigen Schalter am Konto gemerkt). */
const SPOTS_KEY = "werkbank-grundriss-plaetze";

/** Schilder mit der Raumnummer zeigen; aus, wenn die Nummern schon im Grundriss stehen. */
const NUMBERS_KEY = "werkbank-grundriss-nummern";

/** Geräte im Grundriss zeigen */
const DEVICES_KEY = "werkbank-grundriss-geraete";

/** Access Points im Grundriss zeigen */
const POINTS_KEY = "werkbank-grundriss-access-points";

function readShown(key: string): boolean {
  return readView(key) !== "aus";
}

function saveShown(key: string, shown: boolean): void {
  saveView(key, shown ? "an" : "aus");
}

type LevelApi = "cities" | "sites" | "sections";

const LEVEL_API: Record<LocationLevel, LevelApi> = {
  stadt: "cities",
  standort: "sites",
  abschnitt: "sections",
};

const LEVEL_LABEL: Record<LocationLevel, string> = {
  stadt: "Stadt",
  standort: "Standort",
  abschnitt: "Gebäudeabschnitt",
};

const NEW_LABEL = {
  stadt: "Neue Stadt",
  standort: "Neuer Standort",
  abschnitt: "Neuer Gebäudeabschnitt",
  etage: "Neue Etage",
} as const;

interface Crumb {
  label: string;
  href: string;
}

interface Child {
  id: number;
  name: string;
  count: string;
  href: string;
}

interface LevelInfo {
  name: string;
  /** Nur am Standort */
  color?: PaletteColor;
  crumbs: Crumb[];
  children: Child[];
  /** was darunter angelegt wird */
  childLabel: string;
  childKind: "standort" | "abschnitt" | "etage";
}

const countRooms = (floors: FloorBrief[]) =>
  floors.reduce((sum, floor) => sum + floor.rooms.length, 0);

/** Angaben zu einer gewählten Stadt, einem Standort oder Abschnitt aus dem Baum. */
export function levelInfo(
  tree: Locations,
  node: { level: LocationLevel; id: number },
  show: RoomShow = "alle",
): LevelInfo | null {
  for (const city of tree.cities) {
    const cityCrumb = { label: city.name, href: levelPath("stadt", city.id) };
    if (node.level === "stadt" && city.id === node.id) {
      return {
        name: city.name,
        crumbs: [],
        childLabel: "Standort",
        childKind: "standort",
        children: city.sites.map((site) => ({
          id: site.id,
          name: site.name,
          count: [
            plural(site.sections.length, "Gebäudeabschnitt", "Gebäudeabschnitte"),
            rooms(countRooms(site.sections.flatMap((section) => section.floors)), show),
          ].join(" · "),
          href: levelPath("standort", site.id),
        })),
      };
    }
    for (const site of city.sites) {
      const siteCrumb = { label: site.name, href: levelPath("standort", site.id) };
      if (node.level === "standort" && site.id === node.id) {
        return {
          name: site.name,
          color: site.color === undefined ? undefined : paletteColor(site.color),
          crumbs: [cityCrumb],
          childLabel: "Gebäudeabschnitt",
          childKind: "abschnitt",
          children: site.sections.map((section) => ({
            id: section.id,
            name: section.name,
            count: [
              plural(section.floors.length, "Etage", "Etagen"),
              rooms(countRooms(section.floors), show),
            ].join(" · "),
            href: levelPath("abschnitt", section.id),
          })),
        };
      }
      for (const section of site.sections) {
        if (node.level === "abschnitt" && section.id === node.id) {
          return {
            name: section.name,
            crumbs: [cityCrumb, siteCrumb],
            childLabel: "Etage",
            childKind: "etage",
            children: section.floors.map((floor) => ({
              id: floor.id,
              name: floor.name,
              count: [rooms(floor.rooms.length, show), floor.has_plan ? "" : "ohne Grundriss"]
                .filter(Boolean)
                .join(" · "),
              href: locationPath(floor.id),
            })),
          };
        }
      }
    }
  }
  return null;
}

function Breadcrumbs({ crumbs }: { crumbs: Crumb[] }) {
  if (crumbs.length === 0) {
    return null;
  }
  return (
    <nav aria-label="Pfad" className="loc-crumbs small">
      {crumbs.map((crumb, index) => (
        <span key={crumb.href}>
          {index > 0 && " › "}
          <Link to={crumb.href}>{crumb.label}</Link>
        </span>
      ))}
    </nav>
  );
}

type TreeLevel = LocationLevel | "etage";

const LEVEL_ICON = {
  stadt: "ort-stadt",
  standort: "ort-standort",
  abschnitt: "ort-abschnitt",
  etage: "ort-etage",
} as const;

/** Kennzahlen einer Ebene für die Zeile darunter (ausführlich) und die Zahl rechts (kompakt). */
interface Figures {
  sites?: number;
  floors?: number;
  rooms: number;
  free: number;
  noPlan?: boolean;
}

function floorFigures(floor: FloorBrief): Figures {
  return { rooms: floor.rooms.length, free: floor.workplaces_free ?? 0, noPlan: !floor.has_plan };
}

function sumFigures(floors: FloorBrief[]): Figures {
  return floors.reduce(
    (sum, floor) => ({
      floors: (sum.floors ?? 0) + 1,
      rooms: sum.rooms + floor.rooms.length,
      free: sum.free + (floor.workplaces_free ?? 0),
    }),
    { floors: 0, rooms: 0, free: 0 } as Figures,
  );
}

function figuresText(figures: Figures, show: RoomShow): string {
  return [
    figures.sites !== undefined ? plural(figures.sites, "Standort", "Standorte") : "",
    figures.floors !== undefined ? plural(figures.floors, "Etage", "Etagen") : "",
    rooms(figures.rooms, show),
    figures.free > 0 ? plural(figures.free, "freier Platz", "freie Plätze") : "",
    figures.noPlan ? "ohne Grundriss" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Kurze Zahl der kompakten Ansicht: was direkt darunter liegt (bei Etagen die Räume). */
function shortCount(level: TreeLevel, figures: Figures): number {
  if (level === "stadt") {
    return figures.sites ?? 0;
  }
  return level === "etage" ? figures.rooms : (figures.floors ?? 0);
}

/**
 * Baum: Pfeil klappt auf und zu, der Name öffnet Stadt, Standort, Abschnitt oder Etage.
 * Kompakt: eine Zeile, lange Namen enden mit „…“ (ganz im Tooltip und für Screenreader),
 * rechts eine Zahl. Ausführlich: ganzer Name, darunter die Kennzahlen.
 */
function LocationTree({
  tree,
  floor,
  node,
  view,
  show,
  collapsed,
}: {
  tree: Locations;
  floor: Floor | null;
  node: { level: LocationLevel; id: number } | null;
  view: TreeView;
  show: RoomShow;
  /** Nach „Alles einklappen“: der Weg zur jetzigen Auswahl ist nicht mehr von selbst offen. */
  collapsed: boolean;
}) {
  // Offen ist anfangs nur der Weg zur gewählten Etage oder Ebene
  const onPath: Record<string, boolean> = {};
  if (floor) {
    onPath[`c${floor.city_id}`] = true;
    onPath[`s${floor.site_id}`] = true;
    onPath[`a${floor.section_id}`] = true;
  }
  if (node) {
    for (const city of tree.cities) {
      for (const site of city.sites) {
        if (node.level === "standort" && site.id === node.id) {
          onPath[`c${city.id}`] = true;
        }
        for (const section of site.sections) {
          if (node.level === "abschnitt" && section.id === node.id) {
            onPath[`c${city.id}`] = true;
            onPath[`s${site.id}`] = true;
          }
        }
      }
    }
  }
  // Nach „Alles einklappen“ bleibt auch der Weg zur Auswahl zu (bis man woanders hingeht)
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    collapsed ? Object.fromEntries(Object.keys(onPath).map((key) => [key, false])) : {},
  );
  const isOpen = (key: string) => open[key] ?? onPath[key] ?? false;
  const toggle = (key: string) => setOpen({ ...open, [key]: !isOpen(key) });
  const compact = view === "kompakt";

  const Row = ({
    id,
    level,
    href,
    name,
    figures,
    current,
    hasChildren,
    color,
  }: {
    id: string;
    level: TreeLevel;
    href: string;
    name: string;
    figures: Figures;
    current: boolean;
    hasChildren: boolean;
    /** Farbe des Standorts, wie an seiner Marke */
    color?: string;
  }) => {
    const text = figuresText(figures, show);
    return (
      <div className={`lt-row lt-${level}`}>
        {hasChildren ? (
          <button
            type="button"
            className="lt-chev-button"
            aria-expanded={isOpen(id)}
            aria-label={`${name} ${isOpen(id) ? "zuklappen" : "aufklappen"}`}
            onClick={() => toggle(id)}
          >
            <Icon name={isOpen(id) ? "pfeil-unten" : "pfeil-rechts"} />
          </button>
        ) : (
          <span className="lt-chev-space" aria-hidden="true" />
        )}
        <Link
          to={href}
          className="lt-open"
          title={compact ? `${name} · ${text}` : undefined}
          aria-current={current ? "page" : undefined}
        >
          <span className="lt-line">
            {color ? (
              <span className={`lt-color ${paletteClass(color)}`}>
                <Icon name={LEVEL_ICON[level]} />
              </span>
            ) : (
              <Icon name={LEVEL_ICON[level]} />
            )}
            <span className="lt-name">{name}</span>
            {compact && (
              <span className="lt-count" aria-hidden="true">
                {shortCount(level, figures)}
              </span>
            )}
          </span>
          {compact ? (
            <span className="visually-hidden">{`, ${text}`}</span>
          ) : (
            <span className="lt-sub">{text}</span>
          )}
        </Link>
      </div>
    );
  };

  return (
    <ul className="lt-list">
      {tree.cities.map((city) => {
        const cityFloors = city.sites.flatMap((site) => site.sections.flatMap((s) => s.floors));
        return (
          <li key={city.id}>
            <Row
              id={`c${city.id}`}
              level="stadt"
              href={levelPath("stadt", city.id)}
              name={city.name}
              figures={{ ...sumFigures(cityFloors), sites: city.sites.length }}
              current={node?.level === "stadt" && node.id === city.id}
              hasChildren={city.sites.length > 0}
            />
            {isOpen(`c${city.id}`) && city.sites.length > 0 && (
              <ul className="lt-children">
                {city.sites.map((site) => (
                  <li key={site.id}>
                    <Row
                      id={`s${site.id}`}
                      level="standort"
                      href={levelPath("standort", site.id)}
                      name={site.name}
                      figures={sumFigures(site.sections.flatMap((section) => section.floors))}
                      current={node?.level === "standort" && node.id === site.id}
                      hasChildren={site.sections.length > 0}
                      color={site.color}
                    />
                    {isOpen(`s${site.id}`) && site.sections.length > 0 && (
                      <ul className="lt-children">
                        {site.sections.map((section) => (
                          <li key={section.id}>
                            <Row
                              id={`a${section.id}`}
                              level="abschnitt"
                              href={levelPath("abschnitt", section.id)}
                              name={section.name}
                              figures={sumFigures(section.floors)}
                              current={node?.level === "abschnitt" && node.id === section.id}
                              hasChildren={section.floors.length > 0}
                            />
                            {isOpen(`a${section.id}`) && section.floors.length > 0 && (
                              <ul className="lt-children">
                                {section.floors.map((entry) => (
                                  <li key={entry.id}>
                                    <Row
                                      id={`f${entry.id}`}
                                      level="etage"
                                      href={locationPath(entry.id)}
                                      name={entry.name}
                                      figures={floorFigures(entry)}
                                      current={entry.id === floor?.id}
                                      hasChildren={false}
                                    />
                                  </li>
                                ))}
                              </ul>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Neuer Eintrag unter einer Ebene: Stadt, Standort, Abschnitt oder Etage. */
function NewEntryForm({
  kind,
  parentId,
  onTree,
  onFloor,
}: {
  kind: "stadt" | "standort" | "abschnitt" | "etage";
  parentId: number | null;
  onTree: (next: Locations) => void;
  onFloor: (next: Floor) => void;
}) {
  const [name, setName] = useState("");
  const [position, setPosition] = useState("0");
  const [error, setError] = useState<string | null>(null);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError("Bitte trag einen Namen ein.");
      return;
    }
    setError(null);
    const id = parentId ?? 0;
    let done: Promise<unknown>;
    if (kind === "stadt") {
      done = createLevel("cities", { name: name.trim() }).then(onTree);
    } else if (kind === "standort") {
      done = createLevel("sites", { name: name.trim(), city_id: id }).then(onTree);
    } else if (kind === "abschnitt") {
      done = createLevel("sections", { name: name.trim(), site_id: id }).then(onTree);
    } else {
      done = createFloor({
        name: name.trim(),
        section_id: id,
        position: Number(position) || 0,
      }).then(onFloor);
    }
    done.then(
      () => setName(""),
      (problem: unknown) => setError(errorText(problem, "Konnte nicht angelegt werden.")),
    );
  };

  return (
    <form className="settings-form tool-row loc-new" onSubmit={onSubmit} noValidate>
      <Field label={NEW_LABEL[kind]}>
        {(control) => (
          <input
            {...control}
            type="text"
            value={name}
            maxLength={80}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      {kind === "etage" && (
        <Field label="Reihenfolge" className="narrow">
          {(control) => (
            <input
              {...control}
              type="number"
              inputMode="numeric"
              min={-20}
              max={200}
              value={position}
              onChange={(event) => setPosition(event.target.value)}
            />
          )}
        </Field>
      )}
      <button type="submit" className="button button-secondary">
        Anlegen
      </button>
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
    </form>
  );
}

/** Umbenennen und Löschen; Löschen geht nur, wenn nichts mehr darunter hängt. */
function RenameDelete({
  label,
  name,
  color,
  extra,
  onRename,
  onDelete,
}: {
  label: string;
  name: string;
  /** Farbe, wo es eine gibt (Standort) */
  color?: PaletteColor;
  /** zusätzliches Feld, z. B. Reihenfolge der Etage */
  extra?: { label: string; value: string };
  onRename: (name: string, extra: string, color?: PaletteColor) => Promise<unknown>;
  onDelete: () => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [extraValue, setExtraValue] = useState(extra?.value ?? "");
  const [colorValue, setColorValue] = useState(color);
  const [error, setError] = useState<string | null>(null);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!value.trim()) {
      setError("Bitte trag einen Namen ein.");
      return;
    }
    onRename(value.trim(), extraValue, colorValue).then(
      () => {
        setEditing(false);
        setError(null);
      },
      (problem: unknown) => setError(errorText(problem, "Konnte nicht gespeichert werden.")),
    );
  };

  return (
    <div className="loc-edit">
      {editing ? (
        <form className="settings-form tool-row" onSubmit={onSubmit} noValidate>
          <Field label={`Name (${label})`}>
            {(control) => (
              <input
                {...control}
                type="text"
                value={value}
                maxLength={80}
                onChange={(event) => setValue(event.target.value)}
              />
            )}
          </Field>
          {extra && (
            <Field label={extra.label} className="narrow">
              {(control) => (
                <input
                  {...control}
                  type="number"
                  inputMode="numeric"
                  min={-20}
                  max={200}
                  value={extraValue}
                  onChange={(event) => setExtraValue(event.target.value)}
                />
              )}
            </Field>
          )}
          {colorValue && (
            <ColorChoice
              legend="Farbe"
              value={colorValue}
              options={PALETTE_OPTIONS}
              onChange={setColorValue}
              hint="An der Farbe findest du den Standort in den Listen wieder, z. B. bei Hardware, Infrastruktur und IP-Adressen."
            />
          )}
          <button type="submit" className="button button-primary">
            Änderungen speichern
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setEditing(false)}
          >
            Abbrechen
          </button>
        </form>
      ) : (
        <div className="project-actions">
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              setEditing(true);
              setValue(name);
              setExtraValue(extra?.value ?? "");
              setColorValue(color);
              setError(null);
            }}
          >
            {color ? "Name und Farbe ändern" : "Umbenennen"}
          </button>
          <ConfirmButton
            className="button button-secondary"
            confirm={{
              title: `${label} ${name} löschen?`,
              text: "Das geht nur, wenn nichts mehr darunter hängt.",
              action: `${label} löschen`,
              danger: true,
            }}
            onConfirm={() =>
              onDelete().catch((problem: unknown) =>
                setError(errorText(problem, "Konnte nicht gelöscht werden.")),
              )
            }
          >
            {label} löschen
          </ConfirmButton>
        </div>
      )}
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Nach der Wahl in der Raumliste: Die Angaben stehen rechts und der Grundriss wird schmaler, die
 * Zeile soll dabei im Blick bleiben. Schmal ist die Liste weg, dann kommt der Raum ins Bild.
 * Liefert die Funktion, die eine Wahl aus der Liste ankündigt.
 */
function useShowChosen(roomId: number | null): () => void {
  const fromList = useRef(false);
  useEffect(() => {
    if (!fromList.current || roomId === null) {
      return;
    }
    fromList.current = false;
    const row = document.querySelector<HTMLElement>(".room-entry[aria-current]");
    if (row?.offsetParent) {
      row.scrollIntoView?.({ block: "nearest" });
    } else {
      document.querySelector(".room-side")?.scrollIntoView?.({ block: "start" });
    }
  }, [roomId]);
  return () => {
    fromList.current = true;
  };
}

/** Technik oder Büros zeigen; gilt für Grundriss, Liste und die Zahlen im Baum. */
function ShowRooms({ show, onShow }: { show: RoomShow; onShow: (show: RoomShow) => void }) {
  return (
    <Segmented<RoomShow>
      label="Räume zeigen"
      info={<InfoTip term="bestand.raeume_zeigen" />}
      value={show}
      options={ROOM_SHOW_OPTIONS}
      onChange={onShow}
    />
  );
}

/** Racks im gewählten Technikraum; ohne geladene Liste bleibt der Link zum Raum. */
function RoomRacks({ room, racks }: { room: Room; racks: Rack[] | null }) {
  return (
    <>
      {racks?.length === 0 && <p className="small">In diesem Raum steht noch kein Rack.</p>}
      {racks && racks.length > 0 && (
        <ul className="room-racks">
          {racks.map((rack) => (
            <li key={rack.id}>
              <Link to={roomPath(room.id, { rack: rack.id, from: FROM_LOCATIONS })}>
                {rack.name}
              </Link>
              <span className="small">
                {heText(rack.used)} von {rack.units} HE belegt, {geraete(rack.devices)}
                {rack.area && ` · Bereich ${rack.area.name}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p>
        <Link to={roomPath(room.id, { from: FROM_LOCATIONS })}>Racks in diesem Raum</Link>
      </p>
    </>
  );
}

/** Gewählte Stadt, Standort oder Abschnitt: was darunter liegt, Umbenennen, Löschen, Neu. */
function LevelPanel({
  tree,
  node,
  show,
  onShow,
  canEdit,
  onTree,
  onFloor,
  children,
}: {
  tree: Locations;
  node: { level: LocationLevel; id: number };
  show: RoomShow;
  onShow: (show: RoomShow) => void;
  canEdit: boolean;
  onTree: (next: Locations) => void;
  onFloor: (next: Floor) => void;
  /** Access Points dieser Ebene */
  children?: ReactNode;
}) {
  const info = levelInfo(tree, node, show);
  if (!info) {
    return <p className="panel panel-empty">Diesen Eintrag gibt es nicht mehr.</p>;
  }
  const label = LEVEL_LABEL[node.level];
  return (
    <section className="panel" aria-labelledby="ebene-titel">
      <div className="panel-head">
        <div>
          <Breadcrumbs crumbs={info.crumbs} />
          <p className="small loc-kind">{label}</p>
          <h2 id="ebene-titel">{info.name}</h2>
        </div>
      </div>
      <div className="detail-body">
        <ShowRooms show={show} onShow={onShow} />
        {info.children.length === 0 ? (
          <p className="small">
            Noch kein {info.childLabel === "Etage" ? "Eintrag" : info.childLabel} darunter.
          </p>
        ) : (
          <ul className="loc-children">
            {info.children.map((child) => (
              <li key={child.id}>
                <Link to={child.href}>{child.name}</Link>
                <span className="small">{child.count}</span>
              </li>
            ))}
          </ul>
        )}
        {children}
        {canEdit && (
          <>
            <NewEntryForm
              key={`${node.level}-${node.id}`}
              kind={info.childKind}
              parentId={node.id}
              onTree={onTree}
              onFloor={onFloor}
            />
            <RenameDelete
              key={`edit-${node.level}-${node.id}-${info.name}`}
              label={label}
              name={info.name}
              color={info.color}
              onRename={(name, _extra, color) =>
                renameLevel(LEVEL_API[node.level], node.id, name, color).then(onTree)
              }
              onDelete={() =>
                deleteLevel(LEVEL_API[node.level], node.id).then((next) => {
                  onTree(next);
                  const parent = info.crumbs[info.crumbs.length - 1];
                  navigate(parent ? parent.href : "/bestand/standorte");
                })
              }
            />
          </>
        )}
      </div>
    </section>
  );
}

/** Raum neben dem Grundriss: Arbeitsplätze, Name und Lage (auch ohne Maus änderbar), Löschen. */
function RoomPanel({
  room,
  rotation,
  workplaces,
  canEdit,
  stock,
  showRacks,
  racks,
  devices,
  points,
  onBack,
  onSave,
  onDelete,
}: {
  room: Room;
  /** Drehung des Grundrisses: Die Zahlen gelten so, wie man den Grundriss sieht. */
  rotation: PlanRotation;
  workplaces: FloorSpot[];
  canEdit: boolean;
  /** Recht „IT-Bestand“: Arbeitsplätze, Personen und Geräte sind bekannt */
  stock: boolean;
  /** Recht „Racks & Kabel“: Racks im Raum zeigen */
  showRacks: boolean;
  racks: Rack[] | null;
  /** Geräte, die direkt in diesem Raum stehen */
  devices: ReactNode;
  /** Access Points in diesem Raum */
  points: ReactNode;
  onBack: () => void;
  onSave: (body: RoomBody) => Promise<unknown>;
  onDelete: () => Promise<unknown>;
}) {
  const [name, setName] = useState(room.name);
  const [description, setDescription] = useState(room.description);
  const [kind, setKind] = useState<RoomKind>(room.kind);
  const [rect, setRect] = useState(() => {
    const shown = rectToView(room, rotation);
    return { x: String(shown.x), y: String(shown.y), w: String(shown.w), h: String(shown.h) };
  });
  const [error, setError] = useState<string | null>(null);
  const line = roomLine(room, stock || canEdit);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError("Bitte trag einen Namen ein.");
      return;
    }
    const numbers = {
      x: Number(rect.x.replace(",", ".")),
      y: Number(rect.y.replace(",", ".")),
      w: Number(rect.w.replace(",", ".")),
      h: Number(rect.h.replace(",", ".")),
    };
    if (Object.values(numbers).some((value) => !Number.isFinite(value))) {
      setError("Bitte trag Zahlen für die Lage ein.");
      return;
    }
    setError(null);
    const stored = clampRect(rectToPlan(clampRect(numbers), rotation));
    onSave({ name: name.trim(), description: description.trim(), kind, ...stored }).catch(
      (problem: unknown) =>
        setError(errorText(problem, "Der Raum konnte nicht gespeichert werden.")),
    );
  };

  return (
    <section className="room-side" aria-labelledby="raum-titel">
      <button
        type="button"
        className="button button-ghost button-dense with-icon room-back"
        onClick={onBack}
      >
        <Icon name="zurueck" small />
        Alle Räume
      </button>
      <h3 id="raum-titel">{roomTitle(room.name)}</h3>
      {line && line !== room.name && <p className="room-description">{line}</p>}
      {isTech(room.kind) && showRacks && <RoomRacks room={room} racks={racks} />}
      {!stock && (canEdit || !isTech(room.kind)) && (
        <p className="small">
          {canEdit ? "Arbeitsplätze" : "Nutzung, Arbeitsplätze"}, Personen und Geräte sieht nur, wer
          „IT-Bestand“ lesen darf.
        </p>
      )}
      {stock && (
        <p className="small">
          {room.hardware === 0 ? "keine Hardware" : plural(room.hardware, "Gerät", "Geräte")}
          {" · "}
          {workplaces.length === 0
            ? "kein Arbeitsplatz mit Platz im Grundriss"
            : plural(workplaces.length, "Arbeitsplatz", "Arbeitsplätze")}
        </p>
      )}
      {workplaces.length > 0 && (
        <ul className="room-places">
          {workplaces.map((spot) => (
            <li key={spot.id}>
              {/* Der Link füllt die ganze Zeile (::after) */}
              <Link to={workplacePath(spot.id)}>{spot.number}</Link>
              <span className="small room-place-people">
                {spot.positions.length === 0 && (spot.pool ? "Pool" : "frei")}
                {spot.positions.map((entry) =>
                  entry.person_name ? (
                    <PersonName
                      key={entry.number}
                      oid={entry.person_oid}
                      name={entry.person_name}
                      link={false}
                    />
                  ) : (
                    <span key={entry.number}>{entry.name}, unbesetzt</span>
                  ),
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {devices}
      {points}
      {canEdit ? (
        <form className="settings-form form-stack" onSubmit={onSubmit} noValidate>
          <Field label="Name">
            {(control) => (
              <input
                {...control}
                type="text"
                value={name}
                maxLength={80}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
          <Field label="Nutzung oder Beschreibung (freiwillig)">
            {(control) => (
              <input
                {...control}
                type="text"
                value={description}
                maxLength={120}
                placeholder="z. B. Besprechung, Technik, Büro"
                onChange={(event) => setDescription(event.target.value)}
              />
            )}
          </Field>
          <Segmented<RoomKind>
            label="Art des Raums"
            info={<InfoTip term="racks.raumart" />}
            wide
            value={kind}
            options={ROOM_KIND_OPTIONS}
            onChange={setKind}
          />
          <details className="room-rect-details">
            <summary>Lage mit Zahlen ändern</summary>
            <fieldset className="room-rect">
              <legend>Lage in Prozent des Grundrisses</legend>
              {(
                [
                  ["x", "Von links"],
                  ["y", "Von oben"],
                  ["w", "Breite"],
                  ["h", "Höhe"],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="narrow">
                  {label}
                  <input
                    type="text"
                    inputMode="decimal"
                    value={rect[key]}
                    onChange={(event) => setRect({ ...rect, [key]: event.target.value })}
                  />
                </label>
              ))}
            </fieldset>
          </details>
          {error && (
            <p role="alert" className="hint-box hint-bad">
              {error}
            </p>
          )}
          <div className="project-actions">
            <button type="submit" className="button button-primary">
              Raum speichern
            </button>
            <ConfirmButton
              className="button button-secondary"
              disabled={room.hardware > 0}
              title={room.hardware > 0 ? "Im Raum steht noch Hardware" : undefined}
              confirm={{
                title: `${roomTitle(room.name)} löschen?`,
                text: "Der Raum verschwindet aus dem Grundriss.",
                action: "Raum löschen",
                danger: true,
              }}
              onConfirm={() =>
                onDelete().catch((problem: unknown) =>
                  setError(errorText(problem, "Der Raum konnte nicht gelöscht werden.")),
                )
              }
            >
              Raum löschen
            </ConfirmButton>
          </div>
        </form>
      ) : (
        stock && (
          <p className="small">
            Lage: {room.x} % von links, {room.y} % von oben, {room.w} × {room.h} %.
          </p>
        )
      )}
    </section>
  );
}

/** Treffer der Suche unter den Racks: führt zum Raum im Grundriss. */
function rackHits(racks: Rack[], query: string): FloorHit[] {
  const needle = query.trim().toLocaleLowerCase("de");
  return !needle
    ? []
    : racks
        .filter((rack) => rack.name.toLocaleLowerCase("de").includes(needle))
        .slice(0, 6)
        .map(({ name, room }) => ({
          kind: "Rack",
          name,
          path: `${room.name}, ${room.site} › ${room.section} › ${room.floor}`,
          href: locationPath(room.floor_id, room.id),
        }));
}

/** IT-Bestand › Standorte: links der Baum, rechts genau das, was gewählt ist. */
export function LocationsPage({
  floorId,
  roomId,
  node = null,
  roles,
}: {
  floorId: number | null;
  roomId: number | null;
  /** gewählte Stadt, Standort oder Abschnitt */
  node?: { level: LocationLevel; id: number } | null;
  roles: readonly string[];
}) {
  const canEdit = roles.includes(LOCATIONS_ADMIN_ROLE);
  // Ohne „IT-Bestand“ fehlen Arbeitsplätze, Personen und Geräte
  const stock = INVENTORY_ROLES.some((role) => roles.includes(role));
  // Namen und Nutzung aller Räume; sonst steht bei Büros nur die Nummer
  const full = stock || canEdit;
  const showRacks = RACK_ROLES.some((role) => roles.includes(role));
  const from = useSearchParam("von");
  const accessPoint = useSearchParam("ap");
  const [tree, setTree] = useState<Locations | null>(null);
  const [racks, setRacks] = useState<Rack[] | null>(null);
  const [show, setShow] = useState<RoomShow>("alle");
  const [floor, setFloor] = useState<Floor | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [pointed, setPointed] = useState<number | null>(null);
  // Etage, deren Räume gerade bearbeitet werden
  const [editing, setEditing] = useState<number | null>(null);
  const [floorSettings, setFloorSettings] = useState(false);
  const [mobileTree, setMobileTree] = useState(false);
  const [treeHidden, setTreeHidden] = useState(readTreeHidden);
  const [view, setView] = useState<TreeView>(readTreeView);
  // Zähler für „Alles einklappen“: baut den Baum neu auf, alles zu
  const [collapses, setCollapses] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState<FeedbackMessage | null>(null);
  const [spotsShown, setSpotsShown] = useState(() => readShown(SPOTS_KEY));
  const [numbersShown, setNumbersShown] = useState(() => readShown(NUMBERS_KEY));
  const [pointsShown, setPointsShown] = useState(() => readShown(POINTS_KEY));
  const [devicesShown, setDevicesShown] = useState(() => readShown(DEVICES_KEY));
  const [ask, confirmDialog] = useConfirm();
  const nodeKey = node ? `${node.level}-${node.id}` : "";

  useEffect(() => {
    let active = true;
    (full ? fetchLocations() : fetchOpenLocations()).then(
      (result) => {
        if (!active) {
          return;
        }
        setTree(result);
        if (floorId === null && nodeKey === "") {
          // Zuletzt besuchter Standort, sonst die erste Etage
          const last = lastLocationPath(result);
          const first = firstFloorId(result);
          if (last) {
            navigate(last);
          } else if (first !== null) {
            navigate(locationPath(first));
          } else if (result.cities[0]) {
            navigate(levelPath("stadt", result.cities[0].id));
          }
        }
      },
      (error: unknown) =>
        active && setFailed(errorText(error, "Die Standorte konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [floorId, nodeKey, full]);

  useEffect(() => {
    if (!showRacks) {
      return;
    }
    let active = true;
    // Nur Beiwerk: Ohne die Liste fehlen Zahlen und Treffer, der Link zum Raum bleibt
    fetchRacks().then(
      (result) => active && setRacks(result.racks),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [showRacks]);

  useEffect(() => {
    if (floorId === null) {
      return;
    }
    let active = true;
    (full ? fetchFloor(floorId) : fetchOpenFloor(floorId)).then(
      (result) => active && setFloor(result),
      (error: unknown) =>
        active && setFailed(errorText(error, "Die Etage konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [floorId, full]);

  // Gewählten Standort merken, damit die Seite beim nächsten Mal dort öffnet
  useEffect(() => {
    if (floorId !== null) {
      rememberLocation(locationPath(floorId, roomId));
    } else if (node) {
      rememberLocation(levelPath(node.level, node.id));
    }
    // node ist über nodeKey erfasst
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [floorId, roomId, nodeKey]);

  const shownFloor = floor && floor.id === floorId ? floor : null;
  const room = shownFloor?.rooms.find((entry) => entry.id === roomId) ?? null;
  const tell = (message: FeedbackMessage | null) => {
    setNotice(message?.kind === "alert" ? message.text : null);
    setSaved(message?.kind === "status" ? message : null);
  };
  const access = useFloorPoints({
    floor: shownFloor,
    allowed: stock || showRacks,
    shown: pointsShown,
    stock,
    wires: showRacks,
    roomOpen: room !== null,
    onMessage: tell,
  });
  const gear = useFloorDevices({
    floor: shownFloor,
    allowed: stock || showRacks,
    shown: devicesShown,
    blocked: access.active,
    onMessage: tell,
    onMoved: () => {
      if (floorId !== null) {
        void (full ? fetchFloor(floorId) : fetchOpenFloor(floorId)).then(setFloor, () => undefined);
      }
    },
  });
  // Setzen oder Verschieben, gleich wovon: Der Grundriss nimmt dann nur die Stelle entgegen
  const placing = access.active || gear.active;
  const side = gear.side || access.side;
  const hits = tree
    ? [
        ...rackHits(racks ?? [], query),
        ...accessPointHits(access.places, query),
        ...searchLocations(tree, query),
      ]
    : [];
  const levelKey = { stadt: "city_id", standort: "site_id", abschnitt: "section_id" } as const;
  const shownTree = tree && showRooms(tree, show);
  // Bildausschnitt der Auswahl; der gewählte Raum passt immer dazu (siehe pickShow)
  const visible = shownFloor && {
    ...shownFloor,
    rooms: shownFloor.rooms.filter((entry) => roomFits(entry, show) || entry.id === roomId),
    workplaces: show === "technik" ? [] : shownFloor.workplaces,
  };
  const rackCounts = racks && new Map<number, number>();
  racks?.forEach((rack) => rackCounts?.set(rack.room.id, (rackCounts.get(rack.room.id) ?? 0) + 1));

  const switchable = (key: string, label: string, on: boolean, set: (on: boolean) => void) => ({
    key,
    label,
    on,
    onChange: (next: boolean) => {
      set(next);
      saveShown(key, next);
    },
  });
  const switches: PlanSwitch[] = [];
  if (shownFloor && shownFloor.rooms.length > 0) {
    switches.push(switchable(NUMBERS_KEY, "Raumnummern", numbersShown, setNumbersShown));
  }
  if (visible && visible.workplaces.length > 0) {
    switches.push(switchable(SPOTS_KEY, "Arbeitsplätze", spotsShown, setSpotsShown));
  }
  if (shownFloor?.plan && access.points.length > 0) {
    switches.push(switchable(POINTS_KEY, "Access Points", pointsShown, setPointsShown));
  }

  if (shownFloor?.plan && gear.drawn) {
    switches.push(switchable(DEVICES_KEY, "Geräte", devicesShown, setDevicesShown));
  }

  const showChosen = useShowChosen(room?.id ?? null);

  const pickShow = (next: RoomShow) => {
    setShow(next);
    if (shownFloor && room && !roomFits(room, next)) {
      navigate(locationPath(shownFloor.id));
    }
  };

  const refreshTree = () => fetchLocations().then(setTree);
  const open = (href: string) => {
    setQuery("");
    // Ein Treffer darf nicht an der Auswahl „Räume zeigen“ hängen bleiben
    setShow("alle");
    setMobileTree(false);
    navigate(href);
  };
  const applyFloor = (next: Floor) => {
    setFloor(next);
    void refreshTree();
    if (next.id !== floorId) {
      navigate(locationPath(next.id));
    }
  };
  const pickView = (value: TreeView) => {
    setView(value);
    saveTreeView(value);
  };
  const toggleTree = (hidden: boolean) => {
    setTreeHidden(hidden);
    saveTreeHidden(hidden);
  };

  const onFile = (file: File) => {
    if (!shownFloor) {
      return;
    }
    if (!PLAN_TYPES.includes(file.type)) {
      setNotice("Erlaubt sind nur PNG-, JPEG- und WebP-Dateien.");
      return;
    }
    setNotice(null);
    uploadPlan(shownFloor.id, file).then(applyFloor, (problem: unknown) =>
      setNotice(errorText(problem, "Der Grundriss konnte nicht hochgeladen werden.")),
    );
  };

  // Räume, bei denen Nummer und Nutzung noch zusammen im Namen stehen
  const splittable = (shownFloor?.rooms ?? []).filter(
    (entry) => !entry.description && splitRoomName(entry.name),
  ).length;

  const askSplit = (target: Floor) => {
    setNotice(null);
    setSaved(null);
    previewRoomSplit(target.id).then(
      (preview) =>
        ask(
          {
            title: "Nummer und Nutzung trennen?",
            action:
              preview.affected === 0
                ? "Schließen"
                : `${plural(preview.affected, "Raum", "Räume")} ändern`,
            text: (
              <>
                <p>
                  Die Nummer bleibt als Name des Raums, der Rest wird zur Beschreibung.
                  Arbeitsplätze und Geräte bleiben, wo sie sind.
                </p>
                <BulkSummary preview={preview} showAll />
              </>
            ),
          },
          () =>
            preview.affected === 0
              ? undefined
              : applyRoomSplit(target.id)
                  .then((done) =>
                    fetchFloor(target.id).then((next) => {
                      applyFloor(next);
                      setSaved({
                        kind: "status",
                        text: `Bei ${plural(done.affected, "Raum", "Räumen")} sind Nummer und Nutzung getrennt.`,
                      });
                    }),
                  )
                  .catch((problem: unknown) =>
                    setNotice(errorText(problem, "Die Räume konnten nicht geändert werden.")),
                  ),
        ),
      (problem: unknown) => setNotice(errorText(problem, "Die Vorschau ist fehlgeschlagen.")),
    );
  };

  if (failed) {
    return (
      <div className="page page-wide">
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      </div>
    );
  }

  const selectedLabel = shownFloor
    ? shownFloor.name
    : node && tree
      ? (levelInfo(tree, node)?.name ?? "")
      : "";
  const floorCrumbs: Crumb[] = shownFloor
    ? [
        { label: shownFloor.city, href: levelPath("stadt", shownFloor.city_id) },
        { label: shownFloor.site, href: levelPath("standort", shownFloor.site_id) },
        { label: shownFloor.section, href: levelPath("abschnitt", shownFloor.section_id) },
      ]
    : [];

  return (
    <div className="page page-wide">
      {showRacks && from === "access-points" && (
        <BackLink to={accessPointListPath(accessPoint)}>Access Points</BackLink>
      )}
      <header className="page-head">
        <p className="module-label">IT-Bestand</p>
        <h1>Standorte</h1>
        <p className="page-sub">
          Städte, Standorte, Gebäudeabschnitte und Etagen mit Grundriss und Räumen.
          {!full && " Fehlt ein Raum oder stimmt etwas nicht, ändert es die IT."}
        </p>
      </header>
      {!tree && <Loading page />}
      {tree && tree.cities.length === 0 && (
        <section className="panel" aria-labelledby="standorte-leer">
          <div className="panel-head">
            <h2 id="standorte-leer">Noch keine Standorte</h2>
          </div>
          <div className="detail-body">
            {canEdit ? (
              <NewEntryForm kind="stadt" parentId={null} onTree={setTree} onFloor={applyFloor} />
            ) : (
              <p>Es sind noch keine Standorte angelegt.</p>
            )}
          </div>
        </section>
      )}
      {tree && shownTree && tree.cities.length > 0 && (
        <div className="loc-wrap">
          <div className={treeHidden ? "loc-layout loc-layout-wide" : "loc-layout"}>
            {selectedLabel && (
              <div className="loc-mobilebar panel">
                <strong>{selectedLabel}</strong>
                <button
                  type="button"
                  className="button button-secondary"
                  aria-expanded={mobileTree}
                  aria-controls="standortbaum"
                  onClick={() => setMobileTree(!mobileTree)}
                >
                  {mobileTree ? "Schließen" : "Standort wechseln"}
                </button>
              </div>
            )}
            <nav
              id="standortbaum"
              className={
                mobileTree || !selectedLabel ? "panel loc-tree loc-tree-open" : "panel loc-tree"
              }
              aria-label="Standorte"
              data-view={view}
              onClick={(event) => {
                // Schmal: Nach der Wahl im Baum schließt er sich wieder.
                if (event.target instanceof Element && event.target.closest("a")) {
                  setMobileTree(false);
                }
              }}
            >
              <div className="loc-tree-head">
                <span className="loc-tree-title">Standorte</span>
                <IconButton
                  icon="alles-einklappen"
                  variant="ghost"
                  small
                  className="loc-tree-collapse"
                  label="Alles einklappen"
                  onClick={() => setCollapses(collapses + 1)}
                />
                <IconButton
                  icon="einklappen"
                  variant="ghost"
                  small
                  className="loc-tree-hide"
                  label="Standortbaum ausblenden"
                  onClick={() => toggleTree(true)}
                />
              </div>
              <div
                className="lt-views"
                role="group"
                aria-label="Ansicht des Baums"
                data-abstand="verbunden"
              >
                {TREE_VIEWS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={view === option.value}
                    onClick={() => pickView(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <div className="loc-search">
                <label htmlFor="standort-suche" className="visually-hidden">
                  {showRacks
                    ? "Raum, Rack, Etage oder Standort suchen"
                    : "Raum, Etage oder Standort suchen"}
                </label>
                <input
                  id="standort-suche"
                  type="search"
                  value={query}
                  maxLength={80}
                  autoComplete="off"
                  placeholder={
                    showRacks ? "Raum, Rack, Standort suchen" : "Raum, Etage, Standort suchen"
                  }
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query.trim() && (
                  <ul className="loc-hits" aria-label="Treffer">
                    {hits.length === 0 && <li className="small">Nichts gefunden.</li>}
                    {hits.map((hit) => (
                      <li key={`${hit.kind}-${hit.name}-${hit.href}`}>
                        <button type="button" className="loc-hit" onClick={() => open(hit.href)}>
                          <strong>{hit.name}</strong>
                          <span className="small">
                            {hit.kind}
                            {hit.path ? ` · ${hit.path}` : ""}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <LocationTree
                key={collapses}
                tree={shownTree}
                floor={shownFloor}
                node={node}
                view={view}
                show={show}
                collapsed={collapses > 0}
              />
              {canEdit && (
                <details className="loc-new-city">
                  <summary>Neue Stadt</summary>
                  <NewEntryForm
                    kind="stadt"
                    parentId={null}
                    onTree={setTree}
                    onFloor={applyFloor}
                  />
                </details>
              )}
            </nav>

            <div className="loc-main">
              {treeHidden && (
                <button
                  type="button"
                  className="button button-secondary loc-tree-show"
                  onClick={() => toggleTree(false)}
                >
                  <Icon name="ausklappen" />
                  Standortbaum einblenden
                </button>
              )}
              {node && !shownFloor && (
                <LevelPanel
                  tree={shownTree}
                  node={node}
                  show={show}
                  onShow={pickShow}
                  canEdit={canEdit}
                  onTree={setTree}
                  onFloor={applyFloor}
                >
                  {access.failure}
                  {tree && access.news(floorsBelow(tree, node))}
                  <AccessPointList
                    withFloor
                    points={access.places.filter(
                      (entry) => entry[levelKey[node.level]] === node.id,
                    )}
                  />
                </LevelPanel>
              )}
              {!node && !shownFloor && floorId !== null && <Loading page />}
              {shownFloor && visible && (
                <section className="panel" aria-labelledby="etage-titel">
                  <div className="panel-head">
                    <div>
                      <Breadcrumbs crumbs={floorCrumbs} />
                      <div className="plan-title">
                        <h2 id="etage-titel">{shownFloor.name}</h2>
                        {canEdit && (
                          <IconButton
                            icon="bearbeiten"
                            variant="ghost"
                            small
                            label="Etage bearbeiten"
                            aria-expanded={floorSettings}
                            aria-controls="etage-einstellungen"
                            onClick={() => setFloorSettings(!floorSettings)}
                          />
                        )}
                      </div>
                    </div>
                    {(canEdit || (!placing && (access.tools || gear.tools))) && (
                      <div className="project-actions">
                        {!placing && gear.tools}
                        {!placing && access.tools}
                        {canEdit && (
                          <button
                            type="button"
                            className="button button-secondary"
                            aria-haspopup="dialog"
                            onClick={() => setEditing(shownFloor.id)}
                          >
                            Räume bearbeiten
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="detail-body">
                    {canEdit && floorSettings && (
                      <div id="etage-einstellungen" className="loc-floor-settings">
                        <FileDrop
                          label={shownFloor.plan ? "Grundriss ersetzen" : "Grundriss hochladen"}
                          hint="Bild als PNG, JPEG oder WebP"
                          accept={PLAN_TYPES.join(",")}
                          onFile={onFile}
                        />
                        <div className="project-actions">
                          {shownFloor.plan && (
                            <ConfirmButton
                              className="button button-secondary"
                              confirm={{
                                title: "Grundriss entfernen?",
                                text: `Das Bild der Etage ${shownFloor.name} wird gelöscht. Die Räume bleiben, sind aber ohne Grundriss nicht mehr zu sehen, bis du ein neues Bild hochlädst.`,
                                action: "Entfernen",
                                danger: true,
                              }}
                              onConfirm={() =>
                                deletePlan(shownFloor.id).then(applyFloor, (problem: unknown) =>
                                  setNotice(
                                    errorText(
                                      problem,
                                      "Der Grundriss konnte nicht entfernt werden.",
                                    ),
                                  ),
                                )
                              }
                            >
                              Grundriss entfernen
                            </ConfirmButton>
                          )}
                        </div>
                        {shownFloor.plan && (
                          <div className="loc-plan-rotation">
                            <Segmented
                              label="Ausrichtung des Grundrisses"
                              info={<InfoTip term="bestand.grundriss_ausrichtung" />}
                              value={String(shownFloor.plan.rotation)}
                              options={PLAN_ROTATIONS.map((value) => ({
                                value: String(value),
                                label: ROTATION_LABELS[value],
                              }))}
                              onChange={(value) => {
                                const rotation = Number(value) as PlanRotation;
                                rotatePlan(shownFloor.id, rotation).then(
                                  (next) => {
                                    applyFloor(next);
                                    setNotice(null);
                                    setSaved({
                                      kind: "status",
                                      text: "Die Ausrichtung des Grundrisses ist gespeichert.",
                                    });
                                  },
                                  (problem: unknown) =>
                                    setNotice(
                                      errorText(
                                        problem,
                                        "Die Ausrichtung konnte nicht gespeichert werden.",
                                      ),
                                    ),
                                );
                              }}
                            />
                          </div>
                        )}
                        <RenameDelete
                          key={`${shownFloor.id}-${shownFloor.name}-${shownFloor.position}`}
                          label="Etage"
                          name={shownFloor.name}
                          extra={{ label: "Reihenfolge", value: String(shownFloor.position) }}
                          onRename={(name, position) =>
                            updateFloor(shownFloor.id, {
                              name,
                              position: Number(position) || 0,
                            }).then(applyFloor)
                          }
                          onDelete={() =>
                            deleteLevel("floors", shownFloor.id).then((next) => {
                              setTree(next);
                              setFloorSettings(false);
                              navigate(levelPath("abschnitt", shownFloor.section_id));
                            })
                          }
                        />
                      </div>
                    )}
                    <Feedback
                      message={notice ? { kind: "alert", text: notice } : saved}
                      onClose={() => {
                        setNotice(null);
                        setSaved(null);
                      }}
                    />
                    {canEdit && editing === shownFloor.id && (
                      <PlanEditor
                        key={shownFloor.id}
                        floor={shownFloor}
                        selectedId={room?.id ?? null}
                        onFloor={applyFloor}
                        onClose={() => setEditing(null)}
                      />
                    )}
                    {canEdit && splittable > 0 && (
                      <div className="hint-box plan-split">
                        <span>
                          Bei {plural(splittable, "Raum", "Räumen")} stehen Nummer und Nutzung noch
                          zusammen im Namen.
                        </span>
                        <button
                          type="button"
                          className="button button-secondary"
                          onClick={() => askSplit(shownFloor)}
                        >
                          Aufteilung ansehen
                        </button>
                      </div>
                    )}
                    {access.failure}
                    {gear.failure}
                    {access.active && access.tools}
                    <div className="plan-area">
                      <div className="plan-with-list">
                        {shownFloor.plan || full ? (
                          <div className="plan-main">
                            <PlanZoom
                              key={shownFloor.id}
                              ratio={planRatio(shownFloor)}
                              bar={<PlanBar show={show} onShow={pickShow} switches={switches} />}
                              focus={
                                side
                                  ? undefined
                                  : room && {
                                      id: room.id,
                                      ...rectToView(room, shownFloor.plan?.rotation ?? 0),
                                    }
                              }
                            >
                              <PlanView
                                floor={visible}
                                placing={placing}
                                byKind
                                flagsAround={pointsShown ? access.points : NO_POINTS}
                                roomText={
                                  stock
                                    ? undefined
                                    : (entry) => roomKindText(entry.kind) || "Büro & übrige"
                                }
                                selectedId={room?.id ?? null}
                                pointedId={pointed}
                                numbers={numbersShown}
                                spots={!spotsShown ? [] : planSpots(visible)}
                                label={`Grundriss ${shownFloor.name}`}
                                onSelect={(entry) =>
                                  navigate(
                                    locationPath(
                                      shownFloor.id,
                                      entry.id === room?.id ? null : entry.id,
                                    ),
                                  )
                                }
                              >
                                {gear.pins}
                                {access.pins}
                              </PlanView>
                            </PlanZoom>
                            {(shownFloor.rooms.length > 0 || access.legend || gear.legend) && (
                              <p className="small plan-legend plan-kinds">
                                {shownFloor.rooms.length > 0 && show !== "buero" && (
                                  <span className="plan-kind">
                                    <RoomKey part="technik" /> Technik, schraffiert
                                  </span>
                                )}
                                {shownFloor.rooms.length > 0 && show !== "technik" && (
                                  <span className="plan-kind">
                                    <RoomKey part="buero" /> Büro &amp; übrige
                                  </span>
                                )}
                                {visible.rooms.some((entry) => isHallway(entry.kind)) && (
                                  <span className="plan-kind">
                                    <RoomKey part="flur" /> Flur
                                  </span>
                                )}
                                {spotsShown && visible.workplaces.length > 0 && (
                                  <>
                                    <span className="plan-kind">
                                      <span className="plan-dot" aria-hidden="true" /> Platz belegt
                                      oder Pool
                                    </span>
                                    <span className="plan-kind">
                                      <span className="plan-dot plan-dot-free" aria-hidden="true" />{" "}
                                      Platz frei
                                    </span>
                                  </>
                                )}
                                {gear.legend}
                                {access.legend}
                              </p>
                            )}
                          </div>
                        ) : (
                          <div className="plan-main">
                            <div className="plan-bar">
                              <PlanBar show={show} onShow={pickShow} switches={[]} />
                            </div>
                            <p className="small">
                              Für diese Etage gibt es keinen Grundriss, deshalb nur die Liste.
                            </p>
                          </div>
                        )}
                        {side ? (
                          side
                        ) : room ? (
                          <RoomPanel
                            key={`${room.id}-${room.x}-${room.y}-${room.w}-${room.h}-${room.name}-${room.kind}-${room.corners?.join() ?? ""}`}
                            room={room}
                            rotation={shownFloor.plan?.rotation ?? 0}
                            workplaces={shownFloor.workplaces.filter(
                              (spot) => spot.room_id === room.id,
                            )}
                            canEdit={canEdit}
                            onBack={() => navigate(locationPath(shownFloor.id))}
                            stock={stock}
                            showRacks={showRacks}
                            racks={racks?.filter((rack) => rack.room.id === room.id) ?? null}
                            devices={gear.inRoom(room.id)}
                            points={
                              <AccessPointList
                                points={access.points.filter((entry) => entry.room?.id === room.id)}
                              />
                            }
                            onSave={(body) => updateRoom(room.id, body).then(applyFloor)}
                            onDelete={() =>
                              deleteRoom(room.id).then((next) => {
                                applyFloor(next);
                                navigate(locationPath(next.id));
                              })
                            }
                          />
                        ) : null}
                        {/* Beim Verschieben und Einzeichnen führte ein Klick in die Liste mittendrin weg */}
                        {!(side && placing) && (
                          <div className="plan-lists">
                            {!room && !side && access.news()}
                            <RoomList
                              rooms={visible.rooms}
                              stock={stock}
                              rackCounts={rackCounts}
                              emptyText={
                                shownFloor.rooms.length > 0
                                  ? "Auf dieser Etage gibt es keinen Raum dieser Art."
                                  : canEdit
                                    ? "Noch keine Räume. Mit „Räume bearbeiten“ zeichnest du sie im Grundriss ein."
                                    : "Noch keine Räume."
                              }
                              onPoint={setPointed}
                              selectedId={room?.id ?? null}
                              onOpen={(entry) => {
                                setPointed(null);
                                showChosen();
                                navigate(locationPath(shownFloor.id, entry.id));
                              }}
                            />
                            {access.list}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </section>
              )}
            </div>
          </div>
        </div>
      )}
      {access.dialogs}
      {gear.dialog}
      {confirmDialog}
    </div>
  );
}
