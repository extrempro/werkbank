import { useEffect, useState } from "react";
import { problemFor, RequiredNote, ErrorSummary, type Problem } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { FixedChoice } from "../../components/ListChoice";
import { Loading } from "../../components/Loading";
import { useDirty } from "../../components/useDirty";
import {
  fetchCableNumbers,
  saveCableNumbers,
  type CableNumberInput,
  type CableNumbers,
} from "./api";
import { EditDialog, useSave } from "./DeviceForms";
import { TextField } from "./parts";

const PREFIX = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,9}$/;
const COUNT_MAX = 999_999;
const DIGITS = (["3", "4", "5", "6"] as const).map((value) => ({
  value,
  label: `${value}, z. B. ${"1".padStart(Number(value), "0")}`,
}));

interface Draft {
  kind: CableNumberInput["kind"];
  name: string;
  on: boolean;
  prefix: string;
  digits: "3" | "4" | "5" | "6";
  next: string;
}

const draftOf = (row: CableNumbers["ranges"][number]): Draft => ({
  kind: row.kind,
  name: row.kind_text,
  on: row.on,
  prefix: row.prefix,
  digits: String(row.digits) as Draft["digits"],
  next: String(row.next),
});

function check(drafts: readonly Draft[], before: readonly Draft[]): Problem[] {
  const active = drafts.filter((draft) => draft.on);
  return active.flatMap((draft) => {
    const prefix = draft.prefix.trim();
    const twin = active.find(
      (other) => other !== draft && other.prefix.trim().toLowerCase() === prefix.toLowerCase(),
    );
    const count = Number(draft.next);
    // Von selbst darf der Zähler über die Grenze laufen
    const same = before.some((old) => old.kind === draft.kind && old.next === draft.next);
    const prefixText = !PREFIX.test(prefix)
      ? "Erlaubt sind Buchstaben, Ziffern und . _ / -, höchstens 10 Zeichen."
      : twin &&
        `Das Präfix hat schon ${twin.name}. Nimm ein anderes, sonst gäbe es Nummern doppelt.`;
    return [
      ...(prefixText
        ? [
            {
              id: `nummer-praefix-${draft.kind}`,
              label: `Präfix für ${draft.name}`,
              text: prefixText,
            },
          ]
        : []),
      ...(!same && (!/^\d+$/.test(draft.next.trim()) || count < 1 || count > COUNT_MAX)
        ? [
            {
              id: `nummer-ab-${draft.kind}`,
              label: `Nächste Nummer für ${draft.name}`,
              text: "Trag eine Zahl von 1 bis 999999 ein.",
            },
          ]
        : []),
    ];
  });
}

function NumbersForm({
  numbers,
  onSaved,
  onCancel,
}: {
  numbers: CableNumbers;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [before] = useState(() => numbers.ranges.map(draftOf));
  const [drafts, setDrafts] = useState(before);
  const state = useSave(onSaved);
  const dirty = useDirty([JSON.stringify(drafts)]);
  const change = (kind: string, more: Partial<Draft>) =>
    setDrafts((current) =>
      current.map((draft) => (draft.kind === kind ? { ...draft, ...more } : draft)),
    );
  const oldOf = (kind: string) => before.find((draft) => draft.kind === kind);
  /** Nur geänderte Arten, sonst stellte ein lange offenes Fenster die anderen zurück */
  const send = () => {
    const changed = drafts.flatMap((draft) => {
      const old = oldOf(draft.kind);
      if (!old || JSON.stringify(old) === JSON.stringify(draft)) {
        return [];
      }
      // Ausgeschaltet und falsch ausgefüllt: Es gilt weiter, was vorher da stand
      const valid = draft.on || check([{ ...draft, on: true }], before).length === 0;
      const { prefix, next } = valid ? draft : old;
      // Unverändert zählt der Server weiter; ein neues Präfix beginnt mit der gezeigten Nummer
      const keeps = (next === old.next && prefix.trim() === old.prefix) || Number(next) > COUNT_MAX;
      return [
        {
          kind: draft.kind,
          on: draft.on,
          prefix: prefix.trim(),
          digits: Number(draft.digits),
          next: keeps ? null : Number(next),
        },
      ];
    });
    return changed.length > 0 ? saveCableNumbers(changed) : Promise.resolve();
  };
  return (
    <EditDialog
      title="Kabelnummern ändern"
      dirty={dirty}
      state={state}
      onSubmit={() => state.save(check(drafts, before), send)}
      onCancel={onCancel}
    >
      <RequiredNote />
      <ErrorSummary problems={state.problems} />
      <p className="small field-wide">
        Gilt für neue Kabel. Vorhandene behalten, was bei ihnen steht. Nach 9999 geht es mit 10000
        weiter.
      </p>
      {drafts.map((draft) => (
        <fieldset key={draft.kind} className="cable-number-kind field-wide">
          <legend className="field-label">{draft.name}</legend>
          <label className="check-label">
            <input
              type="checkbox"
              className="check"
              checked={draft.on}
              onChange={(event) => change(draft.kind, { on: event.target.checked })}
            />
            Nummern vergeben
          </label>
          {draft.on && (
            <div className="form-grid">
              <TextField
                id={`nummer-praefix-${draft.kind}`}
                label="Präfix"
                about={draft.name}
                required
                max={10}
                value={draft.prefix}
                problems={state.problems}
                onChange={(prefix) => change(draft.kind, { prefix })}
              />
              <FixedChoice<Draft["digits"]>
                label="Stellen"
                value={draft.digits}
                options={DIGITS}
                onChange={(digits) => change(draft.kind, { digits })}
              />
              <TextField
                id={`nummer-ab-${draft.kind}`}
                label="Nächste Nummer"
                about={draft.name}
                required
                numeric
                max={6}
                hint="Schon vergebene Nummern lässt die Werkbank aus."
                value={draft.next}
                problems={state.problems}
                onChange={(next) => change(draft.kind, { next })}
              />
            </div>
          )}
          {draft.on && !problemFor(check(drafts, before), `nummer-ab-${draft.kind}`) && (
            <p className="small" role="status">
              So sehen die Nummern aus:{" "}
              <strong>
                {draft.prefix.trim()}
                {String(Number(draft.next)).padStart(Number(draft.digits), "0")}
              </strong>
            </p>
          )}
        </fieldset>
      ))}
    </EditDialog>
  );
}

/** Verwaltung › Rack-Modelle: Wie neue Kabel heißen, je Art. */
export function CableNumbersSection({
  editing,
  onEdit,
  onClose,
  onSaved,
}: {
  /** Das Fenster ist offen */
  editing: boolean;
  onEdit: () => void;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [numbers, setNumbers] = useState<CableNumbers | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let active = true;
    fetchCableNumbers().then(
      (result) => active && setNumbers(result),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [round]);
  return (
    <section className="panel rack-section" aria-labelledby="kabelnummern">
      <div className="rack-head">
        <h2 id="kabelnummern">
          Kabelnummern <InfoTip term="racks.kabelnummer" />
        </h2>
        {numbers?.can_edit && (
          <button type="button" className="button button-secondary" onClick={onEdit}>
            Kabelnummern ändern
          </button>
        )}
      </div>
      {failed && <p role="alert">Die Kabelnummern konnten nicht geladen werden.</p>}
      {!failed && !numbers && <Loading />}
      {numbers && (
        <ul className="rack-fields">
          {numbers.ranges.map((row) => (
            <li key={row.kind}>
              <div>
                <strong>{row.kind_text}</strong>
                <div className="small">
                  {row.on ? `Das nächste Kabel heißt ${row.example}.` : "Ohne Nummer"}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && numbers?.can_edit && (
        <NumbersForm
          numbers={numbers}
          onCancel={onClose}
          onSaved={() => {
            setRound((current) => current + 1);
            onSaved("Die Kabelnummern sind gespeichert.");
          }}
        />
      )}
    </section>
  );
}
