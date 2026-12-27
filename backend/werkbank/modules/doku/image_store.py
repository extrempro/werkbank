"""Bilder der Dokumentation: prüfen, ablegen, kopieren und aufräumen (spec.md 8f).

Die Bilder liegen in der Datenbank wie Profilbilder, Grundrisse und Fotos der Racks. So sind sie
in der Sicherung und verschwinden mit ihrer Seite.
"""

import uuid
from collections.abc import Iterator
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import delete, func, select, text
from sqlalchemy.orm import Session

from werkbank.core.branding import ImageError, _png_size
from werkbank.modules.doku.models import DokuImage, DokuPage
from werkbank.modules.inventory.plans import jpeg_size

# Der Browser verkleinert vorher auf 2000 Pixel; das reicht für Bildschirm und DIN A4
MAX_BYTES = 3 * 1024 * 1024
MIN_SIDE = 20
MAX_SIDE = 4000
# Je Seite, damit sie auf dem Handy, als PDF und in der Sicherung handhabbar bleibt
PAGE_IMAGES_MAX = 100
PAGE_BYTES_MAX = 50 * 1024 * 1024
# So lange bleibt ein Bild, das nirgends steht: „Rückgängig“ in einer offenen Seite holt es zurück
UNUSED_DAYS = 7
# Nur Formate, die auch Word, PDF und Mailprogramme zeigen (kein WebP, nie SVG)
READERS = (("image/png", _png_size), ("image/jpeg", jpeg_size))


class PageFullError(ValueError):
    """Die Seite hat schon zu viele oder zu große Bilder. Der Text ist für die Oberfläche."""


def inspect(data: bytes) -> tuple[str, int, int]:
    """Format am Inhalt erkannt, nie am Namen oder der Angabe des Browsers."""
    for content_type, reader in READERS:
        size = reader(data)
        if size is None:
            continue
        if not all(MIN_SIDE <= value <= MAX_SIDE for value in size):
            raise ImageError(
                f"Das Bild muss in Breite und Höhe zwischen {MIN_SIDE} und {MAX_SIDE} Pixel haben."
            )
        return content_type, *size
    raise ImageError("Erlaubt sind nur PNG- und JPEG-Bilder.")


def _reserve(db: Session, page_id: uuid.UUID, size: int) -> None:
    """Platz auf der Seite prüfen. Die Sperre verhindert, dass gleichzeitige Uploads zusammen
    über die Grenze kommen."""
    db.execute(select(func.pg_advisory_xact_lock(func.hashtext(f"doku-bilder-{page_id}"))))
    row = db.execute(
        select(func.count(), func.coalesce(func.sum(DokuImage.size), 0)).where(
            DokuImage.page_id == page_id
        )
    ).one()
    if row[0] >= PAGE_IMAGES_MAX:
        raise PageFullError(f"Auf einer Seite sind höchstens {PAGE_IMAGES_MAX} Bilder möglich.")
    if row[1] + size > PAGE_BYTES_MAX:
        raise PageFullError(
            f"Die Bilder einer Seite dürfen zusammen höchstens {PAGE_BYTES_MAX // 1024 // 1024} MB "
            "groß sein. Bilder aus älteren Versionen zählen mit."
        )


def store(db: Session, page: DokuPage, data: bytes, *, name: str, oid: str) -> DokuImage:
    content_type, width, height = inspect(data)
    _reserve(db, page.id, len(data))
    image = DokuImage(
        page_id=page.id,
        content_type=content_type,
        data=data,
        size=len(data),
        width=width,
        height=height,
        created_by_name=name,
        created_by_oid=oid,
    )
    db.add(image)
    db.flush()
    return image


def image_ids(node: object) -> Iterator[str]:
    """Kennungen aller Bilder in einem geprüften Inhalt."""
    if not isinstance(node, dict):
        return
    if node.get("type") == "image":
        attrs: dict[str, Any] = node.get("attrs") or {}
        if isinstance(attrs.get("id"), str):
            yield attrs["id"]
    for child in node.get("content") or []:
        yield from image_ids(child)


# Alle Bilder, die die Seite oder eine ihrer Versionen zeigt
_USED = text(
    """
    SELECT jsonb_path_query(content, '$.** ? (@.type == "image").attrs.id') #>> '{}'
      FROM doku_pages WHERE id = :page
    UNION
    SELECT jsonb_path_query(content, '$.** ? (@.type == "image").attrs.id') #>> '{}'
      FROM doku_versions WHERE page_id = :page
    """
)


def remove_unused(db: Session, now: datetime) -> int:
    """Löscht Bilder, die mindestens eine Woche alt sind und weder auf ihrer Seite noch in einer
    Version stehen. Seiten, an denen gerade gearbeitet wird, bleiben außen vor: Dort kann
    „Rückgängig“ das Bild noch zurückholen.

    Je Seite eine Transaktion mit gesperrter Seite, damit niemand das Bild zwischen Prüfen und
    Löschen wieder einfügt. Seiten, die gerade jemand speichert, kommen in der nächsten Nacht."""
    old = DokuImage.created_at <= now - timedelta(days=UNUSED_DAYS)
    quiet = DokuPage.updated_at <= now - timedelta(days=1)
    pages = db.scalars(
        select(DokuImage.page_id)
        .join(DokuPage, DokuPage.id == DokuImage.page_id)
        .where(old, quiet)
        .distinct()
    ).all()
    removed = 0
    for page_id in pages:
        locked = db.scalar(
            select(DokuPage.id)
            .where(DokuPage.id == page_id, quiet)
            .with_for_update(skip_locked=True)
        )
        if locked is not None:
            used = [uuid.UUID(value) for value in db.scalars(_USED, {"page": page_id})]
            result = db.execute(
                delete(DokuImage).where(
                    DokuImage.page_id == page_id, old, DokuImage.id.not_in(used)
                )
            )
            removed += int(getattr(result, "rowcount", 0) or 0)
        db.commit()
    return removed
