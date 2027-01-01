import { DeptTag } from "../../components/DeptTag";
import { useEffect, useEffectEvent, useState } from "react";
import { ApiError, errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { leaveMessage, usePageMessage } from "../../components/nextMessage";
import { PersonName } from "../../components/PersonName";
import { rowLink } from "../../components/rowLink";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { NETZ_SUBNETS_PATH } from "../../navigation";
import { navigate, setLeaveGuard, useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { ParentForm } from "./ParentForm";
import { ParentPath } from "./ParentPath";
import {
  deleteParent,
  fetchParent,
  parentPath,
  shareText,
  sizeText,
  usualSize,
  type ParentDetail,
  type ParentPart,
} from "./parentsApi";
import type { PlaceOptions } from "./PlaceFields";
import { netze, SubnetForm } from "./SubnetForms";
import { fetchSubnets, subnetPath, usageText, type SubnetsData } from "./subnetsApi";
import { vlanText } from "./vlansApi";

const STEP = 200;
/** Mehr Stücke lassen sich im Balken nicht mehr unterscheiden */
const BAR_MAX = 48;
/** So viele Netze nennt die Rückfrage beim Löschen einzeln */
const NAMES_MAX = 10;

const entryOf = (part: ParentPart) => part.subnet ?? part.parent;

/** Was beim Löschen mit den Netzen darin passiert. */
function deleteText({ parent, parts }: ParentDetail): string {
  const inside = parts.flatMap((part) => entryOf(part)?.cidr ?? []);
  if (inside.length === 0) {
    return "Es liegt kein Netz darin.";
  }
  const above = parent.within.at(-1);
  const where = above
    ? `direkt unter ${above.cidr} (${above.name})`
    : "ohne übergeordnetes Netz in der Liste";
  const rest = inside.length - NAMES_MAX;
  const names = inside.slice(0, NAMES_MAX).join(", ") + (rest > 0 ? ` und ${rest} weitere` : "");
  return `Nur die Gliederung verschwindet. Was darin liegt, bleibt mit allen Adressen und steht danach ${where}: ${names}.`;
}

/** Aufteilung als Balken; dasselbe steht in der Tabelle darunter, darum nur zum Ansehen. */
function Bar({ parts }: { parts: ParentPart[] }) {
  return (
    <div className="net-bar" aria-hidden="true">
      {parts.map((part) => (
        <span
          key={part.first}
          data-kind={part.kind}
          style={{ flexGrow: part.share }}
          title={entryOf(part) ? `${entryOf(part)?.cidr} ${entryOf(part)?.name}` : "frei"}
        >
          {part.share > 12 && (entryOf(part)?.name ?? "frei")}
        </span>
      ))}
    </div>
  );
}

function PartRow({
  part,
  canCreate,
  onCreate,
}: {
  part: ParentPart;
  canCreate: boolean;
  onCreate: () => void;
}) {
  const { subnet, parent } = part;
  const entry = subnet ?? parent;
  if (!entry) {
    return (
      <tr className="net-free">
        <th scope="row">
          <span className="mono dns-wrap">
            {part.first === part.last ? part.first : `${part.first} bis ${part.last}`}
          </span>
          <div className="cell-sub">frei</div>
        </th>
        <td data-label="VLAN" className="net-no-card">
          <span className="budget-muted">–</span>
        </td>
        <td data-label="Größe">{sizeText(part.size)}</td>
        <td className={canCreate ? undefined : "net-no-card"}>
          {canCreate && part.sizes.length > 0 ? (
            <div className="row-actions">
              <button
                type="button"
                className="button button-secondary button-dense"
                aria-label={`Netz hier anlegen, ab ${part.first}`}
                onClick={onCreate}
              >
                Netz hier anlegen
              </button>
            </div>
          ) : (
            <span className="budget-muted">–</span>
          )}
        </td>
      </tr>
    );
  }
  const to = subnet ? subnetPath(subnet.id) : parentPath(entry.id);
  return (
    <tr
      data-art={parent ? "uebergeordnet" : undefined}
      {...rowLink({ onOpen: () => navigate(to) })}
    >
      <th scope="row">
        <Link to={to} className="mono dns-wrap">
          {entry.cidr}
        </Link>
        <div className="cell-sub dns-wrap">
          {entry.name}
          {parent && ` · übergeordnet, ${netze(parent.nets)}`}
        </div>
      </th>
      <td data-label="VLAN" className={parent ? "net-no-card" : undefined}>
        {subnet?.vlan_ref ? (
          <span className="dns-wrap">{vlanText(subnet.vlan_ref)}</span>
        ) : (
          <span className="budget-muted">–</span>
        )}
      </td>
      <td data-label="Größe">{sizeText(part.size)}</td>
      <td data-label="Vergeben">
        {subnet ? usageText(subnet.used, subnet.usable) : parent && shareText(parent.share)}
      </td>
    </tr>
  );
}

/** Bereiche, Standorte und VLANs braucht nur ein offenes Fenster */
function useLists(wanted: boolean, onError: (text: string) => void): SubnetsData | null {
  const [lists, setLists] = useState<SubnetsData | null>(null);
  const fail = useEffectEvent(onError);
  useEffect(() => {
    if (!wanted) {
      return;
    }
    let active = true;
    fetchSubnets().then(
      (result) => active && setLists(result),
      (problem: unknown) =>
        active && fail(errorText(problem, "Die Auswahl konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [wanted]);
  return lists;
}

/** IT-Bestand › Netz › IP-Adressen › ein übergeordnetes Netz */
export function ParentPage({ id }: { id: number }) {
  const [detail, setDetail] = useState<ParentDetail | null>(null);
  const [failed, setFailed] = useState<"fehlt" | "fehler" | null>(null);
  const [round, setRound] = useState(0);
  const [message, setMessage] = usePageMessage();
  const [ask, confirmDialog] = useConfirm();
  const selected = useSearchParam("auswahl");
  const editing = selected === "bearbeiten" && (detail?.parent.can_edit ?? false);
  // Freier Bereich, in dem gerade ein Netz entsteht: seine erste Adresse
  const gap = detail?.can_create
    ? detail.parts.find((part) => part.kind === "frei" && selected === `ab-${part.first}`)
    : undefined;
  const lists = useLists(editing || gap !== undefined, (text) =>
    setMessage({ kind: "alert", text }),
  );
  const more = useShowMore(STEP, String(id));

  useEffect(() => {
    let active = true;
    fetchParent(id).then(
      (result) => {
        if (active) {
          setDetail(result);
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

  if (failed || !detail) {
    return (
      <div className="page">
        <BackLink toOrigin to={NETZ_SUBNETS_PATH}>
          IP-Adressen
        </BackLink>
        {failed ? (
          <p role="alert" className="panel panel-empty">
            {failed === "fehlt"
              ? "Dieses übergeordnete Netz gibt es nicht mehr."
              : "Das übergeordnete Netz konnte nicht geladen werden."}
          </p>
        ) : (
          <Loading page />
        )}
      </div>
    );
  }

  const { parent, parts } = detail;
  const close = () => replaceParams({ auswahl: "" });
  const saved = (text: string) => {
    close();
    setMessage({ kind: "status", text });
    setRound((current) => current + 1);
  };
  const remove = () =>
    ask(
      {
        title: `${parent.cidr} löschen?`,
        text: deleteText(detail),
        action: "Löschen",
        danger: true,
      },
      () =>
        deleteParent(parent.id).then(
          () => {
            setLeaveGuard(null);
            leaveMessage(`Das übergeordnete Netz ${parent.cidr} ist gelöscht.`);
            navigate(NETZ_SUBNETS_PATH);
          },
          (problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Das übergeordnete Netz ließ sich nicht löschen."),
            }),
        ),
    );
  const options: PlaceOptions | null = lists && {
    ownAreas: lists.own_areas,
    departments: lists.departments,
    withoutArea: lists.without_area,
    sites: lists.sites,
  };
  const inside = parts.filter((part) => part.kind !== "frei").length;
  const visible = parts.slice(0, more.limit);

  return (
    <div className="page page-wide">
      <BackLink toOrigin to={NETZ_SUBNETS_PATH}>
        IP-Adressen
      </BackLink>
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Netz</p>
          <h1 className="mono dns-wrap">{parent.cidr}</h1>
          <p className="page-sub dns-wrap">
            {parent.name} · Übergeordnetes Netz <InfoTip term="netz.uebergeordnet" />
          </p>
        </div>
        {parent.can_edit && (
          <div className="actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => replaceParams({ auswahl: "bearbeiten" })}
            >
              Bearbeiten
            </button>
            <button
              type="button"
              className="button button-secondary button-danger"
              onClick={remove}
            >
              Löschen
            </button>
          </div>
        )}
      </header>
      <ParentPath within={parent.within} />
      <dl className="facts facts-dense">
        <div>
          <dt>Standort</dt>
          <dd>{parent.site?.name ?? "–"}</dd>
        </div>
        <div>
          <dt>
            Bereich <InfoTip term="netz.bereich" />
          </dt>
          <dd>{parent.area?.name ?? "–"}</dd>
        </div>
        <div>
          <dt>Zuständig</dt>
          <dd>
            <DeptTag department={parent.department} />
          </dd>
        </div>
        {parent.updated_by && (
          <div>
            <dt>Zuletzt geändert</dt>
            <dd>
              <PersonName name={parent.updated_by} oid={parent.updated_by_oid} />
            </dd>
          </div>
        )}
        {parent.note && (
          <div>
            <dt>Notiz</dt>
            <dd className="net-note">{parent.note}</dd>
          </div>
        )}
      </dl>
      <section className="panel net-split" aria-labelledby="net-aufteilung">
        <h2 id="net-aufteilung">
          {shareText(parent.share)}, {detail.free === 0 ? "nichts" : sizeText(detail.free)} frei
        </h2>
        {parts.length <= BAR_MAX && <Bar parts={parts} />}
      </section>
      <div className="net-inside">
        <h2>Was darin liegt</h2>
        <p role="status" className="small budget-muted">
          {inside === 0
            ? "Hier liegt noch kein Netz."
            : `${inside === 1 ? "1 Eintrag" : `${inside} Einträge`} direkt darin, ${netze(parent.nets)} insgesamt`}
        </p>
      </div>
      <div
        className="table-wrap card-wrap table-sticky table-adapt"
        tabIndex={0}
        role="region"
        aria-label="Netze und freie Bereiche"
      >
        <table className="table-cards">
          <caption className="visually-hidden">Netze und freie Bereiche</caption>
          <thead>
            <tr>
              <th scope="col">Netz</th>
              <th scope="col">VLAN</th>
              <th scope="col">Größe</th>
              <th scope="col">Vergeben</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((part) => (
              <PartRow
                key={part.first}
                part={part}
                canCreate={detail.can_create}
                onCreate={() => replaceParams({ auswahl: `ab-${part.first}` })}
              />
            ))}
          </tbody>
        </table>
      </div>
      <ShowMore shown={visible.length} total={parts.length} onMore={more.more} onAll={more.all} />
      {options && editing && (
        <ParentForm
          parent={parent}
          options={options}
          onCancel={close}
          onSaved={() => saved("Das übergeordnete Netz ist gespeichert.")}
        />
      )}
      {options && lists && gap && (
        <SubnetForm
          subnet={null}
          options={options}
          vlans={lists.vlans}
          start={{
            cidr: usualSize(gap.sizes),
            sizes: gap.sizes,
            sub: `Freier Bereich ${gap.first} bis ${gap.last}`,
            area: parent.area,
            site: parent.site,
            department: parent.department,
          }}
          onCancel={close}
          onSaved={(_, cidr) => saved(`Das Netz ${cidr} ist angelegt.`)}
        />
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
