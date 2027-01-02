import { ListHead } from "../../components/ListHead";
import { FiltersFolded, useFilterFold } from "../../components/filterFold";
import { FilterFoldButton } from "../../components/FilterFoldButton";
import { KindTile } from "./kindIcons";
import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { Feedback } from "../../components/Feedback";
import { Loading } from "../../components/Loading";
import { usePageMessage } from "../../components/nextMessage";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { siteById, SiteTag } from "../../components/SiteTag";
import { RACK_FOUND_PATH } from "../../navigation";
import { navigate, useSearchParam } from "../../router";
import { formatDay, today } from "../inventory/api";
import { replaceParams } from "../monitoring/fortigate/params";
import {
  devicePath,
  exportDevices,
  fetchDevices,
  roomPath,
  type Device,
  type DevicesData,
  type StackRef,
} from "./api";
import { activityText } from "./activity";
import { BulkBar } from "./BulkBar";
import { DeviceCreateForm } from "./DeviceCreateForm";
import { deptPick, placePicks } from "./placePicks";
import { GroupedList, type GroupDef, type SortDef } from "./GroupedList";
import {
  lacksDepartment,
  Responsible,
  responsibleGroup,
  responsibleHead,
  responsibleWords,
} from "../network/Responsible";
import { roomLabel, roomName, roomPlace } from "./parts";
import { RoleTag } from "./RoleTag";
import { SharedTag } from "./Shared";
import { placeText, whereText } from "./placeText";
import { portCount } from "./portVlans";
import { fetchVlanUplinks, type DefaultVlanMark } from "./vlanCheckApi";

/** Stack oder HA-Cluster; die Nummern beider überschneiden sich, darum beim Cluster mit Minus */
const bundleOf = ({ stack, cluster }: Device): StackRef | null =>
  stack ?? (cluster ? { ...cluster, id: -cluster.id, master: false, kind: "cluster" } : null);

const hasPoe = (device: Device) => device.poe_gives + device.poe_needs > 0;
/** „liefert PoE an 24 Anschlüssen“ */
const poeCount = ({ poe_gives: gives, poe_needs: needs }: Device) =>
  [
    gives > 0 && `liefert PoE an ${gives === 1 ? "1 Anschluss" : `${gives} Anschlüssen`}`,
    needs > 0 && `braucht PoE an ${needs === 1 ? "1 Anschluss" : `${needs} Anschlüssen`}`,
  ]
    .filter(Boolean)
    .join(", ");

type Sort = "name" | "rolle" | "ort" | "wartung" | "eingetragen";
type Group =
  "keine" | "art" | "aktiv" | "rolle" | "stack" | "raum" | "rack" | "bereich" | "zustaendig";

const roomOf = ({ place, standing }: Device) => (place ?? standing)?.room;
/** Im selben Raum stehen Geräte ohne Rack hinter denen im Rack */
const placeKey = (device: Device) => {
  const room = roomOf(device);
  const seat = device.place
    ? `${device.place.rack} ${String((99 - (device.place.unit ?? 0)) * 2).padStart(3, "0")}`
    : "￿";
  return room ? `${roomPlace(room)} ${room.name} ${seat}` : "￿";
};
const SORTS: SortDef<Device, Sort>[] = [
  {
    key: "name",
    label: "Name",
    up: "A bis Z",
    down: "Z bis A",
    compare: (left, right) => left.name.localeCompare(right.name, "de", { numeric: true }),
  },
  {
    key: "rolle",
    label: "Rolle",
    up: "A bis Z",
    down: "Z bis A",
    compare: (left, right) =>
      (left.role?.name ?? "\uffff").localeCompare(right.role?.name ?? "\uffff", "de"),
  },
  {
    key: "ort",
    label: "Platz",
    up: "nach Raum und Rack",
    down: "umgekehrt",
    compare: (left, right) =>
      placeKey(left).localeCompare(placeKey(right), "de", { numeric: true }),
  },
  {
    key: "wartung",
    label: "Wartung bis",
    up: "älteste zuerst",
    down: "neueste zuerst",
    compare: (left, right) =>
      (left.maintenance_until ?? "9999").localeCompare(right.maintenance_until ?? "9999"),
  },
  {
    key: "eingetragen",
    label: "Eingetragen",
    up: "älteste zuerst",
    down: "neueste zuerst",
    compare: (left, right) => left.created_at.localeCompare(right.created_at),
  },
];
const GROUPS: GroupDef<Device, Group>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art", of: (device) => device.kind_text },
  {
    key: "aktiv",
    label: "nach aktiv/passiv",
    of: (device) => (device.active ? "Aktiv" : "Passiv"),
  },
  {
    key: "rolle",
    label: "nach Rolle",
    of: (device) => device.role?.name ?? "Ohne Rolle",
    head: ({ role }) => role && <RoleTag role={role} />,
  },
  {
    key: "stack",
    label: "nach Stack oder Cluster",
    of: (device) => bundleOf(device)?.name ?? "Ohne Stack und Cluster",
  },
  {
    key: "raum",
    label: "nach Raum",
    of: (device) => {
      const room = roomOf(device);
      return room ? `${roomName(room)}, ${roomPlace(room)}` : "Nicht eingebaut";
    },
  },
  {
    key: "rack",
    label: "nach Rack",
    of: ({ place, standing }) =>
      place
        ? `Rack ${place.rack}, ${place.room.name}`
        : standing
          ? "Im Raum, ohne Rack"
          : "Nicht eingebaut",
  },
  {
    key: "bereich",
    label: "nach Bereich",
    of: (device) => (device.shared ? "Gemeinsam" : (device.area?.name ?? "Ohne Bereich")),
  },
  {
    key: "zustaendig",
    label: "nach Abteilung",
    of: (device) => (device.shared ? "Gemeinsam" : responsibleGroup(device.responsible)),
    head: (device) => (device.shared ? <SharedTag /> : responsibleHead(device.responsible)),
  },
];

/** Bei Geräten ohne Rack auch, wo im Raum */
const searchRoom = (device: Device) => {
  const room = roomOf(device);
  return room
    ? [roomLabel(room), roomPlace(room), device.standing && `ohne Rack ${device.standing.spot}`]
    : [];
};

/** „Master sw-1 · verteilt auf Rack A1 und A2“, beim Cluster ohne Master */
function stackFacts(members: readonly Device[]): string {
  const master = members.find((device) => device.stack?.master);
  const racks = [...new Set(members.flatMap(({ place }) => (place ? [place.rack] : [])))];
  const last = racks.at(-1);
  return [
    master ? `Master ${master.name}` : members.some(({ stack }) => stack) && "kein Master",
    racks.length > 1
      ? `verteilt auf Rack ${racks.slice(0, -1).join(", ")} und ${last}`
      : last && `Rack ${last}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Art und Modell; steckt die Art schon im Namen des Modells, nur dieses. „passiv“ steht dabei. */
const kindAndModel = ({ kind_text: kind, model, active }: Device) =>
  [model.startsWith(kind) ? "" : kind, model, active ? "" : "passiv"].filter(Boolean).join(" · ");

/** Am Switch steht VLAN 1, das wirkliche VLAN kommt erst über den Uplink */
function UplinkPill({ mark }: { mark: DefaultVlanMark | undefined }) {
  return mark ? (
    <div>
      <span className={mark.state === "unklar" ? "pill pill-todo" : "pill pill-info"}>
        {mark.state === "unklar" ? "Uplink unklar" : "VLAN 1 am Uplink"}: {portCount(mark.ports)}
      </span>
    </div>
  ) : null;
}

/** IT-Bestand › Racks › Rack-Geräte: Liste, eine Zeile öffnet das Gerät selbst. */
export function DevicesPage() {
  const [data, setData] = useState<DevicesData | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [message, setMessage] = usePageMessage();
  const [created, setCreated] = useState<{ round: number; notice: string | null }>({
    round: 0,
    notice: null,
  });
  const selected = useSearchParam("auswahl");
  const [folded, toggleFold] = useFilterFold("werkbank-rack-geraete-filter-ansicht");
  // Nur eine Zugabe: Ohne das Recht „Netz“ gibt es die Marke nicht
  const [uplinks, setUplinks] = useState<ReadonlyMap<number, DefaultVlanMark>>(new Map());
  useEffect(() => {
    let active = true;
    fetchVlanUplinks().then(
      (rows) => active && setUplinks(new Map(rows.map((row) => [row.device_id, row]))),
      () => active && setUplinks(new Map()),
    );
    return () => {
      active = false;
    };
  }, [round]);

  useEffect(() => {
    let active = true;
    fetchDevices().then(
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
    void exportDevices(ids).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  const day = today();
  const kinds = [
    ...new Map((data?.devices ?? []).map(({ kind, kind_text }) => [kind, kind_text] as const)),
  ]
    .map(([value, label]) => ({ value, label }))
    .sort((left, right) => left.label.localeCompare(right.label, "de"));
  const own = data !== null && data.own_areas.length > 0 && !data.can_manage;

  return (
    <div className="page page-wide">
      <ListHead
        module="IT-Bestand · Racks & Kabel"
        title="Infrastruktur"
        sub="Alles, was in den Racks oder ohne Rack in einem Raum steht."
      >
        {data?.can_create && (
          <button
            type="button"
            className="button button-primary"
            onClick={() => replaceParams({ auswahl: "neu" })}
          >
            Gerät anlegen
          </button>
        )}
      </ListHead>
      <div className="list-note">
        {data && data.found_devices > 0 && (
          <span className="small">
            {data.found_devices === 1
              ? "1 gefundenes Gerät ist"
              : `${data.found_devices} gefundene Geräte sind`}{" "}
            noch nicht eingetragen. <Link to={RACK_FOUND_PATH}>Ansehen</Link>
          </span>
        )}
        <FilterFoldButton folded={folded} onToggle={toggleFold} />
      </div>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Geräte konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data && data.areas.length > 0 && !data.can_manage && (
        <p className="small">
          {data.own_areas.length > 0
            ? `Du pflegst: ${data.own_areas.map((area) => area.name).join(", ")} und alle gemeinsamen Geräte.`
            : "Du siehst alle Geräte. Pflegen kannst du sie, wenn dir ein Bereich freigegeben ist."}{" "}
          <InfoTip term="racks.bereich" />
        </p>
      )}
      {data && data.devices.length === 0 && (
        <p className="panel panel-empty">
          Es ist noch kein Gerät eingetragen.{data.can_create && " Leg das erste an."}
        </p>
      )}
      {data && data.devices.length > 0 && (
        <FiltersFolded value={folded}>
          <GroupedList<Device, Sort, Group>
            rows={data.devices}
            noun={["Gerät", "Geräte"]}
            storageKey="werkbank-rack-geraete-ansicht"
            placeholder="Name, Rolle, Modell, Raum, Rack …"
            searchIn={(device) => [
              device.name,
              device.kind_text,
              activityText(device),
              device.model,
              device.role?.name,
              hasPoe(device) ? "PoE" : null,
              device.stack && `stack ${device.stack.name}`,
              // Ohne den Namen: Er nennt alle Knoten, die Suche nach einem fände sonst jeden
              device.cluster && "cluster",
              device.place && `rack ${device.place.rack}`,
              ...searchRoom(device),
              device.area?.name,
              device.shared ? "gemeinsam" : null,
              ...responsibleWords(device.responsible),
            ]}
            split={{
              label: "Aktiv oder passiv",
              info: <InfoTip term="racks.aktiv" />,
              options: [
                { value: "aktiv", label: "Aktiv", test: (device) => device.active },
                { value: "passiv", label: "Passiv", test: (device) => !device.active },
              ],
            }}
            filters={[
              { value: "alle", label: "Alle", test: () => true },
              ...(own
                ? [{ value: "meine", label: "Pflege ich", test: (row: Device) => row.can_edit }]
                : []),
              {
                value: "gemeinsam",
                label: "Gemeinsam",
                test: (device) => device.shared,
                ifAny: true,
              },
              { value: "rack", label: "Im Rack", test: (device) => device.place !== null },
              {
                value: "raum",
                label: "Im Raum, ohne Rack",
                test: (device) => device.standing !== null,
                ifAny: true,
              },
              { value: "lose", label: "Nicht eingebaut", test: (device) => !roomOf(device) },
              {
                value: "uplink",
                label: "Uplink fehlt",
                test: (device) => device.uplink !== "",
                ifAny: true,
              },
              {
                value: "stack",
                label: "Im Stack",
                test: (device) => device.stack !== null,
                ifAny: true,
              },
              {
                value: "cluster",
                label: "Im Cluster",
                test: (device) => Boolean(device.cluster),
                ifAny: true,
              },
              {
                value: "liefert",
                label: "Liefert PoE",
                test: (device) => device.poe_gives > 0,
                ifAny: true,
              },
              {
                value: "braucht",
                label: "Braucht PoE",
                test: (device) => device.poe_needs > 0,
                ifAny: true,
              },
              {
                value: "freie-anschluesse",
                label: "Switch mit freien Anschlüssen",
                test: (device) => (device.free_ports ?? 0) > 0,
                ifAny: true,
              },
              {
                value: "vlan-uplink",
                label: "VLAN noch nicht eingestellt",
                test: (device) => uplinks.has(device.id),
                ifAny: true,
              },
              {
                value: "ohne-kabel",
                label: "Switch ohne Kabel",
                test: (device) => device.uncabled,
                ifAny: true,
              },
              {
                value: "wartung",
                label: "Wartung abgelaufen",
                test: (device) =>
                  device.maintenance_until !== null && device.maintenance_until < day,
                ifAny: true,
              },
              ...(data.roles.length > 0 && data.devices.some((device) => !device.role)
                ? [{ value: "ohne-rolle", label: "Ohne Rolle", test: (row: Device) => !row.role }]
                : []),
              {
                value: "hinweis",
                label: "Mit Hinweis",
                test: (device) => device.hints.length > 0,
                ifAny: true,
              },
              ...(data.areas.length > 0
                ? [
                    {
                      value: "ohne-bereich",
                      label: "Ohne Bereich",
                      test: (row: Device) => !row.area && !row.shared,
                      ifAny: true,
                    },
                  ]
                : []),
              ...(data.departments.length > 0
                ? [
                    {
                      value: "ohne-abteilung",
                      label: "Ohne Abteilung",
                      test: (row: Device) => !row.shared && lacksDepartment(row.responsible),
                      ifAny: true,
                    },
                  ]
                : []),
            ]}
            picks={[
              {
                param: "art",
                label: "Art",
                options: kinds,
                test: (device, value) => device.kind === value,
              },
              ...placePicks<Device>(
                data,
                data.devices,
                (device) => [roomOf(device)],
                (device) => [device.area?.id],
              ),
              deptPick<Device>(data.departments),
            ]}
            sorts={SORTS}
            groups={GROUPS}
            start={{ sort: { key: "name", up: true }, group: "keine" }}
            title={{ label: "Gerät", sort: "name" }}
            lead={(device) => <KindTile kind={device.kind} passive={!device.active} />}
            sub={(device, inStack) => (
              <>
                <div className="cell-sub dns-wrap">{kindAndModel(device)}</div>
                {device.stack && !inStack && (
                  <div className="stack-tag">
                    <Icon name="stapel" small />
                    <span>
                      {device.stack.name}, Mitglied {device.stack.number} von {device.stack.count}
                      {device.stack.master && " (Master)"}
                    </span>
                  </div>
                )}
                {device.cluster && !inStack && (
                  <div className="stack-tag">
                    <Icon name="stapel" small />
                    <span>
                      Cluster {device.cluster.name}, Knoten {device.cluster.number} von{" "}
                      {device.cluster.count}
                    </span>
                  </div>
                )}
                {hasPoe(device) && (
                  <div className="cell-sub port-power">
                    <Icon name="blitz" small filled={device.poe_gives > 0} />
                    {poeCount(device)}
                  </div>
                )}
                <UplinkPill mark={uplinks.get(device.id)} />
                {device.uplink && (
                  <div>
                    <span className="pill pill-todo">
                      {device.uplink === "fehlt" ? "Uplink fehlt" : "Uplink endet am Patchfeld"}
                    </span>
                  </div>
                )}
                {device.hints.map((hint) => (
                  <div key={hint}>
                    <span className="pill pill-todo">{hint}</span>
                  </div>
                ))}
              </>
            )}
            target={(device) => ({ to: devicePath(device.id) })}
            stacks={{ of: bundleOf, group: "stack", facts: stackFacts }}
            more={{
              label: "Rolle",
              options: data.roles
                .filter((role) => data.devices.some((device) => device.role?.id === role.id))
                .map((role) => ({ value: String(role.id), label: role.name })),
              test: (device, value) => String(device.role?.id) === value,
            }}
            columns={[
              {
                label: "Zuständig",
                notBy: "zustaendig",
                cell: (device) =>
                  device.shared ? <SharedTag /> : <Responsible value={device.responsible} />,
              },
              ...(data.roles.length > 0
                ? [
                    {
                      label: "Rolle",
                      sort: "rolle" as const,
                      cell: ({ role }: Device) =>
                        role ? <RoleTag role={role} /> : <span className="budget-muted">–</span>,
                    },
                  ]
                : []),
              {
                label: "Platz",
                sort: "ort",
                cell: ({ id, place, standing }) =>
                  place ? (
                    <>
                      {placeText(place)}
                      <div className="cell-sub">
                        {place.room.name}
                        <span className="site-tag-line">
                          <SiteTag
                            site={
                              siteById(data.sites, place.room.site_id) ?? { name: place.room.site }
                            }
                            small
                          />
                        </span>
                      </div>
                      <Link
                        to={roomPath(place.room.id, { device: id })}
                        className="button button-ghost button-dense rack-jump"
                      >
                        Im Rack zeigen
                      </Link>
                    </>
                  ) : standing ? (
                    <>
                      {whereText({ place, standing })}
                      <div className="cell-sub">
                        {[standing.room.floor, standing.spot].filter(Boolean).join(" · ")}
                        <span className="site-tag-line">
                          <SiteTag
                            site={
                              siteById(data.sites, standing.room.site_id) ?? {
                                name: standing.room.site,
                              }
                            }
                            small
                          />
                        </span>
                      </div>
                    </>
                  ) : (
                    <span className="budget-muted">nicht eingebaut</span>
                  ),
              },
              {
                label: "Wartung bis",
                sort: "wartung",
                wide: true,
                cell: (device) =>
                  device.maintenance_until ? (
                    formatDay(device.maintenance_until)
                  ) : (
                    <span className="budget-muted">{device.active ? "–" : "entfällt"}</span>
                  ),
              },

              ...(data.areas.length > 0
                ? [
                    {
                      label: "Bereich",
                      cell: (device: Device) =>
                        device.area?.name ?? <span className="budget-muted">–</span>,
                    },
                  ]
                : []),
            ]}
            canPick={(device) => device.can_edit}
            onExport={exportRows}
            selectionBar={(selection, total) => (
              <BulkBar
                kind="geraet"
                selection={selection}
                total={total}
                rights={data}
                roles={data.roles}
                kinds={data.kinds}
                onExport={exportRows}
                onMessage={setMessage}
                onDone={reload}
              />
            )}
          />
        </FiltersFolded>
      )}
      {data?.can_create && selected === "neu" && (
        <DeviceCreateForm
          key={created.round}
          notice={created.notice}
          onCancel={close}
          onSaved={(id, name, next) => {
            if (next) {
              setCreated({ round: created.round + 1, notice: `${name} ist angelegt.` });
              reload();
            } else {
              navigate(devicePath(id));
            }
          }}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
