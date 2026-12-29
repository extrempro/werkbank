import { useState } from "react";
import { errorText } from "../../api";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { useDirty } from "../../components/useDirty";
import { setLeaveGuard } from "../../router";
import { createParent, updateParent, type ParentNet } from "./parentsApi";
import {
  PlaceFields,
  placementOf,
  placeOf,
  placeProblems,
  type PlaceOptions,
  type PlaceState,
} from "./PlaceFields";
import { CIDR_RE } from "./subnetsApi";

/** Ein übergeordnetes Netz trägt nur eine Abteilung, keine Stelle wie manche älteren Netze. */
export function parentPlace(parent: ParentNet | null, options: PlaceOptions): PlaceState {
  const place = placeOf(parent && { ...parent, responsible: null }, options);
  return parent ? { ...place, department: String(parent.department?.id ?? "") } : place;
}

/** Übergeordnetes Netz anlegen oder ändern (im Fenster). */
export function ParentForm({
  parent,
  options,
  onSaved,
  onCancel,
}: {
  parent: ParentNet | null;
  options: PlaceOptions;
  onSaved: (id: number, cidr: string) => void;
  onCancel: () => void;
}) {
  const [cidr, setCidr] = useState(parent?.cidr ?? "");
  const [name, setName] = useState(parent?.name ?? "");
  const [note, setNote] = useState(parent?.note ?? "");
  const [place, setPlace] = useState(() => parentPlace(parent, options));
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useDirty([cidr, name, note, JSON.stringify(place)]);

  const save = () => {
    const clean = cidr.trim();
    const found: Problem[] = [];
    if (!CIDR_RE.test(clean)) {
      found.push({
        id: "uebergeordnet-cidr",
        label: "Netz",
        text: "Trag das Netz mit Präfix ein, z. B. 10.0.0.0/16.",
      });
    }
    if (name.trim() === "") {
      found.push({ id: "uebergeordnet-name", label: "Name", text: "Gib ihm einen Namen." });
    }
    found.push(...placeProblems(place, options, "uebergeordnet"));
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    const input = { cidr: clean, name: name.trim(), note, ...placementOf(place) };
    setBusy(true);
    setFailure(null);
    (parent ? updateParent(parent.id, input) : createParent(input)).then(
      ({ id }) => {
        setLeaveGuard(null);
        onSaved(id, clean);
      },
      (problem: unknown) => {
        setFailure(errorText(problem, "Das übergeordnete Netz ließ sich nicht speichern."));
        setBusy(false);
      },
    );
  };

  return (
    <FormDialog
      title={parent ? `${parent.cidr} bearbeiten` : "Übergeordnetes Netz anlegen"}
      sub="Es gliedert nur. Netze, die darin liegen, ordnen sich von selbst ein."
      dirty={dirty}
      busy={busy}
      error={failure}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          {parent ? "Änderungen speichern" : "Übergeordnetes Netz anlegen"}
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <div className="form-grid">
        <Field
          label="Netz"
          id="uebergeordnet-cidr"
          required
          hint="Adresse und Präfix, z. B. 10.0.0.0/16."
          error={problemFor(problems, "uebergeordnet-cidr")}
        >
          {(control) => (
            <input
              {...control}
              className={`${control.className} mono`}
              type="text"
              value={cidr}
              maxLength={50}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setCidr(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Name"
          id="uebergeordnet-name"
          required
          hint="Was darin zusammengehört, z. B. „Gebäude A“."
          error={problemFor(problems, "uebergeordnet-name")}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              value={name}
              maxLength={120}
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
      </div>
      <PlaceFields
        kind="uebergeordnet"
        place={place}
        options={options}
        problems={problems}
        onChange={setPlace}
      />
      <Field label="Notiz (freiwillig)" wide>
        {(control) => (
          <textarea
            {...control}
            rows={3}
            value={note}
            maxLength={2000}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
      </Field>
    </FormDialog>
  );
}
