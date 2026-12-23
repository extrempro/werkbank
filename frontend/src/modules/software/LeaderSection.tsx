/** Wer die Nutzerliste führt: von Hand gepflegt oder „folgt der Gruppe“, mit Vorschau. */
import { useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { fetchLeaderPreview, setLeader, type LeaderPreview, type Quota } from "./api";
import { Dialog } from "./parts";

function names(list: string[], total: number): string {
  const rest = total - list.length;
  return `${list.join(", ")}${rest > 0 ? ` + ${rest} weitere` : ""}`;
}

function people(count: number): string {
  return count === 1 ? "1 Person" : `${count} Personen`;
}

export function LeaderSection({
  softwareId,
  quota,
  comparable,
  canManage,
  onChanged,
  setMessage,
}: {
  softwareId: number;
  quota: Quota;
  /** Lizenzgruppe eingetragen und zuletzt gelesen */
  comparable: boolean;
  canManage: boolean;
  onChanged: () => void;
  setMessage: (message: FeedbackMessage | null) => void;
}) {
  const [preview, setPreview] = useState<LeaderPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const follows = quota.leader === "gruppe";

  const open = () => {
    setBusy(true);
    fetchLeaderPreview(softwareId, quota.id)
      .then((next) => {
        setError(null);
        setPreview(next);
      })
      .catch((problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Die Vorschau ließ sich nicht laden."),
        }),
      )
      .finally(() => setBusy(false));
  };
  const follow = ({ come, go }: LeaderPreview) => {
    setBusy(true);
    setLeader(softwareId, quota.id, { leader: "gruppe", come, go })
      .then(() => {
        setPreview(null);
        setMessage({ kind: "status", text: `„${quota.name}“ folgt jetzt der Gruppe.` });
        onChanged();
      })
      .catch((problem: unknown) =>
        setError(errorText(problem, "Das Kontingent ließ sich nicht umstellen.")),
      )
      .finally(() => setBusy(false));
  };
  const byHand = () =>
    setLeader(softwareId, quota.id, { leader: "hand" }).then(
      () => {
        setMessage({ kind: "status", text: `„${quota.name}“ wird jetzt von Hand geführt.` });
        onChanged();
      },
      (problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Das Kontingent ließ sich nicht umstellen."),
        }),
    );

  return (
    <section aria-labelledby="sw-fuehrung">
      <h3 id="sw-fuehrung">
        Wer die Liste führt <InfoTip term="software.fuehrung" />
      </h3>
      <p>
        <strong>{follows ? "Folgt der Gruppe" : "Von Hand"}</strong>
        <span className="fg-sub">Kontingent „{quota.name}“</span>
      </p>
      <p className="small">
        {follows
          ? "Zu- und Abgänge in der Lizenzgruppe gelten beim nächsten Abgleich und stehen unter „Zu klären“, bis du sie bestätigst."
          : "Du pflegst die Liste hier. Die Werkbank zeigt, was nicht zur Lizenzgruppe passt."}
      </p>
      {canManage &&
        (follows ? (
          <div className="actions">
            <ConfirmButton
              className="button button-secondary"
              confirm={{
                title: `„${quota.name}“ von Hand führen?`,
                text: "Die Personen bleiben, wie sie jetzt in der Liste stehen. Änderungen in der Gruppe übernimmt die Werkbank dann nicht mehr, sie zeigt sie nur noch als Abweichung.",
                action: "Von Hand führen",
              }}
              onConfirm={byHand}
            >
              Von Hand führen
            </ConfirmButton>
          </div>
        ) : comparable ? (
          <div className="actions">
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={open}
            >
              Der Gruppe folgen
            </button>
          </div>
        ) : (
          <p className="small">
            „Folgt der Gruppe“ geht, sobald eine Lizenzgruppe eingetragen und gelesen ist.
          </p>
        ))}
      {preview && (
        <Dialog
          id="fuehrung-titel"
          title={`„${quota.name}“ der Gruppe folgen lassen?`}
          onClose={() => setPreview(null)}
        >
          <div className="feedback-body settings-form">
            <p>
              Die Liste übernimmt jetzt den Stand der Lizenzgruppe
              {preview.synced_at && ` vom ${formatDateTime(preview.synced_at)}`}. Danach änderst du
              die Personen nur noch in Entra.
            </p>
            <dl className="facts">
              <div>
                <dt>Kommt dazu</dt>
                <dd>
                  {people(preview.come)}
                  {preview.come > 0 && (
                    <span className="fg-sub">{names(preview.come_names, preview.come)}</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Fällt weg</dt>
                <dd>
                  {people(preview.go)}
                  {preview.go > 0 && (
                    <span className="fg-sub">{names(preview.go_names, preview.go)}</span>
                  )}
                </dd>
              </div>
            </dl>
            <p>{preview.note}</p>
            {preview.warning && <p className="hint-box">{preview.warning}</p>}
            {preview.go > 0 && (
              <p className="hint-box">
                Bei allen, die wegfallen, gehen „Seit“ und Notiz verloren.
                {preview.kept > 0 &&
                  ` Darunter ${preview.kept === 1 ? "ist 1 Person" : `sind ${preview.kept} Personen`}, die du bewusst so gelassen hast. Sollen sie bleiben, nimm sie erst in Entra in die Gruppe auf.`}
              </p>
            )}
            {error && (
              <p role="alert" className="hint-box hint-bad">
                {error}
              </p>
            )}
            <div className="confirm-actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setPreview(null)}
              >
                Abbrechen
              </button>
              <button
                type="button"
                className="button button-primary"
                disabled={busy}
                onClick={() => follow(preview)}
              >
                Der Gruppe folgen
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
