import { type ReactNode } from "react";
import { Segmented } from "../../components/Field";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { rowLink } from "../../components/rowLink";
import { SearchField } from "../../components/SearchField";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { TodoPill } from "../../components/TodoPanel";
import { useSearchParam, useKept } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { OpenVlan, VlanTag, VlanTags } from "../network/VlanTag";
import { vlanText } from "../network/vlansApi";
import type { DeviceDetail, Port, PortVlan } from "./api";
import {
  carries,
  hasVlans,
  portSpan,
  taggedOf,
  untaggedOf,
  vlanPorts,
  vlanUses,
} from "./portVlans";
import type { Deviation, SwitchVlansDetail } from "./vlanCheckApi";
import { originOf } from "./vlanOrigin";
import { OriginMark } from "./VlanOrigin";
import { sideText } from "./vlanSide";

const VIEWS = [
  { value: "anschluss", label: "Je Anschluss" },
  { value: "vlan", label: "Je VLAN" },
  { value: "gleiche", label: "Gleiche zusammen" },
] as const;
type View = (typeof VIEWS)[number]["value"];
const VIEW_NAMES: Record<View, string> = {
  anschluss: "je Anschluss",
  vlan: "je VLAN",
  gleiche: "gleiche Anschlüsse zusammen",
};
const STEP = 200;
/** So viele tagged VLANs stehen einzeln in der Zeile */
const TAGGED_MAX = 3;

const lower = (value: string) => value.toLocaleLowerCase("de");
const none = <span className="budget-muted">–</span>;

/** Woran die Suche einen Anschluss findet */
const portText = (port: Port, vlans: readonly PortVlan[]) =>
  lower(
    [
      port.name,
      port.connected,
      port.label,
      port.access_point,
      ...vlans
        .filter((vlan) => vlan.id === port.vlan || port.tagged.includes(vlan.id))
        .map(vlanText),
      port.open_vlan,
      ...port.open_tagged,
    ].join(" "),
  );

function Net({
  port,
  vlans,
  limit,
  off,
  offer,
}: {
  port: Port;
  vlans: readonly PortVlan[];
  limit?: number;
  off?: Deviation;
  /** Nur gelesen */
  offer?: Deviation;
}) {
  const untagged = untaggedOf(port, vlans);
  return (
    <>
      <td data-label="Untagged">
        {untagged ? (
          <VlanTag vlan={untagged} />
        ) : port.open_vlan !== null ? (
          <OpenVlan number={port.open_vlan} />
        ) : (
          none
        )}
        {offer && <div className="cell-sub">Gelesen: {sideText(offer.found)}</div>}
        {off && (
          <div className="cell-sub vlan-differs">
            <Icon name="warnung" small /> <span>Am Switch: {sideText(off.found)}</span>
          </div>
        )}
      </td>
      <td data-label="Tagged">
        {port.vlan_all ? (
          "alle"
        ) : (
          <VlanTags vlans={taggedOf(port, vlans)} limit={limit} open={port.open_tagged} />
        )}
      </td>
    </>
  );
}

/** VLANs an diesem Switch: je Anschluss, je VLAN oder gleiche Anschlüsse in einer Zeile. */
export function VlanOverview({
  detail,
  highlight,
  deviations,
  offers,
  read,
  onPort,
  onEdit,
  onHighlight,
}: {
  detail: DeviceDetail;
  /** Hervorgehobenes VLAN; die Liste zeigt dann nur seine Anschlüsse */
  highlight: number | null;
  /** Nur die offenen */
  deviations: readonly Deviation[];
  /** Gelesen, aber noch nicht eingetragen */
  offers: readonly Deviation[];
  /** null: Hier wird nichts gelesen, oder es fehlt das Recht */
  read: SwitchVlansDetail | null;
  onPort: (port: Port) => void;
  onEdit: (ports: Port[]) => void;
  onHighlight: (vlan: number | null) => void;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  const wanted = useSearchParam("ansicht");
  // Am Handy wären es über 50 Karten, dort beginnt die kurze Fassung
  const view: View =
    VIEWS.find((entry) => entry.value === wanted)?.value ?? (phone ? "gleiche" : "anschluss");
  const [search, setSearch] = useKept("vlans");
  const more = useShowMore(STEP, `${view}|${search}|${highlight ?? ""}`);
  const { vlans } = detail;
  const canEdit = detail.device.can_edit;
  const ports = vlanPorts(detail.ports);
  // Nicht an `vlans` festmachen: „alle“ nennt kein einzelnes VLAN
  if (!ports.some(hasVlans) && offers.length === 0) {
    return null;
  }
  const needle = lower(search.trim());
  const shown = ports.filter(
    (port) =>
      (highlight === null || carries(port, highlight)) && portText(port, vlans).includes(needle),
  );
  const rows = vlans.filter(
    (vlan) =>
      (highlight === null || vlan.id === highlight) && lower(vlanText(vlan)).includes(needle),
  );
  const chosen = vlans.find((vlan) => vlan.id === highlight);
  const elsewhere = vlans.filter((vlan) => vlan.elsewhere);
  const offOf = (port: Port) => deviations.find((row) => row.id === port.id);
  const offerOf = (port: Port) => offers.find((row) => row.id === port.id);
  const originAt = (port: Port) => originOf(read, port.id);
  // Kommen die VLANs vom Switch, steht die Herkunft da; ändern geht dort in der Blase
  const auto = read?.auto ?? false;
  const last = (entries: Port[]) => {
    const origin = entries[0] && originAt(entries[0]);
    if (origin) {
      return (
        <td data-label="Herkunft">
          <OriginMark origin={origin} />
        </td>
      );
    }
    return edit(entries);
  };
  const edit = (entries: Port[]) =>
    canEdit && (
      <td data-label="Aktionen">
        <div className="row-actions">
          <button
            type="button"
            className="button button-secondary button-dense"
            aria-label={`Ändern, Anschluss ${portSpan(entries)}`}
            onClick={() => onEdit(entries)}
          >
            Ändern
          </button>
        </div>
      </td>
    );
  const actions = auto ? ["Herkunft"] : canEdit ? ["Aktionen"] : [];
  const tables: Record<View, { head: string[]; rows: ReactNode }> = {
    anschluss: {
      head: ["Anschluss", "Steckt an", "Untagged", "Tagged", ...actions],
      rows: shown.slice(0, more.limit).map((port) => {
        const off = offOf(port);
        const offer = offerOf(port);
        const sub = [port.label, port.access_point && `Access Point ${port.access_point}`];
        return (
          <tr
            key={port.id}
            data-port-zeile={port.id}
            data-klaeren={off ? true : undefined}
            {...rowLink({ onOpen: () => onPort(port) })}
          >
            <th scope="row">
              <button
                type="button"
                className="button-link link-title"
                aria-label={`Anschluss ${port.name}`}
                onClick={() => onPort(port)}
              >
                {port.name}
              </button>
              {off && (
                <div className="cell-sub">
                  <TodoPill count={1} />
                </div>
              )}
              {offer && (
                <div className="cell-sub">
                  <span className="pill">nur gelesen</span>
                </div>
              )}
            </th>
            <td data-label="Steckt an" className="dns-wrap">
              {port.connected || none}
              {sub.some(Boolean) && (
                <div className="cell-sub">{sub.filter(Boolean).join(" · ")}</div>
              )}
            </td>
            <Net port={port} vlans={vlans} limit={TAGGED_MAX} off={off} offer={offer} />
            {last([port])}
          </tr>
        );
      }),
    },
    vlan: {
      head: ["VLAN", "Untagged an", "Tagged an"],
      rows: rows.slice(0, more.limit).map((vlan) => (
        <tr key={vlan.id}>
          <th scope="row">
            <VlanTag vlan={vlan} />
          </th>
          <td data-label="Untagged an">
            {portSpan(ports.filter((port) => port.vlan === vlan.id)) || none}
          </td>
          <td data-label="Tagged an">
            {portSpan(ports.filter((port) => port.vlan !== vlan.id && carries(port, vlan.id))) ||
              none}
          </td>
        </tr>
      )),
    },
    gleiche: {
      head: ["Anschlüsse", "Untagged", "Tagged", ...actions],
      rows: vlanUses(shown, (port) => originAt(port) ?? "").map(({ key, ports: same }) => {
        const [first] = same;
        const off = same.filter(offOf).length;
        return (
          first && (
            <tr key={key} data-klaeren={off > 0 ? true : undefined}>
              <th scope="row">
                {portSpan(same)}
                {off > 0 && (
                  <div className="cell-sub">
                    <TodoPill count={off} />
                  </div>
                )}
              </th>
              <Net port={first} vlans={vlans} />
              {last(same)}
            </tr>
          )
        );
      }),
    },
  };
  const { head, rows: body } = tables[view];
  const [count, total] =
    view === "vlan" ? [rows.length, vlans.length] : [shown.length, ports.length];
  return (
    <section aria-labelledby="geraet-vlans">
      <h2 id="geraet-vlans">
        VLANs an diesem Switch <InfoTip term="racks.port-vlan" />
      </h2>
      {elsewhere.length > 0 && (
        <p className="hint-box hint-warn">
          {elsewhere.map(vlanText).join(", ")}: {elsewhere.length === 1 ? "gilt" : "gelten"} am
          Standort des Switches nicht. Trag dort die passenden VLANs ein.
        </p>
      )}
      <div className="vlan-bar">
        <SearchField
          value={search}
          onChange={setSearch}
          placeholder="Anschluss, Gerät, VLAN …"
          noPanel
        />
        <Segmented<View>
          label="Ansicht"
          compact
          value={view}
          options={VIEWS}
          onChange={(value) => replaceParams({ ansicht: value })}
        />
      </div>
      <div className="vlan-count">
        <p className="small" role="status">
          {count} von {total} {view === "vlan" ? "VLANs" : "Anschlüssen"}
          {chosen && ` mit ${vlanText(chosen)}`}
        </p>
        {chosen && (
          <button
            type="button"
            className="button button-ghost button-dense"
            onClick={() => onHighlight(null)}
          >
            Alle VLANs zeigen
          </button>
        )}
      </div>
      {count === 0 ? (
        <p className="panel panel-empty">Nichts gefunden.</p>
      ) : (
        <div className="table-wrap card-wrap table-sticky table-adapt">
          <table className="table-cards vlan-ports">
            <caption className="visually-hidden">{`Liste der VLANs, ${VIEW_NAMES[view]}`}</caption>
            <thead>
              <tr>
                {head.map((name) => (
                  <th key={name} scope="col">
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>{body}</tbody>
          </table>
        </div>
      )}
      {view !== "gleiche" && (
        <ShowMore
          shown={Math.min(count, more.limit)}
          total={count}
          onMore={more.more}
          onAll={more.all}
        />
      )}
    </section>
  );
}
