import { useEffect, useRef, type ReactNode } from "react";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { CopyButton } from "../../components/CopyButton";
import { DetailSheet, type SheetPaging } from "../../components/DetailSheet";
import { FileDrop } from "../../components/FileDrop";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PdfPreview } from "../../components/PdfPreview";
import { PersonName } from "../../components/PersonName";
import {
  deleteDocument,
  DOCUMENT_MAX_MB,
  documentUrl,
  fileSize,
  formatBudgetDay,
  formatEntered,
  formatEuro,
  formatRate,
  freeCents,
  invoiceLabel,
  STATUS_LABELS,
  type Invoice,
  type InvoiceLine,
  type ItemAmounts,
} from "./api";
import { contractPath, invoicePath, itemPath } from "./links";
import { DeleteButton } from "./shared";

/** Was die Rechnung für den Budgetposten heißt; sie ist in „noch frei“ schon abgezogen. */
function LineEffect({ amounts }: { amounts: ItemAmounts | undefined }) {
  const free = amounts ? freeCents(amounts) : null;
  if (!amounts) {
    return null;
  }
  if (free === null || amounts.expected_cents === null) {
    return <>Posten ohne Plan</>;
  }
  if (free < 0) {
    return (
      <strong className="budget-bad">Posten liegt damit {formatEuro(-free)} über dem Plan</strong>
    );
  }
  return (
    <>
      Damit auf dem Posten noch frei: {formatEuro(free)} von {formatEuro(amounts.expected_cents)}
    </>
  );
}

/** Budgetposten der Rechnung, die durch sie (und andere Rechnungen) über dem Plan liegen. */
function overPlan(entry: Invoice, amounts: ReadonlyMap<number, ItemAmounts>): string[] {
  const names = new Map<number, string>();
  for (const line of entry.lines) {
    const own = amounts.get(line.item_id);
    const free = own ? freeCents(own) : null;
    if (free !== null && free < 0) {
      names.set(line.item_id, `${line.item_name} liegt damit ${formatEuro(-free)} über dem Plan.`);
    }
  }
  return [...names.values()];
}

function lineNotes(line: InvoiceLine): string {
  return [
    `${formatRate(line.tax_rate_bp)} Steuer`,
    line.description,
    line.is_project ? "Projekt" : "",
    line.is_yearly ? "jährlich" : "",
    line.closes_item ? "schließt den Posten ab" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Eine Rechnung als breites Blatt von rechts: links der Beleg, rechts Betrag, Posten, Verlauf. */
export function InvoiceSheet({
  entry,
  year,
  amounts,
  canEdit,
  canBook,
  mayChange,
  hasNext,
  paging,
  onBook,
  onEdit,
  onDelete,
  onUpload,
  onDocumentDeleted,
  onClose,
}: {
  entry: Invoice;
  /** Geschäftsjahr der Liste, für die Links */
  year: number;
  /** Beträge der Budgetposten im Geschäftsjahr, je ID */
  amounts: ReadonlyMap<number, ItemAmounts>;
  canEdit: boolean;
  canBook: boolean;
  mayChange: boolean;
  /** Nach dem Buchen wartet noch eine zu prüfende Rechnung. */
  hasNext: boolean;
  paging: SheetPaging;
  onBook: () => unknown;
  onEdit: () => void;
  onDelete: () => unknown;
  onUpload: (file: File | undefined) => void;
  onDocumentDeleted: () => void;
  onClose: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [entry.id]);
  const label = invoiceLabel(entry);
  const booked = entry.status === "gebucht";
  // Ohne interne Nummer lehnt der Server das Buchen ab.
  const missing = entry.internal_number === "";
  const mayBook = canBook && !booked && !missing;
  const contracts = [
    ...new Map(
      entry.lines.flatMap((line) =>
        line.contract_id === null
          ? []
          : [[line.contract_id, line.contract_title ?? "Vertrag"] as const],
      ),
    ),
  ];
  const facts: [string, ReactNode][] = [
    ["Interne Nummer", missing ? <strong className="budget-bad">fehlt</strong> : label],
    ["Externe Nummer", entry.number || "–"],
  ];
  for (const [id, title] of contracts) {
    facts.push([
      "Vertrag",
      <Link key={id} to={contractPath(id)}>
        {title}
      </Link>,
    ]);
  }
  return (
    <DetailSheet
      label={`Rechnung ${label}`}
      onClose={onClose}
      wide
      paging={paging}
      tools={
        <CopyButton
          value={window.location.origin + invoicePath(entry.id, year)}
          label="Link kopieren"
        />
      }
      foot={
        canEdit && (
          <>
            {mayBook && (
              <ConfirmButton
                className="button button-primary"
                confirm={{
                  title: "Rechnung buchen?",
                  text: [
                    `Rechnung ${label} über ${formatEuro(entry.gross_cents)} wird gebucht und zählt ab dann zum Ist ihrer Budgetposten.`,
                    ...overPlan(entry, amounts),
                    entry.doc_name === null ? "Es fehlt noch ein Beleg." : "",
                    "Danach ändern und löschen sie nur noch Budgetverwalter.",
                  ]
                    .filter(Boolean)
                    .join(" "),
                  action: "Buchen",
                }}
                onConfirm={onBook}
              >
                {hasNext ? "Buchen und weiter" : "Buchen"}
              </ConfirmButton>
            )}
            {mayChange && (
              <>
                <button
                  type="button"
                  className={mayBook ? "button button-secondary" : "button button-primary"}
                  onClick={onEdit}
                >
                  Bearbeiten
                </button>
                <span className="detail-sheet-foot-end">
                  <ConfirmButton
                    className="button button-secondary button-danger"
                    confirm={{
                      title: "Rechnung löschen?",
                      text: `Rechnung ${label} wird mit allen Positionen${entry.doc_name ? " und dem Beleg" : ""} gelöscht.`,
                      action: "Löschen",
                      danger: true,
                    }}
                    onConfirm={onDelete}
                  >
                    Löschen
                  </ConfirmButton>
                </span>
              </>
            )}
            {canBook && !booked && missing && (
              <p className="small budget-muted">
                Zum Buchen fehlt die interne Rechnungsnummer. Trag sie unter „Bearbeiten“ ein.
              </p>
            )}
            {!canBook && (
              <p className="small budget-muted">
                {booked
                  ? "Gebuchte Rechnungen ändert nur der Budgetverwalter."
                  : "Buchen darf nur der Budgetverwalter."}
              </p>
            )}
          </>
        )
      }
    >
      <div className="budget-invoice-sheet">
        <div className="budget-sheet">
          <header>
            <p className="small budget-muted">
              {entry.invoicer_name} · {formatBudgetDay(entry.invoice_date)}
            </p>
            <h2 ref={heading} tabIndex={-1}>
              Rechnung {label}
            </h2>
            <p className="budget-badges">
              <span className={`pill ${booked ? "pill-ok" : "pill-todo"} budget-pill`}>
                {STATUS_LABELS[entry.status]}
              </span>
            </p>
          </header>
          <section className="budget-money" aria-label="Betrag">
            <p className="budget-money-main">
              <strong>{formatEuro(entry.gross_cents)}</strong> <span>brutto</span>
            </p>
            <p className="small budget-muted">{formatEuro(entry.net_cents)} netto</p>
          </section>
          <section aria-labelledby="rechnung-posten">
            <h3>
              <span id="rechnung-posten">
                {entry.lines.length === 1
                  ? "Budgetposten"
                  : `Verteilt auf ${entry.lines.length} Positionen`}
              </span>{" "}
              <InfoTip term="budget.noch-frei" />
            </h3>
            <ul className="budget-sheet-list">
              {entry.lines.map((line) => (
                <li key={line.id}>
                  <span>
                    <Link to={itemPath(line.item_id, year)}>{line.item_name}</Link>
                    <span className="small budget-muted tenant-part">
                      <span className="mono">{line.item_number}</span> · {line.account_number}{" "}
                      {line.account_name}
                    </span>
                  </span>
                  <span className="betrag">{formatEuro(line.gross_cents)}</span>
                  <span className="small budget-sheet-note">
                    <LineEffect amounts={amounts.get(line.item_id)} />
                    <span className="budget-muted tenant-part">{lineNotes(line)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="rechnung-angaben">
            <h3 id="rechnung-angaben">Angaben</h3>
            <dl className="facts facts-dense">
              {facts.map(([term, value], index) => (
                <div key={`${term}-${index}`}>
                  <dt>{term}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section aria-labelledby="rechnung-verlauf">
            <h3 id="rechnung-verlauf">Verlauf</h3>
            <ul className="budget-sheet-list">
              {booked && (
                <li>
                  <span>
                    Gebucht
                    {entry.booked_at && (
                      <span className="small budget-muted tenant-part">
                        {formatEntered(entry.booked_at)}
                      </span>
                    )}
                  </span>
                  {entry.booked_by_name && (
                    <PersonName oid={entry.booked_by_oid} name={entry.booked_by_name} />
                  )}
                </li>
              )}
              <li>
                <span>
                  Eingetragen
                  <span className="small budget-muted tenant-part">
                    {formatEntered(entry.created_at)}
                  </span>
                </span>
                {entry.created_by_name && (
                  <PersonName oid={entry.created_by_oid} name={entry.created_by_name} />
                )}
              </li>
            </ul>
          </section>
        </div>
        <section className="budget-invoice-doc" aria-labelledby="rechnung-beleg">
          <h3 id="rechnung-beleg">Beleg</h3>
          {entry.doc_name ? (
            <>
              <div className="budget-invoice-file">
                <span>
                  <a href={documentUrl(entry.id)} download={entry.doc_name}>
                    {entry.doc_name}
                  </a>
                  <span className="small budget-muted tenant-part">
                    PDF{entry.doc_size ? `, ${fileSize(entry.doc_size)}` : ""}
                  </span>
                </span>
                {mayChange && (
                  <DeleteButton
                    what={`Beleg von Rechnung ${label}`}
                    run={() => deleteDocument(entry.id)}
                    onDeleted={onDocumentDeleted}
                  />
                )}
              </div>
              <PdfPreview
                key={`${entry.id}-${entry.doc_name}-${entry.doc_size}`}
                source={documentUrl(entry.id)}
                name={entry.doc_name}
              />
            </>
          ) : mayChange ? (
            <FileDrop
              label={`Beleg zu Rechnung ${label} (PDF, bis ${DOCUMENT_MAX_MB} MB)`}
              accept="application/pdf,.pdf"
              onFile={onUpload}
            />
          ) : (
            <p className="small budget-muted">kein Beleg</p>
          )}
        </section>
      </div>
    </DetailSheet>
  );
}
