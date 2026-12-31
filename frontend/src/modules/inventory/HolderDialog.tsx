import { useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { Segmented } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { setLeaveGuard } from "../../router";
import { locationItem, setHolder, type Hardware, type HolderRef, type LookupItem } from "./api";
import { LookupPicker } from "./LookupPicker";

type Goal = HolderRef["kind"] | "";

const GOALS: { value: Goal; label: string }[] = [
  { value: "stelle", label: "Stelle" },
  { value: "arbeitsplatz", label: "Arbeitsplatz" },
  { value: "", label: "Niemandem" },
];

/** Vom Gerät aus nur die Zuordnung ändern, ohne die ganze Maske. */
export function HolderDialog({
  device,
  onDone,
  onClose,
}: {
  device: Hardware;
  onDone: (next: Hardware) => void;
  onClose: () => void;
}) {
  // Der eigene Raum steht schon da, sonst ginge er bei „Niemandem“ unbemerkt verloren
  const [before] = useState(() => (device.location ? locationItem(device.location) : null));
  const [goal, setGoal] = useState<Goal>(device.holder_ref?.kind ?? "stelle");
  const [holder, setHolderItem] = useState<LookupItem | null>(null);
  const [room, setRoom] = useState<LookupItem | null>(before);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const missing = goal === "stelle" ? "Wähle die Stelle." : "Wähle den Arbeitsplatz.";

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (goal !== "" && !holder) {
      return;
    }
    setBusy(true);
    setError(null);
    setHolder(device, {
      position_id: goal === "stelle" ? (holder?.id ?? null) : null,
      workplace_id: goal === "arbeitsplatz" ? (holder?.id ?? null) : null,
      room_id: goal === "" ? (room?.id ?? null) : null,
    }).then(
      (next) => {
        setLeaveGuard(null);
        onDone(next);
      },
      (problem: unknown) => {
        setError(errorText(problem, "Die Zuordnung konnte nicht geändert werden."));
        setBusy(false);
      },
    );
  };

  return (
    <FormDialog
      title={device.holder_ref ? "Zuordnung ändern" : "Gerät zuordnen"}
      sub={`${device.label}, bisher ${device.holder_ref?.label ?? "niemandem zugeordnet"}`}
      narrow
      dirty={holder !== null || room !== before || goal !== (device.holder_ref?.kind ?? "stelle")}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={onSubmit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          {device.holder_ref ? "Zuordnung speichern" : "Zuordnen"}
        </button>
      }
    >
      <Segmented
        label="Gehört zu"
        value={goal}
        options={GOALS}
        hint="Was die Person bei einem Umzug mitnimmt, gehört zur Stelle. Was am Tisch bleibt, gehört zum Arbeitsplatz."
        onChange={(next) => {
          setGoal(next);
          setHolderItem(null);
          setRoom(before);
          setTried(false);
        }}
      />
      {goal !== "" && (
        <LookupPicker
          key={goal}
          kind={goal === "stelle" ? "position" : "workplace"}
          label={goal === "stelle" ? "Neue Stelle" : "Neuer Arbeitsplatz"}
          required
          placeholder="Nummer, Name, Person oder Raum …"
          hint="Der Standort kommt danach von dort."
          error={tried && !holder ? missing : null}
          value={holder}
          onChange={setHolderItem}
        />
      )}
      {goal === "" && (
        <LookupPicker
          key="raum"
          kind="room"
          label="Liegt danach in"
          placeholder="Raum, Etage oder Standort …"
          hint="Zum Beispiel der Lagerraum. Leer lassen: kein Raum."
          value={room}
          onChange={setRoom}
        />
      )}
    </FormDialog>
  );
}
