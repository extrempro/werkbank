import { Field, problemFor, Segmented, type Problem } from "../../components/Field";
import { ListChoice } from "../../components/ListChoice";
import { today, WHEREABOUTS_LABELS, type RetireInput, type Whereabouts } from "./api";

/* Angaben zum Ausmustern: auf der Seite des Geräts und im Vorgang „Nicht mehr in NinjaOne“. */

export interface RetireDraft {
  reasonId: string;
  whereabouts: Whereabouts | "";
  day: string;
  wiped: boolean;
  note: string;
}

export function emptyRetire(): RetireDraft {
  return { reasonId: "", whereabouts: "", day: today(), wiped: false, note: "" };
}

export function retireProblems(draft: RetireDraft, hasStorage: boolean): Problem[] {
  const problems: Problem[] = [];
  if (!draft.reasonId) {
    problems.push({ id: "ausmustern-grund", label: "Grund", text: "Wähle einen Grund." });
  }
  if (!draft.whereabouts) {
    problems.push({ id: "ausmustern-verbleib", label: "Verbleib", text: "Wähle den Verbleib." });
  }
  if (!draft.day) {
    problems.push({ id: "ausmustern-datum", label: "Datum", text: "Trag ein Datum ein." });
  }
  if (hasStorage && !draft.wiped) {
    problems.push({
      id: "ausmustern-geloescht",
      label: "Datenträger",
      text: "Bestätige, dass der Datenträger gelöscht oder vernichtet ist.",
    });
  }
  return problems;
}

/** Angaben für den Server; null, solange etwas fehlt. */
export function retireInput(draft: RetireDraft, hasStorage: boolean): RetireInput | null {
  if (!draft.whereabouts || retireProblems(draft, hasStorage).length > 0) {
    return null;
  }
  return {
    reason_id: Number(draft.reasonId),
    whereabouts: draft.whereabouts,
    retired_on: draft.day,
    wiped: hasStorage && draft.wiped,
    note: draft.note.trim(),
  };
}

export function retireConfirm(name: string) {
  return {
    title: `„${name}“ ausmustern?`,
    text: "Das Gerät verschwindet aus der Liste „Im Bestand“ und bleibt mit seinem Verlauf unter „Ausgemustert“ erhalten.",
  };
}

export function RetireFields({
  draft,
  onChange,
  reasons,
  hasStorage,
  problems,
  disabled = false,
}: {
  draft: RetireDraft;
  onChange: (next: RetireDraft) => void;
  reasons: readonly { id: number; name: string }[];
  /** Das Gerät hat einen Datenträger, der gelöscht sein muss */
  hasStorage: boolean;
  problems: Problem[];
  disabled?: boolean;
}) {
  const set = (part: Partial<RetireDraft>) => onChange({ ...draft, ...part });
  return (
    <>
      <div className="form-grid">
        <ListChoice
          label="Grund"
          id="ausmustern-grund"
          required
          unit="Gründe"
          placeholder="Grund …"
          options={reasons.map((reason) => ({ id: reason.id, label: reason.name }))}
          value={draft.reasonId}
          onChange={(reasonId) => set({ reasonId })}
          error={problemFor(problems, "ausmustern-grund")}
        />
        <Segmented
          label="Verbleib"
          id="ausmustern-verbleib"
          required
          wide
          value={draft.whereabouts}
          options={(Object.keys(WHEREABOUTS_LABELS) as Whereabouts[]).map((key) => ({
            value: key,
            label: WHEREABOUTS_LABELS[key],
          }))}
          onChange={(whereabouts) => set({ whereabouts })}
          error={problemFor(problems, "ausmustern-verbleib")}
        />
        <Field
          label="Datum"
          id="ausmustern-datum"
          required
          error={problemFor(problems, "ausmustern-datum")}
        >
          {(control) => (
            <input
              {...control}
              type="date"
              value={draft.day}
              max={today()}
              disabled={disabled}
              onChange={(event) => set({ day: event.target.value })}
            />
          )}
        </Field>
      </div>
      {hasStorage && (
        <label className="check-label">
          <input
            id="ausmustern-geloescht"
            type="checkbox"
            checked={draft.wiped}
            disabled={disabled}
            aria-invalid={problemFor(problems, "ausmustern-geloescht") ? true : undefined}
            onChange={(event) => set({ wiped: event.target.checked })}
          />
          Der Datenträger ist gelöscht oder vernichtet.
        </label>
      )}
      <Field label="Notiz" hint="freiwillig, z. B. Nummer des Entsorgungsnachweises">
        {(control) => (
          <input
            {...control}
            type="text"
            value={draft.note}
            maxLength={300}
            disabled={disabled}
            onChange={(event) => set({ note: event.target.value })}
          />
        )}
      </Field>
    </>
  );
}
