"""Netze (Prefixe) und IP-Adressen aus NetBox lesen, auch solche ohne Gerät.

NetBox schachtelt Netze und trennt sie nach VRF. In der Werkbank überschneiden sich Netze nicht;
darum wird je VRF nur das innerste ein Netz, die darum herum werden übergeordnete Netze. Bei
Adressen steht der Tenant oft nicht an ihnen selbst, sondern am Gerät oder am Netz; dann gilt der
von dort.

Geprüft gegen den Quelltext von NetBox 3.7 bis 4.7 (`ipam/filtersets.py`, `ipam/api/serializers*`).
"""

import ipaddress
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from werkbank.core.sessions import CurrentUser
from werkbank.modules.exchange.netbox_client import (
    EVERYONE,
    LISTS,
    Client,
    Fetched,
    Item,
    Table,
    Tenants,
    choice_of,
    denied,
    id_of,
    missing_rights,
    name_of,
    pack,
    some_names,
    text_of,
)
from werkbank.modules.exchange.netbox_vlans import fetch_vlans, vlan_label
from werkbank.modules.exchange.numbers import Known
from werkbank.modules.monitoring.netbox import Getter, NetboxConfig, NetboxError
from werkbank.modules.network.models import (
    NetHost,
    NetIpAddress,
    NetIpBlock,
    NetParent,
    NetSubnet,
    NetVlan,
)
from werkbank.modules.network.subnets import _site_names
from werkbank.modules.racks.common import rack_access
from werkbank.modules.racks.models import RackDevice

Address = ipaddress.IPv4Address | ipaddress.IPv6Address
Net = ipaddress.IPv4Network | ipaddress.IPv6Network
SMALLER = "Wähl einzelne Netze oder einen Tenant."
# Was sich einzeln holen lässt
Part = Literal["netze", "vlans", "ip_adressen", "dns_zonen"]
# Ohne die DNS-Zonen: Die liest netbox_dns.py
ALL_PARTS: frozenset[Part] = frozenset(("netze", "vlans", "ip_adressen"))
# So viele neue Einträge schafft die Vorschau in ihrer Zeit; der Rest kommt beim nächsten Holen
NEW_MAX = 3000
# Ab so vielen Netzen ist es schneller, alle Adressen zu lesen statt Netz für Netz
SINGLE_MAX = 400
NET_HEADER = ["ID", "Prefix", "Status", "VLAN", "VRF", "Scope", "Description", "Comments"]


class NetIndex[T]:
    """Netze zum Nachschlagen: das kleinste, in dem eine Adresse liegt"""

    def __init__(self) -> None:
        self.found: dict[Net, T] = {}
        self.lengths: dict[int, set[int]] = defaultdict(set)

    def add(self, net: Net, value: T) -> None:
        self.found.setdefault(net, value)
        self.lengths[net.version].add(net.prefixlen)

    def around(self, address: Address, shorter_than: int = 129) -> Iterable[Net]:
        """Alle Netze um eine Adresse, das kleinste zuerst"""
        for length in sorted(self.lengths[address.version], reverse=True):
            net = ipaddress.ip_network((address, length), strict=False)
            if length < shorter_than and net in self.found:
                yield net

    def of(self, address: Address) -> T | None:
        net = next(iter(self.around(address)), None)
        return self.found[net] if net is not None else None


@dataclass
class Here:
    """Netze und Adressen, die schon in der Werkbank stehen"""

    nets: NetIndex[bool] = field(default_factory=NetIndex)
    parents: set[Net] = field(default_factory=set)
    addresses: set[str] = field(default_factory=set)
    # Nummer → Standorte (klein, ohne Stadt), an denen es das VLAN gibt; „“: überall
    vlans: dict[int, set[str]] = field(default_factory=dict)
    # Davon die, zu denen ein Rack-Gerät eingetragen ist
    linked: set[str] = field(default_factory=set)
    # Nummern aus NetBox von Geräten, die die Person pflegt: Nur dort darf sie die
    # Verwaltungsadresse setzen
    own_devices: set[int] = field(default_factory=set)


def load_here(db: Session, user: CurrentUser) -> Here:
    out = Here()
    for column in (NetSubnet.cidr, NetIpBlock.cidr):
        for cidr in db.scalars(select(column)):
            out.nets.add(ipaddress.ip_network(cidr), True)
    out.parents = {ipaddress.ip_network(cidr) for cidr in db.scalars(select(NetParent.cidr))}
    for table in (NetHost, NetIpAddress):
        for address, device_id in db.execute(select(table.address, table.rack_device_id)):
            out.addresses.add(address)
            if device_id is not None:
                out.linked.add(address)
    sites = _site_names(db)
    for number, site_id in db.execute(select(NetVlan.number, NetVlan.site_id)):
        site = sites.get(site_id or 0, "").rsplit(", ", 1)[0].casefold()
        out.vlans.setdefault(number, set()).add(site)
    access = rack_access(db, user)
    devices = db.execute(select(RackDevice.netbox_id, RackDevice.area_id))
    out.own_devices = {
        number for number, area in devices if number is not None and access.may_edit(area)
    }
    return out


def _net(row: Item) -> Net | None:
    try:
        return ipaddress.ip_network(text_of(row.get("prefix")), strict=False)
    except ValueError:
        return None


def _address(row: Item) -> Address | None:
    try:
        return ipaddress.ip_address(text_of(row.get("address")).split("/")[0])
    except ValueError:
        return None


def address_text(row: Item) -> str:
    return str(_address(row) or "")


class Prefixes:
    """Alle Prefixe aus NetBox. Gelesen werden immer alle: Nur so ist sicher, in welchem Netz
    weitere stecken."""

    def __init__(self, client: Client) -> None:
        # Weniger zu wählen hilft hier nicht
        smaller, client.smaller = client.smaller, "So viele Netze liest die Werkbank nicht."
        found = client.all("prefixes")
        client.smaller = smaller
        self.rows = {row["id"]: (row, net) for row in found if (net := _net(row))}
        self.by_vrf: dict[int | None, NetIndex[Item]] = defaultdict(NetIndex)
        for row, net in self.rows.values():
            self.by_vrf[id_of(row.get("vrf"))].add(net, row)
        self.parents = {
            number
            for number, (row, _) in self.rows.items()
            if choice_of(row.get("status"), "value") == "container"
        }
        for row, net in self.rows.values():
            index = self.by_vrf[id_of(row.get("vrf"))]
            for around in index.around(net.network_address, net.prefixlen):
                self.parents.add(index.found[around]["id"])

    def of(self, row: Item) -> Item | None:
        """Innerstes Netz einer Adresse in ihrer VRF"""
        address = _address(row)
        return self.by_vrf[id_of(row.get("vrf"))].of(address) if address else None

    def within(self, ids: list[int]) -> set[int]:
        """Die gewählten Netze und alle darin"""
        if any(number not in self.rows for number in ids):
            raise NetboxError("Eins der gewählten Netze gibt es in NetBox nicht mehr.")
        chosen: dict[int | None, NetIndex[bool]] = defaultdict(NetIndex)
        for number in ids:
            row, net = self.rows[number]
            chosen[id_of(row.get("vrf"))].add(net, True)
        return {
            number
            for number, (row, net) in self.rows.items()
            if any(chosen[id_of(row.get("vrf"))].around(net.network_address, net.prefixlen + 1))
        }


def net_detail(row: Item) -> str:
    vrf = name_of(row.get("vrf"))
    parts = (
        text_of(row.get("description")),
        vlan_label(row.get("vlan")),
        f"VRF {vrf}" if vrf else "",
        name_of(row.get("tenant")),
    )
    return " \u00b7 ".join(part for part in parts if part)[:300]


def net_name(row: Item) -> str:
    vrf = name_of(row.get("vrf"))
    return text_of(row.get("prefix")) + (f" ({vrf})" if vrf else "")


def net_table(rows: Iterable[Item], parents: Iterable[Item] = ()) -> Table:
    """`parents`: übergeordnete Netze, auch wenn das, was darin liegt, nicht mitkommt"""
    above = {row["id"] for row in parents}
    return [
        NET_HEADER,
        *(
            [
                text_of(row["id"]),
                text_of(row.get("prefix")),
                "Container" if row["id"] in above else choice_of(row.get("status")),
                vlan_label(row.get("vlan")),
                name_of(row.get("vrf")),
                name_of(row.get("scope")) or name_of(row.get("site")),
                text_of(row.get("description")),
                text_of(row.get("comments")),
            ]
            for row in (*parents, *rows)
        ),
    ]


def missing_nets(client: Client, addresses: list[Item], here: Here) -> tuple[Table, str]:
    """Netze für Adressen, zu denen es in der Werkbank noch keins gibt; dazu ein Hinweis"""
    alone = [row for row in addresses if (at := _address(row)) and not here.nets.of(at)]
    if not alone:
        return [], ""
    try:
        prefixes = Prefixes(client)
    except NetboxError as error:
        # Ohne sie ist alles andere trotzdem brauchbar
        return [], f"Fehlende Netze kommen nicht mit. {error}"
    found = {
        row["id"]: row
        for address in alone
        if (row := prefixes.of(address)) and row["id"] not in prefixes.parents
    }
    count = len(found)
    note = (
        f"{count} {'Netz fehlt' if count == 1 else 'Netze fehlen'} in der Werkbank und "
        f"{'kommt' if count == 1 else 'kommen'} mit: "
        f"{some_names(text_of(row.get('prefix')) for row in found.values())}."
        if found
        else ""
    )
    return net_table(found.values()), " ".join(filter(None, (note, homeless_note(prefixes, alone))))


def homeless_note(prefixes: Prefixes, addresses: list[Item]) -> str:
    """Adressen direkt in einem übergeordneten Netz: Das nimmt in der Werkbank keine auf"""
    found = [net for row in addresses if (net := prefixes.of(row))]
    above = [text_of(net.get("prefix")) for net in found if net["id"] in prefixes.parents]
    if not above:
        return ""
    return (
        f"{len(above)} {'IP-Adresse' if len(above) == 1 else 'IP-Adressen'} fehlt ein "
        f"eigenes Netz. In NetBox {'liegt sie' if len(above) == 1 else 'liegen sie'} direkt in "
        f"{some_names(above)}, und übergeordnete Netze nehmen hier keine Adressen auf. Leg dafür "
        "Netze an und hol sie dann noch einmal."
    )


# --- Netze mit allen Adressen -----------------------------------------------------------------


def _left(count: int, one: str, many: str, why: str) -> list[str]:
    if count <= 0:
        return []
    return [f"{count} {one if count == 1 else many} {why}"]


def _device_of(row: Item) -> int | None:
    port = row.get("assigned_object")
    if row.get("assigned_object_type") != "dcim.interface" or not isinstance(port, dict):
        return None
    return id_of(port.get("device"))


class NetSelection:
    """Gewählte oder alle Netze mit ihren Adressen, nach Tenant gefiltert"""

    def __init__(
        self,
        client: Client,
        ids: list[int],
        known: Known,
        here: Here,
        tenants: Tenants,
        parts: frozenset[Part] = ALL_PARTS,
    ) -> None:
        self.with_nets = "netze" in parts
        self.client = client
        self.ids = ids
        self.known = known
        self.here = here
        self.tenants = tenants
        self.notes: list[str] = []
        # Was davon in der Werkbank noch fehlt
        self.fresh = 0
        self.prefixes = Prefixes(client)
        scope = self.prefixes.within(ids) if ids else set(self.prefixes.rows)
        inner = scope - self.prefixes.parents
        # Ein gewähltes Netz bleibt immer
        self.nets = {
            number
            for number in inner
            if number in ids or tenants.fits(id_of(self._row(number).get("tenant")))
        }
        self.left_nets = inner - self.nets
        rows, total = self._read() if "ip_adressen" in parts else ([], 0)
        self.devices = self._read_devices(rows)
        self.addresses = [row for row in rows if tenants.fits(self._tenant(row))]
        self.left = total - len(self.addresses)
        self._add_nets()
        kept = self._drop_twins()
        self.parents = set[int]()
        if self.with_nets:
            self.parents = self._choose_parents(scope & self.prefixes.parents, kept)
        else:
            self._only_addresses()

    def _row(self, number: int) -> Item:
        return self.prefixes.rows[number][0]

    def _read(self) -> tuple[list[Item], int]:
        """Adressen, die in Frage kommen, und wie viele es in der Auswahl überhaupt gibt"""
        client = self.client
        if self.ids:
            picked = [self.prefixes.rows[number] for number in self.ids]
            chosen = {(id_of(row.get("vrf")), net) for row, net in picked}
            cidrs = sorted({str(net) for _, net in chosen})
            rows = [
                row
                for row in client.by("addresses", "parent", cidrs)
                if (at := _address(row))
                and any(vrf == id_of(row.get("vrf")) and at in net for vrf, net in chosen)
            ]
            return rows, len(rows)
        if not self.tenants:
            rows = client.all("addresses")
            return rows, len(rows)
        found = {row["id"]: row for row in client.all("addresses", self.tenants.params())}
        if self.tenants.ids and not self.tenants.none:
            # Ohne eigenen Tenant: über das Netz oder das Gerät
            bare = [("tenant_id", "null")]
            cidrs = self._outer_nets()
            if len(cidrs) > SINGLE_MAX:
                rows = client.all("addresses", bare)
            else:
                owners = [row["id"] for row in client.all("devices", self.tenants.params())]
                rows = [
                    *client.by("addresses", "parent", cidrs, more=bare),
                    *client.by("addresses", "device_id", owners, more=bare),
                ]
            found.update((row["id"], row) for row in rows)
        return list(found.values()), client.count("addresses", [])

    def _outer_nets(self) -> list[str]:
        """Netze des Tenants, auch übergeordnete, in denen eine Adresse direkt liegen kann; ohne
        die, die in einem anderen davon stecken"""
        index = NetIndex[bool]()
        for row, net in self.prefixes.rows.values():
            if self.tenants.fits(id_of(row.get("tenant"))):
                index.add(net, True)
        return sorted(
            str(net)
            for net in index.found
            if not any(index.around(net.network_address, net.prefixlen))
        )

    def _read_devices(self, rows: list[Item]) -> dict[int, Item]:
        """Geräte, deren Tenant oder primäre Adresse zählt"""
        wanted = {
            number
            for row in rows
            if (number := _device_of(row)) is not None
            and (number in self.known.devices or (self.tenants and not id_of(row.get("tenant"))))
        }
        return {row["id"]: row for row in self.client.by("devices", "id", sorted(wanted))}

    def _tenant(self, row: Item) -> int | None:
        """Tenant einer Adresse: ihr eigener, sonst der des Geräts, sonst der des Netzes"""
        device = self.devices.get(_device_of(row) or 0, {})
        net = self.prefixes.of(row) or {}
        return next(
            (
                number
                for owner in (row, device, net)
                if (number := id_of(owner.get("tenant"))) is not None
            ),
            None,
        )

    def _add_nets(self) -> None:
        """Eine Adresse geht nicht ohne ihr Netz, auch wenn es einem anderen Tenant gehört"""
        more = {
            net["id"]
            for row in self.addresses
            if (net := self.prefixes.of(row))
            and net["id"] in self.left_nets
            and (at := _address(row))
            and not self.here.nets.of(at)
        }
        self.nets |= more
        if more and self.with_nets:
            self.notes.append(
                f"{len(more)} {'Netz' if len(more) == 1 else 'Netze'} mit anderem oder ohne Tenant "
                f"{'kommt' if len(more) == 1 else 'kommen'} mit, weil gewählte Adressen darin "
                "liegen: "
                f"{some_names(text_of(self._row(number).get('prefix')) for number in more)}."
            )
        for count, one, many in (
            (len(self.left_nets - more) if self.with_nets else 0, "Netz passt", "Netze passen"),
            (self.left, "Adresse passt", "Adressen passen"),
        ):
            stay = "bleibt weg." if count == 1 else "bleiben weg."
            self.notes += _left(count, one, many, f"nicht zum gewählten Tenant und {stay}")

    def _only_addresses(self) -> None:
        """Ohne die Netze: Adressen, deren Netz hier fehlt, bleiben weg. Ein Hinweis für alle,
        sonst stünde an jeder derselbe Fehler."""
        self.nets = set()
        alone = [
            row for row in self.addresses if (at := _address(row)) and not self.here.nets.of(at)
        ]
        if not alone:
            return
        gone = {row["id"] for row in alone}
        self.addresses = [row for row in self.addresses if row["id"] not in gone]
        # Direkt in einem übergeordneten Netz hilft auch dessen Holen nicht
        if note := homeless_note(self.prefixes, alone):
            self.notes.append(note)
        found = [(row, self.prefixes.of(row)) for row in alone]
        if count := sum(net is None for _, net in found):
            self.notes.append(
                f"{count} {'IP-Adresse bleibt' if count == 1 else 'IP-Adressen bleiben'} weg, "
                f"weil sie auch in NetBox in keinem Netz "
                f"{'liegt' if count == 1 else 'liegen'}."
            )
        nets = [net for _, net in found if net and net["id"] not in self.prefixes.parents]
        if nets:
            one = len(nets) == 1
            names = some_names(net_name(net) for net in {net["id"]: net for net in nets}.values())
            self.notes.append(
                f"{len(nets)} {'IP-Adresse bleibt' if one else 'IP-Adressen bleiben'} weg, weil "
                f"{'ihr' if one else 'ihnen'} in der Werkbank das Netz fehlt: {names}. Hol Netze "
                "und IP-Adressen zusammen."
            )

    def _choose_parents(self, scope: set[int], kept: NetIndex[bool]) -> set[int]:
        """Übergeordnete Netze der Auswahl. Passt nur der Tenant nicht, kommen sie mit, wenn ein
        gewähltes Netz darin liegt: Sonst fehlte dessen Gliederung."""
        around = set()
        for number in self.nets:
            row, net = self.prefixes.rows[number]
            index = self.prefixes.by_vrf[id_of(row.get("vrf"))]
            around |= {
                index.found[above]["id"]
                for above in index.around(net.network_address, net.prefixlen)
            }
        chosen, more = set[int](), set[int]()
        for number in scope:
            net = self.prefixes.rows[number][1]
            # Liegt in einem Netz einer anderen VRF, das schon mitkommt
            if any(kept.around(net.network_address, net.prefixlen + 1)):
                continue
            if number in self.ids or self.tenants.fits(id_of(self._row(number).get("tenant"))):
                chosen.add(number)
            elif number in around:
                more.add(number)
        if more:
            one = len(more) == 1
            self.notes.append(
                f"{len(more)} {'übergeordnetes Netz' if one else 'übergeordnete Netze'} mit "
                f"anderem oder ohne Tenant {'kommt' if one else 'kommen'} mit, weil gewählte Netze "
                f"darin liegen: {some_names(net_name(self._row(number)) for number in more)}."
            )
        return chosen | more

    def _drop_twins(self) -> NetIndex[bool]:
        """Netze verschiedener VRFs dürfen sich in NetBox überschneiden, hier nicht. Es bleibt das
        ohne VRF. Ohne das hier lägen die Adressen des anderen danach im falschen Netz."""
        kept, above = NetIndex[bool](), set[Net]()
        lengths = {net.prefixlen for _, net in self.prefixes.rows.values()}
        twins = set()
        rank = {number: id_of(self._row(number).get("vrf")) or 0 for number in self.nets}
        for number in sorted(self.nets, key=lambda number: (rank[number], number)):
            net = self.prefixes.rows[number][1]
            if net in above or any(kept.around(net.network_address, net.prefixlen + 1)):
                twins.add(number)
                continue
            kept.add(net, True)
            above |= {net.supernet(new_prefix=at) for at in lengths if at <= net.prefixlen}
        if not twins:
            return kept
        self.nets -= twins
        addresses = [
            row for row in self.addresses if (self.prefixes.of(row) or {}).get("id") not in twins
        ]
        left = len(self.addresses) - len(addresses)
        self.addresses = addresses
        if not left and not self.with_nets:
            return kept
        inside = f"mit {left} {'Adresse' if left == 1 else 'Adressen'} " if left else ""
        self.notes.append(
            f"{len(twins)} {'Netz bleibt' if len(twins) == 1 else 'Netze bleiben'} "
            f"{inside}weg, weil es sich mit einem Netz einer anderen VRF überschneidet: "
            f"{some_names(net_name(self._row(number)) for number in twins)}."
        )
        return kept

    def order(self, number: int) -> tuple[int, int, int]:
        net = self.prefixes.rows[number][1]
        return net.version, int(net.network_address), net.prefixlen

    def limit(self) -> None:
        """Zu viel Neues auf einmal: Netz für Netz bis zur Grenze, der Rest beim nächsten Holen"""
        inside: dict[int | None, list[Item]] = defaultdict(list)
        for row in self.addresses:
            inside[(self.prefixes.of(row) or {}).get("id")].append(row)
        nets, addresses = set[int](), list[Item]()
        # Die Gliederung kommt zuerst und ganz, es sind immer wenige
        fresh = sum(
            self.prefixes.rows[number][1] not in self.here.parents for number in self.parents
        )
        order = sorted(self.nets, key=self.order)
        for number in [*order, *(key for key in inside if key not in self.nets)]:
            if number in self.nets:
                fresh += self.prefixes.rows[number][1] not in self.here.nets.found
                if fresh > NEW_MAX:
                    break
                nets.add(number)
            for row in inside[number]:
                fresh += str(_address(row)) not in self.here.addresses
                if fresh > NEW_MAX:
                    break
                addresses.append(row)
        self.fresh = min(fresh, NEW_MAX)
        if fresh <= NEW_MAX:
            return
        left = len(self.nets) - len(nets) + len(self.addresses) - len(addresses)
        self.nets, self.addresses = nets, addresses
        self.notes.append(
            f"Es sind mehr als {NEW_MAX} neue Einträge, {left} fehlen hier noch. Übernimm erst "
            "diese und hol dann noch einmal, mit „Nur, was noch nicht übernommen ist“."
        )

    def drop_known(self) -> None:
        nets = {
            number
            for number in self.nets
            if self.prefixes.rows[number][1] not in self.here.nets.found
        }
        addresses = [row for row in self.addresses if str(_address(row)) not in self.here.addresses]
        known = {*self.here.parents, *self.here.nets.found}
        parents = {number for number in self.parents if self.prefixes.rows[number][1] not in known}
        for count, one, many in (
            (
                len(self.parents) - len(parents),
                "übergeordnetes Netz steht",
                "übergeordnete Netze stehen",
            ),
            (len(self.nets) - len(nets), "Netz steht", "Netze stehen"),
            (len(self.addresses) - len(addresses), "Adresse steht", "Adressen stehen"),
        ):
            stay = "bleibt weg." if count == 1 else "bleiben weg."
            self.notes += _left(count, one, many, f"schon in der Werkbank und {stay}")
        self.nets, self.addresses, self.parents = nets, addresses, parents

    def address_table(self) -> Table:
        """Verknüpft werden nur Geräte, die ihre Nummer aus NetBox schon haben. Der Anschluss
        bleibt offen: Seinen Namen in der Werkbank kennt erst, wer alle Anschlüsse liest."""
        out = [
            [
                *("ID", "IP Address", "Status", "Role", "DNS Name", "Description", "Comments"),
                *("Parent", "Interface", "Virtual Machine", "Primary"),
            ]
        ]
        strangers = 0
        for row in self.addresses:
            number = _device_of(row)
            name = self.known.devices.get(number or 0, "")
            strangers += number is not None and not name
            device = self.devices.get(number or 0, {})
            primary = (
                number in self.here.own_devices and id_of(device.get("primary_ip")) == row["id"]
            )
            port = row.get("assigned_object")
            machine = port.get("virtual_machine") if isinstance(port, dict) else None
            out.append(
                [
                    text_of(row["id"]),
                    text_of(row.get("address")),
                    choice_of(row.get("status")),
                    choice_of(row.get("role")),
                    text_of(row.get("dns_name")),
                    text_of(row.get("description")),
                    text_of(row.get("comments")),
                    name,
                    "",
                    name_of(machine),
                    "ja" if primary else "",
                ]
            )
        # Wer keine Racks lesen darf, hat keine Geräte zum Verknüpfen
        if strangers and self.known.devices:
            self.notes.append(
                f"{strangers} {'Adresse gehört' if strangers == 1 else 'Adressen gehören'} zu "
                "Geräten, die noch nicht aus NetBox übernommen sind. Holst du die Geräte, werden "
                "sie verknüpft, samt Anschluss."
            )
        return out


def fetch_nets(
    get: Getter,
    config: NetboxConfig,
    ids: list[int],
    known: Known,
    here: Here,
    *,
    only_new: bool = False,
    tenants: Tenants = EVERYONE,
    parts: frozenset[Part] = ALL_PARTS,
) -> Fetched:
    """Holt die gewählten Netze mit allem darin, ohne Auswahl alle. `parts`: nur diese Listen"""
    client = Client(get, config, SMALLER)
    if parts == {"vlans"}:
        return _fetch_only_vlans(client, here, only_new, tenants)
    kinds = ["prefixes"]
    if "ip_adressen" in parts:
        kinds += ["addresses", "devices"]
    if missing := missing_rights(get, config, kinds):
        raise NetboxError(denied(missing))
    found = NetSelection(client, ids, known, here, tenants, parts)
    if only_new:
        found.drop_known()
    found.limit()
    nets, parents = (
        [found.prefixes.rows[number][0] for number in sorted(numbers, key=found.order)]
        for numbers in (found.nets, found.parents)
    )
    if note := homeless_note(
        found.prefixes,
        [row for row in found.addresses if (at := _address(row)) and not here.nets.of(at)],
    ):
        found.notes.append(note)
    vlans: Table = []
    if nets or "vlans" in parts:
        # VLANs nicht gewählt: Mit ihrem Netz kommen nur die, die hier noch fehlen
        vlans, notes = fetch_vlans(
            client,
            missing_rights(get, config, ("vlans", "vlan_groups")),
            nets,
            tenants,
            here.vlans if only_new or "vlans" not in parts else None,
            everything=not ids and "vlans" in parts,
        )
        found.notes += notes
    tables = {
        LISTS["vlans"][1]: vlans,
        LISTS["prefixes"][1]: net_table(nets, parents),
        LISTS["addresses"][1]: found.address_table(),
    }
    out = pack(tables, found.notes, SMALLER)
    out.fresh = found.fresh
    return out


def _fetch_only_vlans(client: Client, here: Here, only_new: bool, tenants: Tenants) -> Fetched:
    missing = missing_rights(client.get, client.config, ("vlans", "vlan_groups"))
    if LISTS["vlans"][1] in missing:
        raise NetboxError(denied([LISTS["vlans"][1]]))
    vlans, notes = fetch_vlans(
        client, missing, [], tenants, here.vlans if only_new else None, everything=True
    )
    return pack({LISTS["vlans"][1]: vlans}, notes, SMALLER)
