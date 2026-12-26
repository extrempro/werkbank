"""Mehrfachbearbeitung und Excel-Export der Budgetposten (design.md „Mehrfachbearbeitung und
Export“).

Vorschau und Ausführen nehmen dieselbe Anfrage. Was nicht geht (z. B. Löschen mit Rechnung,
gleiche Bezeichnung im Ziel-Konto), wird mit Grund übersprungen, statt alles abzubrechen.
"""

from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.bulk import MAX_IDS, BulkPreview, BulkResult, Plan
from werkbank.core.bulk_jobs import register_bulk, run_bulk
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.roles import Role
from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.core.xlsx import XLSX_TYPE, Cell, Money, Sheet, workbook
from werkbank.modules.budget.api import (
    MODULE,
    STATUS_BOOKED,
    STATUS_LABELS,
    Editor,
    Reader,
    _accounts,
    _invoice_rows,
    _item_contracts,
    _known_tags,
    _project_names,
    _year_lines,
    client_ip,
    item_invoices,
    item_out,
    list_contracts,
    list_partners,
)
from werkbank.modules.budget.documents import remove_document
from werkbank.modules.budget.models import (
    BudgetAccount,
    BudgetContract,
    BudgetContractItem,
    BudgetInvoice,
    BudgetInvoiceLine,
    BudgetItem,
    BudgetItemClosure,
    BudgetPartner,
)
from werkbank.modules.budget.plan import ITEM_CLOSED, PLAN_LABELS, PLAN_TYPES, item_status
from werkbank.modules.budget.settings import (
    YEAR_MAX,
    YEAR_MIN,
    fiscal_year_name,
    fiscal_year_of,
    fiscal_year_range,
    load_settings,
)
from werkbank.modules.projects.models import Project

router = APIRouter(prefix="/api/budget")

ItemField = Literal[
    "account_id", "partner_id", "project_id", "active", "plan_type", "tag_add", "tag_remove"
]
FIELD_LABELS = {
    "account_id": "Konto",
    "partner_id": "Partner",
    "project_id": "IT-Projekt",
    "active": "Aktiv",
    "plan_type": "Planart",
    "tag_add": "Tag hinzugefügt",
    "tag_remove": "Tag entfernt",
}


class ItemBulk(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["setzen", "abschliessen", "loeschen"]
    field: ItemField | None = None
    # ID als Text, „ja“/„nein“ bei Aktiv, fix/geplant/ungeplant bei Planart, Name bei Tags;
    # leer = kein Projekt
    value: str = Field(default="", max_length=120)
    # Geschäftsjahr fürs Abschließen
    year: int | None = Field(default=None, ge=YEAR_MIN, le=YEAR_MAX)


class ItemExportIn(BaseModel):
    ids: list[int] | None = Field(default=None, max_length=MAX_IDS)
    year: int | None = Field(default=None, ge=YEAR_MIN, le=YEAR_MAX)


def _rows(db: Session, ids: list[int]) -> list[BudgetItem]:
    rows = list(
        db.scalars(select(BudgetItem).where(BudgetItem.id.in_(set(ids))).order_by(BudgetItem.id))
    )
    if len(rows) != len(set(ids)):
        raise HTTPException(status_code=422, detail="Nicht alle Budgetposten gibt es noch.")
    return rows


def _number(db: Session, value: str, model: type, missing: str) -> int:
    try:
        target = int(value)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=missing) from exc
    if db.get(model, target) is None:
        raise HTTPException(status_code=422, detail=missing)
    return target


def _title(row: BudgetItem) -> str:
    return row.name


def _plan(db: Session, body: ItemBulk, rows: list[BudgetItem]) -> tuple[Plan, object]:
    """Folgen je Posten; zweiter Wert: der neue Wert (oder das Jahr)."""
    plan = Plan(delete=body.action == "loeschen")
    if body.action == "loeschen":
        for row in rows:
            contracts = db.scalar(select(func.count()).where(BudgetContractItem.item_id == row.id))
            invoices = db.scalar(select(func.count()).where(BudgetInvoiceLine.item_id == row.id))
            if invoices:
                plan.add_blocked(row.id, "Rechnung liegt auf dem Posten (stattdessen stilllegen)")
            elif contracts:
                plan.add_blocked(row.id, "Vertrag liegt auf dem Posten")
            else:
                plan.add_change(row.id, _title(row), row.name, "gelöscht")
        return plan, None
    if body.action == "abschliessen":
        if body.year is None:
            raise HTTPException(status_code=422, detail="Für welches Geschäftsjahr?")
        start_month = load_settings(db).start_month
        lines = _year_lines(db, [body.year], start_month)
        name = fiscal_year_name(body.year, start_month)
        for row in rows:
            state = item_status(row, body.year, lines.get((row.id, body.year)))
            if state is None:
                plan.add_blocked(row.id, f"läuft {name} nicht")
            elif state == ITEM_CLOSED:
                plan.same.append(row.id)
            else:
                plan.add_change(row.id, _title(row), state, f"abgeschlossen {name}")
        return plan, body.year
    if body.field is None:
        raise HTTPException(status_code=422, detail="Welches Feld soll sich ändern?")
    if body.field == "account_id":
        target = _number(db, body.value, BudgetAccount, "Das Konto gibt es nicht.")
        account = db.get(BudgetAccount, target)
        label = f"{account.number} {account.name}" if account else ""
        taken = {
            name.lower()
            for name in db.scalars(select(BudgetItem.name).where(BudgetItem.account_id == target))
        }
        for row in rows:
            if row.account_id == target:
                plan.same.append(row.id)
            elif row.name.lower() in taken:
                plan.add_blocked(row.id, "gleiche Bezeichnung gibt es im Ziel-Konto schon")
            else:
                taken.add(row.name.lower())
                old = db.get(BudgetAccount, row.account_id)
                plan.add_change(row.id, _title(row), old.number if old else "", label)
        return plan, target
    if body.field == "partner_id":
        target = _number(db, body.value, BudgetPartner, "Den Partner gibt es nicht.")
        partner = db.get(BudgetPartner, target)
        for row in rows:
            if row.partner_id == target:
                plan.same.append(row.id)
            else:
                before = row.partner.name if row.partner is not None else "ohne"
                plan.add_change(row.id, _title(row), before, partner.name if partner else "")
        return plan, target
    if body.field == "project_id":
        project: Project | None = None
        if body.value.strip():
            project = db.get(
                Project, _number(db, body.value, Project, "Das Projekt gibt es nicht.")
            )
        names = _project_names(db)
        for row in rows:
            target_id = project.id if project else None
            if row.project_id == target_id:
                plan.same.append(row.id)
            elif project is not None and project.status == "abgeschlossen":
                plan.add_blocked(row.id, "Projekt ist abgeschlossen")
            else:
                before = names.get(row.project_id, "ohne") if row.project_id else "ohne"
                plan.add_change(row.id, _title(row), before, project.name if project else "ohne")
        return plan, project.id if project else None
    if body.field == "active":
        if body.value not in ("ja", "nein"):
            raise HTTPException(status_code=422, detail="Aktiv: „ja“ oder „nein“.")
        active = body.value == "ja"
        for row in rows:
            if row.active == active:
                plan.same.append(row.id)
            else:
                plan.add_change(
                    row.id,
                    _title(row),
                    "aktiv" if row.active else "stillgelegt",
                    "aktiv" if active else "stillgelegt",
                )
        return plan, active
    if body.field == "plan_type":
        if body.value not in PLAN_TYPES:
            raise HTTPException(status_code=422, detail="Diese Planart gibt es nicht.")
        for row in rows:
            if row.plan_type == body.value:
                plan.same.append(row.id)
            else:
                plan.add_change(
                    row.id,
                    _title(row),
                    PLAN_LABELS.get(row.plan_type, row.plan_type),
                    PLAN_LABELS[body.value],
                )
        return plan, body.value
    known = {tag.casefold(): tag for tag in _known_tags(db)}
    tag = known.get(body.value.strip().casefold())
    if tag is None:
        raise HTTPException(status_code=422, detail="Diesen Tag gibt es nicht.")
    for row in rows:
        has = tag in row.tags
        if (body.field == "tag_add") == has:
            plan.same.append(row.id)
        else:
            before = ", ".join(row.tags) or "keine"
            after = (
                [*row.tags, tag]
                if body.field == "tag_add"
                else [entry for entry in row.tags if entry != tag]
            )
            plan.add_change(row.id, _title(row), before, ", ".join(after) or "keine")
    return plan, tag


@router.post("/items/bulk/preview")
def bulk_preview(body: ItemBulk, user: Editor, db: DbDep) -> BulkPreview:
    """Was die Mehrfachaktion bewirken würde, ohne etwas zu ändern."""
    rows = _rows(db, body.ids)
    plan, _ = _plan(db, body, rows)
    return plan.preview(len(rows))


@router.post("/items/bulk/apply")
def bulk_apply(
    request: Request, body: ItemBulk, user: Editor, db: DbDep, settings: SettingsDep
) -> BulkResult:
    """Führt die Mehrfachaktion aus; ab 500 Posten im Hintergrund."""
    plan, _ = _plan(db, body, _rows(db, body.ids))
    return run_bulk(db, settings, "budget.posten", user, body, client_ip(request), plan)


@register_bulk(
    "budget.posten",
    ItemBulk,
    ("Budgetposten", "Budgetposten"),
    "/budget/posten",
    (Role.BUDGET_EDITOR, Role.BUDGET_MANAGER),
)
def _apply_items(
    db: Session, settings: Settings, user: CurrentUser, body: ItemBulk, ip: str | None
) -> BulkResult:
    rows = _rows(db, body.ids)
    plan, value = _plan(db, body, rows)
    chosen = {row.id: row for row in rows if row.id in set(plan.change)}
    for row in chosen.values():
        if body.action == "loeschen":
            db.delete(row)
        elif body.action == "abschliessen":
            db.add(BudgetItemClosure(item_id=row.id, year=body.year or 0, closed_by=user.user_id))
        elif body.field == "tag_add":
            row.tags = [*row.tags, str(value)]
        elif body.field == "tag_remove":
            row.tags = [tag for tag in row.tags if tag != value]
        elif body.field == "partner_id":
            row.partner_id = value  # type: ignore[assignment]
            row.partner = db.get(BudgetPartner, value)
        else:
            setattr(row, str(body.field), value)
    result = plan.result()
    _audit(db, ip, user, body, result, sorted(chosen))
    db.commit()
    return result


def _audit(
    db: Session,
    ip: str | None,
    user: CurrentUser,
    body: ItemBulk,
    result: BulkResult,
    changed: list[int],
) -> None:
    action = {
        "loeschen": "budget.posten_mehrfach_geloescht",
        "abschliessen": "budget.posten_mehrfach_abgeschlossen",
    }.get(body.action, "budget.posten_mehrfach_geaendert")
    write_audit(
        db,
        module=MODULE,
        action=action,
        user_id=user.user_id,
        object_type="posten",
        object_id="mehrere",
        ip=ip,
        details={
            "feld": FIELD_LABELS.get(body.field or "", body.action),
            "wert": body.value if body.action == "setzen" else None,
            "jahr": body.year,
            "geaenderte_posten": changed,
            "posten": result.affected,
            "gleich": result.unchanged,
            "uebersprungen": result.skipped,
        },
    )


@router.post("/items/export")
def export_items(body: ItemExportIn, user: Reader, db: DbDep) -> Response:
    """Budgetposten als Excel-Datei: alle oder die gewählten, mit Status im Geschäftsjahr."""
    start_month = load_settings(db).start_month
    accounts = {row.id: row for row in _accounts(db)}
    query = select(BudgetItem).order_by(BudgetItem.number_year, BudgetItem.number_seq)
    if body.ids is not None:
        query = query.where(BudgetItem.id.in_(set(body.ids)))
    rows = list(db.scalars(query))
    contracts = _item_contracts(db)
    projects = _project_names(db)
    invoices = item_invoices(db)
    lines = _year_lines(db, [body.year], start_month) if body.year is not None else {}
    status_names = {
        "offen": "offen",
        "rechnung": "Rechnung liegt vor",
        "abgeschlossen": "abgeschlossen",
    }
    table: list[list[Cell]] = [
        [
            "Nummer",
            "Konto",
            "Bezeichnung",
            "Partner",
            "Planart",
            "Erwartet brutto",
            "Erwartet netto",
            "Laufzeit ab",
            "Laufzeit bis",
            "Status",
            "Tags",
            "IT-Projekt",
            "Vertrag",
            "Aktiv",
            "Notiz",
        ]
    ]
    for row in rows:
        state = (
            item_status(row, body.year, lines.get((row.id, body.year)))
            if body.year is not None
            else None
        )
        out = item_out(row, accounts, start_month, state, contracts.get(row.id), projects, invoices)
        table.append(
            [
                out.number,
                f"{out.account_number} {out.account_name}".strip(),
                out.name,
                out.partner_name,
                PLAN_LABELS.get(out.plan_type, out.plan_type),
                Money(out.amount_cents),
                Money(out.net_cents),
                out.start_year_name,
                out.end_year_name or "bis auf Weiteres",
                status_names.get(state or ""),
                ", ".join(out.tags) or None,
                out.project_name,
                out.contract_title,
                "ja" if out.active else "nein",
                out.note or None,
            ]
        )
    write_audit(
        db,
        module=MODULE,
        action="budget.posten_exportiert",
        user_id=user.user_id,
        object_type="posten",
        object_id="mehrere",
        details={"posten": len(rows), "jahr": body.year},
    )
    db.commit()
    return Response(
        content=workbook([Sheet(name="Budgetposten", rows=table)]),
        media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="budgetposten.xlsx"'},
        status_code=status.HTTP_200_OK,
    )


# --- Rechnungen ---------------------------------------------------------------------------------


class InvoiceBulk(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["buchen", "loeschen"]


class InvoiceExportIn(BaseModel):
    # Gewählte Rechnungen; ohne: alle des Geschäftsjahrs
    ids: list[int] | None = Field(default=None, max_length=MAX_IDS)
    year: int | None = Field(default=None, ge=YEAR_MIN, le=YEAR_MAX)


def _invoices(db: Session, ids: list[int]) -> list[BudgetInvoice]:
    rows = list(
        db.scalars(
            select(BudgetInvoice).where(BudgetInvoice.id.in_(set(ids))).order_by(BudgetInvoice.id)
        )
    )
    if len(rows) != len(set(ids)):
        raise HTTPException(status_code=422, detail="Nicht alle Rechnungen gibt es noch.")
    return rows


def _invoice_title(row: BudgetInvoice) -> str:
    return row.label


def _invoice_plan(user: CurrentUser, body: InvoiceBulk, rows: list[BudgetInvoice]) -> Plan:
    manager = user.has_any_role(Role.BUDGET_MANAGER)
    if body.action == "buchen" and not manager:
        raise HTTPException(status_code=403, detail="Buchen darf nur der Budgetverwalter.")
    plan = Plan(delete=body.action == "loeschen")
    for row in rows:
        if body.action == "buchen":
            if row.status == STATUS_BOOKED:
                plan.same.append(row.id)
            elif not row.internal_number:
                plan.add_blocked(row.id, "die interne Rechnungsnummer fehlt")
            else:
                plan.add_change(row.id, _invoice_title(row), "zu prüfen", "gebucht")
        elif row.status == STATUS_BOOKED and not manager:
            plan.add_blocked(row.id, "gebucht, löschen darf nur der Budgetverwalter")
        else:
            plan.add_change(row.id, _invoice_title(row), row.label, "gelöscht")
    return plan


@router.post("/invoices/bulk/preview")
def invoice_bulk_preview(body: InvoiceBulk, user: Editor, db: DbDep) -> BulkPreview:
    """Was die Mehrfachaktion bewirken würde, ohne etwas zu ändern."""
    rows = _invoices(db, body.ids)
    return _invoice_plan(user, body, rows).preview(len(rows))


@router.post("/invoices/bulk/apply")
def invoice_bulk_apply(
    request: Request, body: InvoiceBulk, user: Editor, db: DbDep, settings: SettingsDep
) -> BulkResult:
    """Bucht oder löscht mehrere Rechnungen; ab 500 im Hintergrund."""
    plan = _invoice_plan(user, body, _invoices(db, body.ids))
    return run_bulk(db, settings, "budget.rechnungen", user, body, client_ip(request), plan)


@register_bulk(
    "budget.rechnungen",
    InvoiceBulk,
    ("Rechnung", "Rechnungen"),
    "/budget/rechnungen",
    (Role.BUDGET_EDITOR, Role.BUDGET_MANAGER),
)
def _apply_invoices(
    db: Session, settings: Settings, user: CurrentUser, body: InvoiceBulk, ip: str | None
) -> BulkResult:
    rows = _invoices(db, body.ids)
    plan = _invoice_plan(user, body, rows)
    chosen = set(plan.change)
    documents: list[str] = []
    now = now_utc()
    for row in rows:
        if row.id not in chosen:
            continue
        if body.action == "buchen":
            row.status = STATUS_BOOKED
            row.booked_by = user.user_id
            row.booked_at = now
        else:
            if row.doc_key:
                documents.append(row.doc_key)
            db.delete(row)
    result = plan.result()
    write_audit(
        db,
        module=MODULE,
        action="budget.rechnungen_mehrfach_gebucht"
        if body.action == "buchen"
        else "budget.rechnungen_mehrfach_geloescht",
        user_id=user.user_id,
        object_type="rechnung",
        object_id="mehrere",
        ip=ip,
        details={
            "rechnungen": result.affected,
            "gleich": result.unchanged,
            "uebersprungen": result.skipped,
        },
    )
    db.commit()
    for key in documents:
        remove_document(settings.budget_documents_dir, key)
    return result


@router.post("/invoices/export")
def export_invoices(body: InvoiceExportIn, user: Reader, db: DbDep) -> Response:
    """Rechnungen als Excel-Datei: Blatt „Rechnungen“ und Blatt „Positionen“."""
    query = select(BudgetInvoice).order_by(BudgetInvoice.invoice_date.desc(), BudgetInvoice.id)
    if body.ids is not None:
        query = query.where(BudgetInvoice.id.in_(set(body.ids)))
    else:
        start_month = load_settings(db).start_month
        year = body.year if body.year is not None else fiscal_year_of(now_utc().date(), start_month)
        first_day, last_day = fiscal_year_range(year, start_month)
        query = query.where(BudgetInvoice.invoice_date.between(first_day, last_day))
    entries = _invoice_rows(db, list(db.scalars(query)))
    invoices: list[list[Cell]] = [
        [
            "Interne Rechnungsnummer",
            "Externe Rechnungsnummer",
            "Rechnungssteller",
            "Rechnungsdatum",
            "Netto",
            "Brutto",
            "Status",
            "Budgetposten",
            "Konten",
            "Eingetragen am",
            "Eingetragen von",
            "Gebucht am",
            "Gebucht von",
            "Beleg",
        ]
    ]
    lines: list[list[Cell]] = [
        [
            "Interne Rechnungsnummer",
            "Externe Rechnungsnummer",
            "Rechnungssteller",
            "Rechnungsdatum",
            "Budgetposten",
            "Bezeichnung",
            "Konto",
            "Vertrag",
            "Beschreibung",
            "Netto",
            "Steuersatz",
            "Brutto",
            "Status",
        ]
    ]
    for entry in entries:
        invoices.append(
            [
                entry.internal_number or None,
                entry.number or None,
                entry.invoicer_name,
                entry.invoice_date,
                Money(entry.net_cents),
                Money(entry.gross_cents),
                STATUS_LABELS.get(entry.status, entry.status),
                ", ".join(line.item_number for line in entry.lines),
                ", ".join(
                    dict.fromkeys(
                        f"{line.account_number} {line.account_name}" for line in entry.lines
                    )
                ),
                entry.created_at.date(),
                entry.created_by_name,
                entry.booked_at.date() if entry.booked_at else None,
                entry.booked_by_name,
                "ja" if entry.doc_name else "nein",
            ]
        )
        for line in entry.lines:
            lines.append(
                [
                    entry.internal_number or None,
                    entry.number or None,
                    entry.invoicer_name,
                    entry.invoice_date,
                    line.item_number,
                    line.item_name,
                    f"{line.account_number} {line.account_name}",
                    line.contract_title,
                    line.description or None,
                    Money(line.net_cents),
                    f"{line.tax_rate_bp / 100:g} %",
                    Money(line.gross_cents),
                    STATUS_LABELS.get(entry.status, entry.status),
                ]
            )
    write_audit(
        db,
        module=MODULE,
        action="budget.rechnungen_exportiert",
        user_id=user.user_id,
        object_type="rechnung",
        object_id="mehrere",
        details={"rechnungen": len(entries), "jahr": body.year},
    )
    db.commit()
    return Response(
        content=workbook(
            [Sheet(name="Rechnungen", rows=invoices), Sheet(name="Positionen", rows=lines)]
        ),
        media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="rechnungen.xlsx"'},
        status_code=status.HTTP_200_OK,
    )


# --- Verträge -----------------------------------------------------------------------------------

DPA_LABELS = {
    "vorhanden": "vorhanden",
    "fehlt": "fehlt",
    "nicht_erforderlich": "nicht erforderlich",
}
INTERVAL_LABELS = {
    "monatlich": "monatlich",
    "vierteljaehrlich": "vierteljährlich",
    "halbjaehrlich": "halbjährlich",
    "jaehrlich": "jährlich",
    "einmalig": "einmalig",
}
CONTRACT_FIELDS = {
    "partner_id": "Vertragspartner",
    "invoicer_id": "Rechnungssteller",
    "dpa_status": "AVV",
}


class ContractBulk(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["setzen", "loeschen"]
    field: Literal["partner_id", "invoicer_id", "dpa_status"] | None = None
    # Partner-ID als Text (Rechnungssteller leer = wie Vertragspartner) bzw. AVV-Stand
    value: str = Field(default="", max_length=40)


class ContractExportIn(BaseModel):
    ids: list[int] | None = Field(default=None, max_length=MAX_IDS)
    year: int | None = Field(default=None, ge=YEAR_MIN, le=YEAR_MAX)


def _contracts(db: Session, ids: list[int]) -> list[BudgetContract]:
    rows = list(
        db.scalars(
            select(BudgetContract)
            .where(BudgetContract.id.in_(set(ids)))
            .order_by(BudgetContract.id)
        )
    )
    if len(rows) != len(set(ids)):
        raise HTTPException(status_code=422, detail="Nicht alle Verträge gibt es noch.")
    return rows


def _partner_name(db: Session, partner_id: int | None) -> str:
    if partner_id is None:
        return "wie Vertragspartner"
    partner = db.get(BudgetPartner, partner_id)
    return partner.name if partner else "?"


def _contract_plan(
    db: Session, body: ContractBulk, rows: list[BudgetContract]
) -> tuple[Plan, object]:
    plan = Plan(delete=body.action == "loeschen")
    if body.action == "loeschen":
        for row in rows:
            plan.add_change(row.id, row.title, row.title, "gelöscht")
        return plan, None
    if body.field is None:
        raise HTTPException(status_code=422, detail="Welches Feld soll sich ändern?")
    if body.field == "dpa_status":
        if body.value not in DPA_LABELS:
            raise HTTPException(
                status_code=422, detail="AVV: vorhanden, fehlt oder nicht erforderlich."
            )
        for row in rows:
            if row.dpa_status == body.value:
                plan.same.append(row.id)
            else:
                plan.add_change(
                    row.id, row.title, DPA_LABELS.get(row.dpa_status, ""), DPA_LABELS[body.value]
                )
        return plan, body.value
    target: int | None = None
    if body.value.strip():
        target = _number(db, body.value, BudgetPartner, "Den Partner gibt es nicht.")
    elif body.field == "partner_id":
        raise HTTPException(status_code=422, detail="Welcher Vertragspartner?")
    for row in rows:
        if body.field == "partner_id":
            if row.partner_id == target:
                plan.same.append(row.id)
            else:
                plan.add_change(
                    row.id, row.title, _partner_name(db, row.partner_id), _partner_name(db, target)
                )
        else:
            # Derselbe Partner als Rechnungssteller ist keine Abweichung
            wanted = None if target == row.partner_id else target
            if row.invoicer_id == wanted:
                plan.same.append(row.id)
            else:
                plan.add_change(
                    row.id, row.title, _partner_name(db, row.invoicer_id), _partner_name(db, wanted)
                )
    return plan, target


@router.post("/contracts/bulk/preview")
def contract_bulk_preview(body: ContractBulk, user: Editor, db: DbDep) -> BulkPreview:
    """Was die Mehrfachaktion bewirken würde, ohne etwas zu ändern."""
    rows = _contracts(db, body.ids)
    plan, _ = _contract_plan(db, body, rows)
    return plan.preview(len(rows))


@router.post("/contracts/bulk/apply")
def contract_bulk_apply(
    request: Request, body: ContractBulk, user: Editor, db: DbDep, settings: SettingsDep
) -> BulkResult:
    """Setzt ein Feld für mehrere Verträge oder löscht sie (die Budgetposten bleiben)."""
    plan, _ = _contract_plan(db, body, _contracts(db, body.ids))
    return run_bulk(db, settings, "budget.vertraege", user, body, client_ip(request), plan)


@register_bulk(
    "budget.vertraege",
    ContractBulk,
    ("Vertrag", "Verträge"),
    "/budget/vertraege",
    (Role.BUDGET_EDITOR, Role.BUDGET_MANAGER),
)
def _apply_contracts(
    db: Session, settings: Settings, user: CurrentUser, body: ContractBulk, ip: str | None
) -> BulkResult:
    rows = _contracts(db, body.ids)
    plan, value = _contract_plan(db, body, rows)
    chosen = set(plan.change)
    for row in rows:
        if row.id not in chosen:
            continue
        if body.action == "loeschen":
            db.execute(delete(BudgetContractItem).where(BudgetContractItem.contract_id == row.id))
            db.delete(row)
        elif body.field == "dpa_status":
            row.dpa_status = str(value)
        elif body.field == "partner_id" and isinstance(value, int):
            row.partner_id = value
            # Der eigene Ansprechpartner gehört zum bisherigen Partner
            row.contact_id = None
            if row.invoicer_id == value:
                row.invoicer_id = None
        else:
            target = value if isinstance(value, int) else None
            row.invoicer_id = None if target == row.partner_id else target
    result = plan.result()
    write_audit(
        db,
        module=MODULE,
        action="budget.vertraege_mehrfach_geloescht"
        if body.action == "loeschen"
        else "budget.vertraege_mehrfach_geaendert",
        user_id=user.user_id,
        object_type="vertrag",
        object_id="mehrere",
        ip=ip,
        details={
            "feld": CONTRACT_FIELDS.get(body.field or "", body.action),
            "vertraege": result.affected,
            "gleich": result.unchanged,
        },
    )
    db.commit()
    return result


@router.post("/contracts/export")
def export_contracts(body: ContractExportIn, user: Reader, db: DbDep) -> Response:
    """Verträge als Excel-Datei: alle oder die gewählten, mit Soll und Ist im Geschäftsjahr."""
    listing = list_contracts(user, db, body.year)
    entries = listing.entries
    if body.ids is not None:
        wanted = set(body.ids)
        entries = [entry for entry in entries if entry.id in wanted]
    table: list[list[Cell]] = [
        [
            "Vertrag",
            "Nummer",
            "Vertragspartner",
            "Rechnungssteller",
            "AVV",
            "Beginn",
            "Ende",
            "Verlängerung (Monate)",
            "Kündigungsfrist (Monate)",
            "Kündigen bis",
            "Gekündigt zum",
            "Netto je Zahlung",
            "Steuersatz",
            "Brutto je Zahlung",
            "Zahlung",
            "Kosten im Jahr",
            f"Soll {listing.current_year_name}",
            f"Ist {listing.current_year_name}",
            "Budgetposten",
            "Läuft",
            "Notiz",
        ]
    ]
    for entry in entries:
        table.append(
            [
                entry.title,
                entry.number or None,
                entry.partner_name,
                entry.invoicer_name,
                DPA_LABELS.get(entry.dpa_status, entry.dpa_status),
                entry.starts_on,
                entry.ends_on,
                entry.renewal_months,
                entry.notice_months,
                entry.notice_deadline,
                entry.cancelled_to,
                Money(entry.net_cents),
                f"{entry.tax_rate_bp / 100:g} %",
                Money(entry.amount_cents),
                INTERVAL_LABELS.get(entry.interval, entry.interval),
                Money(entry.yearly_cents) if entry.yearly_cents is not None else None,
                Money(entry.current_year_cents),
                Money(entry.year_actual_cents),
                ", ".join(f"{item.number} {item.name}" for item in entry.items) or None,
                "ja" if entry.running else "nein",
                entry.note or None,
            ]
        )
    write_audit(
        db,
        module=MODULE,
        action="budget.vertraege_exportiert",
        user_id=user.user_id,
        object_type="vertrag",
        object_id="mehrere",
        details={"vertraege": len(entries), "jahr": listing.year},
    )
    db.commit()
    return Response(
        content=workbook([Sheet(name="Verträge", rows=table)]),
        media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="vertraege.xlsx"'},
        status_code=status.HTTP_200_OK,
    )


# --- Partner ------------------------------------------------------------------------------------

PARTNER_FIELDS = {
    "active": "Aktiv",
    "is_contract_partner": "Vertragspartner",
    "is_invoicer": "Rechnungssteller",
}


class PartnerBulk(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=MAX_IDS)
    action: Literal["setzen", "loeschen"]
    field: Literal["active", "is_contract_partner", "is_invoicer"] | None = None
    # „ja“ oder „nein“
    value: str = Field(default="", max_length=10)


class PartnerExportIn(BaseModel):
    ids: list[int] | None = Field(default=None, max_length=MAX_IDS)


def _partners(db: Session, ids: list[int]) -> list[BudgetPartner]:
    rows = list(
        db.scalars(
            select(BudgetPartner).where(BudgetPartner.id.in_(set(ids))).order_by(BudgetPartner.id)
        )
    )
    if len(rows) != len(set(ids)):
        raise HTTPException(status_code=422, detail="Nicht alle Partner gibt es noch.")
    return rows


def _partner_use(db: Session) -> dict[int, tuple[int, int, int]]:
    """Je Partner: Verträge (auch als Rechnungssteller), Rechnungen, Budgetposten."""
    use: dict[int, list[int]] = {}
    for partner_id, invoicer_id in db.execute(
        select(BudgetContract.partner_id, BudgetContract.invoicer_id)
    ):
        use.setdefault(partner_id, [0, 0, 0])[0] += 1
        if invoicer_id is not None and invoicer_id != partner_id:
            use.setdefault(invoicer_id, [0, 0, 0])[0] += 1
    for (invoice_partner,) in db.execute(select(BudgetInvoice.invoicer_id)):
        use.setdefault(invoice_partner, [0, 0, 0])[1] += 1
    for (item_partner,) in db.execute(
        select(BudgetItem.partner_id).where(BudgetItem.partner_id.is_not(None))
    ):
        if item_partner is not None:
            use.setdefault(item_partner, [0, 0, 0])[2] += 1
    return {key: (value[0], value[1], value[2]) for key, value in use.items()}


def _yes_no(value: bool) -> str:
    return "ja" if value else "nein"


def _partner_plan(db: Session, body: PartnerBulk, rows: list[BudgetPartner]) -> Plan:
    plan = Plan(delete=body.action == "loeschen")
    if body.action == "loeschen":
        use = _partner_use(db)
        for row in rows:
            contracts, invoices, items = use.get(row.id, (0, 0, 0))
            if contracts or invoices or items:
                plan.add_blocked(
                    row.id, "hat Verträge, Rechnungen oder Budgetposten (stattdessen stilllegen)"
                )
            else:
                plan.add_change(row.id, row.name, row.name, "gelöscht")
        return plan
    if body.field is None:
        raise HTTPException(status_code=422, detail="Welches Feld soll sich ändern?")
    if body.value not in ("ja", "nein"):
        raise HTTPException(status_code=422, detail="Wert: „ja“ oder „nein“.")
    wanted = body.value == "ja"
    for row in rows:
        current = getattr(row, body.field)
        if current == wanted:
            plan.same.append(row.id)
            continue
        other = "is_invoicer" if body.field == "is_contract_partner" else "is_contract_partner"
        if body.field != "active" and not wanted and not getattr(row, other):
            plan.add_blocked(row.id, "wäre weder Vertragspartner noch Rechnungssteller")
            continue
        if body.field == "active":
            plan.add_change(
                row.id,
                row.name,
                "aktiv" if current else "stillgelegt",
                "aktiv" if wanted else "stillgelegt",
            )
        else:
            plan.add_change(row.id, row.name, _yes_no(current), _yes_no(wanted))
    return plan


@router.post("/partners/bulk/preview")
def partner_bulk_preview(body: PartnerBulk, user: Editor, db: DbDep) -> BulkPreview:
    """Was die Mehrfachaktion bewirken würde, ohne etwas zu ändern."""
    rows = _partners(db, body.ids)
    return _partner_plan(db, body, rows).preview(len(rows))


@router.post("/partners/bulk/apply")
def partner_bulk_apply(
    request: Request, body: PartnerBulk, user: Editor, db: DbDep, settings: SettingsDep
) -> BulkResult:
    """Stilllegen, aktivieren, Rolle setzen oder löschen für mehrere Partner."""
    plan = _partner_plan(db, body, _partners(db, body.ids))
    return run_bulk(db, settings, "budget.partner", user, body, client_ip(request), plan)


@register_bulk(
    "budget.partner",
    PartnerBulk,
    ("Partner", "Partner"),
    "/budget/partner",
    (Role.BUDGET_EDITOR, Role.BUDGET_MANAGER),
)
def _apply_partners(
    db: Session, settings: Settings, user: CurrentUser, body: PartnerBulk, ip: str | None
) -> BulkResult:
    rows = _partners(db, body.ids)
    plan = _partner_plan(db, body, rows)
    chosen = set(plan.change)
    for row in rows:
        if row.id not in chosen:
            continue
        if body.action == "loeschen":
            db.delete(row)
        elif body.field is not None:
            setattr(row, body.field, body.value == "ja")
    result = plan.result()
    write_audit(
        db,
        module=MODULE,
        action="budget.partner_mehrfach_geloescht"
        if body.action == "loeschen"
        else "budget.partner_mehrfach_geaendert",
        user_id=user.user_id,
        object_type="partner",
        object_id="mehrere",
        ip=ip,
        details={
            "feld": PARTNER_FIELDS.get(body.field or "", body.action),
            "partner": result.affected,
            "gleich": result.unchanged,
            "uebersprungen": result.skipped,
        },
    )
    db.commit()
    return result


@router.post("/partners/export")
def export_partners(body: PartnerExportIn, user: Reader, db: DbDep) -> Response:
    """Partner als Excel-Datei: alle oder die gewählten, mit Zahl der Verträge und Rechnungen."""
    entries = list_partners(user, db)
    if body.ids is not None:
        wanted = set(body.ids)
        entries = [entry for entry in entries if entry.id in wanted]
    use = _partner_use(db)
    # Ansprechpartner sind personenbezogen: nur für Bearbeitende wie in der Liste
    contacts = user.has_any_role(Role.BUDGET_EDITOR, Role.BUDGET_MANAGER)
    header: list[Cell] = [
        "Partner",
        "Vertragspartner",
        "Rechnungssteller",
        "Kundennummer",
        "Aktiv",
        "Verträge",
        "Rechnungen",
        "Budgetposten",
    ]
    if contacts:
        header += ["Hauptkontakt", "Ansprechpartner"]
    header.append("Notiz")
    table: list[list[Cell]] = [header]
    for entry in entries:
        counts = use.get(entry.id, (0, 0, 0))
        row: list[Cell] = [
            entry.name,
            _yes_no(entry.is_contract_partner),
            _yes_no(entry.is_invoicer),
            entry.customer_number or None,
            _yes_no(entry.active),
            counts[0],
            counts[1],
            counts[2],
        ]
        if contacts:
            row += [entry.primary_contact, entry.contact_count]
        row.append(entry.note or None)
        table.append(row)
    write_audit(
        db,
        module=MODULE,
        action="budget.partner_exportiert",
        user_id=user.user_id,
        object_type="partner",
        object_id="mehrere",
        details={"partner": len(entries)},
    )
    db.commit()
    return Response(
        content=workbook([Sheet(name="Partner", rows=table)]),
        media_type=XLSX_TYPE,
        headers={"Content-Disposition": 'attachment; filename="partner.xlsx"'},
        status_code=status.HTTP_200_OK,
    )
