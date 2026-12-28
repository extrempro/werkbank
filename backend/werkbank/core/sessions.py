"""Serverseitige Sitzungen (spec.md, Kapitel 6.1)."""

import hashlib
import logging
import secrets
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from werkbank.config import Settings
from werkbank.core.models import User, UserSession
from werkbank.core.permissions import effective_roles

logger = logging.getLogger(__name__)

SESSION_COOKIE = "__Host-werkbank"

# Module mit dauerhaft offenen Verbindungen: Sie prüfen ihre Sitzungen, sobald eine endet
_end_listeners: list[Callable[[], None]] = []


def on_sessions_ended(listener: Callable[[], None]) -> None:
    """Meldet eine Funktion an, die nach jedem Ende einer Sitzung läuft."""
    _end_listeners.append(listener)


def sessions_ended() -> None:
    """Nach dem Commit aufrufen, wenn Sitzungen beendet wurden: offene Verbindungen trennen."""
    for listener in _end_listeners:
        try:
            listener()
        except Exception as exc:  # Das Abmelden selbst ist schon gelungen und bleibt es
            logger.error("Verbindungen nicht getrennt (%s)", type(exc).__name__)


def hash_token(token: str) -> str:
    """SHA-256 eines Tokens. In der Datenbank liegt nie das Token selbst."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def new_token() -> str:
    """Erzeugt ein zufälliges, nicht erratbares Token."""
    return secrets.token_urlsafe(32)


def now_utc() -> datetime:
    return datetime.now(UTC)


@dataclass(frozen=True)
class CurrentUser:
    """Angemeldete Person mit ihren Rollen (bei jeder Anfrage aus der Datenbank)."""

    user_id: uuid.UUID
    session_id: uuid.UUID
    display_name: str
    email: str | None
    roles: tuple[str, ...]
    authenticated_at: datetime
    expires_at: datetime

    def has_any_role(self, *roles: str) -> bool:
        return any(role in self.roles for role in roles)


def create_session(
    db: Session,
    settings: Settings,
    user: User,
    roles: list[str],
    *,
    authenticated_at: datetime,
    device: str = "",
) -> str:
    """Legt eine Sitzung an und liefert das Token für das Cookie."""
    token = new_token()
    now = now_utc()
    db.add(
        UserSession(
            token_hash=hash_token(token),
            user_id=user.id,
            roles=roles,
            created_at=now,
            last_seen_at=now,
            expires_at=now + timedelta(hours=settings.session_max_hours),
            authenticated_at=authenticated_at,
            device=device[:80],
        )
    )
    return token


def load_session(db: Session, settings: Settings, token: str | None) -> CurrentUser | None:
    """Prüft das Token, Leerlauf- und Höchstdauer. Aktualisiert den Zeitpunkt der Nutzung."""
    if not token:
        return None
    row = db.execute(
        select(UserSession, User)
        .join(User, User.id == UserSession.user_id)
        .where(UserSession.token_hash == hash_token(token))
    ).first()
    if row is None:
        return None
    user_session, user = row
    now = now_utc()
    idle_limit = user_session.last_seen_at + timedelta(minutes=settings.session_idle_minutes)
    if now >= user_session.expires_at or now >= idle_limit:
        db.execute(delete(UserSession).where(UserSession.id == user_session.id))
        db.commit()
        sessions_ended()
        return None
    # Endet die Sitzung in diesem Moment (abgemeldet, auf anderem Gerät beendet), trifft das
    # UPDATE keine Zeile mehr: Dann gilt die Anfrage als nicht angemeldet.
    still_there = db.scalar(
        update(UserSession)
        .where(UserSession.id == user_session.id)
        .values(last_seen_at=now)
        .returning(UserSession.id)
    )
    db.commit()
    if still_there is None:
        return None
    return CurrentUser(
        user_id=user.id,
        session_id=user_session.id,
        display_name=user.display_name,
        email=user.email,
        # Rechte aus der Datenbank, nicht aus der Sitzung: Änderungen wirken sofort
        roles=tuple(effective_roles(user)),
        authenticated_at=user_session.authenticated_at,
        expires_at=user_session.expires_at,
    )


def is_active(user_session: UserSession, settings: Settings, now: datetime) -> bool:
    """Ob die Sitzung noch gilt: weder Höchstdauer noch Leerlaufzeit überschritten."""
    idle_limit = user_session.last_seen_at + timedelta(minutes=settings.session_idle_minutes)
    return now < user_session.expires_at and now < idle_limit


def hold_session(db: Session, session_id: uuid.UUID) -> bool:
    """Ob es die Sitzung noch gibt; hält sie dann bis zum Ende der Transaktion fest.

    Nötig, bevor etwas an der Sitzung gespeichert wird: Sie kann enden, während die Anfrage läuft.
    Gleichzeitige Anfragen derselben Sitzung warten hier aufeinander.
    """
    held = select(UserSession.id).where(UserSession.id == session_id)
    return db.scalar(held.with_for_update(key_share=True)) is not None


def delete_session(db: Session, token: str | None) -> uuid.UUID | None:
    """Beendet eine Sitzung serverseitig und liefert die Person, None ohne Sitzung.

    Der Aufrufer macht das Commit (zusammen mit dem Audit-Eintrag) und ruft dann `sessions_ended`.
    """
    if not token:
        return None
    return db.scalar(
        delete(UserSession)
        .where(UserSession.token_hash == hash_token(token))
        .returning(UserSession.user_id)
    )
