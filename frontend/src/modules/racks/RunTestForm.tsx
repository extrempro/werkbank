import { useRef, useState } from "react";
import { ChoiceCards, Field, problemFor, type Problem } from "../../components/Field";
import { FileDrop } from "../../components/FileDrop";
import { useDirty } from "../../components/useDirty";
import { today } from "../inventory/api";
import {
  updateRunTest,
  uploadRunTest,
  type Report,
  type Run,
  type RunTest,
  type RunTestInput,
} from "./api";
import { EditDialog, useSave } from "./DeviceForms";
import { TextField } from "./parts";
import { numbersText, numbersValid } from "./poe";
import { assign, chosenResult, resultOf } from "./readings";
import { AssignmentFields, ReadingsPanel, ReportStatus } from "./ReportParts";
import { useReport } from "./useReport";

const MAX_MB = 20;
type Result = "ok" | "mangel" | null;

const problem = (id: string, label: string, text: string): Problem => ({ id, label, text });

/** Datum und Messfirma: Gelesenes füllt aus, was die Person nicht selbst eingetragen hat */
function usePrefilled(test: RunTest | null) {
  const [day, setDay] = useState(test?.measured_on ?? "");
  const [by, setBy] = useState(test?.measured_by ?? "");
  const filled = useRef({ day: "", by: "" });
  const fill = (report: Report | null) => {
    const before = filled.current;
    const now = { day: report?.measured_on ?? "", by: report?.measured_by ?? "" };
    filled.current = now;
    setDay((value) => (value === before.day ? now.day : value));
    setBy((value) => (value === before.by ? now.by : value));
  };
  return { day, setDay, by, setBy, fill };
}

/** Prüfprotokoll hochladen oder seine Angaben ändern. Messwerte liest der Server aus dem PDF. */
export function RunTestForm({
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
  const { day, setDay, by, setBy, fill } = usePrefilled(test);
  const [result, setResult] = useState<Result>(
    test ? (chosenResult(test) ? "ok" : "mangel") : null,
  );
  const [scope, setScope] = useState<"alle" | "teil">(test?.numbers.length ? "teil" : "alle");
  const [numbers, setNumbers] = useState(test ? numbersText(test.numbers) : "");
  const [note, setNote] = useState(test?.note ?? "");
  const { reading, mapping, setMapping, read, skip } = useReport(run, fill);
  const state = useSave(onSaved);
  const dirty = useDirty([file?.name, day, by, result, scope, numbers, note, mapping]);

  const choose = (chosen: File | null) => {
    setFile(chosen);
    setResult(null);
    read(chosen);
  };
  const report =
    reading.state === "gelesen" && reading.report.fibers.length > 0 ? reading.report : null;
  const assigned = report && assign(report, run, mapping);
  const wrong = assigned && "wrong" in assigned ? assigned.wrong : null;
  const readings =
    test?.readings ?? (assigned && "readings" in assigned ? assigned.readings : null);
  const measured = readings && resultOf(readings);
  const byHand = !report && !test?.readings;
  const askResult = byHand || (readings !== null && measured === null);

  const problems: Problem[] = [];
  if (!test && !file) {
    problems.push(problem("protokoll-datei", "Datei", "Wähl das Prüfprotokoll als Datei."));
  }
  if (reading.state === "liest") {
    problems.push(
      problem("protokoll-datei", "Datei", "Das Protokoll wird noch gelesen, warte kurz."),
    );
  }
  if (!day || day > today()) {
    const text = "Trag das Datum der Messung ein, es darf nicht in der Zukunft liegen.";
    problems.push(problem("protokoll-datum", "Gemessen am", text));
  }
  if (report && wrong === "fasern") {
    const known = numbersText(report.fibers.map((entry) => entry.fiber).sort((a, b) => a - b));
    const text = `Trag Fasern aus dem Protokoll ein, es hat ${known}.`;
    problems.push(problem("protokoll-fasern", "Fasern im Protokoll", text));
  }
  if (wrong === "nummer") {
    const text = `${run.name} hat die Nummern 1 bis ${run.count}. Wähl weniger Fasern oder eine andere Nummer.`;
    problems.push(problem("protokoll-ab", "Ab Nummer", text));
  }
  if (askResult && !result) {
    problems.push(problem("protokoll-ergebnis", "Ergebnis", "Wähl das Ergebnis der Messung."));
  }
  const some = byHand && scope === "teil";
  if (some && (!numbers.trim() || !numbersValid(numbers, run.count))) {
    const text = `Trag Nummern von 1 bis ${run.count} ein, z. B. „1-4, 7“.`;
    problems.push(problem("protokoll-nummern", "Nummern", text));
  }

  const input: RunTestInput = {
    measured_on: day,
    measured_by: by.trim(),
    passed: measured ?? result === "ok",
    numbers: some ? numbers.trim() : "",
    note: note.trim(),
    ...(report && {
      assignment: {
        fibers: mapping.fibers.trim(),
        first: Number(mapping.first),
        per_number: mapping.perNumber,
      },
    }),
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
        <>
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
                choose(big ? null : chosen);
              }}
              onClear={() => choose(null)}
            />
          </div>
          <ReportStatus reading={reading} run={run} onRetry={() => choose(file)} />
        </>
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
      {report && (
        <AssignmentFields
          mapping={mapping}
          readings={readings}
          problems={state.problems}
          onChange={(changed) => {
            // Die Wahl galt für andere Fasern
            setResult(null);
            setMapping(changed);
          }}
          onSkip={() => {
            setResult(null);
            skip();
          }}
        />
      )}
      {readings && (
        <ReadingsPanel readings={readings} note={report?.note ?? ""} passed={measured} />
      )}
      {askResult && (
        <ChoiceCards
          legend={
            readings?.fibers.some((entry) => entry.passed !== null)
              ? "Ergebnis der übrigen Fasern"
              : "Ergebnis"
          }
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
      )}
      {byHand && (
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
      )}
      {some && (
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
