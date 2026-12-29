import type { DnsRow } from "./checkApi";

/* DNS-Abgleich: worin sich ein Eintrag unterscheidet, welche Ansicht ihn zeigt und wie das in
   Worten heißt. Reine Funktionen für Liste, Fenster und Mehrfachaktionen. */

export type DnsKind = "ttl" | "werte" | "fehlt" | "unklar";

export const KINDS: Record<DnsKind, { label: string; pill: string }> = {
  ttl: { label: "Nur TTL", pill: "pill pill-todo" },
  werte: { label: "Andere Werte", pill: "pill pill-bad" },
  fehlt: { label: "Fehlt im DNS", pill: "pill pill-bad" },
  unklar: { label: "Nicht zu übernehmen", pill: "pill pill-neutral" },
};

export function kindOf(row: DnsRow): DnsKind {
  if (!row.can_adopt) {
    return "unklar";
  }
  if (row.status === "fehlt") {
    return "fehlt";
  }
  return row.missing.length > 0 || row.extra.length > 0 ? "werte" : "ttl";
}

/** Noch zu klären: weicht ab und ist nicht bewusst so gelassen */
export const isOpen = (row: DnsRow) =>
  !row.accepted && ["abweichend", "fehlt", "fehler"].includes(row.status);

/** Werte der Zone; ohne aktive die nicht aktiven */
export const zoneValues = (row: DnsRow) => (row.expected.length > 0 ? row.expected : row.inactive);
export const isIdle = (row: DnsRow) => row.expected.length === 0 && row.inactive.length > 0;
export const isExact = (row: DnsRow) => Boolean(row.ttl_server);

const numbers = new Intl.NumberFormat("de-DE");
export const seconds = (value: number) => `${numbers.format(value)} s`;

const UNITS: [number, string, string][] = [
  [86400, "Tag", "Tage"],
  [3600, "Stunde", "Stunden"],
  [60, "Minute", "Minuten"],
];

/** z. B. „3.600 s (1 Stunde)“ */
export function ttlText(value: number): string {
  const unit = UNITS.find(([size]) => value >= size && value % size === 0);
  if (!unit) {
    return seconds(value);
  }
  const [size, one, many] = unit;
  return `${seconds(value)} (${value / size} ${value === size ? one : many})`;
}

/** TTL im DNS: genau oder mindestens (Restzeit) */
export const dnsTtlText = (row: DnsRow, value: number) =>
  isExact(row) ? seconds(value) : `mindestens ${seconds(value)}`;

/** Größte erlaubte TTL (wie beim Eintrag in der Zone) */
const TTL_MAX = 2_147_483_647;

/** Lässt sich der Eintrag mit dieser Eingabe übernehmen? Eine genaue TTL braucht keine. */
export function ttlValid(row: DnsRow, text: string): boolean {
  if (row.public_ttl == null || isExact(row)) {
    return true;
  }
  return /^\d+$/.test(text) && Number(text) >= row.public_ttl && Number(text) <= TTL_MAX;
}

/** Warum man bei diesem Typ genauer hinsehen sollte */
export function careText(row: DnsRow): string {
  if (row.type === "MX") {
    return "Betrifft den Empfang von Mails.";
  }
  return row.type === "NS" ? "Betrifft die ganze Zone." : "";
}

/** Was an einem Eintrag nicht stimmt, in einem Satz */
export function sentence(row: DnsRow): string {
  if (row.status === "fehler") {
    return "Die Abfrage ist fehlgeschlagen. Der nächste Abgleich versucht es wieder.";
  }
  if (!row.can_adopt) {
    return row.second
      ? "Nur der zweite DNS-Server antwortet anders. Die Zone stimmt."
      : "Der Eintrag weicht ab.";
  }
  if (row.cname) {
    return "Der Name ist im DNS ein CNAME.";
  }
  if (row.status === "fehlt") {
    return "Der Eintrag steht nur in der Zone.";
  }
  if (isIdle(row)) {
    return "In der Zone nicht aktiv, im DNS aber vorhanden.";
  }
  if (kindOf(row) === "ttl") {
    const high = isExact(row) && (row.zone_ttl ?? 0) > (row.public_ttl ?? 0);
    return `Die TTL in der Zone ist zu ${high ? "hoch" : "niedrig"}.`;
  }
  const parts = [
    row.extra.length > 0 && `${row.extra.length} nur im DNS`,
    row.missing.length > 0 && `${row.missing.length} nur in der Zone`,
    row.public_ttl != null && "auch die TTL ist anders",
  ].filter(Boolean);
  return `${parts.join(", ")}.`;
}

export type DnsView = "offen" | "neu" | DnsKind | "ok" | "gelassen" | "alle";

export const VIEWS: { value: DnsView; label: string }[] = [
  { value: "offen", label: "Zu klären" },
  { value: "neu", label: "Neu" },
  { value: "ttl", label: KINDS.ttl.label },
  { value: "werte", label: KINDS.werte.label },
  { value: "fehlt", label: KINDS.fehlt.label },
  { value: "unklar", label: KINDS.unklar.label },
  { value: "ok", label: "In Ordnung" },
  { value: "gelassen", label: "Bewusst so gelassen" },
  { value: "alle", label: "Alle" },
];

/** Bewusst so gelassene Einträge stehen nur unter „Bewusst so gelassen“ und „Alle“. */
export function inView(row: DnsRow, view: DnsView): boolean {
  switch (view) {
    case "alle":
      return true;
    case "gelassen":
      return Boolean(row.accepted);
    case "ok":
      return !row.accepted && (row.status === "ok" || row.status === "inaktiv");
    case "offen":
      return isOpen(row);
    case "neu":
      return isOpen(row) && row.new;
    default:
      return isOpen(row) && kindOf(row) === view;
  }
}

/** Namen der Ansichten in Adressen von vor 0.420.0 (Links, Lesezeichen) */
const OLD_VIEWS: Record<string, DnsView> = { abweichend: "werte", fehler: "unklar" };

/** Ansicht aus der Adresse (…?ansicht=neu); sonst „Zu klären“. */
export function viewFrom(value: string): DnsView {
  return OLD_VIEWS[value] ?? VIEWS.find((view) => view.value === value)?.value ?? "offen";
}

/** Zeilen mit allen Suchwörtern in Name, Zone, Typ oder Werten. */
export function searchRows(rows: DnsRow[], query: string): DnsRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return rows;
  }
  return rows.filter((row) => {
    const values = [...row.expected, ...row.inactive, ...row.public, row.cname ?? ""];
    const text = [row.fqdn, row.zone, row.type, ...values].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
