import { DeptTag } from "../../components/DeptTag";
import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { INVENTORY_ISSUES_PATH, LICENSING_POSITIONS_PATH } from "../../navigation";
import { workplacePath } from "./api";
import {
  declineReported,
  fetchReported,
  type Entry,
  type EntryTask,
  type ReportedPerson,
} from "./entriesApi";
import { processPath } from "./ticketLinks";

/* Eintritte: was aus Ausgabe, Lizenzverwaltung, Software und Personalliste dazugehört. */

const ISSUE_STATES: Record<string, string> = {
  vorbereitung: "in Vorbereitung",
  bereit: "bereit zur Abholung",
  uebergeben: "übergeben",
};

/** Adresse zum Anlegen einer Ausgabe mit der Person; null, solange nichts anzulegen ist. */
export function newIssuePath(
  task: EntryTask,
  entry: Entry,
  roles: readonly string[],
): string | null {
  const open = task.kind === "geraete" && task.done_at === null && entry.issues.length === 0;
  return open && entry.person_upn && roles.includes("Bestand.Editor")
    ? `${INVENTORY_ISSUES_PATH}/neu?${new URLSearchParams({ melder: entry.person_upn }).toString()}`
    : null;
}

/** Ausgaben an die Person mit ihrem Stand. */
function DeviceLinks({ entry }: { entry: Entry }) {
  return entry.issues.map((issue) => (
    <p key={issue.id} className="small">
      <Link to={processPath("ausgabe", issue.id)} className="mono">
        {issue.number}
      </Link>{" "}
      {ISSUE_STATES[issue.state] ?? issue.state}
    </p>
  ));
}

/** Welche Gruppe in Entra es ist, und ob die Lizenzen reichen. */
function PackageLinks({ entry }: { entry: Entry }) {
  const license = entry.position?.license_id;
  if (entry.packages === null) {
    return null;
  }
  if (entry.packages.length === 0) {
    return (
      <p className="small">
        Für diese Stelle ist noch kein Paket geplant.{" "}
        {license && <Link to={`${LICENSING_POSITIONS_PATH}?auswahl=${license}`}>Paket planen</Link>}
      </p>
    );
  }
  return (
    <ul className="exit-list">
      {entry.packages.map((row) => (
        <li key={row.name}>
          {row.name}
          <span className="fg-sub">Gruppe: {row.group || "ohne Namen"}</span>
          {row.shortage && <span className="fg-sub entry-late">{row.shortage}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Arbeitsplätze der Stelle, auch nach dem Erledigen */
export function WorkplaceLinks({ task }: { task: EntryTask }) {
  return task.workplaces?.map((place) => (
    <p key={place.id} className="small">
      Arbeitsplatz{" "}
      <Link to={workplacePath(place.id)} className="mono">
        {place.number}
      </Link>
      {place.room && `, ${place.room}`}
    </p>
  ));
}

/** Was an einer offenen Aufgabe weiterhilft: Verweise, Gruppen, Stand. */
export function TaskLinks({ task, entry }: { task: EntryTask; entry: Entry }) {
  if (task.kind === "geraete") {
    return <DeviceLinks entry={entry} />;
  }
  if (task.kind === "lizenz") {
    return <PackageLinks entry={entry} />;
  }
  if (task.can_add_workplace) {
    return <p className="small">Mit „Arbeitsplatz anlegen“ ist die Stelle schon gewählt.</p>;
  }
  if (task.groups.length > 0 && !task.waiting) {
    return (
      <p className="small">
        Die Nutzerliste folgt Entra: Nimm die Person dort in {groupText(task.groups)} auf. Die
        Werkbank hakt das nach dem nächsten Abgleich ab.
      </p>
    );
  }
  return null;
}

function groupText(groups: readonly string[]): string {
  const names = groups.map((name) => `„${name}“`).join(" oder ");
  return groups.length === 1 ? `die Gruppe ${names}` : `eine der Gruppen ${names}`;
}

/** So viele Namen stehen ohne Aufklappen da. */
const SHOWN = 5;

/** Neue Namen aus der Personalliste: gleich einen Eintritt anlegen oder ablehnen. */
export function ReportedPeople({
  onStart,
  onFail,
}: {
  onStart: (positionId: number) => void;
  onFail: (text: string) => void;
}) {
  const [rows, setRows] = useState<ReportedPerson[]>([]);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let active = true;
    fetchReported().then(
      // Nur ein Hinweis: Ohne Antwort bleibt die Seite wie sonst
      (result) => active && setRows(Array.isArray(result) ? result : []),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);
  if (rows.length === 0) {
    return null;
  }
  const decline = (row: ReportedPerson) =>
    declineReported(row.position_id).then(setRows, (problem: unknown) =>
      onFail(errorText(problem, "Das hat nicht geklappt.")),
    );
  return (
    <section className="panel" aria-labelledby="neu-gemeldet">
      <div className="panel-head">
        <h2 id="neu-gemeldet">
          Neu in der Personalliste, noch ohne Eintritt{" "}
          <InfoTip term="bestand.eintritt-personalliste" />
        </h2>
        <span className="pill pill-todo">{rows.length}</span>
      </div>
      <div className="detail-body">
        <ul className="exit-list">
          {(all ? rows : rows.slice(0, SHOWN)).map((row) => (
            <li key={row.position_id} className="exit-device">
              <span>
                {row.name}
                <span className="fg-sub">
                  <span className="dept-line">
                    {row.number} {row.title}
                    {row.department_ref && <DeptTag department={row.department_ref} small />}
                  </span>
                </span>
              </span>
              <span className="actions">
                <button
                  type="button"
                  className="button button-primary button-dense"
                  aria-label={`Eintritt anlegen: ${row.name}`}
                  onClick={() => onStart(row.position_id)}
                >
                  Eintritt anlegen
                </button>
                <ConfirmButton
                  className="button button-secondary button-dense"
                  aria-label={`Nicht nötig: ${row.name}`}
                  confirm={{
                    title: "Kein Eintritt nötig?",
                    text: `${row.name} steht danach nicht mehr in dieser Liste. Einen Eintritt kannst du trotzdem jederzeit anlegen.`,
                    action: "Nicht nötig",
                  }}
                  onConfirm={() => decline(row)}
                >
                  Nicht nötig
                </ConfirmButton>
              </span>
            </li>
          ))}
        </ul>
        {!all && rows.length > SHOWN && (
          <button
            type="button"
            className="button button-secondary button-dense"
            onClick={() => setAll(true)}
          >
            Alle {rows.length} zeigen
          </button>
        )}
      </div>
    </section>
  );
}
