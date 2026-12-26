import { useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { ComboField } from "../../components/ComboField";
import { ChoiceCards } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { IconButton } from "../../components/IconButton";
import {
  fetchFromNetbox,
  searchNetbox,
  type NetboxChoice,
  type NetboxFetched,
  type NetboxItem,
} from "./api";

const CHOICES: readonly { value: NetboxChoice; label: string; hint: string }[] = [
  { value: "geraete", label: "Einzelne Geräte", hint: "Mit dem Rack, in dem sie stecken." },
  { value: "racks", label: "Racks", hint: "Mit allen Geräten darin." },
  { value: "standorte", label: "Standorte", hint: "Alle Racks und Geräte dort." },
  { value: "alles", label: "Alles", hint: "Alle Racks und Geräte aus NetBox." },
];
const WORDS = {
  geraete: { label: "Gerät hinzufügen", unit: "Geräte", list: "Gewählte Geräte" },
  racks: { label: "Rack hinzufügen", unit: "Racks", list: "Gewählte Racks" },
  standorte: { label: "Standort hinzufügen", unit: "Standorte", list: "Gewählte Standorte" },
};
/** Wie der Server */
const MAX = 50;

/** Stacks, von denen nur ein Teil gewählt ist, und wie viele Geräte dazu fehlen */
function openStacks(chosen: readonly NetboxItem[]): { names: string[]; missing: number } {
  const found = new Map<number, { name: string; missing: number }>();
  for (const { stack } of chosen) {
    if (stack) {
      const missing = found.get(stack.id)?.missing ?? stack.count;
      found.set(stack.id, { name: stack.name, missing: missing - 1 });
    }
  }
  const open = [...found.values()].filter((stack) => stack.missing > 0);
  return {
    names: open.map((stack) => stack.name),
    missing: open.reduce((sum, stack) => sum + stack.missing, 0),
  };
}

/** „Aus NetBox holen“: auswählen, was kommen soll. Danach folgt dieselbe Vorschau wie bei Dateien. */
export function NetboxDialog({
  onFetched,
  onClose,
}: {
  onFetched: (fetched: NetboxFetched) => void;
  onClose: () => void;
}) {
  const [choice, setChoice] = useState<NetboxChoice>("geraete");
  const [chosen, setChosen] = useState<NetboxItem[]>([]);
  const [onlyNew, setOnlyNew] = useState(false);
  const [wholeStacks, setWholeStacks] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const stacks = openStacks(chosen);
  const words = choice === "alles" ? null : WORDS[choice];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (words && chosen.length === 0) {
      setMissing(true);
      return;
    }
    setBusy(true);
    setFailure(null);
    // Einzelne Geräte sind ausdrücklich gewählt, da fällt nichts weg
    const skip = onlyNew && choice !== "geraete";
    fetchFromNetbox(choice, words ? chosen.map((item) => Number(item.id)) : [], {
      onlyNew: skip,
      wholeStacks: wholeStacks && stacks.missing > 0,
    })
      .then((fetched) => {
        if (fetched.files.length > 0) {
          onFetched(fetched);
          return;
        }
        setFailure(
          [
            skip
              ? "Hier gibt es in NetBox nichts Neues."
              : "Hier gibt es in NetBox keine Racks und Geräte.",
            ...fetched.notes,
          ].join(" "),
        );
        setBusy(false);
      })
      .catch((problem: unknown) => {
        setFailure(errorText(problem, "Aus NetBox ließ sich nichts holen."));
        setBusy(false);
      });
  };

  return (
    <FormDialog
      title="Aus NetBox holen"
      sub="Modelle, Anschlüsse und Kabel kommen mit. Danach siehst du die Vorschau, geändert wird noch nichts."
      // Die Auswahl ist schnell wiederholt, dafür lohnt keine Rückfrage
      dirty={false}
      busy={busy}
      error={failure}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Holen
        </button>
      }
      summary={
        busy ? (
          <p role="status">NetBox wird gelesen. Das kann bis zu einer Minute dauern …</p>
        ) : undefined
      }
    >
      <ChoiceCards
        legend="Was soll kommen?"
        value={choice}
        options={CHOICES}
        onChange={(value) => {
          setChoice(value);
          setChosen([]);
          setMissing(false);
          setFailure(null);
        }}
      />
      {words && (
        <div className="field-wide exchange-netbox-pick">
          {chosen.length < MAX && (
            <ComboField<NetboxItem>
              key={choice}
              label={words.label}
              value={null}
              onChange={(item) => {
                if (item) {
                  setChosen((current) => [...current, item]);
                  setMissing(false);
                }
              }}
              search={(query) => searchNetbox(choice, query)}
              exclude={chosen.map((item) => item.id)}
              unit={words.unit}
              placeholder="Name …"
              required
              hint={`Höchstens ${MAX} auf einmal.`}
              error={missing ? "Wähl mindestens einen Eintrag aus NetBox." : null}
              nothingFound={() => "In NetBox nichts gefunden."}
            />
          )}
          {chosen.length > 0 && (
            <ul className="plain ticket-upload-list" aria-label={words.list}>
              {chosen.map((item) => (
                <li key={item.id} className="file-drop-card">
                  <span className="file-drop-name">
                    <strong>{item.label}</strong>
                    {item.detail && <span className="small">{item.detail}</span>}
                  </span>
                  <IconButton
                    icon="schliessen"
                    label={`${item.label} entfernen`}
                    disabled={busy}
                    onClick={() => setChosen((current) => current.filter((one) => one !== item))}
                  />
                </li>
              ))}
            </ul>
          )}
          {stacks.missing > 0 && (
            <div className="hint-box">
              <p>
                {stacks.names.length === 1
                  ? `Vom Stack „${stacks.names[0]}“ ist nur ein Teil gewählt.`
                  : `Von diesen Stacks ist nur ein Teil gewählt: ${stacks.names.join(", ")}.`}
              </p>
              <label className="check-label">
                <input
                  type="checkbox"
                  className="check"
                  checked={wholeStacks}
                  disabled={busy}
                  onChange={(event) => setWholeStacks(event.target.checked)}
                />
                {stacks.names.length === 1 ? "Ganzen Stack holen" : "Ganze Stacks holen"},{" "}
                {stacks.missing === 1 ? "1 weiteres Gerät" : `${stacks.missing} weitere Geräte`}
              </label>
            </div>
          )}
        </div>
      )}
      {choice !== "geraete" && (
        <label className="check-label field-wide">
          <input
            type="checkbox"
            className="check"
            checked={onlyNew}
            disabled={busy}
            onChange={(event) => setOnlyNew(event.target.checked)}
          />
          Nur, was noch nicht übernommen ist
        </label>
      )}
    </FormDialog>
  );
}
