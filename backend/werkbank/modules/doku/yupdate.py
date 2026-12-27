"""Aufbau einer Yjs-Änderung prüfen, bevor die Bibliothek sie liest (Format „update v1“).

Die Bibliothek liest verschachtelte Werte rekursiv und ohne Grenze. Deshalb geht der Server jede
Änderung aus einem Browser erst selbst durch, ohne Rekursion. Was nicht dem Format entspricht,
was der Editor nie schickt oder was zu tief verschachtelt ist, wird abgelehnt.
"""

# Der Editor braucht zwei Ebenen (Spaltenbreiten, Eigenschaften einer Auszeichnung)
VALUE_DEPTH_MAX = 16

_VAR_BYTES_MAX = 10

# Arten von Einträgen (die unteren vier Bit der Kopfzeile)
_GC, _DELETED, _JSON, _BINARY, _STRING, _EMBED, _FORMAT, _TYPE, _ANY = range(9)
_SKIP = 10
_HAS_ORIGIN, _HAS_RIGHT_ORIGIN, _HAS_PARENT_SUB = 0x80, 0x40, 0x20

# Gemeinsame Datentypen: Liste, Zuordnung, Text, XmlElement, XmlFragment, XmlHook, XmlText
_TYPES = range(7)
_NAMED_TYPES = (3, 5)

# Werte: Art → feste Länge in Byte
_FIXED = {127: 0, 126: 0, 124: 4, 123: 8, 122: 8, 121: 0, 120: 0}
_INTEGER, _TEXT, _OBJECT, _ARRAY, _BUFFER = 125, 119, 118, 117, 116


class UpdateError(ValueError):
    """Die Änderung wird nicht angenommen."""


class Reader:
    def __init__(self, data: bytes) -> None:
        self.data = data
        self.pos = 0

    def byte(self) -> int:
        if self.pos >= len(self.data):
            raise UpdateError("Die Änderung ist unvollständig.")
        value = self.data[self.pos]
        self.pos += 1
        return value

    def skip(self, count: int) -> None:
        if count > len(self.data) - self.pos:
            raise UpdateError("Die Änderung ist unvollständig.")
        self.pos += count

    def number(self) -> int:
        value = 0
        for index in range(_VAR_BYTES_MAX):
            byte = self.byte()
            value |= (byte & 0x7F) << (7 * index)
            if byte < 0x80:
                return value
        raise UpdateError("Eine Zahl ist zu lang.")

    def count(self) -> int:
        """Anzahl folgender Einträge; jeder braucht mindestens ein Byte."""
        value = self.number()
        if value > len(self.data) - self.pos:
            raise UpdateError("Die Änderung ist unvollständig.")
        return value

    def block(self) -> bytes:
        """Text oder Bytes mit vorangestellter Länge."""
        length = self.number()
        start = self.pos
        self.skip(length)
        return self.data[start : self.pos]

    def identifier(self) -> None:
        self.number()
        self.number()


def _check_values(reader: Reader, count: int) -> None:
    """`count` Werte lesen. `open_` merkt sich je Ebene, wie viele noch fehlen, und ob es ein
    Objekt ist (dann steht vor jedem Wert sein Name)."""
    open_: list[tuple[int, bool]] = [(count, False)]
    while open_:
        left, named = open_.pop()
        if left == 0:
            continue
        open_.append((left - 1, named))
        if named:
            reader.block()
        kind = reader.byte()
        if kind in _FIXED:
            reader.skip(_FIXED[kind])
        elif kind == _INTEGER:
            reader.number()
        elif kind in (_TEXT, _BUFFER):
            reader.block()
        elif kind in (_ARRAY, _OBJECT):
            if len(open_) > VALUE_DEPTH_MAX:
                raise UpdateError("Ein Wert ist zu tief verschachtelt.")
            open_.append((reader.count(), kind == _OBJECT))
        else:
            raise UpdateError("Unbekannte Art von Wert.")


def _check_content(reader: Reader, kind: int) -> None:
    if kind == _DELETED:
        reader.number()
    elif kind == _JSON:
        for _ in range(reader.count()):
            reader.block()
    elif kind in (_BINARY, _STRING, _EMBED):
        reader.block()
    elif kind == _FORMAT:
        reader.block()
        reader.block()
    elif kind == _TYPE:
        type_ref = reader.number()
        if type_ref not in _TYPES:
            raise UpdateError("Unbekannter Datentyp.")
        if type_ref in _NAMED_TYPES:
            reader.block()
    elif kind == _ANY:
        _check_values(reader, reader.count())
    else:
        # Auch eingebettete Dokumente: Der Editor kennt sie nicht
        raise UpdateError("Unbekannte Art von Eintrag.")


def _check_item(reader: Reader) -> bool:
    """Einen Eintrag lesen. Zurück kommt, ob er ein eigener Baustein (Datentyp) ist."""
    info = reader.byte()
    if info in (_GC, _SKIP):
        reader.number()
        return False
    if info & _HAS_ORIGIN:
        reader.identifier()
    if info & _HAS_RIGHT_ORIGIN:
        reader.identifier()
    if not info & (_HAS_ORIGIN | _HAS_RIGHT_ORIGIN):
        if reader.number() == 1:
            reader.block()
        else:
            reader.identifier()
        if info & _HAS_PARENT_SUB:
            reader.block()
    # Bit 0x10 ist im Format nicht vergeben und führt so zu einer unbekannten Art
    kind = info & 0x1F
    _check_content(reader, kind)
    return kind == _TYPE


def read_payload(data: bytes) -> bytes:
    """Inhalt einer Nachricht (Länge, dann Bytes)."""
    return Reader(data).block()


def check_update(update: bytes) -> int:
    """Wirft UpdateError, wenn die Änderung nicht angenommen wird.

    Zurück kommt die Zahl der Bausteine darin, auch der im Dokument nicht sichtbaren: Tiefer als
    diese Zahl kann nichts verschachtelt sein."""
    types = 0
    reader = Reader(update)
    for _ in range(reader.count()):
        items = reader.count()
        reader.identifier()
        for _ in range(items):
            types += _check_item(reader)
    # Gelöschte Bereiche: je Browser-Fenster eine Liste aus Anfang und Länge
    for _ in range(reader.count()):
        reader.number()
        for _ in range(reader.count()):
            reader.identifier()
    if reader.pos != len(update):
        raise UpdateError("Nach der Änderung folgen weitere Daten.")
    return types
