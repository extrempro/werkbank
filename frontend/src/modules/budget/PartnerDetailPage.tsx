import { BackLink } from "../../components/BackLink";
import { useEffect, useState } from "react";
import { ListChoice } from "../../components/ListChoice";
import { ApiError, errorText } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { BUDGET_CONTRACTS_PATH, BUDGET_PARTNERS_PATH, PROJECTS_PATH } from "../../navigation";
import { navigate } from "../../router";
import {
  contractItemsText,
  BUDGET_EDITOR_ROLES,
  BUDGET_MANAGER_ROLE,
  fetchPartnerDetail,
  fetchPartners,
  fetchPartnerUsage,
  deletePartner,
  formatBudgetDay,
  formatEuro,
  invoiceLabel,
  mergePartner,
  partnerRoles,
  STATUS_LABELS,
  type Partner,
  type PartnerDetail,
  type PartnerUsage,
} from "./api";
import { PartnerContacts } from "./PartnerContacts";
import { PartnerForm } from "./PartnersPage";
import { BudgetHead, DeleteButton, ReadOnlyNote } from "./shared";

interface Props {
  roles: readonly string[];
  partnerId: number;
}

/** IT-Budget › Partner › eine Firma: ihre Verträge, Budgetposten und Rechnungen; zusammenlegen. */
export function PartnerDetailPage({ roles, partnerId }: Props) {
  const canMerge = roles.includes(BUDGET_MANAGER_ROLE);
  // Ansprechpartner sind personenbezogen: nur für Bearbeiter und Verwaltung
  const canEdit = BUDGET_EDITOR_ROLES.some((role) => roles.includes(role));
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [detail, setDetail] = useState<PartnerDetail | null>(null);
  const [others, setOthers] = useState<Partner[]>([]);
  const [state, setState] = useState<"laden" | "fehler" | "fehlt" | "da">("laden");
  const [target, setTarget] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState<PartnerUsage | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([fetchPartnerDetail(partnerId), fetchPartners()])
      .then(([result, partners]) => {
        if (active) {
          setDetail(result);
          setOthers(partners.filter((entry) => entry.id !== partnerId));
          setState("da");
        }
      })
      .catch((problem: unknown) => {
        if (active) {
          const missing = problem instanceof ApiError && problem.status === 404;
          setState(missing ? "fehlt" : "fehler");
        }
      });
    fetchPartnerUsage(partnerId).then(
      (result) => active && Array.isArray(result.projects) && setUsage(result),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [partnerId]);

  const onMerge = () => {
    if (!detail || !target) {
      return;
    }
    setBusy(true);
    setError(null);
    return mergePartner(detail.partner.id, Number(target))
      .then((result) => navigate(`${BUDGET_PARTNERS_PATH}/${result.partner.id}`))
      .catch((problem: unknown) => {
        setError(errorText(problem, "Die Partner konnten nicht zusammengelegt werden."));
        setBusy(false);
      });
  };

  const partner = detail?.partner;
  // Budgetposten der Firma: als Partner des Postens oder mit ihren Verträgen und Rechnungen
  const items = new Map<string, { own: boolean; contracts: number; invoices: number }>();
  for (const item of detail?.items ?? []) {
    const key = `${item.account_number} ${item.account_name} · ${item.name}`;
    items.set(key, { own: true, contracts: 0, invoices: 0 });
  }
  for (const entry of detail?.contracts ?? []) {
    for (const item of entry.items) {
      const key = `${item.account_number} ${item.account_name} · ${item.name}`;
      const row = items.get(key) ?? { own: false, contracts: 0, invoices: 0 };
      items.set(key, { ...row, contracts: row.contracts + 1 });
    }
  }
  for (const entry of detail?.invoices ?? []) {
    // Je Rechnung zählt ein Budgetposten einmal, auch mit mehreren Positionen.
    const keys = new Set(
      entry.lines.map((line) => `${line.account_number} ${line.account_name} · ${line.item_name}`),
    );
    for (const key of keys) {
      const row = items.get(key) ?? { own: false, contracts: 0, invoices: 0 };
      items.set(key, { ...row, invoices: row.invoices + 1 });
    }
  }
  const targetName = others.find((entry) => String(entry.id) === target)?.name ?? "";

  return (
    <div className="page page-wide budget-page">
      <BackLink toOrigin to={BUDGET_PARTNERS_PATH}>
        Partner
      </BackLink>
      <BudgetHead title={partner?.name ?? "Partner"} />
      <ReadOnlyNote roles={roles} />
      {state === "fehler" && (
        <p role="alert" className="panel panel-empty">
          Der Partner konnte nicht geladen werden.
        </p>
      )}
      {state === "laden" && <Loading page />}
      {state === "fehlt" && <p className="panel panel-empty">Diesen Partner gibt es nicht.</p>}
      {detail && partner && (
        <>
          <p className="budget-badges">
            <span className={partner.active ? "pill pill-ok" : "pill pill-neutral"}>
              {partner.active ? "aktiv" : "stillgelegt"}
            </span>
            <span className="pill pill-neutral">{partnerRoles(partner)}</span>
            {partner.customer_number && (
              <span className="pill pill-neutral">Kundennummer {partner.customer_number}</span>
            )}
          </p>
          {partner.note && <p className="budget-muted">{partner.note}</p>}

          {canEdit && (
            <div className="actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => {
                  setMessage(null);
                  setEditing(true);
                }}
              >
                Bearbeiten
              </button>
              <DeleteButton
                what={`Partner ${partner.name}`}
                detail="Löschen geht nur, solange die Firma keine Verträge, Budgetposten, Rechnungen oder Projekte hat. Sonst leg sie unter „Bearbeiten“ still."
                run={() => deletePartner(partner.id)}
                onDeleted={() => navigate(BUDGET_PARTNERS_PATH)}
              />
            </div>
          )}
          {canEdit && editing && (
            <PartnerForm
              partner={partner}
              onSaved={(saved) => {
                setDetail({ ...detail, partner: { ...partner, ...saved } });
                setEditing(false);
                setMessage({ kind: "status", text: `${saved.name} ist gespeichert.` });
              }}
              onCancel={() => setEditing(false)}
            />
          )}

          {canEdit && (
            <PartnerContacts
              partnerId={partner.id}
              contracts={detail.contracts.map((entry) => ({ id: entry.id, title: entry.title }))}
              canEdit={canEdit}
              usage={usage?.contacts ?? {}}
              onMessage={setMessage}
            />
          )}

          {usage && usage.projects.length + usage.hidden > 0 && (
            <section className="panel budget-section" aria-labelledby="partner-projekte">
              <h2 id="partner-projekte">
                In Projekten verwendet ({usage.projects.length + usage.hidden})
              </h2>
              {usage.projects.length > 0 && (
                <ul className="budget-list">
                  {usage.projects.map((entry) => (
                    <li key={entry.id}>
                      <Link to={`${PROJECTS_PATH}/${entry.id}`}>{entry.name}</Link>
                    </li>
                  ))}
                </ul>
              )}
              {usage.hidden > 0 && (
                <p className="budget-muted">
                  {usage.projects.length > 0 ? "Dazu " : ""}
                  {usage.hidden} {usage.hidden === 1 ? "Projekt" : "Projekte"}, die du nicht sehen
                  darfst.
                </p>
              )}
              <p className="budget-muted">
                Solange Projekte den Partner oder seine Ansprechpartner nutzen, lassen sie sich
                nicht löschen. Als früheren Ansprechpartner markieren oder den Partner stilllegen
                geht immer.
              </p>
            </section>
          )}

          <section className="panel budget-section" aria-labelledby="partner-vertraege">
            <h2 id="partner-vertraege">Verträge ({detail.contracts.length})</h2>
            {detail.contracts.length === 0 ? (
              <p className="budget-muted">Kein Vertrag mit dieser Firma.</p>
            ) : (
              <ul className="budget-list">
                {detail.contracts.map((entry) => (
                  <li key={entry.id}>
                    <span>
                      <Link to={`${BUDGET_CONTRACTS_PATH}/${entry.id}`}>{entry.title}</Link>
                      <span className="budget-muted budget-line">
                        {entry.partner_id === partner.id ? "Vertragspartner" : "Rechnungssteller"}
                        {" · "}
                        {contractItemsText(entry)}
                        {entry.running ? "" : " · beendet"}
                      </span>
                    </span>
                    <span className="betrag">
                      {entry.yearly_cents === null
                        ? `${formatEuro(entry.amount_cents)} einmalig`
                        : `${formatEuro(entry.yearly_cents)} im Jahr`}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel budget-section" aria-labelledby="partner-posten">
            <h2 id="partner-posten">Budgetposten ({items.size})</h2>
            {items.size === 0 ? (
              <p className="budget-muted">Noch keinem Budgetposten zugeordnet.</p>
            ) : (
              <ul className="budget-list">
                {[...items.entries()].map(([name, count]) => (
                  <li key={name}>
                    <span>{name}</span>
                    <span className="budget-muted">
                      {count.own ? "Partner des Postens · " : ""}
                      {count.contracts} {count.contracts === 1 ? "Vertrag" : "Verträge"},{" "}
                      {count.invoices} {count.invoices === 1 ? "Rechnung" : "Rechnungen"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel budget-section" aria-labelledby="partner-rechnungen">
            <h2 id="partner-rechnungen">Rechnungen ({detail.invoice_total})</h2>
            {detail.invoices.length === 0 ? (
              <p className="budget-muted">Noch keine Rechnung von dieser Firma.</p>
            ) : (
              <ul className="budget-list">
                {detail.invoices.map((entry) => (
                  <li key={entry.id}>
                    <span>
                      {formatBudgetDay(entry.invoice_date)} · {invoiceLabel(entry)}
                      <span className="budget-muted budget-line">
                        {entry.lines
                          .map(
                            (line) =>
                              `${line.account_number} · ${line.item_name}` +
                              (line.contract_title ? ` · ${line.contract_title}` : ""),
                          )
                          .join("; ")}
                      </span>
                    </span>
                    <span className="betrag">
                      {formatEuro(entry.gross_cents)}{" "}
                      <span
                        className={entry.status === "gebucht" ? "pill pill-ok" : "pill pill-todo"}
                      >
                        {STATUS_LABELS[entry.status]}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {detail.invoice_total > detail.invoices.length && (
              <p className="small budget-muted">
                Gezeigt werden die neuesten {detail.invoices.length} Rechnungen.
              </p>
            )}
          </section>

          {canMerge && others.length > 0 && (
            <section className="panel budget-section" aria-labelledby="partner-merge">
              <h2 id="partner-merge">Mit einem anderen Partner zusammenlegen</h2>
              <p className="budget-muted">
                Für doppelt angelegte Firmen, z. B. nach einem Schreibfehler. Alle Verträge und
                Rechnungen von „{partner.name}“ wandern zum gewählten Partner, danach wird „
                {partner.name}“ gelöscht. Das lässt sich nicht rückgängig machen.
              </p>
              <div className="settings-form budget-merge">
                <ListChoice
                  label="Zusammenlegen mit"
                  unit="Partner"
                  placeholder="Name des Partners …"
                  options={others.map((entry) => ({ id: entry.id, label: entry.name }))}
                  value={target}
                  onChange={setTarget}
                />
                <ConfirmButton
                  className="button button-secondary"
                  disabled={!target || busy}
                  confirm={{
                    title: "Partner zusammenlegen?",
                    text: `Alle Verträge, Rechnungen und Budgetposten von „${partner.name}“ wandern zu „${targetName}“. Danach wird „${partner.name}“ gelöscht.`,
                    action: "Zusammenlegen",
                    danger: true,
                  }}
                  onConfirm={onMerge}
                >
                  Zusammenlegen
                </ConfirmButton>
              </div>
              {error && (
                <p role="alert" className="hint-box hint-bad">
                  {error}
                </p>
              )}
            </section>
          )}
        </>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
