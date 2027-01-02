import { DeptTag } from "../../components/DeptTag";
import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { BulkDialog } from "../../components/BulkDialog";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { Loading } from "../../components/Loading";
import {
  AREA_PARAM,
  areaPicks,
  DEPT_PARAM,
  deptOptions,
  inArea,
  inDept,
  PickField,
  SITE_PARAM,
  usePick,
} from "../../components/PickFilter";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { ListChoice } from "../../components/ListChoice";
import { RECENT_DEPARTMENTS } from "../../components/recentChoice";
import { MenuButton } from "../../components/MenuButton";
import { usePageMessage } from "../../components/nextMessage";
import { rowLink } from "../../components/rowLink";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { TodoCompare, TodoPanel, TodoPill, type TodoItem } from "../../components/TodoPanel";
import {
  countedSites,
  SiteBar,
  siteMark,
  SiteTag,
  type SiteOption,
} from "../../components/SiteTag";
import {
  compareStable,
  GroupHead,
  SortGroupFields,
  SortHeader,
  useClosedGroups,
  useSortGroup,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";
import { NETZ_VLANS_CHECK_PATH } from "../../navigation";
import { navigate, useSearchParam, viewParam, useKept } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { MissingVlans, Side, type Missing } from "../racks/VlanDeviation";
import { fetchVlanCheck, type VlanCheck } from "../racks/vlanCheckApi";
import { subnetPath, type Ref } from "./subnetsApi";
import type { Chosen } from "./ownArea";
import { FoundVlans, VlanForm, vlans as vlanCount } from "./VlanForms";
import { VlanTag } from "./VlanTag";
import {
  applyVlanBulk,
  exportVlans,
  fetchVlans,
  placeOptions,
  previewVlanBulk,
  vlanPath,
  vlanText,
  type Vlan,
  type VlanBulk,
  type VlansData,
} from "./vlansApi";

const FILTERS = [
  "alle",
  "meine",
  "klaeren",
  "ohne-netz",
  "ohne-bereich",
  "ohne-abteilung",
] as const;
type Filter = (typeof FILTERS)[number];
type Sort = "nummer" | "name" | "netze" | "anschluesse" | "eingetragen";
type Group = "keine" | "standort" | "bereich" | "zustaendig";

const SORTS: SortOption<Sort>[] = [
  { key: "nummer", label: "Nummer", up: "kleinste zuerst", down: "größte zuerst" },
  { key: "name", label: "Name", up: "A bis Z", down: "Z bis A" },
  { key: "netze", label: "Netze", up: "wenige zuerst", down: "viele zuerst" },
  { key: "anschluesse", label: "Anschlüsse", up: "wenige zuerst", down: "viele zuerst" },
  { key: "eingetragen", label: "Eingetragen", up: "älteste zuerst", down: "neueste zuerst" },
];
const GROUPS: GroupOption<Group>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "standort", label: "nach Standort" },
  { key: "bereich", label: "nach Bereich" },
  { key: "zustaendig", label: "nach Abteilung" },
];
const STEP = 200;
const EVERYWHERE = "überall";

const text = (value: string) => value.toLocaleLowerCase("de");
/** Erklärt, warum die Zahlen je Standort zusammen mehr ergeben als alle */
const everywhereNote = (count: number) =>
  count === 0
    ? undefined
    : count === 1
      ? "1 gilt überall und zählt an jedem Standort mit."
      : `${count} gelten überall und zählen an jedem Standort mit.`;
const placeName = (vlan: Vlan) => vlan.site?.name ?? EVERYWHERE;

function groupOf(vlan: Vlan, group: Group): string {
  switch (group) {
    case "standort":
      return vlan.site?.name ?? "Überall";
    case "bereich":
      return vlan.area?.name ?? "Ohne Bereich";
    case "zustaendig":
      return vlan.department?.name ?? "Ohne Abteilung";
    default:
      return "";
  }
}

const byNumber = (left: Vlan, right: Vlan) =>
  left.number - right.number || placeName(left).localeCompare(placeName(right), "de");
const COMPARE: Record<Sort, (left: Vlan, right: Vlan) => number> = {
  nummer: byNumber,
  name: (left, right) => left.name.localeCompare(right.name, "de"),
  netze: (left, right) => left.nets.length - right.nets.length,
  anschluesse: (left, right) => left.ports - right.ports,
  eingetragen: (left, right) => left.created_at.localeCompare(right.created_at),
};

/** VLAN → offene Abweichungen, an denen es beteiligt ist */
function openByVlan(check: VlanCheck | null): Map<number, number> {
  const out = new Map<number, number>();
  for (const row of check?.deviations ?? []) {
    for (const id of row.kept ? [] : row.changed) {
      out.set(id, (out.get(id) ?? 0) + 1);
    }
  }
  return out;
}

/** VLANs, die an Switches gelten, aber an deren Standort nicht eingetragen sind */
function unknownVlans(check: VlanCheck | null) {
  const out = new Map<string, { number: number; site: Vlan["site"]; names: string[] }>();
  for (const entry of check?.switches ?? []) {
    for (const number of entry.unknown) {
      const key = `${number}|${entry.site?.id ?? ""}`;
      const known = out.get(key) ?? { number, site: entry.site, names: [] };
      known.names.push(entry.name);
      out.set(key, known);
    }
  }
  return [...out].sort(([, left], [, right]) => left.number - right.number);
}

/** Höchstens so viele Punkte stehen im Kasten, die übrigen im Abgleich */
const TODO_MAX = 50;
const NAMES_SHOWN = 3;

/** „switch-01, switch-02 und 4 weiteren“ */
function someNames(names: string[]): string {
  const rest = names.length - NAMES_SHOWN;
  const first = names.slice(0, NAMES_SHOWN).join(", ");
  return rest > 0 ? `${first} und ${rest} weiteren` : first;
}

/** Die Punkte über der Liste: erst Anschlüsse, die abweichen, dann VLANs, die fehlen. */
function todoOf(check: VlanCheck | null, create: (missing: Missing) => void) {
  const deviations = (check?.deviations ?? []).filter((row) => !row.kept);
  const unknown = unknownVlans(check);
  const items: TodoItem[] = [
    ...deviations.slice(0, TODO_MAX).map((row) => ({
      key: `anschluss-${row.id}`,
      what: `${row.device}, Anschluss ${row.port}`,
      text: (
        <TodoCompare
          sides={[
            ["Eingetragen", <Side side={row.entered} />],
            ["Am Switch", <Side side={row.found} />],
          ]}
        />
      ),
      action: row.can_edit ? "Klären" : "Ansehen",
      run: () => navigate(`${NETZ_VLANS_CHECK_PATH}?auswahl=${row.id}`),
    })),
    ...unknown.slice(0, TODO_MAX).map(([key, { number, site, names }]) => {
      const place = site?.name ?? "ohne Standort";
      return {
        key: `vlan-${key}`,
        what: `VLAN ${number}, ${place}`,
        text: `läuft auf ${someNames(names)}, ist ${site ? `für ${place}` : "hier"} aber nicht eingetragen.`,
        action: check?.can_create ? "Anlegen" : "Ansehen",
        run: () =>
          check?.can_create
            ? create({ numbers: [number], site: site?.id ?? null })
            : navigate(NETZ_VLANS_CHECK_PATH),
      };
    }),
  ];
  return { items: items.slice(0, TODO_MAX), total: deviations.length + unknown.length };
}

const matchesFilter = (vlan: Vlan, filter: Filter, open: Map<number, number>) =>
  filter === "alle" ||
  (filter === "klaeren" && open.has(vlan.id)) ||
  (filter === "meine" && vlan.can_edit) ||
  (filter === "ohne-netz" && vlan.nets.length === 0) ||
  (filter === "ohne-bereich" && !vlan.area) ||
  (filter === "ohne-abteilung" && !vlan.department);
/** Am Standort gelten auch die VLANs, die es überall gibt. */
const matchesSite = (vlan: Vlan, site: string) =>
  site === "" || !vlan.site || String(vlan.site.id) === site;
const matchesSearch = (vlan: Vlan, needle: string) =>
  needle === "" ||
  [
    `vlan ${vlan.number}`,
    vlan.name,
    vlan.note,
    placeName(vlan),
    vlan.area?.name ?? "",
    vlan.department?.name ?? "",
    ...vlan.nets.flatMap((net) => [net.cidr, net.name]),
  ].some((value) => text(value).includes(needle));

/** Treffer der Suche zuerst, dann Netze am gewählten Standort: So stehen sie in der gekürzten
 *  Aufzählung */
const netsFor = (vlan: Vlan, needle: string, site: string) => {
  const rank = (net: Vlan["nets"][number]) =>
    (needle !== "" && [net.cidr, net.name].some((value) => text(value).includes(needle)) ? 0 : 2) +
    (site !== "" && String(net.site_id) === site ? 0 : 1);
  return [...vlan.nets].sort((left, right) => rank(left) - rank(right));
};

type SetField = "bereich" | "standort" | "abteilung";
/** Entfernen ist eine eigene Möglichkeit, damit ein leeres Feld nie etwas löscht. */
type BulkField = "" | SetField | "standort-leer" | "abteilung-leer";

/** Mehrere VLANs ändern: Feld, neuer Wert und die Vorschau des Servers. */
function VlanBulkDialog({
  data,
  ids,
  actions,
  onExport,
  onClose,
}: {
  data: VlansData;
  ids: number[];
  actions: Omit<Parameters<typeof useBulkRun<VlanBulk>>[0], "ask" | "onExport">;
  onExport: () => void;
  onClose: () => void;
}) {
  const [field, setField] = useState<BulkField>("");
  const [value, setValue] = useState("");
  const clears = field.endsWith("-leer");
  const body: VlanBulk | null = clears
    ? { ids, action: field.slice(0, -5) as SetField, value: null }
    : field !== "" && value !== ""
      ? { ids, action: field as SetField, value: Number(value) }
      : null;
  const choices: Record<SetField, { label: string; unit: string; items: readonly Ref[] }> = {
    bereich: { label: "Neuer Bereich", unit: "Bereiche", items: data.own_areas },
    standort: { label: "Neuer Standort", unit: "Standorte", items: data.sites },
    abteilung: { label: "Neue zuständige Abteilung", unit: "Abteilungen", items: data.departments },
  };
  const choice = field !== "" && !clears ? choices[field as SetField] : null;
  return (
    <BulkDialog<VlanBulk>
      {...actions}
      onExport={onExport}
      title={`${vlanCount(ids.length)} bearbeiten`}
      dirty={field !== ""}
      body={body}
      action="{n} ändern"
      verb="geändert"
      onClose={onClose}
    >
      <Field label="Was ändern?" wide>
        {(control) => (
          <select
            {...control}
            value={field}
            onChange={(event) => {
              setField(event.target.value as BulkField);
              setValue("");
            }}
          >
            <option value="">bitte wählen</option>
            {data.areas.length > 0 && <option value="bereich">Bereich</option>}
            {data.sites.length > 0 && <option value="standort">Standort</option>}
            {data.departments.length > 0 && <option value="abteilung">Zuständige Abteilung</option>}
            <option value="standort-leer">Überall gültig machen</option>
            {/* Pflicht, sobald es Abteilungen gibt */}
            {data.departments.length === 0 && (
              <option value="abteilung-leer">Zuständige austragen</option>
            )}
          </select>
        )}
      </Field>
      {choice && (
        <ListChoice
          key={field}
          label={choice.label}
          unit={choice.unit}
          recent={field === "abteilung" ? RECENT_DEPARTMENTS : undefined}
          options={choice.items.map((item) => ({ id: item.id, label: item.name }))}
          value={value}
          onChange={setValue}
        />
      )}
    </BulkDialog>
  );
}

const NETS_SHOWN = 3;

/** Eine Zeile der Liste */
function VlanRow({
  vlan,
  grouped,
  open,
  needle,
  site,
  sites,
  pick,
}: {
  vlan: Vlan;
  /** Nach Abteilung gruppiert: Dann steht sie im Kopf der Gruppe, in der Spalte nur der Bereich */
  grouped: boolean;
  /** Offene Abweichungen */
  open: number;
  /** Suchtext */
  needle: string;
  /** Gewählter Standort, leer für alle */
  site: string;
  sites: readonly SiteOption[];
  /** Spalte mit Kästchen; null: Die Person pflegt keine VLANs */
  pick: { checked: boolean; onChange: (checked: boolean) => void } | null;
}) {
  const area = vlan.area?.name;
  return (
    <tr
      data-klaeren={open > 0 ? "" : undefined}
      {...rowLink({ onOpen: () => navigate(vlanPath(vlan.id)) })}
    >
      {pick && (
        <td className="col-pick">
          {vlan.can_edit && (
            <input
              type="checkbox"
              className="check"
              aria-label={`${vlanText(vlan)}, ${placeName(vlan)}, auswählen`}
              checked={pick.checked}
              onChange={(event) => pick.onChange(event.target.checked)}
            />
          )}
        </td>
      )}
      <th scope="row">
        <div className="cell-with-pill">
          <VlanTag vlan={vlan} />
          <TodoPill count={open} />
        </div>
        {vlan.note && <div className="cell-sub dns-wrap">{vlan.note}</div>}
      </th>
      {grouped ? (
        <td data-label="Bereich" className={area ? undefined : "net-no-card"}>
          {area ?? <span className="budget-muted">–</span>}
        </td>
      ) : (
        <td data-label="Zuständig">
          <DeptTag department={vlan.department} />
          {area && <div className="cell-sub">Bereich {area}</div>}
        </td>
      )}
      <td data-label="Standort">
        <SiteTag site={siteMark(sites, vlan.site)} none={EVERYWHERE} />
      </td>
      <td data-label="Netze">
        {vlan.nets.length > 0 ? (
          <ul className="vlan-nets">
            {netsFor(vlan, needle, site)
              .slice(0, NETS_SHOWN)
              .map((net) => (
                <li key={net.id}>
                  <Link to={subnetPath(net.id)} className="mono">
                    {net.cidr}
                  </Link>
                  {/* Gilt das VLAN überall, sagt erst das Netz, wo es liegt */}
                  {!vlan.site && net.site_id !== null && (
                    <SiteTag site={siteMark(sites, { id: net.site_id, name: net.site })} small />
                  )}
                  {net.name !== vlan.name && (
                    <span className="small budget-muted dns-wrap">{net.name}</span>
                  )}
                </li>
              ))}
            {vlan.nets.length > NETS_SHOWN && (
              <li className="small">+ {vlan.nets.length - NETS_SHOWN} weitere</li>
            )}
          </ul>
        ) : (
          <span className="budget-muted">kein Netz</span>
        )}
      </td>
      <td data-label="Anschlüsse" className="col-ports">
        {vlan.ports > 0 ? (
          <>
            {vlan.ports}
            <div className="cell-sub">
              an {vlan.switches === 1 ? "1 Switch" : `${vlan.switches} Switches`}
            </div>
          </>
        ) : (
          <span className="budget-muted">an keinem</span>
        )}
      </td>
    </tr>
  );
}

/**
 * IT-Bestand › Netz › VLANs. Lang, weil Filter, Auswahl und Liste denselben Zustand teilen; Zeile,
 * Punkte und Fenster stehen für sich.
 */
export function VlansPage({ canCheck }: { canCheck: boolean }) {
  const [data, setData] = useState<VlansData | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [search, setSearch] = useKept("suche");
  const [filter, setFilter] = useState<Filter>(() => {
    const wanted = viewParam(FILTERS, "alle");
    return wanted === "klaeren" && !canCheck ? "alle" : wanted;
  });
  const [site, setSite] = usePick(SITE_PARAM);
  const [area, setArea] = usePick(AREA_PARAM);
  const [department, setDepartment] = usePick(DEPT_PARAM);
  const [message, setMessage] = usePageMessage();
  const [created, setCreated] = useState<{ round: number; notice: string | null; kept?: Chosen }>({
    round: 0,
    notice: null,
  });
  const [bulkOpen, setBulkOpen] = useState(false);
  const [ask, confirmDialog] = useConfirm();
  const selected = useSearchParam("auswahl");
  const sortGroup = useSortGroup<Sort, Group>({
    storageKey: "werkbank-netz-vlans-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "nummer", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    fetchVlans().then(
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

  const [check, setCheck] = useState<VlanCheck | null>(null);
  const [checkFailed, setCheckFailed] = useState(false);
  const [missing, setMissing] = useState<Missing | null>(null);
  useEffect(() => {
    if (!canCheck) {
      return;
    }
    let active = true;
    // Ohne den Abgleich bleibt die Liste brauchbar
    fetchVlanCheck().then(
      (result) => {
        if (active) {
          setCheck(result);
          setCheckFailed(false);
        }
      },
      () => {
        if (active) {
          setCheck(null);
          setCheckFailed(true);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [canCheck, round]);

  const reload = () => setRound((current) => current + 1);
  const open = (value: string) => replaceParams({ auswahl: value });
  const close = () => {
    setCreated({ round: 0, notice: null });
    replaceParams({ auswahl: "" });
  };

  const all = data?.vlans ?? [];
  const openCounts = openByVlan(check);
  const todo = todoOf(check, setMissing);
  const readAt = (check?.switches ?? [])
    .map((entry) => entry.source?.read_at ?? "")
    .reduce((left, right) => (left > right ? left : right), "");
  const myAreas = (data?.own_areas ?? []).filter((entry) => entry.member);
  const needle = text(search.trim());
  const { group } = sortGroup;
  const shown = all
    .filter(
      (vlan) =>
        matchesFilter(vlan, filter, openCounts) &&
        matchesSite(vlan, site) &&
        inArea(area, vlan.area, myAreas) &&
        inDept(department, vlan.department?.id) &&
        matchesSearch(vlan, needle),
    )
    .sort(compareStable(COMPARE[sortGroup.sort.key], sortGroup.sort.up, byNumber));
  if (group !== "keine") {
    shown.sort((left, right) => groupOf(left, group).localeCompare(groupOf(right, group), "de"));
  }
  const more = useShowMore(
    STEP,
    `${needle}|${filter}|${site}|${area}|${department}|${sortGroup.sort.key}|${group}`,
  );
  const visible = shown.slice(0, more.limit);
  const totals = new Map<string, number>();
  for (const vlan of shown) {
    const key = groupOf(vlan, group);
    totals.set(key, (totals.get(key) ?? 0) + 1);
  }
  const buckets = new Map<string, Vlan[]>();
  for (const vlan of visible) {
    const key = groupOf(vlan, group);
    buckets.set(key, [...(buckets.get(key) ?? []), vlan]);
  }

  // Wählen lässt sich nur, was man auch ändern darf
  const canEdit = data?.can_create ?? false;
  const editable = (rows: Vlan[]) => rows.filter((vlan) => vlan.can_edit).map((vlan) => vlan.id);
  const selection = useSelection(editable(visible), editable(shown));
  const filtered =
    needle !== "" || filter !== "alle" || site !== "" || area !== "" || department !== "";
  const exportRows = (ids: number[] | null) =>
    void exportVlans(ids).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  const bulkActions = {
    preview: previewVlanBulk,
    apply: applyVlanBulk,
    noun: vlanCount,
    onMessage: setMessage,
    onDone: () => {
      selection.clear();
      setBulkOpen(false);
      reload();
    },
    failText: "Die VLANs ließen sich nicht ändern.",
  };
  const bulk = useBulkRun<VlanBulk>({ ...bulkActions, onExport: exportRows, ask });

  const options = placeOptions(data);
  const hasAreas = (data?.areas.length ?? 0) > 0;
  const filters: [Filter, string][] = [
    ["alle", "Alle"],
    ...(hasAreas && data && data.own_areas.length > 0 && !data.can_manage
      ? [["meine", "Pflege ich"] as [Filter, string]]
      : []),
    ...(canCheck && check ? [["klaeren", "Zu klären"] as [Filter, string]] : []),
    ["ohne-netz", "Ohne Netz"],
    ...(hasAreas && (filter === "ohne-bereich" || all.some((vlan) => !vlan.area))
      ? [["ohne-bereich", "Ohne Bereich"] as [Filter, string]]
      : []),
    ...((data?.departments.length ?? 0) > 0 &&
    (filter === "ohne-abteilung" || all.some((vlan) => !vlan.department))
      ? [["ohne-abteilung", "Ohne Abteilung"] as [Filter, string]]
      : []),
  ];

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Netz</p>
          <h1>VLANs</h1>
          <p className="page-sub">
            Je Standort gibt es eine Nummer nur einmal. <InfoTip term="netz.vlan" />{" "}
            {canCheck && (
              <>
                {readAt && `Zuletzt gelesen ${formatDateTime(readAt)}. `}
                <Link to={NETZ_VLANS_CHECK_PATH}>Abgleich mit den Switches</Link>
              </>
            )}
          </p>
        </div>
        {data?.can_create && (
          <div className="actions">
            <button type="button" className="button button-primary" onClick={() => open("neu")}>
              VLAN anlegen
            </button>
            {data.can_firewall && (
              <MenuButton
                label="Weitere Wege, VLANs anzulegen"
                actions={[
                  {
                    label: "Aus der Firewall übernehmen",
                    icon: "eingang",
                    run: () => open("firewall"),
                  },
                ]}
              />
            )}
          </div>
        )}
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die VLANs konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data && hasAreas && !data.can_manage && (
        <p className="small">
          {data.own_areas.length > 0
            ? `Du pflegst: ${data.own_areas.map((area) => area.name).join(", ")}.`
            : "Du siehst alle VLANs. Pflegen kannst du sie, wenn dir ein Bereich freigegeben ist."}{" "}
          <InfoTip term="netz.bereich" />
        </p>
      )}
      {data && all.length === 0 && (
        <p className="panel panel-empty">
          Es ist noch kein VLAN eingetragen. VLANs sind freiwillig: Netze kannst du auch ohne
          pflegen.
        </p>
      )}
      {checkFailed && (
        <p role="alert" className="small">
          Der Abgleich mit den Switches konnte nicht geladen werden. Was zu klären ist, fehlt hier.
        </p>
      )}
      <TodoPanel
        items={todo.items}
        total={todo.total}
        rest="Die übrigen stehen im Abgleich mit den Switches."
      />
      {data && all.length > 0 && (
        <SiteBar
          value={site}
          onChange={setSite}
          total={all.length}
          sites={countedSites(data.sites, site, (id) =>
            // Nur mit „überall“ dabei wäre jeder Standort gleich, darum zählt erst ein eigenes
            all.some((vlan) => vlan.site?.id === id || vlan.nets.some((net) => net.site_id === id))
              ? all.filter((vlan) => matchesSite(vlan, String(id))).length
              : 0,
          )}
          note={everywhereNote(all.filter((vlan) => !vlan.site).length)}
        />
      )}
      {data && all.length > 0 && (
        <FilterBar<Filter>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Nummer, Name, Netz, Standort …",
            onChange: setSearch,
          }}
          status={{
            label: "Anzeigen",
            value: filter,
            onChange: setFilter,
            options: filters.map(([value, label]) => ({
              value,
              label,
              count: all.filter((vlan) => matchesFilter(vlan, value, openCounts)).length,
            })),
          }}
          more={
            <>
              {data.areas.length > 0 && (
                <PickField
                  label="Bereich"
                  value={area}
                  options={areaPicks(data.areas, myAreas.length > 0)}
                  onChange={setArea}
                />
              )}
              <PickField
                label="Abteilung"
                value={department}
                options={deptOptions(data.departments)}
                onChange={setDepartment}
              />
            </>
          }
          moreActive={[area, department].filter(Boolean).length}
          onReset={
            filtered || sortGroup.changed
              ? () => {
                  setSearch("");
                  setFilter("alle");
                  replaceParams({ [SITE_PARAM]: "", [AREA_PARAM]: "", [DEPT_PARAM]: "" });
                  sortGroup.reset();
                }
              : undefined
          }
          extra={<SortGroupFields state={sortGroup} />}
        />
      )}
      {all.length > 0 && (
        <div className="list-head">
          <p role="status" className="small budget-muted">
            {filtered ? `${shown.length} von ${vlanCount(all.length)}` : vlanCount(all.length)}
          </p>
          <span className="list-head-actions">
            {canEdit && (
              <button
                type="button"
                className="button button-ghost button-dense"
                onClick={() => selection.toggleVisible(!selection.allVisible)}
              >
                {selection.allVisible ? "Auswahl der angezeigten aufheben" : "Angezeigte wählen"}
              </button>
            )}
            <button
              type="button"
              className="button button-ghost button-dense"
              onClick={() => exportRows(filtered ? shown.map((vlan) => vlan.id) : null)}
            >
              Excel-Export
            </button>
          </span>
        </div>
      )}
      {all.length > 0 && shown.length === 0 && (
        <p className="panel panel-empty">Kein VLAN passt zu Suche und Filter.</p>
      )}
      {visible.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky table-adapt table-dept"
          tabIndex={0}
          role="region"
          aria-label="VLANs"
        >
          <table className="table-cards">
            <caption className="visually-hidden">VLANs</caption>
            <thead>
              <tr>
                {canEdit && (
                  <th scope="col" className="col-pick">
                    <input
                      type="checkbox"
                      className="check"
                      aria-label="Alle angezeigten VLANs auswählen"
                      checked={selection.allVisible}
                      onChange={(event) => selection.toggleVisible(event.target.checked)}
                    />
                  </th>
                )}
                <SortHeader state={sortGroup} sortKey="nummer">
                  VLAN
                </SortHeader>
                <th scope="col">{group === "zustaendig" ? "Bereich" : "Zuständig"}</th>
                <th scope="col">Standort</th>
                <SortHeader state={sortGroup} sortKey="netze">
                  Netze
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="anschluesse" className="col-ports">
                  Anschlüsse
                </SortHeader>
              </tr>
            </thead>
            {[...buckets].map(([key, rows]) => {
              const groupOpen = groupsOpen.isOpen(key);
              return (
                <tbody key={key || "alle"}>
                  {group !== "keine" && (
                    <GroupHead
                      colSpan={canEdit ? 6 : 5}
                      title={
                        group === "standort" ? (
                          <SiteTag site={siteMark(data?.sites, rows[0]?.site)} none={EVERYWHERE} />
                        ) : group === "zustaendig" ? (
                          <DeptTag department={rows[0]?.department} none={key} />
                        ) : (
                          key
                        )
                      }
                      meta={vlanCount(totals.get(key) ?? rows.length)}
                      open={groupOpen}
                      onToggle={() => groupsOpen.toggle(key)}
                    />
                  )}
                  {groupOpen &&
                    rows.map((vlan) => (
                      <VlanRow
                        key={vlan.id}
                        vlan={vlan}
                        grouped={group === "zustaendig"}
                        open={openCounts.get(vlan.id) ?? 0}
                        needle={needle}
                        site={site}
                        sites={data?.sites ?? []}
                        pick={
                          canEdit
                            ? {
                                checked: selection.has(vlan.id),
                                onChange: (checked) => selection.toggle(vlan.id, checked),
                              }
                            : null
                        }
                      />
                    ))}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
      <ShowMore shown={visible.length} total={shown.length} onMore={more.more} onAll={more.all} />
      {canEdit && (
        <SelectionBar selection={selection} total={editable(shown).length} noun={["VLAN", "VLANs"]}>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setBulkOpen(true)}
          >
            Bearbeiten
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => exportRows(selection.ids)}
          >
            Auswahl exportieren
          </button>
          <button
            type="button"
            className="button button-secondary button-danger"
            disabled={bulk.busy}
            onClick={() =>
              bulk.run(
                { ids: selection.ids, action: "loeschen", value: null },
                {
                  title: `${vlanCount(selection.count)} löschen?`,
                  action: "{n} löschen",
                  verb: "gelöscht",
                  danger: true,
                },
              )
            }
          >
            Löschen
          </button>
        </SelectionBar>
      )}
      {data && canEdit && bulkOpen && selection.count > 0 && (
        <VlanBulkDialog
          data={data}
          ids={selection.ids}
          actions={bulkActions}
          onExport={() => exportRows(selection.ids)}
          onClose={() => setBulkOpen(false)}
        />
      )}
      {data?.can_create && selected === "neu" && (
        <VlanForm
          key={created.round}
          vlan={null}
          options={options}
          notice={created.notice}
          kept={created.kept}
          allowNext
          onCancel={close}
          onSaved={(vlan, next, kept) => {
            if (next) {
              setCreated({
                round: created.round + 1,
                notice: `${vlanText(vlan)} ist angelegt.`,
                kept,
              });
              reload();
            } else {
              navigate(vlanPath(vlan.id));
            }
          }}
        />
      )}
      {missing && (
        <MissingVlans
          numbers={missing.numbers}
          site={missing.site}
          onCancel={() => setMissing(null)}
          onError={(problem) => {
            setMissing(null);
            setMessage({ kind: "alert", text: problem });
          }}
          onDone={(count) => {
            setMissing(null);
            setMessage({
              kind: "status",
              text: `${vlanCount(count)} ${count === 1 ? "ist" : "sind"} angelegt.`,
            });
            reload();
          }}
        />
      )}
      {data?.can_firewall && selected === "firewall" && (
        <FoundVlans
          origin="firewall"
          options={options}
          onCancel={close}
          onDone={(count) => {
            close();
            setMessage({
              kind: "status",
              text: count === 1 ? "1 VLAN ist übernommen." : `${count} VLANs sind übernommen.`,
            });
            reload();
          }}
        />
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
