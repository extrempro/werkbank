import { DeptTag } from "../../components/DeptTag";
import { useEffect, useState } from "react";
import { ApiError, errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { leaveMessage } from "../../components/nextMessage";
import { PersonName } from "../../components/PersonName";
import { rowLink } from "../../components/rowLink";
import { NETZ_VLANS_PATH } from "../../navigation";
import { navigate, setLeaveGuard, useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { deviceVlanPath } from "../racks/api";
import { subnetPath } from "./subnetsApi";
import { VlanForm } from "./VlanForms";
import { VlanMark } from "./VlanTag";
import {
  deleteVlan,
  fetchVlan,
  fetchVlans,
  vlanText,
  type Vlan,
  type VlanDetail,
  type VlansData,
} from "./vlansApi";

/** Was mit Netzen und Anschlüssen passiert, wenn ihr VLAN gelöscht wird. */
function deleteText(vlan: Vlan): string {
  const nets = vlan.nets.length;
  const used = [
    nets > 0 && (nets === 1 ? "einem Netz" : `${nets} Netzen`),
    vlan.ports > 0 && (vlan.ports === 1 ? "einem Anschluss" : `${vlan.ports} Anschlüssen`),
  ].filter(Boolean);
  return used.length === 0
    ? "Es ist an keinem Netz und an keinem Anschluss eingetragen."
    : `Es steht noch an ${used.join(" und ")}. Dort ist es danach nicht mehr eingetragen, alles andere bleibt.`;
}

/** Warum die Person das VLAN nicht löschen kann; leer: Sie kann es. */
function keepReason(vlan: Vlan): string {
  const found = [
    vlan.foreign_nets && "an Netzen, die nicht zu deinen Bereichen gehören",
    vlan.foreign_ports && "an Anschlüssen von Geräten, die du nicht pflegst",
  ].filter(Boolean);
  return found.length > 0 ? `Löschen kannst du es nicht: Es steht ${found.join(" und ")}.` : "";
}

/** Switches, an deren Anschlüssen dieses VLAN eingetragen ist. */
function VlanPorts({ vlan }: { vlan: VlanDetail }) {
  if (!vlan.can_see_ports) {
    return vlan.ports > 0 ? (
      <p>
        Es ist an {vlan.ports === 1 ? "einem Anschluss" : `${vlan.ports} Anschlüssen`} eingetragen.
        Welche das sind, siehst du mit dem Recht „Racks &amp; Kabel“.
      </p>
    ) : (
      <p className="panel panel-empty">Noch an keinem Anschluss eingetragen.</p>
    );
  }
  return (
    <>
      {vlan.devices.length === 0 ? (
        <p className="panel panel-empty">Noch an keinem Anschluss eingetragen.</p>
      ) : (
        <div
          className="table-wrap card-wrap table-sticky table-adapt"
          tabIndex={0}
          role="region"
          aria-label="Anschlüsse"
        >
          <table className="table-cards">
            <caption className="visually-hidden">Anschlüsse</caption>
            <thead>
              <tr>
                <th scope="col">Switch</th>
                <th scope="col">Untagged</th>
                <th scope="col">Tagged</th>
              </tr>
            </thead>
            <tbody>
              {vlan.devices.map((device) => {
                const to = deviceVlanPath(device.id, vlan.id);
                return (
                  <tr key={device.id} {...rowLink({ onOpen: () => navigate(to) })}>
                    <th scope="row">
                      <Link to={to} className="dns-wrap">
                        {device.name}
                      </Link>
                    </th>
                    <td data-label="Untagged">
                      {device.untagged || <span className="budget-muted">–</span>}
                      {device.uplink && (
                        <div className="cell-sub">
                          Am Switch VLAN 1, über Uplink: {device.uplink}
                        </div>
                      )}
                    </td>
                    <td data-label="Tagged">
                      {device.tagged || <span className="budget-muted">–</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {vlan.through.length > 0 && (
        <>
          <p className="small" id="vlan-durch">
            Läuft außerdem über Anschlüsse, die alle VLANs weitergeben:
          </p>
          <ul className="small vlan-through" aria-labelledby="vlan-durch">
            {vlan.through.map((device) => (
              <li key={device.id} className="dns-wrap">
                <Link to={deviceVlanPath(device.id, vlan.id)}>{device.name}</Link>, Anschluss{" "}
                {device.tagged}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/** Netze, in denen dieses VLAN eingetragen ist. */
function VlanNets({ vlan }: { vlan: Vlan }) {
  if (vlan.nets.length === 0) {
    return (
      <p className="panel panel-empty">
        Kein Netz. Das ist erlaubt, zum Beispiel wenn die Adressen woanders vergeben werden.
      </p>
    );
  }
  return (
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
            <th scope="col">Netz</th>
            <th scope="col">Name</th>
            <th scope="col">Standort</th>
          </tr>
        </thead>
        <tbody>
          {vlan.nets.map((net) => (
            <tr key={net.id} {...rowLink({ onOpen: () => navigate(subnetPath(net.id)) })}>
              <th scope="row">
                <Link to={subnetPath(net.id)} className="mono dns-wrap">
                  {net.cidr}
                </Link>
              </th>
              <td data-label="Name" className="dns-wrap">
                {net.name}
              </td>
              <td data-label="Standort">{net.site || <span className="budget-muted">–</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** IT-Bestand › Netz › VLANs › ein VLAN */
export function VlanPage({ id }: { id: number }) {
  const [vlan, setVlan] = useState<VlanDetail | null>(null);
  const [lists, setLists] = useState<VlansData | null>(null);
  const [failed, setFailed] = useState<"fehlt" | "fehler" | null>(null);
  const [round, setRound] = useState(0);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const editing = useSearchParam("auswahl") === "bearbeiten";
  const canEdit = vlan?.can_edit ?? false;

  useEffect(() => {
    let active = true;
    fetchVlan(id).then(
      (result) => {
        if (active) {
          setVlan(result);
          setFailed(null);
        }
      },
      (problem: unknown) =>
        active &&
        setFailed(problem instanceof ApiError && problem.status === 404 ? "fehlt" : "fehler"),
    );
    return () => {
      active = false;
    };
  }, [id, round]);

  // Standorte, Bereiche und Abteilungen braucht nur die Maske
  useEffect(() => {
    if (!editing || !canEdit) {
      return;
    }
    let active = true;
    fetchVlans().then(
      (result) => active && setLists(result),
      (problem: unknown) =>
        active &&
        setMessage({
          kind: "alert",
          text: errorText(problem, "Die Auswahl konnte nicht geladen werden."),
        }),
    );
    return () => {
      active = false;
    };
  }, [editing, canEdit]);

  if (failed || !vlan) {
    return (
      <div className="page">
        <BackLink toOrigin to={NETZ_VLANS_PATH}>
          VLANs
        </BackLink>
        {failed ? (
          <p role="alert" className="panel panel-empty">
            {failed === "fehlt"
              ? "Dieses VLAN gibt es nicht mehr."
              : "Das VLAN konnte nicht geladen werden."}
          </p>
        ) : (
          <Loading page />
        )}
      </div>
    );
  }

  const close = () => replaceParams({ auswahl: "" });
  const remove = () =>
    ask(
      {
        title: `${vlanText(vlan)} löschen?`,
        text: deleteText(vlan),
        action: "Löschen",
        danger: true,
      },
      () =>
        deleteVlan(vlan.id).then(
          () => {
            setLeaveGuard(null);
            leaveMessage(`${vlanText(vlan)} ist gelöscht.`);
            navigate(NETZ_VLANS_PATH);
          },
          (problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Das VLAN ließ sich nicht löschen."),
            }),
        ),
    );

  return (
    <div className="page page-wide">
      <BackLink toOrigin to={NETZ_VLANS_PATH}>
        VLANs
      </BackLink>
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Netz</p>
          <h1 className="dns-wrap vlan-tag" data-herkunft={`VLAN ${vlanText(vlan)}`}>
            <VlanMark vlan={vlan} />
          </h1>
        </div>
        {canEdit && (
          <div className="actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => replaceParams({ auswahl: "bearbeiten" })}
            >
              VLAN bearbeiten
            </button>
            {!keepReason(vlan) && (
              <button
                type="button"
                className="button button-secondary button-danger"
                onClick={remove}
              >
                VLAN löschen
              </button>
            )}
          </div>
        )}
      </header>
      {canEdit && keepReason(vlan) && <p className="small">{keepReason(vlan)}</p>}
      <dl className="facts facts-dense">
        <div>
          <dt>
            Standort <InfoTip term="netz.vlan" />
          </dt>
          <dd>{vlan.site?.name ?? "überall"}</dd>
        </div>
        <div>
          <dt>
            Bereich <InfoTip term="netz.bereich" />
          </dt>
          <dd>{vlan.area?.name ?? "–"}</dd>
        </div>
        <div>
          <dt>Zuständig</dt>
          <dd>
            <DeptTag department={vlan.department} />
          </dd>
        </div>
        {vlan.updated_by && (
          <div>
            <dt>Zuletzt geändert</dt>
            <dd>
              <PersonName name={vlan.updated_by} oid={vlan.updated_by_oid} />
            </dd>
          </div>
        )}
        {vlan.note && (
          <div>
            <dt>Notiz</dt>
            <dd className="net-note">{vlan.note}</dd>
          </div>
        )}
      </dl>
      <h2>Netze</h2>
      <VlanNets vlan={vlan} />
      <h2>
        Anschlüsse <InfoTip term="racks.port-vlan" />
      </h2>
      <VlanPorts vlan={vlan} />
      {canEdit && editing && lists && (
        <VlanForm
          vlan={vlan}
          options={{
            ownAreas: lists.own_areas,
            departments: lists.departments,
            withoutArea: lists.without_area,
            sites: lists.sites,
          }}
          onCancel={close}
          onSaved={() => {
            close();
            setMessage({ kind: "status", text: "Das VLAN ist gespeichert." });
            setRound((current) => current + 1);
          }}
        />
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
