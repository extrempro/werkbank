"""Gemeinsame Bausteine der Mehrfachbearbeitung (design.md „Mehrfachbearbeitung und Export“).

Jede Liste mit Mehrfachaktion hat zwei Endpunkte mit derselben Anfrage: Vorschau (ändert nichts)
und Ausführen. Die Vorschau sortiert jeden Eintrag in eine Folge: aendern, gleich (ist schon so),
nicht_moeglich (mit Grund) oder loeschen. Ausgeführt wird nur, was in der Vorschau „aendern“ bzw.
„loeschen“ ist; übersprungen wird der Rest, ohne alles abzubrechen.
"""

from dataclasses import dataclass, field
from typing import Annotated

from pydantic import BaseModel, Field

# Höchstzahl je Anfrage und Zahl der Beispiele in der Vorschau
MAX_IDS = 5000
SAMPLES = 10
# Größte Kennung in der Datenbank (Integer); darüber gäbe es einen Serverfehler statt 422
MAX_DB_ID = 2_147_483_647
BulkId = Annotated[int, Field(ge=1, le=MAX_DB_ID)]


def db_id(value: str) -> int | None:
    """Kennung aus einem Textfeld; None, wenn es keine gültige ist."""
    try:
        number = int(value)
    except ValueError:
        return None
    return number if 1 <= number <= MAX_DB_ID else None


class BulkGroup(BaseModel):
    kind: str
    count: int
    reason: str = ""


class BulkSample(BaseModel):
    id: int
    title: str
    before: str
    after: str


class BulkPreview(BaseModel):
    total: int
    affected: int
    groups: list[BulkGroup]
    samples: list[BulkSample]
    # Was danach gilt, z. B. „Danach sind 41 von 50 vergeben.“
    note: str = ""
    # Worauf man vor dem Bestätigen achten soll
    warning: str = ""


class BulkResult(BaseModel):
    affected: int
    unchanged: int
    # Übersprungen, weil es nicht ging (mit Grund in der Vorschau)
    skipped: int = 0
    # Läuft im Hintergrund (ab BACKGROUND_FROM Einträgen); das Ergebnis meldet die Glocke
    queued: bool = False


@dataclass
class Plan:
    """Folgen je Eintrag, gesammelt für Vorschau und Ausführen."""

    change: list[int] = field(default_factory=list)
    same: list[int] = field(default_factory=list)
    blocked: dict[str, list[int]] = field(default_factory=dict)
    samples: list[BulkSample] = field(default_factory=list)
    delete: bool = False

    def add_change(self, item_id: int, title: str, before: str, after: str) -> None:
        self.change.append(item_id)
        if len(self.samples) < SAMPLES:
            self.samples.append(BulkSample(id=item_id, title=title, before=before, after=after))

    def add_blocked(self, item_id: int, reason: str) -> None:
        self.blocked.setdefault(reason, []).append(item_id)

    def preview(self, total: int) -> BulkPreview:
        groups = [BulkGroup(kind="loeschen" if self.delete else "aendern", count=len(self.change))]
        if self.same:
            groups.append(BulkGroup(kind="gleich", count=len(self.same)))
        for reason, ids in self.blocked.items():
            groups.append(BulkGroup(kind="nicht_moeglich", count=len(ids), reason=reason))
        return BulkPreview(
            total=total, affected=len(self.change), groups=groups, samples=self.samples
        )

    def result(self) -> BulkResult:
        return BulkResult(
            affected=len(self.change),
            unchanged=len(self.same),
            skipped=sum(len(ids) for ids in self.blocked.values()),
        )
