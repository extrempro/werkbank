/**
 * Knöpfe einer Maske, in der man oft mehrere nacheinander anlegt: Der zweite lässt das Fenster
 * für den nächsten Eintrag offen; `CreatedNote` steht dann oben in der leeren Maske.
 */
export function CreateActions({
  label,
  nextLabel,
  busy,
  onNext,
}: {
  /** Hauptaktion, z. B. „Gerät anlegen“ */
  label: string;
  /** z. B. „Anlegen und nächstes eintragen“ */
  nextLabel: string;
  busy: boolean;
  onNext: () => void;
}) {
  return (
    <>
      <button type="submit" className="button button-primary" disabled={busy}>
        {label}
      </button>
      <button type="button" className="button button-secondary" disabled={busy} onClick={onNext}>
        {nextLabel}
      </button>
    </>
  );
}

/** Rückmeldung zum eben angelegten Eintrag, oben in der Maske für den nächsten. */
export function CreatedNote({ text }: { text: string | null | undefined }) {
  return text ? (
    <p role="status" className="hint-box hint-ok">
      {text}
    </p>
  ) : null;
}
