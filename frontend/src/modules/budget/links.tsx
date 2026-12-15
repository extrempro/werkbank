import { CopyButton } from "../../components/CopyButton";
import { Icon } from "../../components/Icon";
import { Link } from "../../components/Link";
import {
  BUDGET_CONTRACTS_PATH,
  BUDGET_INVOICES_PATH,
  BUDGET_INVOICES_QUICK_PATH,
  BUDGET_ITEMS_PATH,
} from "../../navigation";
import { documentUrl, INVOICE_LINES_MAX } from "./api";

/** Eigene Adressen für Budgetposten, Rechnungen und Verträge, zum Springen und Weitergeben. */
function withYear(path: string, year: number | null | undefined): string {
  return year ? `${path}?jahr=${year}` : path;
}

export function itemPath(id: number, year?: number | null): string {
  return withYear(`${BUDGET_ITEMS_PATH}/${id}`, year);
}

export function invoicePath(id: number, year?: number | null): string {
  return withYear(`${BUDGET_INVOICES_PATH}/${id}`, year);
}

/** Adresse der Rechnungsmaske, vorbelegt aus Budgetposten (?neu=1&posten=1,2&jahr=). */
export function invoiceFromItemsPath(itemIds: readonly number[], year: number | null): string {
  const query = new URLSearchParams({ neu: "1", posten: itemIds.join(",") });
  if (year !== null) {
    query.set("jahr", String(year));
  }
  return `${BUDGET_INVOICES_PATH}?${query.toString()}`;
}

/** Adresse der Schnellerfassung: je Budgetposten eine Rechnung (?posten=1,2&jahr=). */
export function quickInvoicesPath(itemIds: readonly number[], year: number | null): string {
  const query = new URLSearchParams({ posten: itemIds.join(",") });
  if (year !== null) {
    query.set("jahr", String(year));
  }
  return `${BUDGET_INVOICES_QUICK_PATH}?${query.toString()}`;
}

/** Posten-IDs aus ?posten=1,2 (ungültige fallen weg, höchstens INVOICE_LINES_MAX). */
export function itemIdsFromParam(value: string): number[] {
  const ids = value
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((id) => Number.isInteger(id) && id > 0);
  return [...new Set(ids)].slice(0, INVOICE_LINES_MAX);
}

export function contractPath(id: number): string {
  return `${BUDGET_CONTRACTS_PATH}/${id}`;
}

/** Geschäftsjahr aus `?jahr=` der Adresse; ohne lesbares Jahr null. */
export function linkedYear(text: string): number | null {
  return /^\d{4}$/.test(text) ? Number(text) : null;
}

/** Adresse der Ansicht mit dem Kopier-Symbol dahinter, z. B. zum Weiterschicken. */
export function CopyLinkBar({ path }: { path: string }) {
  return (
    <div className="budget-link-bar">
      <span className="mono budget-link-url">{window.location.origin + path}</span>
      <CopyButton value={window.location.origin + path} label="Link kopieren" />
      <p className="small budget-link-state">
        Wer den Link öffnet, braucht eine Rolle im IT-Budget.
      </p>
    </div>
  );
}

/** Kopier-Symbol für den Link zu einem verknüpften Eintrag. */
function CopyLinkIcon({ path, what }: { path: string; what: string }) {
  return <CopyButton value={window.location.origin + path} label={`Link zu ${what} kopieren`} />;
}

/** Symbol, das den PDF-Beleg einer Rechnung direkt öffnet. */
export function PdfLink({
  invoiceId,
  number,
  small = false,
}: {
  invoiceId: number;
  number: string;
  /** Kleiner, z. B. in einer Tabellenzeile */
  small?: boolean;
}) {
  const label = `PDF von Rechnung ${number} öffnen`;
  return (
    <a
      className={small ? "budget-pdf budget-pdf-small" : "budget-pdf"}
      href={documentUrl(invoiceId)}
      aria-label={label}
      title={label}
    >
      <Icon name="pdf" />
    </a>
  );
}

export interface LinkedEntry {
  key: string;
  /** Art des Eintrags, z. B. „Vertrag“ oder „Rechnung“ */
  kind: string;
  /** Nummer oder Titel, für Link und Kopierknopf */
  label: string;
  path: string;
  extra?: string;
  /** Gesetzt: Rechnung mit PDF-Beleg */
  pdf?: { invoiceId: number; number: string };
}

/** „Verknüpft“: Sprünge zu den zugehörigen Einträgen, je mit Link zum Kopieren und PDF. */
export function LinkedBlock({ entries, id }: { entries: LinkedEntry[]; id: string }) {
  return (
    <section className="budget-linked" aria-labelledby={id}>
      <h3 id={id}>Verknüpft</h3>
      {entries.length === 0 ? (
        <p className="small budget-muted">Noch nichts verknüpft.</p>
      ) : (
        <ul>
          {entries.map((entry) => (
            <li key={entry.key}>
              <span className="small budget-linked-kind">{entry.kind}</span>
              <Link to={entry.path}>{entry.label}</Link>
              {entry.extra && <span className="small budget-muted">{entry.extra}</span>}
              <span className="budget-linked-actions">
                <CopyLinkIcon path={entry.path} what={entry.label} />
                {entry.pdf && <PdfLink invoiceId={entry.pdf.invoiceId} number={entry.pdf.number} />}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
