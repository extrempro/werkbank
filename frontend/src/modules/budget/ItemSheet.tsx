import { useEffect, useRef, type ReactNode } from "react";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { CopyButton } from "../../components/CopyButton";
import { DetailSheet, type SheetPaging } from "../../components/DetailSheet";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { projectPath } from "../projects/api";
import {
  deleteItem,
  formatBudgetDay,
  formatEuro,
  invoiceLabel,
  formatRate,
  freeCents,
  PLAN_TYPE_LABELS,
  runtimeText,
  type Invoice,
  type ItemRow,
} from "./api";
import { contractPath, invoicePath, itemPath, PdfLink } from "./links";
import { PlanTypePill, rowPlanType, StatusPill } from "./pills";
import { DeleteButton } from "./shared";

/** Wie viel vom Plan noch frei ist: eine Zahl, ein Balken und die Beträge dahinter. */
function ItemMoney({ row, label }: { row: ItemRow; label: string }) {
  const free = freeCents(row);
  const spent = row.actual_cents + row.pending_cents;
  const whole = Math.max(row.expected_cents ?? 0, spent, 1);
  const width = (cents: number) => `${(Math.max(0, cents) / whole) * 100}%`;
  const over = free !== null && free < 0;
  const words =
    free === null
      ? "ohne Plan erfasst"
      : over
        ? "über dem Plan"
        : row.status === "abgeschlossen"
          ? "nicht gebraucht"
          : "noch frei";
  return (
    <section className="budget-money" aria-label={`Beträge für ${label}`}>
      <p className={over ? "budget-money-main budget-bad" : "budget-money-main"}>
        <strong>{formatEuro(free === null ? spent : Math.abs(free))}</strong>{" "}
        <span>
          {words} {free !== null && <InfoTip term="budget.noch-frei" />}
        </span>
      </p>
      {free !== null && (
        <div className="budget-money-bar" aria-hidden="true">
          <span className="budget-money-booked" style={{ width: width(row.actual_cents) }} />
          <span className="budget-money-pending" style={{ width: width(row.pending_cents) }} />
        </div>
      )}
      <dl className="budget-money-parts">
        <div>
          <dt>
            Geplant <InfoTip term="budget.geplant" />
          </dt>
          <dd>{row.expected_cents === null ? "–" : formatEuro(row.expected_cents)}</dd>
        </div>
        <div>
          <dt>
            <span className="budget-money-key budget-money-booked" aria-hidden="true" />
            Gebucht (Ist) <InfoTip term="budget.ist" />
          </dt>
          <dd>{formatEuro(row.actual_cents)}</dd>
        </div>
        <div>
          <dt>
            <span className="budget-money-key budget-money-pending" aria-hidden="true" />
            Zu prüfen
          </dt>
          <dd>{formatEuro(row.pending_cents)}</dd>
        </div>
      </dl>
    </section>
  );
}

/** Ein Budgetposten als Blatt von rechts: Beträge zuerst, dann Rechnungen und Angaben. */
export function ItemSheet({
  row,
  year,
  yearLabel,
  yearName,
  invoices,
  canEdit,
  canOpenProjects,
  paging,
  onEdit,
  onInvoice,
  onClosure,
  onDeleted,
  onClose,
}: {
  row: ItemRow;
  /** Gezeigtes Geschäftsjahr, für den eigenen Link */
  year: number;
  yearLabel: string;
  yearName: string;
  /** Rechnungen des Jahres mit einer Position auf diesem Posten; null: noch nicht geladen. */
  invoices: Invoice[] | null;
  canEdit: boolean;
  canOpenProjects: boolean;
  paging: SheetPaging;
  onEdit: () => void;
  /** Rechnung aus diesem Posten erfassen */
  onInvoice: () => void;
  onClosure: (close: boolean) => unknown;
  onDeleted: () => void;
  onClose: () => void;
}) {
  const { item } = row;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [item.id]);
  const period = `${yearLabel} ${yearName}`;
  const lines = (invoices ?? []).flatMap((invoice) =>
    invoice.lines.filter((line) => line.item_id === item.id).map((line) => ({ invoice, line })),
  );
  const closing = lines.find(
    ({ invoice, line }) => invoice.status === "gebucht" && line.closes_item,
  );
  const otherYears = (item.invoices ?? []).filter((ref) => ref.year !== year);
  const canClose = canEdit && row.status !== null && row.status !== "abgeschlossen";
  const canReopen = canEdit && row.status === "abgeschlossen" && row.closed_by_hand;
  // Solange nichts erfasst ist, ist die Rechnung der nächste Schritt, danach das Abschließen.
  const invoiceFirst = canEdit && row.status === "offen";

  const facts: [string, ReactNode][] = [
    [
      "Partner",
      item.partner_name ?? (
        <span className="pill pill-todo budget-pill">fehlt – beim Bearbeiten wählen</span>
      ),
    ],
  ];
  if (item.contract_id && item.contract_title) {
    facts.push([
      "Vertrag",
      <Link key="vertrag" to={contractPath(item.contract_id)}>
        {item.contract_title}
      </Link>,
    ]);
  }
  if (item.project_id && item.project_name) {
    facts.push([
      "IT-Projekt",
      canOpenProjects ? (
        <Link key="projekt" to={projectPath(item.project_id)}>
          {item.project_name}
        </Link>
      ) : (
        item.project_name
      ),
    ]);
  }
  facts.push(["Laufzeit", runtimeText(item)]);
  if (rowPlanType(row) !== item.plan_type) {
    facts.push([
      "Planart",
      `${PLAN_TYPE_LABELS[item.plan_type]}, im ${period} ${PLAN_TYPE_LABELS[rowPlanType(row)]}, weil er weiterläuft`,
    ]);
  }
  facts.push([
    "Betrag netto",
    `${formatEuro(item.net_cents)}, ${formatRate(item.tax_rate_bp)} Steuer`,
  ]);
  if (row.previous_cents !== null) {
    facts.push(["Geplant im Vorjahr", formatEuro(row.previous_cents)]);
  }
  if (item.tags.length > 0) {
    facts.push(["Tags", item.tags.join(", ")]);
  }
  if (item.note) {
    facts.push(["Notiz", item.note]);
  }

  return (
    <DetailSheet
      label={item.name}
      onClose={onClose}
      paging={paging}
      tools={
        <CopyButton
          value={window.location.origin + itemPath(item.id, year)}
          label="Link kopieren"
        />
      }
      foot={
        canEdit && (
          <>
            {invoiceFirst && (
              <button type="button" className="button button-primary" onClick={onInvoice}>
                Rechnung erfassen
              </button>
            )}
            {canClose && (
              <ConfirmButton
                className={invoiceFirst ? "button button-secondary" : "button button-primary"}
                confirm={{
                  title: "Posten abschließen?",
                  text: `${item.name} gilt dann im ${period} als erledigt. Mit „Wieder öffnen“ machst du das rückgängig.`,
                  action: "Abschließen",
                }}
                onConfirm={() => onClosure(true)}
              >
                Abschließen
              </ConfirmButton>
            )}
            <button type="button" className="button button-secondary" onClick={onEdit}>
              Bearbeiten
            </button>
            {canReopen && (
              <ConfirmButton
                className="button button-secondary"
                confirm={{
                  title: "Posten wieder öffnen?",
                  text: `${item.name} gilt im ${period} wieder als offen.`,
                  action: "Wieder öffnen",
                }}
                onConfirm={() => onClosure(false)}
              >
                Wieder öffnen
              </ConfirmButton>
            )}
            <span className="detail-sheet-foot-end">
              <DeleteButton
                what={`Budgetposten ${item.name}`}
                run={() => deleteItem(item.id)}
                onDeleted={onDeleted}
              />
            </span>
          </>
        )
      }
    >
      <div className="budget-sheet">
        <header>
          <p className="small budget-muted">
            <span className="mono">{item.number}</span> · {item.account_number} {item.account_name}
          </p>
          <h2 ref={heading} tabIndex={-1}>
            {item.name}
          </h2>
          <p className="budget-badges">
            <StatusPill status={row.status} />
            <PlanTypePill type={rowPlanType(row)} />
            {!item.active && <span className="pill pill-neutral budget-pill">stillgelegt</span>}
          </p>
          {row.status === "abgeschlossen" && (
            <p className="small budget-muted">
              {row.closed_by_invoice ? (
                <>
                  Abgeschlossen durch{" "}
                  {closing ? (
                    <Link to={invoicePath(closing.invoice.id, year)}>
                      Rechnung {invoiceLabel(closing.invoice)}
                    </Link>
                  ) : (
                    "eine Rechnung"
                  )}
                  . Zum Öffnen dort den Haken „Schließt den Budgetposten ab“ entfernen.
                </>
              ) : (
                "Von Hand abgeschlossen."
              )}
            </p>
          )}
        </header>
        <ItemMoney row={row} label={period} />
        <section aria-labelledby="posten-rechnungen">
          <div className="budget-section-head">
            <h3 id="posten-rechnungen">Rechnungen</h3>
            {canEdit && !invoiceFirst && (
              <button type="button" className="button button-secondary" onClick={onInvoice}>
                Rechnung erfassen
              </button>
            )}
          </div>
          {invoices === null ? (
            <p role="status" className="small">
              Wird geladen …
            </p>
          ) : lines.length === 0 ? (
            <p className="small budget-muted">Für {period} gibt es noch keine Rechnung.</p>
          ) : (
            <ul className="budget-sheet-list">
              {lines.map(({ invoice, line }) => (
                <li key={line.id}>
                  <span>
                    <Link to={invoicePath(invoice.id, year)}>{invoiceLabel(invoice)}</Link>
                    <span className="small budget-muted tenant-part">
                      {formatBudgetDay(invoice.invoice_date)} ·{" "}
                      {invoice.status === "gebucht" ? "gebucht" : "zu prüfen"}
                    </span>
                  </span>
                  <span className="betrag">{formatEuro(line.gross_cents)}</span>
                  {invoice.doc_name !== null ? (
                    <PdfLink invoiceId={invoice.id} number={invoiceLabel(invoice)} small />
                  ) : (
                    <span className="small budget-muted">ohne Beleg</span>
                  )}
                </li>
              ))}
              {lines.length > 1 && (
                <li className="budget-sheet-sum">
                  <span>Summe {yearName}</span>
                  <span className="betrag">
                    {formatEuro(lines.reduce((sum, { line }) => sum + line.gross_cents, 0))}
                  </span>
                </li>
              )}
            </ul>
          )}
          {otherYears.length > 0 && (
            <details className="inline-details">
              <summary>Andere Geschäftsjahre ({otherYears.length})</summary>
              <ul className="budget-sheet-list">
                {otherYears.map((ref) => (
                  <li key={ref.id}>
                    <span>
                      <Link to={invoicePath(ref.id, ref.year)}>{ref.number}</Link>
                      <span className="small budget-muted tenant-part">
                        {formatBudgetDay(ref.invoice_date)} ·{" "}
                        {ref.status === "gebucht" ? "gebucht" : "zu prüfen"}
                      </span>
                    </span>
                    {ref.has_document && <PdfLink invoiceId={ref.id} number={ref.number} small />}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
        <section aria-labelledby="posten-angaben">
          <h3 id="posten-angaben">Angaben</h3>
          <dl className="facts facts-dense">
            {facts.map(([term, value]) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </DetailSheet>
  );
}
