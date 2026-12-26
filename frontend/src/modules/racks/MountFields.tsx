import { useEffect, useState } from "react";
import { problemFor, type Problem } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { FixedChoice, ListChoice } from "../../components/ListChoice";
import { fetchRoom, type PlaceInput, type Rack, type RackView, type Side } from "./api";
import { freeUnits, heText, rangesText, suggested, type Size } from "./layout";
import { heOf, TextField } from "./parts";

export interface Mount {
  rack: string;
  /** null: folgt dem ersten freien Platz, bis jemand das Feld selbst ändert */
  unit: string | null;
  side: Side;
}

export const SIDE_OPTIONS = [
  { value: "vorn", label: "vorn" },
  { value: "hinten", label: "hinten" },
] as const;

/** Freie Plätze im gewählten Rack; null, solange sie nicht bekannt sind. */
export function useFreeUnits(
  mount: Mount,
  racks: readonly Rack[],
  size: Size | null,
  own?: number,
): number[] | null {
  const rack = racks.find((entry) => String(entry.id) === mount.rack);
  const roomId = rack?.room.id;
  const [views, setViews] = useState<{ room: number; racks: RackView[] } | null>(null);
  useEffect(() => {
    if (roomId === undefined) {
      return;
    }
    let active = true;
    fetchRoom(roomId).then(
      (room) => active && setViews({ room: roomId, racks: room.racks }),
      () => active && setViews(null),
    );
    return () => {
      active = false;
    };
  }, [roomId]);
  const view = views?.room === roomId ? views?.racks.find((e) => e.rack.id === rack?.id) : null;
  return view && size ? freeUnits(view.rack.units, view.devices, size, mount.side, own) : null;
}

/** Eingetragene oder vorgeschlagene Höheneinheit */
export const unitOf = (mount: Mount, free: number[] | null) =>
  mount.unit ?? (free?.length ? heText(suggested(free)[0]!) : "");

export function mountProblems(mount: Mount, free: number[] | null, required = false): Problem[] {
  if (!mount.rack) {
    return required ? [{ id: "platz-rack", label: "Rack", text: "Wähl ein Rack." }] : [];
  }
  const unit = heOf(unitOf(mount, free), 1);
  if (unit === undefined) {
    return [
      {
        id: "platz-he",
        label: "Unterste Höheneinheit",
        text:
          free?.length === 0
            ? "In diesem Rack ist kein passender Platz mehr frei."
            : "Trag die unterste Höheneinheit ein, zum Beispiel 12 oder 12,5.",
      },
    ];
  }
  return free && !free.includes(unit)
    ? [{ id: "platz-he", label: "Unterste Höheneinheit", text: "Dort ist kein Platz." }]
    : [];
}

export function mountInput(mount: Mount, free: number[] | null): PlaceInput | null {
  return mount.rack
    ? { rack_id: Number(mount.rack), unit: heOf(unitOf(mount, free), 1) ?? 0, side: mount.side }
    : null;
}

/** Rack, Höheneinheit und Seite; nennt die freien Plätze für die Größe des Geräts. */
export function MountFields({
  mount,
  racks,
  free,
  problems,
  optional = false,
  onChange,
}: {
  mount: Mount;
  racks: readonly Rack[];
  free: number[] | null;
  problems: Problem[];
  /** „noch nicht einbauen“ anbieten */
  optional?: boolean;
  onChange: (mount: Mount) => void;
}) {
  return (
    <>
      <ListChoice
        id="platz-rack"
        label={optional ? "Rack (freiwillig)" : "Rack"}
        required={!optional}
        none={optional ? "noch nicht einbauen" : undefined}
        error={problemFor(problems, "platz-rack")}
        unit="Racks"
        placeholder="Rack, Raum oder Standort …"
        options={racks.map((rack) => ({
          id: rack.id,
          label: `Rack ${rack.name}`,
          detail: `${rack.room.name}, ${rack.room.site}`,
        }))}
        value={mount.rack}
        onChange={(rack) => onChange({ ...mount, rack, unit: null })}
      />
      {mount.rack && (
        <div className="form-grid">
          <TextField
            label="Unterste Höheneinheit"
            id="platz-he"
            required
            decimal
            max={4}
            info={<InfoTip term="racks.he" />}
            hint={
              free === null
                ? "Gezählt wird von unten."
                : free.length === 0
                  ? "Für diese Größe ist kein Platz frei."
                  : `Frei für diese Größe: ${rangesText(suggested(free))}.`
            }
            value={unitOf(mount, free)}
            onChange={(unit) => onChange({ ...mount, unit })}
            problems={problems}
          />
          <FixedChoice<Side>
            label="Eingebaut"
            hint="Seite, an der das Gerät festgeschraubt ist."
            value={mount.side}
            options={SIDE_OPTIONS}
            onChange={(side) => onChange({ ...mount, side })}
          />
        </div>
      )}
    </>
  );
}
