import { useEffect, useMemo, useState } from "react";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import type { NetHistory } from "../network/subnetsApi";
import { fetchDeviceHistory } from "./api";
import {
  dayOf,
  entriesOf,
  kindsIn,
  type HistoryEntry,
  type HistoryKind,
  type HistoryLine,
} from "./deviceHistory";

const KINDS: readonly [HistoryKind, string][] = [
  ["vlan", "VLANs"],
  ["kabel", "Kabel und Anschlüsse"],
  ["geraet", "Gerät und Platz"],
];
/** So viele Einträge stehen auf einmal da */
const STEP = 50;

const timeOf = (at: string) =>
  new Date(at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });

function Change({ line: { title, before, after } }: { line: HistoryLine }) {
  return (
    <li>
      <strong>{title}</strong>
      <span className="history-values">
        {before && (
          <del>
            <span className="visually-hidden">vorher </span>
            {before}
          </del>
        )}
        {after ? (
          <ins>
            <span className="visually-hidden">{before ? "jetzt " : "neu "}</span>
            {after}
          </ins>
        ) : (
          <span className="small">entfernt</span>
        )}
      </span>
    </li>
  );
}

function Entry({ entry }: { entry: HistoryEntry }) {
  return (
    <li>
      <div className="history-who">
        <time dateTime={entry.at}>
          {timeOf(entry.since) === timeOf(entry.at)
            ? timeOf(entry.at)
            : `${timeOf(entry.since)}–${timeOf(entry.at)}`}
        </time>
        {entry.by && <PersonName name={entry.by} oid={entry.oid} />}
      </div>
      <ul>
        {entry.created && (
          <li>
            <strong>Gerät angelegt</strong>
          </li>
        )}
        {entry.lines.map((line, index) => (
          <Change key={index} line={line} />
        ))}
      </ul>
    </li>
  );
}

/** Verlauf eines Rack-Geräts nach Tagen; je Eintrag steht nur, was sich geändert hat. */
export function DeviceHistory({
  id,
  round = 0,
}: {
  id: number;
  /** zählt hoch, wenn sich am Gerät etwas geändert hat; der Filter bleibt dabei */
  round?: number;
}) {
  const [rows, setRows] = useState<NetHistory[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [kind, setKind] = useState<HistoryKind | null>(null);
  const [shown, setShown] = useState(STEP);
  useEffect(() => {
    let active = true;
    fetchDeviceHistory(id).then(
      (found) => {
        if (active) {
          setRows(found);
          setFailed(false);
        }
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [id, round]);
  const kinds = useMemo(() => kindsIn(rows ?? []), [rows]);
  const entries = useMemo(() => entriesOf(rows ?? [], kind), [rows, kind]);
  if (failed) {
    return <p role="alert">Der Verlauf konnte nicht geladen werden.</p>;
  }
  if (!rows) {
    return <Loading page />;
  }
  if (entries.length === 0) {
    return <p>Noch kein Eintrag.</p>;
  }
  const visible = entries.slice(0, shown);
  const days = [...new Set(visible.map((entry) => dayOf(entry.at)))];
  const choose = (value: HistoryKind | null) => {
    setKind(value);
    setShown(STEP);
  };
  return (
    <>
      {kinds.size > 1 && (
        <div className="segmented" role="group" aria-label="Verlauf zeigen">
          <button type="button" aria-pressed={kind === null} onClick={() => choose(null)}>
            Alles
          </button>
          {KINDS.filter(([key]) => kinds.has(key)).map(([key, name]) => (
            <button key={key} type="button" aria-pressed={kind === key} onClick={() => choose(key)}>
              {name}
            </button>
          ))}
        </div>
      )}
      {days.map((day) => (
        <section key={day} className="history-day">
          <h2>{day}</h2>
          <ol>
            {visible
              .filter((entry) => dayOf(entry.at) === day)
              .map((entry, index) => (
                <Entry key={`${entry.at}-${index}`} entry={entry} />
              ))}
          </ol>
        </section>
      ))}
      {entries.length > shown && (
        <div className="actions">
          <button
            type="button"
            className="button button-ghost"
            onClick={() => setShown((current) => current + STEP)}
          >
            Weitere {Math.min(STEP, entries.length - shown)} anzeigen
          </button>
        </div>
      )}
    </>
  );
}
