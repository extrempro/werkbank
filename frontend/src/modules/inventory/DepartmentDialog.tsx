import { useState } from "react";
import { errorText } from "../../api";
import { ColorChoice } from "../../components/ColorChoice";
import { DeptTag } from "../../components/DeptTag";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { useDirty } from "../../components/useDirty";
import { PALETTE_OPTIONS, paletteColor } from "../../palette";
import { setLeaveGuard } from "../../router";
import { updateEntry, type DepartmentRef } from "./api";

/** Name, Farbe und Kürzel einer Abteilung ändern, dieselben Angaben wie in den Stammdaten */
export function DepartmentDialog({
  department,
  onSaved,
  onClose,
}: {
  department: DepartmentRef;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(department.name);
  const [short, setShort] = useState(department.short);
  const [color, setColor] = useState(paletteColor(department.color));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const dirty = useDirty([name, short, color]);
  const all: Problem[] = [
    ...(name.trim()
      ? []
      : [{ id: "abteilung-name", label: "Name", text: "Bitte trag einen Namen ein." }]),
    ...(short.trim()
      ? []
      : [{ id: "abteilung-kuerzel", label: "Kürzel", text: "Bitte trag ein Kürzel ein." }]),
  ];
  const problems = tried ? all : [];

  const save = () => {
    setTried(true);
    if (all.length > 0) {
      return;
    }
    setBusy(true);
    setError(null);
    updateEntry("departments", department.id, {
      name: name.trim(),
      color,
      short: short.trim(),
    }).then(
      () => {
        setLeaveGuard(null);
        onSaved();
      },
      (problem: unknown) => {
        setError(errorText(problem, "Die Abteilung konnte nicht gespeichert werden."));
        setBusy(false);
      },
    );
  };

  return (
    <FormDialog
      title={`${department.name} bearbeiten`}
      dirty={dirty}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Änderungen speichern
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <div className="form-grid">
        <Field
          label="Name"
          id="abteilung-name"
          required
          error={problemFor(problems, "abteilung-name")}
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
        <Field
          label="Kürzel"
          id="abteilung-kuerzel"
          required
          hint="bis zu 3 Zeichen, nur einmal vergeben"
          error={problemFor(problems, "abteilung-kuerzel")}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              value={short}
              maxLength={3}
              autoComplete="off"
              onChange={(event) => setShort(event.target.value.toUpperCase())}
            />
          )}
        </Field>
        <ColorChoice legend="Farbe" value={color} options={PALETTE_OPTIONS} onChange={setColor} />
      </div>
      <p className="role-preview">
        So sieht sie aus:{" "}
        <DeptTag department={{ name: name.trim() || department.name, color, short }} />
      </p>
      <p className="form-effect">
        <strong>Wirkt auf:</strong> alle Listen und Seiten, auf denen die Abteilung steht, auch die
        Lizenzverwaltung.
      </p>
    </FormDialog>
  );
}
