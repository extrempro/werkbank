import { Responsible, responsibleGroup, responsibleWords } from "./Responsible";
import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { BulkDialog } from "../../components/BulkDialog";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback } from "../../components/Feedback";
import { usePageMessage } from "../../components/nextMessage";
import { Field } from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { ListChoice } from "../../components/ListChoice";
import { rowLink } from "../../components/rowLink";
import { ShowMore, useShowMore } from "../../components/ShowMore";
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
import { NETZ_AREAS_PATH, NETZ_DNS_PATH, NETZ_IPS_PATH } from "../../navigation";
import { navigate, useSearchParam, viewParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { addressKey } from "./ipsApi";
import { adressen, FirewallImport, ListImport, netze, SubnetForm } from "./SubnetForms";
import { PlaceFields, placementOf, placeOf, type PlaceOptions } from "./PlaceFields";
import {
  applySubnetBulk,
  applySubnetList,
  exportSubnets,
  fetchSubnets,
  hitPath,
  previewSubnetBulk,
  previewSubnetList,
  searchAddresses,
  subnetPath,
  type AddressHit,
  type PublicBlock,
  type Subnet,
  type SubnetBulk,
  type SubnetsData,
} from "./subnetsApi";
import { vlanText } from "./vlansApi";

const FILTERS = ["alle", "meine", "intern", "oeffentlich", "hinweis", "ohne-bereich"] as const;
type Filter = (typeof FILTERS)[number];
type Sort = "netz" | "name" | "vlan" | "belegung" | "eingetragen";
type Group = "keine" | "standort" | "bereich" | "zustaendig" | "art";

const SORTS: SortOption<Sort>[] = [
  { key: "netz", label: "Netz", up: "aufsteigend", down: "absteigend" },
  { key: "name", label: "Name", up: "A bis Z", down: "Z bis A" },
  { key: "vlan", label: "VLAN", up: "kleinste zuerst", down: "größte zuerst" },
  { key: "belegung", label: "Belegung", up: "leerste zuerst", down: "vollste zuerst" },
  { key: "eingetragen", label: "Eingetragen", up: "älteste zuerst", down: "neueste zuerst" },
];
const GROUPS: GroupOption<Group>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "standort", label: "nach Standort" },
  { key: "bereich", label: "nach Bereich" },
  { key: "zustaendig", label: "nach Abteilung" },
  { key: "art", label: "nach intern und öffentlich" },
];
const STEP = 200;
const SEARCH_DELAY = 300;

/** Eine Zeile: internes Netz (hier gepflegt) oder öffentlicher Block (eigene Seite). */
interface Row {
  key: string;
  cidr: string;
  name: string;
  subnet: Subnet | null;
  block: PublicBlock | null;
  usable: number;
  used: number;
}

function rowsOf(data: SubnetsData): Row[] {
  return [
    ...data.subnets.map((subnet) => ({
      key: `n${subnet.id}`,
      cidr: subnet.cidr,
      name: subnet.name,
      subnet,
      block: null,
      usable: subnet.usable,
      used: subnet.used,
    })),
    ...data.public.map((block) => ({
      key: `b${block.id}`,
      cidr: block.cidr,
      name: block.label || block.provider || "ohne Bezeichnung",
      subnet: null,
      block,
      usable: block.usable,
      used: block.used,
    })),
  ];
}

const text = (value: string) => value.toLocaleLowerCase("de");
/** Eingetragen, bevor es Bereiche gab */
const withoutArea = (row: Row) => row.subnet !== null && !row.subnet.area;
const netKey = (row: Row) => {
  const [base = "", prefix = ""] = row.cidr.split("/");
  return `${addressKey(base)}/${prefix.padStart(3, "0")}`;
};

/** Belegung in Worten: „12 von 254 vergeben“; große IPv6-Netze ohne Gesamtzahl. */
function usageText(row: Row): string {
  return row.usable > 1_000_000_000
    ? adressen(row.used)
    : `${row.used} von ${row.usable.toLocaleString("de")}`;
}

/** Adressen zur Suche: aus allen Netzen, nicht nur aus den gezeigten. */
function AddressHits({ hits }: { hits: AddressHit[] }) {
  return (
    <section className="panel net-hits" aria-labelledby="net-treffer">
      <h2 id="net-treffer">Adressen zur Suche</h2>
      <ul className="net-hit-list">
        {hits.map((hit) => (
          <li key={`${hit.kind}-${hit.address}`}>
            <Link to={hitPath(hit)} className="mono dns-wrap">
              {hit.address}
            </Link>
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
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>(() => viewParam(FILTERS, "alle"));
  const [found, setFound] = useState<{ query: string; hits: AddressHit[] }>({
    query: "",
    hits: [],
  });
  const [message, setMessage] = usePageMessage();
  const [created, setCreated] = useState<{ round: number; notice: string | null }>({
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
    group: "keine",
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
  const hits = found.query === query && query.length >= 2 ? found.hits : [];

  const reload = () => setRound((current) => current + 1);
  const open = (value: string) => replaceParams({ auswahl: value });
  const close = () => {
    setCreated({ round: 0, notice: null });
    replaceParams({ auswahl: "" });
  };
  const all = data ? rowsOf(data) : [];
  const needle = text(query);
  const hitKeys = new Set(hits.map((hit) => `${hit.kind === "intern" ? "n" : "b"}${hit.net_id}`));
  const matchesFilter = (row: Row, value: Filter) =>
    value === "alle" ||
    (value === "meine" && row.subnet?.can_edit === true) ||
    (value === "intern" && row.subnet !== null) ||
    (value === "oeffentlich" && row.block !== null) ||
    (value === "ohne-bereich" && withoutArea(row)) ||
    (value === "hinweis" && (row.subnet?.hints ?? 0) > 0);
  const groupOf = (row: Row, group: Group): string => {
    if (group === "art") {
      return row.subnet ? "Intern" : "Öffentlich";
    }
    if (!row.subnet) {
      return "Öffentliche Blöcke";
    }
    if (group === "standort") {
      return row.subnet.site?.name ?? "Ohne Standort";
    }
    if (group === "bereich") {
      return row.subnet.area?.name ?? "Ohne Bereich";
    }
    if (group === "zustaendig") {
      return responsibleGroup(row.subnet.responsible);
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
    eingetragen: (left, right) =>
      (left.subnet?.created_at ?? "").localeCompare(right.subnet?.created_at ?? ""),
  };
  const shown = all
    .filter(
      (row) =>
        matchesFilter(row, filter) &&
        (needle === "" ||
          hitKeys.has(row.key) ||
          [
            row.cidr,
            row.name,
            row.subnet?.vlan_ref
              ? `vlan ${row.subnet.vlan_ref.number} ${row.subnet.vlan_ref.name}`
              : "",
            row.subnet?.note ?? "",
            row.subnet?.site?.name ?? "",
            row.subnet?.area?.name ?? "",
            ...responsibleWords(row.subnet?.responsible ?? null),
            row.block?.provider ?? "",
          ].some((value) => text(value).includes(needle))),
    )
    .sort(compareStable(compare[sortGroup.sort.key], sortGroup.sort.up, byNet));
  if (sortGroup.group !== "keine") {
    const group = sortGroup.group;
    shown.sort((left, right) => groupOf(left, group).localeCompare(groupOf(right, group), "de"));
  }
  const more = useShowMore(STEP, `${needle}|${filter}|${sortGroup.sort.key}|${sortGroup.group}`);
  const visible = shown.slice(0, more.limit);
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
  const filtered = needle !== "" || filter !== "alle";
  const exportRows = (ids: number[] | null) =>
    void exportSubnets(ids).catch((problem: unknown) =>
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
  const hasAreas = (data?.areas.length ?? 0) > 0;

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Netz</p>
          <h1>IP-Adressen</h1>
          <p className="page-sub">
            Interne Netze mit ihren Adressen, dazu die{" "}
            <Link to={NETZ_IPS_PATH}>öffentlichen Blöcke</Link>. Namen kommen aus den{" "}
            <Link to={NETZ_DNS_PATH}>DNS-Zonen</Link>.
          </p>
        </div>
        {data?.can_create && (
          <div className="actions">
            {data.can_firewall && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => open("firewall")}
              >
                Aus der Firewall
              </button>
            )}
            <button type="button" className="button button-secondary" onClick={() => open("liste")}>
              Liste einfügen
            </button>
            <button type="button" className="button button-primary" onClick={() => open("neu")}>
              Netz anlegen
            </button>
          </div>
        )}
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Netze konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <p role="status">Wird geladen …</p>}
      {data && hasAreas && !data.can_manage && (
        <p className="small">
          {data.own_areas.length > 0
            ? `Du pflegst: ${data.own_areas.map((area) => area.name).join(", ")}.`
            : "Du siehst alle Netze. Pflegen kannst du sie, wenn dir ein Bereich freigegeben ist."}{" "}
          <InfoTip term="netz.bereich" />
        </p>
      )}
      {data && all.length === 0 && (
        <p className="panel panel-empty">
          Es ist noch kein Netz eingetragen.
          {data.can_create && " Leg das erste an oder füg eine Liste aus Excel ein."}
        </p>
      )}
      {data && all.length > 0 && (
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
                ["alle", "Alle"],
                ...(hasAreas && data.own_areas.length > 0 && !data.can_manage
                  ? [["meine", "Pflege ich"] as const]
                  : []),
                ["intern", "Intern"],
                ["oeffentlich", "Öffentlich"],
                ["hinweis", "Mit Hinweis"],
                ...(hasAreas && (filter === "ohne-bereich" || all.some(withoutArea))
                  ? [["ohne-bereich", "Ohne Bereich"] as const]
                  : []),
              ] as const
            ).map(([value, label]) => ({
              value,
              label,
              count: all.filter((row) => matchesFilter(row, value)).length,
            })),
          }}
          onReset={
            filtered || sortGroup.changed
              ? () => {
                  setSearch("");
                  setFilter("alle");
                  sortGroup.reset();
                }
              : undefined
          }
          extra={<SortGroupFields state={sortGroup} />}
        />
      )}
      {hits.length > 0 && <AddressHits hits={hits} />}
      {all.length > 0 && (
        <div className="list-head">
          <p role="status" className="small budget-muted">
            {filtered ? `${shown.length} von ${all.length}` : all.length} Netze
          </p>
          <span className="list-head-actions">
            {canEdit && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => selection.toggleVisible(!selection.allVisible)}
              >
                {selection.allVisible ? "Auswahl der angezeigten aufheben" : "Angezeigte wählen"}
              </button>
            )}
            <button
              type="button"
              className="button button-secondary"
              onClick={() =>
                exportRows(
                  filtered ? shown.flatMap((row) => (row.subnet ? [row.subnet.id] : [])) : null,
                )
              }
            >
              Excel-Export
            </button>
          </span>
        </div>
      )}
      {all.length > 0 && shown.length === 0 && (
        <p className="panel panel-empty">Kein Netz passt zu Suche und Filter.</p>
      )}
      {visible.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky table-adapt"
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
                <SortHeader state={sortGroup} sortKey="vlan">
                  VLAN
                </SortHeader>
                <th scope="col" className="col-wide">
                  Standort
                </th>
                <th scope="col">Zuständig</th>
                <SortHeader state={sortGroup} sortKey="belegung">
                  Vergeben
                </SortHeader>
                <th scope="col">Hinweise</th>
              </tr>
            </thead>
            {buckets.map((bucket) => {
              const groupOpen = groupsOpen.isOpen(bucket.key);
              return (
                <tbody key={bucket.key || "alle"}>
                  {sortGroup.group !== "keine" && (
                    <GroupHead
                      colSpan={columns}
                      title={bucket.key}
                      meta={netze(totals.get(bucket.key) ?? bucket.rows.length)}
                      open={groupOpen}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {groupOpen &&
                    bucket.rows.map((row) => {
                      const { subnet } = row;
                      const to = subnet ? subnetPath(subnet.id) : NETZ_IPS_PATH;
                      const area = subnet?.area?.name;
                      return (
                        <tr key={row.key} {...rowLink({ onOpen: () => navigate(to) })}>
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
                            <Link to={to} className="mono dns-wrap">
                              {row.cidr}
                            </Link>
                            <div className="cell-sub dns-wrap">{row.name}</div>
                            {(subnet?.site || area) && (
                              <div className="cell-sub when-narrow">
                                {[subnet?.site?.name, area && `Bereich ${area}`]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </div>
                            )}
                          </th>
                          <td data-label="VLAN">
                            {subnet ? (
                              subnet.vlan_ref ? (
                                <span className="dns-wrap">{vlanText(subnet.vlan_ref)}</span>
                              ) : (
                                <span className="budget-muted">–</span>
                              )
                            ) : (
                              <span className="pill pill-neutral">öffentlich</span>
                            )}
                          </td>
                          <td data-label="Standort" className="col-wide">
                            {subnet?.site?.name ?? <span className="budget-muted">–</span>}
                            {area && <div className="cell-sub">Bereich {area}</div>}
                          </td>
                          <td data-label="Zuständig">
                            <Responsible value={subnet?.responsible ?? null} />
                          </td>
                          <td data-label="Vergeben">{usageText(row)}</td>
                          <td data-label="Hinweise">
                            {!subnet ? (
                              <span className="budget-muted">–</span>
                            ) : subnet.hints > 0 ? (
                              <span className="pill pill-todo">{subnet.hints}</span>
                            ) : (
                              <span className="pill pill-ok">keine</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
      <ShowMore shown={visible.length} total={shown.length} onMore={more.more} onAll={more.all} />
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
                <option value="abteilung-leer">Zuständige austragen</option>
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
          onCancel={close}
          onSaved={(id, cidr, next) => {
            if (next) {
              setCreated({ round: created.round + 1, notice: `Das Netz ${cidr} ist angelegt.` });
              reload();
            } else {
              navigate(subnetPath(id));
            }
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
          blocked={!data.without_area && place.area === ""}
          checkKey={place.area}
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
