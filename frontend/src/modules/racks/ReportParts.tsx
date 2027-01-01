/** Teile der Maske „Prüfprotokoll hochladen“: was gelesen wurde und wozu die Fasern gehören. */
import { Field, type Problem } from "../../components/Field";
import { Loading } from "../../components/Loading";
import type { Readings, Report, Run } from "./api";
import { TextField } from "./parts";
import { numbersText } from "./poe";
import { countText, isSingle, wrongFiber, type Mapping } from "./readings";
import { ReadingsTable } from "./ReadingsTable";
import { ResultPill } from "./ResultPill";
import type { Reading } from "./useReport";

/** Warnungen, wenn das Protokoll nicht zur Leitung zu passen scheint */
function Doubts({ report, run }: { report: Report; run: Run }) {
  const known = report.fibers.length;
  return (
    <>
      {wrongFiber(report, run) && (
        <p className="hint-box hint-warn">
          Gemessen wurde bei {report.waves.join(" und ")} nm, das ist{" "}
          {isSingle(report.waves) ? "Singlemode" : "Multimode"}. {run.name} ist als{" "}
          {run.fiber.toUpperCase()} eingetragen. Gehört das Protokoll zu einer anderen Leitung?
        </p>
      )}
      {known > run.count * 2 && (
        <p className="hint-box hint-warn">
          Das Protokoll hat {known} Fasern, {run.name} nur {run.count} Nummern, also {run.count * 2}{" "}
          Fasern. Wähl unten, welche dazugehören.
        </p>
      )}
    </>
  );
}

/** Was das Lesen ergeben hat; für Screenreader angesagt */
export function ReportStatus({
  reading,
  run,
  onRetry,
}: {
  reading: Reading;
  run: Run;
  onRetry: () => void;
}) {
  const report = reading.state === "gelesen" ? reading.report : null;
  const known = report?.fibers.length ?? 0;
  return (
    <div role="status" className="field-wide readings-status">
      {reading.state === "liest" && <Loading silent text="Protokoll wird gelesen …" />}
      {reading.state === "unlesbar" && (
        <p className="hint-box">
          Aus dieser Datei liest die Werkbank keine Werte. Trag die Angaben selbst ein, die Datei
          wird trotzdem gespeichert.
        </p>
      )}
      {reading.state === "fehler" && (
        <div className="hint-box hint-warn">
          <p>{reading.text} Du kannst die Angaben auch selbst eintragen.</p>
          <button type="button" className="button button-secondary" onClick={onRetry}>
            Noch einmal lesen
          </button>
        </div>
      )}
      {reading.state === "ohne" && (
        <div className="hint-box">
          <p>Die Messwerte werden nicht übernommen.</p>
          <button type="button" className="button button-secondary" onClick={onRetry}>
            Doch übernehmen
          </button>
        </div>
      )}
      {report && known === 0 && (
        <p className="hint-box">
          {report.measured_on ? "Gelesen ist nur das Datum." : "Messwerte sind nicht gelesen."}{" "}
          {report.note} Das Ergebnis wählst du bitte selbst.
        </p>
      )}
      {report && known > 0 && (
        <p className="hint-box hint-ok">
          <strong>
            {report.device}: {known} {known === 1 ? "Faser" : "Fasern"} gelesen.
          </strong>{" "}
          Prüf die Angaben, gespeichert wird erst mit „Hochladen“.
          {report.measured_by ? "" : " Die Messfirma steht nicht im Protokoll."}
        </p>
      )}
      {report && <Doubts report={report} run={run} />}
    </div>
  );
}

/** Welche Fasern des Protokolls zu welchen Nummern gehören */
export function AssignmentFields({
  mapping,
  readings,
  problems,
  onChange,
  onSkip,
}: {
  mapping: Mapping;
  /** null: Die Angaben passen noch nicht */
  readings: Readings | null;
  problems: Problem[];
  onChange: (mapping: Mapping) => void;
  onSkip: () => void;
}) {
  const numbers = [...new Set(readings?.fibers.map((entry) => entry.no))];
  const count = readings?.fibers.length;
  return (
    <fieldset className="field-wide readings-map">
      <legend>Zuordnung</legend>
      <TextField
        label="Fasern im Protokoll"
        id="protokoll-fasern"
        required
        max={200}
        value={mapping.fibers}
        onChange={(fibers) => onChange({ ...mapping, fibers })}
        problems={problems}
      />
      <TextField
        label="Ab Nummer"
        id="protokoll-ab"
        required
        numeric
        max={3}
        value={mapping.first}
        onChange={(first) => onChange({ ...mapping, first })}
        problems={problems}
      />
      <Field label="Fasern je Nummer">
        {(control) => (
          <select
            {...control}
            value={mapping.perNumber}
            onChange={(event) =>
              onChange({ ...mapping, perNumber: event.target.value === "1" ? 1 : 2 })
            }
          >
            <option value="2">2, ein Faserpaar</option>
            <option value="1">1</option>
          </select>
        )}
      </Field>
      <p className="small" aria-live="polite">
        {readings
          ? `${count} ${count === 1 ? "Faser gehört" : "Fasern gehören"} zu Nr. ${numbersText(numbers)}.`
          : "Diese Angaben passen noch nicht zusammen."}
      </p>
      <div className="actions">
        <button type="button" className="button button-ghost" onClick={onSkip}>
          Ohne Messwerte hochladen
        </button>
      </div>
    </fieldset>
  );
}

/** Die Messwerte in der Maske, mit Ergebnis, wenn das Messgerät eins nennt */
export function ReadingsPanel({
  readings,
  note,
  passed,
}: {
  readings: Readings;
  note: string;
  /** null: steht bei mindestens einer Faser nicht eindeutig da */
  passed: boolean | null;
}) {
  return (
    <section className="field-wide" aria-labelledby="protokoll-messwerte">
      <div className="readings-head">
        <h3 id="protokoll-messwerte">Messwerte</h3>
        {passed !== null && <ResultPill passed={passed} />}
        <span className="small">{countText(readings.fibers)}</span>
      </div>
      {note && <p className="small">{note}</p>}
      <ReadingsTable readings={readings} caption="Messwerte je Faser" />
      {passed === null && (
        <p className="hint-box hint-warn">
          {readings.fibers.every((entry) => entry.passed === null)
            ? "Ob bestanden ist, lässt sich aus diesem Protokoll nicht lesen."
            : "Bei einigen Fasern lässt sich nicht eindeutig lesen, ob sie bestanden haben."}{" "}
          Sieh in der Datei nach und wähl das Ergebnis.
        </p>
      )}
    </section>
  );
}
