import { Field } from "../../components/Field";
import { useEffect, useState, type FormEvent } from "react";
import { rowLink } from "../../components/rowLink";
import { errorText } from "../../api";
import {
  BULK_QUEUED,
  BULK_TYPE_LIMIT,
  BulkSummary,
  SelectionBar,
  useSelection,
} from "../../components/Bulk";
import { useConfirm } from "../../components/ConfirmDialog";
import { Link } from "../../components/Link";
import { FilterBar } from "../../components/FilterBar";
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
import { BUDGET_PARTNERS_PATH } from "../../navigation";
import {
  applyPartnerBulk,
  BUDGET_EDITOR_ROLES,
  deletePartner,
  exportPartners,
  previewPartnerBulk,
  type PartnerBulk,
  createPartner,
  fetchPartners,
  partnerRoles,
  updatePartner,
  type Partner,
} from "./api";
import { BudgetHead, DeleteButton, ReadOnlyNote, useRevealOnMount } from "./shared";
import { Feedback } from "../../components/Feedback";

interface FormProps {
  /** null: neuen Partner anlegen. */
  partner: Partner | null;
  onSaved: (partner: Partner) => void;
  onCancel: () => void;
}

function PartnerForm({ partner, onSaved, onCancel }: FormProps) {
  const reveal = useRevealOnMount<HTMLElement>();
  const [name, setName] = useState(partner?.name ?? "");
  const [contractPartner, setContractPartner] = useState(partner?.is_contract_partner ?? true);
  const [invoicer, setInvoicer] = useState(partner?.is_invoicer ?? true);
  const [customerNumber, setCustomerNumber] = useState(partner?.customer_number ?? "");
  const [note, setNote] = useState(partner?.note ?? "");
  const [active, setActive] = useState(partner?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError("Bitte trag einen Namen ein.");
      return;
    }
    if (!contractPartner && !invoicer) {
      setError("Bitte kreuz Vertragspartner, Rechnungssteller oder beides an.");
      return;
    }
    const update = {
      name: name.trim(),
      is_contract_partner: contractPartner,
      is_invoicer: invoicer,
      customer_number: customerNumber.trim(),
      note: note.trim(),
      active,
    };
    setBusy(true);
    setError(null);
    (partner ? updatePartner(partner.id, update) : createPartner(update))
      .then(onSaved)
      .catch((problem: unknown) => {
        setError(errorText(problem, "Der Partner konnte nicht gespeichert werden."));
        setBusy(false);
      });
  };

  return (
    <section className="panel" aria-labelledby="partner-formular-titel" ref={reveal} tabIndex={-1}>
      <div className="panel-head">
        <h2 id="partner-formular-titel">
          {partner ? `${partner.name} bearbeiten` : "Partner anlegen"}
        </h2>
      </div>
      <form className="detail-body settings-form" onSubmit={onSubmit} noValidate>
        <div className="tool-row">
          <Field label="Name der Firma">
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
          <Field label="Unsere Kundennummer (freiwillig)" className="narrow">
            {(control) => (
              <input
                {...control}
                type="text"
                value={customerNumber}
                maxLength={60}
                onChange={(event) => setCustomerNumber(event.target.value)}
              />
            )}
          </Field>
        </div>
        <label className="check-label">
          <input
            type="checkbox"
            className="check"
            checked={contractPartner}
            onChange={(event) => setContractPartner(event.target.checked)}
          />
          Vertragspartner
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            className="check"
            checked={invoicer}
            onChange={(event) => setInvoicer(event.target.checked)}
          />
          Rechnungssteller
        </label>
        <Field label="Notiz (freiwillig)">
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
        {partner && (
          <label className="check-label">
            <input
              type="checkbox"
              className="check"
              checked={active}
              onChange={(event) => setActive(event.target.checked)}
            />
            Partner ist aktiv
          </label>
        )}
        <div className="actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            {partner ? "Änderungen speichern" : "Partner speichern"}
          </button>
          <button type="button" className="button button-secondary" onClick={onCancel}>
            Abbrechen
          </button>
        </div>
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}

type PartnerFilter = "aktiv" | "stillgelegt" | "alle";
type PartnerSort = "name" | "rolle" | "kundennummer" | "stand";
type PartnerGroup = "keine" | "rolle" | "stand";

const PARTNER_SORTS: SortOption<PartnerSort>[] = [
  { key: "name", label: "Name", up: "A bis Z", down: "Z bis A" },
  { key: "rolle", label: "Rolle", up: "A bis Z", down: "Z bis A" },
  { key: "kundennummer", label: "Kundennummer", up: "aufsteigend", down: "absteigend" },
  { key: "stand", label: "Stand", up: "aktive zuerst", down: "stillgelegte zuerst" },
];
const PARTNER_GROUPS: GroupOption<PartnerGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "rolle", label: "nach Rolle" },
  { key: "stand", label: "nach Stand" },
];

function partnerValue(partner: Partner, key: PartnerSort): string {
  switch (key) {
    case "name":
      return partner.name;
    case "rolle":
      return partnerRoles(partner);
    case "kundennummer":
      return partner.customer_number;
    case "stand":
      return partner.active ? "0" : "1";
  }
}

function partnerGroup(partner: Partner, group: PartnerGroup): string {
  if (group === "rolle") {
    return partnerRoles(partner);
  }
  if (group === "stand") {
    return partner.active ? "aktiv" : "stillgelegt";
  }
  return "";
}

/** IT-Budget › Partner: Vertragspartner und Rechnungssteller. */
export function PartnersPage({ roles }: { roles: readonly string[] }) {
  const canEdit = BUDGET_EDITOR_ROLES.some((role) => roles.includes(role));
  const [partners, setPartners] = useState<Partner[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<Partner | null>(null);
  const [formRound, setFormRound] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const closeForm = () => {
    setEditing(null);
    setFormOpen(false);
  };
  const [status, setStatus] = useState<string | null>(null);
  const [alert, setAlert] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [ask, confirmDialog] = useConfirm();
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkField, setBulkField] = useState<PartnerBulk["field"] | "">("");
  const [bulkValue, setBulkValue] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<PartnerFilter>("alle");
  const sortGroup = useSortGroup<PartnerSort, PartnerGroup>({
    storageKey: "werkbank-partner-ansicht",
    sorts: PARTNER_SORTS,
    groups: PARTNER_GROUPS,
    sort: { key: "name", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);
  const all = partners ?? [];
  const needle = search.trim().toLocaleLowerCase("de");
  const shown = all
    .filter(
      (partner) =>
        (filter === "alle" || partner.active === (filter === "aktiv")) &&
        (needle === "" ||
          [
            partner.name,
            partner.customer_number,
            partner.note,
            partner.primary_contact ?? "",
            ...(partner.contact_terms ?? []),
          ].some((text) => text.toLocaleLowerCase("de").includes(needle))),
    )
    .sort(
      compareStable(
        (left, right) =>
          partnerValue(left, sortGroup.sort.key).localeCompare(
            partnerValue(right, sortGroup.sort.key),
            "de",
          ),
        sortGroup.sort.up,
        (left, right) => left.name.localeCompare(right.name, "de") || left.id - right.id,
      ),
    );
  if (sortGroup.group !== "keine") {
    const group = sortGroup.group;
    shown.sort((left, right) =>
      partnerGroup(left, group).localeCompare(partnerGroup(right, group), "de"),
    );
  }
  const buckets: { key: string; rows: Partner[] }[] = [];
  for (const partner of shown) {
    const key = partnerGroup(partner, sortGroup.group);
    const last = buckets.at(-1);
    if (last && last.key === key) {
      last.rows.push(partner);
    } else {
      buckets.push({ key, rows: [partner] });
    }
  }
  const filtered = needle !== "" || filter !== "alle";
  const ids = shown.map((partner) => partner.id);
  const selection = useSelection(ids, ids);
  const noun = (count: number) => `${count} Partner`;
  const exportRows = (chosen: number[] | null) =>
    exportPartners(chosen).catch((problem: unknown) =>
      setAlert(errorText(problem, "Der Excel-Export ist fehlgeschlagen.")),
    );
  // Mehrfachaktion: erst die Vorschau vom Server, dann der Dialog mit Zusammenfassung
  const runBulk = (body: PartnerBulk, title: string, action: string, danger: boolean) => {
    setBulkBusy(true);
    setAlert(null);
    previewPartnerBulk(body)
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
                    className="button-link"
                    onClick={() => void exportRows(body.ids)}
                  >
                    Ganze Liste als Excel
                  </button>
                </p>
              </>
            ),
          },
          () =>
            preview.affected === 0
              ? undefined
              : applyPartnerBulk(body).then(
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
                    setAlert(errorText(problem, "Die Partner ließen sich nicht ändern.")),
                ),
        ),
      )
      .catch((problem: unknown) => setAlert(errorText(problem, "Die Vorschau ist fehlgeschlagen.")))
      .finally(() => setBulkBusy(false));
  };

  useEffect(() => {
    let active = true;
    fetchPartners()
      .then((result) => {
        if (active) {
          setPartners(result);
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
  }, [round]);

  const onSaved = (changed: Partner) => {
    const others = (partners ?? []).filter((entry) => entry.id !== changed.id);
    const before = (partners ?? []).find((entry) => entry.id === changed.id);
    // Die Antwort beim Speichern hat keine Ansprechpartner: die bisherigen behalten
    const saved: Partner = before
      ? {
          ...changed,
          primary_contact: before.primary_contact,
          contact_count: before.contact_count,
          contact_terms: before.contact_terms,
        }
      : changed;
    setPartners(
      [...others, saved].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase())),
    );
    setStatus(`${saved.name} ist gespeichert.`);
    setEditing(null);
    setFormOpen(false);
    setFormRound(formRound + 1);
  };

  return (
    <div className="page page-wide budget-page">
      <BudgetHead
        title="Partner"
        sub={
          <>
            Firmen, mit denen Verträge bestehen oder die Rechnungen stellen. Partner werden nicht
            gelöscht, sondern stillgelegt.
          </>
        }
      />
      <ReadOnlyNote roles={roles} />
      {canEdit && partners && (
        <div className="budget-toolbar">
          <button
            type="button"
            className="button button-primary"
            aria-expanded={formOpen || editing !== null}
            onClick={() => {
              setEditing(null);
              setFormRound(formRound + 1);
              setFormOpen(true);
            }}
          >
            Partner anlegen
          </button>
        </div>
      )}
      {canEdit && partners && (formOpen || editing) && (
        <PartnerForm
          key={editing ? `partner-${editing.id}` : `neu-${formRound}`}
          partner={editing}
          onSaved={onSaved}
          onCancel={closeForm}
        />
      )}

      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Partner konnten nicht geladen werden.
        </p>
      )}
      {!failed && !partners && <p role="status">Wird geladen …</p>}
      {partners && partners.length === 0 && (
        <p className="panel panel-empty">Es sind noch keine Partner angelegt.</p>
      )}
      {partners && partners.length > 0 && (
        <FilterBar<PartnerFilter>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Name, Kundennummer, Kontakt …",
            onChange: setSearch,
          }}
          status={{
            label: "Stand",
            value: filter,
            onChange: setFilter,
            options: [
              { value: "aktiv", label: "Aktiv", count: all.filter((p) => p.active).length },
              {
                value: "stillgelegt",
                label: "Stillgelegt",
                count: all.filter((p) => !p.active).length,
              },
              { value: "alle", label: "Alle", count: all.length },
            ],
          }}
          onReset={
            filtered || sortGroup.changed
              ? () => {
                  setSearch("");
                  setFilter("alle");
                  sortGroup.reset();
                }
              : undefined
          }
          extra={<SortGroupFields state={sortGroup} />}
        />
      )}
      {partners && partners.length > 0 && (
        <div className="list-head">
          <p role="status" className="small budget-muted">
            {filtered ? `${shown.length} von ${all.length}` : all.length} Partner
          </p>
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
              onClick={() => void exportRows(filtered ? ids : null)}
            >
              Excel-Export
            </button>
          </span>
        </div>
      )}
      {confirmDialog}
      {partners && partners.length > 0 && shown.length === 0 && (
        <p className="panel panel-empty">Kein Partner passt zu Suche und Filter.</p>
      )}
      {partners && shown.length > 0 && (
        <div
          className="table-wrap card-wrap budget-table table-sticky"
          tabIndex={0}
          role="region"
          aria-label="Partner"
        >
          <table className="table-cards">
            <caption className="visually-hidden">Vertragspartner und Rechnungssteller</caption>
            <thead>
              <tr>
                {canEdit && (
                  <th scope="col" className="col-pick">
                    <input
                      type="checkbox"
                      className="check"
                      aria-label="Alle Partner auswählen"
                      checked={selection.allVisible}
                      onChange={(event) => selection.toggleVisible(event.target.checked)}
                    />
                  </th>
                )}
                <SortHeader state={sortGroup} sortKey="name">
                  Name
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="rolle">
                  Rolle
                </SortHeader>
                <SortHeader state={sortGroup} sortKey="kundennummer">
                  Kundennummer
                </SortHeader>
                {canEdit && <th scope="col">Hauptkontakt</th>}
                <th scope="col">Notiz</th>
                <SortHeader state={sortGroup} sortKey="stand">
                  Stand
                </SortHeader>
                {canEdit && <th scope="col">Aktion</th>}
              </tr>
            </thead>
            {buckets.map((bucket) => {
              const open = groupsOpen.isOpen(bucket.key);
              return (
                <tbody key={bucket.key || "alle"}>
                  {sortGroup.group !== "keine" && (
                    <GroupHead
                      colSpan={canEdit ? 8 : 5}
                      title={bucket.key}
                      meta={noun(bucket.rows.length)}
                      open={open}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {open &&
                    bucket.rows.map((partner) => (
                      <tr
                        key={partner.id}
                        {...rowLink({ href: `${BUDGET_PARTNERS_PATH}/${partner.id}` })}
                      >
                        {canEdit && (
                          <td className="col-pick">
                            <input
                              type="checkbox"
                              className="check"
                              aria-label={`${partner.name} auswählen`}
                              checked={selection.has(partner.id)}
                              onChange={(event) =>
                                selection.toggle(partner.id, event.target.checked)
                              }
                            />
                          </td>
                        )}
                        <th scope="row">
                          <Link to={`${BUDGET_PARTNERS_PATH}/${partner.id}`}>{partner.name}</Link>
                        </th>
                        <td data-label="Rolle">{partnerRoles(partner)}</td>
                        <td data-label="Kundennummer">{partner.customer_number || "–"}</td>
                        {canEdit && (
                          <td data-label="Hauptkontakt">
                            {partner.primary_contact ??
                              (partner.contact_count ? "–" : "noch keiner")}
                            {(partner.contact_count ?? 0) > (partner.primary_contact ? 1 : 0) && (
                              <span className="budget-muted">
                                {" "}
                                · {partner.primary_contact ? "+" : ""}
                                {(partner.contact_count ?? 0) - (partner.primary_contact ? 1 : 0)}
                                {partner.primary_contact ? "" : " Kontakte"}
                              </span>
                            )}
                          </td>
                        )}
                        <td data-label="Notiz">{partner.note || "–"}</td>
                        <td data-label="Stand">
                          <span className={partner.active ? "pill pill-ok" : "pill pill-neutral"}>
                            {partner.active ? "aktiv" : "stillgelegt"}
                          </span>
                        </td>
                        {canEdit && (
                          <td>
                            <span className="budget-row-actions">
                              <button
                                type="button"
                                className="button button-secondary"
                                aria-label={`${partner.name} bearbeiten`}
                                onClick={() => {
                                  setStatus(null);
                                  setEditing(partner);
                                }}
                              >
                                Bearbeiten
                              </button>
                              <DeleteButton
                                what={`Partner ${partner.name}`}
                                run={() => deletePartner(partner.id)}
                                onDeleted={() => {
                                  setPartners(
                                    (partners ?? []).filter((entry) => entry.id !== partner.id),
                                  );
                                  closeForm();
                                  setStatus(`${partner.name} ist gelöscht.`);
                                }}
                              />
                            </span>
                          </td>
                        )}
                      </tr>
                    ))}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
      {canEdit && (
        <SelectionBar selection={selection} total={ids.length} noun={["Partner", "Partner"]}>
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
        <div className="actions bulk-edit" role="group" aria-label="Mehrere Partner bearbeiten">
          <label className="filter-field">
            Feld
            <select
              value={bulkField}
              onChange={(event) => {
                setBulkField(event.target.value as PartnerBulk["field"] | "");
                setBulkValue("");
              }}
            >
              <option value="">bitte wählen</option>
              <option value="active">Aktiv oder stillgelegt</option>
              <option value="is_contract_partner">Vertragspartner</option>
              <option value="is_invoicer">Rechnungssteller</option>
            </select>
          </label>
          {bulkField !== "" && (
            <label className="filter-field">
              Neuer Wert
              <select value={bulkValue} onChange={(event) => setBulkValue(event.target.value)}>
                <option value="">bitte wählen</option>
                <option value="ja">{bulkField === "active" ? "aktiv" : "ja"}</option>
                <option value="nein">{bulkField === "active" ? "stillgelegt" : "nein"}</option>
              </select>
            </label>
          )}
          <button
            type="button"
            className="button button-primary"
            disabled={!bulkField || bulkValue === "" || bulkBusy}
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
      <Feedback
        message={
          alert ? { kind: "alert", text: alert } : status ? { kind: "status", text: status } : null
        }
        onClose={() => {
          setStatus(null);
          setAlert(null);
        }}
      />
    </div>
  );
}
