import { useCallback, useEffect, useState } from "react";
import { errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import { DetailSheet } from "../../components/DetailSheet";
import { InfoTip } from "../../components/InfoTip";
import { rowLink } from "../../components/rowLink";
import {
  exportFrame,
  fetchFrame,
  removeCassette,
  reportCassette,
  swapCassette,
  type FrameView,
  type PluggedCassette,
} from "./api";
import { AnchorBubble } from "./AnchorBubble";
import { askDisconnect } from "./askDisconnect";
import { AssignForm, CassetteForm, InsertForm, PlugForm } from "./CassetteForms";
import { CassetteFront } from "./CassetteFront";
import { cassetteText, SLOTS, stateOf, type Seat } from "./cassettes";
import { WayPanel } from "./WayPanel";

/** Kassetten eines Rahmens; `device` null: Das Gerät ist keiner */
export function useFrame(device: number | null, round: number) {
  const [frame, setFrame] = useState<FrameView | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    if (device === null) {
      return;
    }
    let active = true;
    fetchFrame(device).then(
      (result) => {
        if (active) {
          setFrame(result);
          setFailed(null);
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Kassetten konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [device, round]);
  return { frame: device === null ? null : frame, failed: device === null ? null : failed };
}

type Open = "einsetzen" | "zuordnen" | "verbinden" | "aendern" | "weg";

/** Was man mit einer Kassette tun kann, als Blase daneben */
function CassetteBubble({
  cassette,
  frame,
  name,
  fromList,
  onOpen,
  onClose,
  onChanged,
  onError,
}: {
  cassette: PluggedCassette;
  frame: FrameView;
  /** Name des Rahmens */
  name: string;
  /** In der Tabelle gewählt: Die Blase steht an der Zeile */
  fromList: boolean;
  onOpen: (open: Open) => void;
  onClose: () => void;
  onChanged: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [ask, confirmDialog] = useConfirm();
  const { id, slot, label, ends } = cassette;
  const state = stateOf(cassette);
  const anchor = useCallback(
    () =>
      document.querySelector<HTMLElement>(
        fromList ? `[data-kassette-zeile="${slot}"] .link-title` : `[data-kassette="${slot}"]`,
      ),
    [fromList, slot],
  );
  const run = (send: Promise<string>) =>
    send.then(onChanged, (problem: unknown) =>
      onError(errorText(problem, "Das ließ sich nicht speichern.")),
    );
  const [here, there] = ends;
  const next = frame.numbers[cassette.kind];
  const swap = () =>
    ask(
      {
        title: `Kassette ${slot} tauschen?`,
        text: `Die neue Kassette bekommt ${next ? `die Nummer ${next}` : "keine Nummer"}${label ? `, ${label} wird nicht noch einmal vergeben` : ""}.${state === "gesteckt" ? " Die Verbindung bleibt eingetragen." : ""}`,
        action: "Tauschen",
      },
      () =>
        run(
          swapCassette(id).then(
            (now) =>
              `Kassette ${slot} ist getauscht${now.label ? ` und heißt jetzt ${now.label}` : ""}.`,
          ),
        ),
    );
  const remove = () =>
    ask(
      {
        title: `Kassette ${slot} herausnehmen?`,
        text: `Der Platz ist danach leer.${label ? ` Die Nummer ${label} vergibt die Werkbank nicht noch einmal.` : ""}`,
        action: "Herausnehmen",
        danger: true,
      },
      () => run(removeCassette(id).then(() => `Platz ${slot} ist jetzt leer.`)),
    );
  const report = (defect: boolean) =>
    run(
      reportCassette(id, defect).then(() =>
        defect
          ? `Kassette ${slot} ist als defekt gemeldet.`
          : `Kassette ${slot} steht wieder zur Wahl.`,
      ),
    );
  const disconnect = () =>
    here &&
    there &&
    cassette.cable_id !== null &&
    askDisconnect(
      ask,
      here.title,
      {
        id: cassette.cable_id,
        label,
        other: there.title,
        can_edit: true,
        cassette: { id, device_id: 0, device: name, slot },
      },
      onChanged,
      (problem) => onError(errorText(problem, "Das Kabel ließ sich nicht trennen.")),
    );
  return (
    <>
      <AnchorBubble
        label={`Kassette ${slot}`}
        title={
          <>
            Kassette {slot}
            {label && <small> · {label}</small>}
          </>
        }
        anchor={anchor}
        settled={`${state}-${label}`}
        onClose={onClose}
      >
        <div className="port-bubble-end">
          {here && there ? (
            <p>
              <strong>{here.title}</strong> nach <strong>{there.title}</strong>
            </p>
          ) : (
            <p>
              {state === "defekt"
                ? "Als defekt gemeldet, steht beim Verbinden nicht zur Wahl."
                : "Frei, beide Enden sind eingezogen."}
            </p>
          )}
          <p className="small">
            {cassetteText(cassette)}, reicht bis {cassette.reach} HE
          </p>
          {state === "frei" && frame.can_edit && !frame.mounted && (
            <p className="small">
              Der Rahmen ist nicht eingebaut. Bau ihn zuerst in ein Rack ein, dann lässt sich
              verbinden.
            </p>
          )}
        </div>
        <div className="actions">
          {state === "gesteckt" && (
            <button type="button" className="button button-primary" onClick={() => onOpen("weg")}>
              Ganzer Weg
            </button>
          )}
          {state === "frei" && frame.mounted && frame.can_connect && (
            <button
              type="button"
              className="button button-primary"
              onClick={() => onOpen("verbinden")}
            >
              Verbinden
            </button>
          )}
          {frame.can_edit && (
            <>
              <button type="button" className="button button-secondary" onClick={swap}>
                Kassette tauschen
              </button>
              {state === "frei" && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => void report(true)}
                >
                  Als defekt melden
                </button>
              )}
              {state === "defekt" && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => void report(false)}
                >
                  Doch in Ordnung
                </button>
              )}
              <button
                type="button"
                className="button button-secondary"
                onClick={() => onOpen("aendern")}
              >
                Ändern
              </button>
              {state !== "gesteckt" && (
                <button
                  type="button"
                  className="button button-secondary button-danger"
                  onClick={remove}
                >
                  Herausnehmen
                </button>
              )}
            </>
          )}
          {cassette.can_unplug && (
            <button
              type="button"
              className="button button-secondary button-danger"
              onClick={disconnect}
            >
              Kabel trennen
            </button>
          )}
        </div>
      </AnchorBubble>
      {confirmDialog}
    </>
  );
}

const STATE_PILLS = { frei: "pill", defekt: "pill pill-warn" };

/** Alle Kassetten als Tabelle, am Handy als Karten */
function CassetteTable({
  name,
  cassettes,
  selected,
  onSelect,
}: {
  name: string;
  cassettes: readonly PluggedCassette[];
  selected: number | null;
  onSelect: (slot: number) => void;
}) {
  return (
    <div
      className="table-wrap card-wrap table-sticky table-adapt cassette-table"
      tabIndex={0}
      role="region"
      aria-label="Kassetten als Liste"
    >
      <table className="table-cards">
        <caption className="visually-hidden">Kassetten in {name}</caption>
        <thead>
          <tr>
            <th scope="col">Platz</th>
            <th scope="col">Nummer</th>
            <th scope="col">Kabel</th>
            <th scope="col">Ein Ende</th>
            <th scope="col">Anderes Ende</th>
          </tr>
        </thead>
        <tbody>
          {cassettes.map((cassette) => {
            const { slot, ends } = cassette;
            const state = stateOf(cassette);
            return (
              <tr
                key={slot}
                data-kassette-zeile={slot}
                {...rowLink({ onOpen: () => onSelect(slot), selected: slot === selected })}
              >
                <th scope="row">
                  <button
                    type="button"
                    className="button-link link-title"
                    aria-label={`Kassette ${slot}`}
                    onClick={() => onSelect(slot)}
                  >
                    {slot}
                  </button>
                </th>
                <td data-label="Nummer">{cassette.label || "–"}</td>
                <td data-label="Kabel">
                  <span className="cassette-dot" data-farbe={cassette.color} aria-hidden="true" />
                  {cassetteText(cassette)}
                </td>
                <td data-label="Ein Ende">
                  {ends[0]?.title ??
                    (state !== "gesteckt" && <span className={STATE_PILLS[state]}>{state}</span>)}
                </td>
                <td data-label="Anderes Ende">{ends[1]?.title}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Seite eines Kassettenrahmens: seine Vorderseite, die Liste und alles, was man damit tun kann. */
export function CassettePanel({
  device,
  name,
  frame,
  failed,
  seat,
  slot,
  round,
  onSlot,
  onChanged,
  onError,
}: {
  device: number;
  name: string;
  frame: FrameView | null;
  failed: string | null;
  /** Wo der Rahmen sitzt */
  seat: Seat;
  /** gewählter Platz, steht in der Adresse */
  slot: number | null;
  /** zählt hoch, wenn sich etwas geändert hat */
  round: number;
  onSlot: (slot: number | null) => void;
  onChanged: (message: string) => void;
  onError: (message: string) => void;
}) {
  const [open, setOpen] = useState<Open | null>(null);
  const [fromList, setFromList] = useState(false);
  /** leerer Platz, in den eingesetzt wird; null: alle leeren */
  const [start, setStart] = useState<number | null>(null);
  const close = useCallback(() => {
    setOpen(null);
    onSlot(null);
  }, [onSlot]);
  if (!frame) {
    return (
      <section className="panel rack-section" aria-label="Kassetten">
        {failed ? <p role="alert">{failed}</p> : <p role="status">Wird geladen …</p>}
      </section>
    );
  }
  const cassette = frame.cassettes.find((entry) => entry.slot === slot);
  const toggle = (wanted: number, list: boolean) => {
    const same = wanted === slot && list === fromList;
    setFromList(list);
    setOpen(null);
    onSlot(same ? null : wanted);
  };
  const insert = (wanted: number | null) => {
    onSlot(null);
    setStart(wanted);
    setOpen("einsetzen");
  };
  const done = (message: string) => {
    setOpen(null);
    onChanged(message);
  };
  const forms = { frame, onSaved: done, onCancel: () => setOpen(null) };
  return (
    <section className="panel rack-section" aria-labelledby="kassetten-titel">
      <div className="rack-head">
        <h2 id="kassetten-titel">Kassetten</h2>
        <div className="actions">
          {frame.can_edit && frame.loose > 0 && frame.cassettes.length > 0 && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setOpen("zuordnen")}
            >
              Vorhandene Kabel zuordnen
            </button>
          )}
          {frame.can_edit && frame.cassettes.length < SLOTS && (
            <button type="button" className="button button-secondary" onClick={() => insert(null)}>
              Kassetten einsetzen
            </button>
          )}
          {frame.cassettes.length > 0 && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() =>
                void exportFrame(device).catch((problem: unknown) =>
                  onError(errorText(problem, "Der Excel-Export ist fehlgeschlagen.")),
                )
              }
            >
              Excel-Export
            </button>
          )}
        </div>
      </div>
      <p className="small">
        {frame.cassettes.length > 0
          ? "Klick eine Kassette an, dann siehst du beide Enden. Gefüllt: gesteckt. Umriss: frei. Der Streifen zeigt die Farbe des Kabels."
          : "Noch sitzt keine Kassette im Rahmen. Jede Kassette ist ein Patchkabel mit fester Nummer."}{" "}
        <InfoTip term="racks.kassette" />
      </p>
      <CassetteFront
        label={`Vorderseite von ${name}`}
        cassettes={frame.cassettes}
        selected={fromList ? null : slot}
        usable={(entry) => entry !== undefined || frame.can_edit}
        onSlot={(wanted, entry) => (entry ? toggle(wanted, false) : insert(wanted))}
      />
      {frame.cassettes.length > 0 && (
        <CassetteTable
          name={name}
          cassettes={frame.cassettes}
          selected={slot}
          onSelect={(wanted) => toggle(wanted, true)}
        />
      )}
      {cassette && (
        <CassetteBubble
          key={`${cassette.slot}-${fromList}`}
          cassette={cassette}
          frame={frame}
          name={name}
          fromList={fromList}
          onOpen={setOpen}
          onClose={close}
          onChanged={onChanged}
          onError={onError}
        />
      )}
      {cassette?.ends[0] && open === "weg" && (
        <DetailSheet label="Ganzer Weg" onClose={() => setOpen(null)}>
          <div className="detail-body">
            <WayPanel portId={cassette.ends[0].port_id} round={round} onChanged={onChanged} />
          </div>
        </DetailSheet>
      )}
      {cassette && open === "verbinden" && <PlugForm {...forms} cassette={cassette} seat={seat} />}
      {cassette && open === "aendern" && <CassetteForm {...forms} cassette={cassette} />}
      {open === "einsetzen" && <InsertForm {...forms} device={device} start={start} />}
      {open === "zuordnen" && <AssignForm {...forms} device={device} />}
    </section>
  );
}
