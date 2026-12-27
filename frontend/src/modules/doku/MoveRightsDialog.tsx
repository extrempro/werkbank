import { useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { ChoiceCards } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { useModal } from "../../components/nav/useModal";
import { PersonName } from "../../components/PersonName";
import { PAGE_ROLE_LABELS, type MovePreview, type RightChange } from "./api";

/** So viele Personen je Gruppe, der Rest auf Wunsch */
const SHOWN = 8;

const GROUPS: { title: string; has: (change: RightChange) => boolean; showRole?: boolean }[] = [
  { title: "Sehen die Seite neu", has: ({ before }) => before === "none", showRole: true },
  { title: "Sehen die Seite nicht mehr", has: ({ after }) => after === "none" },
  {
    title: "Dürfen neu bearbeiten",
    has: ({ before, after }) => before === "read" && after === "edit",
  },
  {
    title: "Dürfen nur noch lesen",
    has: ({ before, after }) => before === "edit" && after === "read",
  },
];

function People({ changes, showRole }: { changes: RightChange[]; showRole: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all ? changes : changes.slice(0, SHOWN);
  return (
    <>
      <ul className="doku-move-people">
        {shown.map((change) => (
          <li key={change.oid}>
            <PersonName oid={change.oid} name={change.name} link={false} />
            {showRole && <span className="small">{PAGE_ROLE_LABELS[change.after]}</span>}
          </li>
        ))}
      </ul>
      {shown.length < changes.length && (
        <button
          type="button"
          className="button button-ghost button-dense"
          onClick={() => setAll(true)}
        >
          Weitere {changes.length - shown.length} anzeigen
        </button>
      )}
    </>
  );
}

/**
 * Rückfrage vor dem Verschieben, nur wenn sich dabei Rechte von Personen ändern: wer die Seite neu
 * sieht oder nicht mehr, und ob die bisherigen Rechte bleiben sollen.
 */
export function MoveRightsDialog({
  title,
  where,
  preview,
  onClose,
  onMove,
}: {
  title: string;
  /** Neuer Platz, z. B. „Unter „Server“, am Ende“ */
  where: string;
  preview: MovePreview;
  onClose: () => void;
  onMove: (rights: "neu" | "behalten") => void;
}) {
  const box = useRef<HTMLFormElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [rights, setRights] = useState<"neu" | "behalten">("neu");
  useModal(box, true, onClose, cancel);
  const { subpages } = preview;
  const count = subpages === 1 ? "1 Unterseite" : `${subpages} Unterseiten`;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onMove(rights);
  };

  return createPortal(
    <div className="confirm-backdrop" onClick={onClose}>
      <form
        ref={box}
        className="confirm-dialog doku-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        onSubmit={submit}
      >
        <h2 id={titleId}>Am neuen Platz gelten andere Rechte</h2>
        <p>
          Neuer Platz für „{title}“{subpages > 0 && ` und ${count}`}: {where}.
        </p>
        <dl className="doku-move-changes">
          {GROUPS.map((group) => {
            const changes = preview.changes.filter(group.has);
            return (
              changes.length > 0 && (
                <div key={group.title}>
                  <dt>{group.title}</dt>
                  <dd>
                    <People changes={changes} showRole={group.showRole ?? false} />
                  </dd>
                </div>
              )
            );
          })}
        </dl>
        <ChoiceCards
          legend={
            <>
              Welche Rechte sollen gelten? <InfoTip term="doku.eigene-rechte" />
            </>
          }
          value={rights}
          onChange={setRights}
          options={[
            {
              value: "neu",
              label: "Rechte vom neuen Platz",
              hint: "Es ändert sich, was oben steht.",
            },
            {
              value: "behalten",
              label: "Bisherige Rechte behalten",
              hint: "Die Seite bekommt eigene Rechte (Schloss). Für niemanden ändert sich etwas.",
            },
          ]}
        />
        <div className="confirm-actions">
          <button ref={cancel} type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="button button-primary">
            Verschieben
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
