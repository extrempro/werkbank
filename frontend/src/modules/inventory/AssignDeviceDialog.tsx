import { useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { Segmented } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { setLeaveGuard } from "../../router";
import { setHolder, type LookupItem } from "./api";
import { LookupPicker } from "./LookupPicker";

/** Wohin das Gerät kommt: genau eins von beiden */
export interface AssignTarget {
  label: string;
  positionId?: number;
  workplaceId?: number;
}

/** Freies Gerät direkt von der Stelle oder vom Arbeitsplatz aus zuordnen. */
export function AssignDeviceDialog({
  sub,
  targets,
  wish,
  onDone,
  onClose,
}: {
  /** z. B. „Sachbearbeitung Einkauf, Ina Beispiel“ */
  sub: string;
  /** Das erste ist vorausgewählt */
  targets: readonly AssignTarget[];
  /** Zeile der Vorlage, die offen ist */
  wish?: { label: string; kinds: readonly string[] };
  onDone: (text: string) => void;
  onClose: () => void;
}) {
  const [device, setDevice] = useState<LookupItem | null>(null);
  const [index, setIndex] = useState("0");
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    const target = targets[Number(index)];
    if (!device || !target) {
      return;
    }
    setBusy(true);
    setError(null);
    // Angeboten werden nur freie Geräte: War es inzwischen vergeben, lehnt der Server ab
    setHolder(
      { id: device.id, position_id: null, workplace_id: null },
      {
        position_id: target.positionId ?? null,
        workplace_id: target.workplaceId ?? null,
        room_id: null,
      },
    ).then(
      () => {
        setLeaveGuard(null);
        onDone(`${device.label} ist zugeordnet: ${target.label}.`);
      },
      (problem: unknown) => {
        setError(errorText(problem, "Das Gerät konnte nicht zugeordnet werden."));
        setBusy(false);
      },
    );
  };

  return (
    <FormDialog
      title={wish ? `${wish.label} zuordnen` : "Gerät zuordnen"}
      sub={sub}
      narrow
      dirty={device !== null}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={onSubmit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Zuordnen
        </button>
      }
    >
      <LookupPicker
        kind="hardware"
        free
        arts={wish?.kinds}
        label="Freies Gerät"
        required
        placeholder="Art, Modell, Inventar- oder Seriennummer …"
        hint={
          wish
            ? `Freie Geräte, die zur Vorlage passen: ${wish.kinds.join(", ")}.`
            : "Angeboten werden Geräte, die niemandem zugeordnet, nicht verliehen und nicht reserviert sind."
        }
        error={tried && !device ? "Wähle ein Gerät." : null}
        value={device}
        onChange={setDevice}
      />
      {targets.length > 1 && (
        <Segmented
          label="Gehört zu"
          value={index}
          options={targets.map((target, at) => ({ value: String(at), label: target.label }))}
          onChange={setIndex}
          hint="Was die Person bei einem Umzug mitnimmt, gehört zur Stelle. Was am Tisch bleibt, gehört zum Arbeitsplatz."
        />
      )}
      <p className="small">
        {targets[Number(index)]?.workplaceId
          ? "Als Standort gilt danach der Raum des Arbeitsplatzes."
          : "Als Standort gilt danach der Arbeitsplatz der Stelle."}
      </p>
    </FormDialog>
  );
}
