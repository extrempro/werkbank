import { useState } from "react";
import type { DnsRow } from "./checkApi";
import { canShorten, linesOf, parts, shorten, type Line } from "./valueDiff";

/* Lange DNS-Werte über die volle Breite: nur die Abweichung ist markiert, sehr lange sind gekürzt. */

/** Ein Wert; markiert ist, was im anderen (`line.partner`) nicht steht */
export function LongText({ line, full }: { line: Line; full: boolean }) {
  return (
    <code className="dns-text">
      {parts(line.value, line.partner).map((part, index) => {
        const short = full ? null : shorten(part, index, line.partner !== undefined);
        const text = short ? (
          <>
            {short.start}
            <span className="dns-gap" title={`${short.omitted} Zeichen ausgelassen`}>
              …
            </span>
            {short.end}
          </>
        ) : (
          part.text
        );
        return part.other ? <mark key={index}>{text}</mark> : <span key={index}>{text}</span>;
      })}
    </code>
  );
}

/** „Ganz zeigen“, wenn sich etwas kürzen lässt */
export function FullButton({
  lines,
  full,
  onChange,
}: {
  lines: readonly Line[];
  full: boolean;
  onChange: (full: boolean) => void;
}) {
  if (!lines.some(canShorten)) {
    return null;
  }
  return (
    <button
      type="button"
      className="button button-ghost button-dense"
      aria-expanded={full}
      onClick={() => onChange(!full)}
    >
      {full ? "Kürzen" : "Ganz zeigen"}
    </button>
  );
}

const SIDES: Record<Line["side"], string> = {
  beide: "Gleich",
  zone: "In der Zone",
  dns: "Im DNS",
};

/** In der Liste und bei mehreren: ein Wert je Zeile, gleiche stehen nur einmal da */
export function LongLines({
  row,
  changedOnly = false,
}: {
  row: DnsRow;
  /** Nur, was beim Übernehmen dazukommt oder wegfällt */
  changedOnly?: boolean;
}) {
  const [full, setFull] = useState(false);
  const lines = linesOf(row).filter((line) => !changedOnly || line.side !== "beide");
  const label = (line: Line) =>
    changedOnly ? (line.side === "zone" ? "weg" : "neu") : SIDES[line.side];
  return (
    <div className={changedOnly ? "dns-lines dns-lines-narrow" : "dns-lines"}>
      <dl>
        {lines.map((line, index) => (
          <div key={`${line.side}-${index}`} data-seite={line.side}>
            <dt>{label(line)}</dt>
            <dd data-ganz={line.partner === undefined && line.side !== "beide" ? "" : undefined}>
              <LongText line={line} full={full} />
            </dd>
          </div>
        ))}
        {row.cname && !changedOnly && (
          <div data-seite="dns">
            <dt>Im DNS</dt>
            <dd data-ganz="">
              <small>CNAME</small> <code className="dns-text">{row.cname}</code>
            </dd>
          </div>
        )}
      </dl>
      <FullButton lines={lines} full={full} onChange={setFull} />
    </div>
  );
}
