import threading
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from functools import partial
from typing import Annotated, Any, cast
from unittest.mock import Mock

import pytest
from fastapi import Depends, FastAPI, HTTPException
from fastapi.testclient import TestClient
from msal.exceptions import MsalServiceError
from msal.oauth2cli.oidc import Client as OidcClient
from requests import ConnectTimeout
from requests import Response as HttpAnswer
from sqlalchemy import delete, event, select, update
from sqlalchemy.orm import Session

from tests.conftest import token_claims
from werkbank.config import Settings
from werkbank.core.auth import AUTH_FLOW_COOKIE, get_entra_client, token_matches
from werkbank.core.avatar import Photo, get_photo_fetcher
from werkbank.core.deps import require_roles
from werkbank.core.models import AuditLog, User, UserAvatar, UserSession
from werkbank.core.roles import Role, filter_known_roles
from werkbank.core.sessions import SESSION_COOKIE, CurrentUser, hash_token, now_utc
from werkbank.db import get_engine
from werkbank.main import create_app

ORIGIN = "https://testserver"
TENANT = "00000000-0000-0000-0000-00000000aaaa"


def make_settings(**overrides: Any) -> Settings:
    values: dict[str, Any] = {
        "public_url": ORIGIN,
        "environment": "test",
        "enable_test_login": True,
        "entra_tenant_id": TENANT,
        "entra_client_id": "00000000-0000-0000-0000-00000000bbbb",
    }
    values.update(overrides)
    return Settings(**values)


AdminUser = Annotated[CurrentUser, Depends(require_roles(Role.WERKBANK_ADMIN))]


def make_app(settings: Settings | None = None) -> FastAPI:
    app = create_app(settings or make_settings())

    @app.get("/api/nur-admin")
    def nur_admin(user: AdminUser) -> dict[str, str]:
        return {"name": user.display_name}

    return app


def client_for(app: FastAPI) -> TestClient:
    return TestClient(app, base_url=ORIGIN, follow_redirects=False)


def login_as(client: TestClient, roles: list[str], oid: str = "person-1") -> None:
    response = client.post(
        "/auth/test-login",
        json={"oid": oid, "name": "Erika Beispiel", "email": "erika@example.com", "roles": roles},
        headers={"Origin": ORIGIN},
    )
    assert response.status_code == 303, response.text


# --- ohne Datenbank -------------------------------------------------------------------


def test_filter_known_roles() -> None:
    result = filter_known_roles(["Config.Reader", "Unbekannt", "Config.Reader", 5])
    assert result == ["Config.Reader"]
    assert filter_known_roles("Werkbank.Admin") == []
    assert filter_known_roles(None) == []


def test_test_login_not_allowed_in_production() -> None:
    with pytest.raises(RuntimeError):
        create_app(make_settings(environment="production", enable_test_login=True))


def test_test_login_hidden_when_disabled() -> None:
    client = client_for(make_app(make_settings(enable_test_login=False)))
    response = client.post(
        "/auth/test-login",
        json={"oid": "x", "name": "x", "roles": ["Werkbank.Admin"]},
        headers={"Origin": ORIGIN},
    )
    # Der Pfad ist gar nicht eingebunden (Nachprüfung E10); auch falsche Eingaben verraten ihn nicht
    assert response.status_code in (404, 405)
    invalid = client.post("/auth/test-login", json={}, headers={"Origin": ORIGIN})
    assert invalid.status_code == response.status_code


def test_post_without_origin_is_rejected() -> None:
    client = client_for(make_app())
    response = client.post("/auth/test-login", json={"oid": "x", "name": "x", "roles": []})
    assert response.status_code == 403


def test_post_with_foreign_origin_is_rejected() -> None:
    client = client_for(make_app())
    response = client.post(
        "/auth/test-login",
        json={"oid": "x", "name": "x", "roles": []},
        headers={"Origin": "https://angreifer.example.com"},
    )
    assert response.status_code == 403


def test_me_requires_login() -> None:
    client = client_for(make_app())
    assert client.get("/api/me").status_code == 401


# --- mit Datenbank --------------------------------------------------------------------


@pytest.mark.db
def test_test_login_creates_session_and_me_works(migrated_db: None) -> None:
    client = client_for(make_app())
    login_as(client, ["Config.Reader", "Unbekannt"])
    cookie = client.cookies.get(SESSION_COOKIE)
    assert cookie
    me = client.get("/api/me")
    assert me.status_code == 200
    assert me.json()["display_name"] == "Erika Beispiel"
    assert me.json()["roles"] == ["Config.Reader"]


@pytest.mark.db
def test_login_without_known_role_is_denied(migrated_db: None, db_session: Session) -> None:
    client = client_for(make_app())
    response = client.post(
        "/auth/test-login",
        json={"oid": "ohne-rolle", "name": "Ohne Rolle", "roles": ["Irgendwas"]},
        headers={"Origin": ORIGIN},
    )
    assert response.status_code == 403
    actions = db_session.scalars(select(AuditLog.action)).all()
    assert "anmeldung.abgelehnt" in actions


@pytest.mark.db
def test_role_check(migrated_db: None) -> None:
    client = client_for(make_app())
    login_as(client, ["Config.Reader"], oid="leser")
    assert client.get("/api/nur-admin").status_code == 403
    admin = client_for(make_app())
    login_as(admin, ["Werkbank.Admin"], oid="admin")
    assert admin.get("/api/nur-admin").status_code == 200


@pytest.mark.db
def test_logout_ends_session(migrated_db: None, db_session: Session) -> None:
    client = client_for(make_app())
    login_as(client, ["Config.Reader"], oid="abmelden")
    token = client.cookies.get(SESSION_COOKIE) or ""
    # Ein fremder Link (GET) oder ein POST von fremder Seite meldet niemanden ab
    assert client.get("/auth/logout", follow_redirects=False).status_code == 405
    foreign = client.post("/auth/logout", headers={"Origin": "https://evil.example"})
    assert foreign.status_code == 403
    assert client.get("/api/me").status_code == 200
    response = client.post("/auth/logout", headers={"Origin": ORIGIN})
    assert response.status_code == 303
    # Die Anmeldeseite zeigt danach „Du bist abgemeldet“
    assert response.headers["location"] == "/?abgemeldet=1"
    stored = db_session.scalars(
        select(UserSession).where(UserSession.token_hash == hash_token(token))
    ).all()
    assert stored == []
    # Das Audit-Log nennt die Person
    me = db_session.scalar(select(User.id).where(User.entra_oid == "test:abmelden"))
    assert me is not None
    assert _logouts(db_session, me) == 1


def _logouts(db: Session, user_id: uuid.UUID | None) -> int:
    entries = db.scalars(
        select(AuditLog.id).where(AuditLog.action == "abmeldung", AuditLog.user_id == user_id)
    )
    return len(entries.all())


@pytest.mark.db
def test_logout_without_session_leaves_no_entry(migrated_db: None, db_session: Session) -> None:
    before = _logouts(db_session, None)
    for cookie in ({}, {"Cookie": f"{SESSION_COOKIE}=erfunden"}):
        response = client_for(make_app()).post("/auth/logout", headers={"Origin": ORIGIN, **cookie})
        assert response.status_code == 303
    db_session.rollback()
    assert _logouts(db_session, None) == before


@pytest.mark.db
def test_parallel_logouts_leave_one_entry(migrated_db: None, db_session: Session) -> None:
    client = client_for(make_app())
    login_as(client, [Role.CONFIG_READER], oid="doppelt-abmelden")
    headers = {"Origin": ORIGIN, "Cookie": f"{SESSION_COOKIE}={client.cookies[SESSION_COOKIE]}"}
    answers = _together(
        lambda: client_for(cast(FastAPI, client.app)).post("/auth/logout", headers=headers)
    )
    assert answers == {303}
    me = db_session.scalar(select(User.id).where(User.entra_oid == "test:doppelt-abmelden"))
    assert _logouts(db_session, me) == 1


def _together(request: Callable[[], Any], times: int = 8) -> set[int]:
    """Dieselbe Anfrage gleichzeitig; liefert die vorgekommenen Statuscodes."""
    start = threading.Barrier(times)

    def run(_: int) -> int:
        start.wait()
        return int(request().status_code)

    with ThreadPoolExecutor(times) as pool:
        return set(pool.map(run, range(times)))


@pytest.mark.db
def test_parallel_first_logins_create_one_person(migrated_db: None, db_session: Session) -> None:
    app = make_app()
    for number in range(4):
        oid = f"neu-{number}"
        body = {"oid": oid, "name": "Neue Person", "roles": ["Config.Reader"]}
        headers = {"Origin": ORIGIN}
        assert _together(
            partial(client_for(app).post, "/auth/test-login", json=body, headers=headers)
        ) == {303}
        people = db_session.scalars(select(User).where(User.entra_oid == f"test:{oid}")).all()
        assert len(people) == 1
        sessions = select(UserSession).where(UserSession.user_id == people[0].id)
        assert len(db_session.scalars(sessions).all()) == 8


@pytest.mark.db
def test_parallel_first_logins_with_photo(migrated_db: None, db_session: Session) -> None:
    """Rückkehr von Entra: Rechte werden einmal übernommen, das Bild einmal gespeichert."""
    oid = "33333333-3333-3333-3333-333333333333"
    app = make_app(make_settings(entra_profile_photo=True))
    fake = FakeEntra(good_claims(oid=oid), graph="zugriff")
    app.dependency_overrides[get_entra_client] = lambda: fake
    app.dependency_overrides[get_photo_fetcher] = lambda: lambda _token: Photo("image/png", b"bild")
    clients = [client_for(app) for _ in range(8)]
    for client in clients:
        assert client.get("/auth/login").status_code == 303
    waiting = iter(clients)
    assert _together(lambda: next(waiting).get("/auth/callback", params={"code": "x"})) == {303}
    person = db_session.scalars(select(User).where(User.entra_oid == oid)).one()
    assert person.permissions == ["Evergreen.Reader"]
    entries = db_session.scalars(
        select(AuditLog).where(
            AuditLog.action == "anmeldung.erfolgreich", AuditLog.user_id == person.id
        )
    ).all()
    assert len(entries) == 8
    assert sum("app_rollen_uebernommen" in (entry.details or {}) for entry in entries) == 1
    # Andere Tests erwarten noch kein Bild
    db_session.execute(delete(UserAvatar).where(UserAvatar.user_id == person.id))
    db_session.commit()


@pytest.mark.db
@pytest.mark.parametrize("idle", [False, True])
def test_session_ended_during_request_is_401(
    migrated_db: None, db_session: Session, idle: bool
) -> None:
    """Endet die Sitzung zwischen Lesen und Aktualisieren, gilt die Anfrage als nicht angemeldet."""
    app = make_app()
    client = client_for(app)
    login_as(client, [Role.CONFIG_READER], oid="person-gleichzeitig")
    token_hash = hash_token(client.cookies[SESSION_COOKIE])
    if idle:
        db_session.execute(
            update(UserSession)
            .where(UserSession.token_hash == token_hash)
            .values(last_seen_at=now_utc() - timedelta(minutes=31))
        )
        db_session.commit()
    ended: list[bool] = []

    def end_after_read(conn: Any, cursor: Any, statement: str, *_: Any) -> None:
        if not ended and statement.startswith("SELECT") and "user_sessions.token_hash" in statement:
            ended.append(True)
            db_session.execute(delete(UserSession).where(UserSession.token_hash == token_hash))
            db_session.commit()

    event.listen(get_engine(), "after_cursor_execute", end_after_read)
    try:
        response = client.get("/api/me")
    finally:
        event.remove(get_engine(), "after_cursor_execute", end_after_read)
    assert ended
    assert response.status_code == 401
    assert response.json() == {"detail": "Nicht angemeldet"}


@pytest.mark.db
def test_idle_timeout(migrated_db: None, db_session: Session) -> None:
    client = client_for(make_app())
    login_as(client, ["Config.Reader"], oid="leerlauf")
    db_session.execute(update(UserSession).values(last_seen_at=now_utc() - timedelta(hours=1)))
    db_session.commit()
    assert client.get("/api/me").status_code == 401


@pytest.mark.db
def test_session_token_not_stored_in_plain_text(migrated_db: None, db_session: Session) -> None:
    client = client_for(make_app())
    login_as(client, ["Config.Reader"], oid="hash")
    token = client.cookies.get(SESSION_COOKIE)
    hashes = db_session.scalars(select(UserSession.token_hash)).all()
    assert token not in hashes


class FakeEntra:
    """Ersetzt MSAL im Test."""

    def __init__(
        self, claims: dict[str, Any] | None = None, error: str | None = None, graph: str = ""
    ) -> None:
        self.graph = graph
        self.claims = claims
        self.error = error

    def initiate_auth_code_flow(
        self, scopes: list[str], redirect_uri: str | None = None, **kwargs: Any
    ) -> dict[str, Any]:
        return {"auth_uri": "https://login.example.com/authorize", "state": "abc"}

    def acquire_token_by_auth_code_flow(
        self, auth_code_flow: dict[str, Any], auth_response: dict[str, Any], **kwargs: Any
    ) -> dict[str, Any]:
        if self.error is not None:
            return {"error": self.error}
        token = {"access_token": self.graph} if self.graph else {}
        return {"id_token_claims": self.claims, **token}


def entra_app(fake: FakeEntra) -> TestClient:
    app = make_app()
    app.dependency_overrides[get_entra_client] = lambda: fake
    return client_for(app)


def good_claims(**overrides: Any) -> dict[str, Any]:
    claims: dict[str, Any] = {
        "tid": TENANT,
        "oid": "11111111-1111-1111-1111-111111111111",
        "name": "Max Beispiel",
        "preferred_username": "max@example.com",
        "roles": ["Evergreen.Reader"],
        **token_claims(TENANT, "00000000-0000-0000-0000-00000000bbbb"),
    }
    claims.update(overrides)
    return claims


@pytest.mark.db
def test_entra_login_flow(migrated_db: None) -> None:
    client = entra_app(FakeEntra(good_claims()))
    start = client.get("/auth/login", params={"return_to": "/evergreen"})
    assert start.status_code == 303
    assert start.headers["location"] == "https://login.example.com/authorize"
    back = client.get("/auth/callback", params={"code": "x", "state": "abc"})
    assert back.status_code == 303
    assert back.headers["location"] == "/evergreen"
    assert client.get("/api/me").json()["roles"] == ["Evergreen.Reader"]


@pytest.mark.db
def test_entra_wrong_tenant_is_denied(migrated_db: None) -> None:
    client = entra_app(FakeEntra(good_claims(tid="fremder-mandant")))
    client.get("/auth/login")
    assert client.get("/auth/callback", params={"code": "x"}).status_code == 403


@pytest.mark.db
@pytest.mark.parametrize(
    "changed",
    [
        {"aud": "fremde-anwendung"},
        {"aud": ["00000000-0000-0000-0000-00000000bbbb", "fremd"]},
        {"iss": "https://login.microsoftonline.com/fremd/v2.0"},
        {"exp": 1_700_000_000},
        {"exp": None},
        {"exp": "4102444800"},
        {"nbf": 4_102_444_800},
        {"nbf": "x"},
    ],
)
def test_token_for_others_or_expired_is_denied(
    migrated_db: None, db_session: Session, changed: dict[str, Any]
) -> None:
    client = entra_app(FakeEntra(good_claims(**changed)))
    client.get("/auth/login")
    before = _reasons(db_session).count("token_ungueltig")
    db_session.rollback()
    assert client.get("/auth/callback", params={"code": "x"}).status_code == 403
    assert _reasons(db_session).count("token_ungueltig") == before + 1


def test_client_id_in_capitals_is_fine() -> None:
    settings = make_settings(entra_client_id=" 00000000-0000-0000-0000-00000000BBBB ")
    assert token_matches(good_claims(), settings)


@pytest.mark.db
def test_small_clock_difference_is_fine(migrated_db: None) -> None:
    now = int(now_utc().timestamp())
    for changed in ({"exp": now - 60}, {"nbf": now + 60}):
        client = entra_app(FakeEntra(good_claims(**changed)))
        client.get("/auth/login")
        assert client.get("/auth/callback", params={"code": "x"}).status_code == 303


@pytest.mark.db
def test_entra_without_role_is_denied(migrated_db: None) -> None:
    client = entra_app(FakeEntra(good_claims(roles=[])))
    client.get("/auth/login")
    assert client.get("/auth/callback", params={"code": "x"}).status_code == 403


@pytest.mark.db
def test_entra_error_is_denied(migrated_db: None) -> None:
    client = entra_app(FakeEntra(error="invalid_grant"))
    client.get("/auth/login")
    assert client.get("/auth/callback", params={"code": "x"}).status_code == 403


@pytest.mark.db
def test_callback_without_flow_is_denied(migrated_db: None) -> None:
    client = entra_app(FakeEntra(good_claims()))
    assert client.get("/auth/callback", params={"code": "x"}).status_code == 403


def _reasons(db: Session) -> list[Any]:
    entries = db.scalars(select(AuditLog).where(AuditLog.action == "anmeldung.abgelehnt"))
    return [(entry.details or {}).get("grund") for entry in entries]


class MsalEntra(FakeEntra):
    """Prüft state wie MSAL, ohne Verbindung zu Entra."""

    def __init__(self) -> None:
        super().__init__()
        self.client = OidcClient(
            {
                "authorization_endpoint": "https://login.example.com/authorize",
                "token_endpoint": "https://login.example.com/token",
            },
            "00000000-0000-0000-0000-00000000bbbb",
        )

    def initiate_auth_code_flow(
        self, scopes: list[str], redirect_uri: str | None = None, **kwargs: Any
    ) -> dict[str, Any]:
        return dict(self.client.initiate_auth_code_flow(["openid"], redirect_uri=redirect_uri))

    def acquire_token_by_auth_code_flow(
        self, auth_code_flow: dict[str, Any], auth_response: dict[str, Any], **kwargs: Any
    ) -> dict[str, Any]:
        return dict(self.client.obtain_token_by_auth_code_flow(auth_code_flow, auth_response))


@pytest.mark.db
@pytest.mark.parametrize(
    "answer",
    [{"code": "x", "state": "a\r\nGEFAELSCHT"}, {"code": "x"}, {}],
    ids=["falscher state", "ohne state", "leer"],
)
def test_invalid_answer_is_denied(
    migrated_db: None,
    db_session: Session,
    caplog: pytest.LogCaptureFixture,
    answer: dict[str, str],
) -> None:
    client = entra_app(MsalEntra())
    client.get("/auth/login")
    before = _reasons(db_session).count("antwort_ungueltig")
    db_session.rollback()
    assert client.get("/auth/callback", params=answer).status_code == 403
    assert _reasons(db_session).count("antwort_ungueltig") == before + 1
    assert "GEFAELSCHT" not in caplog.text


@pytest.mark.db
@pytest.mark.parametrize(
    "error", ["Frei gewählter Text", "keine_gruppe", "a\x00b", "a" * 65, "a\n", ""]
)
def test_free_text_as_error_code_is_not_stored(
    migrated_db: None, db_session: Session, error: str
) -> None:
    client = entra_app(FakeEntra(error=error))
    client.get("/auth/login")
    before = _reasons(db_session).count("fehler_unbekannt")
    db_session.rollback()
    assert client.get("/auth/callback", params={"code": "x"}).status_code == 403
    assert _reasons(db_session).count("fehler_unbekannt") == before + 1


@pytest.mark.db
@pytest.mark.parametrize(
    ("raised", "reason"),
    [
        (MsalServiceError(error="503", error_description="Störung"), "entra_nicht_erreichbar"),
        (ConnectTimeout("Zeit"), "entra_nicht_erreichbar"),
        (AttributeError("Liste statt Objekt"), "antwort_ungueltig"),
        (IndexError("kein Punkt"), "antwort_ungueltig"),
        (OverflowError("unendlich"), "antwort_ungueltig"),
    ],
)
def test_broken_answer_from_entra_is_denied(
    migrated_db: None, db_session: Session, raised: Exception, reason: str
) -> None:
    fake = FakeEntra()
    client = entra_app(fake)
    client.get("/auth/login")
    before = _reasons(db_session).count(reason)
    db_session.rollback()
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(fake, "acquire_token_by_auth_code_flow", Mock(side_effect=raised))
        assert client.get("/auth/callback", params={"code": "x"}).status_code == 403
    assert _reasons(db_session).count(reason) == before + 1


@pytest.mark.db
def test_unreadable_claims_from_entra(migrated_db: None, db_session: Session) -> None:
    for oid in ("a" * 65, "a\x00b", "\ud800"):
        client = entra_app(FakeEntra(good_claims(oid=oid)))
        client.get("/auth/login")
        assert client.get("/auth/callback", params={"code": "x"}).status_code == 403
    oid = "22222222-2222-2222-2222-222222222224"
    claims = good_claims(oid=oid, name="Max\x00 Bei\ud800spiel", email="max\x00@example.com")
    client = entra_app(FakeEntra(claims))
    client.get("/auth/login")
    assert client.get("/auth/callback", params={"code": "x"}).status_code == 303
    user = db_session.scalars(select(User).where(User.entra_oid == oid)).one()
    assert (user.display_name, user.email) == ("Max Beispiel", "max@example.com")


@pytest.mark.db
def test_login_can_be_redeemed_once(migrated_db: None) -> None:
    app = entra_app(FakeEntra(good_claims(oid="22222222-2222-2222-2222-222222222225"))).app
    for _ in range(4):
        first = client_for(cast(FastAPI, app))
        first.get("/auth/login")
        cookie = {"Cookie": f"{AUTH_FLOW_COOKIE}={first.cookies[AUTH_FLOW_COOKIE]}"}
        codes: list[int] = []

        def redeem(headers: dict[str, str] = cookie, seen: list[int] = codes) -> Any:
            answer = client_for(cast(FastAPI, app)).get("/auth/callback?code=x", headers=headers)
            seen.append(answer.status_code)
            return answer

        _together(redeem)
        assert sorted(codes) == [303] + [403] * 7


def test_entra_client_waits_only_briefly(monkeypatch: pytest.MonkeyPatch) -> None:
    create = Mock()
    monkeypatch.setattr("msal.ConfidentialClientApplication", create)
    monkeypatch.setattr("werkbank.core.auth._client_credential", lambda _settings: "test")
    get_entra_client(make_settings())
    assert create.call_args.kwargs["timeout"] == 5


@pytest.mark.parametrize(("code", "body"), [(503, ""), (200, "{}"), (200, "[]"), (400, "x")])
def test_login_while_entra_is_down(monkeypatch: pytest.MonkeyPatch, code: int, body: str) -> None:
    """Mit der echten MSAL-Klasse, nur die Antwort von Entra ist nachgestellt."""
    monkeypatch.setattr("werkbank.core.auth._client_credential", lambda _settings: "test")
    monkeypatch.setattr("requests.Session.request", lambda *_a, **_k: _http(code, body))
    with pytest.raises(HTTPException) as failed:
        get_entra_client(make_settings())
    assert failed.value.status_code == 503


def _http(code: int, body: str) -> HttpAnswer:
    answer = HttpAnswer()
    answer.status_code, answer._content = code, body.encode()
    return answer


@pytest.mark.db
def test_return_to_with_control_characters_is_ignored(migrated_db: None) -> None:
    client = entra_app(FakeEntra(good_claims(oid="22222222-2222-2222-2222-222222222223")))
    for target in ("/\x00", "/\t/angreifer.example.com", "/a\r\nb"):
        assert client.get("/auth/login", params={"return_to": target}).status_code == 303
        back = client.get("/auth/callback", params={"code": "x"})
        assert back.headers["location"] == "/"


@pytest.mark.db
def test_login_as_other_person_logs_the_ended_session(
    migrated_db: None, db_session: Session
) -> None:
    client = client_for(make_app())
    login_as(client, ["Config.Reader"], oid="wechsel-a")
    login_as(client, ["Config.Reader"], oid="wechsel-a")
    login_as(client, ["Config.Reader"], oid="wechsel-b")
    entries = db_session.execute(
        select(User.entra_oid, AuditLog.details)
        .join(User, User.id == AuditLog.user_id)
        .where(AuditLog.action == "abmeldung", User.entra_oid.like("test:wechsel-%"))
    ).all()
    # Nur beim Wechsel; dieselbe Person erneut angemeldet steht schon als Anmeldung da
    assert [tuple(entry) for entry in entries] == [
        ("test:wechsel-a", {"grund": "andere_person_angemeldet"})
    ]


@pytest.mark.db
def test_open_redirect_is_prevented(migrated_db: None) -> None:
    client = entra_app(FakeEntra(good_claims(oid="22222222-2222-2222-2222-222222222222")))
    client.get("/auth/login", params={"return_to": "//angreifer.example.com"})
    back = client.get("/auth/callback", params={"code": "x"})
    assert back.headers["location"] == "/"
