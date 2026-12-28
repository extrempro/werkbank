import { useEffect, useState } from "react";
import { ApiError, errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { leaveMessage } from "../../components/nextMessage";
import { PersonName } from "../../components/PersonName";
import { rowLink } from "../../components/rowLink";
import { NETZ_VLANS_PATH } from "../../navigation";
import { navigate, setLeaveGuard, useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { subnetPath } from "./subnetsApi";
import { VlanForm } from "./VlanForms";
import { deleteVlan, fetchVlan, fetchVlans, vlanText, type Vlan, type VlansData } from "./vlansApi";

/** Was mit den Netzen passiert, wenn ihr VLAN gelöscht wird. */
function deleteText(vlan: Vlan): string {
  const count = vlan.nets.length;
  return count === 0
    ? "Es ist an keinem Netz eingetragen."
    : `Es steht noch an ${count === 1 ? "einem Netz" : `${count} Netzen`}. Dort ist danach kein VLAN mehr eingetragen, die Netze bleiben.`;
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
  const [vlan, setVlan] = useState<Vlan | null>(null);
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
        <BackLink to={NETZ_VLANS_PATH}>VLANs</BackLink>
        {failed ? (
          <p role="alert" className="panel panel-empty">
            {failed === "fehlt"
              ? "Dieses VLAN gibt es nicht mehr."
              : "Das VLAN konnte nicht geladen werden."}
          </p>
        ) : (
          <p role="status">Wird geladen …</p>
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
      <BackLink to={NETZ_VLANS_PATH}>VLANs</BackLink>
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Netz</p>
          <h1 className="dns-wrap">{vlanText(vlan)}</h1>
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
            {!vlan.foreign_nets && (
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
      {canEdit && vlan.foreign_nets && (
        <p className="small">
          Löschen kannst du es nicht: Es steht an Netzen, die nicht zu deinen Bereichen gehören.
        </p>
      )}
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
          <dd>{vlan.department?.name ?? "–"}</dd>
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
