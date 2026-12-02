import { useEffect, useRef, useState } from "react";
import { errorText } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { FileDrop } from "../../components/FileDrop";
import { FilterBar } from "../../components/FilterBar";
import { FormStep } from "../../components/FormStep";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { LICENSING_PACKAGES_PATH, LICENSING_POSITIONS_PATH } from "../../navigation";
import {
  applyImport,
  checkImport,
  fetchOrgs,
  fetchPackages,
  readImportFile,
  type ColumnRole,
  type ImportAction,
  type ImportApplyResult,
  type ImportCheck,
  type ImportCheckRow,
  type ImportPackageMap,
  type ImportSheet,
  type MatchCategory,
  type Org,
  type Package,
} from "./api";
import { LicensingHead } from "./shared";

const PAGE = 200;

export const ROLE_LABELS: Record<ColumnRole, string> = {
  title: "Stelle",
  staff_group: "Beschäftigungsgruppe",
  cost_center: "Kostenstelle",
  department: "Abteilung",
  group_label: "Gruppe (Text)",
  group_mark: "Gruppe (Kreuz in der Spalte)",
  name: "Name der Person",
  license: "Lizenz (Text)",
  license_mark: "Lizenz (Kreuz in der Spalte)",
  ignore: "nicht übernehmen",
};

export const MATCH_LABELS: Record<MatchCategory, string> = {
  eindeutig: "Eindeutig",
  mehrdeutig: "Mehrdeutig",
  aehnlich: "Ähnlich",
  deaktiviert: "Konto deaktiviert",
  nicht_gefunden: "Nicht gefunden",
  ohne_namen: "Ohne Namen",
};

const FLAG_LABELS: Record<string, string> = {
  doppelt: "Person mehrmals in der Datei",
  gleich: "gleiche Zeile schon weiter oben",
  schon_auf_stelle: "Person steht schon auf einer anderen Stelle",
  mehrere_basis: "Mehrere Basispakete in der Zeile: nur das erste übernommen",
};

interface SheetChoice {
  include: boolean;
  /** Vorhandene Organisation; null: noch nicht gewählt (Pflicht) */
  orgId: number | null;
  /** Paket für Zeilen ohne eigenen Lizenzwert; null: keine Lizenz */
  packageId: number | null;
  roles: ColumnRole[];
}

/** Entscheidung je Zeile: wer auf die Stelle kommt und was passiert. */
interface RowChoice {
  /** Objekt-ID, „text“ (Name als Text) oder „keine“ (frei) */
  person: string;
  action: ImportAction;
}

function defaultChoice(row: ImportCheckRow, picked?: string): RowChoice {
  return {
    person:
      picked ??
      (row.match === "eindeutig" && row.person ? row.person.oid : row.name ? "text" : "keine"),
    action: row.action,
  };
}

/** Von Hand gewählte Personen für den Server: Objekt-ID oder leer (Text oder frei). */
function personsIn(picked: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(picked).map(([id, value]) => [
      id,
      value === "text" || value === "keine" ? "" : value,
    ]),
  );
}

type Filter = "alle" | MatchCategory | "hinweise";

type Step = 1 | 2 | 3 | 4;

const STEPS: { step: Step; label: string }[] = [
  { step: 1, label: "Datei" },
  { step: 2, label: "Blätter zuordnen" },
  { step: 3, label: "Prüfen" },
  { step: 4, label: "Übernommen" },
];

/** Schritte oben: erledigte lassen sich wieder öffnen, der aktuelle ist markiert. */
function ImportSteps({
  current,
  reached,
  onGo,
}: {
  current: Step;
  reached: Step;
  onGo: (step: Step) => void;
}) {
  return (
    <ol className="lz-import-steps" aria-label="Schritte des Imports">
      {STEPS.map(({ step, label }) => {
        const done = step < current;
        const text = `${step} ${label}`;
        return (
          <li
            key={step}
            className={step === current ? "is-current" : done ? "is-done" : undefined}
            aria-current={step === current ? "step" : undefined}
          >
            {done && step <= reached && current !== 4 ? (
              <button type="button" className="button-link" onClick={() => onGo(step)}>
                <span aria-hidden="true">✓ </span>
                {text}
              </button>
            ) : (
              <span>
                {done && <span aria-hidden="true">✓ </span>}
                {text}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** M365 › Lizenzverwaltung › Import: Stellen aus der bisherigen Excel-Liste übernehmen. */
export function ImportPage() {
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [packages, setPackages] = useState<Package[]>([]);
  const [sheets, setSheets] = useState<ImportSheet[] | null>(null);
  const [choices, setChoices] = useState<SheetChoice[]>([]);
  const [check, setCheck] = useState<ImportCheck | null>(null);
  const [packageMap, setPackageMap] = useState<ImportPackageMap>({});
  const [mode, setMode] = useState<"neu" | "aktualisieren">("neu");
  const [rowChoices, setRowChoices] = useState<Record<string, RowChoice>>({});
  // Von Hand gewählte Personen je Zeile; die Prüfung rechnet Zuordnung und Vorschlag damit neu
  const [personMap, setPersonMap] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<Filter>("alle");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ImportApplyResult | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [step, setStep] = useState<Step>(1);
  const [file, setFile] = useState<{ name: string; size: number } | null>(null);
  const [openSheets, setOpenSheets] = useState<ReadonlySet<number>>(new Set([0]));
  const stepsRef = useRef<HTMLDivElement>(null);
  const firstRender = useRef(true);

  // Neuer Schritt: nach oben zu den Schritten, damit der neue Abschnitt sichtbar ist
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    // Fokus auf den neuen Abschnitt, damit Tastatur und Screenreader dort weitermachen
    const section = stepsRef.current?.parentElement?.querySelector<HTMLElement>(
      ".form-step, .lz-import-done",
    );
    stepsRef.current?.scrollIntoView?.({ block: "start" });
    if (section) {
      section.setAttribute("tabindex", "-1");
      section.focus({ preventScroll: true });
    }
  }, [step]);

  useEffect(() => {
    Promise.all([fetchOrgs(), fetchPackages()]).then(
      ([orgList, packs]) => {
        setOrgs(orgList);
        setPackages(packs);
      },
      () =>
        setMessage({ kind: "alert", text: "Organisationen und Pakete ließen sich nicht laden." }),
    );
  }, []);

  const fail = (problem: unknown, text: string) =>
    setMessage({ kind: "alert", text: errorText(problem, text) });

  const onPick = (picked: File) => {
    setBusy(true);
    setMessage(null);
    setCheck(null);
    setResult(null);
    readImportFile(picked)
      .then((read) => {
        setFile({ name: picked.name, size: picked.size });
        setSheets(read.sheets);
        setOpenSheets(new Set([0]));
        setStep(2);
        setChoices(
          read.sheets.map((sheet) => ({
            include: true,
            orgId: sheet.org_id,
            packageId: null,
            roles: sheet.columns.map((column) => column.role),
          })),
        );
      })
      .catch((problem: unknown) => fail(problem, "Die Datei ließ sich nicht lesen."))
      .finally(() => setBusy(false));
  };

  const included = (sheets ?? []).filter((_, index) => choices[index]?.include);
  // Jedes übernommene Blatt braucht eine vorhandene Organisation
  const missingOrg = (sheets ?? []).filter(
    (_, index) => choices[index]?.include && choices[index]?.orgId === null,
  );
  const sheetsIn = () =>
    (sheets ?? []).flatMap((sheet, index) => {
      const choice = choices[index];
      return choice?.include && choice.orgId !== null
        ? [
            {
              name: sheet.name,
              org_id: choice.orgId,
              default_package_id: choice.packageId,
              roles: choice.roles,
              headers: sheet.columns.map((column) => column.header),
              rows: sheet.rows,
            },
          ]
        : [];
    });

  const runCheck = (
    nextMap = packageMap,
    nextMode = mode,
    next = false,
    nextPersons = next ? {} : personMap,
  ) => {
    setBusy(true);
    setMessage(null);
    const before = check;
    checkImport({
      sheets: sheetsIn(),
      packages: nextMap,
      mode: nextMode,
      persons: personsIn(nextPersons),
    })
      .then((checked) => {
        setCheck(checked);
        if (next) {
          setStep(3);
        }
        setPackageMap(checked.packages);
        setPersonMap(nextPersons);
        // Von Hand geänderte Aktionen bleiben, solange sie zur Zeile noch passen
        const oldRows = new Map((before?.rows ?? []).map((row) => [row.id, row]));
        setRowChoices((current) =>
          Object.fromEntries(
            checked.rows.map((row) => {
              const fresh = defaultChoice(row, nextPersons[row.id]);
              const old = oldRows.get(row.id);
              const mine = current[row.id];
              const valid =
                mine !== undefined &&
                (mine.action === "weglassen" ||
                  (mine.action === "anlegen") === (row.existing_id === null));
              const changedByHand = !next && old && mine && mine.action !== old.action;
              return [row.id, changedByHand && valid ? { ...fresh, action: mine.action } : fresh];
            }),
          ),
        );
        setLimit(PAGE);
      })
      .catch((problem: unknown) => fail(problem, "Die Prüfung ist fehlgeschlagen."))
      .finally(() => setBusy(false));
  };

  const setSheet = (index: number, change: Partial<SheetChoice>) =>
    setChoices((current) =>
      current.map((choice, position) => (position === index ? { ...choice, ...change } : choice)),
    );
  const setRow = (id: string, change: Partial<RowChoice>) =>
    setRowChoices((current) => {
      const before = current[id];
      return before ? { ...current, [id]: { ...before, ...change } } : current;
    });

  const rows = check?.rows ?? [];
  const needle = search.trim().toLocaleLowerCase("de");
  const shown = rows.filter(
    (row) =>
      (filter === "alle" ||
        (filter === "hinweise"
          ? row.flags.length > 0 || row.changes.length > 0
          : row.match === filter)) &&
      (needle === "" ||
        [row.title, row.name, row.cost_center, row.department, row.sheet].some((text) =>
          text.toLocaleLowerCase("de").includes(needle),
        )),
  );
  const decided = rows.map((row) => ({ row, choice: rowChoices[row.id] ?? defaultChoice(row) }));
  const toCreate = decided.filter((item) => item.choice.action === "anlegen").length;
  const toUpdate = decided.filter((item) => item.choice.action === "aktualisieren").length;
  const toSkip = decided.length - toCreate - toUpdate;

  const apply = () => {
    const sheetsOut = (sheets ?? []).flatMap((sheet, index) => {
      const choice = choices[index];
      return choice?.include && choice.orgId !== null
        ? [{ name: sheet.name, org_id: choice.orgId }]
        : [];
    });
    const rowsOut = decided.map(({ row, choice }) => {
      const candidate = [row.person, ...row.candidates].find((item) => item?.oid === choice.person);
      return {
        sheet: row.sheet,
        action: choice.action,
        existing_id: row.existing_id,
        title: row.title,
        staff_group: row.staff_group,
        cost_center: row.cost_center,
        department: row.department,
        group_label: row.group_label,
        person: candidate ? { oid: candidate.oid, name: candidate.name, upn: candidate.upn } : null,
        person_text: !candidate && choice.person === "text" ? row.name : "",
        package_ids: row.package_ids,
      };
    });
    return applyImport({ sheets: sheetsOut, rows: rowsOut }).then(
      (done) => {
        setResult(done);
        setStep(4);
        setMessage({
          kind: "status",
          text: `Übernommen: ${done.created} angelegt, ${done.updated} aktualisiert, ${done.skipped} weggelassen.`,
        });
      },
      (problem: unknown) => fail(problem, "Der Import ließ sich nicht übernehmen."),
    );
  };

  const counts = check?.counts ?? {};
  const hinted = rows.filter((row) => row.flags.length > 0 || row.changes.length > 0).length;

  return (
    <div className="page page-wide fg-page lz-import-page">
      <LicensingHead
        title="Import"
        sub="Stellen aus der bisherigen Excel-Liste übernehmen. Die Datei wird nicht gespeichert; Personen werden über Vor- und Nachname in Entra gesucht."
      />

      <div ref={stepsRef} className="lz-import-steps-wrap">
        <ImportSteps
          current={step}
          reached={check ? 3 : sheets ? 2 : 1}
          onGo={(target) => setStep(target)}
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
            Jedes Blatt wird eine Organisation. Die erste Zeile mit mehreren Überschriften gilt als
            Kopfzeile; Summenzeilen und -spalten werden nicht übernommen.
          </p>
          {busy && <p role="status">Die Datei wird gelesen …</p>}
          {sheets && !busy && (
            <div className="actions">
              <button type="button" className="button button-primary" onClick={() => setStep(2)}>
                Weiter zu den Blättern
              </button>
            </div>
          )}
        </FormStep>
      )}

      {sheets && step === 2 && (
        <FormStep number={2} title="Blätter und Spalten zuordnen">
          {orgs.length === 0 && (
            <p className="hint-box hint-warn">
              Es gibt noch keine Organisation. Leg sie zuerst unter{" "}
              <Link to={LICENSING_PACKAGES_PATH}>Pakete</Link> bei „Organisationen“ an, dann ordnest
              du hier jedes Blatt einer Organisation zu.
            </p>
          )}
          {sheets.map((sheet, index) => {
            const choice = choices[index];
            if (!choice) {
              return null;
            }
            return (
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
                      checked={choice.include}
                      onChange={(event) => setSheet(index, { include: event.target.checked })}
                    />
                    <span>
                      Blatt „{sheet.name}“ übernehmen ({sheet.rows.length} Zeilen)
                    </span>
                  </label>
                  {choice.include && (
                    <span className="small lz-import-sheet-sum">
                      {choice.orgId === null
                        ? "Organisation fehlt"
                        : (orgs.find((org) => org.id === choice.orgId)?.name ?? "bestehend")}
                      {" · Paket ohne Lizenz: "}
                      {packages.find((pack) => pack.id === choice.packageId)?.name ?? "keine"}
                      {" · "}
                      {choice.roles.filter((role) => role !== "ignore").length} von{" "}
                      {choice.roles.length} Spalten
                    </span>
                  )}
                  {choice.include && (
                    <button
                      type="button"
                      className="button button-secondary lz-import-sheet-toggle"
                      aria-expanded={openSheets.has(index)}
                      aria-label={`Zuordnung von ${sheet.name} ${openSheets.has(index) ? "zuklappen" : "aufklappen"}`}
                      onClick={() =>
                        setOpenSheets((current) => {
                          const next = new Set(current);
                          if (next.has(index)) {
                            next.delete(index);
                          } else {
                            next.add(index);
                          }
                          return next;
                        })
                      }
                    >
                      {openSheets.has(index) ? "Zuklappen" : "Aufklappen"}
                    </button>
                  )}
                </div>
                {choice.include && (
                  <div className="tool-row">
                    <Field
                      label="Organisation"
                      required
                      error={
                        choice.orgId === null
                          ? "Wähle eine Organisation. Neue legst du unter „Pakete“ an."
                          : undefined
                      }
                    >
                      {(control) => (
                        <select
                          {...control}
                          aria-label={`Organisation für ${sheet.name}`}
                          value={choice.orgId ?? ""}
                          onChange={(event) =>
                            setSheet(index, {
                              orgId: event.target.value ? Number(event.target.value) : null,
                            })
                          }
                        >
                          <option value="">bitte wählen</option>
                          {orgs.map((org) => (
                            <option key={org.id} value={org.id}>
                              {org.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                  </div>
                )}
                {choice.include && openSheets.has(index) && (
                  <>
                    <div className="tool-row">
                      <label className="filter-field">
                        Paket für Zeilen ohne Lizenz <InfoTip term="lizenzen.import-paket" />
                        <select
                          value={choice.packageId ?? ""}
                          onChange={(event) =>
                            setSheet(index, {
                              packageId: event.target.value ? Number(event.target.value) : null,
                            })
                          }
                        >
                          <option value="">keine Lizenz</option>
                          {packages.map((pack) => (
                            <option key={pack.id} value={pack.id}>
                              {pack.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div
                      className="table-wrap"
                      tabIndex={0}
                      role="region"
                      aria-label={`Spalten von ${sheet.name}`}
                    >
                      <table className="table-cards">
                        <thead>
                          <tr>
                            <th scope="col">Spalte</th>
                            <th scope="col">Beispiel</th>
                            <th scope="col">Übernehmen als</th>
                          </tr>
                        </thead>
                        <tbody>
                          {sheet.columns.map((column, col) => (
                            <tr key={`${col}-${column.header}`}>
                              <th scope="row">{column.header || `Spalte ${col + 1}`}</th>
                              <td data-label="Beispiel">
                                {sheet.rows.find((values) => values[col])?.[col] ?? "–"}
                              </td>
                              <td data-label="Übernehmen als">
                                <select
                                  aria-label={`Spalte ${column.header || col + 1} übernehmen als`}
                                  value={choice.roles[col] ?? "ignore"}
                                  onChange={(event) =>
                                    setSheet(index, {
                                      roles: choice.roles.map((role, position) =>
                                        position === col
                                          ? (event.target.value as ColumnRole)
                                          : role,
                                      ),
                                    })
                                  }
                                >
                                  {(Object.keys(ROLE_LABELS) as ColumnRole[]).map((role) => (
                                    <option key={role} value={role}>
                                      {ROLE_LABELS[role]}
                                    </option>
                                  ))}
                                </select>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </section>
            );
          })}
          <div className="actions lz-import-actions">
            <button type="button" className="button button-secondary" onClick={() => setStep(1)}>
              Zurück
            </button>
            <label className="filter-field">
              Schon vorhandene Stellen
              <select
                value={mode}
                onChange={(event) => setMode(event.target.value as "neu" | "aktualisieren")}
              >
                <option value="neu">nur Neues übernehmen</option>
                <option value="aktualisieren">aktualisieren (mit Liste der Änderungen)</option>
              </select>
            </label>
            <button
              type="button"
              className="button button-primary"
              disabled={busy || included.length === 0 || missingOrg.length > 0}
              onClick={() => runCheck(packageMap, mode, true)}
            >
              {busy ? "Wird geprüft …" : "Weiter zu Prüfen"}
            </button>
          </div>
        </FormStep>
      )}

      {check && step === 3 && (
        <FormStep number={3} title="Prüfen und entscheiden">
          {check.people_error && <p className="hint-box hint-bad">{check.people_error}</p>}
          {Object.keys(packageMap).length > 0 && (
            <section aria-labelledby="lz-import-lizenzen">
              <h3 id="lz-import-lizenzen">Lizenzwerte den Paketen zuordnen</h3>
              <p className="small">
                Je Organisation, denn „E3“ kann überall ein anderes Paket sein.
              </p>
              {Object.entries(packageMap).map(([sheetName, values]) => {
                const orgId =
                  choices[(sheets ?? []).findIndex((sheet) => sheet.name === sheetName)]?.orgId;
                const orgName =
                  orgId == null
                    ? `${sheetName} (neu)`
                    : (orgs.find((org) => org.id === orgId)?.name ?? sheetName);
                return (
                  <fieldset key={sheetName} className="lz-import-packages">
                    <legend>{orgName}</legend>
                    <div className="tool-row">
                      {Object.keys(values).map((value) => (
                        <label key={value} className="filter-field">
                          „{value}“
                          <select
                            aria-label={`Paket für „${value}“ in ${orgName}`}
                            value={values[value] ?? ""}
                            onChange={(event) => {
                              const next = {
                                ...packageMap,
                                [sheetName]: {
                                  ...values,
                                  [value]: event.target.value ? Number(event.target.value) : null,
                                },
                              };
                              setPackageMap(next);
                              runCheck(next);
                            }}
                          >
                            <option value="">keine Lizenz</option>
                            {packages.map((pack) => (
                              <option key={pack.id} value={pack.id}>
                                {pack.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                );
              })}
            </section>
          )}
          <FilterBar<Filter>
            search={{
              label: "Suchen",
              value: search,
              placeholder: "Stelle, Name, Kostenstelle",
              onChange: (value) => {
                setSearch(value);
                setLimit(PAGE);
              },
            }}
            status={{
              label: "Abgleich",
              value: filter,
              onChange: (value) => {
                setFilter(value);
                setLimit(PAGE);
              },
              options: [
                { value: "alle", label: "Alle", count: rows.length },
                ...(Object.keys(MATCH_LABELS) as MatchCategory[])
                  .filter((key) => counts[key])
                  .map((key) => ({
                    value: key,
                    label: MATCH_LABELS[key],
                    count: counts[key] ?? 0,
                  })),
                { value: "hinweise", label: "Mit Hinweis", count: hinted },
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
            Zeilen · {toCreate} anlegen · {toUpdate} aktualisieren · {toSkip} weglassen
          </p>
          {shown.length === 0 ? (
            <p className="empty">Keine Zeile passt zu Suche und Filter.</p>
          ) : (
            <div
              className="table-wrap card-wrap table-sticky"
              role="region"
              aria-label="Zeilen des Imports"
              tabIndex={0}
            >
              <table className="table-cards fg-table" aria-label="Zeilen des Imports">
                <thead>
                  <tr>
                    <th scope="col">Stelle</th>
                    <th scope="col">
                      Person <InfoTip term="lizenzen.import-abgleich" />
                    </th>
                    <th scope="col">Paket</th>
                    <th scope="col">Hinweise</th>
                    <th scope="col">Aktion</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.slice(0, limit).map((row) => {
                    const choice = rowChoices[row.id] ?? defaultChoice(row);
                    const options = [row.person, ...row.candidates].filter(
                      (item, position, all) =>
                        item !== null &&
                        all.findIndex((other) => other?.oid === item.oid) === position,
                    );
                    const packNames = row.package_ids.map(
                      (id) => packages.find((pack) => pack.id === id)?.name ?? "?",
                    );
                    return (
                      <tr key={row.id}>
                        <th scope="row">
                          {row.title}
                          <span className="fg-sub">
                            {[
                              row.sheet,
                              `Zeile ${row.line}`,
                              row.cost_center,
                              row.department,
                              row.group_label,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </th>
                        <td data-label="Person">
                          <span
                            className={
                              row.match === "eindeutig"
                                ? "pill pill-ok"
                                : row.match === "ohne_namen"
                                  ? "pill pill-neutral"
                                  : "pill pill-todo"
                            }
                          >
                            {MATCH_LABELS[row.match]}
                          </span>{" "}
                          {row.name || "–"}
                          {row.match !== "ohne_namen" && (
                            <select
                              className="lz-import-person"
                              aria-label={`Person für ${row.title} (Zeile ${row.line})`}
                              value={choice.person}
                              disabled={busy}
                              onChange={(event) =>
                                runCheck(packageMap, mode, false, {
                                  ...personMap,
                                  [row.id]: event.target.value,
                                })
                              }
                            >
                              {options.map((item) =>
                                item ? (
                                  <option key={item.oid} value={item.oid}>
                                    {item.name} ({item.upn}){item.enabled ? "" : ", deaktiviert"}
                                  </option>
                                ) : null,
                              )}
                              <option value="text">Name als Text, ohne Konto</option>
                              <option value="keine">Stelle frei</option>
                            </select>
                          )}
                        </td>
                        <td data-label="Paket">
                          {packNames.length > 0 ? packNames.join(", ") : "keine Lizenz"}
                          {row.license && <span className="fg-sub">aus „{row.license}“</span>}
                        </td>
                        <td data-label="Hinweise">
                          {row.flags.length === 0 && row.changes.length === 0
                            ? "–"
                            : [
                                ...row.flags.map((flag) => FLAG_LABELS[flag] ?? flag),
                                ...row.changes,
                              ].map((text) => (
                                <span key={text} className="fg-sub">
                                  {text}
                                </span>
                              ))}
                        </td>
                        <td data-label="Aktion">
                          <select
                            aria-label={`Aktion für ${row.title} (Zeile ${row.line})`}
                            value={choice.action}
                            onChange={(event) =>
                              setRow(row.id, { action: event.target.value as ImportAction })
                            }
                          >
                            {row.existing_id === null && <option value="anlegen">anlegen</option>}
                            {row.existing_id !== null && (
                              <option value="aktualisieren">bestehende aktualisieren</option>
                            )}
                            {row.existing_id !== null && (
                              <option value="anlegen">zusätzlich anlegen</option>
                            )}
                            <option value="weglassen">weglassen</option>
                          </select>
                        </td>
                      </tr>
                    );
                  })}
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
          <div className="actions lz-import-actions">
            <button type="button" className="button button-secondary" onClick={() => setStep(2)}>
              Zurück
            </button>
            <ConfirmButton
              className="button button-primary"
              disabled={busy || toCreate + toUpdate === 0}
              confirm={{
                title: "Import übernehmen?",
                text: `${toCreate} Stellen werden angelegt, ${toUpdate} aktualisiert, ${toSkip} Zeilen weggelassen. Gelöscht wird nichts, in Entra ändert sich nichts.`,
                action: "Übernehmen",
              }}
              onConfirm={apply}
            >
              Übernehmen
            </ConfirmButton>
          </div>
        </FormStep>
      )}
      {result && step === 4 && (
        <section className="panel lz-import-done" aria-labelledby="lz-import-done-title">
          <h2 id="lz-import-done-title">Import übernommen</h2>
          <p>
            {result.created} Stellen angelegt, {result.updated} aktualisiert, {result.skipped}{" "}
            Zeilen weggelassen.
          </p>
          <div className="actions">
            <Link to={LICENSING_POSITIONS_PATH} className="button button-primary">
              Zu den Stellen
            </Link>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                setSheets(null);
                setChoices([]);
                setCheck(null);
                setResult(null);
                setFile(null);
                setStep(1);
              }}
            >
              Neuen Import starten
            </button>
          </div>
        </section>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
