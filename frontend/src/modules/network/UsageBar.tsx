/** Ein Stück des Balkens; `art` bestimmt Farbe und Muster, der Text sagt dasselbe in Worten. */
export interface BarPart {
  art: "vergeben" | "dhcp" | "ok" | "abweichend" | "gelassen" | "offen" | "inaktiv";
  count: number;
}

/** Mindestbreite in Prozent, damit auch wenige Einträge zu sehen sind */
const MIN_SHARE = 2;

/** Schmaler Balken neben Zahlen in Worten; für Screenreader ausgeblendet, die Zahlen genügen. */
export function ShareBar({
  parts,
  total,
  tight = false,
}: {
  parts: readonly BarPart[];
  total: number;
  tight?: boolean;
}) {
  return (
    <span className="share-bar" data-eng={tight ? "" : undefined} aria-hidden="true">
      {parts
        .filter((part) => part.count > 0)
        .map((part) => (
          <i
            key={part.art}
            data-art={part.art}
            style={{ width: `${Math.max(MIN_SHARE, (part.count / total) * 100)}%` }}
          />
        ))}
    </span>
  );
}

/** Belegung eines Netzes: vergeben, DHCP-Bereich, frei. */
export function UsageBar({
  used,
  usable,
  free,
  tight = false,
}: {
  used: number;
  usable: number;
  free: number;
  tight?: boolean;
}) {
  const dhcp = Math.max(usable - used - free, 0);
  const left = free.toLocaleString("de");
  return (
    <div className="share">
      <ShareBar
        parts={[
          { art: "vergeben", count: used },
          { art: "dhcp", count: dhcp },
        ]}
        total={usable}
        tight={tight}
      />
      <span className="share-text">
        <span>
          {used.toLocaleString("de")} von {usable.toLocaleString("de")}
        </span>
        <span className={tight ? "share-tight" : "budget-muted"}>
          {free === 0 ? "nichts frei" : tight ? `nur noch ${left} frei` : `${left} frei`}
        </span>
        {dhcp > 0 && <span className="budget-muted">{dhcp.toLocaleString("de")} DHCP</span>}
      </span>
    </div>
  );
}
