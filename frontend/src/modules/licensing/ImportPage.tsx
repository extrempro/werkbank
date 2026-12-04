import { useEffect, useRef, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { FileDrop } from "../../components/FileDrop";
import { FilterBar } from "../../components/FilterBar";
import { FormStep } from "../../components/FormStep";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import {
  LICENSING_CASES_PATH,
  LICENSING_PACKAGES_PATH,
  LICENSING_POSITIONS_PATH,
} from "../../navigation";
import {
  applyImport,
  deleteNameLink,
  fetchNameLinks,
  fetchOrgs,
  fetchPackages,
  previewImport,
  readImportFile,
  type ColumnRole,
  type ImportAction,
  type ImportApplyResult,
  type ImportPreview,
  type ImportPreviewRow,
  type ImportSheet,
  type ImportSheetIn,
  type MatchCategory,
  type NameLink,
  type Org,
  type Package,
} from "./api";
import { CASE_KIND_LABELS } from "./CasesPage";
import { LicensingHead } from "./shared";

const PAGE = 200;

export const ROLE_LABELS: Record<ColumnRole, string> = {
  cost_center: "Bezeichnung der Kostenstelle",
  given_name: "Vorname",
  name_prefix: "Vorsatzwort (von, van …)",
  surname: "Nachname",
  staff_group: "Beschäftigungsgruppe",
  ignore: "nicht übernehmen",
};

export const MATCH_LABELS: Record<MatchCategory, string> = {
  eindeutig: "Eindeutig",
  mehrdeutig: "Mehrdeutig",
  aehnlich: "Ähnlich",
  deaktiviert: "Konto deaktiviert",
  nicht_gefunden: "Nicht gefunden",
  ohne_namen: "Unbesetzt",
};

const ACTION_LABELS: Record<ImportAction, string> = {
  anlegen: "Neu",
  aktualisieren: "Geändert",
  unveraendert: "Unverändert",
  weglassen: "Weggelassen",
};

interface SheetChoice {
  include: boolean;
  /** Vorhandene Organisation; null: noch nicht gewählt (Pflicht) */
  orgId: number | null;
  /** Paket für neu angelegte Stellen; null: keine Lizenz */
  packageId: number | null;
  roles: ColumnRole[];
}

type Filter = "alle" | ImportAction | "vorgang";

type Step = 1 | 2 | 3 | 4;

const STEPS: { step: Step; label: string }[] = [
  { step: 1, label: "Datei" },
  { step: 2, label: "Blätter zuordnen" },
  { step: 3, label: "Vorschau" },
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

/** M365 › Lizenzverwaltung › Abgleich Personalliste: Stellen mit der Personalliste abgleichen. */
export function ImportPage() {
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [packages, setPackages] = useState<Package[]>([]);
  const [sheets, setSheets] = useState<ImportSheet[] | null>(null);
  const [choices, setChoices] = useState<SheetChoice[]>([]);
  const [check, setCheck] = useState<ImportPreview | null>(null);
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
  const sheetsIn = (): ImportSheetIn[] =>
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

  const runPreview = () => {
    setBusy(true);
    setMessage(null);
    previewImport({ sheets: sheetsIn() })
      .then((checked) => {
        setCheck(checked);
        setFilter("alle");
        setSearch("");
        setLimit(PAGE);
        setStep(3);
      })
      .catch((problem: unknown) => fail(problem, "Der Abgleich ist fehlgeschlagen."))
      .finally(() => setBusy(false));
  };

  const setSheet = (index: number, change: Partial<SheetChoice>) =>
    setChoices((current) =>
      current.map((choice, position) => (position === index ? { ...choice, ...change } : choice)),
    );

  const rows = check?.rows ?? [];
  const missing = check?.missing ?? [];
  const counts = check?.counts ?? {};
  const caseCount =
    (counts.vorgang_person ?? 0) +
    (counts.vorgang_bezeichnung ?? 0) +
    (counts.vorgang_nicht_in_liste ?? 0);
  const needle = search.trim().toLocaleLowerCase("de");
  const shown = rows.filter(
    (row) =>
      (filter === "alle" ||
        (filter === "vorgang" ? row.cases.length > 0 : row.action === filter)) &&
      (needle === "" ||
        [row.title, row.name, row.cost_center, row.staff_group].some((text) =>
          text.toLocaleLowerCase("de").includes(needle),
        )),
  );

  const apply = () =>
    applyImport({ sheets: sheetsIn() }).then(
      (done) => {
        setResult(done);
        setStep(4);
        setMessage({
          kind: "status",
          text: `Abgleich übernommen: ${done.created} angelegt, ${done.updated} aktualisiert, ${done.cases_new} neue Vorgänge.`,
        });
      },
      (problem: unknown) => fail(problem, "Der Abgleich ließ sich nicht übernehmen."),
    );

  return (
    <div className="page page-wide fg-page lz-import-page">
      <LicensingHead
        title="Abgleich mit der Personalliste"
        sub="Die Personalliste gibt den Stand vor. Eindeutiges wird übernommen, alles, was eine Entscheidung braucht, wird ein Vorgang. Die Datei wird nicht gespeichert, gelöscht wird nichts."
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
            Die Personalliste mit Bezeichnung der Kostenstelle, Vorname, Vorsatzwort, Nachname und
            Beschäftigungsgruppe. Jedes Blatt gehört zu einer Organisation; die erste Zeile mit
            mehreren Überschriften gilt als Kopfzeile.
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

      {step === 1 && <NameLinks onMessage={setMessage} />}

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
                      {" · Paket für neue Stellen: "}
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
                        Paket für neue Stellen <InfoTip term="lizenzen.import-paket" />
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
            <button
              type="button"
              className="button button-primary"
              disabled={busy || included.length === 0 || missingOrg.length > 0}
              onClick={runPreview}
            >
              {busy ? "Wird abgeglichen …" : "Weiter zur Vorschau"}
            </button>
          </div>
        </FormStep>
      )}

      {check && step === 3 && (
        <FormStep number={3} title="Vorschau">
          {check.people_error && (
            <p className="hint-box hint-bad">
              {check.people_error} Ohne Entra lässt sich nicht abgleichen.
            </p>
          )}
          <ul className="lz-import-summary">
            <li>
              <strong>{counts.anlegen ?? 0}</strong> Stellen werden angelegt
            </li>
            <li>
              <strong>{counts.aktualisieren ?? 0}</strong> Stellen werden aktualisiert
            </li>
            <li>
              <strong>{counts.unveraendert ?? 0}</strong> unverändert
            </li>
            {(counts.weglassen ?? 0) > 0 && (
              <li>
                <strong>{counts.weglassen}</strong> Zeilen weggelassen (siehe Hinweis)
              </li>
            )}
            <li>
              <strong>{caseCount}</strong> Vorgänge zum Durcharbeiten{" "}
              <InfoTip term="lizenzen.import-abgleich" />
              {caseCount > 0 && (
                <span className="fg-sub">
                  {[
                    counts.vorgang_person
                      ? `${counts.vorgang_person} × ${CASE_KIND_LABELS.person}`
                      : "",
                    counts.vorgang_bezeichnung
                      ? `${counts.vorgang_bezeichnung} × ${CASE_KIND_LABELS.bezeichnung}`
                      : "",
                    counts.vorgang_nicht_in_liste
                      ? `${counts.vorgang_nicht_in_liste} × ${CASE_KIND_LABELS.nicht_in_liste}`
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              )}
            </li>
            {check.untouched_free > 0 && (
              <li>
                <strong>{check.untouched_free}</strong> freie Stellen bleiben, wie sie sind
              </li>
            )}
          </ul>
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
              label: "Ergebnis",
              value: filter,
              onChange: (value) => {
                setFilter(value);
                setLimit(PAGE);
              },
              options: [
                { value: "alle", label: "Alle", count: rows.length },
                ...(Object.keys(ACTION_LABELS) as ImportAction[])
                  .filter((key) => counts[key])
                  .map((key) => ({
                    value: key,
                    label: ACTION_LABELS[key],
                    count: counts[key] ?? 0,
                  })),
                {
                  value: "vorgang",
                  label: "Mit Vorgang",
                  count: rows.filter((row) => row.cases.length > 0).length,
                },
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
                    <th scope="col">Vorgang</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.slice(0, limit).map((row) => (
                    <PreviewRow key={row.id} row={row} />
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
          {missing.length > 0 && (
            <section aria-labelledby="lz-import-missing">
              <h3 id="lz-import-missing">
                Nicht in der Personalliste ({missing.length}){" "}
                <InfoTip term="lizenzen.vorgang-nicht-in-liste" />
              </h3>
              <p className="small">
                Auf diesen Stellen sitzt jemand, der in der Liste fehlt. Sie bleiben, wie sie sind;
                du entscheidest im Vorgang, ob die Person ausgetragen wird.
              </p>
              <ul className="lz-import-missing">
                {missing.slice(0, 20).map((item) => (
                  <li key={item.position_id}>
                    <PersonName oid={item.person_oid} name={item.person_name} /> –{" "}
                    {[item.title, item.org_name, item.cost_center].filter(Boolean).join(" · ")}
                  </li>
                ))}
              </ul>
              {missing.length > 20 && (
                <p className="small">+ {missing.length - 20} weitere (alle danach als Vorgang)</p>
              )}
            </section>
          )}
          <div className="actions lz-import-actions">
            <button type="button" className="button button-secondary" onClick={() => setStep(2)}>
              Zurück
            </button>
            <ConfirmButton
              className="button button-primary"
              disabled={busy || Boolean(check.people_error)}
              confirm={{
                title: "Abgleich übernehmen?",
                text: `${counts.anlegen ?? 0} Stellen werden angelegt, ${counts.aktualisieren ?? 0} aktualisiert und ${caseCount} Vorgänge angelegt oder aktualisiert. Gelöscht wird nichts, Pakete bestehender Stellen bleiben.`,
                action: "Übernehmen",
              }}
              onConfirm={apply}
            >
              Abgleich übernehmen
            </ConfirmButton>
          </div>
        </FormStep>
      )}

      {result && step === 4 && (
        <section className="panel lz-import-done" aria-labelledby="lz-import-done-title">
          <h2 id="lz-import-done-title">Abgleich übernommen</h2>
          <p>
            {result.created} Stellen angelegt, {result.updated} aktualisiert, {result.unchanged}{" "}
            unverändert, {result.skipped} Zeilen weggelassen. {result.cases_new} neue Vorgänge,{" "}
            {result.cases_closed} erledigt.
          </p>
          <div className="actions">
            <Link to={LICENSING_CASES_PATH} className="button button-primary">
              Zu den Vorgängen
            </Link>
            <Link to={LICENSING_POSITIONS_PATH} className="button button-secondary">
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
              Weitere Liste abgleichen
            </button>
          </div>
        </section>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}

function PreviewRow({ row }: { row: ImportPreviewRow }) {
  return (
    <tr>
      <th scope="row">
        {row.title}
        {row.title_open && <span className="pill pill-todo">vorläufig</span>}
        <span className="fg-sub">
          {[row.cost_center, `Zeile ${row.line}`].filter(Boolean).join(" · ")}
        </span>
      </th>
      <td data-label="Person">
        {row.name ? (
          <PersonName oid={row.person?.oid ?? null} name={row.person?.name ?? row.name} />
        ) : (
          "unbesetzt"
        )}
        {row.name && (
          <span className="fg-sub">
            <span className={row.match === "eindeutig" ? "pill pill-ok" : "pill pill-todo"}>
              {MATCH_LABELS[row.match]}
            </span>
            {row.person?.reason && ` · ${row.person.reason}`}
          </span>
        )}
        {row.match === "aehnlich" && row.candidates[0] && (
          <span className="fg-sub">
            Vorschlag: {row.candidates[0].name}
            {row.candidates[0].reason && ` (${row.candidates[0].reason})`}
            {row.candidates.length > 1 && ` und ${row.candidates.length - 1} weitere`}
          </span>
        )}
      </td>
      <td data-label="Ergebnis">
        {ACTION_LABELS[row.action]}
        {row.changes.map((text) => (
          <span key={text} className="fg-sub">
            {text}
          </span>
        ))}
        {row.note && <span className="fg-sub">{row.note}</span>}
      </td>
      <td data-label="Vorgang">
        {row.cases.length === 0
          ? "–"
          : row.cases.map((kind) => (
              <span key={kind} className="fg-sub">
                {CASE_KIND_LABELS[kind]}
              </span>
            ))}
      </td>
    </tr>
  );
}

/** Gemerkte Zuordnungen: Name aus der Liste → Person in Entra, mit „Vergessen“. */
function NameLinks({ onMessage }: { onMessage: (message: FeedbackMessage) => void }) {
  const [links, setLinks] = useState<NameLink[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchNameLinks().then(setLinks, () =>
      onMessage({ kind: "alert", text: "Die gemerkten Zuordnungen ließen sich nicht laden." }),
    );
  }, [onMessage]);

  const forget = (link: NameLink) => {
    setBusy(true);
    deleteNameLink(link.id)
      .then(() => {
        setLinks((current) => (current ?? []).filter((item) => item.id !== link.id));
        onMessage({ kind: "status", text: `Zuordnung für „${link.list_name}“ vergessen.` });
      })
      .catch((problem: unknown) =>
        onMessage({ kind: "alert", text: errorText(problem, "Das hat nicht geklappt.") }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <section className="panel lz-name-links" aria-labelledby="lz-name-links-title">
      <h2 id="lz-name-links-title">
        Gemerkte Zuordnungen{links ? ` (${links.length})` : ""}{" "}
        <InfoTip term="lizenzen.gemerkte-zuordnung" />
      </h2>
      <p className="small">
        Wählst du in einem Vorgang die Person von Hand, merkt sich die Werkbank den Namen aus der
        Liste. Beim nächsten Abgleich ist er dann eindeutig, auch wenn er in Entra anders
        geschrieben ist.
      </p>
      {links === null ? (
        <p role="status">Wird geladen …</p>
      ) : links.length === 0 ? (
        <p>Noch keine Zuordnungen gemerkt.</p>
      ) : (
        <ul className="lz-name-links-list">
          {links.map((link) => (
            <li key={link.id}>
              <span className="lz-name-link-text">
                <strong>{link.list_name}</strong>
                <span aria-hidden="true"> → </span>
                <span className="visually-hidden"> gehört zu </span>
                <PersonName oid={link.person_oid} name={link.person_name || link.person_upn} />
                <span className="fg-sub">
                  {[
                    link.person_upn,
                    `gemerkt am ${formatDateTime(link.created_at)}`,
                    link.created_by && `von ${link.created_by}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <ConfirmButton
                className="button button-secondary"
                disabled={busy}
                confirm={{
                  title: "Zuordnung vergessen?",
                  text: `Beim nächsten Abgleich sucht die Werkbank „${link.list_name}“ wieder über den Namen. An bestehenden Stellen ändert sich nichts.`,
                  action: "Vergessen",
                }}
                onConfirm={() => forget(link)}
              >
                Vergessen
              </ConfirmButton>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
