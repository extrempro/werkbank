import { Fragment, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { errorText } from "../../api";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { BulkDialog } from "../../components/BulkDialog";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback } from "../../components/Feedback";
import { Loading } from "../../components/Loading";
import { leaveMessage, usePageMessage } from "../../components/nextMessage";
import { Field } from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import {
  AREA_PARAM,
  areaPicks,
  atSite,
  DEPT_PARAM,
  deptOptions,
  inArea,
  inDept,
  PickField,
  SITE_PARAM,
  siteOptions,
  usePick,
} from "../../components/PickFilter";
import { optionLabel, SavedFilters } from "../../components/SavedFilters";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { MenuButton } from "../../components/MenuButton";
import { Link } from "../../components/Link";
import { ListChoice } from "../../components/ListChoice";
import { rowLink } from "../../components/rowLink";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { TodoPanel, TodoPill, type TodoItem } from "../../components/TodoPanel";
import { countedSites, SiteBar, siteMark, SiteTag, type SiteMark } from "../../components/SiteTag";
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
import { NETZ_AREAS_PATH, NETZ_IPS_PATH } from "../../navigation";
import { navigate, useSearchParam, viewParam, useKept } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { addressKey } from "./ipsApi";
import type { Chosen } from "./ownArea";
import { FirewallImport, ListImport, netze, SubnetForm } from "./SubnetForms";
import { arrange } from "./netTree";
import { ParentForm } from "./ParentForm";
import { parentPath, shareText, type ParentNet } from "./parentsApi";
import {
  onlyDepartment,
  PlaceFields,
  placementOf,
  placeOf,
  placeProblems,
  type PlaceOptions,
} from "./PlaceFields";
import {
  lacksDepartment,
  Responsible,
  responsibleGroup,
  responsibleHead,
  responsibleWords,
} from "./Responsible";
import { UsageBar } from "./UsageBar";
import {
  applySubnetBulk,
  applySubnetList,
  exportSubnets,
  fetchSubnets,
  hitPath,
  isTight,
  previewSubnetBulk,
  previewSubnetList,
  searchAddresses,
  subnetPath,
  type AddressHit,
  type PublicBlock,
  type Subnet,
  type SubnetBulk,
  usageText,
  type SubnetsData,
  type SubnetResponsible,
} from "./subnetsApi";
import { UsedBox } from "./UsedAddresses";
import { fetchUsed, type UsedList } from "./usedApi";
import { vlanText } from "./vlansApi";
import { VlanTag } from "./VlanTag";

const FILTERS = [
  "alle",
  "meine",
  "intern",
  "oeffentlich",
  "hinweis",
  "eng",
  "ohne-bereich",
  "ohne-abteilung",
] as const;
type Filter = (typeof FILTERS)[number];
const FILTER_LABELS: Record<Filter, string> = {
  alle: "Alle",
  meine: "Pflege ich",
  intern: "Intern",
  oeffentlich: "Öffentlich",
  hinweis: "Zu klären",
  eng: "Fast voll",
  "ohne-bereich": "Ohne Bereich",
  "ohne-abteilung": "Ohne Abteilung",
};
type Sort = "netz" | "name" | "vlan" | "belegung" | "eingetragen";
type Group = "uebergeordnet" | "keine" | "standort" | "bereich" | "zustaendig" | "art";

const SORTS: SortOption<Sort>[] = [
  { key: "netz", label: "Netz", up: "aufsteigend", down: "absteigend" },
  { key: "name", label: "Name", up: "A bis Z", down: "Z bis A" },
  { key: "vlan", label: "VLAN", up: "kleinste zuerst", down: "größte zuerst" },
  { key: "belegung", label: "Belegung", up: "leerste zuerst", down: "vollste zuerst" },
  { key: "eingetragen", label: "Eingetragen", up: "älteste zuerst", down: "neueste zuerst" },
];
const GROUPS: GroupOption<Group>[] = [
  { key: "uebergeordnet", label: "nach übergeordnetem Netz" },
  { key: "keine", label: "nicht gruppieren" },
  { key: "standort", label: "nach Standort" },
  { key: "bereich", label: "nach Bereich" },
  { key: "zustaendig", label: "nach Abteilung" },
  { key: "art", label: "nach intern und öffentlich" },
];
/** Darüber sagt ein Balken nichts mehr (IPv6) */
const BAR_MAX = 1_000_000;
const STEP = 200;
const SEARCH_DELAY = 300;

/** Eine Zeile: internes Netz (hier gepflegt), übergeordnetes Netz oder öffentlicher Block. */
interface Row {
  key: string;
  cidr: string;
  name: string;
  subnet: Subnet | null;
  parent: ParentNet | null;
  block: PublicBlock | null;
  usable: number;
  used: number;
}

function rowPath({ subnet, parent }: Row): string {
  if (parent) {
    return parentPath(parent.id);
  }
  return subnet ? subnetPath(subnet.id) : NETZ_IPS_PATH;
}

/** Erste Zelle einer Zeile, je Stufe eingerückt; übergeordnete Netze lassen sich zuklappen. */
function TreeCell({
  depth,
  tree,
  fold,
  children,
}: {
  depth: number;
  /** Gliedert die Liste gerade nach übergeordneten Netzen? */
  tree: boolean;
  fold: { cidr: string; open: boolean; onToggle: (() => void) | null } | null;
  children: ReactNode;
}) {
  return (
    <div
      className={tree && !fold?.onToggle ? "net-tree is-leaf" : "net-tree"}
      style={{ "--stufe": depth } as CSSProperties}
    >
      {fold?.onToggle && (
        <IconButton
          icon="weiter"
          variant="ghost"
          small
          className="net-fold"
          label={`Netze in ${fold.cidr}`}
          title={fold.open ? "Zuklappen" : "Aufklappen"}
          aria-expanded={fold.open}
          onClick={fold.onToggle}
        />
      )}
      <div>{children}</div>
    </div>
  );
}

function parentRow(parent: ParentNet): Row {
  return {
    key: `u${parent.id}`,
    cidr: parent.cidr,
    name: parent.name,
    subnet: null,
    parent,
    block: null,
    // Für die Sortierung nach Belegung: der verplante Anteil
    usable: 100,
    used: parent.share,
  };
}

function rowsOf(data: SubnetsData): Row[] {
  return [
    ...data.subnets.map((subnet) => ({
      key: `n${subnet.id}`,
      cidr: subnet.cidr,
      name: subnet.name,
      subnet,
      parent: null,
      block: null,
      usable: subnet.usable,
      used: subnet.used,
    })),
    ...data.public.map((block) => ({
      key: `b${block.id}`,
      cidr: block.cidr,
      name: block.label || block.provider || "ohne Bezeichnung",
      subnet: null,
      parent: null,
      block,
      usable: block.usable,
      used: block.used,
    })),
  ];
}

const WITHOUT_SITE = "Ohne Standort";
const siteOf = (row: Row) => (row.subnet ?? row.parent ?? row.block)?.site ?? null;

const text = (value: string) => value.toLocaleLowerCase("de");
/** Eingetragen, bevor es Bereiche gab */
const createdAt = (row: Row) => (row.subnet ?? row.parent)?.created_at ?? "";
const withoutArea = (row: Row) => row.subnet !== null && !row.subnet.area;
const responsibleOf = ({ subnet, parent, block }: Row): SubnetResponsible | null =>
  subnet ? subnet.responsible : onlyDepartment((parent ?? block)?.department ?? null);
const withoutDepartment = (row: Row) => lacksDepartment(responsibleOf(row));
const netKey = (row: Row) => {
  const [base = "", prefix = ""] = row.cidr.split("/");
  return `${addressKey(base)}/${prefix.padStart(3, "0")}`;
};

/** Adressen zur Suche: aus allen Netzen, nicht nur aus den gezeigten. */
function AddressHits({
  hits,
  siteOf,
}: {
  hits: AddressHit[];
  siteOf: (hit: AddressHit) => SiteMark | null;
}) {
  return (
    <section className="panel net-hits" aria-labelledby="net-treffer">
      <h2 id="net-treffer">Adressen zur Suche</h2>
      <ul className="net-hit-list">
        {hits.map((hit) => (
          <li key={`${hit.kind}-${hit.address}`}>
            <Link to={hitPath(hit)} className="mono dns-wrap">
              {hit.address}
            </Link>
            <SiteTag site={siteOf(hit)} small />
            <span className="dns-wrap">{hit.text}</span>
            <span className="small budget-muted mono dns-wrap">
              {hit.net}
              {hit.kind === "oeffentlich" && " (öffentlich)"}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Entfernen ist eine eigene Möglichkeit, damit ein leeres Feld nie etwas löscht. */
type BulkField = "" | SetField | `${Exclude<SetField, "bereich">}-leer`;
type SetField = "bereich" | "standort" | "abteilung" | "vlan";

/** IT-Bestand › Netz › IP-Adressen: interne Netze und öffentliche Blöcke in einer Liste. */
export function SubnetsPage() {
  const [data, setData] = useState<SubnetsData | null>(null);
  const [used, setUsed] = useState<UsedList | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [search, setSearch] = useKept("suche");
  const [site, setSite] = usePick(SITE_PARAM);
  const [area, setArea] = usePick(AREA_PARAM);
  const [department, setDepartment] = usePick(DEPT_PARAM);
  const [filter, setFilter] = useState<Filter>(() => viewParam(FILTERS, "alle"));
  const [found, setFound] = useState<{ query: string; hits: AddressHit[] }>({
    query: "",
    hits: [],
  });
  const [message, setMessage] = usePageMessage();
  const [created, setCreated] = useState<{ round: number; notice: string | null; kept?: Chosen }>({
    round: 0,
    notice: null,
  });
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkField, setBulkField] = useState<BulkField>("");
  const [bulkValue, setBulkValue] = useState("");
  const [ask, confirmDialog] = useConfirm();
  const selected = useSearchParam("auswahl");
  const sortGroup = useSortGroup<Sort, Group>({
    storageKey: "werkbank-netz-netze-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "netz", up: true },
    group: "uebergeordnet",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    fetchSubnets().then(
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

  // Für sich geladen: Die Liste der Netze wartet nicht auf die Suche nach den Geräten
  useEffect(() => {
    let active = true;
    fetchUsed().then(
      (result) => active && setUsed(result),
      (problem: unknown) =>
        active &&
        setMessage({
          kind: "alert",
          text: errorText(problem, "Die genutzten Adressen konnten nicht geladen werden."),
        }),
    );
    return () => {
      active = false;
    };
  }, [round, setMessage]);

  // Adressen stehen nicht in der Liste, darum sucht der Server
  const query = search.trim();
  useEffect(() => {
    if (query.length < 2) {
      return;
    }
    let active = true;
    const timer = window.setTimeout(
      () =>
        searchAddresses(query).then(
          (hits) => active && setFound({ query, hits }),
          () => active && setFound({ query, hits: [] }),
        ),
      SEARCH_DELAY,
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query]);
  /** Bei „Öffentlich“, „Zu klären“ und „Fast voll“ stehen sie nur da, wenn ein Treffer darin liegt */
  const parentMatches = (parent: ParentNet, value: Filter) =>
    value === "alle" ||
    value === "intern" ||
    (value === "meine" && parent.can_edit) ||
    (value === "ohne-bereich" && !parent.area) ||
    (value === "ohne-abteilung" && !parent.department);
  const hits = found.query === query && query.length >= 2 ? found.hits : [];

  const reload = () => setRound((current) => current + 1);
  const open = (value: string) => replaceParams({ auswahl: value });
  const close = () => {
    setCreated({ round: 0, notice: null });
    replaceParams({ auswahl: "" });
  };
  const all = data ? rowsOf(data) : [];
  const myAreas = (data?.own_areas ?? []).filter((entry) => entry.member);
  const needle = text(query);
  const hitKeys = new Set(hits.map((hit) => `${hit.kind === "intern" ? "n" : "b"}${hit.net_id}`));
  const matchesFilter = (row: Row, value: Filter) =>
    value === "alle" ||
    (value === "meine" && row.subnet?.can_edit === true) ||
    (value === "intern" && row.subnet !== null) ||
    (value === "oeffentlich" && row.block !== null) ||
    (value === "ohne-bereich" && withoutArea(row)) ||
    (value === "ohne-abteilung" && withoutDepartment(row)) ||
    (value === "eng" && row.subnet !== null && isTight(row.subnet)) ||
    (value === "hinweis" && (row.subnet?.hints ?? 0) > 0);
  const groupOf = (row: Row, group: Group): string => {
    if (group === "uebergeordnet") {
      return "";
    }
    if (group === "art") {
      return row.subnet ? "Intern" : "Öffentlich";
    }
    if (group === "standort") {
      return siteOf(row)?.name ?? WITHOUT_SITE;
    }
    if (group === "zustaendig") {
      return responsibleGroup(responsibleOf(row));
    }
    if (!row.subnet) {
      return "Öffentliche Blöcke";
    }
    if (group === "bereich") {
      return row.subnet.area?.name ?? "Ohne Bereich";
    }
    return "";
  };
  const byNet = (left: Row, right: Row) => netKey(left).localeCompare(netKey(right));
  const share = (row: Row) => (row.usable > 0 ? row.used / row.usable : 0);
  const compare: Record<Sort, (left: Row, right: Row) => number> = {
    netz: byNet,
    name: (left, right) => left.name.localeCompare(right.name, "de"),
    vlan: (left, right) =>
      (left.subnet?.vlan_ref?.number ?? 0) - (right.subnet?.vlan_ref?.number ?? 0),
    belegung: (left, right) => share(left) - share(right),
    eingetragen: (left, right) => createdAt(left).localeCompare(createdAt(right)),
  };
  const matchesSearch = (row: Row) => {
    const { vlan_ref: vlan } = row.subnet ?? { vlan_ref: null };
    const entry = row.subnet ?? row.parent;
    return (
      needle === "" ||
      hitKeys.has(row.key) ||
      [
        row.cidr,
        row.name,
        vlan ? `vlan ${vlan.number} ${vlan.name}` : "",
        entry?.note ?? "",
        siteOf(row)?.name ?? "",
        entry?.area?.name ?? "",
        ...responsibleWords(responsibleOf(row)),
        row.block?.provider ?? "",
      ].some((value) => text(value).includes(needle))
    );
  };
  const order = compareStable(compare[sortGroup.sort.key], sortGroup.sort.up, byNet);
  const shown = all
    .filter(
      (row) =>
        matchesFilter(row, filter) &&
        matchesSearch(row) &&
        (row.subnet
          ? atSite(site, row.subnet.site?.id) &&
            inArea(area, row.subnet.area, myAreas) &&
            inDept(department, row.subnet.responsible?.department?.id)
          : atSite(site, row.block?.site?.id) &&
            area === "" &&
            inDept(department, row.block?.department?.id)),
    )
    .sort(order);
  const tree = sortGroup.group === "uebergeordnet";
  const parents = data?.parents ?? [];
  const filtered =
    needle !== "" || filter !== "alle" || site !== "" || area !== "" || department !== "";
  /** Netze mit allem, worin sie liegen; dazu übergeordnete Netze, die selbst passen */
  const treeItems = () => {
    const around = new Set(shown.flatMap((row) => row.subnet?.within.map((up) => up.id) ?? []));
    const own = parents.filter(
      (parent) =>
        atSite(site, parent.site?.id) &&
        inArea(area, parent.area, myAreas) &&
        inDept(department, parent.department?.id) &&
        parentMatches(parent, filter) &&
        matchesSearch(parentRow(parent)),
    );
    for (const parent of own) {
      around.add(parent.id);
      parent.within.forEach((up) => around.add(up.id));
    }
    return arrange([...parents.filter((up) => around.has(up.id)).map(parentRow), ...shown], {
      parentId: (row) => row.parent?.id ?? null,
      within: (row) => (row.subnet ?? row.parent)?.within.map((up) => up.id) ?? [],
      compare: order,
      // Eine Suche zeigt ihre Treffer immer
      isOpen: (parent) => filtered || groupsOpen.isOpen(String(parent)),
    });
  };
  const items = tree ? treeItems() : shown.map((row) => ({ row, depth: 0 }));
  const depths = new Map(items.map((item) => [item.row.key, item.depth]));
  const lines = items.map((item) => item.row);
  // Öffentliche Blöcke stehen im Baum immer am Ende
  if (tree) lines.sort((left, right) => Number(left.block !== null) - Number(right.block !== null));
  if (sortGroup.group !== "keine" && !tree) {
    const group = sortGroup.group;
    lines.sort((left, right) => groupOf(left, group).localeCompare(groupOf(right, group), "de"));
  }
  const more = useShowMore(
    STEP,
    `${needle}|${filter}|${site}|${area}|${department}|${sortGroup.sort.key}|${sortGroup.group}`,
  );
  const visible = lines.slice(0, more.limit);
  const totals = new Map<string, number>();
  for (const row of shown) {
    const key = groupOf(row, sortGroup.group);
    totals.set(key, (totals.get(key) ?? 0) + 1);
  }
  const buckets: { key: string; rows: Row[] }[] = [];
  for (const row of visible) {
    const key = groupOf(row, sortGroup.group);
    const last = buckets.at(-1);
    if (last && last.key === key) {
      last.rows.push(row);
    } else {
      buckets.push({ key, rows: [row] });
    }
  }
  // Wählen lässt sich nur, was man hier auch ändern darf
  const canEdit = data?.can_create ?? false;
  const editable = (rows: Row[]) =>
    rows.flatMap((row) => (row.subnet?.can_edit ? [row.subnet.id] : []));
  const selection = useSelection(editable(visible), editable(shown));
  const exportRows = (ids: number[] | null, parentIds: number[] = []) =>
    void exportSubnets(ids, parentIds).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  const closeBulk = () => {
    setBulkOpen(false);
    setBulkField("");
    setBulkValue("");
  };
  const bulkActions = {
    preview: previewSubnetBulk,
    apply: applySubnetBulk,
    noun: netze,
    onMessage: setMessage,
    onDone: () => {
      selection.clear();
      closeBulk();
      reload();
    },
    onExport: () => exportRows(selection.ids),
    failText: "Die Netze ließen sich nicht ändern.",
  };
  const bulk = useBulkRun<SubnetBulk>({ ...bulkActions, ask });
  const chosenValue = bulkValue ? Number(bulkValue) : null;
  const bulkBody: SubnetBulk | null = bulkField.endsWith("-leer")
    ? { ids: selection.ids, action: bulkField.slice(0, -5) as SetField, value: null }
    : bulkField !== "" && chosenValue !== null
      ? { ids: selection.ids, action: bulkField as SetField, value: chosenValue }
      : null;

  const options: PlaceOptions = {
    ownAreas: data?.own_areas ?? [],
    departments: data?.departments ?? [],
    withoutArea: data?.without_area ?? false,
    sites: data?.sites ?? [],
  };
  const [listPlace, setListPlace] = useState<ReturnType<typeof placeOf> | null>(null);
  const place = listPlace ?? placeOf(null, options);
  const columns = canEdit ? 7 : 6;
  const nets = new Map((data?.subnets ?? []).map((net) => [net.id, net]));
  const hitSite = (hit: AddressHit) =>
    siteMark(
      data?.sites,
      hit.kind === "intern"
        ? nets.get(hit.net_id)?.site
        : data?.public.find((block) => block.id === hit.net_id)?.site,
    );
  // Dann steht die Abteilung nur im Kopf der Gruppe, in der Spalte bleibt der Bereich
  const byDepartment = sortGroup.group === "zustaendig";
  /** Kopf einer Gruppe; nach Standort und Abteilung mit derselben Marke wie in den Zeilen */
  const groupTitle = ({ key, rows }: { key: string; rows: Row[] }) => {
    const [first] = rows;
    return sortGroup.group === "standort" && first ? (
      <SiteTag site={siteMark(data?.sites, siteOf(first))} />
    ) : byDepartment && first ? (
      responsibleHead(responsibleOf(first))
    ) : (
      key
    );
  };
  const todo: TodoItem[] = (data?.todo ?? []).map((item) => {
    const net = nets.get(item.subnet_id);
    return {
      key: item.address,
      what: item.address,
      text: (
        <>
          {item.name && `${item.name}: `}
          {item.hints.join(" ")}
          {net && <div className="small">{`Netz ${net.name}, ${net.cidr}`}</div>}
        </>
      ),
      action: "Ansehen",
      run: () => navigate(subnetPath(item.subnet_id, item.address)),
    };
  });
  // Darüber steht einmal, wo man die öffentlichen Blöcke pflegt
  const firstBlock = tree ? visible.find((row) => row.block)?.key : undefined;
  const hasAreas = (data?.areas.length ?? 0) > 0;
  // „Pflege ich“ gibt es nur, wer Bereiche pflegt, aber nicht alle
  const ownFilter = hasAreas && data !== null && data.own_areas.length > 0 && !data.can_manage;

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Netz</p>
          <h1>IP-Adressen</h1>
          <p className="page-sub">
            Interne Netze mit ihren Adressen, dazu die öffentlichen Blöcke.
          </p>
        </div>
        {data?.can_create && (
          <div className="actions">
            <button type="button" className="button button-primary" onClick={() => open("neu")}>
              Netz anlegen
            </button>
            <MenuButton
              label="Weitere Wege, Netze anzulegen"
              actions={[
                {
                  label: "Übergeordnetes Netz anlegen",
                  icon: "ordner",
                  run: () => open("uebergeordnet"),
                },
                { label: "Liste einfügen", icon: "posten", run: () => open("liste") },
                ...(data.can_firewall
                  ? [
                      {
                        label: "Aus der Firewall übernehmen",
                        icon: "eingang" as const,
                        run: () => open("firewall"),
                      },
                    ]
                  : []),
              ]}
            />
          </div>
        )}
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Netze konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data && hasAreas && !data.can_manage && (
        <p className="small">
          {data.own_areas.length > 0
            ? `Du pflegst: ${data.own_areas.map((area) => area.name).join(", ")}.`
            : "Du siehst alle Netze. Pflegen kannst du sie, wenn dir ein Bereich freigegeben ist."}{" "}
          <InfoTip term="netz.bereich" />
        </p>
      )}
      {data && all.length + parents.length === 0 && (
        <p className="panel panel-empty">
          Es ist noch kein Netz eingetragen.
          {data.can_create && " Leg das erste an oder füg eine Liste aus Excel ein."}
        </p>
      )}
      {data && used && (
        <UsedBox
          rows={used.rows}
          total={used.total}
          canEdit
          onReload={reload}
          onDone={(text) => {
            setMessage({ kind: "status", text });
            reload();
          }}
        />
      )}
      <TodoPanel
        items={todo}
        total={data?.todo_total}
        rest="Die übrigen stehen am jeweiligen Netz."
      />
      {data && all.length + parents.length > 0 && (
        <SiteBar
          value={site}
          onChange={setSite}
          total={all.length}
          sites={countedSites(
            data.sites,
            site,
            (id) => all.filter((row) => siteOf(row)?.id === id).length,
          )}
          none={all.filter((row) => !siteOf(row)).length}
        />
      )}
      {data && all.length + parents.length > 0 && (
        <FilterBar<Filter>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Netz, Adresse, Name, VLAN, Standort …",
            onChange: setSearch,
          }}
          status={{
            label: "Anzeigen",
            value: filter,
            onChange: setFilter,
            options: (
              [
                "alle",
                ...(ownFilter ? (["meine"] as const) : []),
                "intern",
                "oeffentlich",
                "hinweis",
                "eng",
                ...(hasAreas &&
                (filter === "ohne-bereich" ||
                  all.some(withoutArea) ||
                  parents.some((parent) => !parent.area))
                  ? (["ohne-bereich"] as const)
                  : []),
                ...(data.departments.length > 0 &&
                (filter === "ohne-abteilung" ||
                  all.some(withoutDepartment) ||
                  parents.some((parent) => !parent.department))
                  ? (["ohne-abteilung"] as const)
                  : []),
              ] as const
            ).map((value) => ({
              value,
              label: FILTER_LABELS[value],
              // Übergeordnete zählen nur dort mit, wo man sie abarbeitet
              count:
                all.filter((row) => matchesFilter(row, value)).length +
                (value === "ohne-bereich" || value === "ohne-abteilung"
                  ? parents.filter((parent) => parentMatches(parent, value)).length
                  : 0),
            })),
          }}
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
          extra={<SortGroupFields state={sortGroup} />}
          saved={
            <SavedFilters
              list="netze"
              sortGroup={sortGroup}
              onMessage={setMessage}
              fields={[
                {
                  key: "suche",
                  label: "Suche",
                  value: search,
                  standard: "",
                  set: setSearch,
                  text: (value) => `Suche „${value}“`,
                },
                {
                  key: "anzeigen",
                  label: "Anzeigen",
                  value: filter,
                  standard: "alle",
                  set: (value) => setFilter(value as Filter),
                  text: (value) =>
                    Object.hasOwn(FILTER_LABELS, value) && (value !== "meine" || ownFilter)
                      ? FILTER_LABELS[value as Filter]
                      : null,
                },
                {
                  key: "standort",
                  label: "Standort",
                  value: site,
                  standard: "",
                  set: setSite,
                  text: (value) => optionLabel(siteOptions(data.sites))(value),
                },
                {
                  key: "bereich",
                  label: "Bereich",
                  value: area,
                  standard: "",
                  set: setArea,
                  text: optionLabel(areaPicks(data.areas, myAreas.length > 0), "Bereich "),
                },
                {
                  key: "abteilung",
                  label: "Abteilung",
                  value: department,
                  standard: "",
                  set: setDepartment,
                  text: optionLabel(deptOptions(data.departments)),
                },
              ]}
            />
          }
        />
      )}
      {hits.length > 0 && <AddressHits hits={hits} siteOf={hitSite} />}
      {all.length + parents.length > 0 && (
        <div className="list-head">
          <p role="status" className="small budget-muted">
            {filtered ? `${shown.length} von ${all.length}` : all.length} Netze
            {tree &&
              parents.length > 0 &&
              ` · ${filtered ? lines.filter((row) => row.parent).length : parents.length} übergeordnete`}
          </p>
          <span className="list-head-actions">
            {tree && parents.length > 0 && !filtered && (
              <button
                type="button"
                className="button button-ghost button-dense"
                onClick={() =>
                  groupsOpen.close(
                    groupsOpen.anyClosed ? [] : parents.map((parent) => String(parent.id)),
                  )
                }
              >
                {groupsOpen.anyClosed ? "Alle aufklappen" : "Alle zuklappen"}
              </button>
            )}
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
              onClick={() =>
                exportRows(
                  filtered ? shown.flatMap((row) => (row.subnet ? [row.subnet.id] : [])) : null,
                  lines.flatMap((row) => (row.parent ? [row.parent.id] : [])),
                )
              }
            >
              Excel-Export
            </button>
          </span>
        </div>
      )}
      {all.length + parents.length > 0 && lines.length === 0 && (
        <p className="panel panel-empty">Kein Netz passt zu Suche und Filter.</p>
      )}
      {visible.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky table-adapt table-dept"
          tabIndex={0}
          role="region"
          aria-label="Netze"
        >
          <table className="table-cards">
            <caption className="visually-hidden">Netze</caption>
            <thead>
              <tr>
                {canEdit && (
                  <th scope="col" className="col-pick">
                    <input
                      type="checkbox"
                      className="check"
                      aria-label="Alle angezeigten Netze auswählen"
                      checked={selection.allVisible}
                      onChange={(event) => selection.toggleVisible(event.target.checked)}
                    />
                  </th>
                )}
                <SortHeader state={sortGroup} sortKey="netz">
                  Netz
                </SortHeader>
                <th scope="col">{byDepartment ? "Bereich" : "Zuständig"}</th>
                <th scope="col">Standort</th>
                <SortHeader state={sortGroup} sortKey="vlan">
                  VLAN
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="belegung">
                  Belegung
                </SortHeader>
                <th scope="col" className="col-next">
                  Nächste freie
                </th>
              </tr>
            </thead>
            {buckets.map((bucket) => {
              const groupOpen = groupsOpen.isOpen(bucket.key);
              return (
                <tbody key={bucket.key || "alle"}>
                  {sortGroup.group !== "keine" && !tree && (
                    <GroupHead
                      colSpan={columns}
                      title={groupTitle(bucket)}
                      meta={netze(totals.get(bucket.key) ?? bucket.rows.length)}
                      open={groupOpen}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {groupOpen &&
                    bucket.rows.map((row) => {
                      const { subnet, parent } = row;
                      const to = rowPath(row);
                      const entry = subnet ?? parent;
                      const area = entry?.area?.name;
                      return (
                        <Fragment key={row.key}>
                          {row.key === firstBlock && (
                            <tr className="net-divider">
                              <th colSpan={columns} scope="rowgroup">
                                Öffentliche Blöcke, gepflegt unter{" "}
                                <Link to={NETZ_IPS_PATH}>Öffentliche IPs</Link>
                              </th>
                            </tr>
                          )}
                          <tr
                            data-art={parent ? "uebergeordnet" : undefined}
                            data-klaeren={(subnet?.hints ?? 0) > 0 ? "" : undefined}
                            {...rowLink({ onOpen: () => navigate(to) })}
                          >
                            {canEdit && (
                              <td className="col-pick">
                                {subnet?.can_edit && (
                                  <input
                                    type="checkbox"
                                    className="check"
                                    aria-label={`${row.cidr} auswählen`}
                                    checked={selection.has(subnet.id)}
                                    onChange={(event) =>
                                      selection.toggle(subnet.id, event.target.checked)
                                    }
                                  />
                                )}
                              </td>
                            )}
                            <th scope="row">
                              <TreeCell
                                depth={depths.get(row.key) ?? 0}
                                tree={tree && parents.length > 0 && !filtered}
                                fold={
                                  parent && {
                                    cidr: row.cidr,
                                    open: filtered || groupsOpen.isOpen(String(parent.id)),
                                    // Eine Suche zeigt ihre Treffer immer, da gibt es nichts zuzuklappen
                                    onToggle: filtered
                                      ? null
                                      : () => groupsOpen.toggle(String(parent.id)),
                                  }
                                }
                              >
                                <Link to={to} className="mono dns-wrap">
                                  {row.cidr}
                                </Link>{" "}
                                <TodoPill count={subnet?.hints ?? 0} />
                                <div className="cell-sub dns-wrap">
                                  {row.name}
                                  {parent && ` · ${netze(parent.nets)}`}
                                </div>
                              </TreeCell>
                            </th>
                            {byDepartment ? (
                              <td data-label="Bereich" className={area ? undefined : "net-no-card"}>
                                {area ?? (entry && <span className="budget-muted">–</span>)}
                              </td>
                            ) : (
                              <td data-label="Zuständig">
                                <Responsible value={responsibleOf(row)} />
                                {area && <div className="cell-sub">Bereich {area}</div>}
                              </td>
                            )}
                            <td data-label="Standort">
                              <SiteTag site={siteMark(data?.sites, siteOf(row))} />
                            </td>
                            <td
                              data-label="VLAN"
                              className={subnet?.vlan_ref ? undefined : "net-no-card"}
                            >
                              {subnet?.vlan_ref ? (
                                <VlanTag vlan={subnet.vlan_ref} />
                              ) : (
                                !parent && !row.block && <span className="budget-muted">ohne</span>
                              )}
                            </td>
                            <td data-label="Belegung">
                              {parent ? (
                                <span className="budget-muted">{shareText(parent.share)}</span>
                              ) : row.usable > BAR_MAX ? (
                                usageText(row.used, row.usable)
                              ) : (
                                <UsageBar
                                  used={row.used}
                                  usable={row.usable}
                                  free={subnet ? subnet.free : row.usable - row.used}
                                  tight={subnet ? isTight(subnet) : false}
                                />
                              )}
                            </td>
                            <td
                              data-label="Nächste freie"
                              className={`col-next${subnet && subnet.free > 0 ? "" : " net-no-card"}`}
                            >
                              {subnet?.next_free && (
                                <div className="net-next">
                                  <span className="mono">{subnet.next_free}</span>
                                  {subnet.can_edit && (
                                    <button
                                      type="button"
                                      className="button button-secondary button-dense"
                                      aria-label={`Adresse vergeben in ${row.cidr}, ${subnet.next_free}`}
                                      onClick={() =>
                                        navigate(`${subnetPath(subnet.id)}?auswahl=neu`)
                                      }
                                    >
                                      Vergeben
                                    </button>
                                  )}
                                </div>
                              )}
                              {subnet && !subnet.next_free && subnet.free > 0 && (
                                <span className="small budget-muted">
                                  alle freien schon genutzt
                                </span>
                              )}
                            </td>
                          </tr>
                        </Fragment>
                      );
                    })}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
      <ShowMore shown={visible.length} total={lines.length} onMore={more.more} onAll={more.all} />
      {canEdit && (
        <SelectionBar selection={selection} total={editable(shown).length} noun={["Netz", "Netze"]}>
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
                  title: `${netze(selection.count)} löschen?`,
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
        <BulkDialog<SubnetBulk>
          {...bulkActions}
          title={`${netze(selection.count)} bearbeiten`}
          dirty={bulkField !== ""}
          body={bulkBody}
          action="{n} ändern"
          verb="geändert"
          onClose={closeBulk}
        >
          <Field label="Was ändern?" wide>
            {(control) => (
              <select
                {...control}
                value={bulkField}
                onChange={(event) => {
                  setBulkField(event.target.value as BulkField);
                  setBulkValue("");
                }}
              >
                <option value="">bitte wählen</option>
                {hasAreas && <option value="bereich">Bereich</option>}
                <option value="standort">Standort</option>
                {data.departments.length > 0 && (
                  <option value="abteilung">Zuständige Abteilung</option>
                )}
                {data.vlans.length > 0 && <option value="vlan">VLAN</option>}
                <option value="standort-leer">Standort entfernen</option>
                {/* Pflicht, sobald es Abteilungen gibt */}
                {data.departments.length === 0 && (
                  <option value="abteilung-leer">Zuständige austragen</option>
                )}
                <option value="vlan-leer">VLAN entfernen</option>
              </select>
            )}
          </Field>
          {bulkField === "bereich" && (
            <ListChoice
              label="Neuer Bereich"
              unit="Bereiche"
              options={data.own_areas.map((area) => ({ id: area.id, label: area.name }))}
              value={bulkValue}
              onChange={setBulkValue}
            />
          )}
          {bulkField === "standort" && (
            <ListChoice
              label="Neuer Standort"
              unit="Standorte"
              options={data.sites.map((site) => ({ id: site.id, label: site.name }))}
              value={bulkValue}
              onChange={setBulkValue}
            />
          )}
          {bulkField === "abteilung" && (
            <ListChoice
              label="Neue zuständige Abteilung"
              unit="Abteilungen"
              options={data.departments.map((entry) => ({ id: entry.id, label: entry.name }))}
              value={bulkValue}
              onChange={setBulkValue}
            />
          )}
          {bulkField === "vlan" && (
            <ListChoice
              label="Neues VLAN"
              unit="VLANs"
              placeholder="Nummer oder Name …"
              options={data.vlans.map((entry) => ({
                id: entry.id,
                label: vlanText(entry),
                detail:
                  entry.site_id === null
                    ? "überall"
                    : (data.sites.find((site) => site.id === entry.site_id)?.name ?? ""),
              }))}
              value={bulkValue}
              onChange={setBulkValue}
            />
          )}
        </BulkDialog>
      )}
      {data?.can_manage && !hasAreas && data.subnets.length > 0 && (
        <p className="small">
          Sollen Abteilungen ihre Netze selbst pflegen? Leg dafür{" "}
          <Link to={NETZ_AREAS_PATH}>Pflegebereiche</Link> an.
        </p>
      )}
      {data?.can_create && selected === "neu" && (
        <SubnetForm
          key={created.round}
          subnet={null}
          options={options}
          vlans={data.vlans}
          notice={created.notice}
          kept={created.kept}
          onCancel={close}
          onSaved={(id, cidr, next, kept) => {
            if (next) {
              setCreated({
                round: created.round + 1,
                notice: `Das Netz ${cidr} ist angelegt.`,
                kept,
              });
              reload();
            } else {
              navigate(subnetPath(id));
            }
          }}
        />
      )}
      {data?.can_create && selected === "uebergeordnet" && (
        <ParentForm
          parent={null}
          options={options}
          onCancel={close}
          onSaved={(id, cidr) => {
            leaveMessage(`Das übergeordnete Netz ${cidr} ist angelegt.`);
            navigate(parentPath(id));
          }}
        />
      )}
      {data?.can_create && selected === "liste" && (
        <ListImport
          title="Netze aus einer Liste anlegen"
          sub="Bereich, Standort und Zuständige gelten für alle Zeilen."
          columns="Netz, Name, VLAN, Notiz"
          example={"10.0.0.0/24; Clients Etage 1; 20\n10.0.1.0/24; Drucker; 30"}
          noun={netze}
          dirty={listPlace !== null}
          missing={placeProblems(place, options)}
          checkKey={`${place.area}|${place.site}|${place.department}`}
          check={(value) => previewSubnetList(value, placementOf(place))}
          apply={(value) => applySubnetList(value, placementOf(place))}
          onCancel={() => {
            setListPlace(null);
            close();
          }}
          onDone={(count) => {
            setListPlace(null);
            close();
            setMessage({
              kind: "status",
              text: count === 1 ? "1 Netz ist angelegt." : `${count} Netze sind angelegt.`,
            });
            reload();
          }}
        >
          <PlaceFields place={place} options={options} problems={[]} onChange={setListPlace} />
        </ListImport>
      )}
      {data?.can_firewall && selected === "firewall" && (
        <FirewallImport
          options={options}
          onCancel={close}
          onDone={(count) => {
            close();
            setMessage({
              kind: "status",
              text: count === 1 ? "1 Netz ist übernommen." : `${count} Netze sind übernommen.`,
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
