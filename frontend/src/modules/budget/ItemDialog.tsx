import { useState } from "react";
import { errorText } from "../../api";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  Segmented,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { ListChoice } from "../../components/ListChoice";
import { BUDGET_SETTINGS_PATH } from "../../navigation";
import { setLeaveGuard } from "../../router";
import { ListPicker } from "../inventory/LookupPicker";
import type { ProjectChoice } from "../projects/api";
import { AmountFields, amountValue, readAmount, type AmountValue } from "./AmountFields";
import {
  createItem,
  formatEuro,
  PLAN_TYPE_LABELS,
  PLAN_TYPES,
  suggestPlanType,
  TAGS_MAX,
  updateItem,
  type Account,
  type Contract,
  type Item,
  type ItemUpdate,
  type Partner,
  type PlanType,
  type TagCount,
} from "./api";
import { FormStep } from "./shared";

/** Kurze Erklärung je Planart in der Maske. */
const PLAN_TYPE_HINTS: Record<PlanType, string> = {
  fix: "Läuft jedes Jahr wieder, z. B. aus einem Vertrag.",
  geplant: "Im Voraus für das Jahr eingeplant.",
  ungeplant: "Im laufenden Jahr dazugekommen, nicht eingeplant.",
};

function planReason(type: PlanType): string {
  if (type === "fix") return "mit Vertrag oder über mehrere Jahre";
  if (type === "geplant") return "einmalig in einem künftigen Jahr";
  return "einmalig im laufenden Jahr";
}

type Runtime = "einmalig" | "bis" | "offen";

const RUNTIMES: { value: Runtime; label: string }[] = [
  { value: "einmalig", label: "Einmalig" },
  { value: "bis", label: "Mehrere Jahre" },
  { value: "offen", label: "Bis auf Weiteres" },
];

interface FormProps {
  /** null: neuen Budgetposten anlegen. */
  item: Item | null;
  accounts: Account[];
  /** Verträge zur Auswahl; ein Posten hat höchstens einen. */
  contracts: Contract[];
  /** IT-Projekte zur Auswahl; ein Posten gehört höchstens zu einem. */
  projects: ProjectChoice[];
  /** Partner zur Auswahl (Pflicht am Posten). */
  partners: Partner[];
  /** Die Liste der Tags, aus der der Posten wählt. */
  knownTags: TagCount[];
  /** Darf die Liste der Tags pflegen (Budgetverwalter): zeigt den Weg dorthin. */
  canManageTags: boolean;
  /** Wählbare Geschäftsjahre, aufsteigend. */
  years: { year: number; name: string }[];
  /** Vorgabe für den Beginn eines neuen Postens: das gerade gezeigte Geschäftsjahr. */
  defaultYear: number;
  /** Das laufende Geschäftsjahr (für den Vorschlag der Planart). */
  currentYear: number;
  yearLabel: string;
  /** Nach „Anlegen und nächsten eintragen“: welcher Posten eben gespeichert wurde */
  notice?: string | null;
  /** `next`: gleich den nächsten Posten eintragen */
  onSaved: (item: Item, next: boolean) => void;
  onCancel: () => void;
}

/** Maske für einen Budgetposten im Dialog: links was und bei wem, Kosten und Laufzeit, rechts
 *  das Freiwillige (Planart, Vertrag, Projekt, Tags, Notiz). */
export function ItemDialog({
  item,
  accounts,
  contracts,
  projects,
  partners,
  knownTags,
  canManageTags,
  years,
  defaultYear,
  currentYear,
  yearLabel,
  notice = null,
  onSaved,
  onCancel,
}: FormProps) {
  const [accountId, setAccountId] = useState(item ? String(item.account_id) : "");
  const [partnerId, setPartnerId] = useState(item?.partner_id ? String(item.partner_id) : "");
  // Stillgelegte Partner nur, wenn der Posten sie schon hat.
  const partnerChoices = partners.filter((entry) => entry.active || entry.id === item?.partner_id);
  const [name, setName] = useState(item?.name ?? "");
  const [cost, setCost] = useState<AmountValue>(
    item ? amountValue(item.net_cents, item.tax_rate_bp) : amountValue(null),
  );
  const [start, setStart] = useState(String(item?.start_year ?? defaultYear));
  const [runtime, setRuntime] = useState<Runtime>(
    !item || item.end_year === item.start_year
      ? "einmalig"
      : item.end_year === null
        ? "offen"
        : "bis",
  );
  const [end, setEnd] = useState(item?.end_year ? String(item.end_year) : "");
  const [contractId, setContractId] = useState(item?.contract_id ? String(item.contract_id) : "");
  const [projectId, setProjectId] = useState(item?.project_id ? String(item.project_id) : "");
  // Abgeschlossene Projekte stehen nur zur Wahl, wenn der Posten schon dazugehört.
  const projectChoices = projects.filter(
    (entry) => entry.status !== "abgeschlossen" || entry.id === item?.project_id,
  );
  const [note, setNote] = useState(item?.note ?? "");
  const [tags, setTags] = useState<string[]>(item?.tags ?? []);
  const [active, setActive] = useState(item?.active ?? true);
  // Planart: beim neuen Posten folgt sie dem Vorschlag, bis du selbst eine wählst.
  const [planType, setPlanType] = useState<PlanType | null>(item?.plan_type ?? null);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  // Geändert ist die Maske, sobald ihr Inhalt vom Anfang abweicht; dann fragt der Dialog nach.
  const content = JSON.stringify([
    accountId,
    partnerId,
    name,
    cost,
    start,
    runtime,
    end,
    contractId,
    projectId,
    note,
    tags,
    active,
    planType,
  ]);
  const [untouched] = useState(content);
  const choices = accounts.filter((entry) => entry.active || entry.id === item?.account_id);
  const isChosen = (tag: string) => tags.some((entry) => entry.toLowerCase() === tag.toLowerCase());
  const toggleTag = (tag: string) => {
    setTags(
      isChosen(tag)
        ? tags.filter((entry) => entry.toLowerCase() !== tag.toLowerCase())
        : [...tags, tag],
    );
  };

  // Ein Jahr außerhalb der Liste (z. B. ein alter Posten) bleibt wählbar.
  const yearChoices = [...years];
  for (const value of [item?.start_year, item?.end_year]) {
    if (value && !yearChoices.some((entry) => entry.year === value)) {
      yearChoices.push({ year: value, name: String(value) });
    }
  }
  yearChoices.sort((left, right) => left.year - right.year);
  const endChoices = yearChoices.filter((entry) => entry.year > Number(start));
  const yearName = (value: string) =>
    yearChoices.find((entry) => String(entry.year) === value)?.name ?? value;

  // Zusammenfassung in Worten unter Kosten und Laufzeit
  const costRead = readAmount(cost);
  const costCents = "problem" in costRead ? null : costRead.gross_cents;
  let summary: string | null = null;
  if (costCents !== null && cost.amount.trim() !== "") {
    const each = formatEuro(costCents);
    if (runtime === "einmalig") {
      summary = `Plan: ${each} nur für ${yearLabel} ${yearName(start)}.`;
    } else if (runtime === "offen") {
      summary = `Plan: ${each} je ${yearLabel} ab ${yearName(start)}, bis du ein Ende einträgst.`;
    } else if (end && Number(end) > Number(start)) {
      const count = endChoices.filter((entry) => entry.year <= Number(end)).length + 1;
      summary = `Plan: ${each} je ${yearLabel} von ${yearName(start)} bis ${yearName(end)}, zusammen ${formatEuro(costCents * count)}.`;
    }
  }

  const endYear =
    runtime === "einmalig" ? Number(start) : runtime === "bis" && end ? Number(end) : null;
  const suggested = suggestPlanType(
    Number(start),
    runtime === "bis" && !end ? Number(start) + 1 : endYear,
    contractId !== "",
    currentYear,
  );
  const planChosen = planType ?? suggested;
  const planHint =
    planType === null
      ? `Vorschlag der Werkbank: ${PLAN_TYPE_LABELS[suggested]} (${planReason(suggested)}).`
      : PLAN_TYPE_HINTS[planType];

  // Geprüft wird beim Absenden, danach bei jeder Änderung.
  const problems: Problem[] = [];
  if (!name.trim()) {
    problems.push({ id: "posten-name", label: "Bezeichnung", text: "Trag eine Bezeichnung ein." });
  }
  if (!accountId) {
    problems.push({ id: "posten-konto", label: "Konto", text: "Wähle ein Konto." });
  }
  if (!partnerId) {
    problems.push({ id: "posten-partner", label: "Partner", text: "Wähle einen Partner." });
  }
  if ("problem" in costRead) {
    problems.push({
      id: "posten-betrag",
      label: "Erwartete Kosten",
      text: cost.amount.trim() ? costRead.problem : "Trag die erwarteten Kosten ein.",
    });
  }
  if (runtime === "bis" && (!end || Number(end) <= Number(start))) {
    problems.push({
      id: "posten-ende",
      label: `Bis ${yearLabel}`,
      text: `Wähle, bis zu welchem ${yearLabel} der Posten läuft.`,
    });
  }
  if (tags.length > TAGS_MAX) {
    problems.push({
      id: "posten-tags-erste",
      label: "Tags",
      text: `Es sind höchstens ${TAGS_MAX} Tags je Budgetposten möglich.`,
    });
  }
  const shown = tried ? problems : [];

  const save = (next: boolean) => {
    setTried(true);
    if (problems.length > 0 || "problem" in costRead) {
      return;
    }
    const update: ItemUpdate = {
      account_id: Number(accountId),
      partner_id: Number(partnerId),
      name: name.trim(),
      amount_cents: costRead.gross_cents,
      net_cents: costRead.net_cents,
      tax_rate_bp: costRead.tax_rate_bp,
      start_year: Number(start),
      end_year: runtime === "einmalig" ? Number(start) : runtime === "bis" ? Number(end) : null,
      note: note.trim(),
      tags,
      active,
      contract_id: contractId ? Number(contractId) : null,
      project_id: projectId ? Number(projectId) : null,
      plan_type: planChosen,
    };
    setBusy(true);
    setError(null);
    (item ? updateItem(item.id, update) : createItem(update))
      .then((saved) => {
        setLeaveGuard(null);
        onSaved(saved, next);
      })
      .catch((problem: unknown) => {
        setError(errorText(problem, "Der Budgetposten konnte nicht gespeichert werden."));
        setBusy(false);
      });
  };

  return (
    <FormDialog
      title={item ? `${item.name} bearbeiten` : "Posten hinzufügen"}
      sub={item ? `Budgetposten ${item.number}` : "Die Nummer wird beim Speichern vergeben."}
      dirty={content !== untouched}
      busy={busy}
      error={error}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        save(false);
      }}
      actions={
        <>
          <button type="submit" className="button button-primary" disabled={busy}>
            {item ? "Änderungen speichern" : "Posten anlegen"}
          </button>
          {!item && (
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={() => save(true)}
            >
              Anlegen und nächsten eintragen
            </button>
          )}
        </>
      }
    >
      {notice && (
        <p role="status" className="hint-box hint-ok">
          {notice}
        </p>
      )}
      <RequiredNote />
      <ErrorSummary problems={shown} />
      <div className="budget-item-columns">
        <div>
          <FormStep number={1} title="Was und bei wem">
            <Field
              label="Bezeichnung"
              id="posten-name"
              required
              wide
              error={problemFor(shown, "posten-name")}
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  value={name}
                  maxLength={160}
                  onChange={(event) => setName(event.target.value)}
                />
              )}
            </Field>
            <ListChoice
              label="Konto"
              id="posten-konto"
              required
              unit="Konten"
              placeholder="Nummer oder Name des Kontos …"
              options={choices.map((entry) => ({
                id: entry.id,
                label: `${entry.number} ${entry.name}`,
              }))}
              value={accountId}
              onChange={(next) => {
                setAccountId(next);
              }}
              error={problemFor(shown, "posten-konto")}
            />
            <div className="field-wide">
              <ListPicker
                label="Partner"
                id="posten-partner"
                required
                placeholder="Name des Partners …"
                hint="Die Firma, um die es geht."
                options={partnerChoices.map((entry) => ({ id: entry.id, label: entry.name }))}
                value={partnerId}
                onChange={setPartnerId}
                error={problemFor(shown, "posten-partner")}
              />
            </div>
          </FormStep>
          <FormStep number={2} title="Kosten und Laufzeit">
            <AmountFields
              legend="Erwartete Kosten"
              id="posten-betrag"
              value={cost}
              onChange={setCost}
              compact
              hint="Fürs Budget zählt das Brutto."
              error={problemFor(shown, "posten-betrag")}
            />
            <Field label={runtime === "einmalig" ? yearLabel : `Ab ${yearLabel}`}>
              {(control) => (
                <select
                  {...control}
                  value={start}
                  onChange={(event) => setStart(event.target.value)}
                >
                  {yearChoices.map((entry) => (
                    <option key={entry.year} value={entry.year}>
                      {entry.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <div className="form-wide form-field">
              <span className="form-label" id="posten-laufzeit">
                Laufzeit
              </span>
              <div className="segmented" role="group" aria-labelledby="posten-laufzeit">
                {RUNTIMES.map((entry) => (
                  <button
                    key={entry.value}
                    type="button"
                    aria-pressed={runtime === entry.value}
                    onClick={() => {
                      setRuntime(entry.value);
                    }}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
            </div>
            {runtime === "bis" && (
              <Field
                label={`Bis ${yearLabel}`}
                id="posten-ende"
                required
                error={problemFor(shown, "posten-ende")}
              >
                {(control) => (
                  <select {...control} value={end} onChange={(event) => setEnd(event.target.value)}>
                    <option value="">Bitte wählen</option>
                    {endChoices.map((entry) => (
                      <option key={entry.year} value={entry.year}>
                        {entry.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
            {summary && (
              <p className="form-wide form-summary" aria-live="polite">
                {summary}
              </p>
            )}
          </FormStep>
        </div>
        <FormStep number={3} title="Zuordnen" hint="freiwillig">
          <Segmented<PlanType>
            label="Planart"
            info={<InfoTip term="budget.planart" />}
            wide
            id="posten-planart"
            value={planChosen}
            options={PLAN_TYPES.map((value) => ({ value, label: PLAN_TYPE_LABELS[value] }))}
            onChange={setPlanType}
            hint={planHint}
          />
          <ListPicker
            label="Vertrag"
            hint="Leer lassen, wenn kein Vertrag dazugehört."
            placeholder="Bezeichnung oder Partner …"
            options={contracts.map((entry) => ({
              id: entry.id,
              label: entry.title,
              detail: entry.partner_name,
            }))}
            value={contractId}
            onChange={setContractId}
          />
          {projectChoices.length > 0 && (
            <ListChoice
              label="IT-Projekt"
              none="Kein Projekt"
              unit="Projekte"
              placeholder="Name des Projekts …"
              options={projectChoices.map((entry) => ({
                id: entry.id,
                label: entry.name,
                detail: entry.status === "abgeschlossen" ? "abgeschlossen" : undefined,
              }))}
              value={projectId}
              onChange={(next) => {
                setProjectId(next);
              }}
            />
          )}
          <div className="form-wide form-field">
            <span className="form-label" id="posten-tags">
              Tags
            </span>
            {knownTags.length > 0 ? (
              <div className="chips" role="group" aria-labelledby="posten-tags">
                {knownTags.map((entry, index) => (
                  <button
                    key={entry.id}
                    id={index === 0 ? "posten-tags-erste" : undefined}
                    type="button"
                    className="chip budget-tag"
                    aria-pressed={isChosen(entry.tag)}
                    onClick={() => toggleTag(entry.tag)}
                  >
                    {entry.tag}
                  </button>
                ))}
              </div>
            ) : (
              <p className="small budget-muted">
                Es gibt noch keine Tags.{" "}
                {canManageTags
                  ? "Lege sie zuerst an, dann kannst du sie hier wählen."
                  : "Der Budgetverwalter legt sie unter Einstellungen an."}
              </p>
            )}
            {canManageTags && (
              <p className="small">
                <Link to={BUDGET_SETTINGS_PATH}>Tags verwalten unter Einstellungen › Tags</Link>
              </p>
            )}
          </div>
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
          {item && (
            <label className="check-label form-wide">
              <input
                type="checkbox"
                className="check"
                checked={active}
                onChange={(event) => setActive(event.target.checked)}
              />
              Budgetposten ist aktiv
            </label>
          )}
        </FormStep>
      </div>
    </FormDialog>
  );
}
