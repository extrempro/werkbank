"""Anmeldung über Entra ID (OIDC, Authorization Code Flow mit PKCE) und Test-Login.

Backend-for-Frontend: Tokens von Entra bleiben im Backend, der Browser erhält nur ein
Session-Cookie. Siehe docs/spec.md, Kapitel 6.1, und docs/entra-setup.md.
"""

import logging
import re
import unicodedata
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any, Protocol

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from werkbank import __version__
from werkbank.config import Settings
from werkbank.core.audit import write_audit
from werkbank.core.avatar import (
    PHOTO_SCOPE,
    PhotoFetcherDep,
    PhotoResult,
    avatar_etags,
    avatar_url,
    store_photo,
)
from werkbank.core.color_themes import personal_theme, theme_settings
from werkbank.core.credentials import certificate_credential
from werkbank.core.deps import CurrentUserDep, DbDep, SettingsDep
from werkbank.core.groups import GroupCheckerDep, GroupCheckError
from werkbank.core.hidden_chars import strip_direction
from werkbank.core.models import AuthFlow, User
from werkbank.core.permissions import ADMIN_ROLE, effective_roles, set_permissions
from werkbank.core.roles import filter_known_roles
from werkbank.core.sessions import (
    SESSION_COOKIE,
    create_session,
    delete_session,
    hash_token,
    new_token,
    now_utc,
    sessions_ended,
)
from werkbank.core.user_agent import describe_device

AUTH_FLOW_COOKIE = "__Host-werkbank-auth"
AUTH_FLOW_MINUTES = 10
# Höchste Wartezeit je Versuch (MSAL macht zwei); ohne sie wartet MSAL unbegrenzt
ENTRA_TIMEOUT_SECONDS = 5
# Fehlercodes nach OAuth 2.0 und OpenID Connect; nur sie kommen ins Audit-Log
ERROR_CODES = frozenset(
    {
        "access_denied",
        "account_selection_required",
        "consent_required",
        "interaction_required",
        "invalid_client",
        "invalid_grant",
        "invalid_request",
        "invalid_resource",
        "invalid_scope",
        "login_required",
        "server_error",
        "temporarily_unavailable",
        "unauthorized_client",
        "unsupported_grant_type",
        "unsupported_response_type",
    }
)
# state oder nonce passt nicht, oder die Antwort hat nicht die erwartete Form
ANSWER_ERRORS = (
    ValueError,
    RuntimeError,
    AttributeError,
    TypeError,
    LookupError,
    ArithmeticError,
)
# Erlaubte Abweichung der Uhren bei der Gültigkeit des Tokens
CLOCK_SKEW_SECONDS = 300
OBJECT_ID = re.compile(r"[0-9A-Za-z-]{1,64}")

logger = logging.getLogger(__name__)

router = APIRouter()
# Test-Anmeldung: nur in Testumgebungen eingebunden (main.py), sonst gibt es den Pfad nicht
test_router = APIRouter()


class EntraClient(Protocol):
    """Die Teile von msal.ConfidentialClientApplication, die die Werkbank nutzt."""

    def initiate_auth_code_flow(
        self, scopes: list[str], redirect_uri: str | None = None, **kwargs: Any
    ) -> dict[str, Any]: ...

    def acquire_token_by_auth_code_flow(
        self, auth_code_flow: dict[str, Any], auth_response: dict[str, Any], **kwargs: Any
    ) -> dict[str, Any]: ...


def _client_credential(settings: Settings) -> str | dict[str, str]:
    """Zertifikat (bevorzugt) oder geheimer Clientschlüssel aus Docker-Secrets."""
    if settings.entra_client_key_file.exists() and settings.entra_client_cert_file.exists():
        return certificate_credential(
            settings.entra_client_key_file, settings.entra_client_cert_file
        )
    if settings.entra_client_secret_file.exists():
        return settings.entra_client_secret_file.read_text(encoding="utf-8").strip()
    raise RuntimeError("Kein Zertifikat und kein geheimer Clientschlüssel für Entra gefunden.")


def get_entra_client(settings: SettingsDep) -> EntraClient:
    """Erzeugt den MSAL-Client erst bei Bedarf (in Tests ersetzbar)."""
    import msal
    from msal.exceptions import MsalError

    credential = _client_credential(settings)
    try:
        client: EntraClient = msal.ConfidentialClientApplication(
            client_id=settings.entra_client_id,
            client_credential=credential,
            authority=f"https://login.microsoftonline.com/{settings.entra_tenant_id}",
            timeout=ENTRA_TIMEOUT_SECONDS,
        )
    except (MsalError, OSError, *ANSWER_ERRORS):
        # Entra nicht erreichbar oder falsch eingerichtet; hier fließt nichts aus der Anfrage ein
        logger.exception("Die Anmeldung über Entra ist nicht verfügbar.")
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "Die Anmeldung ist gerade nicht möglich."
        ) from None
    return client


EntraDep = Annotated[EntraClient, Depends(get_entra_client)]


def _set_cookie(response: Response, name: str, value: str, max_age: int) -> None:
    response.set_cookie(
        name, value, max_age=max_age, path="/", secure=True, httponly=True, samesite="lax"
    )


def _client_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def _safe_return_to(value: str | None) -> str:
    """Nur relative Pfade innerhalb der Werkbank (kein offener Redirect)."""
    if not value or not value.startswith("/") or value.startswith("//") or "\\" in value:
        return "/"
    # Steuerzeichen: Browser überspringen manche davon, die Datenbank lehnt NUL ab
    if any(unicodedata.category(char) == "Cc" for char in value):
        return "/"
    return value[:512]


def _error_code(value: object) -> str:
    """Fehlercode für das Audit-Log. Er kann aus der Adresse stammen, ist also frei wählbar."""
    return value if isinstance(value, str) and value in ERROR_CODES else "fehler_unbekannt"


def redeem_code(entra: EntraClient, flow: dict[str, Any], request: Request) -> dict[str, Any]:
    """Löst den Code bei Entra ein. Jeder Fehler kommt als fester Code in `error` zurück.

    Der Text der Ausnahmen enthält Werte aus der Adresse und kommt nicht ins Protokoll.
    """
    from msal.exceptions import MsalError

    try:
        result = entra.acquire_token_by_auth_code_flow(flow, dict(request.query_params))
    except (MsalError, OSError) as exc:
        # Status 5xx (MSAL), Netzfehler und Zeitüberschreitung (requests)
        logger.warning("Entra ist beim Einlösen nicht erreichbar: %s", type(exc).__name__)
        return {"error": "entra_nicht_erreichbar"}
    except ANSWER_ERRORS as exc:
        logger.warning("Ungültige Antwort bei der Anmeldung: %s", type(exc).__name__)
        return {"error": "antwort_ungueltig"}
    if not isinstance(result, dict):
        return {"error": "antwort_ungueltig"}
    if "error" in result:
        return {"error": _error_code(result["error"])}
    return result


def take_flow(db: Session, flow_id: str | None) -> AuthFlow | None:
    """Der begonnene Anmeldevorgang; genau einmal einlösbar, auch bei gleichzeitigen Anfragen."""
    if not flow_id:
        return None
    flow = db.scalar(
        delete(AuthFlow).where(AuthFlow.id_hash == hash_token(flow_id)).returning(AuthFlow)
    )
    if flow is not None:
        db.expunge(flow)
    db.commit()
    return flow if flow is not None and flow.expires_at >= now_utc() else None


def clean_claim(value: object, limit: int) -> str:
    """Text aus dem Token ohne Steuerzeichen und Ersatzzeichen (die Datenbank lehnt sie ab)."""
    kept = (char for char in str(value or "") if unicodedata.category(char) not in {"Cc", "Cs"})
    return "".join(kept)[:limit]


def token_matches(claims: dict[str, Any], settings: Settings) -> bool:
    """Ob das Token für diese Anwendung, von unserem Mandanten und noch gültig ist.

    MSAL prüft nur noch die nonce, den Rest überlässt es der Anwendung. Die Signatur bleibt
    ungeprüft: Das Token kommt per TLS direkt vom Token-Endpunkt (OpenID Connect Core 3.1.3.7).
    """
    tenant, audience = settings.entra_tenant_id, claims.get("aud")
    # Die Anwendungs-ID kann in der Konfiguration groß geschrieben sein
    if not isinstance(audience, str) or (
        audience.lower() != settings.entra_client_id.strip().lower()
    ):
        return False
    if (
        claims.get("tid") != tenant
        or claims.get("iss") != f"https://login.microsoftonline.com/{tenant}/v2.0"
    ):
        return False
    now = now_utc().timestamp()
    expires, not_before = claims.get("exp"), claims.get("nbf", 0)
    return (
        isinstance(expires, int)
        and isinstance(not_before, int)
        and not_before - CLOCK_SKEW_SECONDS <= now < expires + CLOCK_SKEW_SECONDS
    )


def _auth_time(claims: dict[str, Any]) -> datetime | None:
    """Zeitpunkt der letzten echten Anmeldung bei Entra (Claim auth_time), falls vorhanden.

    Ohne den Claim gilt der Zeitpunkt der Rückkehr. Mit dem Claim zählt eine stille Anmeldung
    über eine bestehende Entra-Sitzung nicht als frische Anmeldung (Step-up).
    """
    value = claims.get("auth_time")
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    try:
        moment = datetime.fromtimestamp(value, UTC)
    except OverflowError, OSError, ValueError:
        return None
    return min(moment, now_utc())


def _user_for_login(db: Session, oid: str, name: str, email: str | None) -> User:
    """Die Person, beim ersten Mal neu angelegt; gesperrt bis zum Ende der Transaktion.

    Gleichzeitige Anmeldungen derselben Person laufen so nacheinander: Die zweite findet den
    Eintrag der ersten vor, samt übernommener Rechte und Bild.
    """
    db.execute(
        insert(User)
        .values(entra_oid=oid, display_name=name, email=email)
        .on_conflict_do_nothing(index_elements=[User.entra_oid])
    )
    # NO KEY UPDATE: Einträge, die auf die Person verweisen, müssen darauf nicht warten
    return db.execute(
        select(User).where(User.entra_oid == oid).with_for_update(key_share=True)
    ).scalar_one()


def _start_session(
    request: Request,
    db: DbDep,
    settings: Settings,
    *,
    oid: str,
    name: str,
    email: str | None,
    token_roles: list[str],
    is_admin: bool,
    method: str,
    return_to: str,
    authenticated_at: datetime | None = None,
    photo: PhotoResult = None,
    replace_permissions: bool = False,
) -> RedirectResponse:
    """Legt bzw. aktualisiert die Person an, startet die Sitzung und protokolliert.

    Die Bereichsrechte stehen in der Datenbank. Die alten App-Rollen aus dem Token werden nur
    einmal übernommen, bei der ersten Anmeldung nach der Umstellung (permissions_since leer).
    Der Test-Login setzt die Rechte bei jeder Anmeldung neu (replace_permissions).
    """
    now = now_utc()
    # Eine bestehende Sitzung dieses Browsers endet: neue Anmeldung, neues Token.
    previous = request.cookies.get(SESSION_COOKIE)
    previous_user = delete_session(db, previous)
    user = _user_for_login(db, oid, name, email)
    user.display_name = name
    user.email = email
    user.last_login_at = now
    user.is_admin = is_admin
    taken_over = False
    if replace_permissions or user.permissions_since is None:
        set_permissions(user, token_roles, exact=replace_permissions)
        # Übernommene Rechte gelten als Abweichungen ohne Profil (core/profiles.py)
        user.permission_overrides = None
        taken_over = not replace_permissions
        if user.permissions_since is None:
            user.permissions_since = now
            user.permissions_origin = "app_rollen"
    else:
        user.last_roles = effective_roles(user)
    roles = effective_roles(user)
    db.flush()
    store_photo(db, user.id, photo)
    if previous_user is not None and previous_user != user.id:
        write_audit(
            db,
            module="kern",
            action="abmeldung",
            user_id=previous_user,
            ip=_client_ip(request),
            details={"grund": "andere_person_angemeldet"},
        )
    token = create_session(
        db,
        settings,
        user,
        roles,
        authenticated_at=authenticated_at or now,
        device=describe_device(request.headers.get("user-agent")),
    )
    write_audit(
        db,
        module="kern",
        action="anmeldung.erfolgreich",
        user_id=user.id,
        ip=_client_ip(request),
        details={
            "methode": method,
            "rollen": roles,
            "admin": is_admin,
            **({"app_rollen_uebernommen": user.permissions} if taken_over else {}),
        },
    )
    db.commit()
    if previous_user is not None:
        sessions_ended()
    response = RedirectResponse(return_to, status_code=status.HTTP_303_SEE_OTHER)
    _set_cookie(response, SESSION_COOKIE, token, settings.session_max_hours * 3600)
    response.delete_cookie(AUTH_FLOW_COOKIE, path="/", secure=True, httponly=True)
    return response


def _deny(request: Request, db: DbDep, reason: str) -> HTTPException:
    write_audit(
        db,
        module="kern",
        action="anmeldung.abgelehnt",
        result="abgelehnt",
        ip=_client_ip(request),
        details={"grund": reason},
    )
    db.commit()
    return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Anmeldung nicht möglich")


@router.get("/auth/login")
def login(
    request: Request,
    db: DbDep,
    settings: SettingsDep,
    entra: EntraDep,
    return_to: str | None = None,
    step_up: bool = False,
) -> RedirectResponse:
    """Leitet zur Anmeldung bei Entra weiter. Mit step_up fragt Entra die Anmeldung neu ab."""
    flow = entra.initiate_auth_code_flow(
        # User.Read braucht das Profilbild und die Prüfung der Gruppen (core/groups.py)
        scopes=(
            ["email", PHOTO_SCOPE]
            if settings.entra_profile_photo or settings.entra_groups_configured
            else ["email"]
        ),
        redirect_uri=f"{settings.public_url}/auth/callback",
        prompt="login" if step_up else None,
    )
    flow_id = new_token()
    db.execute(delete(AuthFlow).where(AuthFlow.expires_at < now_utc()))
    db.add(
        AuthFlow(
            id_hash=hash_token(flow_id),
            flow=flow,
            return_to=_safe_return_to(return_to),
            expires_at=now_utc() + timedelta(minutes=AUTH_FLOW_MINUTES),
        )
    )
    db.commit()
    response = RedirectResponse(flow["auth_uri"], status_code=status.HTTP_303_SEE_OTHER)
    _set_cookie(response, AUTH_FLOW_COOKIE, flow_id, AUTH_FLOW_MINUTES * 60)
    return response


@router.get("/auth/callback")
def callback(
    request: Request,
    db: DbDep,
    settings: SettingsDep,
    entra: EntraDep,
    photo_fetcher: PhotoFetcherDep,
    group_checker: GroupCheckerDep,
) -> RedirectResponse:
    """Rückkehr von Entra: Code einlösen, Token prüfen, Gruppen prüfen, Sitzung starten."""
    auth_flow = take_flow(db, request.cookies.get(AUTH_FLOW_COOKIE))
    if auth_flow is None:
        raise _deny(request, db, "anmeldevorgang_unbekannt_oder_abgelaufen")

    result = redeem_code(entra, auth_flow.flow, request)
    claims = result.get("id_token_claims")
    if "error" in result or not isinstance(claims, dict):
        raise _deny(request, db, result.get("error", "kein_id_token"))
    if claims.get("tid") != settings.entra_tenant_id:
        raise _deny(request, db, "falscher_mandant")
    if not token_matches(claims, settings):
        raise _deny(request, db, "token_ungueltig")
    oid = claims.get("oid")
    if not isinstance(oid, str) or not OBJECT_ID.fullmatch(oid):
        raise _deny(request, db, "keine_objekt_id")
    token_roles = filter_known_roles(claims.get("roles"))
    access_token = result.get("access_token")
    if settings.entra_groups_configured:
        admin_group = settings.entra_admin_group_id.strip().lower()
        access_group = settings.entra_access_group_id.strip().lower()
        if not isinstance(access_token, str) or not access_token:
            raise _deny(request, db, "kein_zugriffstoken")
        try:
            groups = group_checker(access_token, [admin_group, access_group])
        except GroupCheckError:
            raise _deny(request, db, "gruppen_nicht_pruefbar") from None
        is_admin = admin_group in groups
        if not is_admin and access_group not in groups:
            raise _deny(request, db, "keine_gruppe")
    else:
        # Übergang ohne Gruppen: Einlass und Verwaltung wie bisher über die App-Rollen
        if not token_roles:
            raise _deny(request, db, "keine_rolle")
        is_admin = ADMIN_ROLE in token_roles

    name = clean_claim(claims.get("name") or claims.get("preferred_username"), 1024)
    name = strip_direction(name)[:256] or "Unbekannt"
    email = clean_claim(claims.get("email") or claims.get("preferred_username"), 320) or None
    # Profilbild im Namen der Person holen. Ein Fehler dabei verhindert die Anmeldung nicht.
    photo: PhotoResult = None
    if settings.entra_profile_photo and isinstance(access_token, str) and access_token:
        photo = photo_fetcher(access_token)
    return _start_session(
        request,
        db,
        settings,
        oid=oid,
        name=name,
        email=email,
        token_roles=token_roles,
        is_admin=is_admin,
        method="entra",
        return_to=auth_flow.return_to,
        authenticated_at=_auth_time(claims),
        photo=photo,
    )


@router.post("/auth/logout")
def logout(request: Request, db: DbDep) -> RedirectResponse:
    """Beendet die Sitzung. Nur per POST mit eigener Origin: ein fremder Link oder eine
    Weiterleitung (GET) darf niemanden abmelden. Eine Front-Channel-Abmeldung von Entra
    wird nicht genutzt (siehe docs/entra-setup.md)."""
    token = request.cookies.get(SESSION_COOKIE)
    user_id = delete_session(db, token)
    # Nur eine Sitzung, die es gab: Ein erfundenes Cookie hinterlässt keinen Eintrag
    if user_id is not None:
        write_audit(db, module="kern", action="abmeldung", user_id=user_id, ip=_client_ip(request))
        db.commit()
        sessions_ended()
    # Die Anmeldeseite zeigt dann „Du bist abgemeldet“ (nur ein Hinweis, keine Daten)
    response = RedirectResponse("/?abgemeldet=1", status_code=status.HTTP_303_SEE_OTHER)
    response.delete_cookie(SESSION_COOKIE, path="/", secure=True, httponly=True)
    return response


# Nur Test-Login: „Was ist neu“ gilt für jede Version als gesehen
WHATS_NEW_SKIPPED = "*"


class TestLoginRequest(BaseModel):
    """Test-Login: nur in den Umgebungen test und development."""

    oid: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=256)
    email: str | None = Field(default=None, max_length=320)
    roles: list[str] = Field(default_factory=list)
    # Ohne Rollen anmelden wie ein Mitglied der Zugangs-Gruppe ohne Rechte
    access: bool = False
    # „Was ist neu“ nach der Anmeldung zeigen; sonst gilt es als gesehen, damit automatische
    # Tests nicht von einem Fenster abhängen, das nur bei großen Releases erscheint
    whats_new: bool = False
    # Anmeldung liegt so viele Minuten zurück (Tests der frischen Anmeldung)
    login_minutes_ago: int = Field(default=0, ge=0, le=600)


@test_router.post("/auth/test-login")
def test_login(
    request: Request, body: TestLoginRequest, db: DbDep, settings: SettingsDep
) -> RedirectResponse:
    """Anmeldung ohne Entra für automatische Tests. In Produktion nicht vorhanden (404)."""
    if not settings.enable_test_login or settings.environment not in ("test", "development"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND)
    roles = filter_known_roles(body.roles)
    if not roles and not body.access:
        raise _deny(request, db, "keine_rolle")
    response = _start_session(
        request,
        db,
        settings,
        oid=f"test:{body.oid}",
        name=body.name,
        email=body.email,
        token_roles=roles,
        is_admin=ADMIN_ROLE in roles,
        method="test",
        return_to="/",
        replace_permissions=True,
        authenticated_at=now_utc() - timedelta(minutes=body.login_minutes_ago)
        if body.login_minutes_ago
        else None,
    )
    person = db.scalar(select(User).where(User.entra_oid == f"test:{body.oid}"))
    if person is not None:
        if not body.whats_new:
            person.whats_new_seen = WHATS_NEW_SKIPPED
        elif person.whats_new_seen == WHATS_NEW_SKIPPED:
            person.whats_new_seen = None
        db.commit()
    return response


class MeResponse(BaseModel):
    user_id: str
    display_name: str
    email: str | None
    roles: list[str]
    authenticated_at: datetime
    session_expires_at: datetime
    avatar_url: str | None
    version: str
    # Release Notes („Neuigkeiten“, „Was ist neu“) für diese Person eingeschaltet
    release_notes: bool
    # Eigenes Farbtheme; None: Standard der Verwaltung (bzw. Wahl abgeschaltet)
    color_theme: str | None


@router.get("/api/me")
def me(user: CurrentUserDep, db: DbDep) -> MeResponse:
    """Angaben zur angemeldeten Person (für die Oberfläche)."""
    etag = avatar_etags(db, [user.user_id]).get(user.user_id)
    row = db.get(User, user.user_id)
    return MeResponse(
        release_notes=row.release_notes if row is not None else True,
        color_theme=personal_theme(row) if theme_settings(db)[1] else None,
        user_id=str(user.user_id),
        session_expires_at=user.expires_at.astimezone(UTC),
        avatar_url=avatar_url(user.user_id, etag),
        version=__version__,
        display_name=user.display_name,
        email=user.email,
        roles=list(user.roles),
        authenticated_at=user.authenticated_at.astimezone(UTC),
    )
