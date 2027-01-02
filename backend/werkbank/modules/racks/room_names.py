"""Was von einem Raum zu sehen ist, wenn jemand nur „Racks & Kabel“ oder „Standorte“ lesen darf."""

import re

from werkbank.modules.inventory.room_kinds import HALLWAY, is_tech

# „2.14“, „U.02“, „A2.19“, „16a“: höchstens zwei Buchstaben davor, einer dahinter. Buchstaben nach
# einem Bindestrich gehören zu einem Wort („Anna-Li-907“), lange Ziffernfolgen und Daten sind keine
# Raumnummer; von ihnen geht auch kein Teil hinaus.
_NUMBER = re.compile(
    r"(?<![^\W_])(?<!\d[.-])(?:(?<!\w-)[^\W\d_]{1,2}[.-]?)?"
    r"(?!\d{1,2}\.\d{1,2}\.\d{4})\d{1,4}(?:[.-]\d{1,4})*[^\W\d_]?(?![^\W_])(?![.-]\d)"
)
NO_NUMBER = "Raum ohne Nummer"


def open_name(name: str) -> str:
    """Nur die Raumnummer: Im Namen kann die Nutzung oder eine Person stehen.

    Anders als „Nummer und Nutzung trennen“ (``split_name``) lässt das im Zweifel weg: Was nicht
    als Nummer erkannt ist, geht nicht hinaus.
    """
    found = _NUMBER.search(name)
    return found.group(0) if found else NO_NUMBER


def shown_name(name: str, kind: str) -> str:
    """Technikräume mit ihrem Namen, alle anderen nur mit der Nummer, Flure als „Flur 2“"""
    if is_tech(kind):
        return name
    number = open_name(name)
    if kind != HALLWAY:
        return number
    return "Flur" if number == NO_NUMBER else f"Flur {number}"


def room_title(shown: str) -> str:
    """„Raum 2.14“, aber „Verteiler 1“; `shown` kommt aus `shown_name`"""
    first = shown.partition(" ")[0]
    return f"Raum {shown}" if any(char.isdigit() for char in first) else shown
