import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { BulkDialog } from "../../components/BulkDialog";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { ListChoice } from "../../components/ListChoice";
import { NAME_TABLE_LIMIT, NameList } from "../../components/NameList";
import { usePageMessage } from "../../components/nextMessage";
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
import { NETZ_SUBNETS_PATH, NETZ_VLANS_CHECK_PATH } from "../../navigation";
import { navigate, useSearchParam, viewParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { FoundVlans, VlanForm, vlans as vlanCount } from "./VlanForms";
import { VlanMark } from "./VlanTag";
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

const FILTERS = ["alle", "meine", "ohne-netz", "ohne-bereich"] as const;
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

const matchesFilter = (vlan: Vlan, filter: Filter) =>
  filter === "alle" ||
  (filter === "meine" && vlan.can_edit) ||
  (filter === "ohne-netz" && vlan.nets.length === 0) ||
  (filter === "ohne-bereich" && !vlan.area);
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
  const choices: Record<SetField, { label: string; unit: string; items: typeof data.sites }> = {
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
            <option value="abteilung-leer">Zuständige austragen</option>
          </select>
        )}
      </Field>
      {choice && (
        <ListChoice
          key={field}
          label={choice.label}
          unit={choice.unit}
          options={choice.items.map((item) => ({ id: item.id, label: item.name }))}
          value={value}
          onChange={setValue}
        />
      )}
    </BulkDialog>
  );
}

/** Eine Zeile der Liste */
function VlanRow({
  vlan,
  query,
  pick,
}: {
  vlan: Vlan;
  query: string;
  /** Spalte mit Kästchen; null: Die Person pflegt keine VLANs */
  pick: { checked: boolean; onChange: (checked: boolean) => void } | null;
}) {
  const to = vlanPath(vlan.id);
  const area = vlan.area?.name;
  return (
    <tr {...rowLink({ onOpen: () => navigate(to) })}>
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
        <Link to={to} className="dns-wrap">
          <VlanMark vlan={vlan} />
        </Link>
        {vlan.note && <div className="cell-sub dns-wrap">{vlan.note}</div>}
        {(area || vlan.department) && (
          <div className="cell-sub when-narrow">
            {[area && `Bereich ${area}`, vlan.department?.name].filter(Boolean).join(" · ")}
          </div>
        )}
      </th>
      <td data-label="Standort">{placeName(vlan)}</td>
      <td data-label="Netze">
        {vlan.nets.length > 0 ? (
          <NameList
            names={vlan.nets.map((net) => net.cidr)}
            open={false}
            query={query}
            limit={NAME_TABLE_LIMIT}
            label="Netze"
          />
        ) : (
          <span className="budget-muted">kein Netz</span>
        )}
      </td>
      <td data-label="Anschlüsse">
        {vlan.ports > 0 ? vlan.ports : <span className="budget-muted">–</span>}
      </td>
      <td data-label="Bereich" className="col-wide">
        {area ?? <span className="budget-muted">–</span>}
        {vlan.department && <div className="cell-sub">Zuständig: {vlan.department.name}</div>}
      </td>
    </tr>
  );
}

/** IT-Bestand › Netz › VLANs */
export function VlansPage({ canCheck }: { canCheck: boolean }) {
  const [data, setData] = useState<VlansData | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>(() => viewParam(FILTERS, "alle"));
  const [site, setSite] = useState("");
  const [message, setMessage] = usePageMessage();
  const [created, setCreated] = useState<{ round: number; notice: string | null }>({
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

  const reload = () => setRound((current) => current + 1);
  const open = (value: string) => replaceParams({ auswahl: value });
  const close = () => {
    setCreated({ round: 0, notice: null });
    replaceParams({ auswahl: "" });
  };

  const all = data?.vlans ?? [];
  const needle = text(search.trim());
  const { group } = sortGroup;
  const shown = all
    .filter(
      (vlan) =>
        matchesFilter(vlan, filter) && matchesSite(vlan, site) && matchesSearch(vlan, needle),
    )
    .sort(compareStable(COMPARE[sortGroup.sort.key], sortGroup.sort.up, byNumber));
  if (group !== "keine") {
    shown.sort((left, right) => groupOf(left, group).localeCompare(groupOf(right, group), "de"));
  }
  const more = useShowMore(STEP, `${needle}|${filter}|${site}|${sortGroup.sort.key}|${group}`);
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
  const filtered = needle !== "" || filter !== "alle" || site !== "";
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
    ["ohne-netz", "Ohne Netz"],
    ...(hasAreas && (filter === "ohne-bereich" || all.some((vlan) => !vlan.area))
      ? [["ohne-bereich", "Ohne Bereich"] as [Filter, string]]
      : []),
  ];

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Netz</p>
          <h1>VLANs</h1>
          <p className="page-sub">
            Eine Nummer gibt es je Standort nur einmal, an einem anderen Standort darf sie wieder
            vorkommen. <InfoTip term="netz.vlan" /> Welches Netz zu welchem VLAN gehört, trägst du
            unter <Link to={NETZ_SUBNETS_PATH}>IP-Adressen</Link> am Netz ein.
          </p>
        </div>
        {data && (canCheck || data.can_create) && (
          <div className="actions">
            {canCheck && (
              <Link to={NETZ_VLANS_CHECK_PATH} className="button button-secondary">
                Abgleich mit den Switches
              </Link>
            )}
            {data.can_create && data.can_firewall && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => open("firewall")}
              >
                Aus der Firewall
              </button>
            )}
            {data.can_create && (
              <button type="button" className="button button-primary" onClick={() => open("neu")}>
                VLAN anlegen
              </button>
            )}
          </div>
        )}
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die VLANs konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <p role="status">Wird geladen …</p>}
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
              count: all.filter((vlan) => matchesFilter(vlan, value)).length,
            })),
          }}
          more={
            data.sites.length > 0 ? (
              <label className="filter-field">
                Standort
                <select value={site} onChange={(event) => setSite(event.target.value)}>
                  <option value="">alle</option>
                  {data.sites.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : undefined
          }
          moreActive={site ? 1 : 0}
          onReset={
            filtered || sortGroup.changed
              ? () => {
                  setSearch("");
                  setFilter("alle");
                  setSite("");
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
                className="button button-secondary"
                onClick={() => selection.toggleVisible(!selection.allVisible)}
              >
                {selection.allVisible ? "Auswahl der angezeigten aufheben" : "Angezeigte wählen"}
              </button>
            )}
            <button
              type="button"
              className="button button-secondary"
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
          className="table-wrap card-wrap table-sticky table-adapt"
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
                <th scope="col">Standort</th>
                <SortHeader state={sortGroup} sortKey="netze">
                  Netze
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="anschluesse">
                  Anschlüsse
                </SortHeader>
                <th scope="col" className="col-wide">
                  Bereich
                </th>
              </tr>
            </thead>
            {[...buckets].map(([key, rows]) => {
              const groupOpen = groupsOpen.isOpen(key);
              return (
                <tbody key={key || "alle"}>
                  {group !== "keine" && (
                    <GroupHead
                      colSpan={canEdit ? 6 : 5}
                      title={key}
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
                        query={needle}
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
          allowNext
          onCancel={close}
          onSaved={(vlan, next) => {
            if (next) {
              setCreated({
                round: created.round + 1,
                notice: `${vlanText(vlan)} ist angelegt.`,
              });
              reload();
            } else {
              navigate(vlanPath(vlan.id));
            }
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
