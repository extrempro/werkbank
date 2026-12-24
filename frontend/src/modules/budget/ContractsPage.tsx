import { BackLink } from "../../components/BackLink";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { rowLink } from "../../components/rowLink";
import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { errorText } from "../../api";
import { FilterBar } from "../../components/FilterBar";
import {
  BULK_QUEUED,
  BULK_TYPE_LIMIT,
  BulkSummary,
  SelectionBar,
  useSelection,
} from "../../components/Bulk";
import { useConfirm } from "../../components/ConfirmDialog";
import { Link } from "../../components/Link";
import { SplitHandle, useSplit } from "../../components/SplitHandle";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import {
  compareStable,
  GroupHead,
  SortGroupFields,
  SortHeader,
  useClosedGroups,
  useSortGroup,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";
import { BUDGET_CONTRACTS_PATH } from "../../navigation";
import { navigate, viewParam } from "../../router";
import {
  applyContractBulk,
  BUDGET_EDITOR_ROLES,
  createContract,
  exportContracts,
  previewContractBulk,
  type ContractBulk,
  NOTICE_SOON_DAYS,
  deadlineBadge,
  DPA_LABELS,
  dpaTone,
  fetchAccounts,
  fetchBudgetSettings,
  fetchItems,
  fetchContracts,
  fetchPartners,
  formatBudgetDay,
  formatEuro,
  formatShare,
  itemMatches,
  INTERVAL_LABELS,
  parseShare,
  SHARE_FULL,
  splitShares,
  rememberedYear,
  rememberYear,
  share,
  termText,
  updateContract,
  type Account,
  type Contract,
  type ContractInterval,
  type ContractList,
  type DpaStatus,
  type Item,
  type Partner,
} from "./api";
import { contractPath } from "./links";
import { ContractDetail } from "./ContractDetail";
import { BudgetHead, FormStep, ReadOnlyNote } from "./shared";
import { Feedback } from "../../components/Feedback";
import { ListPicker } from "../inventory/LookupPicker";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  Segmented,
  type Problem,
} from "../../components/Field";
import { AmountFields, amountValue, readAmount, type AmountValue } from "./AmountFields";
import { Icon } from "../../components/Icon";

interface FormProps {
  /** null: neuen Vertrag anlegen. */
  contract: Contract | null;
  partners: Partner[];
  items: Item[];
  yearLabel: string;
  onSaved: (contract: Contract) => void;
  onCancel: () => void;
}

/** Ganze Zahl aus einem Eingabefeld; leer ist null, Unlesbares NaN. */
function wholeNumber(text: string): number | null {
  const clean = text.trim();
  if (clean === "") {
    return null;
  }
  return /^\d{1,3}$/.test(clean) ? Number(clean) : Number.NaN;
}

/** Anteil als Wert fürs Eingabefeld, z. B. „33,33“. */
function shareInput(bp: number | undefined): string {
  return bp === undefined ? "" : (bp / 100).toLocaleString("de-DE", { maximumFractionDigits: 2 });
}

/** So viele Budgetposten stehen in der Vertragsmaske höchstens zur Wahl; mehr über die Suche. */
const ITEM_CHOICES_MAX = 20;

function ContractForm({ contract, partners, items, yearLabel, onSaved, onCancel }: FormProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const [title, setTitle] = useState(contract?.title ?? "");
  const [partnerId, setPartnerId] = useState(contract ? String(contract.partner_id) : "");
  const [itemIds, setItemIds] = useState<number[]>(contract?.items.map((entry) => entry.id) ?? []);
  const [itemSearch, setItemSearch] = useState("");
  // Aufteilung der Kosten auf die Posten: automatisch nach den Beträgen oder eigene Anteile
  const [ownShares, setOwnShares] = useState(contract?.shares_manual ?? false);
  const [shareTexts, setShareTexts] = useState<Record<number, string>>(() =>
    Object.fromEntries(
      (contract?.items ?? []).map((entry) => [entry.id, shareInput(entry.share_bp)]),
    ),
  );
  const [invoicerId, setInvoicerId] = useState(
    contract?.invoicer_id ? String(contract.invoicer_id) : "",
  );
  const [dpa, setDpa] = useState<DpaStatus>(contract?.dpa_status ?? "nicht_erforderlich");
  const [number, setNumber] = useState(contract?.number ?? "");
  const [amount, setAmount] = useState<AmountValue>(
    contract ? amountValue(contract.net_cents, contract.tax_rate_bp) : amountValue(null),
  );
  const [interval, setInterval] = useState<ContractInterval>(contract?.interval ?? "jaehrlich");
  const [startsOn, setStartsOn] = useState(contract?.starts_on ?? "");
  const [endsOn, setEndsOn] = useState(contract?.ends_on ?? "");
  const [renewal, setRenewal] = useState(contract?.renewal_months?.toString() ?? "");
  const [notice, setNotice] = useState(contract?.notice_months?.toString() ?? "");
  const [cancelledTo, setCancelledTo] = useState(contract?.cancelled_to ?? "");
  const [note, setNote] = useState(contract?.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);

  // Stillgelegte Einträge stehen nur zur Wahl, wenn der Vertrag sie schon nutzt.
  const partnerChoices = partners.filter(
    (entry) => (entry.active && entry.is_contract_partner) || entry.id === contract?.partner_id,
  );
  const invoicerChoices = partners.filter(
    (entry) => (entry.active && entry.is_invoicer) || entry.id === contract?.invoicer_id,
  );
  // Posten mit einem anderen Vertrag stehen nicht zur Wahl (ein Posten hat höchstens einen).
  const otherContract = (entry: Item) =>
    !!entry.contract_id && entry.contract_id !== contract?.id && !itemIds.includes(entry.id);
  const hiddenItems = items.filter((entry) => entry.active && otherContract(entry));
  // Zur Wahl: die schon zugeordneten, dazu ohne Suche die freien Posten des Vertragspartners,
  // mit Suche alle passenden freien Posten. Höchstens ITEM_CHOICES_MAX, Gewählte zuerst.
  const searching = itemSearch.trim() !== "";
  const free = items.filter(
    (entry) => !otherContract(entry) && entry.active && !itemIds.includes(entry.id),
  );
  const candidates = searching
    ? free.filter((entry) => itemMatches(entry, itemSearch))
    : free.filter((entry) => partnerId !== "" && String(entry.partner_id ?? "") === partnerId);
  const chosenItems = items.filter((entry) => itemIds.includes(entry.id));
  const itemChoices = [...chosenItems, ...candidates.slice(0, ITEM_CHOICES_MAX)];
  const moreCandidates = Math.max(0, candidates.length - ITEM_CHOICES_MAX);
  const autoShares = splitShares(
    Object.fromEntries(
      itemIds.map((id) => [id, items.find((entry) => entry.id === id)?.amount_cents ?? 0]),
    ),
  );
  const splitting = itemIds.length >= 2;
  const ownRead = itemIds.map((id) => parseShare(shareTexts[id] ?? ""));
  const ownSum = ownRead.reduce<number>((sum, value) => sum + (value ?? 0), 0);
  const startOwnShares = () => {
    setShareTexts(
      Object.fromEntries(itemIds.map((id) => [id, shareTexts[id] ?? shareInput(autoShares[id])])),
    );
    setOwnShares(true);
  };
  const toggleItem = (id: number) =>
    setItemIds(itemIds.includes(id) ? itemIds.filter((entry) => entry !== id) : [...itemIds, id]);
  // Kündigungsfrist 0 bis 12 Monate; ein älterer, längerer Wert bleibt wählbar.
  const noticeChoices = Array.from({ length: 13 }, (_, months) => months);
  if (contract?.notice_months && contract.notice_months > 12) {
    noticeChoices.push(contract.notice_months);
  }
  const amountRead = readAmount(amount);

  // Geprüft wird beim Absenden, danach bei jeder Änderung.
  const renewalMonths = wholeNumber(renewal);
  const noticeMonths = wholeNumber(notice);
  // Beides gilt nur zu einem Laufzeitende; was schon eingetragen ist, bleibt immer sichtbar
  const hasTerm = Boolean(
    endsOn || renewal || notice || contract?.renewal_months || contract?.notice_months,
  );
  const problems: Problem[] = [];
  if (!title.trim()) {
    problems.push({
      id: "vertrag-titel",
      label: "Bezeichnung",
      text: "Trag eine Bezeichnung ein.",
    });
  }
  if (!partnerId) {
    problems.push({
      id: "vertrag-partner",
      label: "Vertragspartner",
      text: "Wähle den Vertragspartner.",
    });
  }
  if ("problem" in amountRead) {
    problems.push({
      id: "vertrag-betrag",
      label: "Betrag",
      text: amount.amount.trim() ? amountRead.problem : "Trag den Betrag ein.",
    });
  }
  if (!startsOn) {
    problems.push({ id: "vertrag-beginn", label: "Beginn", text: "Trag den Beginn ein." });
  } else if (endsOn && endsOn < startsOn) {
    problems.push({
      id: "vertrag-ende",
      label: "Ende der Laufzeit",
      text: "Das Ende liegt vor dem Beginn.",
    });
  }
  if (Number.isNaN(renewalMonths)) {
    problems.push({
      id: "vertrag-verlaengerung",
      label: "Verlängerung",
      text: "Trag ganze Monate ein.",
    });
  } else if (renewalMonths !== null && !endsOn) {
    problems.push({
      id: "vertrag-verlaengerung",
      label: "Verlängerung",
      text: "Eine Verlängerung gibt es nur bei einem Ende der Laufzeit.",
    });
  }
  if (splitting && ownShares) {
    if (ownRead.some((value) => value === null)) {
      problems.push({
        id: "vertrag-anteile",
        label: "Aufteilung der Kosten",
        text: "Trag jeden Anteil in Prozent ein, z. B. 60 oder 33,33.",
      });
    } else if (ownSum !== SHARE_FULL) {
      problems.push({
        id: "vertrag-anteile",
        label: "Aufteilung der Kosten",
        text: `Die Anteile ergeben zusammen ${formatShare(ownSum)}, nicht 100 %.`,
      });
    }
  }
  const shown = tried ? problems : [];

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (problems.length > 0 || "problem" in amountRead || Number.isNaN(noticeMonths)) {
      return;
    }
    const update = {
      title: title.trim(),
      partner_id: Number(partnerId),
      item_ids: itemIds,
      shares:
        splitting && ownShares
          ? Object.fromEntries(itemIds.map((id, index) => [String(id), ownRead[index] ?? 0]))
          : null,
      invoicer_id: invoicerId ? Number(invoicerId) : null,
      dpa_status: dpa,
      number: number.trim(),
      starts_on: startsOn,
      ends_on: endsOn || null,
      renewal_months: renewalMonths,
      notice_months: noticeMonths,
      cancelled_to: cancelledTo || null,
      net_cents: amountRead.net_cents,
      tax_rate_bp: amountRead.tax_rate_bp,
      // Brutto eingetragen: genau so übernehmen (das Netto ist daraus gerechnet)
      gross_cents: amount.mode === "brutto" ? amountRead.gross_cents : null,
      interval,
      note: note.trim(),
    };
    setBusy(true);
    setError(null);
    (contract ? updateContract(contract.id, update) : createContract(update))
      .then(onSaved)
      .catch((failure: unknown) => {
        setError(errorText(failure, "Der Vertrag konnte nicht gespeichert werden."));
        setBusy(false);
      });
  };

  const gross = "problem" in amountRead ? null : amountRead.gross_cents;
  const perYear = PAYMENTS_PER_YEAR[interval];
  return (
    <section className="panel budget-pane" aria-labelledby="vertrag-formular-titel">
      <div className="panel-head case-head">
        <div>
          <p className="small">Verträge</p>
          <h2 id="vertrag-formular-titel" ref={heading} tabIndex={-1}>
            {contract ? `${contract.title} bearbeiten` : "Vertrag anlegen"}
          </h2>
        </div>
        <IconButton
          icon="schliessen"
          className="case-close"
          label="Maske schließen"
          onClick={onCancel}
        />
      </div>
      <form className="detail-body settings-form budget-form" onSubmit={onSubmit} noValidate>
        <RequiredNote />
        <ErrorSummary problems={shown} />
        <FormStep title="Vertrag und Partner">
          <Field
            label="Bezeichnung"
            id="vertrag-titel"
            required
            wide
            error={problemFor(shown, "vertrag-titel")}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                value={title}
                maxLength={160}
                onChange={(event) => setTitle(event.target.value)}
              />
            )}
          </Field>
          <ListPicker
            label="Vertragspartner"
            id="vertrag-partner"
            required
            placeholder="Name des Partners …"
            options={partnerChoices.map((entry) => ({ id: entry.id, label: entry.name }))}
            value={partnerId}
            onChange={setPartnerId}
            error={problemFor(shown, "vertrag-partner")}
          />
          <ListPicker
            label="Rechnungssteller"
            hint="Leer lassen, wenn der Vertragspartner die Rechnungen schreibt."
            placeholder="Name des Rechnungsstellers …"
            options={invoicerChoices.map((entry) => ({ id: entry.id, label: entry.name }))}
            value={invoicerId}
            onChange={setInvoicerId}
          />
          <Field label="Vertragsnummer">
            {(control) => (
              <input
                {...control}
                type="text"
                value={number}
                maxLength={60}
                onChange={(event) => setNumber(event.target.value)}
              />
            )}
          </Field>
          <Segmented
            label="Auftragsverarbeitungsvertrag (AVV)"
            info={<InfoTip term="budget.avv" />}
            value={dpa}
            options={(Object.keys(DPA_LABELS) as DpaStatus[]).map((key) => ({
              value: key,
              label: DPA_LABELS[key],
            }))}
            onChange={setDpa}
          />
        </FormStep>
        <FormStep title="Kosten">
          <div className="form-wide form-field">
            <span className="form-label" id="vertrag-turnus">
              Turnus
            </span>
            <div className="segmented" role="group" aria-labelledby="vertrag-turnus">
              {(Object.keys(INTERVAL_LABELS) as ContractInterval[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={interval === key}
                  onClick={() => setInterval(key)}
                >
                  {INTERVAL_TITLES[key]}
                </button>
              ))}
            </div>
          </div>
          <AmountFields
            legend={AMOUNT_LABELS[interval]}
            id="vertrag-betrag"
            value={amount}
            onChange={setAmount}
            error={problemFor(shown, "vertrag-betrag")}
          />
          <p className="form-wide form-summary" role="status">
            {gross !== null
              ? interval === "einmalig"
                ? `Brutto ${formatEuro(gross)} einmal zum Beginn.`
                : `Brutto ${formatEuro(gross)} ${INTERVAL_EACH[interval]}${
                    perYear > 1
                      ? ` · im Jahr ${formatEuro(gross * perYear)} (${perYear} Zahlungen)`
                      : ""
                  } = Soll je ${yearLabel}, nach einer Kündigung nur bis zum Kündigungstag.`
              : "Fürs Budget zählt das Brutto."}
          </p>
        </FormStep>
        <FormStep title="Laufzeit und Kündigung">
          <Field
            label="Beginn"
            id="vertrag-beginn"
            required
            error={problemFor(shown, "vertrag-beginn")}
          >
            {(control) => (
              <input
                {...control}
                type="date"
                value={startsOn}
                onChange={(event) => setStartsOn(event.target.value)}
              />
            )}
          </Field>
          <Field
            label="Ende der Laufzeit"
            id="vertrag-ende"
            hint={
              hasTerm
                ? "Leer lassen, wenn der Vertrag unbefristet ist."
                : "Leer lassen, wenn der Vertrag unbefristet ist. Mit einem Ende kommen Verlängerung und Kündigungsfrist dazu."
            }
            error={problemFor(shown, "vertrag-ende")}
          >
            {(control) => (
              <input
                {...control}
                type="date"
                value={endsOn}
                onChange={(event) => setEndsOn(event.target.value)}
              />
            )}
          </Field>
          {hasTerm && (
            <>
              <Field
                label="Verlängert sich um (Monate)"
                id="vertrag-verlaengerung"
                error={problemFor(shown, "vertrag-verlaengerung")}
              >
                {(control) => (
                  <input
                    {...control}
                    type="text"
                    inputMode="numeric"
                    value={renewal}
                    onChange={(event) => setRenewal(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Kündigungsfrist">
                {(control) => (
                  <select
                    {...control}
                    value={notice}
                    onChange={(event) => setNotice(event.target.value)}
                  >
                    <option value="">keine</option>
                    {noticeChoices.map((months) => (
                      <option key={months} value={months}>
                        {months === 1 ? "1 Monat" : `${months} Monate`} zum Laufzeitende
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </>
          )}
          {contract && (
            <Field label="Gekündigt zum" hint="Danach zählt das Soll nichts mehr.">
              {(control) => (
                <input
                  {...control}
                  type="date"
                  value={cancelledTo}
                  onChange={(event) => setCancelledTo(event.target.value)}
                />
              )}
            </Field>
          )}
          <Field label="Notiz" wide>
            {(control) => (
              <input
                {...control}
                type="text"
                value={note}
                maxLength={500}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </Field>
        </FormStep>
        <FormStep title={`Budgetposten (${itemIds.length} zugeordnet)`} hint="freiwillig">
          <p className="small budget-muted form-wide">
            Der Vertrag wird den Posten nur zugeordnet. Ins Budget gehen seine Kosten über die
            Rechnungen auf diese Posten. Ein Posten hat höchstens einen Vertrag.
          </p>
          <Field label="Budgetposten suchen" wide>
            {(control) => (
              <input
                {...control}
                type="search"
                value={itemSearch}
                placeholder="Nummer, Name oder Konto"
                onChange={(event) => setItemSearch(event.target.value)}
              />
            )}
          </Field>
          {!searching && (
            <p className="small budget-muted form-wide">
              {partnerId === ""
                ? "Wähl oben den Vertragspartner; dann stehen hier seine Budgetposten. Andere findest du über die Suche."
                : "Hier stehen die Budgetposten des Vertragspartners. Andere findest du über die Suche."}
            </p>
          )}
          {itemChoices.length === 0 ? (
            <p className="small budget-muted form-wide">
              {searching
                ? "Kein Budgetposten passt zur Suche."
                : "Der Vertragspartner hat keine freien Budgetposten."}
            </p>
          ) : (
            <ul className="budget-choices form-wide">
              {itemChoices.map((entry) => (
                <li key={entry.id}>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      className="check"
                      checked={itemIds.includes(entry.id)}
                      onChange={() => toggleItem(entry.id)}
                    />
                    {entry.number} · {entry.account_number} · {entry.name}
                  </label>
                </li>
              ))}
            </ul>
          )}
          {moreCandidates > 0 && (
            <p className="small budget-muted form-wide" role="status">
              {moreCandidates === 1
                ? "1 weiterer Budgetposten passt; grenz die Suche ein."
                : `${moreCandidates} weitere Budgetposten passen; grenz die Suche ein.`}
            </p>
          )}
          {splitting && (
            <div className="form-wide form-field">
              <span className="form-label" id="vertrag-aufteilung">
                Aufteilung der Kosten <InfoTip term="budget.anteil" />
              </span>
              <div className="segmented" role="group" aria-labelledby="vertrag-aufteilung">
                <button type="button" aria-pressed={!ownShares} onClick={() => setOwnShares(false)}>
                  Nach den Beträgen der Posten
                </button>
                <button type="button" aria-pressed={ownShares} onClick={startOwnShares}>
                  Eigene Anteile
                </button>
              </div>
              <ul className="budget-shares" aria-label="Anteile der Budgetposten">
                {itemIds.map((id, index) => {
                  const entry = items.find((candidate) => candidate.id === id);
                  const name = entry ? `${entry.number} ${entry.name}` : `Budgetposten ${id}`;
                  return (
                    <li key={id}>
                      {ownShares ? (
                        <Field
                          label={`Anteil ${name} (%)`}
                          id={index === 0 ? "vertrag-anteile" : undefined}
                          className="narrow"
                        >
                          {(control) => (
                            <input
                              {...control}
                              type="text"
                              inputMode="decimal"
                              value={shareTexts[id] ?? ""}
                              onChange={(event) =>
                                setShareTexts({ ...shareTexts, [id]: event.target.value })
                              }
                            />
                          )}
                        </Field>
                      ) : (
                        <span>
                          {name}: <strong>{formatShare(autoShares[id] ?? 0)}</strong>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
              <p className="small budget-muted" aria-live="polite">
                {ownShares
                  ? `Zusammen ${formatShare(ownSum)}. Die Anteile müssen 100 % ergeben.`
                  : "Die Kosten verteilen sich im Verhältnis der erwarteten Kosten der Posten."}
              </p>
              {problemFor(shown, "vertrag-anteile") && (
                <p className="field-error">{problemFor(shown, "vertrag-anteile")}</p>
              )}
            </div>
          )}
          {hiddenItems.length > 0 && (
            <p className="small budget-muted form-wide">
              {hiddenItems.length === 1
                ? "1 Budgetposten hat schon einen anderen Vertrag und steht deshalb nicht zur Wahl."
                : `${hiddenItems.length} Budgetposten haben schon einen anderen Vertrag und stehen deshalb nicht zur Wahl.`}
            </p>
          )}
        </FormStep>
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            {contract ? "Änderungen speichern" : "Vertrag anlegen"}
          </button>
          <button type="button" className="button button-secondary" onClick={onCancel}>
            Abbrechen
          </button>
        </div>
      </form>
    </section>
  );
}

/** Zahlungen in einem vollen Jahr je Turnus (einmalig: keine laufenden). */
const PAYMENTS_PER_YEAR: Record<ContractInterval, number> = {
  monatlich: 12,
  vierteljaehrlich: 4,
  halbjaehrlich: 2,
  jaehrlich: 1,
  einmalig: 0,
};

const INTERVAL_TITLES: Record<ContractInterval, string> = {
  monatlich: "Monatlich",
  vierteljaehrlich: "Vierteljährlich",
  halbjaehrlich: "Halbjährlich",
  jaehrlich: "Jährlich",
  einmalig: "Einmalig",
};

/** Das Betragsfeld heißt passend zum Turnus. */
const AMOUNT_LABELS: Record<ContractInterval, string> = {
  monatlich: "Monatsbetrag",
  vierteljaehrlich: "Betrag je Quartal",
  halbjaehrlich: "Betrag je Halbjahr",
  jaehrlich: "Jahresbetrag",
  einmalig: "Betrag",
};

const INTERVAL_EACH: Record<ContractInterval, string> = {
  monatlich: "je Monat",
  vierteljaehrlich: "je Quartal",
  halbjaehrlich: "je Halbjahr",
  jaehrlich: "im Jahr",
  einmalig: "einmalig",
};

interface Loaded {
  list: ContractList;
  partners: Partner[];
  items: Item[];
  accounts: Account[];
  yearLabel: string;
}

const CONTRACT_FILTERS = ["laufend", "bald", "gekuendigt", "avv", "alle"] as const;
type ContractFilter = (typeof CONTRACT_FILTERS)[number];
const SPLIT_KEY = "werkbank-vertraege-breite";

/** IT-Budget › Verträge: Tabelle mit Ansicht rechts. Ein gewählter Vertrag (eigene Adresse)
 *  öffnet neben der Tabelle; anlegen und bearbeiten ebenfalls dort. */
export function ContractsPage({
  roles,
  selectedId,
}: {
  roles: readonly string[];
  /** Gesetzt: dieser Vertrag steht in der Ansicht rechts. */
  selectedId?: number;
}) {
  const canEdit = BUDGET_EDITOR_ROLES.some((role) => roles.includes(role));
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<ContractFilter>(() =>
    viewParam(CONTRACT_FILTERS, "laufend"),
  );
  const [search, setSearch] = useState("");
  const [partnerFilter, setPartnerFilter] = useState("");
  const [intervalFilter, setIntervalFilter] = useState<ContractInterval | "">("");
  const [year, setYear] = useState<number | null>(rememberedYear);
  // Maske in der Ansicht: neuer Vertrag oder der gewählte
  const [form, setForm] = useState<
    { kind: "neu"; round: number } | { kind: "bearbeiten"; id: number } | null
  >(null);
  const [status, setStatus] = useState<string | null>(null);
  const [alert, setAlert] = useState<string | null>(null);
  const [ask, confirmDialog] = useConfirm();
  // Mehrfachbearbeitung: Feld und neuer Wert
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkField, setBulkField] = useState<ContractBulk["field"] | "">("");
  const [bulkValue, setBulkValue] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  // Nach dem Speichern neu laden: Reihenfolge und Termine rechnet der Server.
  const [round, setRound] = useState(0);
  const layoutRef = useRef<HTMLDivElement>(null);
  const [split, changeSplit] = useSplit(SPLIT_KEY);
  const sortGroup = useSortGroup<ContractSort, ContractGroup>({
    storageKey: "werkbank-vertraege-ansicht",
    sorts: CONTRACT_SORTS,
    groups: CONTRACT_GROUPS,
    sort: { key: "kuendigung", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchContracts(year),
      fetchPartners(),
      fetchItems(),
      fetchAccounts().catch((): Account[] => []),
      // Die Bezeichnung des Geschäftsjahrs ist eine Zugabe.
      fetchBudgetSettings().catch(() => null),
    ])
      .then(([list, partners, items, accounts, settings]) => {
        if (active) {
          setData({
            list,
            partners,
            items,
            accounts,
            yearLabel: settings?.year_label ?? "Geschäftsjahr",
          });
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [round, year]);

  const select = (id: number | null) =>
    navigate(id === null ? BUDGET_CONTRACTS_PATH : `${BUDGET_CONTRACTS_PATH}/${id}`);

  const onSaved = (saved: Contract) => {
    setStatus(`${saved.title} ist gespeichert.`);
    setForm(null);
    setRound(round + 1);
    select(saved.id);
  };

  const all = data?.list.entries ?? [];
  const running = all.filter((entry) => entry.running);
  const isSoon = (entry: Contract) =>
    entry.running &&
    entry.days_to_deadline !== null &&
    entry.days_to_deadline >= 0 &&
    entry.days_to_deadline <= NOTICE_SOON_DAYS;
  const matchesFilter = (entry: Contract, key: ContractFilter) =>
    key === "alle"
      ? true
      : key === "laufend"
        ? entry.running
        : key === "bald"
          ? isSoon(entry)
          : key === "gekuendigt"
            ? entry.cancelled_to !== null
            : entry.dpa_status === "fehlt";
  const needle = search.trim().toLowerCase();
  const shown = all.filter(
    (entry) =>
      matchesFilter(entry, filter) &&
      (partnerFilter === "" || String(entry.partner_id) === partnerFilter) &&
      (intervalFilter === "" || entry.interval === intervalFilter) &&
      (needle === "" ||
        [entry.title, entry.partner_name, entry.invoicer_name ?? "", entry.number, entry.note]
          .concat(entry.items.flatMap((item) => [item.name, item.number]))
          .some((text) => text.toLowerCase().includes(needle))),
  );
  const ordered = [...shown].sort(compareContracts(sortGroup.sort.key, sortGroup.sort.up));
  if (sortGroup.group !== "keine") {
    const group = sortGroup.group;
    ordered.sort((left, right) =>
      contractGroup(left, group).localeCompare(contractGroup(right, group), "de"),
    );
  }
  const more = useShowMore(
    CONTRACTS_STEP,
    `${filter}|${needle}|${partnerFilter}|${intervalFilter}|${sortGroup.group}`,
  );
  const visible = ordered.slice(0, more.limit);
  const buckets: { key: string; rows: Contract[] }[] = [];
  for (const entry of visible) {
    const key = contractGroup(entry, sortGroup.group);
    const last = buckets.at(-1);
    if (last && last.key === key) {
      last.rows.push(entry);
    } else {
      buckets.push({ key, rows: [entry] });
    }
  }
  const soon = running.filter(isSoon).length;
  const missingDpa = running.filter((entry) => entry.dpa_status === "fehlt").length;
  const target = all.reduce((sum, entry) => sum + entry.current_year_cents, 0);
  const actual = all.reduce((sum, entry) => sum + entry.year_actual_cents, 0);
  const yearName = data?.list.current_year_name ?? "";
  const label = data?.yearLabel ?? "Geschäftsjahr";
  const selected =
    selectedId === undefined ? null : (all.find((entry) => entry.id === selectedId) ?? null);
  const paneOpen =
    form !== null || (selectedId !== undefined && (selected !== null || data !== null));
  const filtered =
    needle !== "" || filter !== "laufend" || partnerFilter !== "" || intervalFilter !== "";
  const partnersInList = [...new Map(all.map((entry) => [entry.partner_id, entry.partner_name]))]
    .map(([id, name]) => ({ id, name }))
    .sort((left, right) => left.name.localeCompare(right.name, "de"));
  const closeView = () => {
    setForm(null);
    select(null);
  };
  const selection = useSelection(
    visible.map((entry) => entry.id),
    ordered.map((entry) => entry.id),
  );
  const noun = (count: number) => `${count} ${count === 1 ? "Vertrag" : "Verträge"}`;
  const exportRows = (ids: number[] | null) =>
    exportContracts(ids, data?.list.year ?? null).catch((problem: unknown) =>
      setAlert(errorText(problem, "Der Excel-Export ist fehlgeschlagen.")),
    );
  // Mehrfachaktion: erst die Vorschau vom Server, dann der Dialog mit Zusammenfassung
  const runBulk = (body: ContractBulk, title: string, action: string, danger: boolean) => {
    setBulkBusy(true);
    setAlert(null);
    previewContractBulk(body)
      .then((preview) =>
        ask(
          {
            title,
            action:
              preview.affected === 0 ? "Schließen" : action.replace("{n}", noun(preview.affected)),
            danger,
            typeToConfirm:
              danger && preview.affected >= BULK_TYPE_LIMIT ? String(preview.affected) : undefined,
            text: (
              <>
                <BulkSummary preview={preview} showChange={!danger} />
                <p>
                  <button
                    type="button"
                    className="button button-ghost with-icon"
                    onClick={() => void exportRows(body.ids)}
                  >
                    <Icon name="herunterladen" small />
                    Ganze Liste als Excel
                  </button>
                </p>
              </>
            ),
          },
          () =>
            preview.affected === 0
              ? undefined
              : applyContractBulk(body).then(
                  (result) => {
                    selection.clear();
                    setBulkOpen(false);
                    if (result.queued) {
                      setStatus(`${noun(result.affected)} ${BULK_QUEUED}`);
                      return;
                    }
                    const skipped = result.skipped > 0 ? `, ${result.skipped} übersprungen` : "";
                    setStatus(
                      `${noun(result.affected)} ${
                        body.action === "loeschen" ? "gelöscht" : "geändert"
                      }${skipped}.`,
                    );
                    setRound((current) => current + 1);
                  },
                  (problem: unknown) =>
                    setAlert(errorText(problem, "Die Verträge ließen sich nicht ändern.")),
                ),
        ),
      )
      .catch((problem: unknown) => setAlert(errorText(problem, "Die Vorschau ist fehlgeschlagen.")))
      .finally(() => setBulkBusy(false));
  };
  const contractPartners = (data?.partners ?? []).filter(
    (entry) => entry.active && entry.is_contract_partner,
  );
  const invoicers = (data?.partners ?? []).filter((entry) => entry.active && entry.is_invoicer);

  return (
    <div className="page page-wide budget-page">
      <BudgetHead
        title="Verträge"
        sub="Soll: im Jahr fällige Zahlungen. Ist: gebuchte Rechnungen der zugeordneten Posten im Jahr."
      >
        {data && (
          <div className="budget-head-actions settings-form">
            <Field label={label} className="narrow">
              {(control) => (
                <select
                  {...control}
                  value={data.list.year}
                  onChange={(event) => {
                    rememberYear(Number(event.target.value));
                    setYear(Number(event.target.value));
                  }}
                >
                  {data.list.years.map((entry) => (
                    <option key={entry.year} value={entry.year}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {canEdit && (
              <button
                type="button"
                className="button button-primary"
                onClick={() => {
                  setStatus(null);
                  setForm({ kind: "neu", round: round + 1 });
                }}
              >
                Vertrag anlegen
              </button>
            )}
          </div>
        )}
      </BudgetHead>
      <ReadOnlyNote roles={roles} />

      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Verträge konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <p role="status">Wird geladen …</p>}
      {data && all.length > 0 && (
        <dl className="budget-cards">
          <div className="panel budget-card">
            <dt>Laufende Verträge</dt>
            <dd className="budget-card-value">{running.length}</dd>
            <dd className="budget-card-sub">
              {soon} {soon === 1 ? "Kündigungstermin" : "Kündigungstermine"} in {NOTICE_SOON_DAYS}{" "}
              Tagen
            </dd>
          </div>
          <div className="panel budget-card">
            <dt>Soll {yearName}</dt>
            <dd className="budget-card-value">{formatEuro(target)}</dd>
            <dd className="budget-card-sub">fällige Zahlungen</dd>
          </div>
          <div className="panel budget-card">
            <dt>Ist {yearName}</dt>
            <dd className="budget-card-value">{formatEuro(actual)}</dd>
            <dd className="budget-card-sub">{share(actual, target)} % des Solls</dd>
          </div>
          <div className="panel budget-card">
            <dt>
              AVV fehlt <InfoTip term="budget.avv" />
            </dt>
            <dd className="budget-card-value">{missingDpa}</dd>
            <dd className="budget-card-sub">
              {missingDpa > 0 ? "bitte nachreichen" : "bei allen laufenden Verträgen da"}
            </dd>
          </div>
        </dl>
      )}
      {data && all.length > 0 && (
        <FilterBar<ContractFilter>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Vertrag, Partner, Vertragsnummer oder Posten",
            onChange: setSearch,
            hits: shown.map((entry) => ({
              key: entry.id,
              title: entry.title,
              extra: entry.partner_name,
              meta: entry.number,
              href: contractPath(entry.id),
            })),
            total: shown.length,
          }}
          status={{
            label: "Status",
            value: filter,
            onChange: setFilter,
            options: [
              { value: "laufend", label: "Laufend", count: running.length },
              { value: "bald", label: "Kündigung bald", count: soon },
              {
                value: "gekuendigt",
                label: "Gekündigt",
                count: all.filter((entry) => entry.cancelled_to !== null).length,
              },
              {
                value: "avv",
                label: "AVV fehlt",
                count: all.filter((entry) => entry.dpa_status === "fehlt").length,
              },
              { value: "alle", label: "Alle", count: all.length },
            ],
          }}
          moreActive={(partnerFilter !== "" ? 1 : 0) + (intervalFilter !== "" ? 1 : 0)}
          onReset={
            filtered || sortGroup.changed
              ? () => {
                  setSearch("");
                  setFilter("laufend");
                  setPartnerFilter("");
                  setIntervalFilter("");
                  sortGroup.reset();
                }
              : undefined
          }
          extra={<SortGroupFields state={sortGroup} />}
          more={
            <>
              <label className="filter-field">
                Vertragspartner
                <select
                  value={partnerFilter}
                  onChange={(event) => setPartnerFilter(event.target.value)}
                >
                  <option value="">alle</option>
                  {partnersInList.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="filter-field">
                Turnus
                <select
                  value={intervalFilter}
                  onChange={(event) =>
                    setIntervalFilter(event.target.value as ContractInterval | "")
                  }
                >
                  <option value="">alle</option>
                  {(Object.keys(INTERVAL_LABELS) as ContractInterval[]).map((key) => (
                    <option key={key} value={key}>
                      {INTERVAL_TITLES[key]}
                    </option>
                  ))}
                </select>
              </label>
            </>
          }
        />
      )}
      {data && all.length > 0 && (
        <div className="list-head">
          <p role="status" className="small budget-muted">
            {filtered ? `${shown.length} von ${all.length}` : all.length}{" "}
            {all.length === 1 ? "Vertrag" : "Verträge"}
          </p>
          {shown.length > 0 && (
            <span className="list-head-actions">
              {canEdit && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => selection.toggleVisible(!selection.allVisible)}
                >
                  {selection.allVisible ? "Auswahl der angezeigten aufheben" : "Angezeigte wählen"}
                </button>
              )}
              <button
                type="button"
                className="button button-secondary"
                onClick={() => void exportRows(filtered ? ordered.map((entry) => entry.id) : null)}
              >
                Excel-Export
              </button>
            </span>
          )}
        </div>
      )}
      {confirmDialog}
      <Feedback
        message={
          alert ? { kind: "alert", text: alert } : status ? { kind: "status", text: status } : null
        }
        onClose={() => {
          setStatus(null);
          setAlert(null);
        }}
      />
      {data && all.length === 0 && !paneOpen && (
        <p className="panel panel-empty">Es sind noch keine Verträge angelegt.</p>
      )}
      {data && (all.length > 0 || paneOpen) && (
        <div
          ref={layoutRef}
          className={
            paneOpen
              ? "case-layout case-layout-table case-layout-detail"
              : "case-layout case-layout-table"
          }
          style={{ "--case-split": split } as CSSProperties}
        >
          <div className="panel case-list">
            <div className="case-scroll">
              {all.length > 0 && shown.length === 0 && (
                <p className="empty">Kein Vertrag passt zu Suche und Filter.</p>
              )}
              {shown.length > 0 && (
                <table className="case-table budget-contracts-table">
                  <caption className="visually-hidden">Verträge nach Kündigungstermin</caption>
                  <thead>
                    <tr>
                      {canEdit && (
                        <th scope="col" className="col-pick">
                          <input
                            type="checkbox"
                            className="check"
                            aria-label="Alle angezeigten Verträge auswählen"
                            checked={selection.allVisible}
                            onChange={(event) => selection.toggleVisible(event.target.checked)}
                          />
                        </th>
                      )}
                      <SortHeader state={sortGroup} sortKey="vertrag">
                        Vertrag
                      </SortHeader>
                      <SortHeader state={sortGroup} sortKey="kosten" className="col-extra betrag">
                        Kosten
                      </SortHeader>
                      <SortHeader state={sortGroup} sortKey="soll" className="col-extra betrag">
                        Soll {yearName}
                      </SortHeader>
                      <SortHeader state={sortGroup} sortKey="ist" className="col-extra betrag">
                        Ist {yearName}
                      </SortHeader>
                      <SortHeader state={sortGroup} sortKey="kuendigung">
                        Kündigung
                      </SortHeader>
                      <SortHeader state={sortGroup} sortKey="avv" className="col-extra">
                        AVV
                      </SortHeader>
                    </tr>
                  </thead>
                  {buckets.map((bucket) => {
                    const open = groupsOpen.isOpen(bucket.key);
                    const rows = ordered.filter(
                      (entry) => contractGroup(entry, sortGroup.group) === bucket.key,
                    );
                    return (
                      <tbody key={bucket.key || "alle"}>
                        {sortGroup.group !== "keine" && (
                          <GroupHead
                            colSpan={canEdit ? 7 : 6}
                            title={bucket.key}
                            meta={`${noun(rows.length)} · Soll ${formatEuro(rows.reduce((sum, entry) => sum + entry.current_year_cents, 0))}`}
                            open={open}
                            onToggle={() => groupsOpen.toggle(bucket.key)}
                          />
                        )}
                        {open &&
                          bucket.rows.map((entry) => (
                            <ContractRow
                              key={entry.id}
                              entry={entry}
                              selected={entry.id === selectedId && form?.kind !== "neu"}
                              pick={
                                canEdit
                                  ? {
                                      checked: selection.has(entry.id),
                                      onChange: (on) => selection.toggle(entry.id, on),
                                    }
                                  : undefined
                              }
                              onOpen={() => {
                                setStatus(null);
                                setForm(null);
                                select(entry.id);
                              }}
                            />
                          ))}
                      </tbody>
                    );
                  })}
                </table>
              )}
              <ShowMore
                shown={visible.length}
                total={ordered.length}
                onMore={more.more}
                onAll={more.all}
              />
            </div>
            {canEdit && (
              <SelectionBar
                selection={selection}
                total={ordered.length}
                noun={["Vertrag", "Verträge"]}
              >
                <button
                  type="button"
                  className="button button-secondary"
                  aria-expanded={bulkOpen}
                  onClick={() => setBulkOpen(!bulkOpen)}
                >
                  Bearbeiten
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => void exportRows(selection.ids)}
                >
                  Auswahl exportieren
                </button>
                <button
                  type="button"
                  className="button button-secondary button-danger"
                  disabled={bulkBusy}
                  onClick={() =>
                    runBulk(
                      { ids: selection.ids, action: "loeschen" },
                      `${noun(selection.count)} löschen?`,
                      "{n} löschen",
                      true,
                    )
                  }
                >
                  Löschen
                </button>
              </SelectionBar>
            )}
            {canEdit && bulkOpen && selection.count > 0 && (
              <div
                className="actions bulk-edit"
                role="group"
                aria-label="Mehrere Verträge bearbeiten"
              >
                <label className="filter-field">
                  Feld
                  <select
                    value={bulkField}
                    onChange={(event) => {
                      setBulkField(event.target.value as ContractBulk["field"] | "");
                      setBulkValue("");
                    }}
                  >
                    <option value="">bitte wählen</option>
                    <option value="partner_id">Vertragspartner</option>
                    <option value="invoicer_id">Rechnungssteller</option>
                    <option value="dpa_status">AVV</option>
                  </select>
                </label>
                {bulkField !== "" && (
                  <label className="filter-field">
                    Neuer Wert
                    <select
                      value={bulkValue}
                      onChange={(event) => setBulkValue(event.target.value)}
                    >
                      <option value="">
                        {bulkField === "invoicer_id" ? "wie Vertragspartner" : "bitte wählen"}
                      </option>
                      {bulkField === "partner_id" &&
                        contractPartners.map((entry) => (
                          <option key={entry.id} value={entry.id}>
                            {entry.name}
                          </option>
                        ))}
                      {bulkField === "invoicer_id" &&
                        invoicers.map((entry) => (
                          <option key={entry.id} value={entry.id}>
                            {entry.name}
                          </option>
                        ))}
                      {bulkField === "dpa_status" &&
                        (Object.keys(DPA_LABELS) as DpaStatus[]).map((key) => (
                          <option key={key} value={key}>
                            {DPA_LABELS[key]}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                <button
                  type="button"
                  className="button button-primary"
                  disabled={
                    !bulkField || bulkBusy || (bulkField !== "invoicer_id" && bulkValue === "")
                  }
                  onClick={() =>
                    bulkField &&
                    runBulk(
                      { ids: selection.ids, action: "setzen", field: bulkField, value: bulkValue },
                      `${noun(selection.count)} ändern?`,
                      "{n} ändern",
                      false,
                    )
                  }
                >
                  Vorschau und bestätigen
                </button>
              </div>
            )}
          </div>
          {paneOpen && (
            <SplitHandle value={split} onChange={changeSplit} container={() => layoutRef.current} />
          )}
          <div className="case-main">
            {paneOpen && (
              <>
                <BackLink
                  className="case-back"
                  to={BUDGET_CONTRACTS_PATH}
                  onBack={() => closeView()}
                >
                  Alle Verträge
                </BackLink>
                {form === null && selectedId !== undefined && !selected && (
                  <p className="panel panel-empty">
                    Diesen Vertrag gibt es nicht.{" "}
                    <Link to={BUDGET_CONTRACTS_PATH}>Zu den Verträgen</Link>
                  </p>
                )}
                {form === null && selected && (
                  <ContractDetail
                    contract={selected}
                    year={data.list.year}
                    yearName={yearName}
                    accounts={data.accounts}
                    canEdit={canEdit}
                    onEdit={() => setForm({ kind: "bearbeiten", id: selected.id })}
                    onDeleted={() => {
                      setStatus(`${selected.title} ist gelöscht.`);
                      setRound(round + 1);
                      closeView();
                    }}
                    onItemsCreated={(text) => {
                      setStatus(text);
                      setRound(round + 1);
                    }}
                    onClose={closeView}
                  />
                )}
                {canEdit && form !== null && (form.kind === "neu" || selected) && (
                  <ContractForm
                    key={form.kind === "neu" ? `neu-${form.round}` : `vertrag-${form.id}`}
                    contract={form.kind === "bearbeiten" ? selected : null}
                    partners={data.partners}
                    items={data.items}
                    yearLabel={label}
                    onSaved={onSaved}
                    onCancel={() => setForm(null)}
                  />
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Zeile der Vertragstabelle: ganz anklickbar; für Tastatur zählt der Verweis im Titel. */
type ContractSort = "kuendigung" | "vertrag" | "partner" | "kosten" | "soll" | "ist" | "avv";
type ContractGroup = "keine" | "partner" | "intervall" | "avv";

const CONTRACT_SORTS: SortOption<ContractSort>[] = [
  { key: "kuendigung", label: "Kündigung", up: "nächste zuerst", down: "späteste zuerst" },
  { key: "vertrag", label: "Vertrag", up: "A bis Z", down: "Z bis A" },
  { key: "partner", label: "Vertragspartner", up: "A bis Z", down: "Z bis A" },
  { key: "kosten", label: "Kosten im Jahr", up: "niedrigste zuerst", down: "höchste zuerst" },
  { key: "soll", label: "Soll", up: "niedrigstes zuerst", down: "höchstes zuerst" },
  { key: "ist", label: "Ist", up: "niedrigstes zuerst", down: "höchstes zuerst" },
  { key: "avv", label: "AVV", up: "A bis Z", down: "Z bis A" },
];
const CONTRACT_GROUPS: GroupOption<ContractGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "partner", label: "nach Vertragspartner" },
  { key: "intervall", label: "nach Zahlweise" },
  { key: "avv", label: "nach AVV" },
];
// Bis so viele Zeilen zeigt die Liste auf einmal, darunter „Weitere anzeigen“
const CONTRACTS_STEP = 200;

function contractValue(entry: Contract, key: ContractSort): string | number | null {
  switch (key) {
    case "kuendigung":
      return entry.notice_deadline;
    case "vertrag":
      return entry.title.toLocaleLowerCase("de");
    case "partner":
      return entry.partner_name.toLocaleLowerCase("de");
    case "kosten":
      return entry.yearly_cents ?? entry.amount_cents;
    case "soll":
      return entry.current_year_cents;
    case "ist":
      return entry.year_actual_cents;
    case "avv":
      return DPA_LABELS[entry.dpa_status];
  }
}

/** Vergleich für die Sortierung; leere Werte stehen immer am Ende. */
function compareContracts(key: ContractSort, up: boolean) {
  const base = compareStable<Contract>(
    (left, right) => {
      const a = contractValue(left, key);
      const b = contractValue(right, key);
      if (typeof a === "number" && typeof b === "number") {
        return a - b;
      }
      return String(a).localeCompare(String(b), "de");
    },
    up,
    (left, right) => left.id - right.id,
  );
  return (left: Contract, right: Contract) => {
    const emptyLeft = contractValue(left, key) === null;
    const emptyRight = contractValue(right, key) === null;
    if (emptyLeft !== emptyRight) {
      return emptyLeft ? 1 : -1;
    }
    return base(left, right);
  };
}

function contractGroup(entry: Contract, group: ContractGroup): string {
  switch (group) {
    case "partner":
      return entry.partner_name;
    case "intervall":
      return INTERVAL_LABELS[entry.interval];
    case "avv":
      return DPA_LABELS[entry.dpa_status];
    default:
      return "";
  }
}

function ContractRow({
  entry,
  selected,
  onOpen,
  pick,
}: {
  entry: Contract;
  selected: boolean;
  onOpen: () => void;
  /** Kästchen für die Mehrfachauswahl (nur mit Bearbeiten-Recht) */
  pick?: { checked: boolean; onChange: (on: boolean) => void };
}) {
  const badge = deadlineBadge(entry);
  const path = `${BUDGET_CONTRACTS_PATH}/${entry.id}`;
  return (
    <tr {...rowLink({ onOpen, selected: selected, className: "case-row" })}>
      {pick && (
        <td className="col-pick">
          <input
            type="checkbox"
            className="check"
            aria-label={`${entry.title} auswählen`}
            checked={pick.checked}
            onChange={(event) => pick.onChange(event.target.checked)}
          />
        </td>
      )}
      <td className="case-title-cell">
        <span className="case-meta small">
          {entry.partner_name}
          {entry.items.length > 0 ? ` · ${entry.items.length} Posten` : ""}
        </span>
        <a
          href={path}
          aria-current={selected ? "true" : undefined}
          onClick={(event) => {
            const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
            if (event.button !== 0 || modified) {
              return;
            }
            event.preventDefault();
            onOpen();
          }}
        >
          {entry.title}
        </a>
        {!entry.running && <span className="pill pill-neutral budget-pill">beendet</span>}
        <span className="small budget-muted tenant-part">
          <span className="case-wide-only">{entry.partner_name} · </span>
          {termText(entry)}
        </span>
      </td>
      <td className="col-extra betrag">
        <strong>
          {formatEuro(entry.amount_cents)} {INTERVAL_LABELS[entry.interval]}
        </strong>
        {entry.yearly_cents !== null && entry.interval !== "jaehrlich" && (
          <span className="small budget-muted tenant-part">
            {formatEuro(entry.yearly_cents)} im Jahr
          </span>
        )}
      </td>
      <td className="col-extra betrag">{formatEuro(entry.current_year_cents)}</td>
      <td className="col-extra betrag">
        {formatEuro(entry.year_actual_cents)}
        {entry.items.length > 0 && (
          <span className="small budget-muted tenant-part">
            {entry.closed_items} von {entry.items.length} Posten abgeschlossen
          </span>
        )}
      </td>
      <td className="budget-status-cell">
        {badge ? (
          <span className={`pill pill-${badge.tone} budget-pill`}>{badge.text}</span>
        ) : entry.cancelled_to ? (
          <span className="pill pill-neutral budget-pill">gekündigt</span>
        ) : (
          <span className="budget-muted">–</span>
        )}
        <span className="small budget-muted tenant-part">
          {entry.cancelled_to
            ? `endet ${formatBudgetDay(entry.cancelled_to)}`
            : entry.notice_deadline
              ? `bis ${formatBudgetDay(entry.notice_deadline)}`
              : ""}
        </span>
        <span className="case-meta small betrag">
          {formatEuro(entry.amount_cents)} {INTERVAL_LABELS[entry.interval]}
        </span>
      </td>
      <td className="col-extra">
        <span className={`pill pill-${dpaTone(entry.dpa_status)}`}>
          {DPA_LABELS[entry.dpa_status]}
        </span>
      </td>
    </tr>
  );
}
