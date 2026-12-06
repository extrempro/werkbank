"""Wo Software Einträge des IT-Budgets verwendet (für das Löschen dort)."""

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from werkbank.modules.budget.models import BudgetContact
from werkbank.modules.software.models import Software, SoftwareContact, SoftwareEvidence


def software_using_contract(db: Session, contract_id: int) -> int:
    return db.scalar(select(func.count()).where(Software.contract_id == contract_id)) or 0


def software_using_item(db: Session, item_id: int) -> int:
    return db.scalar(select(func.count()).where(Software.budget_item_id == item_id)) or 0


def software_using_contact(db: Session, contact_id: int) -> int:
    return len(
        set(
            db.scalars(
                select(SoftwareContact.software_id).where(
                    SoftwareContact.budget_contact_id == contact_id
                )
            ).all()
        )
    )


def software_using_partner(db: Session, partner_id: int) -> int:
    """Software mit dem Partner als Hersteller, mit seinen Ansprechpartnern oder Nachweisen."""
    ids = (
        set(db.scalars(select(Software.id).where(Software.partner_id == partner_id)).all())
        | set(
            db.scalars(
                select(SoftwareContact.software_id)
                .join(BudgetContact, BudgetContact.id == SoftwareContact.budget_contact_id)
                .where(BudgetContact.partner_id == partner_id)
            ).all()
        )
        | set(
            db.scalars(
                select(SoftwareEvidence.software_id).where(
                    SoftwareEvidence.partner_id == partner_id
                )
            ).all()
        )
    )
    return len(ids)


def move_partner(db: Session, source_id: int, target_id: int) -> None:
    """Beim Zusammenlegen zweier Partner: Hersteller und Nachweise auf das Ziel umhängen."""
    db.execute(
        update(Software).where(Software.partner_id == source_id).values(partner_id=target_id)
    )
    db.execute(
        update(SoftwareEvidence)
        .where(SoftwareEvidence.partner_id == source_id)
        .values(partner_id=target_id)
    )
