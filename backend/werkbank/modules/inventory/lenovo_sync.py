"""Abruf der Garantien aus der Lenovo Support-API für Lenovo-Geräte im Bestand.

Einmal am Tag läuft der Auftrag; fällig ist ein Gerät, wenn es noch nie oder vor mindestens
sieben Tagen abgefragt wurde (also wöchentlich). Je Lauf höchstens ``DEVICES_PER_RUN`` Geräte
in Paketen, mit Pause. Ausgemusterte Geräte und Geräte ohne gültige Seriennummer werden nicht
abgefragt. Gesendet wird nur die Seriennummer.

Zusätzlich übernimmt der Abruf:
- das Kaufdatum, wenn es im Bestand fehlt (mit Eintrag im Verlauf),
- das Maschinentyp-Modell am Modell (``psref_mtm``), wenn dessen Name keins ist (Monitore),
  damit PSREF auch diese Modelle abfragt.
"""

import logging
import time
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.app_settings import decrypt_secret, get_setting
from werkbank.core.deps import DbDep, SettingsDep
from werkbank.core.ratelimit import RateLimiter
from werkbank.core.sessions import now_utc
from werkbank.modules.inventory.api import (
    STATUS_RETIRED,
    Editor,
    HardwareOut,
    ObjectId,
    _audit,
    hardware_out,
)
from werkbank.modules.inventory.lenovo import (
    BATCH_SIZE,
    CODE_AMBIGUOUS,
    CODE_NOT_FOUND,
    Fetcher,
    LenovoError,
    ProductFetcher,
    WarrantyResult,
    fetch,
    fetch_products,
    mtm_from_product,
    valid_serial,
)
from werkbank.modules.inventory.models import (
    InventoryEvent,
    InventoryHardware,
    InventoryMaker,
    InventoryModel,
    InventoryWarranty,
)
from werkbank.modules.inventory.psref import is_mtm

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/inventory")

LENOVO_KEY = "inventory.lenovo"
LENOVO_SYNC = "bestand.lenovo"
LENOVO_SYNC_INTERVAL = timedelta(hours=24)
REFRESH_AFTER = timedelta(days=7)
RETRY_AFTER_ERROR = timedelta(days=1)
# Abruf auf Klick: höchstens einmal je Minute und Gerät (auch nach Fehlern, auch parallel)
MANUAL_LIMITER = RateLimiter(window_seconds=60.0)
# … und höchstens so viele Abrufe je Person und Minute (Garantie- und PSREF-Knopf zusammen)
PERSON_LIMIT = 10


def manual_wait(user_id: object, hardware_id: int) -> str | None:
    """Warum diese Person dieses Gerät gerade nicht bei Lenovo abfragen darf; None: darf."""
    if not MANUAL_LIMITER.hit(f"lenovo-person:{user_id}", PERSON_LIMIT).allowed:
        return TOO_MANY
    if not MANUAL_LIMITER.hit(f"lenovo:{hardware_id}", 1).allowed:
        return TOO_SOON
    return None


DEVICES_PER_RUN = 500
PAUSE_SECONDS = 1.0

STATUS_OK = "ok"
STATUS_NOT_FOUND = "nicht_gefunden"
STATUS_AMBIGUOUS = "mehrdeutig"
STATUS_ERROR = "fehler"


@dataclass(frozen=True)
class LenovoConfig:
    client_id: str


def load_lenovo_config(
    db: Session, settings: Settings, *, require_enabled: bool = True
) -> LenovoConfig | None:
    """Einstellungen aus der Verwaltung; None, wenn ausgeschaltet oder ohne Client-ID."""
    stored: Any = get_setting(db, LENOVO_KEY)
    if not isinstance(stored, dict):
        return None
    if require_enabled and stored.get("enabled") is not True:
        return None
    token = stored.get("client_id_encrypted")
    client_id = decrypt_secret(settings, token) if isinstance(token, str) and token else None
    return LenovoConfig(client_id=client_id) if client_id else None


def lenovo_devices(db: Session) -> Any:
    """Abfrage: aktive Lenovo-Geräte mit Seriennummer."""
    return (
        select(InventoryHardware)
        .join(InventoryModel, InventoryModel.id == InventoryHardware.model_id)
        .join(InventoryMaker, InventoryMaker.id == InventoryModel.maker_id)
        .where(
            func.lower(InventoryMaker.name) == "lenovo",
            InventoryHardware.status != STATUS_RETIRED,
            InventoryHardware.serial != "",
        )
    )


def _machine_type(db: Session, row: InventoryHardware) -> str:
    """Maschinentyp (vier Zeichen) aus dem Modell, für mehrdeutige Seriennummern."""
    model = db.get(InventoryModel, row.model_id) if row.model_id else None
    if model is None:
        return ""
    for code in (model.name.strip().upper(), model.psref_mtm):
        if is_mtm(code):
            return code[:4]
    return ""


def _store(
    db: Session, row: InventoryHardware, result: WarrantyResult | None, now: datetime
) -> str:
    """Speichert das Ergebnis eines Geräts; liefert seinen Stand."""
    entry = db.get(InventoryWarranty, row.id)
    if entry is None:
        entry = InventoryWarranty(hardware_id=row.id)
        db.add(entry)
    entry.checked_at = now
    entry.error = ""
    if result is None or result.code in (CODE_NOT_FOUND, CODE_AMBIGUOUS):
        # Keine Garantiedaten (mehr): frühere Angaben nicht stehen lassen
        entry.status = (
            STATUS_AMBIGUOUS if result and result.code == CODE_AMBIGUOUS else STATUS_NOT_FOUND
        )
        entry.in_warranty = None
        entry.ends_on = None
        entry.shipped_on = None
        entry.purchased_on = None
        entry.country = ""
        entry.mtm = ""
        entry.product = ""
        entry.mtm_error = ""
        entry.entries = []
        return entry.status
    entry.status = STATUS_OK
    entry.in_warranty = result.in_warranty
    entry.ends_on = result.ends_on
    entry.shipped_on = result.shipped
    entry.purchased_on = result.purchased
    entry.country = result.country
    entry.mtm = result.mtm
    entry.product = result.product
    entry.mtm_error = ""
    entry.entries = [
        {
            "name": item.name,
            "type": item.kind,
            "start": item.start.isoformat() if item.start else "",
            "end": item.end.isoformat() if item.end else "",
        }
        for item in result.entries
    ]
    if row.purchased_on is None and result.purchased is not None:
        row.purchased_on = result.purchased
        db.add(
            InventoryEvent(
                hardware_id=row.id,
                user_id=None,
                occurred_at=now,
                text=f"Kaufdatum {result.purchased:%d.%m.%Y} von Lenovo übernommen",
            )
        )
    if result.mtm:
        _remember_mtm(db, row, result.mtm)
    return entry.status


def _needs_mtm(db: Session, row: InventoryHardware) -> bool:
    """Modell ohne Maschinentyp-Modell (Name keins, noch keins von Lenovo): z. B. Monitore."""
    model = db.get(InventoryModel, row.model_id) if row.model_id else None
    return model is not None and not is_mtm(model.name.strip().upper()) and not model.psref_mtm


def _remember_mtm(db: Session, row: InventoryHardware, mtm: str) -> None:
    """Maschinentyp-Modell am Modell, wenn sein Name keins ist und noch keins da ist."""
    if not _needs_mtm(db, row):
        return
    model = db.get(InventoryModel, row.model_id)
    if model is None:
        return
    model.psref_mtm = mtm
    # PSREF fragt das Modell beim nächsten Lauf ab
    model.psref_checked_at = None
    model.psref_status = ""


def _fill_mtm(
    db: Session,
    config: LenovoConfig,
    rows: Sequence[InventoryHardware],
    product_fetcher: ProductFetcher,
) -> None:
    """Fehlt nach der Garantie das Maschinentyp-Modell (Monitore), nach dem Produkt fragen.

    Ein Fehler hier (z. B. fehlt der Client-ID der Bereich) hält nur den Grund fest; die
    Garantie bleibt gespeichert.
    """
    wanted: list[tuple[InventoryHardware, InventoryWarranty]] = []
    for row in rows:
        entry = db.get(InventoryWarranty, row.id)
        if (
            entry is not None
            and entry.status == STATUS_OK
            and not entry.mtm
            and _needs_mtm(db, row)
        ):
            wanted.append((row, entry))
    if not wanted:
        return
    try:
        found = product_fetcher(config.client_id, [row.serial.strip() for row, _ in wanted])
    except LenovoError as exc:
        logger.warning("Lenovo Produktabfrage: %s", exc)
        for _, entry in wanted:
            entry.mtm_error = f"Produktabfrage: {exc}"[:300]
        return
    for row, entry in wanted:
        product = found.get(_key(row.serial))
        mtm = mtm_from_product(product, row.serial) if product else ""
        if product:
            entry.product = product
        if mtm:
            entry.mtm = mtm
            entry.mtm_error = ""
            _remember_mtm(db, row, mtm)
        else:
            entry.mtm_error = "Lenovo nennt zu dieser Seriennummer kein Maschinentyp-Modell."


def _store_error(db: Session, row: InventoryHardware, reason: str, now: datetime) -> None:
    """Abruf gescheitert: Grund festhalten, frühere Garantiedaten behalten, morgen erneut."""
    entry = db.get(InventoryWarranty, row.id)
    if entry is None:
        entry = InventoryWarranty(hardware_id=row.id, status=STATUS_ERROR)
        db.add(entry)
    entry.error = reason[:300]
    entry.checked_at = now - REFRESH_AFTER + RETRY_AFTER_ERROR


def _key(serial: str) -> str:
    return serial.split(".", 1)[0].strip().upper()


def check_devices(
    db: Session,
    config: LenovoConfig,
    rows: Sequence[InventoryHardware],
    fetcher: Fetcher,
    now: datetime,
    pause: float = 0.0,
    product_fetcher: ProductFetcher | None = None,
) -> dict[str, int]:
    """Fragt die Geräte in Paketen ab und speichert die Ergebnisse; Zahlen je Stand."""
    counts: dict[str, int] = {}
    usable = [row for row in rows if valid_serial(row.serial.strip())]
    for start in range(0, len(usable), BATCH_SIZE):
        batch = usable[start : start + BATCH_SIZE]
        serials = [row.serial.strip() for row in batch]
        try:
            results = {_key(item.serial): item for item in fetcher(config.client_id, serials)}
            # Mehrdeutige mit Maschinentyp erneut fragen
            retry = {
                row.id: f"{row.serial.strip()}.{mt}"
                for row in batch
                if (found := results.get(_key(row.serial))) is not None
                and found.code == CODE_AMBIGUOUS
                and (mt := _machine_type(db, row))
            }
            if retry:
                for item in fetcher(config.client_id, list(retry.values())):
                    if not item.code:
                        results[_key(item.serial)] = item
        except LenovoError as exc:
            logger.warning("Lenovo Support-API: %s", exc)
            for row in batch:
                _store_error(db, row, str(exc), now)
            db.commit()
            raise
        for row in batch:
            state = _store(db, row, results.get(_key(row.serial)), now)
            counts[state] = counts.get(state, 0) + 1
        if product_fetcher is not None:
            db.flush()
            _fill_mtm(db, config, batch, product_fetcher)
        db.commit()
        if pause and start + BATCH_SIZE < len(usable):
            time.sleep(pause)
    return counts


def run_lenovo(
    db: Session,
    settings: Settings,
    fetcher: Fetcher = fetch,
    pause: float = PAUSE_SECONDS,
    product_fetcher: ProductFetcher = fetch_products,
) -> dict[str, int]:
    """Ein Lauf über die fälligen Geräte; Zahlen je Stand."""
    config = load_lenovo_config(db, settings)
    if config is None:
        return {}
    now = now_utc()
    rows = db.scalars(
        lenovo_devices(db)
        .outerjoin(InventoryWarranty, InventoryWarranty.hardware_id == InventoryHardware.id)
        .where(
            or_(
                InventoryWarranty.checked_at.is_(None),
                InventoryWarranty.checked_at <= now - REFRESH_AFTER,
            )
        )
        .order_by(InventoryWarranty.checked_at.asc().nulls_first(), InventoryHardware.id)
        .limit(DEVICES_PER_RUN)
    ).all()
    try:
        return check_devices(db, config, rows, fetcher, now, pause, product_fetcher)
    except LenovoError:
        # Rest beim nächsten Lauf; der Fehler steht an den Geräten des Pakets
        return {}


def lenovo_job(db: Session, settings: Settings, payload: dict[str, Any]) -> None:
    run_lenovo(db, settings)


def get_lenovo_fetcher() -> Fetcher:
    """In Tests ersetzbar."""
    return fetch


FetcherDep = Annotated[Fetcher, Depends(get_lenovo_fetcher)]


def get_lenovo_product_fetcher() -> ProductFetcher:
    """In Tests ersetzbar."""
    return fetch_products


ProductFetcherDep = Annotated[ProductFetcher, Depends(get_lenovo_product_fetcher)]


TOO_SOON = "Dieses Gerät wurde gerade erst bei Lenovo abgefragt. Bitte warte eine Minute."
TOO_MANY = "Du hast gerade viele Geräte bei Lenovo abgefragt. Bitte warte eine Minute."


def lenovo_mtm_on_demand(
    db: Session,
    settings: Settings,
    row: InventoryHardware,
    user_id: object,
    fetcher: Fetcher,
    product_fetcher: ProductFetcher,
) -> dict[str, Any] | None:
    """Für den PSREF-Knopf: fehlt das Maschinentyp-Modell, erst bei Lenovo fragen.

    None, wenn nicht gefragt wurde (ausgeschaltet, kein Lenovo-Gerät); sonst die Angaben für
    das Audit-Log. Gerade erst gefragt: 429.
    """
    config = load_lenovo_config(db, settings)
    if config is None or not valid_serial(row.serial.strip()) or not _needs_mtm(db, row):
        return None
    if db.scalars(lenovo_devices(db).where(InventoryHardware.id == row.id)).first() is None:
        return None
    if (wait := manual_wait(user_id, row.id)) is not None:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=wait)
    try:
        counts = check_devices(
            db, config, [row], fetcher, now_utc(), product_fetcher=product_fetcher
        )
    except LenovoError as exc:
        return {"ergebnis": STATUS_ERROR, "grund": str(exc)[:300], "anlass": "psref"}
    return {"ergebnis": next(iter(counts), STATUS_ERROR), "anlass": "psref"}


@router.post("/hardware/{hardware_id}/lenovo")
def refresh_lenovo(
    request: Request,
    hardware_id: ObjectId,
    user: Editor,
    db: DbDep,
    settings: SettingsDep,
    fetcher: FetcherDep,
    product_fetcher: ProductFetcherDep,
) -> HardwareOut:
    """Fragt die Garantie dieses Geräts sofort bei Lenovo ab."""
    row = db.get(InventoryHardware, hardware_id)
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nicht gefunden")
    config = load_lenovo_config(db, settings)
    if config is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Der Abruf bei Lenovo ist in der Verwaltung ausgeschaltet.",
        )
    lenovo = db.scalars(lenovo_devices(db).where(InventoryHardware.id == row.id)).first()
    if lenovo is None or not valid_serial(row.serial.strip()):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Nur für aktive Lenovo-Geräte mit Seriennummer.",
        )
    if (wait := manual_wait(user.user_id, row.id)) is not None:
        raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=wait)
    details: dict[str, Any]
    try:
        counts = check_devices(
            db, config, [row], fetcher, now_utc(), product_fetcher=product_fetcher
        )
        details = {"ergebnis": next(iter(counts), STATUS_ERROR)}
    except LenovoError as exc:
        details = {"ergebnis": STATUS_ERROR, "grund": str(exc)[:300]}
    _audit(db, request, user, "lenovo_abgerufen", "hardware", row.id, details)
    db.commit()
    db.refresh(row)
    return hardware_out(db, row)
