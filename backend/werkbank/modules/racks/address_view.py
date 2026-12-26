"""IP-Adressen eines Geräts zum Ansehen, mit den Namen aus den DNS-Zonen der Werkbank."""

from typing import Literal

from pydantic import BaseModel
from sqlalchemy.orm import Session

from werkbank.modules.network.device_links import addresses_of, port_names, purpose_of
from werkbank.modules.network.ips import dns_view
from werkbank.modules.network.models import NetHost, NetIpAddress
from werkbank.modules.racks.models import RackDevice

AddressKind = Literal["intern", "oeffentlich"]


class AddressOut(BaseModel):
    kind: AddressKind
    id: int
    address: str
    # Name der Adresse, bei öffentlichen der Dienst
    name: str
    # Netz bzw. Block
    net_id: int
    purpose: str
    port_id: int | None
    port: str
    management: bool
    # Falsch: gehört nur über den IT-Bestand oder als alte Verwaltungsadresse dazu
    linked: bool
    # Aus den Zonen: A, AAAA und CNAME; `reverse`: was davon abweichend im Reverse-Eintrag steht
    names: list[str]
    reverse: list[str]


def addresses_out(db: Session, device: RackDevice) -> list[AddressOut]:
    """Nur für Personen, die „Netz“ lesen dürfen; das prüft der Aufrufer."""
    found = addresses_of(db, device, inventory=True)
    rows: list[NetHost | NetIpAddress] = [*found.hosts, *found.public]
    if not rows:
        return []
    dns = dns_view(db, all_zones=True)
    ports = port_names(db, {row.rack_port_id for row in rows if row.rack_port_id is not None})
    out = []
    for row in rows:
        internal = isinstance(row, NetHost)
        linked = row.rack_device_id == device.id
        names = [*dns.names.get(row.address, []), *dns.via_cname.get(row.address, [])]
        out.append(
            AddressOut(
                kind="intern" if internal else "oeffentlich",
                id=row.id,
                address=row.address,
                name=row.name if isinstance(row, NetHost) else row.service,
                net_id=row.subnet_id if isinstance(row, NetHost) else row.block_id,
                purpose=purpose_of(row),
                port_id=row.rack_port_id if linked else None,
                port=ports.get(row.rack_port_id or 0, "") if linked else "",
                management=internal and row.id == found.management,
                linked=linked,
                names=list(dict.fromkeys(names)),
                reverse=sorted(set(dns.ptr.get(row.address, [])) - set(names)),
            )
        )
    # Die Verwaltungsadresse steht oben, sonst nach Adresse
    return sorted(out, key=lambda item: not item.management)
