"""M365-Änderungen und Evergreen: Sortieren, Mehrfachbewertung, Mehrfachbearbeitung, Export."""

import io
import zipfile

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from tests.test_evergreen_api import HEADERS, editor, new_entry
from tests.test_evergreen_api import client_for as ev_client
from tests.test_evergreen_api import db as ev_db  # noqa: F401
from tests.test_m365_api import BASE, ORIGIN, client_for
from tests.test_m365_api import db as m365_db  # noqa: F401
from werkbank.core.models import AuditLog
from werkbank.modules.evergreen.models import EvEntry
from werkbank.modules.m365_config.models import CfgChange, CfgSettingMeta

ORIGIN_HEADERS = {"Origin": ORIGIN}


def sheet(content: bytes) -> str:
    with zipfile.ZipFile(io.BytesIO(content)) as archive:
        return archive.read("xl/worksheets/sheet1.xml").decode()


def test_changes_sort_bulk_review_and_export(m365_db: Session) -> None:  # noqa: F811
    db = m365_db
    reviewer = client_for(["Config.Reviewer"], "m365-mehrfach")
    reader = client_for(["Config.Reader"], "m365-mehrfach-leser")
    listed = reader.get(f"{BASE}/changes", params={"sort": "einstellung-auf"}).json()
    paths = [entry["path"] for entry in listed["entries"]]
    assert paths == sorted(paths, key=str.casefold) or paths == sorted(paths)
    assert listed["total"] == 3 and len(listed["ids"]) == 3
    assert reader.get(f"{BASE}/changes", params={"sort": "x;y"}).status_code == 422

    ids = listed["ids"]
    # Eine Einstellung ist kritisch: „gewollt“ ohne Kommentar geht dort nicht
    first = db.get(CfgChange, ids[0])
    assert first is not None
    db.merge(CfgSettingMeta(setting_id=first.setting_id, criticality="hoch"))
    db.commit()
    body = {"ids": ids, "status": "gewollt"}
    preview = reviewer.post(
        f"{BASE}/changes/bulk/preview", json=body, headers=ORIGIN_HEADERS
    ).json()
    assert preview["affected"] == 2
    assert {
        "kind": "nicht_moeglich",
        "count": 1,
        "reason": "Kritikalität „Hoch“ braucht einen Kommentar",
    } in preview["groups"]
    done = reviewer.post(f"{BASE}/changes/bulk/apply", json=body, headers=ORIGIN_HEADERS).json()
    assert (done["affected"], done["skipped"]) == (2, 1)
    db.expire_all()
    assert db.get(CfgChange, ids[0]).status == "offen"  # type: ignore[union-attr]
    unwanted = {"ids": ids, "status": "ungewollt"}
    assert (
        reviewer.post(f"{BASE}/changes/bulk/preview", json=unwanted, headers=ORIGIN_HEADERS)
    ).status_code == 422
    assert (
        reader.post(f"{BASE}/changes/bulk/apply", json=body, headers=ORIGIN_HEADERS)
    ).status_code == 403
    assert db.scalar(select(AuditLog.id).where(AuditLog.action == "aenderung.mehrfach_bewertet"))

    exported = reader.post(
        f"{BASE}/changes/export", json={"status": "gewollt"}, headers=ORIGIN_HEADERS
    )
    assert exported.status_code == 200
    text = sheet(exported.content)
    assert "Bewertung" in text and "gewollt" in text


def test_evergreen_bulk_close_reopen_topic_and_export(ev_db: Session) -> None:  # noqa: F811
    db = ev_db
    client = editor()
    reader = ev_client(["Evergreen.Reader"], "ev-leser")
    ids = [new_entry(client, f"Neuerung {n}") for n in range(3)]
    listed = client.get("/api/evergreen/entries").json()
    assert sorted(listed["ids"]) == sorted(ids)

    url = "/api/evergreen/entries/bulk"
    close = {"ids": ids[:2], "action": "abschliessen", "note": "Erledigt"}
    preview = client.post(f"{url}/preview", json=close, headers=HEADERS).json()
    assert preview["affected"] == 2
    assert client.post(f"{url}/apply", json=close, headers=HEADERS).json()["affected"] == 2
    db.expire_all()
    assert [db.get(EvEntry, i).status for i in ids] == [  # type: ignore[union-attr]
        "abgeschlossen",
        "abgeschlossen",
        "neu",
    ]
    reopen = {"ids": ids, "action": "oeffnen"}
    done = client.post(f"{url}/apply", json=reopen, headers=HEADERS).json()
    assert (done["affected"], done["unchanged"]) == (2, 1)

    topic = {"ids": ids, "action": "kategorie", "topic": "teams"}
    assert client.post(f"{url}/apply", json=topic, headers=HEADERS).json()["affected"] == 3
    bad = {**topic, "topic": "gibtsnicht"}
    assert client.post(f"{url}/preview", json=bad, headers=HEADERS).status_code == 422
    assert reader.post(f"{url}/apply", json=topic, headers=HEADERS).status_code == 403

    db.execute(update(EvEntry).values(topic=None))
    db.commit()
    exported = reader.post("/api/evergreen/entries/export", json={"state": "alle"}, headers=HEADERS)
    assert exported.status_code == 200
    assert "Neuerung 0" in sheet(exported.content)
