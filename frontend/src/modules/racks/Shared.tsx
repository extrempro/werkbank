import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { FixedChoice } from "../../components/ListChoice";

/** Marke gemeinsam genutzter Geräte, dort, wo sonst die zuständige Abteilung steht */
export function SharedTag({ small = false }: { small?: boolean }) {
  return (
    <span className={`dept-tag shared-tag${small ? " is-small" : ""}`}>
      <span className="dept-avatar" aria-hidden="true">
        <Icon name="benutzer" small />
      </span>
      <span>Gemeinsam</span>
    </span>
  );
}

const ONLY_ADMIN = "Einem Bereich zuordnen kann es nur, wer „Racks & Kabel“ verwaltet.";

/** Gehört das Gerät zu einem Bereich oder nutzen es alle gemeinsam? */
export function SharedField({
  value,
  locked = false,
  warn = false,
  onChange,
}: {
  value: boolean;
  /** Schon gemeinsam, und zurück holt es nur, wer verwaltet */
  locked?: boolean;
  /** Ein vorhandenes Gerät wird gerade gemeinsam: Das nimmt die Person selbst nicht zurück */
  warn?: boolean;
  onChange: (value: boolean) => void;
}) {
  if (locked) {
    return (
      <div className="field field-wide">
        <span className="field-label">Wer pflegt das Gerät?</span>
        <SharedTag />
        <span className="small">Jeder, der einen Bereich pflegt. {ONLY_ADMIN}</span>
      </div>
    );
  }
  return (
    <FixedChoice<"bereich" | "gemeinsam">
      label="Wer pflegt das Gerät?"
      wide
      hint={
        value ? (
          <>
            Jeder, der einen Bereich pflegt, darf es einbauen, umsetzen und ausbauen. Es hat keine
            zuständige Abteilung.{warn && ` ${ONLY_ADMIN}`} <InfoTip term="racks.gemeinsam" />
          </>
        ) : (
          "Nur wer den Bereich pflegt, darf es ändern."
        )
      }
      value={value ? "gemeinsam" : "bereich"}
      options={[
        { value: "bereich", label: "ein Bereich" },
        { value: "gemeinsam", label: "gemeinsam genutzt" },
      ]}
      onChange={(next) => onChange(next === "gemeinsam")}
    />
  );
}

/** Gemeinsames Gerät, an dem noch etwas steckt: was deshalb nicht geht */
export function LockNote({
  cables,
  text,
  more = "",
}: {
  cables: number;
  /** Was gesperrt ist, z. B. „Ausbauen darf“ */
  text: string;
  more?: string;
}) {
  return (
    <p className="hint-box hint-warn field-wide" role="status">
      {cables === 0
        ? "Hier ist noch etwas angeschlossen."
        : cables === 1
          ? "Hier steckt noch 1 Kabel."
          : `Hier stecken noch ${cables} Kabel.`}{" "}
      {text} dieses gemeinsame Gerät dann nur, wer „Racks & Kabel“ verwaltet.{more && ` ${more}`}
    </p>
  );
}

/** Viele Geräte auf einmal gemeinsam nutzen */
export const SharedNote = ({ manage }: { manage: boolean }) => (
  <p className="small field-wide">
    Bereich und zuständige Abteilung entfallen. Danach darf jeder die Geräte ändern, der einen
    Bereich pflegt.{!manage && ` ${ONLY_ADMIN}`}
  </p>
);
