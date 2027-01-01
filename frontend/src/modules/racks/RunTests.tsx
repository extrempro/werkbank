import { useState } from "react";
import { errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { PersonName } from "../../components/PersonName";
import { formatDay } from "../inventory/api";
import { deleteRunTest, runTestUrl, type Readings, type Run, type RunTest } from "./api";
import { numbersText } from "./poe";
import { countText } from "./readings";
import { ReadingsTable } from "./ReadingsTable";
import { ResultPill } from "./ResultPill";
import { RunTestForm } from "./RunTestForm";

const scopeText = ({ numbers }: RunTest) =>
  numbers.length === 0 ? "Ganze Leitung" : `Nr. ${numbersText(numbers)}`;

/** „Messgerät, 24 Fasern: 23 bestanden, 1 auffällig“ */
const readText = ({ device, fibers }: Readings) =>
  `${device}, ${fibers.length} ${fibers.length === 1 ? "Faser" : "Fasern"}: ${
    countText(fibers) || "Ergebnis von Hand gewählt"
  }`;

/** Das jüngste Protokoll, das für diese Nummer gilt; die Liste kommt neueste zuerst */
export const testOf = (tests: readonly RunTest[], no: number) =>
  tests.find(({ numbers }) => numbers.length === 0 || numbers.includes(no));

/** Was über die Prüfung einer festen Leitung zu sagen ist, in einem Satzteil */
export function testedText({ tests, tested, tested_on: on, count }: Run): string {
  if (tests === 0) {
    return "ohne Prüfprotokoll";
  }
  const when = `am ${formatDay(on)}`;
  return tested === count ? `geprüft ${when}` : `${tested} von ${count} geprüft, zuletzt ${when}`;
}

/** Prüfprotokolle einer festen Leitung: hochladen, ansehen, bearbeiten, löschen. */
export function RunTests({
  run,
  tests,
  onChanged,
  onMessage,
}: {
  run: Run;
  tests: readonly RunTest[];
  onChanged: (message: string) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [open, setOpen] = useState<RunTest | "neu" | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const remove = (test: RunTest) =>
    ask(
      {
        title: "Prüfprotokoll löschen?",
        text: `Das Prüfprotokoll vom ${formatDay(test.measured_on)} wird mit der Datei „${test.filename}“ endgültig gelöscht.`,
        action: "Löschen",
        danger: true,
      },
      () =>
        deleteRunTest(run.id, test.id).then(
          () => onChanged("Das Prüfprotokoll ist gelöscht."),
          (problem: unknown) =>
            onMessage({
              kind: "alert",
              text: errorText(problem, "Das Prüfprotokoll ließ sich nicht löschen."),
            }),
        ),
    );
  return (
    <section aria-labelledby="protokolle">
      <div className="run-tests-head">
        <h2 id="protokolle">
          Prüfprotokolle <InfoTip term="racks.pruefprotokoll" />
        </h2>
        {run.can_edit && (
          <button
            type="button"
            className="button button-secondary"
            aria-haspopup="dialog"
            onClick={() => setOpen("neu")}
          >
            Prüfprotokoll hochladen
          </button>
        )}
      </div>
      {tests.length === 0 ? (
        <p className="panel panel-empty">Zu dieser Leitung gibt es noch kein Prüfprotokoll.</p>
      ) : (
        <ul className="run-tests">
          {tests.map((test) => {
            const about = `Prüfprotokoll vom ${formatDay(test.measured_on)}, ${scopeText(test)}`;
            return (
              <li key={test.id}>
                <div className="run-test-what">
                  <span className="run-test-title">
                    <strong>{formatDay(test.measured_on)}</strong>
                    <ResultPill passed={test.passed} />
                    <span>{scopeText(test)}</span>
                  </span>
                  {test.readings && <span>{readText(test.readings)}</span>}
                  {test.note && <span className="dns-wrap">{test.note}</span>}
                  <span className="small dns-wrap">
                    {test.measured_by && `Gemessen von ${test.measured_by} · `}
                    {test.filename}
                  </span>
                  <span className="small">
                    Hochgeladen am {formatDay(test.created_at)}
                    {test.created_by && (
                      <>
                        {" "}
                        von <PersonName name={test.created_by} oid={test.created_by_oid} />
                      </>
                    )}
                  </span>
                </div>
                <div className="row-actions">
                  <a
                    className="button button-secondary"
                    href={runTestUrl(run.id, test.id, true)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Ansehen (neuer Tab): ${about}`}
                  >
                    Ansehen
                  </a>
                  <a
                    className="button button-secondary"
                    href={runTestUrl(run.id, test.id)}
                    download
                    aria-label={`Herunterladen: ${about}`}
                  >
                    Herunterladen
                  </a>
                  {run.can_edit && (
                    <>
                      <button
                        type="button"
                        className="button button-secondary"
                        aria-haspopup="dialog"
                        aria-label={`Bearbeiten: ${about}`}
                        onClick={() => setOpen(test)}
                      >
                        Bearbeiten
                      </button>
                      <button
                        type="button"
                        className="button button-secondary button-danger"
                        aria-label={`Löschen: ${about}`}
                        onClick={() => remove(test)}
                      >
                        Löschen
                      </button>
                    </>
                  )}
                </div>
                {test.readings && (
                  <details className="readings-more">
                    <summary>Messwerte je Faser</summary>
                    <ReadingsTable readings={test.readings} caption={`Messwerte: ${about}`} />
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {open && (
        <RunTestForm
          run={run}
          test={open === "neu" ? null : open}
          onCancel={() => setOpen(null)}
          onSaved={() => {
            setOpen(null);
            onChanged(
              open === "neu"
                ? "Das Prüfprotokoll ist hochgeladen."
                : "Das Prüfprotokoll ist gespeichert.",
            );
          }}
        />
      )}
      {confirmDialog}
    </section>
  );
}
