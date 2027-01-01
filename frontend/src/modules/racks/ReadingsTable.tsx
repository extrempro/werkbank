import { useState } from "react";
import { InfoTip } from "../../components/InfoTip";
import type { FiberReading, Readings } from "./api";
import { decimal, oddOf } from "./readings";

/** So viele Fasern stehen zuerst da (design.md, „Lange Listen“) */
const ROWS = 200;

/** Ergebnis des Messgeräts und was gegenüber den übrigen Fasern auffällt */
function Result({ entry, odd }: { entry: FiberReading; odd: string | undefined }) {
  const strange = odd !== undefined && entry.passed !== false;
  const why = entry.hint || odd;
  return (
    <>
      <span className="run-tested">
        {entry.passed !== null && (
          <span className={entry.passed ? "pill pill-ok" : "pill pill-bad"}>
            {entry.passed ? "bestanden" : "durchgefallen"}
          </span>
        )}
        {strange && <span className="pill pill-todo">auffällig</span>}
        {entry.passed === null && !strange && "–"}
      </span>
      {why && <div className="small">{why}</div>}
    </>
  );
}

/** Messwerte je Faser; zeigt zuerst nur, was Aufmerksamkeit braucht. */
export function ReadingsTable({ readings, caption }: { readings: Readings; caption: string }) {
  const [all, setAll] = useState(false);
  const [limit, setLimit] = useState(ROWS);
  const odd = oddOf(readings.fibers);
  const marked = readings.fibers.filter((entry) => entry.passed === false || odd.has(entry.fiber));
  const rows = all || marked.length === 0 ? readings.fibers : marked;
  return (
    <div className="readings">
      {marked.length > 0 && (
        <div className="readings-pick">
          <div className="segmented segmented-compact" role="group" aria-label="Fasern zeigen">
            <button type="button" aria-pressed={!all} onClick={() => setAll(false)}>
              Nur auffällige ({marked.length})
            </button>
            <button type="button" aria-pressed={all} onClick={() => setAll(true)}>
              Alle ({readings.fibers.length})
            </button>
          </div>
          <InfoTip term="racks.auffaellig" />
        </div>
      )}
      <div className="readings-scroll" tabIndex={0} role="region" aria-label={caption}>
        <table>
          <caption className="visually-hidden">{caption}</caption>
          <thead>
            <tr>
              <th scope="col">Faser</th>
              <th scope="col" className="readings-value">
                Länge (m)
              </th>
              {readings.waves.map((wave) => (
                <th key={wave} scope="col" className="readings-value">
                  {wave} nm (dB)
                </th>
              ))}
              <th scope="col">Ergebnis</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((entry) => (
              <tr key={entry.fiber}>
                <th scope="row">
                  {entry.fiber} <span className="small">Nr. {entry.no}</span>
                </th>
                <td className="readings-value">{decimal(entry.length, 1)}</td>
                {readings.waves.map((wave, at) => (
                  <td key={wave} className="readings-value">
                    {decimal(entry.loss[at] ?? null, 2)}
                  </td>
                ))}
                <td>
                  <Result entry={entry} odd={odd.get(entry.fiber)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > limit && (
        <button
          type="button"
          className="button button-secondary"
          onClick={() => setLimit(limit + ROWS)}
        >
          Weitere {Math.min(ROWS, rows.length - limit)} anzeigen
        </button>
      )}
    </div>
  );
}
