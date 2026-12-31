import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { CopyButton } from "../../components/CopyButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { ReviewDialog, WindowActions } from "../../components/ReviewDialog";
import type { ReviewSelection } from "../../components/ReviewSheet";
import { FoundVlans } from "../network/VlanForms";
import { fetchVlans, placeOptions, type VlansData } from "../network/vlansApi";
import { devicePath } from "./api";
import {
  decideVlan,
  fetchVlanDecisions,
  sourceText,
  type DecideAction,
  type Deviation,
  type SwitchVlans,
  type VlanDecision,
  type VlanSide,
} from "./vlanCheckApi";
import { sideText, taggedText, untaggedText } from "./vlanSide";

const DECISIONS: Record<VlanDecision["action"], string> = {
  uebernommen: "übernommen",
  gelassen: "bewusst so gelassen",
  geoeffnet: "wieder geöffnet",
  geloest: "nicht mehr festgehalten",
};

export function Side({ side }: { side: VlanSide }) {
  if (!side.untagged && !side.everything && side.tagged.length === 0) {
    return <span className="budget-muted">kein VLAN</span>;
  }
  return (
    <div className="dns-wrap">
      {side.untagged && <div>Untagged: {untaggedText(side)}</div>}
      {taggedText(side) && <div>Tagged: {taggedText(side)}</div>}
    </div>
  );
}

// --- Eine Abweichung ------------------------------------------------------------------------

function Decisions({ port }: { port: number }) {
  const [rows, setRows] = useState<VlanDecision[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    fetchVlanDecisions(port).then(
      (found) => active && setRows(found),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [port]);
  if (failed || rows === null) {
    return failed ? <p className="small">Der Verlauf konnte nicht geladen werden.</p> : <Loading />;
  }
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
            Eingetragen: {row.entered} · Gelesen: {row.found}
          </div>
          <PersonName oid={row.by_oid} name={row.by} />
        </li>
      ))}
    </ol>
  );
}

/** Fenster einer Abweichung: links eingetragen und gelesen, rechts „Was soll gelten?“. */
export function DeviationDialog({
  row,
  review,
  source,
  onMissing,
  onDone,
  onError,
}: {
  row: Deviation;
  review: ReviewSelection<Deviation>;
  source: SwitchVlans["source"];
  /** VLANs zuerst anlegen; null: Dafür fehlt das Recht */
  onMissing: (() => void) | null;
  onDone: (text: string) => void;
  onError: (text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const name = `${row.device}, Anschluss ${row.port}`;
  const decide = (action: DecideAction, reason: string, done: string) => {
    setBusy(true);
    decideVlan(row, action, reason).then(
      () => onDone(done),
      (problem: unknown) => {
        setBusy(false);
        onError(errorText(problem, "Das ließ sich nicht speichern."));
      },
    );
  };
  const open = row.kept === null && row.can_edit;
  const take = (
    <>
      <p className="form-effect">
        {row.held
          ? "Der gelesene Stand wird festgehalten und steht im Verlauf. Am Switch ändert sich nichts."
          : "Das Gelesene ersetzt, was in der Werkbank eingetragen ist. Am Switch ändert sich nichts."}
      </p>
      {row.problem && (
        <p className="hint-box hint-warn">
          {row.problem}.
          {row.missing.length > 0 &&
            (onMissing
              ? " Leg es zuerst an, danach geht es hier weiter."
              : " Anlegen kann es, wer VLANs pflegt.")}
        </p>
      )}
      <WindowActions>
        {row.missing.length > 0 && onMissing ? (
          <button type="button" className="button button-primary" onClick={onMissing}>
            {row.missing.length === 1 ? "VLAN anlegen" : "VLANs anlegen"}
          </button>
        ) : (
          <button
            type="button"
            className="button button-primary"
            disabled={busy || row.problem !== ""}
            onClick={() =>
              decide(
                "uebernehmen",
                "",
                row.held
                  ? `${name}: Der neue Stand ist festgehalten.`
                  : `${name}: Das Gelesene ist übernommen.`,
              )
            }
          >
            {row.held ? "Neuen Stand festhalten" : "Übernehmen"}
          </button>
        )}
      </WindowActions>
    </>
  );
  const change = (
    <>
      <p className="form-effect">
        Die Werkbank ändert am Switch nichts. Stell den Anschluss dort so ein; nach dem nächsten
        Lesen ist die Abweichung weg.
      </p>
      <ul className="review-copy">
        <li>
          Anschluss am Switch: <code>{row.read_port}</code>
          <CopyButton value={row.read_port} label="Anschluss kopieren" />
        </li>
        <li>
          {sideText(row.entered)}
          <CopyButton value={sideText(row.entered)} label="Eingetragene VLANs kopieren" />
        </li>
      </ul>
    </>
  );
  const release = (
    <>
      <p className="form-effect">
        Der Anschluss folgt ab jetzt dem Switch und bekommt gleich, was dort gelesen ist.
      </p>
      <WindowActions>
        <button
          type="button"
          className="button button-primary"
          disabled={busy}
          onClick={() => decide("loslassen", "", `${name} folgt wieder dem Switch.`)}
        >
          Nicht mehr festhalten
        </button>
      </WindowActions>
    </>
  );
  const choices = row.held
    ? [
        {
          value: "switch",
          label: "Der Switch ist falsch eingestellt",
          hint: "Festgehalten ist richtig, der Switch muss umgestellt werden.",
          body: change,
        },
        {
          value: "uebernehmen",
          label: "Die Änderung ist gewollt",
          hint: "Der neue Stand wird festgehalten.",
          body: take,
        },
        {
          value: "loslassen",
          label: "Muss nicht festgehalten werden",
          hint: "Der Anschluss folgt dem Switch.",
          body: release,
        },
      ]
    : [
        {
          value: "uebernehmen",
          label: "Das Gelesene",
          hint: "Der Switch ist richtig eingestellt, die Werkbank wird angepasst.",
          body: take,
        },
        {
          value: "switch",
          label: "Das Eingetragene",
          hint: "Die Werkbank stimmt, der Switch muss umgestellt werden.",
          body: change,
        },
      ];
  return (
    <ReviewDialog
      label={`Abweichung: ${name}`}
      badges={<span className="pill pill-todo">VLANs weichen ab</span>}
      title={name}
      summary={
        <>
          Der Switch meldet an diesem Anschluss andere VLANs, als{" "}
          {row.held ? "festgehalten" : "eingetragen"} sind. <InfoTip term="racks.vlan-abgleich" />
        </>
      }
      position={review.position}
      total={review.total}
      onPrev={review.prev}
      onNext={review.next}
      onClose={review.close}
      busy={busy}
      compare={{
        left: {
          title: row.held ? "Festgehalten" : "Eingetragen",
          body: <Side side={row.entered} />,
        },
        right: { title: "Gelesen", body: <Side side={row.found} /> },
      }}
      facts={
        <>
          <dt>Switch</dt>
          <dd>
            <Link to={devicePath(row.device_id)}>{row.device}</Link>
          </dd>
          <dt>Anschluss am Switch</dt>
          <dd>
            {row.read_port}
            {row.lag && `, im Bündel ${row.lag}`}
          </dd>
          {source && (
            <>
              <dt>Gelesen aus</dt>
              <dd>
                {sourceText(source)}
                {source.read_at && `, ${formatDateTime(source.read_at)}`}
              </dd>
            </>
          )}
          {row.since && (
            <>
              <dt>Gemeldet</dt>
              <dd>{formatDateTime(row.since)}</dd>
            </>
          )}
        </>
      }
      question={row.held ? "Was stimmt?" : undefined}
      choices={open ? choices : []}
      keep={{
        accepted: row.kept !== null,
        reason: row.kept?.reason ?? "",
        by: row.kept ? <PersonName oid={row.kept.by_oid} name={row.kept.by} /> : "",
        at: row.kept ? formatDateTime(row.kept.at) : "",
        canEdit: row.can_edit,
        busy,
        hint: "Zum Beispiel: Anschluss wird gerade umgebaut.",
        effect:
          "Die Abweichung ist nicht mehr offen, bis sich das Eingetragene oder das Gelesene ändert.",
        onAccept: (reason) => decide("lassen", reason, `${name} ist bewusst so gelassen.`),
        onReopen: () => decide("oeffnen", "", `${name} ist wieder offen.`),
      }}
      history={<Decisions port={row.id} />}
    />
  );
}

// --- Fehlende VLANs -------------------------------------------------------------------------

/** VLANs anlegen, die ein Switch meldet; Bereiche und Standorte lädt das Fenster selbst. */
export function MissingVlans({
  numbers,
  site,
  onDone,
  onCancel,
  onError,
}: {
  numbers: number[];
  site: number | null;
  onDone: (count: number) => void;
  onCancel: () => void;
  onError: (text: string) => void;
}) {
  const [data, setData] = useState<VlansData | null>(null);
  const [fail] = useState(() => onError);
  useEffect(() => {
    let active = true;
    fetchVlans().then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && fail(errorText(problem, "Die VLANs konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [fail]);
  if (!data) {
    return <Loading />;
  }
  return (
    <FoundVlans
      origin="switches"
      options={placeOptions(data)}
      start={numbers}
      site={site}
      onDone={onDone}
      onCancel={onCancel}
    />
  );
}

export interface Missing {
  numbers: number[];
  site: number | null;
}
