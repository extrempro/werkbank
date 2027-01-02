import { isTech } from "../inventory/roomKinds";
import type { ReactNode } from "react";
import { ListChoice } from "../../components/ListChoice";
import { Field, problemFor, type Problem } from "../../components/Field";
import { areaOptions, departmentNote, proposedArea, withDepartment } from "../network/ownArea";
import { DepartmentField } from "../network/Responsible";
import type { Ref, SubnetResponsible } from "../network/subnetsApi";
import { canShare, isShared } from "./sharing";
import { SharedField } from "./Shared";
import { ROOM_KINDS, UNITS_MAX, type Rights, type Standing, type TechRoom } from "./api";

export const racks = (count: number) => (count === 1 ? "1 Rack" : `${count} Racks`);
export const geraete = (count: number) => (count === 1 ? "1 Gerät" : `${count} Geräte`);
/** „Raum 0.01“ steht oft schon im Namen; der Ort dazu in einer Zeile */
export const roomPlace = (room: TechRoom) => `${room.site} › ${room.section} › ${room.floor}`;
/** „SW-1, SFP 1“, „SW-1, Anschluss 5“ oder ohne Gerät nur der Anschluss */
export const portTitle = (device: string, port: string) =>
  [device, /^\d+$/.test(port) ? `Anschluss ${port}` : port].filter(Boolean).join(", ");
/** „Serverraum“, „Flur“; bei Büros leer */
export const kindText = ({ kind }: Pick<TechRoom, "kind">) => (kind ? ROOM_KINDS[kind] : "");
/** Name für sich; ein Büro hat nur seine Nummer, also „Raum 2.14“ */
export const roomName = ({ kind, name }: Pick<TechRoom, "kind" | "name">) =>
  isTech(kind) || !/^[^ ]*\d/.test(name) ? name : `Raum ${name}`;
export const roomLabel = (room: TechRoom) =>
  isTech(room.kind) ? `${kindText(room)} ${room.name}` : roomName(room);
/** „Raum 2.14, ohne Rack“ */
export const standingText = ({ room }: Standing) => `${roomLabel(room)}, ohne Rack`;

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
  /** Gemeinsam genutzt: nur bei passiven Geräten; ohne Wahl gilt der Vorschlag nach der Art */
  shared?: boolean | undefined;
  area: string;
  department: string;
  /** Bisher Zuständige (ältere Einträge: eine Stelle) */
  former: SubnetResponsible | null;
  /** Von Hand gewählt oder schon am Eintrag: Der Bereich ändert die Abteilung nicht mehr */
  ownDepartment?: boolean;
}

const choicesOf = ({ own_areas, departments }: Rights) => ({ areas: own_areas, departments });

/** Neuer Bereich, z. B. der des Racks: Die Abteilung geht mit, solange sie niemand wählt */
export const ownerIn = (owner: Owner, area: string, rights: Rights): Owner =>
  withDepartment({ ...owner, area }, choicesOf(rights));

/** Fehlt einem älteren Rack oder Gerät die Abteilung, ist die des Bereichs gewählt. */
export function ownerOf(
  entry: { area: Ref | null; responsible: SubnetResponsible | null; shared?: boolean } | null,
  rights: Rights,
): Owner {
  // Am gemeinsamen Gerät steht keiner; holt es jemand zurück, ist der eigene vorgeschlagen
  const area =
    entry && !entry.shared ? String(entry.area?.id ?? "") : proposedArea(rights.own_areas);
  const owner = {
    area,
    department: String(entry?.responsible?.department?.id ?? ""),
    shared: entry ? !!entry.shared : undefined,
    former: entry?.responsible ?? null,
    ownDepartment: !!entry?.responsible?.department,
  };
  return ownerIn(owner, area, rights);
}

export const ownerInput = (owner: Owner) => ({
  area_id: owner.area ? Number(owner.area) : null,
  department_id: owner.department ? Number(owner.department) : null,
});

/** Nur Geräte: Gemeinsam genutzt haben sie weder Bereich noch Abteilung */
export const deviceOwnerInput = (owner: Owner, kind: string, passive: boolean) =>
  isShared(owner, kind, passive)
    ? { shared: true, area_id: null, department_id: null }
    : { shared: false, ...ownerInput(owner) };

/** Beides ist Pflicht, sobald es Bereiche bzw. Abteilungen gibt */
export const ownerProblems = (owner: Owner, rights: Rights): Problem[] => [
  ...(!owner.area && !rights.without_area
    ? [{ id: "rack-bereich", label: "Bereich", text: "Wähl einen deiner Bereiche." }]
    : []),
  ...(!owner.department && rights.departments.length > 0
    ? [{ id: "rack-abteilung", label: "Zuständige Abteilung", text: "Wähl eine Abteilung." }]
    : []),
];

export const deviceOwnerProblems = (
  owner: Owner,
  rights: Rights,
  kind: string,
  passive: boolean,
): Problem[] => (isShared(owner, kind, passive) ? [] : ownerProblems(owner, rights));

/** Bei passiven Geräten zuerst die Wahl, ob sie gemeinsam genutzt sind */
export function DeviceOwnerFields({
  kind,
  passive,
  current = null,
  ...fields
}: Parameters<typeof OwnerFields>[0] & {
  kind: string;
  passive: boolean;
  /** Das vorhandene Gerät; null: ein neues */
  current?: { shared: boolean } | null;
}) {
  const { owner, rights, onChange } = fields;
  const shared = isShared(owner, kind, passive);
  return (
    <>
      {canShare(kind, passive) && (
        <SharedField
          value={shared}
          locked={!!current?.shared && !rights.can_manage}
          warn={current?.shared === false && !rights.can_manage}
          onChange={(next) => onChange({ ...owner, shared: next })}
        />
      )}
      {!shared && <OwnerFields {...fields} />}
    </>
  );
}

/** Bereich und zuständige Abteilung von Rack oder Gerät. */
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
          label="Bereich"
          required
          error={problemFor(problems, "rack-bereich")}
          hint="Bestimmt, wer den Eintrag pflegen darf. Lesen dürfen ihn alle mit dem Recht „Racks & Kabel“."
          unit="Bereiche"
          placeholder="Name des Bereichs …"
          options={areaOptions(rights.own_areas)}
          value={owner.area}
          onChange={(area) => onChange(ownerIn(owner, area, rights))}
        />
      )}
      <DepartmentField
        value={owner.department}
        departments={rights.departments}
        former={owner.former}
        note={departmentNote(owner, choicesOf(rights))}
        id="rack-abteilung"
        error={problemFor(problems, "rack-abteilung")}
        onChange={(department) => onChange({ ...owner, department, ownDepartment: true })}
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
  readOnly = false,
  about,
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
  readOnly?: boolean;
  /** Wozu das Feld gehört, wenn es mehrere gleiche gibt; nur für Screenreader */
  about?: string;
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
          aria-label={about ? `${label} von ${about}` : undefined}
          type="text"
          readOnly={readOnly}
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

/** Raum und Platz eines Geräts am anderen Ende; ohne Rack steht der Raum schon im Platz */
export const seatText = ({ room, place }: { room: string; place: string }) =>
  room && !place.startsWith(room) ? `${room}, ${place}` : place;
