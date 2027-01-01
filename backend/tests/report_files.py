"""Erfundene Prüfprotokolle: derselbe Aufbau wie bei den Herstellern, ausgedachte Werte."""

from collections.abc import Sequence


def pdf(pages: Sequence[str]) -> bytes:
    """Kleinste PDF-Datei mit einer Textzeile je Zeile"""
    objects = [b"<</Type/Catalog/Pages 2 0 R>>", b"", b""]
    objects[2] = b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>"
    kids = []
    for page in pages:
        lines = []
        for line in page.splitlines():
            text = line.encode("cp1252").replace(b"\\", b"\\\\")
            lines.append(b"(" + text.replace(b"(", b"\\(").replace(b")", b"\\)") + b") Tj T*")
        stream = b"BT /F1 8 Tf 30 820 Td 10 TL\n" + b"\n".join(lines) + b"\nET"
        objects.append(b"<</Length %d>>stream\n%s\nendstream" % (len(stream), stream))
        objects.append(
            b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents %d 0 R"
            b"/Resources<</Font<</F1 3 0 R>>>>>>" % len(objects)
        )
        kids.append(b"%d 0 R" % len(objects))
    objects[1] = b"<</Type/Pages/Count %d/Kids[%s]>>" % (len(kids), b" ".join(kids))
    out, starts = b"%PDF-1.4\n", []
    for number, body in enumerate(objects, 1):
        starts.append(len(out))
        out += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    table = b"".join(b"%010d 00000 n \n" % start for start in starts)
    size = len(objects) + 1
    return (
        out
        + b"xref\n0 %d\n0000000000 65535 f \n%s" % (size, table)
        + b"trailer<</Size %d/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF" % (size, len(out))
    )


def exfo(
    fiber: int,
    wave: int = 1310,
    loss: str = "0,250",
    *,
    result: str = "Best.",
    length: str = "0,1420",
    cable: str = "LWL 1",
    time: str = "09:10:00",
) -> str:
    return f"""Allgemeine Hinweise
Testdatum: 12.05.2026 Kunde: Beispiel
Testzeit: {time} Firma: Messfirma Beispiel
Kabelbezeichnung: {cable} Faserkennung: F{fiber:03}
Span length: {length} km Average loss: 1,100 dB/km Injection level: 17,0 dB
Span loss: {loss} dB Average splice loss: ---
OTDR-Bericht ({wave} nm (9 µm)) {result}
Unterschrift: ____ Datum: 20.05.2026 Seite 1 von 2"""


def exfo_report(count: int, **changed: str) -> list[str]:
    """Je Faser zwei Wellenlängen, dazu jeweils das zweite Blatt ohne Messwerte"""
    second = "OTDR-Bericht ({} nm (9 µm)) Best.\nTest Parameters\nSeite 2 von 2"
    return [
        page
        for fiber in range(1, count + 1)
        for wave in (1310, 1550)
        for page in (exfo(fiber, wave, **changed), second.format(wave))
    ]


def fluke(name: str, result: str = "ERFOLGREICH", loss: str = "0.30 0.20", events: str = "") -> str:
    return f"""Kabelkennung: {name} Testzusammenfassung: {result}
Datum/Uhrzeit: 12/05/2026 11:20:30 n = 1.48 (850 nm) Koeffizient: -68.0dB (850 nm)
Kabeltyp: 50/125 n = 1.47 (1300 nm)
LinkWare™ PC Version 11.4
OTDR Ende1 {result}
850 nm (dB)
Meter (m)
1300 nm (dB)
850 nm 1300 nm
Messungen Status Wert Grnz. Wert Grnz.
Gesamt Länge (m) 64.20
Gesamt Dämpfung (dB) {loss}
ORL (dB) 33.00 34.00
Ereignisse
{events}"""


EVENTS = """64.20 m Ereignis Rücklauf fehlgeschlagen
Dämpfung (dB) 0.90 f 0.75 N.A.
41.30 m Reflexion fehlgeschlagen
Dämpfung (dB) N.A. 4.81 f 0.75
rückstrahlung (db) -30.10 f -35.00 -36.00 -35.00"""


def afl(fiber: int, side: str = "Raum 1", length: str = "52,40", losses: str = "0,21 0,12") -> str:
    first, second = losses.split()
    return f"""Cable Information:
Cable ID: LWL 4 End 1: Raum 1
Fiber Number: {fiber} End 2: Raum 2
Test Date: 12.05.2026 10:00:0{fiber} OTDR Located At: {side}
Operator 1: Beispiel Company Name: Messfirma Beispiel
Link Length: {length} m
Link Loss: {first} dB
Link Length: 52,40 m
Link Loss: {second} dB
850nm
1300nm"""


YOKOGAWA = """Link Report
Reportdatum:
18/05/2026 19:19
Yokogawa Meters & Instruments
Messdaten:
0.175 km
12/05/2026 08:53"""
HP = """Version 2.2 Release
HP OTDR-Toolkit
20.05.2026 12:00:30 Seite 1
Meßdatum und -zeit: 12.05.2026 16:42:21"""
