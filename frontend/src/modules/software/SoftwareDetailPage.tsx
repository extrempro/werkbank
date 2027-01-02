import { BackLink } from "../../components/BackLink";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { errorText } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import {
  CheckChips,
  ChoiceCards,
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { CopyButton } from "../../components/CopyButton";
import { HeadCard, HeadFacts, HeadFigure, HeadFigures } from "../../components/HeadCard";
import { PersonName } from "../../components/PersonName";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { SearchField } from "../../components/SearchField";
import { SOFTWARE_PATH } from "../../navigation";
import { euroInput, formatEuro, parseEuro } from "../budget/api";
import { ContactsPanel } from "../projects/ProjectContacts";
import { formatDay, type PartnerChoice } from "../projects/api";
import {
  ACQUISITION_LABELS,
  addComponent,
  addQuota,
  BUDGET_LABELS,
  fetchBudgetChoices,
  fetchPartners,
  fetchSoftware,
  KIND_LABELS,
  MODEL_LABELS,
  MODEL_UNITS,
  parseKeywords,
  removeComponent,
  removeQuota,
  setBudget,
  SOFTWARE_TABS,
  softwareEvidenceSource,
  softwareContactsSource,
  softwarePath,
  STATUS_LABELS,
  STATUS_PILLS,
  updateComponent,
  updateQuota,
  updateSoftware,
  quotaUsage,
  type Acquisition,
  type BudgetLink,
  type Component,
  type ContractInfo,
  type ItemInfo,
  type LicenseModel,
  type Quota,
  type Software,
  type SoftwareKind,
  type SoftwareTab,
} from "./api";
import { CostsPanel } from "./CostsPanel";
import { Dialog, KeywordPills, UsageBar } from "./parts";
import { EvidencePanel } from "../projects/ProjectEvidence";
import { LifecycleActions, RetiredBanner } from "./SoftwareLifecycle";
import { SoftwareTicketsTab } from "./SoftwareTicketsTab";
import { SoftwareUsersTab } from "./SoftwareUsersTab";

type Message = FeedbackMessage | null;
type SetMessage = (message: Message) => void;

const INTERVALS: Record<string, string> = {
  monatlich: "monatlich",
  vierteljaehrlich: "vierteljährlich",
  halbjaehrlich: "halbjährlich",
  jaehrlich: "jährlich",
  einmalig: "einmalig",
};

// --- Angaben --------------------------------------------------------------------------------

function DetailsForm({
  software,
  onSaved,
  onCancel,
}: {
  software: Software;
  onSaved: (next: Software) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(software.name);
  const [description, setDescription] = useState(software.description);
  const [kind, setKind] = useState<SoftwareKind>(software.kind);
  const [version, setVersion] = useState(software.version);
  const [status, setStatus] = useState(
    software.status === "ausser_betrieb" ? "betrieb" : software.status,
  );
  const [partnerId, setPartnerId] = useState(software.partner ? String(software.partner.id) : "");
  const [keywords, setKeywords] = useState(software.keywords.join(", "));
  const [vaultUrl, setVaultUrl] = useState(software.vault_url);
  const [customer, setCustomer] = useState(software.customer_number);
  const [appId, setAppId] = useState(software.entra_app_id);
  const [note, setNote] = useState(software.note);
  const [partners, setPartners] = useState<PartnerChoice[] | null>(null);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchPartners().then(setPartners, () => setPartners([]));
  }, []);

  const all: Problem[] = [];
  if (!name.trim()) {
    all.push({ id: "sw-name", label: "Name", text: "Trag einen Namen ein." });
  }
  if (vaultUrl.trim() && !/^https:\/\/\S+$/.test(vaultUrl.trim())) {
    all.push({ id: "sw-tresor", label: "Passwort-Tresor", text: "Nur eine https-Adresse." });
  }
  if (appId.trim() && !/^[0-9a-fA-F-]{36}$/.test(appId.trim())) {
    all.push({
      id: "sw-app",
      label: "App-ID",
      text: "Die App-ID hat 36 Zeichen, z. B. 00000000-0000-0000-0000-000000000000.",
    });
  }
  const problems = tried ? all : [];

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (all.length > 0) {
      return;
    }
    setBusy(true);
    setError(null);
    updateSoftware(software.id, {
      name: name.trim(),
      description: description.trim(),
      kind,
      version: version.trim(),
      status,
      partner_id: partnerId ? Number(partnerId) : null,
      keywords: parseKeywords(keywords),
      vault_url: vaultUrl.trim(),
      customer_number: customer.trim(),
      note: note.trim(),
      entra_app_id: appId.trim(),
    })
      .then(onSaved)
      .catch((problem: unknown) => {
        setError(errorText(problem, "Die Angaben konnten nicht gespeichert werden."));
        setBusy(false);
      });
  };

  return (
    <form className="detail-body settings-form" onSubmit={onSubmit} noValidate>
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <div className="form-grid">
        <Field label="Name" id="sw-name" required error={problemFor(problems, "sw-name")}>
          {(control) => (
            <input
              {...control}
              type="text"
              maxLength={160}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <Field label="Hersteller oder Anbieter" hint="aus der Partnerliste des IT-Budgets">
          {(control) => (
            <select {...control} value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
              <option value="">{partners === null ? "Wird geladen …" : "– keiner –"}</option>
              {(partners ?? []).map((partner) => (
                <option key={partner.id} value={partner.id}>
                  {partner.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Kurzbeschreibung" hint="freiwillig" wide>
          {(control) => (
            <input
              {...control}
              type="text"
              maxLength={500}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          )}
        </Field>
        <Field label="Art">
          {(control) => (
            <select
              {...control}
              value={kind}
              onChange={(event) => setKind(event.target.value as SoftwareKind)}
            >
              {(Object.keys(KIND_LABELS) as SoftwareKind[]).map((entry) => (
                <option key={entry} value={entry}>
                  {KIND_LABELS[entry]}
                </option>
              ))}
            </select>
          )}
        </Field>
        {software.status !== "ausser_betrieb" && (
          <Field label="Status" info={<InfoTip term="software.status" />}>
            {(control) => (
              <select
                {...control}
                value={status}
                onChange={(event) => setStatus(event.target.value as typeof status)}
              >
                <option value="planung">{STATUS_LABELS.planung}</option>
                <option value="einfuehrung">{STATUS_LABELS.einfuehrung}</option>
                <option value="betrieb">{STATUS_LABELS.betrieb}</option>
              </select>
            )}
          </Field>
        )}
        <Field label="Version" hint="freiwillig">
          {(control) => (
            <input
              {...control}
              type="text"
              maxLength={60}
              value={version}
              onChange={(event) => setVersion(event.target.value)}
            />
          )}
        </Field>
        <Field label="Kundennummer" hint="freiwillig">
          {(control) => (
            <input
              {...control}
              type="text"
              maxLength={60}
              value={customer}
              onChange={(event) => setCustomer(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Stichwörter für Tickets"
          info={<InfoTip term="software.stichwoerter" />}
          hint="durch Komma getrennt; der Name zählt immer"
          wide
        >
          {(control) => (
            <input
              {...control}
              type="text"
              value={keywords}
              onChange={(event) => setKeywords(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Lizenzschlüssel im Passwort-Tresor"
          id="sw-tresor"
          hint="Adresse des Eintrags (https); den Schlüssel selbst trägst du hier nicht ein"
          error={problemFor(problems, "sw-tresor")}
          wide
        >
          {(control) => (
            <input
              {...control}
              type="url"
              maxLength={300}
              value={vaultUrl}
              onChange={(event) => setVaultUrl(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="App-ID der Unternehmens-App in Entra"
          id="sw-app"
          info={<InfoTip term="software.app-id" />}
          hint="freiwillig, für die SSO-Zertifikate"
          error={problemFor(problems, "sw-app")}
          wide
        >
          {(control) => (
            <input
              {...control}
              type="text"
              maxLength={36}
              value={appId}
              onChange={(event) => setAppId(event.target.value)}
            />
          )}
        </Field>
        <Field label="Notiz" hint="freiwillig" wide>
          {(control) => (
            <textarea
              {...control}
              rows={3}
              maxLength={1000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </Field>
      </div>
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      <div className="form-actions">
        <button type="submit" className="button button-primary" disabled={busy}>
          Änderungen speichern
        </button>
        <button type="button" className="button button-secondary" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

function DetailsPanel({
  software,
  onChange,
  setMessage,
}: {
  software: Software;
  onChange: (next: Software) => void;
  setMessage: SetMessage;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <section className="panel project-full" aria-labelledby="sw-angaben">
      <div className="panel-head">
        <h2 id="sw-angaben">Angaben</h2>
        {software.can_manage && !editing && (
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setEditing(true)}
          >
            Bearbeiten
          </button>
        )}
      </div>
      {editing ? (
        <DetailsForm
          software={software}
          onCancel={() => setEditing(false)}
          onSaved={(next) => {
            onChange(next);
            setEditing(false);
            setMessage({ kind: "status", text: "Die Angaben sind gespeichert." });
          }}
        />
      ) : (
        <div className="detail-body">
          <dl className="facts">
            <div>
              <dt>Stichwörter für Tickets</dt>
              <dd>
                <KeywordPills words={software.keywords} />
              </dd>
            </div>
            <div>
              <dt>Lizenzschlüssel</dt>
              <dd>
                {software.vault_url ? (
                  <a href={software.vault_url} target="_blank" rel="noopener noreferrer">
                    Eintrag im Passwort-Tresor öffnen
                    <span className="visually-hidden"> (neues Fenster)</span>
                  </a>
                ) : (
                  "–"
                )}
              </dd>
            </div>
            {software.entra_app_id && (
              <div>
                <dt>App-ID in Entra</dt>
                <dd className="mono">{software.entra_app_id}</dd>
              </div>
            )}
          </dl>
        </div>
      )}
    </section>
  );
}

// --- Kontingente ----------------------------------------------------------------------------

function QuotaDialog({
  software,
  quota,
  onClose,
  onSaved,
}: {
  software: Software;
  quota: Quota | null;
  onClose: () => void;
  onSaved: (next: Software) => void;
}) {
  const [name, setName] = useState(quota?.name ?? "");
  const [model, setModel] = useState<LicenseModel>(quota?.model ?? "person");
  const [acquisition, setAcquisition] = useState<Acquisition>(quota?.acquisition ?? "abo");
  const [quantity, setQuantity] = useState(
    quota?.quantity === null || !quota ? "" : String(quota.quantity),
  );
  const [price, setPrice] = useState(euroInput(quota?.price_cents ?? null));
  const [validUntil, setValidUntil] = useState(quota?.valid_until ?? "");
  const [note, setNote] = useState(quota?.note ?? "");
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const all: Problem[] = [];
  if (!name.trim()) {
    all.push({ id: "kont-name", label: "Name", text: "Trag einen Namen ein." });
  }
  if (quantity.trim() && !/^\d{1,8}$/.test(quantity.trim())) {
    all.push({ id: "kont-menge", label: "Menge", text: "Nur eine ganze Zahl." });
  }
  if (price.trim() && parseEuro(price) === null) {
    all.push({ id: "kont-preis", label: "Preis", text: "Zum Beispiel 118,00." });
  }
  const problems = tried ? all : [];

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (all.length > 0) {
      return;
    }
    setBusy(true);
    setError(null);
    const body = {
      name: name.trim(),
      model,
      acquisition,
      quantity: quantity.trim() ? Number(quantity) : null,
      price_cents: price.trim() ? parseEuro(price) : null,
      valid_until: validUntil || null,
      note: note.trim(),
    };
    (quota ? updateQuota(software.id, quota.id, body) : addQuota(software.id, body))
      .then(onSaved)
      .catch((problem: unknown) => {
        setError(errorText(problem, "Das Kontingent konnte nicht gespeichert werden."));
        setBusy(false);
      });
  };

  const unit = MODEL_UNITS[model];
  return (
    <Dialog
      id="kontingent-titel"
      title={
        software.is_package
          ? quota
            ? "Kontingent bearbeiten"
            : "Kontingent hinzufügen"
          : "Lizenz bearbeiten"
      }
      onClose={onClose}
    >
      <form className="feedback-body settings-form" onSubmit={onSubmit} noValidate>
        <RequiredNote />
        <ErrorSummary problems={problems} />
        <div className="form-grid">
          {software.is_package && (
            <Field
              label="Name"
              id="kont-name"
              required
              error={problemFor(problems, "kont-name")}
              wide
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  maxLength={120}
                  placeholder="z. B. Alle Apps"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              )}
            </Field>
          )}
          <Field label="Lizenzmodell" info={<InfoTip term="software.lizenzmodell" />}>
            {(control) => (
              <select
                {...control}
                value={model}
                onChange={(event) => setModel(event.target.value as LicenseModel)}
              >
                {(Object.keys(MODEL_LABELS) as LicenseModel[]).map((entry) => (
                  <option key={entry} value={entry}>
                    {MODEL_LABELS[entry]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Bezugsart">
            {(control) => (
              <select
                {...control}
                value={acquisition}
                onChange={(event) => setAcquisition(event.target.value as Acquisition)}
              >
                {(Object.keys(ACQUISITION_LABELS) as Acquisition[]).map((entry) => (
                  <option key={entry} value={entry}>
                    {ACQUISITION_LABELS[entry]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field
            label={unit ? `Menge (${unit})` : "Menge"}
            id="kont-menge"
            hint="leer: ohne feste Menge"
            error={problemFor(problems, "kont-menge")}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="numeric"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
              />
            )}
          </Field>
          <Field
            label="Preis je Lizenz und Jahr (netto)"
            id="kont-preis"
            info={<InfoTip term="software.preis" />}
            hint={
              software.is_package ? "freiwillig" : "freiwillig; leer: aus dem Vertrag gerechnet"
            }
            error={problemFor(problems, "kont-preis")}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                value={price}
                onChange={(event) => setPrice(event.target.value)}
              />
            )}
          </Field>
          {acquisition !== "abo" && (
            <Field
              label={acquisition === "test" ? "Test läuft bis" : "Wartung bzw. Updates bis"}
              hint="freiwillig"
            >
              {(control) => (
                <input
                  {...control}
                  type="date"
                  value={validUntil}
                  onChange={(event) => setValidUntil(event.target.value)}
                />
              )}
            </Field>
          )}
          <Field label="Hinweis" hint="freiwillig, z. B. „Admin-Konten zählen nicht“" wide>
            {(control) => (
              <input
                {...control}
                type="text"
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </Field>
        </div>
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        <div className="confirm-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function quotaFacts(software: Software, quota: Quota) {
  return (
    <dl className="facts">
      <div>
        <dt>Modell</dt>
        <dd>{MODEL_LABELS[quota.model]}</dd>
      </div>
      <div>
        <dt>Bezugsart</dt>
        <dd>
          {ACQUISITION_LABELS[quota.acquisition]}
          {quota.valid_until && ` · bis ${formatDay(quota.valid_until)}`}
        </dd>
      </div>
      <div>
        <dt>{quota.by_number ? "In Benutzung" : "Vergeben"}</dt>
        <dd>
          {quotaUsage(quota)}
          <UsageBar assigned={quota.assigned} quantity={quota.quantity} />
        </dd>
      </div>
      <div>
        <dt>
          Preis je Lizenz und Jahr <InfoTip term="software.preis" />
        </dt>
        <dd>
          {quota.effective_price_cents === null
            ? "–"
            : `${formatEuro(quota.effective_price_cents)} netto`}
          {quota.price_from_contract && <span className="small"> · aus dem Vertrag gerechnet</span>}
        </dd>
      </div>
      {software.budget.contract?.term_end && software.budget.link === "vertrag" && (
        <div>
          <dt>Laufzeit</dt>
          <dd>bis {formatDay(software.budget.contract.term_end)} (aus dem Vertrag)</dd>
        </div>
      )}
      {quota.note && (
        <div>
          <dt>Hinweis</dt>
          <dd>{quota.note}</dd>
        </div>
      )}
    </dl>
  );
}

function LicensePanel({
  software,
  onChange,
  setMessage,
}: {
  software: Software;
  onChange: (next: Software) => void;
  setMessage: SetMessage;
}) {
  const [editing, setEditing] = useState<Quota | "neu" | null>(null);
  const quota = software.quotas[0];

  const close = () => setEditing(null);
  const saved = (next: Software) => {
    onChange(next);
    setEditing(null);
    setMessage({ kind: "status", text: "Das Kontingent ist gespeichert." });
  };

  if (!software.is_package) {
    return (
      <section className="panel" aria-labelledby="sw-lizenz">
        <div className="panel-head">
          <h2 id="sw-lizenz">Lizenz</h2>
          {software.can_manage && quota && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setEditing(quota)}
            >
              Bearbeiten
            </button>
          )}
        </div>
        <div className="detail-body">{quota ? quotaFacts(software, quota) : <p>–</p>}</div>
        {editing && editing !== "neu" && (
          <QuotaDialog software={software} quota={editing} onClose={close} onSaved={saved} />
        )}
      </section>
    );
  }

  return (
    <section className="panel project-wide" aria-labelledby="sw-kontingente">
      <div className="panel-head">
        <h2 id="sw-kontingente">
          Kontingente <InfoTip term="software.kontingent" />
        </h2>
        {software.can_manage && (
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setEditing("neu")}
          >
            Kontingent hinzufügen
          </button>
        )}
      </div>
      {software.quotas.length === 0 ? (
        <p className="detail-body small">Noch kein Kontingent eingetragen.</p>
      ) : (
        <div
          className="table-wrap card-wrap"
          tabIndex={0}
          role="region"
          aria-label="Liste der Kontingente"
        >
          <table className="table-cards">
            <thead>
              <tr>
                <th scope="col">Kontingent</th>
                <th scope="col">Modell</th>
                <th scope="col">Vergeben</th>
                <th scope="col" className="betrag">
                  Preis je Lizenz
                </th>
                {software.can_manage && (
                  <th scope="col">
                    <span className="visually-hidden">Aktionen</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {software.quotas.map((entry) => (
                <tr key={entry.id}>
                  <th scope="row">
                    {entry.name}
                    {entry.note && <span className="small tenant-part">{entry.note}</span>}
                  </th>
                  <td data-label="Modell">
                    {MODEL_LABELS[entry.model]}
                    <span className="small tenant-part">
                      {ACQUISITION_LABELS[entry.acquisition]}
                    </span>
                  </td>
                  <td data-label="Vergeben">
                    {quotaUsage(entry)}
                    {entry.by_number && <span className="small tenant-part">in Benutzung</span>}
                    <UsageBar assigned={entry.assigned} quantity={entry.quantity} />
                  </td>
                  <td data-label="Preis je Lizenz" className="betrag">
                    {entry.effective_price_cents === null
                      ? "–"
                      : formatEuro(entry.effective_price_cents)}
                  </td>
                  {software.can_manage && (
                    <td data-label="Aktionen">
                      <div className="row-actions">
                        <button
                          type="button"
                          className="button button-secondary"
                          onClick={() => setEditing(entry)}
                        >
                          Bearbeiten
                        </button>
                        <ConfirmButton
                          className="button button-secondary"
                          confirm={{
                            title: `Kontingent „${entry.name}“ entfernen?`,
                            text:
                              entry.assigned > 0 && !entry.by_number
                                ? `Die Nutzerliste mit ${entry.assigned} Personen wird mit entfernt. Entra-Gruppen bleiben an der Software, aber ohne Kontingent.`
                                : "Entra-Gruppen bleiben an der Software, aber ohne Kontingent.",
                            action: "Entfernen",
                            danger: entry.assigned > 0 && !entry.by_number,
                          }}
                          onConfirm={() =>
                            removeQuota(software.id, entry.id).then(
                              (next) => {
                                onChange(next);
                                setMessage({
                                  kind: "status",
                                  text: "Das Kontingent ist entfernt.",
                                });
                              },
                              (problem: unknown) =>
                                setMessage({
                                  kind: "alert",
                                  text: errorText(problem, "Konnte nicht entfernt werden."),
                                }),
                            )
                          }
                        >
                          Entfernen
                        </ConfirmButton>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <QuotaDialog
          software={software}
          quota={editing === "neu" ? null : editing}
          onClose={close}
          onSaved={saved}
        />
      )}
    </section>
  );
}

// --- IT-Budget ------------------------------------------------------------------------------

function contractLine(contract: ContractInfo): string {
  return [
    contract.partner_name,
    contract.term_end ? `bis ${formatDay(contract.term_end)}` : "unbefristet",
    contract.yearly_net_cents !== null
      ? `${formatEuro(contract.yearly_net_cents)} netto im Jahr`
      : "einmalig",
  ]
    .filter(Boolean)
    .join(" · ");
}

function itemLine(item: ItemInfo): string {
  return `${item.number} · ${formatEuro(item.net_cents)} netto im Jahr`;
}

function BudgetDialog({
  software,
  onClose,
  onSaved,
}: {
  software: Software;
  onClose: () => void;
  onSaved: (next: Software) => void;
}) {
  const [link, setLink] = useState<BudgetLink>(software.budget.link ?? "vertrag");
  const [query, setQuery] = useState("");
  const [choices, setChoices] = useState<{ contracts: ContractInfo[]; items: ItemInfo[] } | null>(
    null,
  );
  const [contractId, setContractId] = useState<number | null>(software.budget.contract?.id ?? null);
  const [itemId, setItemId] = useState<number | null>(software.budget.item?.id ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      fetchBudgetChoices(query.trim()).then(
        (result) => active && setChoices(result),
        (problem: unknown) =>
          active && setError(errorText(problem, "Die Auswahl konnte nicht geladen werden.")),
      );
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (link === "vertrag" && contractId === null) {
      setError("Bitte wähle einen Vertrag.");
      return;
    }
    if (link === "posten" && itemId === null) {
      setError("Bitte wähle einen Budgetposten.");
      return;
    }
    setBusy(true);
    setError(null);
    setBudget(software.id, {
      link,
      contract_id: link === "vertrag" ? contractId : null,
      budget_item_id: link === "posten" ? itemId : null,
    })
      .then(onSaved)
      .catch((problem: unknown) => {
        setError(errorText(problem, "Die Verknüpfung konnte nicht gespeichert werden."));
        setBusy(false);
      });
  };

  return (
    <Dialog id="budget-titel" title="Mit dem IT-Budget verknüpfen" onClose={onClose}>
      <form className="feedback-body settings-form" onSubmit={onSubmit} noValidate>
        <p>
          Woraus bezahlt die IT die Software? Am besten über den Vertrag; gibt es keinen, nimm einen
          Posten im Budget.
        </p>
        <ChoiceCards
          legend="Verknüpfung"
          value={link}
          options={[
            {
              value: "vertrag",
              label: "Vertrag",
              hint: "Laufzeit, Kündigungsfrist, Kosten und Partner kommen aus dem Vertrag.",
            },
            {
              value: "posten",
              label: "Budgetposten (ohne Vertrag)",
              hint: "Für Kauflizenzen und Abos ohne Vertrag.",
            },
            {
              value: "keine",
              label: "Keine Kosten",
              hint: "Kostenlose oder mitgelieferte Software.",
            },
          ]}
          onChange={setLink}
        />
        {link !== "keine" && (
          <>
            <SearchField
              label={link === "vertrag" ? "Vertrag suchen" : "Budgetposten suchen"}
              value={query}
              placeholder={link === "vertrag" ? "Titel, Nummer oder Partner" : "Name oder Nummer"}
              onChange={setQuery}
            />
            <fieldset className="project-pick-list">
              <legend>{link === "vertrag" ? "Verträge" : "Budgetposten"}</legend>
              {choices === null && <Loading />}
              {choices && link === "vertrag" && choices.contracts.length === 0 && (
                <p className="small">Kein Vertrag gefunden.</p>
              )}
              {choices && link === "posten" && choices.items.length === 0 && (
                <p className="small">Kein Budgetposten gefunden.</p>
              )}
              {link === "vertrag" &&
                choices?.contracts.map((entry) => (
                  <label key={entry.id} className="check-label project-pick">
                    <input
                      type="radio"
                      name="vertrag"
                      checked={contractId === entry.id}
                      onChange={() => setContractId(entry.id)}
                    />{" "}
                    <span>
                      <strong>{entry.title}</strong>
                      {entry.number && <span className="small"> {entry.number}</span>}
                      <span className="small tenant-part">{contractLine(entry)}</span>
                    </span>
                  </label>
                ))}
              {link === "posten" &&
                choices?.items.map((entry) => (
                  <label key={entry.id} className="check-label project-pick">
                    <input
                      type="radio"
                      name="posten"
                      checked={itemId === entry.id}
                      onChange={() => setItemId(entry.id)}
                    />{" "}
                    <span>
                      <strong>{entry.name}</strong>
                      <span className="small tenant-part">{itemLine(entry)}</span>
                    </span>
                  </label>
                ))}
            </fieldset>
          </>
        )}
        {link === "vertrag" && (
          <p className="hint-box small">
            Den Partner des Vertrags kannst du danach unter „Ansprechpartner“ mit seinen Kontakten
            eintragen.
          </p>
        )}
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        <div className="confirm-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function BudgetPanel({
  software,
  onChange,
  setMessage,
}: {
  software: Software;
  onChange: (next: Software) => void;
  setMessage: SetMessage;
}) {
  const [editing, setEditing] = useState(false);
  const { link, contract, item } = software.budget;
  return (
    <section className="panel" aria-labelledby="sw-budget">
      <div className="panel-head">
        <h2 id="sw-budget">IT-Budget</h2>
        {software.can_manage && (
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setEditing(true)}
          >
            {link === null ? "Verknüpfen" : "Ändern"}
          </button>
        )}
      </div>
      <div className="detail-body">
        {link === null && (
          <p>
            <span className="pill pill-todo">nicht verknüpft</span>{" "}
            <span className="small">Trag ein, woraus die Software bezahlt wird.</span>
          </p>
        )}
        {link === "keine" && <p>{BUDGET_LABELS.keine}</p>}
        {link === "vertrag" && contract && (
          <dl className="facts">
            <div>
              <dt>Vertrag</dt>
              <dd>
                <strong>{contract.title}</strong>
                {contract.number && <span className="small"> {contract.number}</span>}
              </dd>
            </div>
            <div>
              <dt>Partner</dt>
              <dd>{contract.partner_name}</dd>
            </div>
            <div>
              <dt>Kosten</dt>
              <dd>
                {contract.yearly_net_cents !== null
                  ? `${formatEuro(contract.yearly_net_cents)} netto im Jahr`
                  : "einmalig"}
                <span className="small">
                  {" "}
                  · Zahlung {INTERVALS[contract.interval] ?? contract.interval}
                </span>
              </dd>
            </div>
            <div>
              <dt>Laufzeit</dt>
              <dd>
                {contract.term_end ? `bis ${formatDay(contract.term_end)}` : "unbefristet"}
                {contract.renewal_months
                  ? `, verlängert sich um ${contract.renewal_months} Monate`
                  : ""}
                {contract.cancelled_to && ` · gekündigt zum ${formatDay(contract.cancelled_to)}`}
              </dd>
            </div>
            {contract.notice_deadline && (
              <div>
                <dt>
                  Kündigung bis <InfoTip term="software.kuendigung" />
                </dt>
                <dd>{formatDay(contract.notice_deadline)}</dd>
              </div>
            )}
          </dl>
        )}
        {link === "posten" && item && (
          <dl className="facts">
            <div>
              <dt>Budgetposten</dt>
              <dd>
                <strong>{item.name}</strong> <span className="small">{item.number}</span>
              </dd>
            </div>
            <div>
              <dt>Erwartete Kosten</dt>
              <dd>{formatEuro(item.net_cents)} netto im Jahr</dd>
            </div>
          </dl>
        )}
      </div>
      {editing && (
        <BudgetDialog
          software={software}
          onClose={() => setEditing(false)}
          onSaved={(next) => {
            onChange(next);
            setEditing(false);
            setMessage({
              kind: "status",
              text: "Die Verknüpfung mit dem IT-Budget ist gespeichert.",
            });
          }}
        />
      )}
    </section>
  );
}

// --- Bestandteile ---------------------------------------------------------------------------

function ComponentDialog({
  software,
  component,
  onClose,
  onSaved,
}: {
  software: Software;
  component: Component | null;
  onClose: () => void;
  onSaved: (next: Software) => void;
}) {
  const [name, setName] = useState(component?.name ?? "");
  const [keywords, setKeywords] = useState(component?.keywords.join(", ") ?? "");
  const [quotaIds, setQuotaIds] = useState<number[]>(component?.quota_ids ?? []);
  const [active, setActive] = useState(component?.active ?? true);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const all: Problem[] = name.trim()
    ? []
    : [{ id: "best-name", label: "Name", text: "Trag einen Namen ein." }];
  const problems = tried ? all : [];

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (all.length > 0) {
      return;
    }
    setBusy(true);
    setError(null);
    const body = {
      name: name.trim(),
      keywords: parseKeywords(keywords),
      quota_ids: quotaIds,
      active,
    };
    (component ? updateComponent(software.id, component.id, body) : addComponent(software.id, body))
      .then(onSaved)
      .catch((problem: unknown) => {
        setError(errorText(problem, "Der Bestandteil konnte nicht gespeichert werden."));
        setBusy(false);
      });
  };

  return (
    <Dialog
      id="bestandteil-titel"
      title={component ? "Bestandteil bearbeiten" : "Bestandteil hinzufügen"}
      onClose={onClose}
    >
      <form className="feedback-body settings-form" onSubmit={onSubmit} noValidate>
        <RequiredNote />
        <ErrorSummary problems={problems} />
        <Field label="Name" id="best-name" required error={problemFor(problems, "best-name")}>
          {(control) => (
            <input
              {...control}
              type="text"
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <Field label="Stichwörter für Tickets" hint="durch Komma getrennt; der Name zählt immer">
          {(control) => (
            <input
              {...control}
              type="text"
              value={keywords}
              onChange={(event) => setKeywords(event.target.value)}
            />
          )}
        </Field>
        {software.quotas.length > 0 && (
          <CheckChips
            legend="Enthalten in"
            value={quotaIds}
            options={software.quotas.map((quota) => ({ value: quota.id, label: quota.name }))}
            onChange={setQuotaIds}
          />
        )}
        <label className="check-label">
          <input
            type="checkbox"
            className="check"
            checked={!active}
            onChange={(event) => setActive(!event.target.checked)}
          />{" "}
          Wird nicht mehr genutzt (nicht mehr vorschlagen und nicht mehr wählbar)
        </label>
        <p className="small">
          Ein Bestandteil hat keinen eigenen Vertrag und keine eigenen Lizenzen. Braucht ein
          Programm das, leg es als eigene Software an.
        </p>
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        <div className="confirm-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function ComponentsPanel({
  software,
  onChange,
  setMessage,
}: {
  software: Software;
  onChange: (next: Software) => void;
  setMessage: SetMessage;
}) {
  const [editing, setEditing] = useState<Component | "neu" | null>(null);
  const quotaName = new Map(software.quotas.map((quota) => [quota.id, quota.name]));
  return (
    <section className="panel project-full" aria-labelledby="sw-bestandteile">
      <div className="panel-head">
        <h2 id="sw-bestandteile">
          Bestandteile <InfoTip term="software.bestandteil" />
        </h2>
        {software.can_manage && (
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setEditing("neu")}
          >
            Bestandteil hinzufügen
          </button>
        )}
      </div>
      <p className="detail-body small">
        Einzelne Programme im Paket. Sie sind in Tickets und Doku wählbar; Lizenzen und Vertrag
        hängen am Paket.
      </p>
      {software.components.length === 0 ? (
        <p className="detail-body small">Noch kein Bestandteil eingetragen.</p>
      ) : (
        <div
          className="table-wrap card-wrap"
          tabIndex={0}
          role="region"
          aria-label="Liste der Bestandteile"
        >
          <table className="table-cards">
            <thead>
              <tr>
                <th scope="col">Bestandteil</th>
                <th scope="col">Stichwörter für Tickets</th>
                <th scope="col">Enthalten in</th>
                <th scope="col">Tickets</th>
                {software.can_manage && (
                  <th scope="col">
                    <span className="visually-hidden">Aktionen</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {software.components.map((entry) => (
                <tr key={entry.id} className={entry.active ? undefined : "row-muted"}>
                  <th scope="row">
                    {entry.name}{" "}
                    {!entry.active && <span className="pill pill-neutral">nicht mehr genutzt</span>}
                  </th>
                  <td data-label="Stichwörter">
                    <KeywordPills words={entry.keywords} />
                  </td>
                  <td data-label="Enthalten in">
                    {entry.quota_ids.length === 0
                      ? "–"
                      : entry.quota_ids.map((id) => quotaName.get(id) ?? "").join(", ")}
                  </td>
                  <td data-label="Tickets">{entry.tickets}</td>
                  {software.can_manage && (
                    <td data-label="Aktionen">
                      <div className="row-actions">
                        <button
                          type="button"
                          className="button button-secondary"
                          onClick={() => setEditing(entry)}
                        >
                          Bearbeiten
                        </button>
                        <ConfirmButton
                          className="button button-secondary"
                          confirm={{
                            title: `Bestandteil „${entry.name}“ entfernen?`,
                            text: "Seine Tickets und Doku-Verweise hängen danach am Paket.",
                            action: "Entfernen",
                          }}
                          onConfirm={() =>
                            removeComponent(software.id, entry.id).then(
                              (next) => {
                                onChange(next);
                                setMessage({
                                  kind: "status",
                                  text: "Der Bestandteil ist entfernt.",
                                });
                              },
                              (problem: unknown) =>
                                setMessage({
                                  kind: "alert",
                                  text: errorText(problem, "Konnte nicht entfernt werden."),
                                }),
                            )
                          }
                        >
                          Entfernen
                        </ConfirmButton>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <ComponentDialog
          software={software}
          component={editing === "neu" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(next) => {
            onChange(next);
            setEditing(null);
            setMessage({ kind: "status", text: "Der Bestandteil ist gespeichert." });
          }}
        />
      )}
    </section>
  );
}

// --- Seite ----------------------------------------------------------------------------------

function OverviewTab({
  software,
  onChange,
  setMessage,
}: {
  software: Software;
  onChange: (next: Software) => void;
  setMessage: SetMessage;
}) {
  return (
    <div className="project-grid">
      <LicensePanel software={software} onChange={onChange} setMessage={setMessage} />
      <BudgetPanel software={software} onChange={onChange} setMessage={setMessage} />
      <CostsPanel software={software} />
      {software.is_package && (
        <ComponentsPanel software={software} onChange={onChange} setMessage={setMessage} />
      )}
      <ContactsPanel
        source={softwareContactsSource(software.id)}
        contacts={software.contacts}
        canEdit={software.can_manage}
        onChanged={(contacts) => onChange({ ...software, contacts })}
        headingId="sw-ansprechpartner"
      />
      <DetailsPanel software={software} onChange={onChange} setMessage={setMessage} />
    </div>
  );
}

/** Kopf als Karte; steht über allen Reitern */
function SoftwareHead({ software, actions }: { software: Software; actions: ReactNode }) {
  const responsible = software.contacts.filter((contact) => contact.role === "verantwortlich");
  const { quotas } = software;
  const [quota] = quotas;
  // Mehrere Kontingente lassen sich nur zusammenzählen, wenn jedes Personen und eine Menge hat
  const sum = quotas.every((entry) => !entry.by_number && entry.quantity !== null)
    ? `${quotas.reduce((all, entry) => all + entry.assigned, 0)} von ${quotas.reduce((all, entry) => all + (entry.quantity ?? 0), 0)}`
    : `${quotas.length} Kontingente`;
  return (
    <HeadCard
      icon="software"
      title={<h1>{software.name}</h1>}
      sub={
        <>
          {software.is_package ? "Software-Paket" : "Software"}{" "}
          <span className={STATUS_PILLS[software.status]}>{STATUS_LABELS[software.status]}</span>
        </>
      }
      more={software.description && <p className="small budget-muted">{software.description}</p>}
      actions={software.can_manage && actions}
    >
      <HeadFigures>
        <HeadFigure label={quota?.by_number ? "In Benutzung" : "Vergeben"}>
          {!quota ? "kein Kontingent" : quotas.length > 1 ? sum : quotaUsage(quota)}
        </HeadFigure>
        <HeadFigure label="Bezahlt aus">
          {software.budget.contract?.title ??
            software.budget.item?.name ??
            (software.budget.link ? "keinem Budget" : "nicht verknüpft")}
        </HeadFigure>
      </HeadFigures>
      <HeadFacts
        owner={
          responsible.length > 0 ? (
            responsible.map((contact) => (
              <PersonName key={contact.id} name={contact.name} oid={contact.oid} />
            ))
          ) : (
            <span className="pill pill-todo">fehlt</span>
          )
        }
        facts={[
          { label: "Art", value: KIND_LABELS[software.kind] },
          software.version ? { label: "Version", value: software.version } : null,
          software.partner ? { label: "Anbieter", value: software.partner.name } : null,
          software.customer_number
            ? {
                label: "Kundennummer",
                value: (
                  <>
                    <span className="mono">{software.customer_number}</span>
                    <CopyButton value={software.customer_number} label="Kundennummer kopieren" />
                  </>
                ),
              }
            : null,
        ]}
        note={software.note}
      />
    </HeadCard>
  );
}

/** IT-Bestand › Software › eine Software: Übersicht mit Lizenzen, IT-Budget und Kontakten. */
export function SoftwareDetailPage({
  softwareId,
  tab,
}: {
  softwareId: number;
  tab: SoftwareTab;
  roles: readonly string[];
}) {
  const [software, setSoftware] = useState<Software | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [message, setMessage] = useState<Message>(null);

  const [round, setRound] = useState(0);
  const evidenceSource = useMemo(() => softwareEvidenceSource(softwareId), [softwareId]);

  useEffect(() => {
    let active = true;
    fetchSoftware(softwareId).then(
      (result) => active && setSoftware(result),
      (error: unknown) =>
        active && setFailed(errorText(error, "Die Software konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [softwareId, round]);

  return (
    <div className="page page-wide">
      <BackLink toOrigin to={SOFTWARE_PATH}>
        Alle Software
      </BackLink>
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {!failed && !software && <Loading page />}
      {software && (
        <>
          <SoftwareHead
            software={software}
            actions={
              <LifecycleActions
                software={software}
                onChange={setSoftware}
                setMessage={setMessage}
              />
            }
          />
          <RetiredBanner software={software} onChange={setSoftware} setMessage={setMessage} />
          <nav className="project-tabs" aria-label="Bereiche der Software">
            {SOFTWARE_TABS.map((entry) => (
              <Link
                key={entry.id}
                to={softwarePath(software.id, entry.id)}
                className={entry.id === tab ? "project-tab project-tab-on" : "project-tab"}
                aria-current={entry.id === tab ? "page" : undefined}
              >
                {entry.label}
              </Link>
            ))}
          </nav>
          {tab === "uebersicht" && (
            <OverviewTab software={software} onChange={setSoftware} setMessage={setMessage} />
          )}
          {tab === "nutzer" && (
            <SoftwareUsersTab
              software={software}
              onReload={() => setRound((value) => value + 1)}
              setMessage={setMessage}
            />
          )}
          {tab === "tickets" && <SoftwareTicketsTab software={software} />}
          {tab === "nachweise" && (
            <EvidencePanel
              key={software.id}
              source={evidenceSource}
              canEdit={software.can_manage}
              helpTerm="software.nachweise"
            />
          )}
          <Feedback message={message} onClose={() => setMessage(null)} />
        </>
      )}
    </div>
  );
}
