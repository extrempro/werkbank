import { useRef } from "react";
import { formatDateTime } from "../../../api";
import { Icon } from "../../../components/Icon";
import { IconButton } from "../../../components/IconButton";
import { InfoTip } from "../../../components/InfoTip";
import { Link } from "../../../components/Link";
import { NameList } from "../../../components/NameList";
import { useModal } from "../../../components/nav/useModal";
import { MONITORING_FORTIGATE_FINDINGS_PATH } from "../../../navigation";
import { SeverityPill } from "./FortigateFindingsPage";
import { ActionPill, hits, PROFILE_LABELS, Side } from "./PolicyParts";
import type { FgContents, FgPolicy } from "./api";
import { protection } from "./policies";

const LOG_LABELS: Record<string, string> = {
  all: "alle Sitzungen",
  utm: "nur Sicherheitsereignisse",
  disable: "aus",
};

/** Detail als Blatt von rechts über der Liste (am Handy volle Breite), mit Blättern. */
export function PolicyDrawer({
  row,
  contents,
  onClose,
  onPrev,
  onNext,
}: {
  row: FgPolicy;
  contents?: FgContents;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useModal(box, true, onClose);
  return (
    <div
      className="fg-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={box}
        className="fg-drawer fg-policy-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Detail der Policy"
      >
        <PolicyDetail row={row} contents={contents} onClose={onClose} />
        <div className="fg-drawer-steps">
          <button
            type="button"
            className="button button-secondary with-icon"
            disabled={!onPrev}
            onClick={onPrev}
          >
            <Icon name="zurueck" small />
            Vorherige
          </button>
          <button
            type="button"
            className="button button-secondary with-icon"
            disabled={!onNext}
            onClick={onNext}
          >
            Nächste
            <Icon name="weiter" small />
          </button>
        </div>
      </div>
    </div>
  );
}

function PolicyDetail({
  row,
  contents,
  onClose,
}: {
  row: FgPolicy;
  contents?: FgContents;
  onClose: () => void;
}) {
  return (
    <div className="detail-body fg-detail-body">
      <div className="fg-detail-head">
        <div>
          <p className="small fg-sub">
            {row.device} · {row.group ? `Gruppe ${row.group}` : "ohne Gruppe"} · Position{" "}
            {row.position} · #{row.id} <InfoTip term="fortigate.position" />
          </p>
          <h2 className="fg-detail-title">{row.name || "ohne Namen"}</h2>
          <p className="fg-findings">
            <ActionPill action={row.action} />
            {!row.status && <span className="pill pill-neutral">Deaktiviert</span>}
          </p>
        </div>
        <IconButton
          icon="schliessen"
          className="fg-detail-close"
          label="Detail schließen"
          title="Detail schließen (Esc)"
          onClick={onClose}
        />
      </div>
      {row.comments && <p className="fg-comment">{row.comments}</p>}
      <div className="fg-flow">
        <section aria-label="Von">
          <Side row={row} side="src" contents={contents} />
          {row.users.length > 0 && <span className="fg-sub">Benutzer: {row.users.join(", ")}</span>}
        </section>
        <Icon name="weiter" />
        <section aria-label="Nach">
          <Side row={row} side="dst" contents={contents} />
        </section>
      </div>
      <PolicyFacts row={row} contents={contents} />
      {row.findings.length > 0 && (
        <section className="fg-detail-findings" aria-label="Befunde zu dieser Policy">
          <h3>Befunde</h3>
          <ul>
            {row.findings.map((item) => (
              <li key={item.code}>
                <SeverityPill severity={item.severity} />{" "}
                <Link
                  to={`${MONITORING_FORTIGATE_FINDINGS_PATH}?geraet=${encodeURIComponent(row.device)}&auswahl=${encodeURIComponent(`${row.device}|${item.code}|policy:${row.id}`)}`}
                >
                  {item.rule}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="small fg-muted">Nur ansehen: Die Werkbank ändert nichts an den FortiGates.</p>
    </div>
  );
}

function PolicyFacts({ row, contents }: { row: FgPolicy; contents?: FgContents }) {
  const profiles = Object.entries(row.profiles);
  return (
    <dl className="fg-facts">
      <div>
        <dt>Dienst</dt>
        <dd>
          <NameList
            label="Dienst"
            names={row.service}
            open={row.open.service}
            negate={row.service_negate}
            contents={contents?.services}
          />
        </dd>
      </div>
      <div>
        <dt>NAT</dt>
        <dd>
          {row.nat || "kein NAT"}
          {row.poolname.length > 0 && ` (${row.poolname.join(", ")})`}
        </dd>
      </div>
      <div>
        <dt>
          Schutz <InfoTip term="fortigate.schutz" />
        </dt>
        <dd>
          {row.action !== "deny" && protection(row).length === 0 && (
            <span className="fg-differs">keine Profile</span>
          )}
          {row.action === "deny" && profiles.length === 0 && "entfällt, weil gesperrt"}
          {profiles.map(([key, value]) => (
            <span key={key} className="fg-profile">
              {PROFILE_LABELS[key] ?? key}: {value}
            </span>
          ))}
        </dd>
      </div>
      <div>
        <dt>Protokoll</dt>
        <dd>{LOG_LABELS[row.log] ?? (row.log || "–")}</dd>
      </div>
      {row.schedule && row.schedule !== "always" && (
        <div>
          <dt>Zeitplan</dt>
          <dd>{row.schedule}</dd>
        </div>
      )}
      <div>
        <dt>
          Treffer <InfoTip term="fortigate.treffer" />
        </dt>
        <dd>
          {hits(row.hits)} · zuletzt {row.last_used ? formatDateTime(row.last_used) : "nie"}
          {row.first_used && (
            <span className="fg-sub">zuerst {formatDateTime(row.first_used)}</span>
          )}
        </dd>
      </div>
    </dl>
  );
}
