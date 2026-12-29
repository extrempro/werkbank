import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { ReviewDialog, WindowActions, type ReviewChoice } from "../../components/ReviewDialog";
import type { ReviewSelection } from "../../components/ReviewSheet";
import { devicePath } from "./api";
import { portTitle } from "./parts";
import {
  decidePoint,
  fetchPoint,
  issueText,
  type Net,
  type NetIssue,
  type PointAction,
  type PointDecision,
  type PointDetail,
  type PortLink,
} from "./topology";

const DECISIONS: Record<PointDecision["action"], string> = {
  uebernommen: "als Kabel übernommen",
  gelassen: "bewusst so gelassen",
  geoeffnet: "wieder geöffnet",
};
const KINDS: Record<NetIssue["kind"], string> = {
  anders: "anders als eingetragen",
  einseitig: "nur eine Seite meldet es",
  unbekannt: "unbekanntes Gerät",
};
const SOURCES: Record<string, string> = { zabbix: "Zabbix", fortigate: "FortiGate" };

function Decisions({ rows }: { rows: readonly PointDecision[] }) {
  if (rows.length === 0) {
    return <p className="small">Noch keine Entscheidung.</p>;
  }
  return (
    <ol className="ip-history-list">
      {rows.map((row, index) => (
        <li key={`${row.at}-${index}`}>
          <div>
            <strong>{DECISIONS[row.action]}</strong>{" "}
            <span className="small budget-muted">{formatDateTime(row.at)}</span>
          </div>
          {row.reason && <div className="dns-wrap">{row.reason}</div>}
          <div className="small dns-wrap">
            {[row.entered && `Eingetragen: ${row.entered}`, row.found && `Gelesen: ${row.found}`]
              .filter(Boolean)
              .join(" · ")}
          </div>
          <PersonName oid={row.by_oid} name={row.by} />
        </li>
      ))}
    </ol>
  );
}

/** Anschlüsse zum Öffnen am Gerät, wo sich Kabel von Hand ändern lassen */
export function PortLinks({ ends }: { ends: readonly PortLink[] }) {
  return ends.map((end) => (
    <div key={end.port_id}>
      <Link to={devicePath(end.device_id, end.port_id)}>{end.title}</Link>
    </div>
  ));
}

/** Fenster zu einem Punkt: links, was der Switch meldet, rechts „Was soll gelten?“ */
export function PointDialog({
  issue,
  net,
  review,
  onCreate,
  onDone,
  onError,
}: {
  issue: NetIssue;
  net: Net;
  review: ReviewSelection<NetIssue>;
  /** Gerät anlegen, mit dem gemeldeten Namen */
  onCreate: (name: string) => void;
  onDone: (text: string) => void;
  onError: (text: string) => void;
}) {
  const [detail, setDetail] = useState<PointDetail | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    fetchPoint(issue.key).then(
      (found) => active && setDetail(found),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Der Punkt konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [issue.key]);

  const unit = net.units.get(issue.unit_id);
  const found = net.units.get(issue.found_id ?? 0);
  const name = `${unit?.name ?? ""}, ${portTitle("", issue.port)}`;
  const decide = (action: PointAction, reason: string, done: string) => {
    setBusy(true);
    decidePoint(issue.key, {
      action,
      reason,
      read_at: issue.read_at,
      cable: detail?.cable ?? "",
      removes: detail?.removes ?? [],
    }).then(
      () => onDone(done),
      (problem: unknown) => {
        setBusy(false);
        onError(errorText(problem, "Das ließ sich nicht speichern."));
      },
    );
  };

  const take = detail && (
    <>
      {detail.can_take ? (
        <div className="form-effect">
          <p>
            Eingetragen wird ein Kabel zwischen {detail.cable}. An den Geräten selbst ändert sich
            nichts.
          </p>
          {detail.removes.map((cable) => (
            <p key={cable}>Dafür wird das Kabel zwischen {cable} getrennt.</p>
          ))}
        </div>
      ) : (
        <div className="hint-box hint-warn">
          <p>{detail.problem}</p>
          <PortLinks ends={detail.ends} />
        </div>
      )}
      <WindowActions>
        <button
          type="button"
          className="button button-primary"
          disabled={busy || !detail.can_take}
          onClick={() => decide("uebernehmen", "", `${name}: Das Kabel ist eingetragen.`)}
        >
          {detail.removes.length > 0 ? "Kabel ändern" : "Kabel eintragen"}
        </button>
      </WindowActions>
    </>
  );
  const create = (
    <>
      <p className="form-effect">
        Das Gerät entsteht unter „Rack-Geräte“
        {issue.found && `, der Name „${issue.found}“ ist schon eingetragen`}. Heißt es wie gemeldet
        und ist es ein Switch, Router oder eine Firewall, steht es danach im Plan.
      </p>
      <WindowActions>
        <button
          type="button"
          className="button button-primary"
          onClick={() => onCreate(issue.found)}
        >
          Gerät anlegen
        </button>
      </WindowActions>
    </>
  );
  const choices: ReviewChoice[] =
    issue.kind === "unbekannt"
      ? [
          {
            value: "anlegen",
            label: "Gerät anlegen",
            hint: "Es gehört zu euch und fehlt in der Werkbank.",
            body: create,
          },
        ]
      : [
          {
            value: "gelesen",
            label: issue.kind === "anders" ? "Das Gelesene" : "Als Kabel eintragen",
            hint:
              issue.kind === "anders"
                ? "Das Kabel steckt richtig, die Werkbank wird angepasst."
                : "Die Verbindung gibt es, nur die Gegenseite meldet sie nicht.",
            body: take,
          },
          ...(issue.kind === "anders"
            ? [
                {
                  value: "eingetragen",
                  label: "Das Eingetragene",
                  hint: "Die Werkbank stimmt, das Kabel muss umgesteckt werden.",
                  body: (
                    <p className="form-effect">
                      Hier ist nichts zu speichern. Steck das Kabel um; nach dem nächsten Lesen ist
                      der Punkt weg.
                    </p>
                  ),
                },
              ]
            : []),
        ];

  return (
    <ReviewDialog
      label={`Zu klären: ${name}`}
      badges={<span className="pill pill-todo">{KINDS[issue.kind]}</span>}
      title={name}
      summary={
        <>
          {issueText(issue)} <InfoTip term="racks.netzplan" />
        </>
      }
      position={review.position}
      total={review.total}
      onPrev={review.prev}
      onNext={review.next}
      onClose={review.close}
      busy={busy}
      compare={{
        left: { title: "Eingetragen", body: <p>{issue.entered || "kein Kabel"}</p> },
        right: { title: "Gelesen", body: <p>{issue.found || "ein unbekanntes Gerät"}</p> },
      }}
      facts={
        <>
          <dt>Meldet es</dt>
          <dd>
            <Link to={devicePath(issue.device_id)}>{unit?.name}</Link>
          </dd>
          {found && (
            <>
              <dt>Gegenüber</dt>
              <dd>
                <Link to={devicePath(found.device_id)}>{found.name}</Link>
              </dd>
            </>
          )}
          <dt>Gelesen aus</dt>
          <dd>
            {SOURCES[issue.source] ?? issue.source}
            {issue.read_at && `, ${formatDateTime(issue.read_at)}`}
          </dd>
        </>
      }
      choices={issue.can_edit && !issue.kept && detail ? choices : []}
      keep={{
        accepted: issue.kept !== null,
        reason: issue.kept?.reason ?? "",
        by: issue.kept ? <PersonName oid={issue.kept.by_oid} name={issue.kept.by} /> : "",
        at: issue.kept ? formatDateTime(issue.kept.at) : "",
        canEdit: issue.can_edit && detail !== null,
        busy,
        hint: "Zum Beispiel: Gerät des Anbieters, gehört nicht zu uns. Den Grund sehen alle mit dem Recht „Racks & Kabel“.",
        effect:
          "Der Punkt ist nicht mehr offen, bis dort etwas anderes eingetragen oder gemeldet wird.",
        onAccept: (reason) => decide("lassen", reason, `${name} ist bewusst so gelassen.`),
        onReopen: () => decide("oeffnen", "", `${name} ist wieder offen.`),
      }}
      history={detail && <Decisions rows={detail.history} />}
    >
      {failed ? (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      ) : (
        !detail && <p role="status">Wird geladen …</p>
      )}
    </ReviewDialog>
  );
}
