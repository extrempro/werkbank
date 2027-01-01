/**
 * Abgleich Personalliste (IT-Bestand und Lizenzverwaltung): den gemeinsamen Stellenplan mit der
 * Personalliste abgleichen. Personen mit Konto besetzen ihre Stelle, Personen ohne Konto stehen
 * als Name auf der Stelle, Zeilen ohne Namen sind freie Stellen. Schritte: Datei, Blätter, Kostenstellen, Vorschau mit Entscheidungen,
 * Ergebnis. Die Datei wird nicht gespeichert, gelöscht wird nichts.
 */
import { useEffect, useRef, useState } from "react";
import { errorText } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FileDrop } from "../../components/FileDrop";
import { FilterBar } from "../../components/FilterBar";
import { FormStep } from "../../components/FormStep";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import {
  INVENTORY_MERGE_PATH,
  INVENTORY_POSITIONS_PATH,
  LICENSING_MERGE_PATH,
} from "../../navigation";
import type { ColumnRole } from "../licensing/api";
import { ColumnTable, ImportSteps, NameLinks } from "../licensing/importParts";
import {
  deviceProblems,
  PersonDevices,
  toDeviceChoices,
  type DeviceChoices,
} from "./PersonDevices";
import { LeavingSoftware } from "./LeavingSoftware";
import { StaffImportExtras } from "./StaffImportExtras";
import {
  applyStaffImport,
  fetchCostCenters,
  leavingPlaces,
  previewStaffImport,
  readStaffList,
  type CostCenter,
  type CostCenters,
  type DepartmentAction,
  type DepartmentChoice,
  type ExtraAction,
  type MoveChoice,
  type PositionRef,
  type StaffAction,
  type StaffApplyResult,
  type StaffPlanIn,
  type StaffPreview,
  type StaffRow,
  type StaffSheet,
} from "./staffImportApi";

const PAGE = 200;

const STEPS = [
  { step: 1, label: "Datei" },
  { step: 2, label: "Blätter" },
  { step: 3, label: "Kostenstellen" },
  { step: 4, label: "Vorschau" },
  { step: 5, label: "Übernommen" },
];

export const STAFF_ACTION_LABELS: Record<StaffAction, string> = {
  anlegen: "Neue Stelle",
  besetzen: "Freie Stelle besetzen",
  unveraendert: "Unverändert",
  wechsel: "Wechsel",
  auswahl: "Person wählen",
  weglassen: "Weggelassen",
};

type Filter = "alle" | "offen" | StaffAction;

/** Entscheidung je Kostenstelle; „behalten“: gemerkte Zuordnung bleibt. */
type CenterChoice = { action: DepartmentAction | "behalten"; departmentId: number | null };

const key = (text: string) => text.trim().toLocaleLowerCase("de");

/** Satz für den Bestätigungsdialog: was mit Stellen passiert, die nicht in der Liste stehen. */
function extraText(extras: Record<number, ExtraAction>): string {
  const count = (action: ExtraAction) =>
    Object.values(extras).filter((value) => value === action).length;
  const parts = [
    count("frei") ? `bei ${count("frei")} die Person entfernt` : "",
    count("loeschen") ? `${count("loeschen")} gelöscht` : "",
    count("erwartet") ? `${count("erwartet")} als „nicht in der Liste erwartet“ markiert` : "",
  ].filter(Boolean);
  return parts.length
    ? `Von den Stellen, die nicht in der Liste stehen, werden ${parts.join(", ")}.`
    : "Stellen, die nicht in der Liste stehen, bleiben wie sie sind.";
}

function positionText(position: PositionRef): string {
  const devices =
    position.hardware > 0
      ? ` (${position.hardware} ${position.hardware === 1 ? "Gerät" : "Geräte"})`
      : "";
  return `${position.number} ${position.name}${position.department ? ` · ${position.department}` : ""}${devices}`;
}

function moveValue(row: StaffRow): string {
  if (!row.move) {
    return "";
  }
  return row.move === "anpassen" || row.move === "umsetzen"
    ? `${row.move}:${row.move_position_id ?? ""}`
    : row.move;
}

/** Stellen, die eine Person nach den Entscheidungen verlässt. */
function leavingRefs(
  check: StaffPreview | null,
  extras: Record<number, ExtraAction>,
): PositionRef[] {
  if (!check) {
    return [];
  }
  return [
    ...check.rows.filter(relocates).flatMap((row) => row.current),
    ...check.extra.filter((item) => extras[item.id] === "frei"),
  ];
}

function relocates(row: StaffRow): boolean {
  return row.action === "wechsel" && (row.move === "umsetzen" || row.move === "neu");
}

function isOpen(row: StaffRow): boolean {
  return (row.action === "wechsel" && row.move === null) || row.action === "auswahl";
}

export function StaffImportPage({
  area = "IT-Bestand",
}: {
  /** Modul-Label über der Überschrift: wo die Seite gerade geöffnet ist */
  area?: "IT-Bestand" | "Lizenzverwaltung";
}) {
  const [sheets, setSheets] = useState<StaffSheet[] | null>(null);
  const [include, setInclude] = useState<boolean[]>([]);
  const [roles, setRoles] = useState<ColumnRole[][]>([]);
  const [file, setFile] = useState<{ name: string; size: number } | null>(null);
  const [centers, setCenters] = useState<CostCenters | null>(null);
  const [centerChoices, setCenterChoices] = useState<Record<string, CenterChoice>>({});
  const [people, setPeople] = useState<Record<string, string | null>>({});
  const [moves, setMoves] = useState<Record<string, MoveChoice>>({});
  const [extras, setExtras] = useState<Record<number, ExtraAction>>({});
  const [deviceChoices, setDeviceChoices] = useState<DeviceChoices>({});
  const [check, setCheck] = useState<StaffPreview | null>(null);
  const [result, setResult] = useState<StaffApplyResult | null>(null);
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [filter, setFilter] = useState<Filter>("alle");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const stepsRef = useRef<HTMLDivElement>(null);
  const firstRender = useRef(true);

  // Neuer Schritt: nach oben zu den Schritten, Fokus auf den neuen Abschnitt
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const section = stepsRef.current?.parentElement?.querySelector<HTMLElement>(
      ".form-step, .lz-import-done",
    );
    stepsRef.current?.scrollIntoView?.({ block: "start" });
    if (section) {
      section.setAttribute("tabindex", "-1");
      section.focus({ preventScroll: true });
    }
  }, [step]);

  const fail = (problem: unknown, text: string) =>
    setMessage({ kind: "alert", text: errorText(problem, text) });

  const onPick = (picked: File) => {
    setBusy(true);
    setMessage(null);
    setCenters(null);
    setCheck(null);
    setResult(null);
    readStaffList(picked)
      .then((read) => {
        setFile({ name: picked.name, size: picked.size });
        setSheets(read.sheets);
        setInclude(read.sheets.map(() => true));
        setRoles(read.sheets.map((sheet) => sheet.columns.map((column) => column.role)));
        setPeople({});
        setMoves({});
        setExtras({});
        setDeviceChoices({});
        setStep(2);
      })
      .catch((problem: unknown) => fail(problem, "Die Datei ließ sich nicht lesen."))
      .finally(() => setBusy(false));
  };

  const plan = (
    choices: Record<string, CenterChoice> = centerChoices,
    chosen: Record<string, string | null> = people,
    decided: Record<string, MoveChoice> = moves,
  ): StaffPlanIn => ({
    sheets: (sheets ?? []).flatMap((sheet, index) =>
      include[index]
        ? [
            {
              name: sheet.name,
              roles: roles[index] ?? [],
              headers: sheet.columns.map((column) => column.header),
              rows: sheet.rows,
            },
          ]
        : [],
    ),
    departments: (centers?.cost_centers ?? []).flatMap((center): DepartmentChoice[] => {
      const choice = choices[key(center.cost_center)];
      if (!choice || choice.action === "behalten") {
        return [];
      }
      return [
        {
          cost_center: center.cost_center,
          action: choice.action,
          department_id: choice.action === "anlegen" ? null : choice.departmentId,
        },
      ];
    }),
    people: Object.entries(chosen).map(([rowId, oid]) => ({ row_id: rowId, oid })),
    moves: Object.values(decided),
    extras: Object.entries(extras).map(([id, action]) => ({ position_id: Number(id), action })),
    devices: toDeviceChoices(leavingPlaces(leavingRefs(check, extras)), deviceChoices),
  });

  const runCostCenters = () => {
    setBusy(true);
    setMessage(null);
    fetchCostCenters({ ...plan({}, {}, {}), departments: [] })
      .then((found) => {
        setCenters(found);
        const initial: Record<string, CenterChoice> = {};
        for (const center of found.cost_centers) {
          if (center.status === "neu") {
            initial[key(center.cost_center)] = center.suggestion
              ? {
                  action: center.suggestion.action,
                  departmentId: center.suggestion.department_id,
                }
              : { action: "anlegen", departmentId: null };
          } else if (center.status === "gemerkt") {
            initial[key(center.cost_center)] = { action: "behalten", departmentId: null };
          }
        }
        setCenterChoices(initial);
        setStep(3);
      })
      .catch((problem: unknown) => fail(problem, "Die Kostenstellen ließen sich nicht prüfen."))
      .finally(() => setBusy(false));
  };

  const runPreview = (
    chosen: Record<string, string | null> = people,
    decided: Record<string, MoveChoice> = moves,
    next = 4,
  ) => {
    setBusy(true);
    setMessage(null);
    previewStaffImport(plan(centerChoices, chosen, decided))
      .then((checked) => {
        setCheck(checked);
        if (next !== step) {
          setFilter("alle");
          setSearch("");
          setLimit(PAGE);
          setStep(next);
        }
      })
      .catch((problem: unknown) => fail(problem, "Der Abgleich ist fehlgeschlagen."))
      .finally(() => setBusy(false));
  };

  const choosePerson = (row: StaffRow, value: string) => {
    const next = { ...people };
    if (value === "") {
      delete next[row.id];
    } else {
      next[row.id] = value === "weglassen" ? null : value;
    }
    setPeople(next);
    runPreview(next, moves, 4);
  };

  const chooseMove = (row: StaffRow, value: string) => {
    const next = { ...moves };
    if (value === "") {
      delete next[row.id];
    } else {
      const [action, id] = value.split(":");
      next[row.id] = {
        row_id: row.id,
        action: action as MoveChoice["action"],
        position_id: id ? Number(id) : null,
      };
    }
    setMoves(next);
    runPreview(people, next, 4);
  };

  const apply = () =>
    applyStaffImport(plan()).then(
      (done) => {
        setResult(done);
        setStep(5);
        setMessage({
          kind: "status",
          text: `Abgleich übernommen: ${done.created} Stellen angelegt, ${done.filled} besetzt, ${done.adapted + done.moved} Wechsel.${done.duplicates > 0 ? ` ${done.duplicates} vermutlich doppelte Stellen zum Prüfen.` : ""}`,
        });
      },
      (problem: unknown) => fail(problem, "Der Abgleich ließ sich nicht übernehmen."),
    );

  const rows = check?.rows ?? [];
  const counts = check?.counts ?? {};
  const open = rows.filter(isOpen).length;
  const openMoves = counts.wechsel_offen ?? 0;
  const openDevices = deviceProblems(
    leavingPlaces(leavingRefs(check, extras)),
    deviceChoices,
  ).length;
  const needle = search.trim().toLocaleLowerCase("de");
  const shown = rows.filter(
    (row) =>
      (filter === "alle" || (filter === "offen" ? isOpen(row) : row.action === filter)) &&
      (needle === "" ||
        [row.title, row.name, row.cost_center, row.department, row.position?.number ?? ""].some(
          (text) => text.toLocaleLowerCase("de").includes(needle),
        )),
  );
  const renames = (check?.departments ?? []).filter((item) => item.action === "umbenennen");
  const created = (check?.departments ?? []).filter((item) => item.action === "anlegen");

  return (
    <div className="page page-wide fg-page lz-import-page">
      <header className="page-head fg-head">
        <div>
          <p className="module-label">{area}</p>
          <h1>
            Abgleich mit der Personalliste <InfoTip term="stellenplan.gemeinsam" />
          </h1>
          <p className="page-sub">
            Ein Abgleich für den gemeinsamen Stellenplan von IT-Bestand und Lizenzverwaltung.
            Personen ohne Konto in Entra stehen als Name auf ihrer Stelle, Zeilen ohne Namen werden
            freie Stellen. Die Datei wird nicht gespeichert, gelöscht wird nichts.
          </p>
        </div>
      </header>

      <div ref={stepsRef} className="lz-import-steps-wrap">
        <ImportSteps
          steps={STEPS}
          current={step}
          reached={check ? 4 : centers ? 3 : sheets ? 2 : 1}
          onGo={setStep}
        />
      </div>

      {step === 1 && (
        <FormStep number={1} title="Datei wählen">
          <div className="form-wide">
            <FileDrop
              label="Excel-Datei (.xlsx, bis 10 MB)"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={busy}
              file={file}
              detail={
                sheets
                  ? `${sheets.length} ${sheets.length === 1 ? "Blatt" : "Blätter"} gelesen`
                  : undefined
              }
              onFile={onPick}
            />
          </div>
          <p className="small form-wide">
            Die Personalliste mit Bezeichnung der Kostenstelle, Vorname, Vorsatzwort, Nachname und
            Beschäftigungsgruppe, dieselbe wie in der Lizenzverwaltung. Die erste Zeile mit mehreren
            Überschriften gilt als Kopfzeile.
          </p>
          {busy && <Loading text="Die Datei wird gelesen …" />}
          {sheets && !busy && (
            <div className="actions">
              <button type="button" className="button button-primary" onClick={() => setStep(2)}>
                Weiter zu den Blättern
              </button>
            </div>
          )}
        </FormStep>
      )}

      {step === 1 && <NameLinks onMessage={setMessage} />}

      {sheets && step === 2 && (
        <FormStep number={2} title="Blätter und Spalten zuordnen">
          {sheets.map((sheet, index) => (
            <section
              key={sheet.name}
              className="lz-import-sheet"
              aria-label={`Blatt ${sheet.name}`}
            >
              <div className="lz-import-sheet-head">
                <label className="check-label">
                  <input
                    type="checkbox"
                    className="check"
                    checked={include[index] ?? false}
                    onChange={(event) =>
                      setInclude((current) =>
                        current.map((value, position) =>
                          position === index ? event.target.checked : value,
                        ),
                      )
                    }
                  />
                  <span>
                    Blatt „{sheet.name}“ übernehmen ({sheet.rows.length} Zeilen)
                  </span>
                </label>
              </div>
              {include[index] && (
                <ColumnTable
                  sheet={sheet}
                  roles={roles[index] ?? []}
                  onChange={(next) =>
                    setRoles((current) =>
                      current.map((value, position) => (position === index ? next : value)),
                    )
                  }
                />
              )}
            </section>
          ))}
          <div className="actions lz-import-actions">
            <button type="button" className="button button-secondary" onClick={() => setStep(1)}>
              Zurück
            </button>
            <button
              type="button"
              className="button button-primary"
              disabled={busy || !include.some(Boolean)}
              onClick={runCostCenters}
            >
              {busy ? "Wird geprüft …" : "Weiter zu den Kostenstellen"}
            </button>
          </div>
        </FormStep>
      )}

      {centers && step === 3 && (
        <FormStep number={3} title="Kostenstellen den Abteilungen zuordnen">
          <p className="small form-wide">
            Jede Kostenstelle der Liste gehört zu einer Abteilung im IT-Bestand. Heißt eine
            Abteilung inzwischen anders, benenn sie um, damit niemand als Wechsel erscheint.{" "}
            <InfoTip term="bestand.kostenstelle" />
          </p>
          {centers.people_error && (
            <p className="hint-box hint-bad">
              {centers.people_error} Ohne Entra lässt sich nicht abgleichen.
            </p>
          )}
          <CenterTable
            centers={centers}
            choices={centerChoices}
            onChange={(name, choice) =>
              setCenterChoices((current) => ({ ...current, [key(name)]: choice }))
            }
          />
          <div className="actions lz-import-actions">
            <button type="button" className="button button-secondary" onClick={() => setStep(2)}>
              Zurück
            </button>
            <button
              type="button"
              className="button button-primary"
              disabled={
                busy ||
                Object.values(centerChoices).some(
                  (choice) =>
                    (choice.action === "umbenennen" || choice.action === "entspricht") &&
                    choice.departmentId === null,
                )
              }
              onClick={() => runPreview(people, moves, 4)}
            >
              {busy ? "Wird abgeglichen …" : "Weiter zur Vorschau"}
            </button>
          </div>
        </FormStep>
      )}

      {check && step === 4 && (
        <FormStep number={4} title="Vorschau und Entscheidungen">
          {check.people_error && (
            <p className="hint-box hint-bad">
              {check.people_error} Ohne Entra lässt sich nicht abgleichen.
            </p>
          )}
          <ul className="lz-import-summary">
            <li>
              <strong>{counts.anlegen ?? 0}</strong> neue Stellen,{" "}
              <strong>{counts.besetzen ?? 0}</strong> freie Stellen werden besetzt
            </li>
            <li>
              <strong>{counts.unveraendert ?? 0}</strong> unverändert
            </li>
            <li>
              <strong>{counts.wechsel ?? 0}</strong> Wechsel <InfoTip term="bestand.wechsel" />
              {openMoves > 0 && <span className="fg-sub">davon {openMoves} noch offen</span>}
            </li>
            {(counts.auswahl ?? 0) > 0 && (
              <li>
                <strong>{counts.auswahl}</strong> Personen nicht eindeutig: wähle das Konto oder
                „Keine davon“ (dann steht der Name ohne Konto auf der Stelle)
              </li>
            )}
            {(counts.weglassen ?? 0) > 0 && (
              <li>
                <strong>{counts.weglassen}</strong> Zeilen weggelassen (Person steht doppelt in der
                Liste)
              </li>
            )}
            {renames.map((item) => (
              <li key={`r-${item.cost_center}`}>
                Abteilung „{item.old_name}“ wird in „{item.name}“ umbenannt
              </li>
            ))}
            {created.length > 0 && (
              <li>Neue Abteilungen: {created.map((item) => `„${item.name}“`).join(", ")}</li>
            )}
          </ul>
          <FilterBar<Filter>
            search={{
              label: "Suchen",
              value: search,
              placeholder: "Name, Stelle, Kostenstelle",
              onChange: (value) => {
                setSearch(value);
                setLimit(PAGE);
              },
            }}
            status={{
              label: "Ergebnis",
              value: filter,
              onChange: (value) => {
                setFilter(value);
                setLimit(PAGE);
              },
              options: [
                { value: "alle", label: "Alle", count: rows.length },
                { value: "offen", label: "Zu entscheiden", count: open },
                ...(Object.keys(STAFF_ACTION_LABELS) as StaffAction[])
                  .filter((action) => counts[action])
                  .map((action) => ({
                    value: action,
                    label: STAFF_ACTION_LABELS[action],
                    count: counts[action] ?? 0,
                  })),
              ],
            }}
            statusSelect
            onReset={
              filter !== "alle" || search
                ? () => {
                    setFilter("alle");
                    setSearch("");
                  }
                : undefined
            }
          />
          <p className="small fg-count" role="status">
            {shown.length === rows.length ? rows.length : `${shown.length} von ${rows.length}`}{" "}
            Zeilen der Liste
          </p>
          {shown.length === 0 ? (
            <p className="empty">Keine Zeile passt zu Suche und Filter.</p>
          ) : (
            <div
              className="table-wrap card-wrap table-sticky"
              role="region"
              aria-label="Zeilen der Personalliste"
              tabIndex={0}
            >
              <table className="table-cards fg-table" aria-label="Zeilen der Personalliste">
                <thead>
                  <tr>
                    <th scope="col">Stelle</th>
                    <th scope="col">Person</th>
                    <th scope="col">Ergebnis</th>
                    <th scope="col">Entscheidung</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.slice(0, limit).map((row) => (
                    <StaffPreviewRow
                      key={row.id}
                      row={row}
                      busy={busy}
                      onPerson={(value) => choosePerson(row, value)}
                      onMove={(value) => chooseMove(row, value)}
                      devices={deviceChoices}
                      onDevices={setDeviceChoices}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {shown.length > limit && (
            <p className="detail-body">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setLimit(limit + PAGE)}
              >
                Weitere {Math.min(PAGE, shown.length - limit)} anzeigen
              </button>
            </p>
          )}
          <StaffImportExtras
            extra={check.extra}
            expected={check.expected}
            reviewsOpen={check.reviews_open}
            mergePath={area === "Lizenzverwaltung" ? LICENSING_MERGE_PATH : INVENTORY_MERGE_PATH}
            choices={extras}
            busy={busy}
            onChange={setExtras}
            deviceChoices={deviceChoices}
            onDevices={setDeviceChoices}
          />
          <LeavingSoftware
            source={{
              area: "bestand",
              ids: [...new Set(leavingRefs(check, extras).map((ref) => ref.id))],
            }}
          />
          {openMoves > 0 && (
            <p className="hint-box hint-warn">
              Noch {openMoves} Wechsel offen. Entscheide bei jedem, was passieren soll; erst dann
              lässt sich der Abgleich übernehmen.
            </p>
          )}
          {openDevices > 0 && (
            <p className="hint-box hint-warn">
              Noch {openDevices} {openDevices === 1 ? "Gerät" : "Geräte"} offen: Wähle bei jedem, ob
              es zurückkommt, an der Stelle bleibt oder mitgeht.
            </p>
          )}
          <div className="actions lz-import-actions">
            <button type="button" className="button button-secondary" onClick={() => setStep(3)}>
              Zurück
            </button>
            <ConfirmButton
              className="button button-primary"
              disabled={busy || openMoves > 0 || openDevices > 0 || Boolean(check.people_error)}
              confirm={{
                title: "Abgleich übernehmen?",
                text: [
                  `${counts.anlegen ?? 0} Stellen werden angelegt, ${counts.besetzen ?? 0} freie besetzt, ${counts.wechsel ?? 0} Wechsel wie entschieden.`,
                  ...renames.map(
                    (item) =>
                      `Die Abteilung „${item.old_name}“ heißt danach überall im IT-Bestand „${item.name}“.`,
                  ),
                  (counts.auswahl ?? 0) > 0
                    ? `${counts.auswahl} nicht eindeutige Zeilen werden weggelassen.`
                    : "",
                  extraText(extras),
                  "Geräte gehen den Weg, den du gewählt hast; alle anderen bleiben an ihren Stellen.",
                ]
                  .filter(Boolean)
                  .join(" "),
                action: "Übernehmen",
              }}
              onConfirm={apply}
            >
              Abgleich übernehmen
            </ConfirmButton>
          </div>
        </FormStep>
      )}

      {result && step === 5 && (
        <section className="panel lz-import-done" aria-labelledby="bs-import-done-title">
          <h2 id="bs-import-done-title">Abgleich übernommen</h2>
          <p>
            {result.created} Stellen angelegt, {result.filled} freie besetzt, {result.adapted}{" "}
            angepasst, {result.moved} umgesetzt, {result.unchanged} unverändert, {result.skipped}{" "}
            Zeilen weggelassen.
            {result.departments_renamed + result.departments_created > 0 &&
              ` Abteilungen: ${result.departments_renamed} umbenannt, ${result.departments_created} neu.`}
          </p>
          {result.freed + result.deleted + result.marked > 0 && (
            <p>
              Nicht in der Liste: bei {result.freed} Stellen die Person entfernt, {result.deleted}{" "}
              gelöscht, {result.marked} als „nicht in der Liste erwartet“ markiert.
            </p>
          )}
          {result.duplicates > 0 && (
            <p className="hint-box">
              {result.duplicates}{" "}
              {result.duplicates === 1
                ? "vermutlich doppelte Stelle steht"
                : "vermutlich doppelte Stellen stehen"}{" "}
              unter{" "}
              <Link to={area === "Lizenzverwaltung" ? LICENSING_MERGE_PATH : INVENTORY_MERGE_PATH}>
                Zusammenführung prüfen
              </Link>
              .
            </p>
          )}
          {result.devices_back + result.devices_kept + result.devices_moved > 0 && (
            <p>
              Geräte an verlassenen Stellen: {result.devices_back} in einer Rückgabe,{" "}
              {result.devices_kept} geblieben, {result.devices_moved} mitgegangen.
            </p>
          )}
          <div className="actions">
            <Link to={INVENTORY_POSITIONS_PATH} className="button button-primary">
              Zu den Stellen
            </Link>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                setSheets(null);
                setCenters(null);
                setCheck(null);
                setResult(null);
                setFile(null);
                setPeople({});
                setMoves({});
                setExtras({});
                setDeviceChoices({});
                setStep(1);
              }}
            >
              Weitere Liste abgleichen
            </button>
          </div>
        </section>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}

function CenterTable({
  centers,
  choices,
  onChange,
}: {
  centers: CostCenters;
  choices: Record<string, CenterChoice>;
  onChange: (name: string, choice: CenterChoice) => void;
}) {
  return (
    <div
      className="table-wrap card-wrap table-sticky"
      role="region"
      aria-label="Kostenstellen der Liste"
      tabIndex={0}
    >
      <table className="table-cards fg-table" aria-label="Kostenstellen der Liste">
        <thead>
          <tr>
            <th scope="col">Kostenstelle</th>
            <th scope="col">Im IT-Bestand</th>
            <th scope="col">Entscheidung</th>
          </tr>
        </thead>
        <tbody>
          {centers.cost_centers.map((center) => (
            <CenterRow
              key={center.cost_center}
              center={center}
              departments={centers.departments}
              choice={choices[key(center.cost_center)]}
              onChange={(choice) => onChange(center.cost_center, choice)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CenterRow({
  center,
  departments,
  choice,
  onChange,
}: {
  center: CostCenter;
  departments: CostCenters["departments"];
  choice: CenterChoice | undefined;
  onChange: (choice: CenterChoice) => void;
}) {
  const name = center.cost_center;
  const needsDepartment = choice?.action === "umbenennen" || choice?.action === "entspricht";
  return (
    <tr>
      <th scope="row">
        {name}
        <span className="fg-sub">
          {center.rows} {center.rows === 1 ? "Zeile" : "Zeilen"}
        </span>
      </th>
      <td data-label="Im IT-Bestand">
        {center.status === "passt" && (
          <>
            <span className="pill pill-ok">passt</span> {center.department_name}
          </>
        )}
        {center.status === "gemerkt" && (
          <>
            <span className="pill pill-ok">gemerkt</span> entspricht „{center.department_name}“
          </>
        )}
        {center.status === "neu" &&
          (center.suggestion?.total === 0 ? (
            <span>
              „{center.suggestion.department_name}“ beginnt genauso. Namen von Abteilungen haben
              höchstens 80 Zeichen.
            </span>
          ) : center.suggestion ? (
            <span>
              {center.suggestion.count === center.suggestion.total
                ? "Alle"
                : center.suggestion.count}{" "}
              {center.suggestion.count === center.suggestion.total
                ? center.suggestion.total
                : `von ${center.suggestion.total}`}{" "}
              Personen sind heute in „{center.suggestion.department_name}“.
            </span>
          ) : (
            <span>Keine Abteilung mit diesem Namen.</span>
          ))}
      </td>
      <td data-label="Entscheidung">
        {center.status === "passt" ? (
          "–"
        ) : (
          <div className="bs-center-choice">
            <select
              className="field-control"
              aria-label={`Entscheidung für ${name}`}
              value={choice?.action ?? "anlegen"}
              onChange={(event) => {
                const action = event.target.value as CenterChoice["action"];
                onChange({
                  action,
                  departmentId:
                    action === "umbenennen" || action === "entspricht"
                      ? (choice?.departmentId ??
                        center.suggestion?.department_id ??
                        center.department_id)
                      : null,
                });
              }}
            >
              {center.status === "gemerkt" && (
                <option value="behalten">So lassen (entspricht „{center.department_name}“)</option>
              )}
              <option value="umbenennen">Abteilung umbenennen in „{name}“</option>
              <option value="entspricht">Entspricht einer Abteilung</option>
              <option value="anlegen">Neue Abteilung „{name}“ anlegen</option>
            </select>
            {needsDepartment && (
              <select
                className="field-control"
                aria-label={`Abteilung für ${name}`}
                value={choice?.departmentId ?? ""}
                onChange={(event) =>
                  onChange({
                    action: choice?.action ?? "entspricht",
                    departmentId: event.target.value ? Number(event.target.value) : null,
                  })
                }
              >
                <option value="">Abteilung wählen</option>
                {departments.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name} ({dept.positions} {dept.positions === 1 ? "Stelle" : "Stellen"})
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </td>
    </tr>
  );
}

function StaffPreviewRow({
  row,
  busy,
  onPerson,
  onMove,
  devices,
  onDevices,
}: {
  row: StaffRow;
  busy: boolean;
  onPerson: (value: string) => void;
  onMove: (value: string) => void;
  devices: DeviceChoices;
  onDevices: (next: DeviceChoices) => void;
}) {
  const who = row.name || "unbesetzt";
  return (
    <tr className={isOpen(row) ? "bs-row-open" : undefined}>
      <th scope="row">
        {row.position ? `${row.position.number} ${row.position.name}` : row.title}
        <span className="fg-sub">
          {row.department || "ohne Abteilung"}
          {row.department_new && " (neu)"}
          {` · Zeile ${row.line}`}
        </span>
      </th>
      <td data-label="Person">
        {row.person ? (
          <PersonName oid={row.person.oid} name={row.person.name} />
        ) : row.no_account && !row.text ? (
          "frei"
        ) : (
          who
        )}
        {row.no_account && row.text && <span className="fg-sub">ohne Konto in Entra</span>}
        {row.person?.reason && <span className="fg-sub">{row.person.reason}</span>}
        {row.person && row.name && row.person.name !== row.name && (
          <span className="fg-sub">in der Liste: {row.name}</span>
        )}
      </td>
      <td data-label="Ergebnis">
        {STAFF_ACTION_LABELS[row.action]}
        {row.note && <span className="fg-sub">{row.note}</span>}
        {row.hints.map((text) => (
          <span key={text} className="fg-sub">
            {text}
          </span>
        ))}
        {row.action === "wechsel" &&
          row.current.map((position) => (
            <span key={position.id} className="fg-sub">
              Heute: {positionText(position)}
            </span>
          ))}
      </td>
      <td data-label="Entscheidung">
        {row.action === "auswahl" || (row.chosen && row.candidates.length > 0) ? (
          <select
            className="field-control"
            aria-label={`Konto für ${who}`}
            value={
              row.chosen && row.person
                ? row.person.oid
                : row.action === "auswahl"
                  ? ""
                  : "weglassen"
            }
            disabled={busy}
            onChange={(event) => onPerson(event.target.value)}
          >
            <option value="">bitte wählen</option>
            {row.candidates.map((candidate) => (
              <option key={candidate.oid} value={candidate.oid}>
                {[candidate.name, candidate.upn, candidate.reason].filter(Boolean).join(" · ")}
              </option>
            ))}
            <option value="weglassen">Keine davon: Name ohne Konto</option>
          </select>
        ) : row.action === "wechsel" ? (
          <select
            className="field-control"
            aria-label={`Wechsel für ${who}`}
            value={moveValue(row)}
            disabled={busy}
            onChange={(event) => onMove(event.target.value)}
          >
            <option value="">bitte entscheiden</option>
            {row.current.map((position) => (
              <option key={`a-${position.id}`} value={`anpassen:${position.id}`}>
                {position.number} anpassen: Abteilung wird „{row.department}“
              </option>
            ))}
            {row.free.map((position) => (
              <option key={`u-${position.id}`} value={`umsetzen:${position.id}`}>
                Auf freie Stelle {position.number} {position.name} umsetzen
              </option>
            ))}
            <option value="neu">Neue Stelle „{row.title}“ anlegen und umsetzen</option>
            <option value="lassen">So lassen</option>
          </select>
        ) : (
          "–"
        )}
        {relocates(row) && (
          <PersonDevices
            places={leavingPlaces(row.current)}
            choices={devices}
            onChange={onDevices}
            moving
            disabled={busy}
          />
        )}
      </td>
    </tr>
  );
}
