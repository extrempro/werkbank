import { useEffect, useState, type ReactNode } from "react";
import { problemFor, type Problem } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { FixedChoice, ListChoice } from "../../components/ListChoice";
import { fetchRoom, type Edge, type PlaceInput, type Rack, type RackView, type Side } from "./api";
import { freeUnits, heText, rangesText, suggested, type Size } from "./layout";
import { heOf, TextField } from "./parts";
import { RackPick } from "./RackPick";
import { Loading } from "../../components/Loading";

export interface Mount {
  rack: string;
  /** null: folgt dem ersten freien Platz, bis jemand das Feld selbst ändert */
  unit: string | null;
  side: Side;
  /** Seitlich statt in Höheneinheiten; zählt nur bei Geräten, die das können */
  edge: Edge | "";
}

const UPRIGHT_KIND = "leiste";
/** Platz für ein Gerät dieser Art: Seitlich geht nur eine Steckdosenleiste. */
export const mountFor = (mount: Mount, kind: string): Mount =>
  kind === UPRIGHT_KIND ? mount : { ...mount, edge: "" };

const SEATS = [
  { value: "", label: "in Höheneinheiten" },
  { value: "links", label: "senkrecht links" },
  { value: "rechts", label: "senkrecht rechts" },
] as const;

export const SIDE_OPTIONS = [
  { value: "vorn", label: "vorn" },
  { value: "hinten", label: "hinten" },
] as const;

export interface RackSight {
  /** Das gewählte Rack mit allem, was darin sitzt; null, solange es nicht bekannt ist */
  view: RackView | null;
  failed: boolean;
}

/** `stand` hochzählen lädt den Raum neu, z. B. wenn der Platz inzwischen belegt ist. */
export function useRackView(mount: Mount, racks: readonly Rack[], stand = 0): RackSight {
  const rack = racks.find((entry) => String(entry.id) === mount.rack);
  const roomId = rack?.room.id;
  // Ohne Racks: Der Raum ließ sich nicht laden
  const [views, setViews] = useState<{ room: number; racks: RackView[] } | null>(null);
  useEffect(() => {
    if (roomId === undefined) {
      return;
    }
    let active = true;
    fetchRoom(roomId).then(
      (room) => active && setViews({ room: roomId, racks: room.racks }),
      () => active && setViews({ room: roomId, racks: [] }),
    );
    return () => {
      active = false;
    };
  }, [roomId, stand]);
  const loaded = roomId !== undefined && views?.room === roomId;
  const view = (loaded && views.racks.find((entry) => entry.rack.id === rack?.id)) || null;
  return { view, failed: loaded && !view };
}

/** Freie Plätze auf der gewählten Seite; null, solange Rack oder Größe nicht bekannt sind. */
export const freeIn = (
  { view }: RackSight,
  mount: Mount,
  size: Size | null,
  own?: number,
): number[] | null =>
  view && size ? freeUnits(view.rack.units, view.devices, size, mount.side, own) : null;

/** Eingetragene oder vorgeschlagene Höheneinheit */
export const unitOf = (mount: Mount, free: number[] | null) =>
  mount.unit ?? (free?.length ? heText(suggested(free)[0]!) : "");

export function mountProblems(mount: Mount, free: number[] | null, required = false): Problem[] {
  if (!mount.rack) {
    return required ? [{ id: "platz-rack", label: "Rack", text: "Wähl ein Rack." }] : [];
  }
  if (mount.edge) {
    return [];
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
  if (!mount.rack) {
    return null;
  }
  const { side, edge } = mount;
  const unit = edge ? null : (heOf(unitOf(mount, free), 1) ?? 0);
  return { rack_id: Number(mount.rack), unit, side, edge };
}

/** Steht an der Stelle des Racks, solange es nicht zu sehen ist */
export const SightNote = ({ failed }: { failed: boolean }) =>
  failed ? (
    <p className="small" role="alert">
      Das Rack konnte nicht geladen werden. Den Platz kannst du trotzdem eintragen.
    </p>
  ) : (
    <Loading text="Rack wird geladen …" />
  );

/** Rack, Platz darin und Seite, daneben das Rack selbst mit den freien Plätzen für das Gerät. */
export function MountFields({
  mount,
  kind,
  racks,
  free,
  problems,
  optional = false,
  sight,
  size,
  own,
  name,
  lead,
  after,
  fixed = false,
  onChange,
}: {
  mount: Mount;
  /** Art des Geräts */
  kind: string;
  racks: readonly Rack[];
  free: number[] | null;
  problems: Problem[];
  /** „noch nicht einbauen“ anbieten */
  optional?: boolean;
  /** aus `useRackView` */
  sight: RackSight;
  size: Size | null;
  /** Das Gerät selbst, wenn es umgesetzt wird */
  own?: number;
  /** Steht im Rack am gewählten Platz */
  name: string;
  /** Felder davor, die mit neben dem Rack stehen */
  lead?: ReactNode;
  /** Felder dahinter */
  after?: ReactNode;
  /** Das Rack steht fest und wird nicht angeboten */
  fixed?: boolean;
  onChange: (mount: Mount) => void;
}) {
  return (
    <div className="mount field-wide" data-rack={mount.rack ? "" : undefined}>
      <div className="mount-fields">
        {lead}
        {!fixed && (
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
        )}
        {mount.rack && kind === UPRIGHT_KIND && (
          <FixedChoice<Edge | "">
            label="Platz im Rack"
            wide
            hint={
              mount.edge
                ? "Links und rechts gelten so, wie du vor der gewählten Seite des Racks stehst. Höheneinheiten belegt die Leiste keine."
                : "Senkrecht hängt die Leiste neben den Höheneinheiten und belegt keine."
            }
            value={mount.edge}
            options={SEATS}
            onChange={(edge) => onChange({ ...mount, edge })}
          />
        )}
        {mount.rack && (
          <div className="form-grid">
            {!mount.edge && (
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
            )}
            <FixedChoice<Side>
              label="Eingebaut"
              hint={`Seite, an der ${mount.edge ? "die Leiste" : "das Gerät"} festgeschraubt ist.`}
              value={mount.side}
              options={SIDE_OPTIONS}
              onChange={(side) => onChange({ ...mount, side })}
            />
          </div>
        )}
        {after}
      </div>
      {mount.rack && !sight.view && <SightNote failed={sight.failed} />}
      {mount.rack && sight.view && (
        <RackPick
          view={sight.view}
          mount={mount}
          unit={mount.edge ? null : (heOf(unitOf(mount, free), 1) ?? null)}
          free={free}
          size={size}
          own={own}
          name={name}
          onPick={(unit) => onChange({ ...mount, unit: heText(unit) })}
        />
      )}
    </div>
  );
}
