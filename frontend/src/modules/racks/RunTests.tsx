import { useState } from "react";
import { errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import { ChoiceCards, Field, problemFor, type Problem } from "../../components/Field";
import { FileDrop } from "../../components/FileDrop";
import { InfoTip } from "../../components/InfoTip";
import { PersonName } from "../../components/PersonName";
import { useDirty } from "../../components/useDirty";
import { formatDay, today } from "../inventory/api";
import {
  deleteRunTest,
  runTestUrl,
  updateRunTest,
  uploadRunTest,
  type Run,
  type RunTest,
  type RunTestInput,
} from "./api";
import { EditDialog, useSave } from "./DeviceForms";
import { TextField } from "./parts";
import { numbersText, numbersValid } from "./poe";

const MAX_MB = 20;

/** Ergebnis einer Messung; der Text sagt es, die Farbe hilft nur */
export function ResultPill({ passed }: { passed: boolean }) {
  return (
    <span className={passed ? "pill pill-ok" : "pill pill-bad"}>
      {passed ? "bestanden" : "mit Mängeln"}
    </span>
  );
}

const scopeText = ({ numbers }: RunTest) =>
  numbers.length === 0 ? "Ganze Leitung" : `Nr. ${numbersText(numbers)}`;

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

function TestForm({
  run,
  test,
  onSaved,
  onCancel,
}: {
  run: Run;
  /** null: neues Prüfprotokoll */
  test: RunTest | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [tooBig, setTooBig] = useState<string | null>(null);
  const [day, setDay] = useState(test?.measured_on ?? "");
  const [by, setBy] = useState(test?.measured_by ?? "");
  const [result, setResult] = useState<"ok" | "mangel" | null>(
    test ? (test.passed ? "ok" : "mangel") : null,
  );
  const [scope, setScope] = useState<"alle" | "teil">(
    test && test.numbers.length > 0 ? "teil" : "alle",
  );
  const [numbers, setNumbers] = useState(test ? numbersText(test.numbers) : "");
  const [note, setNote] = useState(test?.note ?? "");
  const state = useSave(onSaved);
  const dirty = useDirty([file?.name, day, by, result, scope, numbers, note]);
  const problems: Problem[] = [
    ...(test || file
      ? []
      : [{ id: "protokoll-datei", label: "Datei", text: "Wähl das Prüfprotokoll als Datei." }]),
    ...(day && day <= today()
      ? []
      : [
          {
            id: "protokoll-datum",
            label: "Gemessen am",
            text: "Trag das Datum der Messung ein, es darf nicht in der Zukunft liegen.",
          },
        ]),
    ...(result
      ? []
      : [{ id: "protokoll-ergebnis", label: "Ergebnis", text: "Wähl das Ergebnis der Messung." }]),
    ...(scope === "teil" && (!numbers.trim() || !numbersValid(numbers, run.count))
      ? [
          {
            id: "protokoll-nummern",
            label: "Nummern",
            text: `Trag Nummern von 1 bis ${run.count} ein, z. B. „1-4, 7“.`,
          },
        ]
      : []),
  ];
  const input: RunTestInput = {
    measured_on: day,
    measured_by: by.trim(),
    passed: result === "ok",
    numbers: scope === "teil" ? numbers.trim() : "",
    note: note.trim(),
  };
  return (
    <EditDialog
      title={test ? "Prüfprotokoll bearbeiten" : `Prüfprotokoll zu ${run.name} hochladen`}
      dirty={dirty}
      state={state}
      action={test ? "Speichern" : "Hochladen"}
      onSubmit={() =>
        state.save(problems, () =>
          test ? updateRunTest(run.id, test.id, input) : uploadRunTest(run.id, file!, input),
        )
      }
      onCancel={onCancel}
    >
      {!test && (
        <div className="field-wide" id="protokoll-datei" tabIndex={-1}>
          <FileDrop
            label={`Prüfprotokoll: PDF, PNG oder JPG, bis ${MAX_MB} MB`}
            accept=".pdf,.png,.jpg,.jpeg"
            file={file}
            error={tooBig ?? problemFor(state.problems, "protokoll-datei")}
            disabled={state.busy}
            onFile={(chosen) => {
              const big = chosen.size > MAX_MB * 1024 * 1024;
              setTooBig(big ? `Die Datei ist größer als ${MAX_MB} MB.` : null);
              setFile(big ? null : chosen);
            }}
            onClear={() => setFile(null)}
          />
        </div>
      )}
      <Field
        label="Gemessen am"
        id="protokoll-datum"
        required
        error={problemFor(state.problems, "protokoll-datum")}
      >
        {(control) => (
          <input
            {...control}
            type="date"
            max={today()}
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
        )}
      </Field>
      <TextField
        label="Gemessen von (freiwillig)"
        hint="Firma oder Person."
        max={200}
        value={by}
        onChange={setBy}
      />
      <ChoiceCards
        legend="Ergebnis"
        id="protokoll-ergebnis"
        required
        error={problemFor(state.problems, "protokoll-ergebnis")}
        value={result}
        options={[
          { value: "ok", label: "Bestanden", hint: "Alle Werte im Rahmen." },
          { value: "mangel", label: "Mit Mängeln", hint: "Mindestens ein Wert passt nicht." },
        ]}
        onChange={setResult}
      />
      <ChoiceCards
        legend="Gilt für"
        required
        value={scope}
        options={[
          { value: "alle", label: "Ganze Leitung", hint: `Alle ${run.count} Nummern.` },
          { value: "teil", label: "Einzelne Nummern" },
        ]}
        onChange={setScope}
      />
      {scope === "teil" && (
        <TextField
          label="Nummern"
          id="protokoll-nummern"
          required
          wide
          hint="Z. B. „1-4, 7“."
          max={200}
          value={numbers}
          onChange={setNumbers}
          problems={state.problems}
        />
      )}
      <TextField label="Notiz (freiwillig)" wide max={500} value={note} onChange={setNote} />
    </EditDialog>
  );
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
              </li>
            );
          })}
        </ul>
      )}
      {open && (
        <TestForm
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
