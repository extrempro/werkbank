import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { problemFor, type Problem } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { FixedChoice, ListChoice } from "../../components/ListChoice";
import { Loading } from "../../components/Loading";
import { useDirty } from "../../components/useDirty";
import {
  assignCables,
  connectPorts,
  fetchFirstEnds,
  fetchFreePorts,
  fetchLooseCables,
  insertCassettes,
  updateCassette,
  type CassetteInput,
  type FrameView,
  type FreeDevice,
  type LooseCable,
  type PluggedCassette,
} from "./api";
import {
  ALL_SLOTS,
  cassetteText,
  endsText,
  freeEnds,
  nearestEnd,
  parseSlots,
  reachHint,
  slotsText,
  usable,
  type FreeEnd,
  type Seat,
} from "./cassettes";
import { EditDialog, useSave } from "./DeviceForms";
import { portTitle, TextField } from "./parts";
import { POE_WAY_OUT } from "./poe";
import { fiberHint, fiberOfCassette } from "./fiber";
import { usePoeHint } from "./usePoeHint";

interface FormProps {
  /** Kennung des Rahmens */
  device: number;
  frame: FrameView;
  onSaved: (message: string) => void;
  onCancel: () => void;
}

/** Bauart: Kabel, Länge und Farbe */
type Make = Pick<CassetteInput, "cable" | "length" | "color">;

function MakeFields({
  frame,
  value,
  kind,
  onChange,
}: {
  frame: FrameView;
  value: Make;
  /** Nur diese Art zur Wahl, solange die Kassette steckt */
  kind?: string;
  onChange: (value: Make) => void;
}) {
  return (
    <>
      <FixedChoice
        label="Kabel"
        wide
        value={value.cable}
        options={frame.cables
          .filter((entry) => !kind || entry.kind === kind)
          .map(({ key, name }) => ({ value: key, label: name }))}
        onChange={(cable) => onChange({ ...value, cable })}
      />
      <FixedChoice
        label="Länge"
        wide
        hint="Bis wie viele Höheneinheiten sie laut Hersteller reicht."
        value={String(value.length)}
        options={frame.lengths.map(({ key, name, reach }) => ({
          value: String(key),
          label: `${name}, bis ${reach} HE`,
        }))}
        onChange={(length) => onChange({ ...value, length: Number(length) })}
      />
      <FixedChoice
        label="Farbe"
        wide
        value={value.color}
        options={frame.colors.map(({ key, name }) => ({ value: key, label: name }))}
        onChange={(color) => onChange({ ...value, color })}
      />
    </>
  );
}

/** Leere Plätze mit Kassetten gleicher Bauart füllen */
export function InsertForm({
  device,
  frame,
  start,
  onSaved,
  onCancel,
}: FormProps & {
  /** Platz, der angeklickt ist; null: alle leeren */
  start: number | null;
}) {
  const taken = new Set(frame.cassettes.map(({ slot }) => slot));
  const empty = ALL_SLOTS.filter((slot) => !taken.has(slot));
  const [slots, setSlots] = useState(slotsText(start ? [start] : empty));
  const last = frame.cassettes.at(-1);
  const [make, setMake] = useState<Make>({
    cable: last?.cable ?? frame.cables[0]?.key ?? "",
    length: last?.length ?? frame.lengths[1]?.key ?? 180,
    color: last?.color ?? frame.colors[0]?.key ?? "",
  });
  /** null: Die Werkbank vergibt die Nummern */
  const [label, setLabel] = useState<string | null>(null);
  const state = useSave(() => undefined);
  const dirty = useDirty([slots, JSON.stringify(make), label]);
  const chosen = parseSlots(slots);
  const problems: Problem[] =
    chosen && chosen.every((slot) => !taken.has(slot))
      ? []
      : [
          {
            id: "kassette-plaetze",
            label: "Plätze",
            text: `Trag leere Plätze ein, z. B. „1-6, 9“. Leer sind: ${slotsText(empty)}.`,
          },
        ];
  const kind = frame.cables.find(({ key }) => key === make.cable)?.kind ?? "";
  const next = frame.numbers[kind] ?? "";
  const single = chosen?.length === 1;
  const full = empty.length === 0;
  return (
    <EditDialog
      title="Kassetten einsetzen"
      dirty={dirty}
      state={state}
      action={full ? null : "Einsetzen"}
      onSubmit={() =>
        state.save(problems, () =>
          insertCassettes(device, {
            ...make,
            slots: chosen ?? [],
            label: single && label !== null ? label.trim() : null,
          }).then(({ count }) =>
            onSaved(
              count === 1
                ? `Kassette ${chosen?.[0]} ist eingesetzt.`
                : `${count} Kassetten sind eingesetzt.`,
            ),
          ),
        )
      }
      onCancel={onCancel}
    >
      {full ? (
        <p className="field-wide">Alle Plätze sind belegt.</p>
      ) : (
        <>
          <TextField
            id="kassette-plaetze"
            label="Plätze"
            required
            wide
            max={60}
            hint="Einer oder mehrere, z. B. „1-6, 9“."
            value={slots}
            onChange={setSlots}
            problems={state.problems}
          />
          <MakeFields frame={frame} value={make} onChange={setMake} />
          {label === null ? (
            <div className="cable-number field-wide">
              <span>
                {!next ? (
                  "Die Kassetten bekommen keine Nummer, das ist unter „Kabelnummern“ so eingestellt."
                ) : single || !chosen ? (
                  <>
                    Nummer: <strong>{next}</strong>
                  </>
                ) : (
                  <>
                    {chosen.length} Nummern der Reihe nach, die erste ist <strong>{next}</strong>.
                  </>
                )}
              </span>
              <InfoTip term="racks.kassette" />
              {single && (
                <button
                  type="button"
                  className="button button-ghost"
                  onClick={() => setLabel(next)}
                >
                  Eigene Nummer eintragen
                </button>
              )}
            </div>
          ) : single ? (
            <TextField
              id="kassette-nummer"
              label="Nummer (freiwillig)"
              wide
              hint="Was schon auf der Kassette steht."
              max={40}
              value={label}
              onChange={setLabel}
            />
          ) : (
            <p className="hint-box field-wide" role="status">
              Eine eigene Nummer geht nur bei einer einzelnen Kassette. Mehrere bekommen die
              nächsten Nummern{next && `, die erste ist ${next}`}.
            </p>
          )}
        </>
      )}
    </EditDialog>
  );
}

/** Angaben berichtigen, auch die Nummer, die schon auf der Kassette steht */
export function CassetteForm({
  cassette,
  frame,
  onSaved,
  onCancel,
}: Omit<FormProps, "device"> & { cassette: PluggedCassette }) {
  const { cable, length, color } = cassette;
  const [make, setMake] = useState<Make>({ cable, length, color });
  const [label, setLabel] = useState(cassette.label);
  const state = useSave(() => undefined);
  const dirty = useDirty([JSON.stringify(make), label]);
  const plugged = cassette.cable_id !== null;
  return (
    <EditDialog
      title={`Kassette ${cassette.slot} ändern`}
      dirty={dirty}
      state={state}
      action="Speichern"
      onSubmit={() =>
        state.save([], () =>
          updateCassette(cassette.id, {
            ...make,
            // Unverändert: Dann gilt, was inzwischen dort steht
            label: label === cassette.label ? null : label.trim(),
          }).then(() => onSaved(`Kassette ${cassette.slot} ist gespeichert.`)),
        )
      }
      onCancel={onCancel}
    >
      <TextField
        id="kassette-nummer"
        label="Nummer (freiwillig)"
        wide
        hint={
          plugged
            ? "Was auf der Kassette steht. Das gesteckte Kabel heißt danach genauso."
            : "Was auf der Kassette steht."
        }
        max={40}
        value={label}
        onChange={setLabel}
      />
      <MakeFields
        frame={frame}
        value={make}
        kind={plugged ? cassette.kind : undefined}
        onChange={setMake}
      />
    </EditDialog>
  );
}

/** Kabel, die schon eingetragen sind, ihrer Kassette zuordnen */
export function AssignForm({ device, frame, onSaved, onCancel }: FormProps) {
  const [cables, setCables] = useState<LooseCable[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  /** Kassette je Kabel; fehlt sie, bleibt es lose */
  const [seats, setSeats] = useState<ReadonlyMap<number, number>>(new Map());
  const state = useSave(() => undefined);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    let active = true;
    fetchLooseCables(device).then(
      (result) => {
        if (active) {
          setCables(result);
          setSeats(
            new Map(
              result.flatMap(({ id, cassette_id: seat }) =>
                seat === null ? [] : [[id, seat] as const],
              ),
            ),
          );
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Kabel konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [device]);
  const choose = (cable: number, seat: number) => {
    setTouched(true);
    const next = new Map(seats);
    if (seat) {
      next.set(cable, seat);
    } else {
      next.delete(cable);
    }
    setSeats(next);
  };
  const problems: Problem[] =
    seats.size > 0
      ? []
      : [{ id: "kassette-kabel", label: "Kabel", text: "Wähl mindestens eine Kassette." }];
  return (
    <EditDialog
      title="Vorhandene Kabel zuordnen"
      dirty={touched}
      state={state}
      action={cables?.length ? "Zuordnen" : null}
      onSubmit={() =>
        state.save(problems, () =>
          assignCables(
            device,
            [...seats].map(([cable_id, cassette_id]) => ({ cassette_id, cable_id })),
          ).then(({ count }) =>
            onSaved(count === 1 ? "1 Kabel ist zugeordnet." : `${count} Kabel sind zugeordnet.`),
          ),
        )
      }
      onCancel={onCancel}
    >
      {failed && (
        <p role="alert" className="hint-box hint-bad field-wide">
          {failed}
        </p>
      )}
      {!cables && !failed && <Loading />}
      {cables && (
        <p className="field-wide">
          {cables.length > 0
            ? "Diese Kabel stecken im selben Rack und gehören noch zu keiner Kassette. Die Verbindungen bleiben, nur die Nummer kommt danach von der Kassette. Die Wahl ist ein Vorschlag nach der Lage: Vergleich sie mit dem Rahmen."
            : "In diesem Rack gibt es kein loses Kabel, das du zuordnen darfst."}
        </p>
      )}
      {cables && cables.length > 0 && (
        <ul className="cassette-assign field-wide" id="kassette-kabel" tabIndex={-1}>
          {cables.map((cable) => {
            const seat = frame.cassettes.find(({ id }) => id === seats.get(cable.id));
            const others = new Set(
              [...seats].filter(([id]) => id !== cable.id).map(([, chosen]) => chosen),
            );
            const options = frame.cassettes.filter(
              (entry) => usable(entry, cable.kind) && !others.has(entry.id),
            );
            return (
              <li key={cable.id}>
                <span>
                  <strong>{cable.label || "Ohne Nummer"}</strong>
                  <span className="small">{endsText(cable)}</span>
                  {seat?.label && seat.label !== cable.label && (
                    <span className="small">heißt danach {seat.label}</span>
                  )}
                </span>
                <select
                  className="field-control"
                  aria-label={`Kassette für ${cable.label || endsText(cable)}`}
                  value={seat ? String(seat.id) : ""}
                  onChange={(event) => choose(cable.id, Number(event.target.value))}
                >
                  <option value="">bleibt lose</option>
                  {options.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      Kassette {entry.slot}, {entry.length_text}, {entry.color_text}
                    </option>
                  ))}
                </select>
              </li>
            );
          })}
        </ul>
      )}
    </EditDialog>
  );
}

const optionOf = ({ device, port }: FreeEnd) => ({
  id: port.id,
  label: portTitle(device.name, port.name),
  detail: [
    device.kind_text,
    device.place,
    port.label,
    port.leads_to && `führt nach ${port.leads_to}`,
    port.poe,
  ]
    .filter(Boolean)
    .join(", "),
});

/** Eine freie Kassette stecken: beide Enden auf einmal. */
export function PlugForm({
  cassette,
  seat,
  onSaved,
  onCancel,
}: Omit<FormProps, "device" | "frame"> & {
  cassette: PluggedCassette;
  /** Wo der Rahmen sitzt */
  seat: Seat;
}) {
  const { id, slot } = cassette;
  const [first, setFirst] = useState<FreeDevice[] | null>(null);
  const [second, setSecond] = useState<{ from: string; devices: FreeDevice[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  const [touched, setTouched] = useState(false);
  const state = useSave(() => undefined);
  const { rack_id: rack, unit } = seat;
  useEffect(() => {
    let active = true;
    fetchFirstEnds(id).then(
      (devices) => {
        if (active) {
          setFirst(devices);
          const near = nearestEnd(freeEnds(devices), { rack_id: rack, unit }, slot);
          setA(near ? String(near.port.id) : "");
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Freie Anschlüsse konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [id, rack, unit, slot]);
  useEffect(() => {
    if (!a) {
      return;
    }
    let active = true;
    fetchFreePorts(Number(a)).then(
      ({ devices }) => {
        if (active) {
          setSecond({ from: a, devices });
          const start = freeEnds(first ?? []).find(({ port }) => String(port.id) === a);
          const near = nearestEnd(
            freeEnds(devices),
            { rack_id: rack, unit },
            slot,
            start?.device.id ?? null,
          );
          setB(near ? String(near.port.id) : "");
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Freie Anschlüsse konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [a, first, rack, unit, slot]);

  const starts = freeEnds(first ?? []);
  const goals = second?.from === a ? freeEnds(second.devices) : [];
  const from = starts.find(({ port }) => String(port.id) === a);
  const to = goals.find(({ port }) => String(port.id) === b);
  const check = usePoeHint(from ? from.port.id : null, to ? to.port.id : null);
  const mixed = fiberHint([...check.fibers, fiberOfCassette(cassette)]);
  const hint = from && to ? reachHint(cassette, seat, [from.device, to.device]) : "";
  const problems: Problem[] = !from
    ? [{ id: "kassette-ende-a", label: "Ein Ende", text: "Wähl den ersten Anschluss." }]
    : !to
      ? [{ id: "kassette-ende-b", label: "Anderes Ende", text: "Wähl den zweiten Anschluss." }]
      : [];
  const none = first?.length === 0;
  return (
    <EditDialog
      title={`Kassette ${slot} verbinden`}
      dirty={touched}
      state={state}
      action={none || failed ? null : "Verbinden"}
      onSubmit={() =>
        state.save(problems, () =>
          connectPorts(Number(a), Number(b), null, id).then(() =>
            onSaved(
              `Kassette ${slot} verbindet jetzt ${from && optionOf(from).label} mit ${to && optionOf(to).label}.`,
            ),
          ),
        )
      }
      onCancel={onCancel}
    >
      <p className="small field-wide">
        {[cassette.label, cassetteText(cassette)].filter(Boolean).join(", ")}. Zur Wahl stehen freie
        Anschlüsse der passenden Art im selben Raum.
      </p>
      {failed && (
        <p role="alert" className="hint-box hint-bad field-wide">
          {failed}
        </p>
      )}
      {!first && !failed && <Loading />}
      {none && (
        <p className="field-wide">
          In diesem Raum gibt es keinen freien Anschluss dieser Art an einem Gerät, das du pflegst.
        </p>
      )}
      {first && !none && (
        <>
          <ListChoice
            id="kassette-ende-a"
            label="Ein Ende"
            required
            compact
            unit="Anschlüsse"
            placeholder="Gerät oder Nummer …"
            error={problemFor(state.problems, "kassette-ende-a")}
            options={starts.map(optionOf)}
            value={a}
            onChange={(value) => {
              setTouched(true);
              setA(value);
              setB("");
            }}
          />
          {a && second?.from !== a && !failed && <Loading text="Anschlüsse werden geladen …" />}
          {second?.from === a && (
            <ListChoice
              key={a}
              id="kassette-ende-b"
              label="Anderes Ende"
              required
              compact
              unit="Anschlüsse"
              placeholder="Gerät oder Nummer …"
              error={problemFor(state.problems, "kassette-ende-b")}
              options={goals.map(optionOf)}
              value={b}
              onChange={(value) => {
                setTouched(true);
                setB(value);
              }}
            />
          )}
          {hint && (
            <p className="hint-box hint-warn field-wide" role="status">
              {hint}
            </p>
          )}
          {mixed && (
            <p className="hint-box hint-warn field-wide" role="status">
              {mixed}
            </p>
          )}
          {check.hint && (
            <p className="hint-box hint-warn field-wide" role="status">
              {check.hint} {POE_WAY_OUT}
            </p>
          )}
        </>
      )}
    </EditDialog>
  );
}
