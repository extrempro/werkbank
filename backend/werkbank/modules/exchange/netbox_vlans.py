"""VLANs aus NetBox: lesen und so einordnen, dass jede Nummer je Standort nur einmal gilt.

NetBox trennt gleiche Nummern über Gruppen oder Standorte, die Werkbank nur über Standorte. Ohne
Standort gilt ein VLAN hier überall; dieselbe Nummer mit und ohne Standort geht darum nicht.
"""

import re
from collections import defaultdict
from collections.abc import Callable, Iterable

from sqlalchemy import select

from werkbank.modules.exchange.netbox_client import (
    LISTS,
    Client,
    Item,
    Table,
    Tenants,
    choice_of,
    denied,
    id_of,
    ids_of,
    name_of,
    text_of,
)
from werkbank.modules.exchange.tables import Context
from werkbank.modules.network.models import VLAN_MAX, NetVlan
from werkbank.modules.network.subnets import _site_names

VLAN_HEADER = ["Nummer", "Name", "Standort", "Notiz"]
FETCH_HEADER = ["ID", "VID", "Name", "Site", "Status", "Description", "Comments"]
Row = dict[str, str]


# --- Holen ------------------------------------------------------------------------------------


def fetch_vlans(
    client: Client,
    missing: list[str],
    nets: list[Item],
    tenants: Tenants,
    here: dict[int, set[str]] | None,
    *,
    everything: bool,
) -> tuple[Table, list[str]]:
    """VLANs der gewählten Netze, mit `everything` alle des Tenants. `here`: Was es schon gibt und
    darum wegbleibt, Nummer → Standorte."""
    if LISTS["vlans"][1] in missing:
        note = "VLANs kommen nur mit Nummer und Namen vom Netz." if nets else "VLANs fehlen."
        return [], [f"{note} {denied([LISTS['vlans'][1]])}"] if everything or nets else []
    used = ids_of(nets, "vlan")
    rows = client.all("vlans") if everything else client.by("vlans", "id", used)
    rows = [row for row in rows if row["id"] in used or tenants.fits(id_of(row.get("tenant")))]
    sites, notes = _sites(client, rows, missing)
    if here is not None:
        rows = [
            row
            for row in rows
            if not {"", sites[row["id"]].casefold()} & here.get(_vid(row), set())
        ]
    return [
        FETCH_HEADER,
        *(
            [
                text_of(row["id"]),
                text_of(row.get("vid")),
                text_of(row.get("name")),
                sites[row["id"]],
                choice_of(row.get("status")),
                text_of(row.get("description")),
                text_of(row.get("comments")),
            ]
            for row in sorted(rows, key=lambda row: (_vid(row), row["id"]))
        ),
    ], notes


def vlan_label(vlan: object) -> str:
    """„Telefone (30)“, wie es NetBox auch in seinen CSV-Dateien schreibt"""
    return f"{name_of(vlan)} ({text_of(vlan.get('vid'))})" if isinstance(vlan, dict) else ""


def split_label(text: str) -> tuple[int, str] | None:
    """Nummer und Name aus „Telefone (30)“"""
    found = re.search(r"\((\d{1,4})\)$", text.strip())
    return (int(found[1]), text.strip()[: found.start()].strip()) if found else None


def _vid(row: Item) -> int:
    number = row.get("vid")
    return number if isinstance(number, int) else 0


def _sites(
    client: Client, rows: list[Item], missing: list[str]
) -> tuple[dict[int, str], list[str]]:
    """Standort je VLAN: der eigene, sonst der seiner Gruppe"""
    grouped = {
        group
        for row in rows
        if not name_of(row.get("site")) and (group := id_of(row.get("group"))) is not None
    }
    notes: list[str] = []
    groups: dict[int, str] = {}
    other: set[int] = set()
    if grouped and LISTS["vlan_groups"][1] in missing:
        notes.append(f"Ob VLAN-Gruppen an einem Standort hängen, fehlt. {denied(['VLAN-Gruppen'])}")
    elif grouped:
        for found in client.by("vlan_groups", "id", sorted(grouped)):
            if found.get("scope_type") == "dcim.site":
                groups[found["id"]] = name_of(found.get("scope"))
            elif found.get("scope_type"):
                other.add(found["id"])
    sites = {
        row["id"]: name_of(row.get("site")) or groups.get(id_of(row.get("group")) or 0, "")
        for row in rows
    }
    count = sum(id_of(row.get("group")) in other and not sites[row["id"]] for row in rows)
    if count:
        notes.append(
            f"{count} {'VLAN hängt' if count == 1 else 'VLANs hängen'} in NetBox über die Gruppe "
            "nicht an einem Standort, sondern z. B. an einer Region oder Lokation. Hier gelten sie "
            "überall."
        )
    return sites, notes


# --- Einordnen --------------------------------------------------------------------------------


class VlanPlaces:
    """Wo jede Nummer gilt: aus der Werkbank, der Liste der VLANs und den Netzen dazu. „“ heißt
    überall."""

    def __init__(self, ctx: Context, site: Callable[[str], str]) -> None:
        self.site = site
        names = _site_names(ctx.db)
        self.places: dict[int, set[str]] = defaultdict(set)
        # Wie das VLAN einer Nummer an einem Ort heißt, klein geschrieben
        self.names: dict[tuple[int, str], set[str]] = defaultdict(set)
        for number, site_id, name in ctx.db.execute(
            select(NetVlan.number, NetVlan.site_id, NetVlan.name)
        ):
            place = names.get(site_id or 0, "")
            self.places[number].add(place)
            self.names[number, place].add(name.casefold())
        # Nummer → Standorte in der Liste aus NetBox, wie sie dort heißen
        self.listed: dict[int, list[str]] = defaultdict(list)
        # VLANs, deren Standort es hier nicht gibt
        self.homeless = 0
        self.problems: dict[tuple[str, str], tuple[str, str]] = {}
        # Nummer und Name von VLANs, die aus der Liste nicht mitkommen
        self.stuck: set[tuple[int, str]] = set()
        # Zeilen von Netzen, bei denen offen ist, welches VLAN gemeint ist
        self.unsure: set[int] = set()
        self.added: list[tuple[int, list[str]]] = []

    def read(self, rows: Iterable[tuple[int, Row]]) -> None:
        found = [row for _, row in rows]
        for row in found:
            self.listed[_number(row["vid"])].append(row.get("site", ""))
        # Erst alle beurteilen: `_place` schaut auf das, was vor dem Import galt
        self.problems = {(row["vid"], row.get("site", "")): self._place(row) for row in found}
        for row in found:
            number, name = _number(row["vid"]), row["name"][:120].casefold()
            place, problem = self.problems[row["vid"], row.get("site", "")]
            if problem:
                self.stuck.add((number, name))
            else:
                self.places[number].add(place)
                self.names[number, place].add(name)

    def _place(self, row: Row) -> tuple[str, str]:
        number, name = _number(row["vid"]), row.get("site", "")
        if place := self.site(name):
            return place, ""
        if name:
            taken = self.places.get(number, set())
            if len(self.listed[number]) > 1 or (taken and "" not in taken):
                return "", (
                    f"Den Standort „{name}“ aus NetBox gibt es unter „Standorte“ nicht, und die "
                    f"Nummer {number} gibt es mehrmals. Leg den Standort an oder trag das VLAN von "
                    "Hand ein."
                )
        elif any(self.listed[number]):
            return "", (
                f"Die Nummer {number} gibt es in NetBox auch mit Standort. Hier gilt ein VLAN ohne "
                "Standort überall, beides zugleich geht nicht. Gib ihm in NetBox einen Standort "
                "oder trag es hier von Hand ein."
            )
        return "", ""

    def at_list(self, row: Row) -> tuple[str, str]:
        """Standort in der Werkbank für ein VLAN aus der Liste, oder was ihm im Weg steht"""
        place, problem = self.problems[row["vid"], row.get("site", "")]
        self.homeless += bool(row.get("site") and not place and not problem)
        return place, problem

    def at_net(self, number: int, name: str, site: str, line: int, *, homeless: bool) -> str:
        """VLAN eines Netzes: seine Nummer, oder leer, wenn offen bleibt, welches gemeint ist.
        `homeless`: Den Standort des Netzes gibt es hier nicht."""
        if not 1 <= number <= VLAN_MAX:
            return ""
        places = self.places[number]
        fits = [place for place in places if not place or not site or place == site]
        if (
            len(fits) > 1
            or (number, name[:120].casefold()) in self.stuck
            or (not site and fits and not self._meant(number, name, fits[0], homeless))
        ):
            self.unsure.add(line)
            return ""
        if not fits:
            places.add(site)
            self.names[number, site].add(name[:120].casefold())
            self.added.append((line, [str(number), name[:120] or f"VLAN {number}", site]))
        return str(number)

    def _meant(self, number: int, name: str, place: str, homeless: bool) -> bool:
        """Netz ohne Standort und ein einziges VLAN dieser Nummer: Gilt es nur an einem Standort,
        muss wenigstens der Name passen"""
        return not place or (not homeless and name[:120].casefold() in self.names[number, place])

    def at_port(self, number: int, name: str, site: str) -> str:
        """Wie `at_net`; ob ein Anschluss sein VLAN bekommt, steht an seiner Zeile"""
        unsure, self.unsure = self.unsure, set()
        try:
            return self.at_net(number, name, site, 0, homeless=False)
        finally:
            self.unsure = unsure

    def take_added(self) -> list[tuple[int, list[str]]]:
        added, self.added = self.added, []
        return added


def _number(text: str) -> int:
    return int(text) if text.isascii() and text.isdigit() and len(text) < 6 else 0
