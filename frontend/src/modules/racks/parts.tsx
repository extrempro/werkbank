import type { ReactNode } from "react";
import { Link } from "../../components/Link";
import { ListChoice } from "../../components/ListChoice";
import { Field, problemFor, type Problem } from "../../components/Field";
import { PersonName } from "../../components/PersonName";
import { PositionField } from "../network/SubnetForms";
import type { ChoiceItem, Ref, SubnetResponsible } from "../network/subnetsApi";
import { ROOM_KINDS, searchPositions, UNITS_MAX, type Rights, type TechRoom } from "./api";

export const racks = (count: number) => (count === 1 ? "1 Rack" : `${count} Racks`);
export const geraete = (count: number) => (count === 1 ? "1 Gerät" : `${count} Geräte`);
/** „Raum 0.01“ steht oft schon im Namen; der Ort dazu in einer Zeile */
export const roomPlace = (room: TechRoom) => `${room.site} › ${room.section} › ${room.floor}`;
/** „SW-1, SFP 1“, „SW-1, Anschluss 5“ oder ohne Gerät nur der Anschluss */
export const portTitle = (device: string, port: string) =>
  [device, /^\d+$/.test(port) ? `Anschluss ${port}` : port].filter(Boolean).join(", ");
export const roomLabel = (room: TechRoom) => `${ROOM_KINDS[room.kind]} ${room.name}`;

/** Zuständige Stelle mit Person, in Listen ohne eigenen Link. */
export function Responsible({
  value,
  links = false,
}: {
  value: SubnetResponsible | null;
  links?: boolean;
}) {
  if (!value) {
    return <span className="budget-muted">–</span>;
  }
  return (
    <>
      {value.name ? (
        <PersonName name={value.name} oid={value.oid} link={links} />
      ) : (
        <span className="budget-muted">unbesetzt</span>
      )}
      <div className="cell-sub">
        {links && value.link ? <Link to={value.link}>{value.position}</Link> : value.position}
      </div>
    </>
  );
}

export function Hints({ hints }: { hints: readonly string[] }) {
  return hints.length === 0 ? null : (
    <div className="hint-box hint-warn field-wide">
      {hints.map((hint) => (
        <p key={hint}>{hint}</p>
      ))}
    </div>
  );
}

// --- Bereich und Zuständig ------------------------------------------------------------------

export interface Owner {
  area: string;
  position: ChoiceItem | null;
}

export function ownerOf(
  entry: { area: Ref | null; responsible: SubnetResponsible | null } | null,
  rights: Rights,
): Owner {
  const only = rights.without_area ? undefined : rights.own_areas[0];
  return {
    area: entry
      ? String(entry.area?.id ?? "")
      : only && rights.own_areas.length === 1
        ? String(only.id)
        : "",
    position: entry?.responsible
      ? {
          id: entry.responsible.position_id,
          label: entry.responsible.position,
          detail: entry.responsible.name || "unbesetzt",
        }
      : null,
  };
}

export const ownerInput = (owner: Owner) => ({
  area_id: owner.area ? Number(owner.area) : null,
  position_id: owner.position?.id ?? null,
});

export function ownerProblems(owner: Owner, rights: Rights): Problem[] {
  return !owner.area && !rights.without_area
    ? [{ id: "rack-bereich", label: "Bereich", text: "Wähl einen deiner Bereiche." }]
    : [];
}

/** Bereich und zuständige Stelle von Rack oder Gerät. */
export function OwnerFields({
  owner,
  rights,
  problems,
  onChange,
}: {
  owner: Owner;
  rights: Rights;
  problems: Problem[];
  onChange: (owner: Owner) => void;
}) {
  return (
    <>
      {rights.own_areas.length > 0 && (
        <ListChoice
          id="rack-bereich"
          label={rights.without_area ? "Bereich (freiwillig)" : "Bereich"}
          required={!rights.without_area}
          none={rights.without_area ? "ohne Bereich" : undefined}
          error={problemFor(problems, "rack-bereich")}
          hint="Bestimmt, wer den Eintrag pflegen darf. Lesen dürfen ihn alle mit dem Recht „Racks & Kabel“."
          unit="Bereiche"
          placeholder="Name des Bereichs …"
          options={rights.own_areas.map((area) => ({ id: area.id, label: area.name }))}
          value={owner.area}
          onChange={(area) => onChange({ ...owner, area })}
        />
      )}
      <PositionField
        value={owner.position}
        search={searchPositions}
        onChange={(position) => onChange({ ...owner, position })}
      />
    </>
  );
}

// --- Kleine Felder --------------------------------------------------------------------------

/** Einzeiliges Textfeld; Zahlen mit `numeric` */
export function TextField({
  label,
  value,
  onChange,
  max,
  id,
  hint,
  info,
  required = false,
  wide = false,
  numeric = false,
  decimal = false,
  problems = [],
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  max: number;
  id?: string;
  hint?: string;
  info?: ReactNode;
  required?: boolean;
  wide?: boolean;
  numeric?: boolean;
  /** Zahl mit Komma, für halbe Höheneinheiten */
  decimal?: boolean;
  problems?: Problem[];
}) {
  return (
    <Field
      label={label}
      id={id}
      hint={hint}
      info={info}
      required={required}
      wide={wide}
      error={id ? problemFor(problems, id) : undefined}
    >
      {(control) => (
        <input
          {...control}
          type="text"
          inputMode={decimal ? "decimal" : numeric ? "numeric" : undefined}
          value={value}
          maxLength={max}
          autoComplete="off"
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

export function NoteField({
  value,
  max,
  onChange,
}: {
  value: string;
  max: number;
  onChange: (value: string) => void;
}) {
  return (
    <Field
      label="Notiz (freiwillig)"
      wide
      hint="Keine Zugangsdaten eintragen, die gehören in den Passwort-Tresor."
    >
      {(control) => (
        <textarea
          {...control}
          rows={3}
          value={value}
          maxLength={max}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

/** Ganze Zahl von 1 bis max; undefined, wenn der Text keine ist. */
export function countOf(text: string, max: number): number | undefined {
  const clean = text.trim();
  const value = Number(clean);
  return /^\d{1,3}$/.test(clean) && value >= 1 && value <= max ? value : undefined;
}

/** Höheneinheiten in halben Schritten, „12“ oder „12,5“; undefined, wenn der Text keine ist. */
export function heOf(text: string, min: number): number | undefined {
  const clean = text.trim().replace(",", ".");
  const value = Number(clean);
  return /^\d{1,2}(\.[05])?$/.test(clean) && value >= min && value <= UNITS_MAX ? value : undefined;
}
