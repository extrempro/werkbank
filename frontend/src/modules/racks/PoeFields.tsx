import { Field } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import type { PoeStandard } from "./api";
import { poeChoices, STANDARDS, type PoeChoice } from "./poe";

/** PoE und Standard, für eine Gruppe von Anschlüssen oder einen einzelnen. */
export function PoeFields({
  role,
  standard,
  deviceKind,
  info = false,
  onChange,
}: {
  role: PoeChoice;
  standard: PoeStandard;
  deviceKind: string;
  /** Erklärung zeigen; in Listen nur beim ersten Feld */
  info?: boolean;
  onChange: (values: { role?: PoeChoice; standard?: PoeStandard }) => void;
}) {
  return (
    <>
      <Field label="PoE" info={info ? <InfoTip term="racks.poe" /> : undefined}>
        {(control) => (
          <select
            {...control}
            value={role}
            onChange={(event) => onChange({ role: event.target.value as PoeChoice })}
          >
            {role === "gemischt" && <option value="gemischt">je Anschluss verschieden</option>}
            {poeChoices(deviceKind).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        )}
      </Field>
      {(role === "liefert" || role === "braucht") && (
        <Field label="Standard (freiwillig)">
          {(control) => (
            <select
              {...control}
              value={standard}
              onChange={(event) => onChange({ standard: event.target.value as PoeStandard })}
            >
              {Object.entries(STANDARDS).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
    </>
  );
}
