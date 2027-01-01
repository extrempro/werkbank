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
from tests.test_m365_api import stelle as stelle
from werkbank.core.models import AuditLog
from werkbank.modules.evergreen.models import EvEntry
from werkbank.modules.inventory.models import InventoryPosition
from werkbank.modules.m365_config.models import CfgChange, CfgSettingMeta, CfgSettingMetaHistory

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


def test_settings_bulk_meta_target_and_export(
    m365_db: Session,  # noqa: F811
    stelle: InventoryPosition,
) -> None:
    db = m365_db
    reviewer = client_for(["Config.Reviewer"], "m365-einstellungen-mehrfach")
    reader = client_for(["Config.Reader"], "m365-einstellungen-leser")
    found = reader.get(f"{BASE}/setting-ids").json()
    ids = found["ids"]
    assert found["total"] == len(ids) and len(ids) >= 2
    url = f"{BASE}/settings/bulk"

    crit = {"ids": ids, "field": "criticality", "value": "hoch"}
    preview = reviewer.post(f"{url}/preview", json=crit, headers=ORIGIN_HEADERS).json()
    assert preview["affected"] == len(ids)
    assert reviewer.post(f"{url}/apply", json=crit, headers=ORIGIN_HEADERS).json()[
        "affected"
    ] == len(ids)
    again = reviewer.post(f"{url}/preview", json=crit, headers=ORIGIN_HEADERS).json()
    assert again["affected"] == 0
    bad = {**crit, "value": "extrem"}
    assert reviewer.post(f"{url}/preview", json=bad, headers=ORIGIN_HEADERS).status_code == 422

    # Alter freier Text bleibt, bis jemand eine Stelle wählt; neuer Text wird abgelehnt
    legacy = db.get(CfgSettingMeta, ids[0])
    assert legacy is not None
    legacy.owner = "Team Beispiel"
    db.commit()
    text_only = {"ids": ids[:1], "field": "owner", "value": "Team Neu"}
    for step in ("preview", "apply"):
        refused = reviewer.post(f"{url}/{step}", json=text_only, headers=ORIGIN_HEADERS)
        assert refused.status_code == 422
    export = {"ids": ids[:1]}
    before = reader.post(f"{BASE}/settings/export", json=export, headers=ORIGIN_HEADERS)
    assert "Team Beispiel" in sheet(before.content)
    owner = {"ids": ids[:1], "field": "owner", "position_id": stelle.id}
    shown = reviewer.post(f"{url}/preview", json=owner, headers=ORIGIN_HEADERS).json()["samples"]
    assert (shown[0]["before"], shown[0]["after"]) == ("Team Beispiel", "MV-1 Identität")
    done = reviewer.post(f"{url}/apply", json=owner, headers=ORIGIN_HEADERS).json()
    assert done["affected"] == 1
    again = reviewer.post(f"{url}/preview", json=owner, headers=ORIGIN_HEADERS).json()
    assert again["affected"] == 0
    missing = {**owner, "position_id": stelle.id + 999}
    assert reviewer.post(f"{url}/preview", json=missing, headers=ORIGIN_HEADERS).status_code == 422
    target = {"ids": ids, "field": "target_current"}
    done = reviewer.post(f"{url}/apply", json=target, headers=ORIGIN_HEADERS).json()
    assert done["affected"] + done["skipped"] == len(ids)
    db.expire_all()
    meta = db.get(CfgSettingMeta, ids[0])
    assert meta is not None and meta.criticality == "hoch"
    assert (meta.owner_position_id, meta.owner) == (stelle.id, None)
    fields = set(
        db.scalars(
            select(CfgSettingMetaHistory.field).where(CfgSettingMetaHistory.setting_id == ids[0])
        )
    )
    assert {"kritikalitaet", "verantwortlich"} <= fields
    # Soll-Wert = aktueller Wert: weicht danach nicht ab
    deviating = reader.get(f"{BASE}/setting-ids", params={"only_deviating": True}).json()
    assert not set(deviating["ids"]) & set(ids[: done["affected"]])
    assert reader.post(f"{url}/apply", json=crit, headers=ORIGIN_HEADERS).status_code == 403
    assert db.scalar(select(AuditLog.id).where(AuditLog.action == "metadaten.mehrfach_geaendert"))
    exported = reader.post(f"{BASE}/settings/export", json={"ids": ids[:1]}, headers=ORIGIN_HEADERS)
    assert exported.status_code == 200
    content = sheet(exported.content)
    assert "MV-1 Identität" in content and "Uwe Muster" in content
    cleared = {"ids": ids[:1], "field": "owner"}
    assert (
        reviewer.post(f"{url}/apply", json=cleared, headers=ORIGIN_HEADERS).json()["affected"] == 1
    )
    db.expire_all()
    assert meta.owner_position_id is None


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

    # Notiz an mehrere: abgeschlossene gehen nicht, neue werden „bearbeitet“
    client.post(f"{url}/apply", json=close | {"ids": ids[:1]}, headers=HEADERS)
    assert (
        client.post(f"{url}/preview", json={"ids": ids, "action": "notiz"}, headers=HEADERS)
    ).status_code == 422
    noted = {"ids": ids, "action": "notiz", "note": "Mit dem Team besprochen"}
    preview = client.post(f"{url}/preview", json=noted, headers=HEADERS).json()
    assert preview["affected"] == 2
    assert {
        "kind": "nicht_moeglich",
        "count": 1,
        "reason": "abgeschlossen, erst wieder öffnen",
    } in preview["groups"]
    assert client.post(f"{url}/apply", json=noted, headers=HEADERS).json()["affected"] == 2
    # Als gelesen: nur neue Einträge ändern sich
    fresh = new_entry(client, "Neuerung neu")
    read = {"ids": [*ids, fresh], "action": "gelesen"}
    done = client.post(f"{url}/apply", json=read, headers=HEADERS).json()
    assert (done["affected"], done["unchanged"]) == (1, 3)
    db.expire_all()
    assert db.get(EvEntry, fresh).status == "bearbeitet"  # type: ignore[union-attr]

    db.execute(update(EvEntry).values(topic=None))
    db.commit()
    exported = reader.post("/api/evergreen/entries/export", json={"state": "alle"}, headers=HEADERS)
    assert exported.status_code == 200
    assert "Neuerung 0" in sheet(exported.content)
