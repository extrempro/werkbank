import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { PersonName } from "../../components/PersonName";
import { useId, useState } from "react";
import { formatDateTime } from "../../api";
import { Link } from "../../components/Link";
import { useConfirm } from "../../components/ConfirmDialog";
import { ReviewSheet, type ReviewSelection } from "../../components/ReviewSheet";
import {
  criticalityLabel,
  formatValue,
  kindLabel,
  settingTitle,
  statusClass,
  statusLabel,
  workloadLabel,
  type Change,
  type ReviewStatus,
} from "./api";

const QUICK_PICKS = [
  "Geplante Änderung",
  "Störungsbehebung",
  "Mit Dienstleister abgestimmt",
  "Wird rückgängig gemacht",
];

interface ChangeDetailProps {
  change: Change;
  review: ReviewSelection<Change>;
  canReview: boolean;
  canCreateItem: boolean;
  busy: boolean;
  onReview: (status: ReviewStatus, comment: string) => void;
  onCreateItem: () => void;
}

/** Was eine Bewertung bewirkt, für den Bestätigungsdialog. */
const REVIEW_CONFIRM: Record<ReviewStatus, { title: string; text: string; action: string }> = {
  gewollt: {
    title: "Als gewollt markieren?",
    text: "Die Änderung gilt dann als geprüft und gewollt; Person, Zeitpunkt und Kommentar werden gespeichert.",
    action: "Gewollt",
  },
  ungewollt: {
    title: "Als ungewollt markieren?",
    text: "Die Änderung steht dann unter „Ungewollt“ und muss im Tenant zurückgenommen werden; Person, Zeitpunkt und Kommentar werden gespeichert.",
    action: "Ungewollt",
  },
  offen: {
    title: "Bewertung zurücksetzen?",
    text: "Die Änderung ist dann wieder offen und steht in den Aufgaben.",
    action: "Zurücksetzen",
  },
};

/**
 * Prüfblatt einer Änderung: Vorher/Nachher, Beschreibung, Bewertung.
 * Die aufrufende Seite setzt `key`, damit der Kommentar bei einer anderen Änderung leer beginnt.
 */
export function ChangeDetail({
  change,
  review,
  canReview,
  canCreateItem,
  busy,
  onReview,
  onCreateItem,
}: ChangeDetailProps) {
  const [comment, setComment] = useState("");
  const [ask, dialog] = useConfirm();
  const commentId = useId();
  const hintId = useId();

  const critical = change.criticality === "hoch";
  const hasComment = comment.trim() !== "";
  const intendedBlocked = critical && !hasComment;
  const unintendedBlocked = !hasComment;
  const rule = critical
    ? "Kritikalität „Hoch“: Für beide Bewertungen ist ein Kommentar nötig."
    : "„Gewollt“ geht ohne Kommentar. Für „ungewollt“ ist ein Kommentar nötig.";
  const decide = (target: ReviewStatus) =>
    ask(REVIEW_CONFIRM[target], () => onReview(target, target === "offen" ? "" : comment.trim()));

  return (
    <ReviewSheet
      label={`Änderung: ${settingTitle(change)}`}
      badges={
        <>
          <span className={statusClass(change.status)}>{statusLabel(change.status)}</span>
          <span>{kindLabel(change.kind)}</span>
          {change.criticality && <span>Kritikalität {criticalityLabel(change.criticality)}</span>}
        </>
      }
      title={settingTitle(change)}
      summary={
        <>
          {change.description ?? "Für diese Einstellung gibt es noch keine Beschreibung."}{" "}
          <Link className="with-icon" to={`/m365/einstellungen/${change.setting_id}`}>
            Einstellung und Verlauf öffnen
            <Icon name="weiter" small />
          </Link>
        </>
      }
      position={review.position}
      total={review.total}
      onPrev={review.prev}
      onNext={review.next}
      onClose={review.close}
      compare={{
        left: {
          title: "Vorher",
          body: (
            <p className="diff-value">
              {change.kind === "neu" ? "(nicht vorhanden)" : formatValue(change.old_value)}
            </p>
          ),
        },
        right: {
          title: "Nachher",
          body: (
            <p className="diff-value">
              {change.kind === "entfernt" ? "(entfernt)" : formatValue(change.new_value)}
            </p>
          ),
        },
      }}
      facts={
        <>
          <div>
            <dt>Pfad</dt>
            <dd className="mono small path">{change.path}</dd>
          </div>
          <div>
            <dt>Workload</dt>
            <dd>{workloadLabel(change.workload)}</dd>
          </div>
          <div>
            <dt>Erkannt</dt>
            <dd>{formatDateTime(change.detected_at)}</dd>
          </div>
          <div>
            <dt>Geändert von</dt>
            <dd>
              <ChangedBy change={change} />
            </dd>
          </div>
          {change.criticality && (
            <div>
              <dt>
                Kritikalität <InfoTip term="m365.kritikalitaet" />
              </dt>
              <dd>{criticalityLabel(change.criticality)}</dd>
            </div>
          )}
        </>
      }
      actions={
        canReview || canCreateItem ? (
          <>
            {canReview && (
              <div className="detail-review">
                <label htmlFor={commentId}>Kommentar zu dieser Änderung</label>
                <div className="chips" role="group" aria-label="Vorschläge für den Kommentar">
                  {QUICK_PICKS.map((pick) => (
                    <button
                      type="button"
                      key={pick}
                      className="chip"
                      onClick={() => setComment(`${pick}: `)}
                    >
                      {pick}
                    </button>
                  ))}
                </div>
                <textarea
                  id={commentId}
                  value={comment}
                  rows={3}
                  maxLength={2000}
                  aria-describedby={hintId}
                  onChange={(event) => setComment(event.target.value)}
                />
                <p id={hintId} className={hasComment ? "rule rule-ok" : "rule"}>
                  {hasComment ? "Kommentar vorhanden." : rule}
                </p>
                <div className="actions">
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={busy || intendedBlocked}
                    onClick={() => decide("gewollt")}
                  >
                    Als gewollt markieren
                  </button>
                  <button
                    type="button"
                    className="button button-danger"
                    disabled={busy || unintendedBlocked}
                    onClick={() => decide("ungewollt")}
                  >
                    Als ungewollt markieren
                  </button>
                  {change.status !== "offen" && (
                    <button
                      type="button"
                      className="button button-ghost with-icon"
                      disabled={busy}
                      onClick={() => decide("offen")}
                    >
                      <Icon name="rueckgaengig" small />
                      Bewertung zurücksetzen
                    </button>
                  )}
                </div>
              </div>
            )}
            {canCreateItem && (
              <div className="actions">
                <button type="button" className="button button-secondary" onClick={onCreateItem}>
                  Evergreen-Eintrag anlegen
                </button>
              </div>
            )}
          </>
        ) : undefined
      }
      history={
        change.reviewed_by ? (
          <p className="small">
            Bewertet von <PersonName oid={change.reviewed_by_oid} name={change.reviewed_by} />,{" "}
            {formatDateTime(change.reviewed_at)}
            {change.comment && `: ${change.comment}`}
          </p>
        ) : (
          <p className="small">Noch nicht bewertet.</p>
        )
      }
    >
      {dialog}
    </ReviewSheet>
  );
}

/**
 * „Geändert von“ laut Entra-Audit-Log: Personen mit Avatar (mit Objekt-ID auch mit Profil),
 * Anwendungen als Text, ohne Eintrag „unbekannt“.
 */
export function ChangedBy({
  change,
  link = true,
}: {
  change: Pick<Change, "changed_by" | "changed_by_oid">;
  link?: boolean;
}) {
  if (!change.changed_by) {
    return <>unbekannt</>;
  }
  if (change.changed_by.startsWith("Anwendung:")) {
    return <>{change.changed_by}</>;
  }
  return <PersonName oid={change.changed_by_oid} name={change.changed_by} link={link} />;
}
