"""Gelesene VLANs stehen von selbst an den Anschlüssen umgestellter Switches (spec.md 8d).

Je Switch entscheidet eine Person über die Umstellung (vlan_auto_api.py). Danach gilt, was der
Switch meldet, außer an festgehaltenen Anschlüssen: Dort bleibt der Eintrag, und ein Unterschied
ist eine Abweichung. Vergibt RADIUS das VLAN, steht das zuletzt Gelesene da, ohne Verlauf.

Übernommen wird nur ein vollständiger, höchstens einen Tag alter Stand. VLANs legt die Werkbank
nie selbst an: Fehlt eins, steht nur seine Nummer am Anschluss.

Wer hier schreibt, hält `lock_nets` und `lock_racks`, in dieser Reihenfolge.
"""

from collections.abc import Collection, Iterable
from dataclasses import dataclass, replace
from datetime import datetime, timedelta

from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from werkbank.core.sessions import CurrentUser, now_utc
from werkbank.modules.network.ips import lock_nets
from werkbank.modules.racks.common import READ, changes_of, lock_racks, log, touch
from werkbank.modules.racks.models import RackDevice, RackHistory, RackPort, RackPortGroup
from werkbank.modules.racks.port_vlans import (
    HISTORY_ORIGIN,
    ROWS_MAX,
    PortVlans,
    names_text,
    vlan_details,
    write_vlans,
)
from werkbank.modules.racks.ports import port_name
from werkbank.modules.racks.vlan_compare import (
    PortState,
    Side,
    SwitchState,
    Vlans,
    switch_states,
    taken,
)
from werkbank.modules.racks.vlan_models import HELD, RADIUS, RackVlanPort

LOCK_WAIT_SECONDS = 60
DEVICES_AT_ONCE = 25
# So oft muss ein Anschluss in dieser Zeit wechseln, bis die Werkbank nach RADIUS fragt
MOVES_ASK = 3
MOVES_WITHIN = timedelta(days=7)
MOVES_KEPT = 10


def auto_devices(db: Session) -> set[int]:
    return set(db.scalars(select(RackDevice.id).where(RackDevice.vlans_auto.is_(True))))


def fed_ports(db: Session, device_ids: Collection[int] | None = None) -> list[PortState]:
    """Anschlüsse, deren VLANs vom Switch kommen und sich darum nicht eintragen lassen"""
    ids = auto_devices(db)
    if device_ids is not None:
        ids &= set(device_ids)
    if not ids:
        return []
    return [port for state in switch_states(db, Vlans(db), now_utc(), ids) for port in state.fed]


# --- Was am Anschluss stehen soll -------------------------------------------------------------


def wanted_at(port: PortState, state: SwitchState, vlans: Vlans) -> PortVlans:
    """Das Gelesene als Eintrag. Nummern ohne passendes VLAN bleiben Nummern; tagged zählen dabei
    nur die aus der VLAN-Liste des Switches, „1-4094“ hieße sonst Tausende."""
    if not port.differs:
        return replace(port.stored, open_untagged=None, open_tagged=frozenset())
    take = taken(port, state, vlans)
    unknown = {*take.missing, *take.unclear}
    own = port.found.untagged if port.found.untagged in unknown else None
    tagged = frozenset() if take.wanted.everything else port.found.tagged
    return PortVlans(
        untagged=take.wanted.untagged,
        # Was untagged ankommt, geht nicht zugleich tagged
        tagged=take.wanted.tagged - {take.wanted.untagged},
        everything=take.wanted.everything,
        open_untagged=own,
        open_tagged=frozenset((unknown & tagged & state.on_switch) - {own}),
    )


def _numbers(item: PortVlans, vlans: Vlans) -> Side:
    """Nur die Nummern: Bekommt eine ihren Eintrag, hat sich am Switch nichts geändert"""
    known = {vlan_id: row.number for vlan_id, row in vlans.rows.items()}
    return Side(
        item.open_untagged if item.untagged is None else known.get(item.untagged),
        frozenset(known[vlan_id] for vlan_id in item.tagged if vlan_id in known) | item.open_tagged,
        item.everything,
    )


@dataclass
class _Work:
    """Was an einem Switch zu schreiben ist"""

    state: SwitchState
    # Andere VLANs als bisher: steht im Verlauf
    loud: dict[int, PortVlans]
    # RADIUS, oder eine Nummer hat ihren Eintrag bekommen
    quiet: dict[int, PortVlans]


def _work(state: SwitchState, vlans: Vlans) -> _Work:
    out, rows = _Work(state, {}, {}), 0
    if not state.auto or not state.usable:
        return out
    for port in state.fed:
        item = wanted_at(port, state, vlans)
        if item == port.stored:
            continue
        rows += len(item.tagged)
        if rows > ROWS_MAX and (out.loud or out.quiet):
            # Der Rest folgt beim nächsten Lauf: So lange sind Netze und Racks gesperrt
            break
        same = _numbers(item, vlans) == _numbers(port.stored, vlans)
        (out.quiet if same or port.mode == RADIUS else out.loud)[port.port.id] = item
    return out


# --- Übernehmen -------------------------------------------------------------------------------


def follow(
    db: Session,
    states: Iterable[SwitchState],
    vlans: Vlans,
    user: CurrentUser | None = None,
    origins: dict[int, str] | None = None,
) -> int:
    """Trägt das Gelesene ein. Mit `user` ist es eine Entscheidung dieser Person und steht unter
    ihrem Namen im Verlauf, sonst als „vom Switch gelesen“. `origins`: Gerät → Herkunft vorher,
    wenn die Person sie gerade geändert hat."""
    count = 0
    for state in states:
        work, device = _work(state, vlans), state.device
        write_vlans(db, work.quiet)
        before = vlan_details(db, device.id, work.loud)
        write_vlans(db, work.loud)
        after = vlan_details(db, device.id, work.loud)
        count += len(work.loud) + len(work.quiet)
        if user is not None:
            if origins and device.id in origins:
                before[HISTORY_ORIGIN] = origins[device.id]
                after[HISTORY_ORIGIN] = origin_text(db, device)
            touch(device, user)
            log(db, user, device, before, after)
        elif work.loud:
            _log_read(db, state, before, after)
            _remember_moves(db, state, work.loud)
        if state.auto and state.usable:
            _seen(db, state)
    return count


def _log_read(
    db: Session, state: SwitchState, before: dict[str, str], after: dict[str, str]
) -> None:
    """Wer am Switch etwas geändert hat, ist nicht bekannt, nur zwischen welchen Lesungen"""
    changes = changes_of(before, after)
    read_at, seen = state.reading.read_at if state.reading else None, state.device.vlans_seen_at
    if not changes:
        return
    new = read_at is not None and (seen is None or read_at > seen)
    db.add(
        RackHistory(
            device_id=state.device.id,
            action=READ,
            changes=changes,
            at=read_at if new else now_utc(),
            read_from=seen if new else None,
        )
    )


def _seen(db: Session, state: SwitchState) -> None:
    """Merkt den übernommenen Stand; das Gerät gilt dadurch nicht als bearbeitet"""
    if state.reading is None or state.device.vlans_seen_at == state.reading.read_at:
        return
    db.execute(
        update(RackDevice)
        .where(RackDevice.id == state.device.id)
        .values(vlans_seen_at=state.reading.read_at, updated_at=RackDevice.updated_at)
    )


def follow_all(db: Session, now: datetime) -> None:
    """Für den Auftrag im Hintergrund: gerechnet ohne Sperre, geschrieben in kleinen Schritten und
    unter der Sperre neu geprüft. Vielleicht hat gerade jemand einen Anschluss festgehalten."""
    ids = auto_devices(db)
    if not ids:
        return
    vlans = Vlans(db)
    todo = []
    for state in switch_states(db, vlans, now, ids):
        work = _work(state, vlans)
        if work.loud or work.quiet:
            todo.append(state.device.id)
        elif state.auto and state.usable:
            _seen(db, state)
    db.commit()
    for start in range(0, len(todo), DEVICES_AT_ONCE):
        lock_nets(db, LOCK_WAIT_SECONDS)
        lock_racks(db, LOCK_WAIT_SECONDS)
        db.expire_all()
        vlans = Vlans(db)
        part = todo[start : start + DEVICES_AT_ONCE]
        follow(db, switch_states(db, vlans, now, part), vlans)
        db.commit()


def fill_open(db: Session) -> None:
    """Nach dem Anlegen von VLANs: Wo ihre Nummer schon steht, kommen sie gleich an den Anschluss.
    `lock_nets` hält der Aufrufer, er speichert auch."""
    waiting = (
        select(RackPortGroup.device_id)
        .join(RackPort, RackPort.group_id == RackPortGroup.id)
        .join(RackVlanPort, RackVlanPort.port_id == RackPort.id)
        .where(RackVlanPort.missing.is_not(None))
    )
    if db.scalar(waiting.limit(1)) is None:
        return
    lock_racks(db)
    ids = auto_devices(db) & set(db.scalars(waiting))
    vlans = Vlans(db)
    follow(db, switch_states(db, vlans, now_utc(), ids), vlans)


# --- RADIUS vermuten --------------------------------------------------------------------------


def _remember_moves(db: Session, state: SwitchState, port_ids: Iterable[int]) -> None:
    now = now_utc()
    rows = {}
    for port_id in port_ids:
        mark = state.marks.get(port_id)
        if mark is not None and mark.no_radius:
            continue
        rows[port_id] = [*recent(mark, now), now.isoformat()][-MOVES_KEPT:]
    if not rows:
        return
    query = pg_insert(RackVlanPort).values(
        [{"port_id": port_id, "moves": moves} for port_id, moves in rows.items()]
    )
    db.execute(
        query.on_conflict_do_update(
            index_elements=[RackVlanPort.port_id], set_={"moves": query.excluded.moves}
        )
    )


def recent(mark: RackVlanPort | None, now: datetime) -> list[str]:
    since = now - MOVES_WITHIN
    moves = mark.moves if mark is not None else []
    return [at for at in moves if datetime.fromisoformat(at) >= since]


def asks_radius(state: SwitchState, now: datetime) -> list[int]:
    """Anschlüsse, die so oft wechseln, dass dort vielleicht RADIUS das VLAN vergibt"""
    fed = {port.port.id for port in state.fed}
    return [
        port_id
        for port_id, mark in state.marks.items()
        if port_id in fed
        and not mark.mode
        and not mark.no_radius
        and len(recent(mark, now)) >= MOVES_ASK
    ]


# --- Herkunft ---------------------------------------------------------------------------------


def set_mode(
    db: Session, user: CurrentUser, port_ids: Collection[int], mode: str, reasons: dict[int, str]
) -> None:
    """Festhalten, RADIUS oder (leer) wieder vom Switch"""
    if not port_ids:
        return
    query = pg_insert(RackVlanPort).values(
        [
            {
                "port_id": port_id,
                "mode": mode,
                "reason": reasons.get(port_id, "") if mode == HELD else "",
                "at": now_utc(),
                "by": user.display_name[:200],
                "by_id": user.user_id,
                "moves": [],
            }
            for port_id in port_ids
        ]
    )
    names = ("mode", "reason", "at", "by", "by_id", "moves")
    db.execute(
        query.on_conflict_do_update(
            index_elements=[RackVlanPort.port_id],
            set_={name: query.excluded[name] for name in names},
        )
    )


def by_hand_again(db: Session, device_ids: Collection[int]) -> None:
    """Die Quelle hat gewechselt: Der neue Stand soll nichts ersetzen, was niemand geprüft hat.
    Festgehaltenes und RADIUS bleiben für die nächste Umstellung gemerkt."""
    db.execute(
        update(RackDevice)
        .where(RackDevice.id.in_(device_ids), RackDevice.vlans_auto.is_(True))
        .values(vlans_auto=False, vlans_seen_at=None)
    )
    ports = (
        select(RackPort.id)
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .where(RackPortGroup.device_id.in_(device_ids))
    )
    db.execute(update(RackVlanPort).where(RackVlanPort.port_id.in_(ports)).values(missing=None))
    # Zeilen ohne Angabe braucht es dann nicht mehr
    db.execute(
        delete(RackVlanPort).where(
            RackVlanPort.port_id.in_(ports),
            RackVlanPort.mode == "",
            RackVlanPort.no_radius.is_(False),
        )
    )


def origin_text(db: Session, device: RackDevice) -> str:
    """Für den Verlauf: „vom Switch, festgehalten: 49-50, RADIUS: 1-24“"""
    if not device.vlans_auto:
        return "von Hand"
    names: dict[str, list[str]] = {HELD: [], RADIUS: []}
    for mode, prefix, number in db.execute(
        select(RackVlanPort.mode, RackPortGroup.prefix, RackPort.number)
        .join(RackPort, RackPort.id == RackVlanPort.port_id)
        .join(RackPortGroup, RackPortGroup.id == RackPort.group_id)
        .where(RackPortGroup.device_id == device.id, RackVlanPort.mode != "")
        .order_by(RackPortGroup.sort, RackPortGroup.id, RackPort.number)
    ).all():
        names[mode].append(port_name(prefix, number))
    return "; ".join(
        [
            "vom Switch",
            *(
                f"{label}: {names_text(names[mode])}"
                for mode, label in ((HELD, "festgehalten"), (RADIUS, "RADIUS"))
                if names[mode]
            ),
        ]
    )
