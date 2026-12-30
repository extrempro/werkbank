import { ApiError, deleteJson, downloadFile, getJson, postJson, putJson } from "../../api";
import type { BulkPreview } from "../../components/Bulk";

export type AccountKind = "laufend" | "investition";

/** Planart eines Budgetpostens: Fixkosten, geplant zusätzlich oder ungeplant. */
export type PlanType = "fix" | "geplant" | "ungeplant";

export const PLAN_TYPES: PlanType[] = ["fix", "geplant", "ungeplant"];

export const PLAN_TYPE_LABELS: Record<PlanType, string> = {
  fix: "Fixkosten",
  geplant: "Geplant zusätzlich",
  ungeplant: "Ungeplant",
};

/** Kennzeichen (Pill) je Planart. */
export const PLAN_TYPE_TONES: Record<PlanType, string> = {
  fix: "pill-info",
  geplant: "pill-ok",
  ungeplant: "pill-todo",
};

/**
 * Vorschlag der Werkbank beim Anlegen (wie auf dem Server): Vertrag oder mehrjährig →
 * Fixkosten; einmalig für ein künftiges Geschäftsjahr → geplant zusätzlich; sonst ungeplant.
 */
export function suggestPlanType(
  startYear: number,
  endYear: number | null,
  hasContract: boolean,
  currentYear: number,
): PlanType {
  if (hasContract || endYear === null || endYear > startYear) return "fix";
  if (startYear > currentYear) return "geplant";
  return "ungeplant";
}

export interface BudgetSettings {
  /** Monat, mit dessen erstem Tag das Geschäftsjahr beginnt (1 bis 12). */
  start_month: number;
  /** So heißt das Geschäftsjahr in der Oberfläche. */
  year_label: string;
  cost_center: string;
  current_year: number;
  current_year_name: string;
  /** Schema der internen Rechnungsnummer; null oder fehlt: keins eingestellt. */
  invoice_number?: (NumberFormat & { example: string }) | null;
}

/** Schema der internen Rechnungsnummer: Vorsatz, Jahr, laufende Nummer. */
export interface NumberFormat {
  prefix: string;
  separator: string;
  /** Stellen des Jahrs: 0 (ohne), 2 oder 4 */
  year_digits: number;
  /** Stellen der laufenden Nummer */
  digits: number;
}

export interface NumberFormatPreview {
  example: string;
  /** Vorhandene interne Nummern und wie viele davon passen */
  total: number;
  matching: number;
}

export interface BudgetSettingsUpdate {
  start_month: number;
  year_label: string;
  cost_center: string;
}

export interface Account {
  id: number;
  number: string;
  name: string;
  kind: AccountKind;
  note: string;
  active: boolean;
}

export interface AccountUpdate {
  number: string;
  name: string;
  kind: AccountKind;
  note: string;
  active: boolean;
}

/** Status eines Budgetpostens in einem Geschäftsjahr; rechnung: Rechnung liegt vor. */
export type ItemStatus = "offen" | "rechnung" | "abgeschlossen";

export const ITEM_STATUS_LABELS: Record<ItemStatus, string> = {
  offen: "offen",
  rechnung: "Rechnung liegt vor",
  abgeschlossen: "abgeschlossen",
};

export interface OverviewRow {
  account: Account;
  /** Erwartete Kosten brutto in Cent; null: in diesem Jahr läuft kein Posten des Kontos. */
  expected_cents: number | null;
  previous_cents: number | null;
  /** Summe der gebuchten Rechnungspositionen. */
  actual_cents: number;
  /** Abgeschlossen das Ist, sonst das Höhere aus erwarteten Kosten und Ist. */
  forecast_cents: number;
  /** Erfasste, noch nicht gebuchte Rechnungen (zu prüfen) im Jahr */
  pending_cents: number;
  /** Zahlungen laufender Verträge, die nach heute bis zum Jahresende fällig werden */
  contracts_cents: number;
  /** Hochrechnung bis zum Jahresende: Ist + zu prüfen + offene Vertragszahlungen */
  projection_cents: number;
}

/** Eine Rechnung zu einem Budgetposten, für Links und das PDF-Symbol. */
export interface InvoiceRef {
  id: number;
  number: string;
  invoice_date: string;
  /** Geschäftsjahr der Rechnung, für den Link in die Liste dieses Jahres. */
  year: number;
  status: InvoiceStatus;
  /** Es gibt einen PDF-Beleg. */
  has_document: boolean;
}

/** Ein Budgetposten: ein Vorhaben mit erwarteten Kosten je Geschäftsjahr und Laufzeit. */
export interface Item {
  id: number;
  /** Feste Nummer, z. B. BP-2026-012. */
  number: string;
  account_id: number;
  account_number: string;
  account_name: string;
  kind: AccountKind;
  name: string;
  /** Erwartete Kosten je Geschäftsjahr, brutto. */
  amount_cents: number;
  /** Dasselbe netto und der Steuersatz in Hundertstel Prozent (1900 = 19 %). */
  net_cents: number;
  tax_rate_bp: number;
  start_year: number;
  start_year_name: string;
  /** null: bis auf Weiteres; gleich start_year: einmalig. */
  end_year: number | null;
  end_year_name: string | null;
  note: string;
  /** Frei vergebene Schlagworte zum Suchen und Auswerten. */
  tags: string[];
  active: boolean;
  /** Nur wenn mit Geschäftsjahr abgefragt: Status in diesem Jahr. */
  status?: ItemStatus | null;
  /** Partner (Firma) des Postens; ältere Posten haben noch keinen. */
  partner_id?: number | null;
  partner_name?: string | null;
  /** Zugeordneter Vertrag; ein Posten hat höchstens einen. */
  contract_id?: number | null;
  contract_title?: string | null;
  /** Monatsposten: gehört zu einem monatlichen Vertrag und läuft nur in einem Jahr. */
  monthly?: boolean;
  /** IT-Projekt, zu dem der Posten gehört; höchstens eins. */
  project_id?: number | null;
  project_name?: string | null;
  /** Rechnungen mit Positionen auf diesem Posten, neueste zuerst. */
  invoices?: InvoiceRef[];
  /** Planart: Fixkosten, geplant zusätzlich oder ungeplant. */
  plan_type: PlanType;
  /** Zeitpunkt des Anlegens */
  created_at?: string | null;
}

export interface ItemUpdate {
  account_id: number;
  /** Partner (Firma) des Postens, Pflicht. */
  partner_id: number;
  name: string;
  /** Brutto; dazu Netto und Steuersatz, wie eingegeben. */
  amount_cents: number;
  net_cents: number;
  tax_rate_bp: number;
  start_year: number;
  end_year: number | null;
  note: string;
  tags: string[];
  active: boolean;
  /** Zugeordneter Vertrag; null: keiner. */
  contract_id: number | null;
  /** IT-Projekt; null: keins. */
  project_id: number | null;
  /** Planart; ohne Angabe beim Anlegen der Vorschlag der Werkbank, beim Ändern bleibt sie. */
  plan_type?: PlanType;
}

export interface ItemRow {
  item: Item;
  expected_cents: number | null;
  previous_cents: number | null;
  actual_cents: number;
  /** Rechnungen „zu prüfen“ auf dem Posten */
  pending_cents: number;
  forecast_cents: number;
  status: ItemStatus | null;
  /** Von Hand abgehakt („Abschließen“ am Posten) bzw. durch eine Rechnungsposition. */
  closed_by_hand: boolean;
  closed_by_invoice: boolean;
  /** Zahl der laufenden Verträge, die dem Posten zugeordnet sind. */
  contracts: number;
  /** Planart in diesem Geschäftsjahr: läuft ein Posten weiter, ab dem zweiten Jahr Fixkosten. */
  plan_type?: PlanType;
}

export interface Closure {
  item_id: number;
  year: number;
  status: ItemStatus | null;
  closed_by_hand: boolean;
  closed_by_invoice: boolean;
}

/** Budgetposten für ein Geschäftsjahr abhaken. */
export function closeItem(id: number, year: number): Promise<Closure> {
  return postJson<Closure>(`/api/budget/items/${id}/close`, { year });
}

/** Abhaken zurücknehmen (nur, was von Hand abgeschlossen ist). */
export function reopenItem(id: number, year: number): Promise<Closure> {
  return postJson<Closure>(`/api/budget/items/${id}/reopen`, { year });
}

export interface Totals {
  running_cents: number;
  investment_cents: number;
  total_cents: number;
}

export interface Overview {
  settings: BudgetSettings;
  year: number;
  year_name: string;
  first_day: string;
  last_day: string;
  years: { year: number; name: string }[];
  /** Je Konto die Summen seiner Budgetposten. */
  rows: OverviewRow[];
  items: ItemRow[];
  expected: Totals;
  previous: Totals;
  actual: Totals;
  forecast: Totals;
  /** Hochrechnung und ihre Teile; Verträge ohne Budgetposten zählen als laufende Kosten. */
  pending: Totals;
  contracts: Totals;
  projection: Totals;
  /** Budgetposten dieses Jahres nach Status. */
  statuses: { open: number; invoiced: number; closed: number };
  /** Rechnungen dieses Jahres, die noch auf die Prüfung warten. */
  open_invoices: number;
  /** Planung und Ist nach Planart. */
  plan: PlanStatus;
}

/** Plan, Ist und Erwartet der Posten einer Planart im Geschäftsjahr. */
export interface PlanTypeStatus {
  plan_type: PlanType;
  /** null bei ungeplant: Ungeplantes hat keinen Plan. */
  plan_cents: number | null;
  actual_cents: number;
  expected_cents: number;
  items: number;
}

/** Planung und Ist eines Geschäftsjahrs nach Planart, mit Rahmen, Puffer und Spielraum. */
export interface PlanStatus {
  frame_cents: number | null;
  types: PlanTypeStatus[];
  /** Geplant: Fixkosten und geplant zusätzlich. */
  planned_cents: number;
  actual_cents: number;
  /** Erwartet bis zum Jahresende, mit Verträgen ohne Budgetposten. */
  expected_cents: number;
  loose_contracts_cents: number;
  /** Rahmen minus Geplant; null ohne Rahmen. */
  buffer_cents: number | null;
  /** Rahmen minus Erwartet; null ohne Rahmen. */
  room_cents: number | null;
  unplanned_recent: {
    id: number;
    number: string;
    name: string;
    partner_name: string | null;
    created_at: string;
    expected_cents: number;
  }[];
}

export const BUDGET_EDITOR_ROLES = ["Budget.Editor", "Budget.Manager"];
export const BUDGET_MANAGER_ROLE = "Budget.Manager";

export const KIND_LABELS: Record<AccountKind, string> = {
  laufend: "Laufende Kosten",
  investition: "Investition",
};

export const MONTHS = [
  "Januar",
  "Februar",
  "März",
  "April",
  "Mai",
  "Juni",
  "Juli",
  "August",
  "September",
  "Oktober",
  "November",
  "Dezember",
];

export function fetchBudgetSettings(): Promise<BudgetSettings> {
  return getJson<BudgetSettings>("/api/budget/settings");
}

export function saveBudgetSettings(update: BudgetSettingsUpdate): Promise<BudgetSettings> {
  return putJson<BudgetSettings>("/api/budget/settings", update);
}

/** Beispiel und Zahl der passenden Nummern; der Server speichert dabei nichts. */
export function previewNumberFormat(format: NumberFormat): Promise<NumberFormatPreview> {
  return postJson<NumberFormatPreview>("/api/budget/settings/invoice-number/preview", format, {
    quiet: true,
  });
}

/** Schema der internen Rechnungsnummer speichern; null: ohne Schema. */
export function saveNumberFormat(format: NumberFormat | null): Promise<BudgetSettings> {
  return putJson<BudgetSettings>("/api/budget/settings/invoice-number", { format });
}

export function fetchAccounts(): Promise<Account[]> {
  return getJson<Account[]>("/api/budget/accounts");
}

export function createAccount(update: AccountUpdate): Promise<Account> {
  return postJson<Account>("/api/budget/accounts", update);
}

export function updateAccount(id: number, update: AccountUpdate): Promise<Account> {
  return putJson<Account>(`/api/budget/accounts/${id}`, update);
}

export function fetchItems(year: number | null = null): Promise<Item[]> {
  if (year !== null) {
    return getJson<Item[]>(`/api/budget/items?year=${year}`);
  }
  return getJson<Item[]>("/api/budget/items");
}

export function createItem(update: ItemUpdate): Promise<Item> {
  return postJson<Item>("/api/budget/items", update);
}

export function updateItem(id: number, update: ItemUpdate): Promise<Item> {
  return putJson<Item>(`/api/budget/items/${id}`, update);
}

/** Rahmen eines Geschäftsjahrs: die feste Gesamtsumme, die das IT-Budget ausgeben darf. */
export interface Frame {
  year: number;
  name: string;
  amount_cents: number;
  note: string;
  updated_at: string;
  /** Wer zuletzt geändert hat und der Betrag davor (null ohne Änderung) */
  updated_by_name?: string | null;
  updated_by_oid?: string | null;
  previous_cents?: number | null;
}

/**
 * Rahmen, der in einem Jahr gilt: der eigene, sonst der des letzten Jahrs davor (wie auf dem
 * Server). `inherited` ist gesetzt, wenn er aus einem früheren Jahr kommt.
 */
export function frameFor(
  frames: readonly Frame[],
  year: number,
): { frame: Frame; inherited: boolean } | null {
  const own = frames.find((frame) => frame.year === year);
  if (own) return { frame: own, inherited: false };
  const earlier = frames.filter((frame) => frame.year < year).sort((a, b) => b.year - a.year)[0];
  return earlier ? { frame: earlier, inherited: true } : null;
}

/** Name eines Geschäftsjahrs wie auf dem Server: „2026“ oder „2026/27“. */
export function fiscalYearName(year: number, startMonth: number): string {
  if (startMonth === 1) return String(year);
  return `${year}/${String((year + 1) % 100).padStart(2, "0")}`;
}

export function fetchFrames(): Promise<Frame[]> {
  return getJson<Frame[]>("/api/budget/frames");
}

export function saveFrame(year: number, amountCents: number, note: string): Promise<Frame> {
  return putJson<Frame>(`/api/budget/frames/${year}`, { amount_cents: amountCents, note });
}

export function deleteFrame(year: number): Promise<{ deleted: boolean }> {
  return deleteJson<{ deleted: boolean }>(`/api/budget/frames/${year}`);
}

export function fetchBudgetOverview(year: number | null): Promise<Overview> {
  return getJson<Overview>(
    year === null ? "/api/budget/overview" : `/api/budget/overview?year=${year}`,
  );
}

/** Obergrenze je Betrag in Cent (wie auf dem Server). */
export const AMOUNT_MAX = 1_000_000_000_000;

const euroFormat = new Intl.NumberFormat("de-DE", {
  style: "currency",
  currency: "EUR",
});

/** Betrag in Cent als Text, z. B. „11.900,00 €“. */
export function formatEuro(cents: number): string {
  return euroFormat.format(cents / 100);
}

/** Betrag in Cent für ein Eingabefeld, z. B. „11900,00“. */
export function euroInput(cents: number | null): string {
  if (cents === null) {
    return "";
  }
  const whole = Math.trunc(cents / 100);
  return `${whole},${String(cents % 100).padStart(2, "0")}`;
}

/**
 * Liest einen Betrag in deutscher Schreibweise („11.900,00“, „11900“, „11900,5“, „1 190 €“).
 * Ergebnis in Cent; null, wenn die Eingabe kein gültiger Betrag ist.
 */
export function parseEuro(text: string): number | null {
  const clean = text.replace(/[\s€]/g, "");
  if (!/^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(clean)) {
    return null;
  }
  const [whole = "0", fraction = ""] = clean.replace(/\./g, "").split(",");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents <= AMOUNT_MAX ? cents : null;
}

/** Tag im Format JJJJ-MM-TT als „01.08.2026“. */
export function formatBudgetDay(day: string): string {
  const [year = "", month = "", date = ""] = day.split("-");
  return `${date}.${month}.${year}`;
}

export interface Partner {
  id: number;
  name: string;
  is_contract_partner: boolean;
  is_invoicer: boolean;
  customer_number: string;
  note: string;
  active: boolean;
  /** Nur für Budget-Bearbeiter und -Verwaltung: Hauptkontakt, Zahl und Suchbegriffe. */
  primary_contact?: string | null;
  contact_count?: number;
  contact_terms?: string[];
}

export type PartnerUpdate = Omit<
  Partner,
  "id" | "primary_contact" | "contact_count" | "contact_terms"
>;

/** Zuständigkeiten eines Ansprechpartners, in fester Reihenfolge. */
export const CONTACT_TOPICS = {
  vertrieb: "Vertrieb",
  support: "Support",
  rechnungen: "Rechnungen",
  verlaengerung: "Verlängerung",
  technik: "Technik",
} as const;
export type ContactTopic = keyof typeof CONTACT_TOPICS;

export interface ContactUpdate {
  name: string;
  function: string;
  topics: ContactTopic[];
  email: string;
  phone: string;
  mobile: string;
  /** Wann erreichbar, freier Text */
  hours: string;
  url: string;
  note: string;
  is_primary: boolean;
  active: boolean;
  /** Verträge, für die dieser Ansprechpartner eingetragen ist. */
  contract_ids: number[];
}

export interface Contact extends ContactUpdate {
  id: number;
  partner_id: number;
}

export function fetchContacts(partnerId: number): Promise<Contact[]> {
  return getJson<Contact[]>(`/api/budget/partners/${partnerId}/contacts`);
}

export function createContact(partnerId: number, update: ContactUpdate): Promise<Contact> {
  return postJson<Contact>(`/api/budget/partners/${partnerId}/contacts`, update);
}

export function updateContact(id: number, update: ContactUpdate): Promise<Contact> {
  return putJson<Contact>(`/api/budget/contacts/${id}`, update);
}

export function deleteContact(id: number): Deleted {
  return deleteJson(`/api/budget/contacts/${id}`);
}

export type ContractInterval =
  "monatlich" | "vierteljaehrlich" | "halbjaehrlich" | "jaehrlich" | "einmalig";

export type DpaStatus = "vorhanden" | "fehlt" | "nicht_erforderlich";

export interface ContractUpdate {
  title: string;
  partner_id: number;
  /** Zugeordnete Budgetposten; ein Vertrag geht auch ohne. Ein Posten hat höchstens einen Vertrag. */
  item_ids: number[];
  /**
   * Eigene Anteile der Posten in Hundertstel Prozent (Schlüssel: ID des Postens, zusammen 10000);
   * null oder ohne Angabe: automatisch nach den Beträgen der Posten.
   */
  shares?: Record<string, number> | null;
  /** Rechnungssteller, wenn er vom Vertragspartner abweicht. */
  invoicer_id: number | null;
  dpa_status: DpaStatus;
  number: string;
  starts_on: string;
  ends_on: string | null;
  renewal_months: number | null;
  notice_months: number | null;
  cancelled_to: string | null;
  /** Betrag je Zahlung netto; das Brutto rechnet der Server. */
  net_cents: number;
  /** Steuersatz in Hundertstel Prozent: 1900 = 19 %. */
  tax_rate_bp: number;
  /** Brutto, wenn es eingegeben wurde (Netto daraus gerechnet); sonst rechnet der Server. */
  gross_cents?: number | null;
  interval: ContractInterval;
  note: string;
}

export interface ContractItem {
  id: number;
  number: string;
  name: string;
  account_number: string;
  account_name: string;
  /** Rechnungen des Postens, neueste zuerst. */
  invoices?: InvoiceRef[];
  /** Anteil an den Kosten des Vertrags in Hundertstel Prozent. */
  share_bp?: number;
}

export interface Contract extends Omit<ContractUpdate, "item_ids" | "shares"> {
  id: number;
  partner_name: string;
  /** Eigener Ansprechpartner; ohne gilt der Hauptkontakt des Partners. */
  contact_id?: number | null;
  /** Zugeordnete Budgetposten. */
  items: ContractItem[];
  /** Eigene Anteile je Posten; sonst automatisch nach den Beträgen der Posten. */
  shares_manual?: boolean;
  /** Betrag je Zahlung brutto. */
  amount_cents: number;
  invoicer_name: string | null;
  /** Kosten eines vollen Jahres; null bei einmaliger Zahlung. */
  yearly_cents: number | null;
  running: boolean;
  term_end: string | null;
  notice_deadline: string | null;
  days_to_deadline: number | null;
  deadline_soon: boolean;
  /** Soll: Zahlungen, die im gewählten Geschäftsjahr fällig werden (bis zur Kündigung). */
  current_year_cents: number;
  /** Ist: gebuchte Rechnungen der zugeordneten Posten, die im Geschäftsjahr abgeschlossen sind. */
  year_actual_cents: number;
  /** So viele der zugeordneten Posten sind im Geschäftsjahr abgeschlossen. */
  closed_items: number;
}

/** Zugeordnete Budgetposten in Kurzform: „6815 · Lizenzen, 6820 · Telefonie“. */
export function contractItemsText(contract: Contract): string {
  if (contract.items.length === 0) {
    return "ohne Budgetposten";
  }
  return contract.items.map((item) => `${item.account_number} · ${item.name}`).join(", ");
}

export interface ContractList {
  /** Gewähltes Geschäftsjahr; current_year_name ist sein Name. */
  year: number;
  current_year_name: string;
  years: { year: number; name: string }[];
  notice_warn_days: number;
  entries: Contract[];
}

export const INTERVAL_LABELS: Record<ContractInterval, string> = {
  monatlich: "monatlich",
  vierteljaehrlich: "vierteljährlich",
  halbjaehrlich: "halbjährlich",
  jaehrlich: "jährlich",
  einmalig: "einmalig",
};

export function fetchPartners(): Promise<Partner[]> {
  return getJson<Partner[]>("/api/budget/partners");
}

export function createPartner(update: PartnerUpdate): Promise<Partner> {
  return postJson<Partner>("/api/budget/partners", update);
}

export function updatePartner(id: number, update: PartnerUpdate): Promise<Partner> {
  return putJson<Partner>(`/api/budget/partners/${id}`, update);
}

export interface MonthlyItemsResult {
  created: Item[];
  /** Monate, für die es im Konto schon einen Posten mit diesem Namen gibt. */
  skipped: number;
}

/** Legt für einen monatlichen Vertrag je fälliger Zahlung im Geschäftsjahr einen Posten an. */
export function createMonthlyItems(
  contractId: number,
  year: number,
  accountId: number,
): Promise<MonthlyItemsResult> {
  return postJson<MonthlyItemsResult>(`/api/budget/contracts/${contractId}/monthly-items`, {
    year,
    account_id: accountId,
  });
}

export function fetchContracts(year?: number | null): Promise<ContractList> {
  return getJson<ContractList>(
    year ? `/api/budget/contracts?year=${year}` : "/api/budget/contracts",
  );
}

export function createContract(update: ContractUpdate): Promise<Contract> {
  return postJson<Contract>("/api/budget/contracts", update);
}

export function updateContract(id: number, update: ContractUpdate): Promise<Contract> {
  return putJson<Contract>(`/api/budget/contracts/${id}`, update);
}

/** Liste mit dem neuen oder geänderten Partner, nach Namen geordnet. */
export const withPartner = (partners: readonly Partner[], partner: Partner): Partner[] =>
  [...partners.filter((entry) => entry.id !== partner.id), partner].sort((left, right) =>
    left.name.localeCompare(right.name, "de"),
  );

/** Rollen eines Partners in Worten. */
export function partnerRoles(partner: Partner): string {
  if (partner.is_contract_partner && partner.is_invoicer) {
    return "Vertragspartner und Rechnungssteller";
  }
  return partner.is_contract_partner ? "Vertragspartner" : "Rechnungssteller";
}

/** Laufzeit eines Vertrags in Worten. */
export function termText(contract: Contract): string {
  const start = formatBudgetDay(contract.starts_on);
  if (contract.cancelled_to) {
    return `${start} bis ${formatBudgetDay(contract.cancelled_to)} (gekündigt)`;
  }
  if (!contract.ends_on) {
    return contract.interval === "einmalig" ? start : `seit ${start}, unbefristet`;
  }
  const end = formatBudgetDay(contract.term_end ?? contract.ends_on);
  return contract.renewal_months
    ? `${start} bis ${end}, verlängert sich um ${contract.renewal_months} Monate`
    : `${start} bis ${end}`;
}

export const DPA_LABELS: Record<DpaStatus, string> = {
  vorhanden: "vorhanden",
  fehlt: "fehlt",
  nicht_erforderlich: "nicht erforderlich",
};

/** Farbe des AVV-Stands: fehlt ist rot, vorhanden grün. */
export function dpaTone(status: DpaStatus): "ok" | "bad" | "neutral" {
  return status === "fehlt" ? "bad" : status === "vorhanden" ? "ok" : "neutral";
}

/** „Bald kündbar“: überall dieselbe Frist wie im Backend (`NOTICE_WARN_DAYS`), in Aufgabe,
 *  Filter, Kennzeichen am Vertrag, Übersicht und Statistik. */
export const NOTICE_SOON_DAYS = 60;

/** Hinweis zum Kündigungstermin: Text und Dringlichkeit; null ohne Termin. */
export function deadlineBadge(
  contract: Contract,
): { text: string; tone: "ok" | "todo" | "bad" } | null {
  const days = contract.days_to_deadline;
  if (days === null || !contract.running) {
    return null;
  }
  if (days < 0) {
    return { text: "Frist verstrichen", tone: "bad" };
  }
  if (days <= NOTICE_SOON_DAYS) {
    const text = days === 0 ? "heute" : days === 1 ? "noch 1 Tag" : `noch ${days} Tage`;
    return { text, tone: days <= 30 ? "bad" : "todo" };
  }
  return { text: `in ${Math.round(days / 30)} Monaten`, tone: "ok" };
}

/** Anteil in Prozent, auf ganze Zahlen gerundet und auf 0 bis 100 begrenzt. */
export function share(part: number, whole: number): number {
  if (whole <= 0) {
    return part > 0 ? 100 : 0;
  }
  return Math.max(0, Math.min(100, Math.round((part / whole) * 100)));
}

/** Brutto aus Netto und Steuersatz (Hundertstel Prozent), kaufmännisch gerundet wie auf dem Server. */
export function grossCents(netCents: number, taxRateBp: number): number {
  return Math.floor((netCents * (10_000 + taxRateBp) + 5_000) / 10_000);
}

/** Steuersatz als Text, z. B. „19 %“ oder „8,1 %“. */
export function formatRate(taxRateBp: number): string {
  return `${(taxRateBp / 100).toLocaleString("de-DE", { maximumFractionDigits: 2 })} %`;
}

/** Steuersatz aus einer Eingabe wie „19“ oder „8,1“ in Hundertstel Prozent; null, wenn unlesbar. */
export function parseRate(text: string): number | null {
  const clean = text.replace(/[\s%]/g, "");
  if (!/^\d{1,3}(,\d{1,2})?$/.test(clean)) {
    return null;
  }
  const [whole = "0", fraction = ""] = clean.split(",");
  const rate = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return rate <= 10_000 ? rate : null;
}

// Das zuletzt gewählte Geschäftsjahr gilt für alle Budget-Seiten, bis die Werkbank neu lädt.
let chosenYear: number | null = null;

export function rememberedYear(): number | null {
  return chosenYear;
}

export function rememberYear(year: number): void {
  chosenYear = year;
}

export type InvoiceStatus = "zu_pruefen" | "gebucht";

/** Eine Position einer Rechnung: ein Betrag für genau einen Budgetposten. */
export interface InvoiceLineUpdate {
  item_id: number;
  net_cents: number;
  tax_rate_bp: number;
  /** null: Brutto aus Netto und Steuersatz rechnen; sonst das Brutto laut Rechnung. */
  gross_cents: number | null;
  description: string;
  is_project: boolean;
  is_yearly: boolean;
  /** Schließt den Budgetposten für das Geschäftsjahr der Rechnung ab, sobald sie gebucht ist. */
  closes_item: boolean;
}

export interface InvoiceLine extends Omit<InvoiceLineUpdate, "gross_cents"> {
  id: number;
  gross_cents: number;
  /** Feste Nummer des Budgetpostens. */
  item_number: string;
  item_name: string;
  account_number: string;
  account_name: string;
  /** Vertrag des Budgetpostens, wie er jetzt zugeordnet ist. */
  contract_id: number | null;
  contract_title: string | null;
}

export interface InvoiceUpdate {
  invoicer_id: number;
  /** Externe Nummer vom Beleg, freiwillig */
  number: string;
  /** Interne Nummer der Buchhaltung, Pflicht */
  internal_number: string;
  invoice_date: string;
  lines: InvoiceLineUpdate[];
  /** Rechnungsbetrag laut Beleg (brutto); angegeben muss er der Summe der Positionen entsprechen. */
  total_gross_cents: number | null;
}

export interface Invoice {
  id: number;
  invoicer_id: number;
  invoicer_name: string;
  number: string;
  internal_number: string;
  invoice_date: string;
  /** Summen der Positionen. */
  net_cents: number;
  gross_cents: number;
  lines: InvoiceLine[];
  status: InvoiceStatus;
  created_by_name: string | null;
  created_by_oid?: string | null;
  booked_by_oid?: string | null;
  /** Zeitpunkt des Eintragens */
  created_at: string;
  booked_by_name: string | null;
  booked_at: string | null;
  /** PDF-Beleg: Dateiname und Größe in Bytes; null: kein Beleg. */
  doc_name: string | null;
  doc_size: number | null;
}

/** So heißt die Rechnung überall: interne Nummer, bei älteren ohne sie die externe. */
export function invoiceLabel(entry: Pick<Invoice, "number" | "internal_number">): string {
  return entry.internal_number || entry.number;
}

export interface InvoiceNumberCheck {
  internal_problem: string | null;
  /** Passende Schreibweise der internen Nummer zum Übernehmen */
  internal_suggestion: string | null;
  external_problem: string | null;
  /** Ohne externe Nummer: Hinweis auf eine vielleicht doppelte Rechnung */
  similar: string | null;
}

/** Prüft die Nummern beim Tippen; der Server speichert dabei nichts. */
export function checkInvoiceNumbers(body: {
  invoice_id: number | null;
  internal_number: string;
  number: string;
  invoicer_id: number | null;
  invoice_date: string | null;
  gross_cents: number | null;
}): Promise<InvoiceNumberCheck> {
  return postJson<InvoiceNumberCheck>("/api/budget/invoices/check", body, { quiet: true });
}

export const INVOICE_LINES_MAX = 50;

/** Zeitpunkt des Eintragens oder Buchens, z. B. 18.02.2026, 10:05 */
export function formatEntered(value: string): string {
  return new Date(value).toLocaleString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Beträge eines Budgetpostens im Geschäftsjahr; „noch frei“ rechnet `freeCents`. */
export interface ItemAmounts {
  /** null: ohne Plan */
  expected_cents: number | null;
  actual_cents: number;
  pending_cents: number;
}

/** „Noch frei“: Plan minus gebuchte und zu prüfende Rechnungen; null ohne Plan. */
export function freeCents(amounts: ItemAmounts): number | null {
  return amounts.expected_cents === null
    ? null
    : amounts.expected_cents - amounts.actual_cents - amounts.pending_cents;
}

export interface InvoiceList {
  year: number;
  year_name: string;
  years: { year: number; name: string }[];
  entries: Invoice[];
  /** Beträge der Budgetposten dieser Rechnungen im Geschäftsjahr */
  items: (ItemAmounts & { item_id: number })[];
}

export interface PartnerDetail {
  partner: Partner;
  contracts: Contract[];
  invoices: Invoice[];
  invoice_total: number;
  /** Budgetposten, deren Partner die Firma ist. */
  items?: Item[];
}

export const STATUS_LABELS: Record<InvoiceStatus, string> = {
  zu_pruefen: "zu prüfen",
  gebucht: "gebucht",
};

export function fetchInvoices(year: number | null): Promise<InvoiceList> {
  return getJson<InvoiceList>(
    year === null ? "/api/budget/invoices" : `/api/budget/invoices?year=${year}`,
  );
}

/** Vorschlag für eine Position: ein Budgetposten mit seinem offenen Rest im Geschäftsjahr. */
export interface InvoiceSuggestionLine {
  item_id: number;
  item_number: string;
  item_name: string;
  account_number: string;
  account_name: string;
  /** Offener Rest (erwartet minus schon erfasst), netto, mit Steuersatz und Brutto */
  net_cents: number;
  tax_rate_bp: number;
  gross_cents: number;
  expected_net_cents: number;
  invoiced_net_cents: number;
  description: string;
  closes_item: boolean;
  contract_title: string | null;
  partner_id: number | null;
  partner_name: string | null;
}

export interface InvoiceSuggestion {
  year: number;
  year_name: string;
  /** Gemeinsamer Partner als Rechnungssteller; null bei verschiedenen Partnern */
  invoicer_id: number | null;
  invoicer_name: string | null;
  lines: InvoiceSuggestionLine[];
  notes: string[];
}

/** Vorschlag für eine neue Rechnung aus Budgetposten; der Server speichert dabei nichts. */
export function fetchInvoiceSuggestion(
  itemIds: readonly number[],
  year: number | null,
): Promise<InvoiceSuggestion> {
  const query = new URLSearchParams(itemIds.map((id) => ["items", String(id)]));
  if (year !== null) {
    query.set("year", String(year));
  }
  return getJson<InvoiceSuggestion>(`/api/budget/invoices/suggestion?${query.toString()}`);
}

/** Eine Zeile der Schnellerfassung: ein Budgetposten, eine eigene Rechnung (Betrag brutto). */
export interface QuickInvoiceRow {
  item_id: number;
  internal_number: string;
  number: string;
  invoice_date: string;
  gross_cents: number;
}

export interface QuickInvoiceResult {
  /** Stelle der Zeile in der Anfrage, ab 0 */
  index: number;
  item_id: number;
  item_number: string;
  /** Warum die Zeile nicht erfasst wird; null: geht */
  problem: string | null;
  notes: string[];
  /** Nach dem Erfassen: die neue Rechnung */
  invoice_id: number | null;
}

export interface QuickInvoiceOutcome {
  rows: QuickInvoiceResult[];
  /** Vorschau: so viele werden erfasst; danach: so viele wurden erfasst */
  ready: number;
  /** Status der neuen Rechnungen (Budgetverwalter: gebucht) */
  status: "zu_pruefen" | "gebucht";
}

/** Vorschau der Schnellerfassung; der Server speichert dabei nichts. */
export function previewQuickInvoices(rows: QuickInvoiceRow[]): Promise<QuickInvoiceOutcome> {
  return postJson<QuickInvoiceOutcome>("/api/budget/invoices/batch/preview", { rows });
}

/** Schnellerfassung: je Zeile eine Rechnung; Zeilen mit Problem werden übersprungen. */
export function createQuickInvoices(rows: QuickInvoiceRow[]): Promise<QuickInvoiceOutcome> {
  return postJson<QuickInvoiceOutcome>("/api/budget/invoices/batch", { rows });
}

export function createInvoice(update: InvoiceUpdate): Promise<Invoice> {
  return postJson<Invoice>("/api/budget/invoices", update);
}

export function updateInvoice(id: number, update: InvoiceUpdate): Promise<Invoice> {
  return putJson<Invoice>(`/api/budget/invoices/${id}`, update);
}

export function bookInvoice(id: number): Promise<Invoice> {
  return postJson<Invoice>(`/api/budget/invoices/${id}/book`);
}

export function deleteInvoice(id: number): Promise<{ deleted: boolean }> {
  return deleteJson<{ deleted: boolean }>(`/api/budget/invoices/${id}`);
}

export function fetchPartnerDetail(id: number): Promise<PartnerDetail> {
  return getJson<PartnerDetail>(`/api/budget/partners/${id}`);
}

export function mergePartner(
  id: number,
  intoId: number,
): Promise<{ partner: Partner; moved_contracts: number; moved_invoices: number }> {
  return postJson(`/api/budget/partners/${id}/merge`, { into_id: intoId });
}

type Deleted = Promise<{ deleted: boolean }>;

export function deleteContract(id: number): Deleted {
  return deleteJson(`/api/budget/contracts/${id}`);
}

export function deleteItem(id: number): Deleted {
  return deleteJson(`/api/budget/items/${id}`);
}

export function deletePartner(id: number): Deleted {
  return deleteJson(`/api/budget/partners/${id}`);
}

export interface PlanYear {
  year: number;
  name: string;
  expected_cents: number;
  actual_cents: number;
}

export interface PlanCell {
  /** null: der Posten läuft in dem Jahr nicht. */
  expected_cents: number | null;
  actual_cents: number;
  status: ItemStatus | null;
}

export interface PlanningRow {
  item: Item;
  /** Je Geschäftsjahr (Schlüssel: Jahr). */
  years: Record<string, PlanCell>;
}

export interface Planning {
  year_label: string;
  current_year: number;
  years: PlanYear[];
  rows: PlanningRow[];
}

/** Fünf Geschäftsjahre ab `start`; ohne Angabe ab dem laufenden. */
export function fetchPlanning(start: number | null): Promise<Planning> {
  return getJson<Planning>(`/api/budget/planning${start === null ? "" : `?start=${start}`}`);
}

/** Adresse der Excel-Datei mit Mehrjahresübersicht und Rechnungspositionen. */
export function exportUrl(start: number | null): string {
  return `/api/budget/export${start === null ? "" : `?start=${start}`}`;
}

/** Laufzeit in Worten: „2026/27“, „2026/27 bis 2028/29“ oder „ab 2026/27, bis auf Weiteres“. */
export function runtimeText(item: Item): string {
  if (item.end_year === item.start_year) {
    return `einmalig ${item.start_year_name}`;
  }
  if (item.end_year_name === null) {
    return `ab ${item.start_year_name}, bis auf Weiteres`;
  }
  return `${item.start_year_name} bis ${item.end_year_name}`;
}

/** Geschäftsjahr eines Tages (JJJJ-MM-TT) bei Beginn im Monat `startMonth`. */
export function fiscalYearOf(day: string, startMonth: number): number | null {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(day);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  return Number(match[2]) >= startMonth ? year : year - 1;
}

/** Höchstgröße eines Belegs in Megabyte (wie auf dem Server). */
export const DOCUMENT_MAX_MB = 15;

export function documentUrl(invoiceId: number): string {
  return `/api/budget/invoices/${invoiceId}/document`;
}

/** Lädt einen PDF-Beleg hoch. Der Inhalt der Anfrage ist die Datei selbst. */
export async function uploadDocument(invoiceId: number, file: File): Promise<Invoice> {
  const response = await fetch(documentUrl(invoiceId), {
    method: "PUT",
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/pdf",
      // Der Dateiname kann Umlaute enthalten; Kopfzeilen vertragen nur ASCII.
      "X-Dateiname": encodeURIComponent(file.name),
    },
    body: file,
  });
  if (!response.ok) {
    // Der Server nennt den Grund als JSON; fehlt er, bleibt es beim allgemeinen Fehlertext.
    const detail = await response
      .json()
      .then((body: unknown) => {
        const value = (body as { detail?: unknown } | null)?.detail;
        return typeof value === "string" ? value : null;
      })
      .catch(() => null);
    throw new ApiError(response.status, false, detail);
  }
  return (await response.json()) as Invoice;
}

export function deleteDocument(invoiceId: number): Promise<Invoice> {
  return deleteJson<Invoice>(documentUrl(invoiceId));
}

/** Dateigröße in Worten, z. B. „340 KB“ oder „1,2 MB“. */
export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toLocaleString("de-DE", { maximumFractionDigits: 1 })} MB`;
}

// --- Tags und Statistik ---

export const TAG_MAX_LENGTH = 30;
export const TAGS_MAX = 10;

export interface TagCount {
  id: number;
  tag: string;
  /** Anzahl der Budgetposten mit diesem Tag. */
  items: number;
}

/** any: einer der Tags reicht; all: alle Tags müssen am Posten stehen. */
export type TagMode = "any" | "all";

export interface StatisticYear {
  year: number;
  name: string;
  expected_cents: number;
  actual_cents: number;
  /** Ist bis zum selben Tag wie heute (im laufenden Jahr gleich dem Ist). */
  actual_to_date_cents: number;
}

export interface StatisticTag {
  tag: string;
  years: StatisticYear[];
}

export interface Statistic {
  year_label: string;
  current_year: number;
  tags: string[];
  mode: TagMode;
  years: StatisticYear[];
  /** Passende Budgetposten mit ihren Summen über den Zeitraum. */
  items: { item: Item; expected_cents: number; actual_cents: number }[];
  /** Dieselben Jahre je einzelnem Tag. */
  per_tag: StatisticTag[];
}

export interface StatisticSummary {
  year_label: string;
  current_year: number;
  year: number;
  year_name: string;
  years: { year: number; name: string }[];
  compare: number | null;
  compare_name: string | null;
  /** Angefangene Monate: 12 bei vergangenen, 0 bei künftigen Jahren. */
  elapsed_months: number;
  expected_cents: number;
  actual_cents: number;
  /** Hochrechnung bis zum Jahresende und ihre Teile */
  pending_cents: number;
  contracts_cents: number;
  projection_cents: number;
  compare_to_date_cents: number | null;
  compare_actual_cents: number | null;
  months: { name: string; actual_cents: number; compare_cents: number | null }[];
  accounts: {
    account: Account;
    expected_cents: number;
    actual_cents: number;
    /** Ist + zu prüfen + offene Vertragszahlungen */
    projection_cents: number;
  }[];
  partners: { id: number; name: string; actual_cents: number }[];
  contracts: {
    yearly_cents: number;
    soon_days: number;
    soon: number;
    next: {
      id: number;
      title: string;
      partner_name: string;
      yearly_cents: number | null;
      notice_deadline: string;
    }[];
  };
  /** Planung und Ist nach Planart. */
  plan: PlanStatus;
}

export interface StatisticCompare {
  year_label: string;
  current_year: number;
  year: number;
  years: { year: number; name: string }[];
  /** Stichtag für „bis heute“; nur im laufenden Jahr. */
  cutoff: string | null;
  accounts: {
    account: Account;
    values: {
      year: number;
      expected_cents: number;
      actual_cents: number;
      actual_to_date_cents: number;
    }[];
  }[];
}

/** Plan, Ist je Monat, Konten, Rechnungssteller und Verträge eines Geschäftsjahrs. */
export function fetchStatisticSummary(
  year: number | null,
  compare: number | null,
): Promise<StatisticSummary> {
  const params = new URLSearchParams();
  if (year !== null) {
    params.set("year", String(year));
  }
  if (compare !== null) {
    params.set("compare", String(compare));
  }
  const query = params.toString();
  return getJson<StatisticSummary>(`/api/budget/statistics/summary${query ? `?${query}` : ""}`);
}

/** Plan und Ist je Konto im gewählten Jahr und den vier davor. */
export function fetchStatisticCompare(year: number | null): Promise<StatisticCompare> {
  return getJson<StatisticCompare>(
    `/api/budget/statistics/compare${year !== null ? `?year=${year}` : ""}`,
  );
}

export interface SavedStatistic {
  id: number;
  name: string;
  tags: string[];
  mode: TagMode;
}

export function fetchTags(): Promise<TagCount[]> {
  return getJson<TagCount[]>("/api/budget/tags");
}

/** Tag in die Liste aufnehmen (nur Budgetverwalter). */
export function createTag(name: string): Promise<TagCount> {
  return postJson<TagCount>("/api/budget/tags", { name });
}

/** Tag umbenennen, auch an allen Budgetposten und gespeicherten Statistiken. */
export function renameTag(id: number, name: string): Promise<TagCount> {
  return putJson<TagCount>(`/api/budget/tags/${id}`, { name });
}

/** Tag aus der Liste und von allen Budgetposten und Statistiken entfernen. */
export function deleteTag(id: number): Deleted {
  return deleteJson<{ deleted: boolean }>(`/api/budget/tags/${id}`);
}

/** Erwartete Kosten und Ist der Posten mit diesen Tags über fünf Geschäftsjahre, ab `start` (sonst Rückblick). */
export function queryStatistic(
  tags: string[],
  mode: TagMode,
  start: number | null,
): Promise<Statistic> {
  return postJson<Statistic>("/api/budget/statistics/query", {
    tags,
    mode,
    ...(start === null ? {} : { start }),
  });
}

export function fetchStatistics(): Promise<SavedStatistic[]> {
  return getJson<SavedStatistic[]>("/api/budget/statistics");
}

export function saveStatistic(
  name: string,
  tags: string[],
  mode: TagMode,
): Promise<SavedStatistic> {
  return postJson<SavedStatistic>("/api/budget/statistics", { name, tags, mode });
}

export function deleteStatistic(id: number): Deleted {
  return deleteJson<{ deleted: boolean }>(`/api/budget/statistics/${id}`);
}

/** Ob ein Budgetposten zum Suchtext passt: Name, Notiz, Konto oder Tag. */
export function itemMatches(item: Item, search: string): boolean {
  const needle = search.trim().toLowerCase();
  if (needle === "") {
    return true;
  }
  return [
    item.number,
    item.name,
    item.note,
    item.account_number,
    item.account_name,
    item.partner_name ?? "",
    ...item.tags,
  ].some((text) => text.toLowerCase().includes(needle));
}

export function hasTag(item: Item, tag: string): boolean {
  return item.tags.some((entry) => entry.toLowerCase() === tag.toLowerCase());
}

/** Runder Höchstwert für die Achse eines Diagramms: 1, 2 oder 5 mal eine Zehnerpotenz. */
export function niceMax(value: number): number {
  if (value <= 0) {
    return 1;
  }
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 5, 10].find((factor) => factor * power >= value) ?? 10;
  return step * power;
}

/** Mehrfachaktion für Budgetposten: Feld setzen, abschließen oder löschen. */
export type ItemBulkField =
  "account_id" | "partner_id" | "project_id" | "active" | "plan_type" | "tag_add" | "tag_remove";

export interface ItemBulk {
  ids: number[];
  action: "setzen" | "abschliessen" | "loeschen";
  field?: ItemBulkField;
  /** ID als Text, „ja“/„nein“ bei Aktiv, Planart, Name bei Tags; leer = kein Projekt */
  value?: string;
  /** Geschäftsjahr fürs Abschließen */
  year?: number;
}

/** Mehrfachaktion für Rechnungen: buchen (nur Budgetverwalter) oder löschen. */
export interface InvoiceBulk {
  ids: number[];
  action: "buchen" | "loeschen";
}

export function previewInvoiceBulk(body: InvoiceBulk): Promise<BulkPreview> {
  return postJson("/api/budget/invoices/bulk/preview", body, { quiet: true });
}

export function applyInvoiceBulk(
  body: InvoiceBulk,
): Promise<{ affected: number; unchanged: number; skipped: number; queued?: boolean }> {
  return postJson("/api/budget/invoices/bulk/apply", body);
}

/** Rechnungen als Excel-Datei (alle des Geschäftsjahrs oder die gewählten), mit Positionen. */
export function exportInvoices(ids: number[] | null, year: number | null): Promise<void> {
  return downloadFile("/api/budget/invoices/export", { ids, year }, "rechnungen.xlsx");
}

export function previewItemBulk(body: ItemBulk): Promise<BulkPreview> {
  return postJson("/api/budget/items/bulk/preview", body, { quiet: true });
}

export function applyItemBulk(
  body: ItemBulk,
): Promise<{ affected: number; unchanged: number; skipped: number; queued?: boolean }> {
  return postJson("/api/budget/items/bulk/apply", body);
}

/** Mehrfachaktion für Verträge: Vertragspartner, Rechnungssteller oder AVV setzen, löschen. */
export interface ContractBulk {
  ids: number[];
  action: "setzen" | "loeschen";
  field?: "partner_id" | "invoicer_id" | "dpa_status";
  /** Partner-ID als Text (Rechnungssteller leer = wie Vertragspartner) oder AVV-Stand */
  value?: string;
}

export function previewContractBulk(body: ContractBulk): Promise<BulkPreview> {
  return postJson("/api/budget/contracts/bulk/preview", body, { quiet: true });
}

export function applyContractBulk(
  body: ContractBulk,
): Promise<{ affected: number; unchanged: number; skipped: number; queued?: boolean }> {
  return postJson("/api/budget/contracts/bulk/apply", body);
}

/** Verträge als Excel-Datei (alle oder die gewählten), mit Soll und Ist im Geschäftsjahr. */
export function exportContracts(ids: number[] | null, year: number | null): Promise<void> {
  return downloadFile("/api/budget/contracts/export", { ids, year }, "vertraege.xlsx");
}

/** Mehrfachaktion für Partner: aktiv/stillgelegt, Rollen setzen, löschen. */
export interface PartnerBulk {
  ids: number[];
  action: "setzen" | "loeschen";
  field?: "active" | "is_contract_partner" | "is_invoicer";
  /** „ja“ oder „nein“ */
  value?: string;
}

export function previewPartnerBulk(body: PartnerBulk): Promise<BulkPreview> {
  return postJson("/api/budget/partners/bulk/preview", body, { quiet: true });
}

export function applyPartnerBulk(
  body: PartnerBulk,
): Promise<{ affected: number; unchanged: number; skipped: number; queued?: boolean }> {
  return postJson("/api/budget/partners/bulk/apply", body);
}

/** Partner als Excel-Datei (alle oder die gewählten). */
export function exportPartners(ids: number[] | null): Promise<void> {
  return downloadFile("/api/budget/partners/export", { ids }, "partner.xlsx");
}

/** Budgetposten als Excel-Datei (alle oder die gewählten), mit Status im Geschäftsjahr. */
export function exportItems(ids: number[] | null, year: number | null): Promise<void> {
  return downloadFile("/api/budget/items/export", { ids, year }, "budgetposten.xlsx");
}

/** Wo ein Partner in IT-Projekten verwendet wird (Ansprechpartner oder Nachweise). */
export interface PartnerUsage {
  projects: { id: number; name: string }[];
  /** Projekte, die du nicht sehen darfst: nur gezählt */
  hidden: number;
  /** Je Ansprechpartner (Schlüssel: seine Nummer): in wie vielen Projekten er steht */
  contacts: Record<string, number>;
}

export function fetchPartnerUsage(partnerId: number): Promise<PartnerUsage> {
  return getJson(`/api/budget/partners/${partnerId}/projects`);
}

/** 100 % in Hundertstel Prozent. */
export const SHARE_FULL = 10_000;

/**
 * Anteile nach Gewichten (wie auf dem Server): zusammen genau 100 %, Reste an die größten
 * Nachkommastellen; ohne Gewicht gleich verteilt.
 */
export function splitShares(weights: Record<number, number>): Record<number, number> {
  const keys = Object.keys(weights)
    .map(Number)
    .sort((left, right) => left - right);
  if (keys.length === 0) return {};
  // Ganzzahlig mit BigInt rechnen: Beträge bis AMOUNT_MAX mal 10000 passen nicht in eine Zahl.
  let used = keys.map((key) => BigInt(Math.max(0, Math.round(weights[key] ?? 0))));
  let total = used.reduce((sum, value) => sum + value, 0n);
  if (total <= 0n) {
    used = keys.map(() => 1n);
    total = BigInt(keys.length);
  }
  const full = BigInt(SHARE_FULL);
  const parts = used.map((weight) => (full * weight) / total);
  let rest = full - parts.reduce((sum, value) => sum + value, 0n);
  const order = keys
    .map((key, index) => ({ index, key, remainder: (full * (used[index] ?? 0n)) % total }))
    .sort((left, right) =>
      left.remainder === right.remainder
        ? left.key - right.key
        : left.remainder > right.remainder
          ? -1
          : 1,
    );
  for (const entry of order) {
    if (rest <= 0n) break;
    parts[entry.index] = (parts[entry.index] ?? 0n) + 1n;
    rest -= 1n;
  }
  return Object.fromEntries(keys.map((key, index) => [key, Number(parts[index] ?? 0n)]));
}

/** Anteil in Hundertstel Prozent als Text, z. B. „75 %“ oder „33,33 %“. */
export function formatShare(bp: number): string {
  return `${(bp / 100).toLocaleString("de-DE", { maximumFractionDigits: 2 })} %`;
}

/** Liest einen Anteil in Prozent („60“, „33,33“, „12,5 %“); null, wenn nicht lesbar. */
export function parseShare(text: string): number | null {
  const clean = text.replace(/[\s%]/g, "");
  if (!/^\d{1,3}(,\d{1,2})?$/.test(clean)) return null;
  const [whole = "0", fraction = ""] = clean.split(",");
  const bp = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return bp <= SHARE_FULL ? bp : null;
}

/** Ein Budgetposten in der Jahresplanung: berechneter Plan, abweichender Plan und Grund. */
export interface PlanLine {
  item_id: number;
  number: string;
  name: string;
  account_id: number;
  account_number: string;
  account_name: string;
  partner_name: string | null;
  /** Fixkosten oder geplant zusätzlich in diesem Jahr */
  kind: "fix" | "geplant";
  runtime: "einmalig" | "mehrjaehrig" | "laufend";
  /** Woraus gerechnet wird: aus dem Vertrag oder dem Betrag am Posten */
  source: "vertrag" | "posten";
  payments: number | null;
  payment_cents: number | null;
  /** Anteil am Vertrag in Hundertstel Prozent, wenn der Vertrag mehrere Posten hat */
  share_bp: number | null;
  contract_id: number | null;
  contract_title: string | null;
  ends_in_year: boolean;
  /** Warum sich der Plan nicht berechnen lässt */
  problem: string | null;
  previous_cents: number | null;
  calc_cents: number;
  hand_cents: number | null;
  reason: string;
  plan_cents: number;
}

export interface AnnualPlan {
  year: number;
  year_name: string;
  year_label: string;
  current_year: number;
  years: { year: number; name: string }[];
  frame_cents: number | null;
  frame_note: string;
  /** Ohne eigenen Eintrag: Name des Jahrs, aus dem der Rahmen kommt */
  frame_from: string | null;
  lines: PlanLine[];
  fix_cents: number;
  fix_calc_cents: number;
  fix_previous_cents: number;
  extra_cents: number;
  hand_count: number;
  problem_count: number;
  buffer_cents: number | null;
}

export function fetchAnnualPlan(year: number | null): Promise<AnnualPlan> {
  return getJson<AnnualPlan>(
    year === null ? "/api/budget/annual-plan" : `/api/budget/annual-plan/${year}`,
  );
}

export function setPlanValue(
  year: number,
  itemId: number,
  planCents: number,
  reason: string,
): Promise<AnnualPlan> {
  return putJson<AnnualPlan>(`/api/budget/annual-plan/${year}/items/${itemId}`, {
    plan_cents: planCents,
    reason,
  });
}

export function resetPlanValue(year: number, itemId: number): Promise<AnnualPlan> {
  return deleteJson<AnnualPlan>(`/api/budget/annual-plan/${year}/items/${itemId}`);
}

/** Adresse der Excel-Datei der Jahresplanung (je Konto und je Posten). */
export function annualPlanExportUrl(year: number): string {
  return `/api/budget/annual-plan/${year}/export`;
}
