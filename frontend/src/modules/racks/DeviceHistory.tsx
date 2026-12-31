import { useEffect, useMemo, useState } from "react";
import { formatDateTime } from "../../api";
import { Icon } from "../../components/Icon";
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
  type HistoryPort,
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

/** „14:20“, „12:00–18:00“ oder über Mitternacht mit Datum */
export function spanOf({ since, at }: Pick<HistoryEntry, "since" | "at">): string {
  if (dayOf(since) !== dayOf(at)) {
    return `${formatDateTime(since)} – ${formatDateTime(at)}`;
  }
  return timeOf(since) === timeOf(at) ? timeOf(at) : `${timeOf(since)}–${timeOf(at)}`;
}

function Entry({ entry }: { entry: HistoryEntry }) {
  return (
    <li>
      <div className="history-who">
        <time dateTime={entry.at}>{spanOf(entry)}</time>
        {entry.read && (
          <span className="origin-mark">
            <Icon name="bestand" small /> vom Switch gelesen
          </span>
        )}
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
  port = null,
  onAllPorts,
}: {
  id: number;
  /** zählt hoch, wenn sich am Gerät etwas geändert hat; der Filter bleibt dabei */
  round?: number;
  /** Nur die VLANs dieses Anschlusses; `name` wie am Gerät */
  port?: (HistoryPort & { name: string }) | null;
  onAllPorts?: () => void;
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
  const wanted = port ? "vlan" : kind;
  const entries = useMemo(() => entriesOf(rows ?? [], wanted, port), [rows, wanted, port]);
  if (failed) {
    return <p role="alert">Der Verlauf konnte nicht geladen werden.</p>;
  }
  if (!rows) {
    return <Loading page />;
  }
  const only = port && (
    <div className="actions history-port">
      <strong>Nur Anschluss {port.name}</strong>
      <button type="button" className="button button-ghost" onClick={onAllPorts}>
        Alle Anschlüsse zeigen
      </button>
    </div>
  );
  if (entries.length === 0) {
    return (
      <>
        {only}
        <p>Noch kein Eintrag.</p>
      </>
    );
  }
  const visible = entries.slice(0, shown);
  const days = [...new Set(visible.map((entry) => dayOf(entry.at)))];
  const choose = (value: HistoryKind | null) => {
    setKind(value);
    setShown(STEP);
  };
  return (
    <>
      {only}
      {!port && kinds.size > 1 && (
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
      {entries.some((entry) => entry.read) && (
        <p className="small">
          Bei „vom Switch gelesen“ liegt die Änderung in der genannten Zeit. Wer sie am Switch
          gemacht hat, ist nicht bekannt.
        </p>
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
