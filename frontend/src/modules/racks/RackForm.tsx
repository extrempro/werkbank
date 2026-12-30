import { useEffect, useEffectEvent, useState } from "react";
import { errorText } from "../../api";
import { CreateActions, CreatedNote } from "../../components/CreateActions";
import { ErrorSummary, problemFor, RequiredNote, type Problem } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { InfoTip } from "../../components/InfoTip";
import { ListChoice } from "../../components/ListChoice";
import { useDirty } from "../../components/useDirty";
import { setLeaveGuard } from "../../router";
import {
  createRack,
  ROOM_KINDS,
  suggestRackName,
  UNITS_MAX,
  updateRack,
  type Rack,
  type Rights,
  type TechRoom,
} from "./api";
import { keptOf, type Chosen } from "../network/ownArea";
import {
  countOf,
  NoteField,
  OwnerFields,
  ownerInput,
  ownerOf,
  ownerProblems,
  roomPlace,
  TextField,
} from "./parts";

/** Rack anlegen oder ändern (im Fenster). */
export function RackForm({
  rack,
  rooms,
  rights,
  room: preset = null,
  notice = null,
  kept = null,
  onSaved,
  onCancel,
  onDelete,
}: {
  rack: Rack | null;
  rooms: TechRoom[];
  rights: Rights;
  /** Raum, in dem das neue Rack stehen soll */
  room?: number | null;
  notice?: string | null;
  /** Bereich und Abteilung des eben angelegten Eintrags */
  kept?: Chosen | null;
  /** next: Die Maske bleibt für das nächste Rack offen. */
  onSaved: (saved: { id: number; name: string; room: number }, next: boolean, kept: Chosen) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [room, setRoom] = useState(() =>
    String(rack?.room.id ?? preset ?? (rooms.length === 1 ? rooms[0]?.id : "") ?? ""),
  );
  const [name, setName] = useState(rack?.name ?? "");
  // Vorgeschlagener Name; solange er unverändert im Feld steht, gilt er nicht als Eingabe
  const [suggested, setSuggested] = useState("");
  const [units, setUnits] = useState(String(rack?.units ?? 42));
  const [note, setNote] = useState(rack?.note ?? "");
  const [owner, setOwner] = useState(() => ({ ...ownerOf(rack, rights), ...kept }));
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useDirty([
    room,
    name === suggested ? "" : name,
    units,
    note,
    JSON.stringify(owner),
  ]);

  const takeSuggestion = useEffectEvent((next: string) => {
    if (name === "" || name === suggested) {
      setName(next);
    }
    setSuggested(next);
  });
  const isNew = rack === null;
  useEffect(() => {
    if (!isNew || !room) {
      return;
    }
    let active = true;
    suggestRackName(Number(room)).then(
      (result) => {
        if (active) {
          takeSuggestion(result.name);
        }
      },
      // Ohne Vorschlag trägt man den Namen selbst ein
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [isNew, room]);

  const save = (next: boolean) => {
    const height = countOf(units, UNITS_MAX);
    const found: Problem[] = [];
    if (!room) {
      found.push({ id: "rack-raum", label: "Raum", text: "Wähl, wo das Rack steht." });
    }
    if (name.trim() === "") {
      found.push({ id: "rack-name", label: "Name", text: "Gib dem Rack einen Namen." });
    }
    if (height === undefined) {
      found.push({
        id: "rack-hoehe",
        label: "Höheneinheiten",
        text: `Trag eine Zahl von 1 bis ${UNITS_MAX} ein.`,
      });
    }
    found.push(...ownerProblems(owner, rights));
    setProblems(found);
    if (found.length > 0 || height === undefined) {
      return;
    }
    const input = {
      room_id: Number(room),
      name: name.trim(),
      units: height,
      note,
      ...ownerInput(owner),
    };
    setBusy(true);
    setFailure(null);
    (rack ? updateRack(rack.id, input) : createRack(input)).then(
      ({ id }) => {
        setLeaveGuard(null);
        onSaved({ id, name: input.name, room: input.room_id }, next, keptOf(owner));
      },
      (problem: unknown) => {
        setFailure(errorText(problem, "Das Rack ließ sich nicht speichern."));
        setBusy(false);
      },
    );
  };

  return (
    <FormDialog
      title={rack ? `Rack ${rack.name} bearbeiten` : "Rack anlegen"}
      dirty={dirty}
      busy={busy}
      error={failure}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        save(false);
      }}
      actions={
        rack ? (
          <>
            <button type="submit" className="button button-primary" disabled={busy}>
              Änderungen speichern
            </button>
            {onDelete && (
              <button
                type="button"
                className="button button-secondary button-danger"
                disabled={busy}
                onClick={onDelete}
              >
                Rack löschen
              </button>
            )}
          </>
        ) : (
          <CreateActions
            label="Rack anlegen"
            nextLabel="Anlegen und nächstes eintragen"
            busy={busy}
            onNext={() => save(true)}
          />
        )
      }
    >
      <CreatedNote text={notice} />
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <ListChoice
        id="rack-raum"
        label="Raum"
        required
        error={problemFor(problems, "rack-raum")}
        hint="Serverräume und Etagenverteiler aus „Standorte“."
        unit="Räume"
        placeholder="Raum, Etage oder Standort …"
        options={rooms.map((entry) => ({
          id: entry.id,
          label: entry.name,
          detail: `${ROOM_KINDS[entry.kind]}, ${roomPlace(entry)}`,
        }))}
        value={room}
        onChange={setRoom}
      />
      <div className="form-grid">
        <TextField
          label="Name"
          id="rack-name"
          required
          info={<InfoTip term="racks.name" />}
          hint={
            isNew
              ? "Vorschlag mit der nächsten freien Nummer. Du kannst ihn ändern."
              : "So, wie er am Rack steht."
          }
          max={40}
          value={name}
          onChange={setName}
          problems={problems}
        />
        <TextField
          label="Höheneinheiten"
          id="rack-hoehe"
          required
          numeric
          info={<InfoTip term="racks.he" />}
          hint="Gezählt wird von unten. Standschränke haben meist 42."
          max={2}
          value={units}
          onChange={setUnits}
          problems={problems}
        />
      </div>
      <OwnerFields owner={owner} rights={rights} problems={problems} onChange={setOwner} />
      <NoteField value={note} max={1000} onChange={setNote} />
    </FormDialog>
  );
}
