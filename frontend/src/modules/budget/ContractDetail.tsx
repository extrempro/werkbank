import { EntrySheet } from "../../components/EntrySheet";
import type { SheetPaging } from "../../components/DetailSheet";
import { CopyButton } from "../../components/CopyButton";
import { Link } from "../../components/Link";
import { BUDGET_PARTNERS_PATH } from "../../navigation";
import { InfoTip } from "../../components/InfoTip";
import { ListChoice } from "../../components/ListChoice";
import { DokuBacklinks } from "../doku/DokuBacklinks";
import { useState, type ReactNode } from "react";
import { errorText } from "../../api";
import {
  createMonthlyItems,
  deadlineBadge,
  deleteContract,
  DPA_LABELS,
  dpaTone,
  formatBudgetDay,
  formatEuro,
  formatShare,
  formatRate,
  INTERVAL_LABELS,
  type Account,
  type Contract,
} from "./api";
import { ContractContact } from "./PartnerContacts";
import { DeleteButton } from "./shared";
import { contractPath, invoicePath, itemPath, LinkedBlock, type LinkedEntry } from "./links";

/** Was passiert, wenn niemand kündigt. */
export function followUp(contract: Contract): string {
  if (contract.cancelled_to) {
    return `Gekündigt, endet am ${formatBudgetDay(contract.cancelled_to)}.`;
  }
  if (contract.interval === "einmalig") {
    return "Einmalige Zahlung, keine laufenden Kosten.";
  }
  if (!contract.ends_on) {
    return "Läuft unbefristet weiter.";
  }
  const yearly =
    contract.yearly_cents === null ? "" : `, ${formatEuro(contract.yearly_cents)} im Jahr`;
  return contract.renewal_months
    ? `Verlängert sich um ${contract.renewal_months} Monate${yearly}.`
    : `Endet am ${formatBudgetDay(contract.ends_on)}; für die Zeit danach ist ein neuer Vertrag nötig.`;
}

/** Vorschlag am monatlichen Vertrag: je fälliger Zahlung im Jahr einen Posten anlegen. */
function MonthlyItems({
  contract,
  year,
  yearName,
  accounts,
  onCreated,
}: {
  contract: Contract;
  year: number;
  yearName: string;
  accounts: Account[];
  onCreated: (text: string) => void;
}) {
  // Vorgabe: das Konto der schon zugeordneten Posten
  const linkedNumber = contract.items[0]?.account_number;
  const linked = accounts.find((entry) => entry.number === linkedNumber);
  const [accountId, setAccountId] = useState(linked ? String(linked.id) : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const payments =
    contract.amount_cents > 0 ? Math.round(contract.current_year_cents / contract.amount_cents) : 0;
  if (payments === 0) {
    return null;
  }
  const choices = accounts.filter((entry) => entry.active);
  const run = () => {
    if (!accountId) {
      setError("Wähle das Konto für die Posten.");
      return;
    }
    setBusy(true);
    setError(null);
    createMonthlyItems(contract.id, year, Number(accountId))
      .then((result) => {
        setBusy(false);
        const created = result.created.length;
        onCreated(
          created === 0
            ? `Für ${yearName} gibt es die Monatsposten schon.`
            : `${created} ${created === 1 ? "Monatsposten ist" : "Monatsposten sind"} angelegt${
                result.skipped > 0 ? `, ${result.skipped} gab es schon` : ""
              }.`,
        );
      })
      .catch((failure: unknown) => {
        setBusy(false);
        setError(errorText(failure, "Die Monatsposten konnten nicht angelegt werden."));
      });
  };
  return (
    <div className="budget-suggest">
      <p className="small">
        Vorschlag: je Monat ein Budgetposten mit Partner und Monatsbetrag ({payments} für {yearName}
        ). Rechnungen buchst du dann auf den Monat.
      </p>
      <div className="settings-form budget-suggest-row">
        <ListChoice
          label="Konto der Posten"
          required
          unit="Konten"
          placeholder="Nummer oder Name des Kontos …"
          options={choices.map((entry) => ({
            id: entry.id,
            label: `${entry.number} ${entry.name}`,
          }))}
          value={accountId}
          onChange={setAccountId}
        />
        <button type="button" className="button button-secondary" disabled={busy} onClick={run}>
          Monatsposten für {yearName} anlegen ({payments})
        </button>
      </div>
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
    </div>
  );
}

/** IT-Budget › Verträge › ein Vertrag als Ansicht rechts neben der Tabelle: Vertragsdaten,
 *  Fristen, Zuordnung zum Budget und Aktionen. */
export function ContractDetail({
  contract,
  year,
  yearName,
  accounts,
  canEdit,
  onEdit,
  onDeleted,
  onItemsCreated,
  onClose,
  paging,
}: {
  paging: SheetPaging;
  contract: Contract;
  year: number;
  yearName: string;
  accounts: Account[];
  canEdit: boolean;
  onEdit: () => void;
  onDeleted: () => void;
  onItemsCreated: (text: string) => void;
  onClose: () => void;
}) {
  const badge = deadlineBadge(contract);
  // Verknüpft: die Budgetposten des Vertrags und ihre Rechnungen
  const linkedEntries: LinkedEntry[] = [
    ...contract.items.map((item) => ({
      key: `posten-${item.id}`,
      kind: "Budgetposten",
      label: `${item.number} ${item.name}`,
      path: itemPath(item.id, year),
      extra:
        `${item.account_number} ${item.account_name}` +
        (contract.items.length > 1 ? ` · Anteil ${formatShare(item.share_bp ?? 0)}` : ""),
    })),
    ...contract.items.flatMap((item) =>
      (item.invoices ?? []).map((ref) => ({
        key: `rechnung-${ref.id}-${item.id}`,
        kind: "Rechnung",
        label: ref.number,
        path: invoicePath(ref.id, ref.year),
        extra: `für ${item.number} · ${ref.status === "gebucht" ? "gebucht" : "zu prüfen"}`,
        pdf: ref.has_document ? { invoiceId: ref.id, number: ref.number } : undefined,
      })),
    ),
  ];
  const facts: [string, ReactNode][] = [
    ...(contract.invoicer_name && contract.invoicer_name !== contract.partner_name
      ? ([["Rechnungssteller", contract.invoicer_name]] as [string, ReactNode][])
      : []),
    [
      "Kündigungsfrist",
      contract.notice_months === null ? "–" : `${contract.notice_months} Monate zum Laufzeitende`,
    ],
    [
      "Automatische Verlängerung",
      contract.renewal_months ? `ja, um ${contract.renewal_months} Monate` : "nein",
    ],
    ...(contract.items.length > 1
      ? ([
          [
            "Aufteilung auf die Posten",
            `${contract.shares_manual ? "eigene Anteile" : "nach den Beträgen der Posten"}; Anteile im ${yearName} nur auf die Posten, die darin laufen`,
          ],
        ] as [string, ReactNode][])
      : []),
    [
      `Betrag ${INTERVAL_LABELS[contract.interval]}`,
      `${formatEuro(contract.amount_cents)} brutto (netto ${formatEuro(contract.net_cents)} + ${formatRate(contract.tax_rate_bp)})`,
    ],
    ...(contract.items.length > 0
      ? ([
          [
            `Ist ${yearName}`,
            `aus ${contract.closed_items} von ${contract.items.length} abgeschlossenen Budgetposten`,
          ],
        ] as [string, ReactNode][])
      : []),
  ];
  const share =
    contract.current_year_cents > 0
      ? Math.round((contract.year_actual_cents / contract.current_year_cents) * 100)
      : null;
  const hints = [
    ...(contract.dpa_status === "fehlt"
      ? [
          {
            key: "avv",
            text: (
              <>
                Der Vertrag zur Auftragsverarbeitung (AVV) fehlt. <InfoTip term="budget.avv" />
              </>
            ),
          },
        ]
      : []),
    ...(contract.items.length === 0
      ? [{ key: "posten", text: "Noch kein Budgetposten zugeordnet, deshalb gibt es kein Ist." }]
      : []),
  ];
  return (
    <EntrySheet
      id={contract.id}
      label={`Vertrag ${contract.title}`}
      onClose={onClose}
      paging={paging}
      icon="vertraege"
      title={contract.title}
      tools={
        <CopyButton
          value={window.location.origin + contractPath(contract.id)}
          label="Link kopieren"
        />
      }
      sub={
        <>
          <span className={contract.running ? "pill pill-ok" : "pill pill-neutral"}>
            {contract.running ? "läuft" : "beendet"}
          </span>
          {badge && (
            <>
              {" "}
              <span className={`pill pill-${badge.tone}`}>Kündigung: {badge.text}</span>
            </>
          )}
        </>
      }
      figures={[
        { label: `Soll ${yearName}`, value: formatEuro(contract.current_year_cents) },
        {
          label: `Ist ${yearName}`,
          value: (
            <>
              {formatEuro(contract.year_actual_cents)}
              {share !== null && <span className="small budget-muted">{share} %</span>}
            </>
          ),
        },
        {
          label: "Im Jahr",
          value: contract.yearly_cents === null ? "einmalig" : formatEuro(contract.yearly_cents),
        },
      ]}
      facts={{
        facts: [
          {
            label: "Partner",
            value: (
              <Link to={`${BUDGET_PARTNERS_PATH}/${contract.partner_id}`}>
                {contract.partner_name}
              </Link>
            ),
          },
          contract.number
            ? { label: "Nummer", value: <span className="mono">{contract.number}</span> }
            : null,
          contract.dpa_status !== "fehlt" && {
            label: "AVV",
            value: (
              <span className={`pill pill-${dpaTone(contract.dpa_status)}`}>
                {DPA_LABELS[contract.dpa_status]}
              </span>
            ),
          },
        ],
        note: contract.note,
      }}
      hints={hints}
      foot={
        canEdit && (
          <>
            <button type="button" className="button button-primary" onClick={onEdit}>
              Bearbeiten
            </button>
            <span className="detail-sheet-foot-end">
              <DeleteButton
                what={`Vertrag ${contract.title}`}
                run={() => deleteContract(contract.id)}
                onDeleted={onDeleted}
              />
            </span>
          </>
        )
      }
    >
      <section>
        <h3>
          Laufzeit <InfoTip term="budget.kuendigungstermin" />
        </h3>
        <TermLine contract={contract} />
        <p className="small">
          {followUp(contract)} <InfoTip term="budget.verlaengerung" />
        </p>
      </section>
      <section>
        <h3>Bedingungen</h3>
        <dl className="fact-rows">
          {facts.map(([term, value]) => (
            <div key={term}>
              <dt>{term}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      {canEdit && (
        <ContractContact
          partnerId={contract.partner_id}
          partnerName={contract.partner_name}
          contactId={contract.contact_id}
          deadlineSoon={contract.deadline_soon}
        />
      )}
      <LinkedBlock id="vertrag-verknuepft" entries={linkedEntries} />
      {canEdit && contract.interval === "monatlich" && contract.running && (
        <MonthlyItems
          key={contract.id}
          contract={contract}
          year={year}
          yearName={yearName}
          accounts={accounts}
          onCreated={onItemsCreated}
        />
      )}
      <DokuBacklinks kind="vertrag" id={contract.id} />
    </EntrySheet>
  );
}

/** Derselbe Tag oder der Monatsletzte, `months` später */
function plusMonths(day: string, months: number): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  const wasLast = date === new Date(Date.UTC(year, month, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, wasLast ? last : Math.min(date, last)))
    .toISOString()
    .slice(0, 10);
}

/** Laufzeit als Linie: Beginn, heute, letzter Tag zum Kündigen, Ende */
function TermLine({ contract }: { contract: Contract }) {
  const [now] = useState(() => Date.now());
  const term = contract.cancelled_to ?? contract.term_end ?? contract.ends_on;
  if (!term) {
    return <p>Seit {formatBudgetDay(contract.starts_on)}, unbefristet.</p>;
  }
  // Frist für die laufende Zeit vorbei: Sie verlängert sich, der nächste Termin gilt dem neuen Ende
  const renewed =
    contract.notice_deadline !== null &&
    contract.notice_deadline > term &&
    Boolean(contract.renewal_months);
  const end = renewed ? plusMonths(term, contract.renewal_months ?? 0) : term;
  const from = Date.parse(contract.starts_on);
  const to = Date.parse(end);
  const at = (value: number) => Math.min(100, Math.max(0, ((value - from) / (to - from)) * 100));
  const notice = contract.notice_deadline;
  return (
    <div className="term-line">
      <div className="term-line-track" aria-hidden="true">
        <i style={{ width: `${at(now)}%` }} />
        <b data-heute="" style={{ left: `${at(now)}%` }} />
        {notice && <b style={{ left: `${at(Date.parse(notice))}%` }} />}
      </div>
      <dl>
        <div>
          <dt>Beginn</dt>
          <dd>{formatBudgetDay(contract.starts_on)}</dd>
        </div>
        {notice && (
          <div>
            <dt>Kündigen bis</dt>
            <dd>
              <strong>{formatBudgetDay(notice)}</strong>
            </dd>
          </div>
        )}
        <div>
          <dt>
            {contract.cancelled_to ? "Gekündigt zum" : renewed ? "Verlängert bis" : "Laufzeit bis"}
          </dt>
          <dd>{formatBudgetDay(end)}</dd>
        </div>
      </dl>
    </div>
  );
}
