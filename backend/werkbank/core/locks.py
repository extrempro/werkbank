"""Sperren der Datenbank mit begrenzter Wartezeit."""

import hashlib
from collections.abc import Iterator
from contextlib import contextmanager

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

# So lange wartet eine Anfrage höchstens; sie hält dabei eine Verbindung zur Datenbank
WAIT_SECONDS = 5
LOCK_NOT_AVAILABLE = "55P03"
# Zwei Anfragen warten aufeinander; die Datenbank hat diese abgebrochen
DEADLOCK = "40P01"


@contextmanager
def busy_as_503(db: Session) -> Iterator[None]:
    """Zu lange gewartet oder gegenseitig blockiert: zurücknehmen und 503 mit Hinweis."""
    try:
        yield
    except OperationalError as exc:
        db.rollback()
        if getattr(exc.orig, "sqlstate", None) not in (LOCK_NOT_AVAILABLE, DEADLOCK):
            raise
        raise HTTPException(
            status_code=503,
            detail="Gerade wird dort viel geändert. Bitte gleich noch einmal versuchen.",
            headers={"Retry-After": str(WAIT_SECONDS)},
        ) from None


def advisory_lock(db: Session, key: int, wait_seconds: int = WAIT_SECONDS) -> None:
    """Sperre bis zum Ende der Transaktion; dauert das Warten zu lange, 503."""
    db.execute(select(func.set_config("lock_timeout", f"{wait_seconds}s", True)))
    with busy_as_503(db):
        db.execute(select(func.pg_advisory_xact_lock(key)))
    # Nur für diese Sperre, nicht für die Zeilen danach
    db.execute(select(func.set_config("lock_timeout", "0", True)))


def named_lock(db: Session, name: str) -> None:
    """Wie advisory_lock, für ein einzelnes Objekt („jour-fixe-5“): Wer zählt oder ersetzt und
    danach speichert, kommt so nacheinander dran."""
    digest = hashlib.sha256(name.encode()).digest()
    advisory_lock(db, int.from_bytes(digest[:8], signed=True))
