import { useEffect, useRef, useState } from "react";
import { Field } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { SearchField } from "../../components/SearchField";
import {
  FROM_LIST,
  STATE_TEXT,
  stateOf,
  type AccessPoint,
  type AccessPoints,
  type NewDevice,
} from "../racks/accessPoints";
import { nameFrom } from "./AccessPointForms";
import { StateBadge } from "./AccessPointPins";
import {
  fetchLocations,
  locationPath,
  type Floor,
  type LocationLevel,
  type Locations,
} from "./api";

/** In der Adresse der Etage: Einzeichnen ist offen, mit der Nummer eines Geräts oder `DRAW_ANY` */
export const DRAW_PARAM = "einzeichnen";
export const DRAW_ANY = "ja";
/** So viele Geräte zeigt eine Gruppe zuerst, danach jeweils `MORE` mehr */
const FIRST = 6;
const MORE = 50;
/** Ab so vielen Etagen gibt es eine Suche, am Gebäude dann im Fenster */
const MANY_FLOORS = 12;
const HEIRS = "Vermutlich Ersatz";

const lower = (value: string) => value.toLocaleLowerCase("de");
const count = (devices: number) =>
  devices === 1 ? "1 Access Point ohne Platz" : `${devices} Access Points ohne Platz`;

export const drawPath = (floorId: number, deviceId?: number) =>
  `${locationPath(floorId)}?${DRAW_PARAM}=${deviceId ?? DRAW_ANY}`;

/** Platz mit dem Namen dieses Geräts, dessen altes Gerät weg ist und den die Person pflegt */
export const swapPlace = (data: AccessPoints, device: NewDevice): AccessPoint | null =>
  data.places.find((place) => place.id === device.swap_place_id && place.can_edit) ?? null;

// --- Etage wählen -------------------------------------------------------------------------------

/** Nur, was unter der gewählten Ebene liegt */
export function floorsBelow(
  tree: Locations,
  node: { level: LocationLevel; id: number },
): Locations {
  const { level, id } = node;
  return {
    cities: tree.cities
      .filter((city) => level !== "stadt" || city.id === id)
      .map((city) => ({
        ...city,
        sites: city.sites
          .filter((site) => level !== "standort" || site.id === id)
          .map((site) => ({
            ...site,
            sections: site.sections.filter((part) => level !== "abschnitt" || part.id === id),
          })),
      })),
  };
}

interface FloorOption {
  id: number;
  label: string;
}
interface SiteFloors {
  id: number;
  name: string;
  floors: FloorOption[];
}

/** Etagen je Standort; der Abschnitt steht nur dabei, wenn es mehrere gibt */
function floorsBySite(tree: Locations): SiteFloors[] {
  return tree.cities.flatMap((city) =>
    city.sites
      .map((site) => ({
        id: site.id,
        name: tree.cities.length > 1 ? `${site.name}, ${city.name}` : site.name,
        floors: site.sections.flatMap((section) =>
          section.floors.map((floor) => ({
            id: floor.id,
            label: site.sections.length > 1 ? `${section.name}, ${floor.name}` : floor.name,
          })),
        ),
      }))
      .filter((site) => site.floors.length > 0),
  );
}

function FloorLinks({
  sites,
  hrefOf,
  hintOf = () => "",
}: {
  sites: readonly SiteFloors[];
  hrefOf: (floorId: number) => string;
  hintOf?: (site: SiteFloors) => string;
}) {
  return sites.map((site) => (
    <section key={site.id} className="ap-floors" aria-label={site.name}>
      <h3>
        {site.name} {hintOf(site) && <span className="small">{hintOf(site)}</span>}
      </h3>
      <div className="actions">
        {site.floors.map((floor) => (
          <Link key={floor.id} to={hrefOf(floor.id)} className="button button-secondary">
            {floor.label}
          </Link>
        ))}
      </div>
    </section>
  ));
}

/** Fenster „Wo hängt …?“: führt zum Grundriss der Etage, dort geht es mit dem Einzeichnen weiter */
export function FloorDialog({
  name = "",
  deviceId,
  tree: given = null,
  nearFloors,
  firewall = "",
  fromList = false,
  onClose,
}: {
  /** leer: noch kein Gerät gewählt */
  name?: string;
  deviceId?: number;
  /** ohne Angabe lädt das Fenster alle Standorte */
  tree?: Locations | null;
  /** Etagen, auf denen schon Access Points derselben Firewall hängen; ihr Standort steht oben */
  nearFloors?: ReadonlySet<number>;
  firewall?: string;
  fromList?: boolean;
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<Locations | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const tree = given ?? loaded;
  useEffect(() => {
    if (given) {
      return;
    }
    let active = true;
    fetchLocations().then(
      (found) => active && setLoaded(found),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [given]);

  const all = tree ? floorsBySite(tree) : [];
  const near = (site: SiteFloors) => site.floors.some((floor) => nearFloors?.has(floor.id));
  const needle = lower(search.trim());
  const sites = all
    .map((site) => ({
      ...site,
      floors: site.floors.filter((floor) => lower(`${site.name} ${floor.label}`).includes(needle)),
    }))
    .filter((site) => site.floors.length > 0)
    .sort((a, b) => Number(near(b)) - Number(near(a)));
  const total = all.reduce((sum, site) => sum + site.floors.length, 0);

  return (
    <FormDialog
      narrow
      title={name ? `Wo hängt ${name}?` : "Auf welcher Etage?"}
      sub="Wähl die Etage. Danach tippst du auf dem Grundriss auf die Stelle."
      dirty={false}
      actions={null}
      onSubmit={(event) => event.preventDefault()}
      onClose={onClose}
    >
      {failed && <p role="alert">Die Standorte konnten nicht geladen werden.</p>}
      {!tree && !failed && <p role="status">Wird geladen …</p>}
      {total > MANY_FLOORS && (
        <SearchField
          noPanel
          label="Etage suchen"
          placeholder="Gebäude oder Etage …"
          value={search}
          onChange={setSearch}
        />
      )}
      {tree && sites.length === 0 && (
        <p>
          {total === 0
            ? "Es gibt noch keine Etage. Leg sie zuerst unter „Standorte“ an."
            : "Keine Etage passt zur Suche."}
        </p>
      )}
      <FloorLinks
        sites={sites}
        hrefOf={(id) => drawPath(id, deviceId) + (fromList ? `&${FROM_LIST}` : "")}
        hintOf={(site) => (firewall && near(site) ? `hier ist ${firewall} schon im Einsatz` : "")}
      />
    </FormDialog>
  );
}

// --- Hinweis statt der langen Liste ---------------------------------------------------------------

/** Neue Geräte aus der FortiGate: nur die Zahl und der Weg zum Einzeichnen */
export function DrawBox({
  data,
  tree = null,
  onStart,
}: {
  data: AccessPoints;
  /** Keine Etage gewählt: die Etagen, die zur Wahl stehen */
  tree?: Locations | null;
  /** Etage ist gewählt */
  onStart?: () => void;
}) {
  const [choosing, setChoosing] = useState(false);
  if (data.new_devices.length === 0) {
    return null;
  }
  const heirs = data.new_devices.filter((device) => swapPlace(data, device)).length;
  const sites = tree ? floorsBySite(tree) : [];
  const few = sites.reduce((sum, site) => sum + site.floors.length, 0) <= MANY_FLOORS;
  return (
    <section className="hint-box ap-draw-box" aria-labelledby="ap-neu">
      <h3 id="ap-neu">
        {count(data.new_devices.length)} <InfoTip term="racks.ap-neu" />
      </h3>
      <p className="small">
        Die FortiGate kennt sie, eingezeichnet sind sie noch nicht.
        {heirs > 0 &&
          ` ${heirs === 1 ? "Einer ist" : `${heirs} sind`} vermutlich Ersatz für ein Gerät, das schon einen Platz hat.`}
      </p>
      {data.can_create && onStart && (
        <button type="button" className="button button-primary" onClick={onStart}>
          Access Points einzeichnen
        </button>
      )}
      {data.can_create && !onStart && sites.length > 0 && (
        <>
          <p>Auf welcher Etage willst du einzeichnen?</p>
          {few ? (
            <FloorLinks sites={sites} hrefOf={(id) => drawPath(id)} />
          ) : (
            <button
              type="button"
              className="button button-secondary"
              aria-haspopup="dialog"
              onClick={() => setChoosing(true)}
            >
              Etage wählen
            </button>
          )}
        </>
      )}
      {choosing && <FloorDialog tree={tree} onClose={() => setChoosing(false)} />}
    </section>
  );
}

// --- Auswahl neben dem Grundriss -------------------------------------------------------------------

interface Group {
  key: string;
  name: string;
  hint: string;
  /** offen, solange niemand sie auf- oder zuklappt */
  open: boolean;
  devices: NewDevice[];
}

/** Vermutlicher Ersatz zuerst, dann je Firewall; oben die, die an diesem Standort schon laufen */
export function drawGroups(data: AccessPoints, siteId: number, search: string): Group[] {
  const needle = lower(search.trim());
  const hits = data.new_devices.filter((device) =>
    [device.name, device.model, device.serial, device.firewall].some((value) =>
      lower(value).includes(needle),
    ),
  );
  const here = new Set(
    data.places.filter((place) => place.site_id === siteId).map((place) => place.device?.firewall),
  );
  const heirs = hits.filter((device) => swapPlace(data, device));
  const rest = hits.filter((device) => !heirs.includes(device));
  const gates = [...new Set(rest.map((device) => device.firewall))].sort(
    (a, b) =>
      Number(here.has(b)) - Number(here.has(a)) || a.localeCompare(b, "de", { numeric: true }),
  );
  const alone = gates.length === 1;
  return [
    ...(heirs.length > 0
      ? [{ key: HEIRS, name: HEIRS, hint: "", open: true, devices: heirs }]
      : []),
    ...gates.map((gate) => ({
      key: `fw ${gate}`,
      // Ohne das Recht „FortiGate“ nennt der Server keine Firewall
      name: gate || (alone ? "Noch ohne Platz" : "Ohne Firewall"),
      hint: gate && here.has(gate) ? "hier schon im Einsatz" : "",
      open: alone || needle !== "" || here.has(gate),
      devices: rest.filter((device) => device.firewall === gate),
    })),
  ];
}

function GroupItems({
  group,
  data,
  chosenId,
  onChoose,
}: {
  group: Group;
  data: AccessPoints;
  chosenId: number | null;
  onChoose: (id: number | null) => void;
}) {
  const [limit, setLimit] = useState(FIRST);
  const at = group.devices.findIndex((device) => device.id === chosenId);
  // Das gewählte Gerät ist immer zu sehen, auch wenn es weiter hinten steht
  const shown = group.devices.slice(0, Math.max(limit, at + 1));
  const rest = Math.min(group.devices.length - shown.length, MORE);
  return (
    <>
      <ul className="ap-draw-items">
        {shown.map((device) => {
          const place = swapPlace(data, device);
          return (
            <li key={device.id}>
              <button
                type="button"
                className="room-row ap-draw-item"
                aria-pressed={device.id === chosenId}
                onClick={() => onChoose(device.id === chosenId ? null : device.id)}
              >
                <span className="room-row-main">
                  <span className="room-row-name">{device.name || device.serial}</span>
                  <span className="small room-row-line">
                    {[device.model, device.name && device.serial, place && device.firewall]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {place && (
                    <span className="small room-row-line">
                      Gleicher Name wie der Platz {place.name}
                    </span>
                  )}
                </span>
                <span className="small room-row-count ap-state">
                  <StateBadge state={device.state} />
                  {STATE_TEXT[device.state]}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {rest > 0 && (
        <button
          type="button"
          className="button button-ghost"
          onClick={() => setLimit(shown.length + MORE)}
        >
          Weitere {rest} zeigen
        </button>
      )}
    </>
  );
}

/**
 * Access Points einzeichnen: Gerät wählen, dann auf die Stelle im Grundriss tippen. Wird es eng,
 * steht die Auswahl über dem Grundriss und klappt zu, sobald ein Gerät gewählt ist.
 */
export function DrawPanel({
  data,
  floor,
  chosen,
  area,
  areaMissing,
  busy,
  onChoose,
  onArea,
  onPlace,
  onTake,
  onOther,
  onDone,
}: {
  data: AccessPoints;
  floor: Floor;
  chosen: NewDevice | null;
  area: string;
  /** Beim Setzen fehlte der Bereich */
  areaMissing: boolean;
  busy: boolean;
  onChoose: (id: number | null) => void;
  onArea: (area: string) => void;
  /** Ohne Zeiger: in die Mitte, auf einer Etage ohne Grundriss ohne Lage */
  onPlace: () => void;
  onTake: (device: NewDevice, place: AccessPoint) => void;
  onOther: () => void;
  onDone: () => void;
}) {
  const [search, setSearch] = useState("");
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const heading = useRef<HTMLHeadingElement>(null);
  const picked = useRef<HTMLDivElement>(null);
  const hasPlan = Boolean(floor.plan);
  const chosenId = chosen?.id ?? null;
  const left = data.new_devices.length;
  // Wird es eng, geht die Auswahl über dem Grundriss auf und damit außerhalb des Bilds
  useEffect(() => {
    heading.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  // Beim Öffnen und nach jedem Setzen: Der Knopf mit dem Fokus kann verschwunden sein
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [left]);
  useEffect(() => {
    if (chosenId !== null) {
      picked.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [chosenId]);

  const place = chosen && swapPlace(data, chosen);
  const name = chosen ? nameFrom(chosen, data) : "";
  const groups = drawGroups(data, floor.site_id, search);
  return (
    <section
      className="room-side ap-draw"
      aria-labelledby="ap-einzeichnen"
      data-gewaehlt={chosen ? true : undefined}
    >
      <div className="ap-draw-head">
        <h3 id="ap-einzeichnen" ref={heading} tabIndex={-1}>
          Access Points einzeichnen
        </h3>
        <button type="button" className="button button-secondary" onClick={onDone}>
          Fertig
        </button>
      </div>
      {data.own_areas.length > 1 && (
        <Field
          id="ap-einzeichnen-bereich"
          label="Bereich"
          required
          hint="Gilt für alle, die du jetzt einzeichnest."
          error={areaMissing && !area ? "Wähl einen deiner Bereiche." : null}
        >
          {(control) => (
            <select {...control} value={area} onChange={(event) => onArea(event.target.value)}>
              <option value="">bitte wählen</option>
              {data.own_areas.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      <div role="status">
        {chosen && (
          <div ref={picked} className="hint-box ap-draw-chosen">
            <p>
              <strong>{chosen.name || chosen.serial}</strong> ist gewählt.{" "}
              {hasPlan
                ? "Tipp auf die Stelle im Grundriss, an der er hängt."
                : "Diese Etage hat keinen Grundriss, trag ihn direkt ein."}
            </p>
            {name !== chosen.name && <p className="small">Der Platz heißt dann {name}.</p>}
            {place && (
              <p className="small">
                Gleicher Name wie der Platz {place.name}, dort: {STATE_TEXT[stateOf(place)]}.
              </p>
            )}
          </div>
        )}
      </div>
      {chosen && (
        <div className="actions">
          {place && (
            <button
              type="button"
              className="button button-primary"
              disabled={busy}
              onClick={() => onTake(chosen, place)}
            >
              Bei {place.name} tauschen
            </button>
          )}
          <button
            type="button"
            className={`button ${hasPlan || place ? "button-secondary" : "button-primary"}`}
            disabled={busy}
            onClick={onPlace}
          >
            {hasPlan ? "In die Mitte setzen" : "Hier eintragen"}
          </button>
          <button
            type="button"
            className="button button-secondary ap-draw-again"
            onClick={() => onChoose(null)}
          >
            Anderen wählen
          </button>
        </div>
      )}
      <div className="ap-draw-list">
        {!chosen && left > 0 && (
          <p>
            Wähl einen Access Point
            {hasPlan ? ", dann tippst du auf seine Stelle im Grundriss." : "."}
          </p>
        )}
        {left === 0 && <p>Alle Access Points aus der FortiGate haben einen Platz.</p>}
        {left > FIRST && (
          <SearchField
            noPanel
            placeholder="Name, Modell, Seriennummer …"
            value={search}
            onChange={setSearch}
          />
        )}
        {left > 0 && groups.length === 0 && <p>Kein Access Point ohne Platz passt zur Suche.</p>}
        {groups.map((group) => {
          const mine = group.devices.some((device) => device.id === chosenId);
          const open = toggled[group.key] ?? (group.open || mine);
          return (
            <div key={`${group.key} ${search}`} className="ap-draw-group">
              <button
                type="button"
                className="ap-draw-toggle"
                aria-expanded={open}
                onClick={() => setToggled({ ...toggled, [group.key]: !open })}
              >
                <span>
                  {group.name} {group.hint && <span className="small">{group.hint}</span>}
                </span>
                <span className="small">{group.devices.length}</span>
                <Icon name={open ? "pfeil-unten" : "pfeil-rechts"} small />
              </button>
              {open && (
                <GroupItems group={group} data={data} chosenId={chosenId} onChoose={onChoose} />
              )}
            </div>
          );
        })}
        <button type="button" className="button button-ghost" onClick={onOther}>
          Ohne FortiGate eintragen
        </button>
      </div>
    </section>
  );
}
