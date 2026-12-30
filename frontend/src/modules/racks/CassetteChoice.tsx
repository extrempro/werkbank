import { useState } from "react";
import { FixedChoice } from "../../components/ListChoice";
import type { Cassette, Frame } from "./api";
import { CassetteFront } from "./CassetteFront";
import { cassetteText, reachHint, usable, type Seat } from "./cassettes";

/** „Verbinden“: womit? Mit einer freien Kassette aus einem Rahmen oder mit einem losen Patchkabel. */
export function CassetteChoice({
  frames,
  kind,
  ends,
  value,
  onChange,
}: {
  /** Rahmen im Raum, in denen eine passende Kassette frei ist */
  frames: readonly Frame[];
  kind: string;
  /** die beiden Geräte */
  ends: readonly Seat[];
  /** null: loses Patchkabel */
  value: Cassette | null;
  onChange: (value: Cassette | null) => void;
}) {
  const owner = frames.find(({ cassettes }) => cassettes.some(({ id }) => id === value?.id));
  const near = frames.find(({ rack_id }) => rack_id === ends[0]?.rack_id);
  const [wanted, setWanted] = useState<number | null>(null);
  const frame = owner ?? frames.find(({ id }) => id === wanted) ?? near ?? frames[0];
  if (!frame) {
    return null;
  }
  const free = frame.cassettes.filter((cassette) => usable(cassette, kind));
  const hint = value && owner ? reachHint(value, owner, ends) : "";
  return (
    <div
      className="field-wide target-device cassette-choice"
      role="group"
      aria-label="Kabel aus einem Kassettenrahmen"
    >
      {frames.length > 1 ? (
        <FixedChoice
          label="Kabel aus"
          wide
          value={String(frame.id)}
          options={frames.map(({ id, name, place }) => ({
            value: String(id),
            label: name,
            hint: place,
          }))}
          onChange={(id) => {
            setWanted(Number(id));
            onChange(null);
          }}
        />
      ) : (
        <p className="target-head">
          <strong>Kabel aus {frame.name}</strong>
          <span className="small">{frame.place}</span>
        </p>
      )}
      <CassetteFront
        label={`Kassetten in ${frame.name}`}
        cassettes={frame.cassettes}
        selected={owner ? (value?.slot ?? null) : null}
        usable={(cassette) => cassette !== undefined && usable(cassette, kind)}
        onSlot={(_, cassette) => cassette && onChange(cassette)}
      />
      <p role="status">
        {value ? (
          <>
            Gewählt: <strong>Kassette {value.slot}</strong>, {cassetteText(value)}
          </>
        ) : (
          <>
            Gewählt: <strong>loses Patchkabel</strong>, ohne Kassette. Passend und frei:{" "}
            {free.length}
          </>
        )}
      </p>
      {hint && <p className="hint-box hint-warn">{hint}</p>}
      {value && (
        <div className="actions">
          <button type="button" className="button button-ghost" onClick={() => onChange(null)}>
            Loses Patchkabel nehmen
          </button>
        </div>
      )}
    </div>
  );
}
