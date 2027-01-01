import { DeptTag } from "../../components/DeptTag";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { errorText, formatDateTime } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { DetailSheet, type SheetPaging } from "../../components/DetailSheet";
import type { FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { LICENSING_DEVIATIONS_PATH } from "../../navigation";
import { positionPath } from "../inventory/api";
import { deletePosition, fetchPosition, personLabel, type PositionDetail } from "./api";
import { useCanEditLicensing } from "./shared";

/** Stand zur Personalliste */
const LIST_STATUS_LABELS: Record<string, string> = {
  gelistet: "in der letzten Liste",
  fehlt: "nicht in der letzten Liste",
  ausserhalb: "absichtlich nicht in der Liste",
};

/** Eine Stelle zum Ansehen, als Blatt von rechts. */
export function PositionSheet({
  id,
  revision,
  paging,
  onClose,
  onEdit,
  onDeleted,
  onMessage,
}: {
  id: number;
  /** Zählt nach jedem Speichern hoch: Das Blatt liest dann neu. */
  revision: number;
  paging: SheetPaging;
  onClose: () => void;
  onEdit: (detail: PositionDetail) => void;
  onDeleted: (title: string) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const canEdit = useCanEditLicensing();
  const [detail, setDetail] = useState<PositionDetail | null>(null);
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const loaded = detail !== null;

  useEffect(() => {
    let active = true;
    fetchPosition(id).then(
      (next) => {
        if (active) {
          setDetail(next);
          setFailed(null);
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Stelle konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [id, revision]);
  // Beim Öffnen und Blättern auf die Überschrift, damit Vorleseprogramme den Wechsel melden
  useEffect(() => {
    if (loaded) {
      heading.current?.focus();
    }
  }, [loaded]);

  // Vor dem Bearbeiten neu lesen, damit niemand auf einem alten Stand weiterarbeitet
  const edit = () => {
    if (opening) {
      return;
    }
    setOpening(true);
    fetchPosition(id)
      .then(
        (next) => {
          setDetail(next);
          onEdit(next);
        },
        (problem: unknown) =>
          onMessage({
            kind: "alert",
            text: errorText(problem, "Die Stelle konnte nicht geladen werden."),
          }),
      )
      .finally(() => setOpening(false));
  };

  return (
    <DetailSheet
      label="Detail der Stelle"
      onClose={onClose}
      paging={paging}
      foot={
        canEdit && detail ? (
          <>
            <button
              type="button"
              className="button button-primary"
              aria-busy={opening}
              onClick={edit}
            >
              Stelle bearbeiten
            </button>
            <ConfirmButton
              className="button button-secondary button-danger detail-sheet-foot-end"
              confirm={{
                title: `Stelle ${detail.number} ${detail.title} löschen?`,
                text: "Die Stelle verschwindet aus dem ganzen Stellenplan, also auch aus dem IT-Bestand, samt Verlauf. Das geht nur, wenn nichts mehr an ihr hängt: keine Hardware, kein Arbeitsplatz, keine Ausgabe, kein Lizenzpaket und keine Zuständigkeit. In Entra ändert sich nichts.",
                action: "Löschen",
                danger: true,
              }}
              onConfirm={() =>
                deletePosition(detail.id).then(
                  () => onDeleted(detail.title),
                  (problem: unknown) =>
                    onMessage({
                      kind: "alert",
                      text: errorText(problem, "Die Stelle ließ sich nicht löschen."),
                    }),
                )
              }
            >
              Stelle löschen
            </ConfirmButton>
          </>
        ) : undefined
      }
    >
      <div className="lz-sheet">
        {failed && (
          <p role="alert" className="hint-box hint-bad">
            {failed}
          </p>
        )}
        {!detail && !failed && <Loading />}
        {detail && <PositionBody detail={detail} canEdit={canEdit} heading={heading} />}
      </div>
    </DetailSheet>
  );
}

function PositionBody({
  detail,
  canEdit,
  heading,
}: {
  detail: PositionDetail;
  canEdit: boolean;
  heading: RefObject<HTMLHeadingElement | null>;
}) {
  const person = personLabel(detail);
  const basis = detail.packages.filter((pack) => pack.kind === "basis");
  const extra = detail.packages.filter((pack) => pack.kind === "zusatz");
  const facts: [string, ReactNode][] = [
    ["Abteilung", detail.department_ref && <DeptTag department={detail.department_ref} />],
    ["Gruppe", detail.group_label],
    ["Beschäftigungsgruppe", detail.staff_group],
    ["Personalliste", LIST_STATUS_LABELS[detail.list_status ?? ""] ?? ""],
    ["Notiz", detail.note],
  ];
  const shown = facts.filter(([, value]) => value);
  const { hardware, workplaces } = detail.inventory;
  return (
    <>
      <header>
        <h2 ref={heading} tabIndex={-1}>
          {detail.title}
        </h2>
        <p className="small">
          {detail.number} ·{" "}
          <DeptTag department={detail.department_ref} none="ohne Abteilung" small />
        </p>
      </header>
      {detail.deviation_details.length > 0 && (
        <div className="hint-box hint-bad">
          <strong>Abgleich mit Entra</strong>
          <ul>
            {detail.deviation_details.map((text, index) => {
              const key = detail.deviation_keys[index];
              return (
                <li key={key ?? text}>
                  {text}
                  {canEdit && key && (
                    <>
                      {" "}
                      <Link to={`${LICENSING_DEVIATIONS_PATH}?auswahl=${encodeURIComponent(key)}`}>
                        Klären
                      </Link>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <section aria-labelledby="lz-stelle-person">
        <h3 id="lz-stelle-person">Person</h3>
        {person ? (
          <p>
            <PersonName oid={detail.person_oid} name={person} />
            <span className="fg-sub">
              {detail.person_oid ? detail.person_upn : "ohne Konto in Entra"}
            </span>
          </p>
        ) : (
          <p>
            <span className="pill pill-neutral">frei</span>
          </p>
        )}
      </section>
      <section aria-labelledby="lz-stelle-lizenzen">
        <h3 id="lz-stelle-lizenzen">Geplante Lizenzen</h3>
        <dl className="lz-lines">
          <dt>Basispaket</dt>
          <dd>{basis.map((pack) => pack.name).join(", ") || "keins"}</dd>
          <dt>Zusatzpakete</dt>
          <dd>{extra.map((pack) => pack.name).join(", ") || "keine"}</dd>
        </dl>
      </section>
      {shown.length > 0 && (
        <section aria-labelledby="lz-stelle-einordnung">
          <h3 id="lz-stelle-einordnung">Einordnung</h3>
          <dl className="lz-lines">
            {shown.map(([label, value]) => (
              <div key={label} className="lz-line">
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <section aria-labelledby="lz-stelle-bestand">
        <h3 id="lz-stelle-bestand">
          Im IT-Bestand <InfoTip term="stellenplan.gemeinsam" />
        </h3>
        <p>
          {workplaces === 1 ? "1 Arbeitsplatz" : `${workplaces} Arbeitsplätze`},{" "}
          {hardware === 1 ? "1 Gerät" : `${hardware} Geräte`}.{" "}
          <Link to={positionPath(detail.stelle_id)}>Stelle {detail.number} im IT-Bestand</Link>
        </p>
      </section>
      {detail.events.length > 0 && (
        <section aria-labelledby="lz-verlauf">
          <h3 id="lz-verlauf">Verlauf</h3>
          <ul className="lz-events">
            {detail.events.map((event, index) => (
              <li key={index}>
                <span className="small budget-muted">
                  {formatDateTime(event.at)}
                  {" · "}
                  {event.source === "bestand" ? "Stelle" : "Lizenzverwaltung"}
                  {event.user_name && (
                    <>
                      {" · "}
                      <PersonName name={event.user_name} />
                    </>
                  )}
                </span>
                <br />
                {event.text}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
