import { Field } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { FIBERS } from "./fiber";

/** Fasertyp einer festen Leitung oder eines Patchkabels, nur bei LWL */
export function FiberField({
  value,
  onChange,
}: {
  /** null: noch nichts gewählt, bei mehreren auf einmal */
  value: string | null;
  onChange: (value: string) => void;
}) {
  return (
    <Field
      label={value === null ? "Fasertyp" : "Fasertyp (freiwillig)"}
      info={<InfoTip term="racks.fasertyp" />}
      hint="Steht auf dem Mantel. Gelb ist meist Singlemode."
      wide
    >
      {(control) => (
        <select
          {...control}
          value={value ?? "-"}
          onChange={(event) => onChange(event.target.value)}
        >
          {value === null && <option value="-">bitte wählen</option>}
          <option value="">nicht angegeben</option>
          {FIBERS.map((fiber) => (
            <option key={fiber.value} value={fiber.value}>
              {fiber.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
