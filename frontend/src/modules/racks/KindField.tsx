import { Field, Segmented } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { isActive, ruleOf } from "./activity";
import type { Kind } from "./api";

const ALWAYS = {
  aktiv: "Aktiv: mit Firmware, Wartung und IP-Adressen.",
  passiv: "Passiv: ohne Firmware, Wartung und IP-Adressen.",
};
const SECTIONS: { label: string; rules: Kind["rule"][] }[] = [
  { label: "Aktiv", rules: ["aktiv"] },
  { label: "Passiv", rules: ["passiv"] },
  { label: "Je nach Gerät", rules: ["anschluss", "wahl"] },
];

export interface KindChoice {
  kind: string;
  /** nur bei „Sonstiges“ von Bedeutung */
  passive: boolean;
}

/** Art eines Geräts oder Modells, nach aktiv und passiv sortiert; bei „Sonstiges“ steht es zur Wahl. */
export function KindField({
  value,
  kinds,
  network,
  label = "Art",
  id,
  error = null,
  empty = false,
  wide = false,
  onChange,
}: {
  value: KindChoice;
  kinds: readonly Kind[];
  /** Hat einen Netzwerkanschluss; null: je Gerät verschieden */
  network: boolean | null;
  label?: string;
  /** Mit Kennung ist die Wahl Pflicht */
  id?: string;
  error?: string | null;
  /** Anfangs ist noch keine gewählt */
  empty?: boolean;
  wide?: boolean;
  onChange: (value: KindChoice) => void;
}) {
  const { kind, passive } = value;
  const rule = ruleOf(kinds, kind);
  const state = isActive(kinds, kind, { passive, network: network ?? false }) ? "aktiv" : "passiv";
  const hint =
    rule !== "anschluss"
      ? ALWAYS[state]
      : network === null
        ? "Aktiv, wenn das Gerät einen Netzwerkanschluss hat, sonst passiv."
        : network
          ? "Aktiv, weil sie einen Netzwerkanschluss hat."
          : "Passiv, solange sie keinen Netzwerkanschluss hat.";
  return (
    <>
      <Field
        label={label}
        info={<InfoTip term="racks.aktiv" />}
        id={id}
        required={id !== undefined}
        error={error}
        wide={wide}
        hint={kind === "" ? undefined : hint}
      >
        {(control) => (
          <select
            {...control}
            value={kind}
            onChange={(event) => onChange({ kind: event.target.value, passive })}
          >
            {empty && <option value="">bitte wählen</option>}
            {SECTIONS.map((section) => (
              <optgroup key={section.label} label={section.label}>
                {kinds
                  .filter((entry) => section.rules.includes(entry.rule))
                  .map((entry) => (
                    <option key={entry.key} value={entry.key}>
                      {entry.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        )}
      </Field>
      {kind !== "" && rule === "wahl" && (
        <Segmented<"aktiv" | "passiv">
          label="Aktiv oder passiv"
          wide={wide}
          value={passive ? "passiv" : "aktiv"}
          options={[
            { value: "aktiv", label: "Aktiv" },
            { value: "passiv", label: "Passiv" },
          ]}
          onChange={(next) => onChange({ kind, passive: next === "passiv" })}
        />
      )}
    </>
  );
}
