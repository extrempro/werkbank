# Änderungsprotokoll

Alle nennenswerten Änderungen an der Werkbank. Format nach [Keep a Changelog](https://keepachangelog.com/de/1.1.0/), Versionen nach [SemVer](https://semver.org/lang/de/).

## [Unveröffentlicht]

## [0.497.0] – 2027-01-02

### Neu

- **Gemeinsam genutzte Geräte** (Migration `0225`): Passive Geräte der Infrastruktur (Blende, Kabelführung, Fachboden, Patchfeld, Kassettenrahmen, passives „Sonstiges“) brauchen weder Bereich noch zuständige Abteilung, wenn sie als „gemeinsam genutzt“ geführt werden. Neue Spalte `rack_devices.shared`, für vorhandene Geräte aus. Ändern darf sie, wer mindestens einen Bereich pflegt; was Verbindungen löst, und der Weg zurück in einen Bereich bleiben bei `Racks.Admin`. Regeln in `racks/shared.py`, Spec unter „Gemeinsam genutzt“.
- Dazu Auswahl „Wer pflegt das Gerät?“ beim Anlegen, Einbauen und Bearbeiten, Mehrfachbearbeitung „Gemeinsam nutzen“, Marke, Filter und Gruppe „Gemeinsam“, Spalte „Gemeinsam genutzt“ in Excel, CSV-Export und Import.

## [0.496.0] – 2027-01-02

### Neu

- **HA-Cluster in der Liste „Infrastruktur“:** FortiGates eines Clusters stehen wie die Switches eines Stacks als Block zusammen, mit Filter „Im Cluster“, Gruppierung, Suche und Spalte „HA-Cluster“ im Excel-Export. Erkannt wie im Netzplan (`racks/bundles.py`), ohne Migration. Am Gerät nennt der Kopf alle Knoten.

### Geändert

- **Genutzte IP-Adressen:** Gemeinsame Adressen stehen am Cluster oder Stack und gelten als sicher erkannt, wenn alle Knoten eingetragen sind. Die eigene Adresse eines Knotens bleibt an ihm. Dieselbe Anzeige gilt überall, wo ein Gerät hinter einer Adresse steht.
- Begründungen bei genutzten Adressen richten sich einheitlich nach den Rechten der Person.

## [0.495.2] – 2027-01-02

### Sicherheit

- **Hosts aus Zabbix außerhalb des IT-Monitorings:** Eine gemeinsame Prüfung (`monitoring/zabbix/visible.py`) regelt für VLANs an Switches, Netzplan und genutzte Adressen, welche Hosts eine Person sieht, nach denselben Rechten wie im IT-Monitoring.

### Geändert

- Test zu vielen VPN-Einwahltunneln im Netzplan misst Rechenzeit statt Uhrzeit; die Grenze von 5 Sekunden bleibt (nur Entwicklung).
- Test zum Standortbaum wartet, bis die Etage geladen ist (nur Entwicklung).

## [0.495.1] – 2027-01-02

### Sicherheit

- Rechteprüfung beim Speichern einer IP-Adresse vereinheitlicht: Ein Gerät angeben kann nur, wer es lesen darf. Ohne dieses Recht bleibt die Zuordnung wie bisher stehen.
- Verlauf einer IP-Adresse: Angaben zu Geräten aus dem IT-Bestand richten sich nach dem Recht im IT-Bestand.

## [0.495.0] – 2027-01-02

### Neu

- **Geräte frei auf dem Grundriss** (Migration `0224`): Was direkt in einem Raum oder Flur steht, bekommt unter „Standorte“ einen Punkt. Neue leere Spalten `point_x`, `point_y` an `inventory_hardware` und `rack_devices`, in Prozent des Raums wie bei den Arbeitsplätzen; sie entfallen beim Wechsel des Raums, am Arbeitsplatz, an der Stelle und im Rack. Schnittstelle `/api/racks/grundriss` (`racks/floor_devices.py`), Oberfläche `inventory/useFloorDevices.tsx`. Jede Quelle nur mit ihrem eigenen Recht.
- Am Raum stehen alle Geräte, die dort direkt stehen, in einer Liste. Sie ersetzt „Geräte ohne Rack“.

## [0.494.0] – 2027-01-02

### Geändert

- **„Rack-Geräte“ heißt „Infrastruktur“**, der einzelne Eintrag „Infrastruktur-Gerät“: im Menü, auf allen Seiten, in Meldungen, Excel-Dateien, Statistik, globaler Suche und Handbuch. Adressen, Rechte, Schnittstellen und gespeicherte Daten bleiben. Im Verlauf der IP-Adressen bleibt der frühere Name gespeichert und wird beim Ausgeben übersetzt (`network/ips.py`); im Audit-Log heißt es weiter „Rack-Gerät“, damit die Suche dort alles findet.
- **Schnellsuche** findet die Seite auch unter dem früheren Namen (`formerly` in `navigation.ts`).

## [0.493.0] – 2027-01-02

### Neu

- **Flur als Art eines Raums** (`kind` = `flur`, ohne Migration): eigene Farbe mit gestricheltem Rand, eigener Abschnitt in der Raumliste, im Grundriss unter den anderen Räumen. Racks stehen weiter nur in Technikräumen (`inventory/room_kinds.py`, im Browser `roomKinds.ts`); andere Abteilungen sehen „Flur“ und die Nummer.
- **Räume freier zeichnen** (`inventory/shapeMath.ts`): „Rechtwinklig“ hält alle Seiten gerade, der kleine Punkt auf einer Wand verschiebt die ganze Wand, „Rechteck anbauen“ und „Rechteck ausschneiden“ machen aus einem Raum ein T, L oder U. Räume haben bis zu 60 statt 24 Ecken.

### Behoben

- „Räume bearbeiten“ fuhr bei langen, flachen Räumen vom Grundriss weg statt heran.

## [0.492.0] – 2027-01-02

### Neu

- **Genutzte Adressen übernehmen** (`network/used_hosts.py`, `network/used_api.py`, `UsedAddresses.tsx`): Zu Adressen, die Zabbix, eine FortiGate oder das DNS nennt, findet die Werkbank Name und Gerät und trägt sie gesammelt ein, am Netz und über alle Netze (`GET`/`POST /api/netz/genutzt`). Sicheres (Seriennummer, Zuordnung von Hand, Interface der FortiGate) ist vorausgewählt, gleiche Namen sind nur ein Vorschlag. Eingetragene Adressen ohne Gerät bekommen es dabei mit.

### Geändert

- **„Adresse vergeben“** füllt bei einer genutzten Adresse Name, Art und Gerät vor und sagt, woher die Angaben kommen.
- **„Nicht eingetragen, aber genutzt“** berücksichtigt auch die Interfaces der FortiGates; „Nächste freie“ überspringt sie. In Netzen, die man pflegt, stehen diese Adressen im neuen Kasten statt unter „Punkte zu klären“.

## [0.491.0] – 2027-01-02

### Geändert

- **Blätter mit Kopf als Karte** auch bei Access Points, DNS-Einträgen, Verbindungen, Patchkabeln und in der Lizenzverwaltung bei Stellen, Kontingenten und Paketen. Notiz, letzte Änderung und Zugehörigkeit stehen im Kopf statt in eigenen Abschnitten, Offenes unter „Zu klären“.
- **Partner im IT-Budget:** Kopf als Karte mit Zahl der Verträge, laufenden Kosten im Jahr und Rechnungen; Kundennummer zum Kopieren.
- **Software:** Kopf als Karte mit vergebenen Lizenzen, Bezahlung, Zuständigen und Notiz. Was dort steht, entfällt unter „Angaben“.
- Löschen steht bei Partner und Software hinter „…“.

## [0.490.0] – 2027-01-02

### Geändert

- **NetBird-Peers, Zabbix-Hosts, FortiGate-Objekte und -Policies:** Einzelheiten im Blatt von rechts mit Kopf als Karte, „Zu klären“ und Blättern statt neben der Liste, die Tabelle behält ihre Breite. Die Policy zeigt ihren Weg als Stationen; ihre Filter lassen sich einklappen. Ein Gerät zum Host ordnet man im Fenster zu. Die Zahlen zum Fabric-Sync stehen unter der Liste der Objekte.
- **Rack-Modelle:** Ein Klick zeigt zuerst das Modell mit gezeichneten Anschlüssen, auch ohne „Verwalten“; „Bearbeiten“ öffnet das Fenster.
- **Rack-Geräte:** Kachel in der Farbe der Art, Filter einklappbar, Filter ohne Treffer entfallen, kürzerer Kopf.

### Entfernt

- `components/DetailPane.tsx` (Detail neben der Liste) und seine Gestaltung, ersetzt durch `components/EntrySheet.tsx`.

## [0.489.0] – 2027-01-01

### Geändert

- **Zuständigkeiten, Verträge, Jahresplanung und Konten im aktuellen Design:** kompakter Kopf (`components/ListHead.tsx`), Einzelheiten im Blatt von rechts mit Kopf als Karte, „Zu klären“, „Vorige“ und „Nächste“ und festen Knöpfen (`components/EntrySheet.tsx`), feste Arten als Marke (`components/TypeTag.tsx`).
- **Zuständigkeiten:** Das Blatt zeigt zuerst, wer zuständig ist, auch vorgesehene Rollen ohne Person. Eintragen, Rolle ändern und Laufwerk bearbeiten öffnen ein Fenster.
- **Verträge:** Blatt statt Ansicht neben der Liste, Laufzeit als Linie mit dem letzten Tag zum Kündigen. Die Kacheln über der Liste entfallen; Soll und Ist stehen bei der Trefferzahl, der Rest an den Filtern.
- **Jahresplanung:** Rechenweg je Budgetposten; abweichend planen im Fenster. **Konten:** Plan, Ist und Hochrechnung als Balken.

## [0.488.0] – 2027-01-01

### Neu

- **Abteilungen in der Dokumentation:** neue Verweisart „Abteilung“ (`doku/refs.py`, Leserecht wie im übrigen IT-Bestand), zu finden über Name oder Kürzel. Die Seite der Abteilung zeigt im letzten Reiter und im Überblick, welche Doku-Seiten auf sie verweisen, nur solche, die man lesen darf. Ohne Migration.

## [0.487.0] – 2027-01-01

### Geändert

- **Details einer Adresse** (öffentlich und in einem Netz) in einem gemeinsamen Blatt (`modules/network/AddressSheet.tsx`, `PublicSheet.tsx`, `HostSheet.tsx`): Kopf als Karte, „Zu klären“, der Weg vom Namen bis zum Gerät (`AddressWay.tsx`), Software mit Zuständigen, Notiz und Verlauf; dazu „Vorige“ und „Nächste“ und feste Knöpfe unten.
- **Kopf eines Blocks** öffentlicher IPs als Karte mit Belegung, nächster freier Adresse, Provider, Vertrag, letzter Änderung und Notiz. `GET /api/netz/ips` liefert dafür `updated_at` am Block.
- **Regeln** (`CLAUDE.md`, `docs/design.md`): aktuelles Design für Listen und für Details.

## [0.486.0] – 2027-01-01

### Geändert

- **Konten ohne Stelle:** „Zuständig“ ist jetzt eine Stelle (`lic_accounts.responsible_position_id`, Migration 0223); angezeigt wird, wer sie gerade besetzt. Auch für mehrere Konten, in der Suche und im Excel-Export. `GET /api/licensing/accounts/choices/positions` ersetzt `/people`.
- **M365-Einstellungen:** „Verantwortlich“ ist jetzt eine Stelle (`cfg_setting_meta.owner_position_id`, Migration 0223) statt freiem Text, auch für mehrere Einstellungen und im Excel-Export.
- Die Migration ersetzt Personen und Namen, die zu genau einer Stelle gehören. Andere Angaben bleiben, bis jemand eine Stelle wählt oder sie entfernt.
- **Seite der Stelle:** „Zuständig für“ nennt auch Konten ohne Stelle und M365-Einstellungen, je nach Leserecht. Eine zuständige Stelle lässt sich nicht löschen; beim Zusammenführen wandern die Einträge mit.
- **Seite der Abteilung** nennt beides ebenfalls, über die Abteilung der zuständigen Stelle und je nach Leserecht.
- **Suche:** M365-Einstellungen sind auch über die verantwortliche Stelle und ihre Person zu finden.
- Eine vorgemerkte Mehrfachaktion, deren Angaben nach einem Update nicht mehr passen, meldet das über die Glocke.

## [0.485.0] – 2027-01-01

### Neu

- **Seite der Stelle** zeigt, wofür die Stelle zuständig ist (Software, Laufwerke, Teams mit Rollen), dazu Software und offene Verleihe der Person (`inventory/position_links.py`, `GET /api/inventory/positions/{id}/links`). Software nur mit Leserecht, sonst steht dort nur, dass es Zugänge gibt.
- **Personenwechsel an der Stelle** nennt die Software-Zugänge der bisherigen Person mit Link zur Nutzerliste (`inventory/LeavingSoftware.tsx`, `POST /api/inventory/exits/leaving/software`), überall, wo nach den Geräten gefragt wird. Nur ein Hinweis, geändert wird nichts; läuft ein Austritt, entfällt er.

### Behoben

- **Software-Liste:** „Zuständig“ zeigt auch, wer über eine Stelle eingetragen ist, und nennt unbesetzte Stellen. Der Reiter „Software“ im Projekt zeigt diese Personen mit Bild und Link.

## [0.484.0] – 2027-01-01

### Neu

- **Zuständige Abteilung an DNS-Zonen und öffentlichen IP-Blöcken** (`department_id`, Migration 0222): Pflicht beim Anlegen und Bearbeiten, sobald es Abteilungen gibt; vorhandene Einträge bleiben ohne, bis sie jemand bearbeitet. Marke in Liste und Kopf, Filter „Ohne Abteilung“ und nach Abteilung (`?abteilung=`), Gruppieren bei den Zonen, Spalte im Excel-Export.
- **Mehrere auf einmal zuordnen:** Auswahl in der Liste der DNS-Zonen und „Abteilung für mehrere Blöcke“ bei den öffentlichen IPs, mit Vorschau (`POST /api/netz/zones/bulk/…`, `/api/netz/ip-blocks/bulk/…`).
- Die Seite einer Abteilung nennt unter „Zuständig für“ auch DNS-Zonen und öffentliche IP-Blöcke, nur mit dem Recht „Netz“.

### Geändert

- Import (CSV, NetBox): Die gewählte Abteilung gilt auch für neue DNS-Zonen und öffentliche Blöcke.
- Die Liste der IP-Adressen findet öffentliche Blöcke auch über den Filter nach Abteilung.
- Läuft gerade eine andere Mehrfachänderung, kommt eine verständliche Meldung statt eines Fehlers.

## [0.483.0] – 2027-01-01

### Geändert

- **Einheitlicher Kopf der Detailseiten** (`components/HeadCard.tsx`) bei Netz, übergeordnetem Netz, VLAN, DNS-Zone, Rack-Gerät, fester Leitung, Hardware, Arbeitsplatz, Stelle und Abteilung: oben Zeichen, Name und Knöpfe, darunter Kennzahlen, unten ein Band mit Standort, Zuständig, Bereich, letzter Änderung mit Datum und Notiz. Löschen und „Liste einfügen“ stehen hinter „…“. Ersetzt fünf verschiedene Bauarten.
- Feste Leitungen zeigen ihre beiden Enden mit einer Linie in der Kabelfarbe, Rack-Geräte die Belegung der Anschlüsse als Balken.
- `GET /api/netz/vlans/{id}` und `/api/netz/uebergeordnet/{id}` liefern den Standort mit Farbe (`site_ref`), `GET /api/racks/strecken/{id}` die Standorte beider Enden (`sites`).
- **Regeln** (`CLAUDE.md`, `docs/design.md`): zuständige Abteilung immer als Marke, einheitlicher Kopf für Detailseiten.
## [0.482.0] – 2027-01-01

### Neu

- **Seite je Abteilung** unter „Abteilungen“ im IT-Bestand (`inventory/department_page.py`, `GET /api/inventory/departments` und `/{id}`): Stellen, Arbeitsplätze, Geräte, M365-Pakete, Kontingente und Software, dazu Netze, VLANs, Racks, Rack-Geräte, Software, Laufwerke und Teams, für die sie zuständig ist. Alles wird zusammengestellt, ohne eigenes Feld und ohne Migration. Jeder Teil fehlt ohne das passende Leserecht ganz, auch seine Anzahl.
- **Offene Tickets der Abteilung** (`GET /api/tickets/by-department/{id}`) mit denselben Rechten wie an der Stelle; fremde Bereiche nur als Anzahl.
- **Filter „Abteilung“** (`?abteilung=`) in Stellen, Arbeitsplätzen (beide auch im Excel-Export), IP-Adressen, VLANs, Racks, Rack-Geräten und Zuständigkeiten.
- Die Suche findet Abteilungen, die Marke an der Stelle führt zu ihrer Seite.

### Behoben

- **Tickets an Stelle und Arbeitsplatz:** Der Abschnitt fehlte auch mit Zugang zum Ticketsystem, weil `Layout.tsx` nur die App-Rollen weitergab.
- Steht in der Adresse ein unbekannter Standort oder eine unbekannte Abteilung, zeigen Stellen, Arbeitsplätze und Hardware nichts statt der Einträge „ohne“.

## [0.481.1] – 2027-01-01

### Behoben

- **Abgleich mit der Personalliste:** Kostenstellen mit mehr als 80 Zeichen brechen das Übernehmen nicht mehr ab, weder bei gleichem Anfang noch beim nächsten Abgleich. Gekürzte Namen werden gezählt („… (2)“) und die Zuordnung gemerkt.

## [0.481.0] – 2027-01-01

### Neu

- **Abteilung in der Hardware-Liste** (`inventory/hardware_usage.py`, `departments` in `GET /api/inventory/hardware`): ermittelt aus Verleih (Stelle der Person im Stellenplan), Stelle, Arbeitsplatz samt Pool oder Rack-Gerät, ohne eigenes Feld und ohne Migration. Spalte, Filter `department` (0 = ohne), Sortieren, Gruppieren, Suche, gespeicherte Filter und Spalte „Abteilung“ im Excel-Export.

### Geändert

- **Statistik der Hardware nach Abteilung** nutzt dieselbe Ermittlung: Geräte an Pool-Arbeitsplätzen, verliehene Geräte und Geräte im Rack zählen jetzt bei ihrer Abteilung statt unter „ohne Abteilung“.
- In schmaleren Fenstern weicht in der Hardware-Liste die Spalte „Garantie bis“.

## [0.480.0] – 2027-01-01

### Neu

- **Was eine LWL-Leitung schafft** (`racks/reach.py`, `reach` und `reach_count` in `GET /api/racks/strecken`, `reaches` in `GET /api/racks/strecken/{id}`, `reach` in `GET /api/racks/anschluesse/{id}`): Einschätzung für 1, 10, 25, 40 und 100 Gbit/s je Nummer und für den ganzen Weg, aus Messwerten, Fasertyp und veröffentlichten Grenzwerten. Genannt wird das übliche Modul zur Faser (SR an Multimode, LR an Singlemode); 40 und 100 Gbit/s stehen an Multimode getrennt, weil sie über ein Faserpaar nur mit besonderen Modulen gehen.
- **Feste Leitungen:** Zeile und Filter „Schafft voraussichtlich“, zwei Spalten im Excel-Export.

## [0.479.0] – 2027-01-01

### Geändert

- **Marke der Abteilung an weiteren Stellen:** Kosten je Abteilung und Personen an Kontingenten (Software), Eintritte und Austritte, Übersicht, Vorgänge und Abgleich mit Entra (Lizenzverwaltung), Stelle des Melders am Ticket, Gerätekarte in der Dokumentation. Die Antworten liefern dafür `department_ref` neben dem Namen.
- **Eigene Spalte „Abteilung“** statt einer Unterzeile bei Eintritten, Vorgängen der Lizenzverwaltung und Personen an Kontingenten.
- **Paketlisten:** `starlette`, `anyio` und `@tiptap/core` stehen jetzt als direkte Abhängigkeiten in `backend/pyproject.toml` und `frontend/package.json`, weil der Code sie direkt nutzt. Installiert werden dieselben Versionen wie bisher.

## [0.478.0] – 2027-01-01

### Neu

- **Abteilungen mit Farbe und Kürzel** (`inventory/departments.py`, Migration 0221: `color` und `short` an `inventory_departments`): in den Stammdaten einstellbar, sonst vorgeschlagen. Die Antworten zu Netzen, VLANs, Racks, Rack-Geräten, Bereichen, Stellen, Arbeitsplätzen, Lizenz-Stellen und Kontingenten liefern beides mit.
- **Marke der Abteilung** (`components/DeptTag.tsx`) in Listen, Gruppenköpfen und Details.

### Geändert

- **„Zuständig“** steht bei IP-Adressen, VLANs, Racks und Rack-Geräten direkt hinter dem Namen; **Stellen** haben eine eigene, sortierbare Spalte „Abteilung“. Nach Abteilung gruppiert steht sie nur im Kopf der Gruppe.

### Behoben

- Gleichzeitig angelegte oder umbenannte Abteilungen mit gleichem Namen weist der Server jetzt immer verständlich ab.

## [0.477.0] – 2027-01-01

### Neu

- **Gerät hinter DNS-Einträgen und Adressen** (`network/behind.py`, `behind` in `GET /api/netz/zones/{id}`, `/api/netz/netze/{id}` und `/api/netz/ips`): Gerät mit Art und Ort, bei A, AAAA, CNAME, MX und PTR über die Adresse aufgelöst, auch über öffentliche IPs mit „Ziel intern“. Namen und Orte nur mit Leserecht für „Racks & Kabel“ bzw. den IT-Bestand. Filter, Gruppierung, Suche und Spalten im Excel-Export.
- **Geräte verknüpfen:** Heißt genau ein Gerät wie eine Adresse ohne Gerät, wird es vorgeschlagen (`POST /api/netz/netze/adressen/{id}/geraet`, Massenaktion `verknuepfen` mit Vorschau).
- **DNS-Typen** mit Symbol und Farbe nach Aufgabe, Leiste „Art“ als Filter und Legende, SPF, DKIM und DMARC unter ihrem Namen.

### Geändert

- **Kopf von Netz und DNS-Zone:** am Netz Belegung, nächste freie Adresse, VLAN und Standort in einem Kasten; an der Zone eine Zeile, seltene Aktionen hinter „…“, Filter einklappbar.
- Excel-Export der Netze: Die Spalte „Rack-Gerät“ heißt „Gerät“, dazu „Geräteart“ und „Ort“.
- **Sicherheitskritische Pfade** (`.github/sicherheitskritisch.txt`): Hochladen der Prüfprotokolle und Lesen der PDFs (`racks/run_tests_api.py`, `racks/report_read*.py`) sowie das gemeinsame Annehmen von Dateien (`core/uploads.py`) aufgenommen.

## [0.476.0] – 2027-01-01

### Neu

- **Messwerte aus Prüfprotokollen** (`racks/report.py`, `report_read.py`, `report_read_child.py`, Migration 0220: `faults` und `readings` an `rack_run_tests`): PDFs von EXFO, Fluke und AFL mit Länge, Dämpfung und Ergebnis je Faser, von Yokogawa und HP nur das Datum. Vorschau über `POST /api/racks/strecken/{id}/protokolle/lesen`, gespeichert wird erst beim Hochladen.
- **Zuordnung** der Fasern zu den Nummern der Leitung, Ergebnis je Nummer, Hinweis „auffällig“ gegenüber den übrigen Fasern.
- Neues Paket `pypdfium2` (Text aus PDFs).

## [0.475.0] – 2027-01-01

### Neu

- **Fasertyp an weiteren Stellen:** „Aus NetBox holen“ und CSV-Dateien aus NetBox übernehmen den Kabeltyp (`smf-os2`, `mmf-om4` …) für Patchkabel und feste Leitungen zwischen LWL-Anschlüssen; beim direkten Uplink eines Geräts ohne Rack ist er wählbar (`link.fiber`); die Kabelansicht und 3D liefern und zeigen ihn (`fiber` in `GET /api/racks/raum/{id}/kabel`); die globale Suche nennt und findet ihn.
- **Kabelansicht und 3D:** Singlemode, Multimode und LWL ohne Angabe lassen sich einzeln ausblenden.

### Geändert

- **Kabelfarben** überall gleich (`--kabel-…` in `styles.css`, `WIRE_COLORS`): Singlemode gelb, Multimode türkis, LWL ohne Angabe blass türkis, Strom anthrazit bzw. grau, Kupfer blau, eigene Arten violett.

## [0.474.0] – 2027-01-01

### Neu

- **Prüfprotokolle an festen Leitungen** (`rack_run_tests`, `racks/run_tests.py`, `run_tests_api.py`, Migration 0219): PDF, PNG oder JPG bis 20 MB mit Datum, „Gemessen von“, Ergebnis und Notiz, für die ganze Leitung oder einzelne Nummern. Je Nummer zählt die jüngste Messung. Ablage in `RACK_DOCUMENTS_DIR` (Vorgabe im Volume der Belege).
- **Fasertyp** an festen LWL-Leitungen und LWL-Patchkabeln (`fiber`, OS1, OS2, OM1 bis OM5, freiwillig): Warnung, wenn sich auf einem Weg Singlemode und Multimode treffen; Filter in allen drei Reitern, Spalte in Excel und CSV. Bei Kassetten gilt deren Kabel.
- **„Feste Leitungen“:** Stand der Prüfung, Filter „Prüfprotokoll“, Sortierung „Geprüft“ und „Bearbeiten“ für mehrere (Fasertyp).

### Geändert

- „Bezeichnung ändern“ am Kabel heißt „Kabel bearbeiten“, „Umbenennen“ an der festen Leitung „Bearbeiten“.

## [0.473.1] – 2027-01-01

### Behoben

- **Gerät aus der Topologie anlegen:** Nach „Anlegen und nächstes eintragen“ öffnet sich die Maske leer für das nächste Gerät; vorher blieben die alten Angaben stehen und die Knöpfe gesperrt (`TopologyPage.tsx`).
- **Tests:** Ein Test zum Patchkabel am Gerät ohne Rack bediente eine falsche Adresse und scheiterte deshalb gelegentlich (`standing.test.tsx`).

## [0.473.0] – 2027-01-01

### Neu

- **Reiter „Verbindungen“ auf der Seite „Kabel“** (Vorgabe): je Zeile ein ganzer Weg von Anschluss zu Anschluss, durch Patchfelder, feste Leitungen und Leitungen in einen Raum hindurch (`racks/connections.py`, `connections` in `GET /api/racks/kabel`). Gruppiert nach Gerät oder Raum steht er an beiden Enden; Filter „Ziel offen“, Blatt mit allen Stationen und Excel-Export (`POST /api/racks/kabel/verbindungen/export`, Audit `rack_verbindungen.exportiert`).
- **Stecker** an beiden Enden von Verbindungen, Patchkabeln und festen Leitungen, mit Zeichnung, in der Suche und in allen drei Excel-Exporten.
- **„Filter einklappen“**: blendet Suche und Filter aus, am Konto gemerkt (`components/filterFold.ts`).

### Geändert

- **„Feste Leitungen“** als Karten mit beiden Räumen und jeder Nummer; belegte öffnen die Verbindung.
- **„Patchkabel“ heißt „Kabelliste“** (`?reiter=liste`): Bezeichnung vorn, „Teil der Verbindung“ statt „Weiter nach“, am Handy Karten. Links mit `?auswahl=` führen weiter dorthin.
- Symbole für Kabelarten, Gerätearten und Räume; `FilterBar` nimmt eine zweite Gruppe Chips (`chips`).

### Behoben

- „Nach Gerät“ zählte nur Kabel, bei denen das Gerät am ersten Ende steht.
- Bei Geräten ohne Rack stand hinter „über“ nichts.

## [0.472.3] – 2027-01-01

### Hinzugefügt

- **Topologie, unbekanntes Gerät:** Heißt ein Rack-Gerät wie das gemeldete, steht wegen seiner Art aber nicht im Plan, nennt der Punkt es mit Art und Link (`namesake` in `topology.py`). Statt „Gerät anlegen“ steht dort „Art am Gerät ändern“.

### Geändert

- **Art bei neuen Rack-Modellen:** „Server“ ist nicht mehr vorgewählt, die Art ist Pflicht. Aus der Topologie heraus ist „Switch“ vorgewählt (`modelDraft` in `ModelFields.tsx`).

## [0.472.2] – 2027-01-01

### Behoben

- **Fotos schmaler Geräte am Rack-Modell:** Der Zuschnitt findet auch Fronten, die schmaler als 19 Zoll sind, und hält kein Teilstück mehr für das Gerät (`photo/front.ts`). Bei unsicherem Fund eines Teils beginnt der Rahmen um das ganze Gerät. Schmale Fronten werden nicht mehr in die Breite gezogen; sicher sind sie nur, wenn die Größe der Anschlüsse dazu passt (`fitsPorts` in `photo/search.ts`).
- **Kupfer statt LWL:** Netzwerkbuchsen, von denen im Schatten nur der untere Teil dunkel genug ist, gelten nicht mehr als LWL (`photo/holes.ts`).
- **Tests des Budgets zum Jahreswechsel:** Das Rechnungsdatum lag im Januar in der Zukunft, darum zeigte die Statistik „bis heute“ noch nichts (`budget.spec.ts`); dazu stand in `test_budget.py` ein festes Jahr.

## [0.472.1] – 2026-12-31

### Behoben

- **Uplink bei Geräten ohne Rack ist freiwillig:** Beim Anlegen und unter „Platz ändern“ ist „Später eintragen“ bzw. „Bleibt, wie es ist“ vorgewählt statt „Über ein Patchfeld“. Den Anschluss verlangt die Maske erst, wenn man einen Weg wählt.
- **„Uplink eintragen“** schlägt immer einen freien Anschluss vor, auch wenn am Switch schon ein anderes Gerät steckt. Beim Umzug an einen anderen Standort steht unter „Danach“, was getrennt wird.

## [0.472.0] – 2026-12-31

### Neu

- **Rack-Geräte ohne Rack:** Ein Gerät kann ohne Rack in jedem Raum aus „Standorte“ stehen (`rack_devices.room_id`, `spot`, Migration 0218), etwa ein kleiner Switch im Büro. Standort, passende VLANs, Netzplan, Stromweg, Suche und Export nehmen dann diesen Raum. Nicht für Blenden, Kabelführungen, Fachböden und Kassettenrahmen.
- **Leitung in den Raum:** Vom Anschluss des Geräts zum Patchfeld im Technikraum (`rack_ports.panel_port_id`, `/api/racks/leitung`). Kupfer und LWL gehen bei Geräten ohne Rack auch direkt in einen anderen Raum am selben Standort.
- **„Uplink fehlt“ und „Uplink endet am Patchfeld“** an Switches ohne Rack, auf der Seite des Geräts und als Filter in der Liste.
- **CSV:** Geräte mit Raum und „Wo im Raum“, neue Liste „Leitungen in Räume“.

### Geändert

- **„Platz ändern“ statt „Umsetzen“:** Beim Anlegen und am Gerät gibt es „Im Rack“, „Im Raum, ohne Rack“ und „Noch offen“; „Noch offen“ baut ein eingebautes Gerät aus. Gefundene Geräte lassen sich ebenso in einen Raum stellen.
- **Netzplan:** Räume, die kein Technikraum sind, haben einen gestrichelten Rahmen.

## [0.471.0] – 2026-12-31

### Neu

- **Hinweis auf nicht angelegte Stacks:** Meldet ein Switch mehrere Mitglieder, steht hier aber als ein Gerät, sagt das ein Hinweis an seiner Seite, mit „Stack zuordnen“ (`stack_members` in `GET /api/racks/vlan-abgleich/geraete/{id}`).

### Geändert

- **Quelle der gelesenen VLANs:** Kommt ein Switch in einen Stack und meldet seine Zabbix-Quelle den ganzen Stack, gilt sie von selbst für alle Mitglieder. Endet der Stack, bleibt eine von Hand gewählte Quelle an einem Mitglied, meist am Master.

### Behoben

- **Befehle zum Umstellen:** „Stack“ steht jetzt auch bei AOS-CX dabei. Bei AOS-S gibt es in jedem Stack keinen geplanten Neustart als Rücknahme mehr, auch wenn der Switch die Mitglieder nicht nennt.

## [0.470.1] – 2026-12-31

### Behoben

- **Andere Seiten öffnen immer oben:** Der Browser übernahm beim Seitenwechsel die Scrollposition der vorigen Seite, ein Gerät aus einer langen Liste stand deshalb unten (`components/usePagePosition.ts`). „Zurück“ führt weiter an die alte Stelle, jetzt über eine gemerkte Position je Eintrag im Verlauf (`router.ts`). Reiter, Auswahl neben einer Liste und gezielte Sprünge bleiben unverändert.

## [0.470.0] – 2026-12-31

### Neu

- **Befehle zum Umstellen von VLAN 1:** Im Hinweis „VLAN am Switch noch nicht eingestellt“ öffnet „Befehle anzeigen“ ein Fenster mit den Befehlen für AOS-CX oder AOS-S, in vier Schritten: prüfen, automatische Rücknahme starten, umstellen, testen und behalten, dazu der Rückweg (`GET /api/racks/vlan-abgleich/geraete/{id}/befehle`). Die Werkbank schickt nichts an den Switch. Gebündelte Uplinks (LACP, `Trk`, `lag`) werden als Ganzes umgestellt. Ist etwas nicht eindeutig, steht dort der Grund statt der Befehle.

## [0.469.0] – 2026-12-31

### Neu

- **VLAN 1 über den Uplink:** Meldet ein Switch untagged VLAN 1 und ist das andere Ende des Uplinks in einem anderen VLAN, zeigt die Werkbank dieses („VLAN 1, über Uplink 20 …“). Es zählt beim VLAN mit, gilt im Abgleich und in der Vorschau nicht als Unterschied und kommt beim Umstellen an den Anschluss. Grundlage sind die eingetragenen Kabel (`vlan_uplink.py`, Migration 0217).
- **Hinweis, wo das VLAN noch nicht eingestellt ist:** einmal oben am Switch, als Pfeil am Anschluss und als Marke mit Filter in der Liste der Rack-Geräte (`GET /api/racks/vlan-abgleich/uplinks`).

### Geändert

- Ist unklar, wohin VLAN 1 führt, bleiben eingetragene VLANs stehen, und der Switch lässt sich erst danach umstellen.

## [0.468.0] – 2026-12-31

### Geändert

- **PCs und Notebooks heißen nach ihrem Hostnamen:** in Listen, auf der Geräteseite, in Suche, Auswahlfeldern, Tickets, Doku und Monitoring; das Modell steht darunter. Ohne Hostname und bei anderen Arten bleibt die Bezeichnung. Berechnet (`InventoryHardware.label`), keine Migration; `label` neu in den Antworten zu Hardware.
- **Ausgabe, Rückgabe, Verleih und Geräte beim Personenwechsel** zeigen Hostname und Bezeichnung zusammen; die Suche dort findet auch den Hostnamen.
- Hardware: „Gerät“ sortiert nach dem angezeigten Namen. Der Excel-Export behält Bezeichnung und Hostname als eigene Spalten.

## [0.467.0] – 2026-12-31

### Neu

- **Gelesene VLANs von selbst am Anschluss:** je Switch umstellbar, mit Vorschau unter `/bestand/netz/vlans/umstellen` (`GET|POST /api/racks/vlan-abgleich/umstellen`, Migration 0216). Danach entfällt das Übernehmen; Änderungen stehen als „vom Switch gelesen“ mit Zeitspanne im Verlauf. Unvollständige oder über einen Tag alte Stände ändern nichts.
- **Herkunft je Anschluss** (`PUT …/geraete/{id}/herkunft`): vom Switch, festgehalten (meldet Unterschiede) oder „VLAN vergibt RADIUS“ (ohne Verlauf; Nachfrage ab drei Wechseln in 7 Tagen).
- **VLANs ohne Eintrag** stehen an umgestellten Switches mit ihrer Nummer am Anschluss und bekommen den Namen, sobald sie angelegt sind.

### Geändert

- Die Blase am Anschluss nutzt die Seite mit mehr Platz und scrollt innen, wenn das Fenster zu niedrig ist.
- CSV-Import „Anschlüsse“: VLANs lassen sich dort nicht ändern, wo sie vom Switch kommen.

## [0.466.0] – 2026-12-31

### Geändert

- **Seite „Racks“, Tabelle:** ohne eigene Wahl nach Standort statt nach Raum gruppiert. Raum, Haus und Etage stehen am Rack, sortiert ist wie in der Übersicht. „nach Raum“ bleibt wählbar und mischt gleich nummerierte Räume verschiedener Standorte nicht mehr.
- **Tabelle am Handy:** ein Rack braucht nur noch einen kurzen Eintrag mit Name, Ort, Belegung und „Platz am Stück“ (`GroupedList`, `compact`).
- **Übersicht:** Räume mit einem Rack bekommen eine schmale Kachel, am Handy stehen zwei nebeneinander.

## [0.465.0] – 2026-12-31

### Geändert

- **Standorte, Grundriss höher:** Bedienung in einer Zeile über dem Grundriss (`PlanBar.tsx`): „Räume zeigen“, „Anzeigen“ für Raumnummern, Arbeitsplätze und Access Points, Vergrößern. „Access Point setzen“ steht im Kopf der Etage, „Etage bearbeiten“ ist der Stift neben ihrem Namen, die Legende der Plätze steht unter dem Grundriss.
- **Standorte, Raumliste:** immer unter dem Grundriss, eine Zeile je Raum mit Nutzung, Personen und Plätzen, breit in Spalten mit stehenden Spaltennamen. Der gewählte Raum oder Access Point steht rechts und läuft beim Scrollen mit. Zeigt man auf eine Zeile, hebt der Grundriss den Raum hervor.
- `GET /api/inventory/floors/{id}`: `rooms[].people` nennt neben dem Namen die Objekt-ID (für den Avatar).

## [0.464.0] – 2026-12-31

### Geändert

- **Standort-Marke bei Hardware, Arbeitsplätzen und Rack-Geräten:** Raum, Etage und Standort stehen einzeln, der Standort als farbige Marke, in der Liste und auf der Seite des Eintrags (`room`, `floor`, `site_id` je Eintrag, `sites` je Liste, `site_ref` auf der einzelnen Seite).
- **Standorte:** Das Gebäude-Symbol im Baum hat die Farbe des Standorts.

### Behoben

- **Arbeitsplätze nach Standort gruppiert:** Gleichnamige Standorte aus verschiedenen Städten stehen in getrennten Gruppen.

## [0.463.0] – 2026-12-31

### Geändert

- **Liste der Access Points neu gestaltet:** Vor dem Namen steht das Zeichen vom Grundriss mit dem Stand, darunter der Stand als Text; Standort als Marke, Firmware beim Modell. Der Kopf jeder Gruppe zeigt mit Balken und Zahlen, wie viele online und offline sind. Nach Status und Firmware sortiert man über „Sortieren“; die Spalte „Firewall“ entfällt, solange danach gruppiert ist.
- **„N Access Points zu klären“ über der Liste:** offline oder fehlend, fehlendes VLAN, ohne Anschluss und nicht eingezeichnet, je mit Knopf zum Filtern (`TodoGroups`). Ersetzt den Kasten „noch einzuzeichnen“; „Standorte der Firewalls“ steht jetzt oben rechts.
- `GET /api/racks/access-points/liste` nennt zu jedem Standort die Farbe der Marke.

## [0.462.0] – 2026-12-31

### Neu

- **Seite „Racks“, Übersicht mit gezeichneten Racks:** je Technikraum seine Racks maßstäblich mit freien Höheneinheiten (`RacksOverview.tsx`), Räume ohne Rack in einer Zeile je Standort. Ersetzt die Karten der Räume.
- **„Platz für“:** zeigt Racks mit einer Lücke von so vielen Höheneinheiten am Stück, in der Übersicht grün. `GET /api/racks` liefert dafür je Rack `gap` und `slots`.
- **Suche nach Geräten auf der Seite „Racks“:** Der Treffer ist in der Zeichnung hervorgehoben, ein Klick öffnet ihn.

### Geändert

- **Suche und Filter gelten für beide Ansichten**, „Übersicht“ und „Tabelle“ (bisher „Räume“ und „Alle Racks“). Den Standort wählt die Leiste darüber, wie bei den Netz-Listen.
- **Tabelle und Excel-Export:** neu „Platz am Stück“. Wonach gruppiert ist, steht nicht mehr in jeder Zeile.

## [0.461.0] – 2026-12-31

### Geändert

- **DNS-Abgleich als Reiter der DNS-Zonen:** Der Menüpunkt entfällt. „DNS-Zonen“ hat die Reiter „Zonen“ und „Abgleich“ (alle Zonen, mit Zahl der offenen Einträge), jede Zone mit Prüfung die Reiter „Einträge“ und „Abgleich“ (`?reiter=abgleich`, nur diese Zone). Vom abweichenden Eintrag und aus „Punkte zu klären“ geht es direkt zur Entscheidung in der Zone. `/bestand/netz/abgleich` und die Schnittstelle bleiben.

## [0.460.0] – 2026-12-31

### Neu

- **Standort-Marke bei IP-Adressen, VLANs und Öffentlichen IPs:** Name mit Symbol und Farbe (`components/SiteTag.tsx`); bei VLANs, die überall gelten, steht sie an jedem Netz. Farbe je Standort (Migration 0215), unter „Standorte“ änderbar.
- **Leiste der Standorte über den drei Listen** mit der Anzahl je Standort. Sie ersetzt den Filter „Standort“ bei IP-Adressen und VLANs.
- **Öffentliche Blöcke mit Standort:** freiwilliges Feld am Block, dazu Filter, Suche, Excel-Export und Import und Export als CSV.

### Geändert

- **IP-Adressen:** eigene Spalte „Standort“ gleich nach dem Netz, die letzte Spalte heißt „Zuständig“.
- **Übernahme aus NetBox:** Die Vorschau sagt, wenn öffentliche Blöcke ohne Standort kommen.

### Behoben

- Wird ein Standort, eine Stadt oder ein Abschnitt geändert, während ihn jemand löscht, kommt eine klare Meldung.

## [0.459.0] – 2026-12-31

### Geändert

- **Eine Ladeanzeige für die ganze Werkbank:** gemeinsamer Baustein `components/Loading.tsx` statt rund 250 einzelner Texte, groß für Seiten (Geräte fallen in ein Rack, nach acht Sekunden ein Hinweis), klein für Kästen und Fenster. Erscheint erst nach 0,4 Sekunden, steht bei „Bewegung reduzieren“ still; nur SVG und CSS, kein neues Paket. Ein Test verhindert neue Einzellösungen (`docs/design.md`, Abschnitt „Ladeanzeige“).

### Behoben

- **Doku-Verwaltung:** Nach einem Ladefehler steht dort „Konnte nicht geladen werden.“ statt weiter „Wird geladen …“.

## [0.458.1] – 2026-12-31

### Behoben

- **DNS-Abgleich, Wildcard-Einträge:** Einträge wie `*.example.com` werden abgefragt und verglichen, öffentlich und intern, für alle Typen. Bisher standen sie immer als „Fehler“ im Ergebnis. Die DNS-Abfrage der IT-Tools nimmt sie ebenfalls an.

## [0.458.0] – 2026-12-31

### Neu

- **Startseite, Fristen und Eigenes einzeln:** Verträge, Zugangsdaten, Eintritte, Policies, Tickets, NetBird-Änderungen, Kommentare und Geräte stehen selbst da, Fristen aus allen Bereichen nach Datum (`entries` je Aufgabe in `GET /api/tasks`).
- **Startseite, „Stand der Systeme“:** Microsoft-365-Dienste, Zabbix, FortiGate, NetBird, DNS-Abgleich und Abruf der M365-Konfiguration, nur mit dem Recht der jeweiligen Seite (`GET /api/start/systems`). Eine laufende Störung steht zusätzlich ganz oben. Ersetzt „Bereiche im Blick“.

## [0.457.0] – 2026-12-31

### Geändert

- **Startseite neu gegliedert:** ein Satz, was ansteht, statt des Überblicks mit vier Zahlen; vor jeder Zeile das Symbol des Bereichs wie in der Bereichsleiste (`components/AreaIcon.tsx`); „Zum Abarbeiten“ kompakt in zwei Spalten.
- **Neuigkeiten im Klartext:** „Neu seit …“ nennt die fünf dringendsten Einträge seit dem letzten Besuch, den Rest als Zahl, und bietet „Alles gesehen“ (`highlights` und `info_modules` in `GET /api/catchup/summary`). Es ersetzt „Seit deinem letzten Besuch“ mit Zahlen je Bereich.

### Dokumentation

- **README und `docs/` auf dem Stand von 0.456.0:** alle Bereiche in der README, Spec (Deployment, Rollen, Datenmodell, Screens, Phasen, offene Punkte), Wegweiser der Module, Inbetriebnahme, Deployment, Entra-Einrichtung, E2E-Tests und Beschreibung des Repositorys.

## [0.456.0] – 2026-12-30

### Neu

- **Statistik im IT-Bestand, Überblick über alles:** je Thema eine Karte (Geräte, Stellen & Arbeitsplätze, Vorgänge, Software, Netz, Racks, Anschlüsse & Kabel, Access Points) und eine Tabelle je Standort (`GET /api/inventory/overview`). Jede Zahl öffnet die passende, gefilterte Liste. Filter Standort und Pflegebereich, auch „Meine Bereiche“. Die Seite steht jetzt auch mit reinem Recht auf Netz, Racks oder Software offen; jede Karte verlangt das Recht ihrer Liste.
- **Statistik, „Planung“:** welches Netz voll läuft, in welchen Raum etwas passt, was mit einer USV oder einem Switch ausfällt (`GET /api/inventory/planning`).
- **Filter nach Standort** in Hardware, Arbeitsplätzen, Netzen, VLANs, Racks, Rack-Geräten, Kabeln und Access Points, in Netz und Racks auch **nach Bereich**. Hardware filtert nach abgelaufener Nutzungsdauer, Rack-Geräte nach freien Anschlüssen, fehlenden Kabeln und abgelaufener Wartung. Die Filter stehen in der Adresse (`PickFilter.tsx`).

### Geändert

- **Statistik, „Geräte im Detail“:** sechs der bisherigen Auswertungen (Art, Standort, Alter, Betriebssystem, Verleih, Ausmusterung). Die übrigen entfallen, darunter „Datenqualität“; Zahlen wie „Zu ersetzen“ stehen im Überblick.

## [0.455.0] – 2026-12-30

### Neu

- **Rechnungssteller beim Erfassen anlegen:** Fehlt die Firma, bietet die Suche in der Rechnungsmaske das Anlegen an (`ComboField` mit `create`, `NewInvoicer.tsx`). Vorhandene Partner werden Rechnungssteller, statt doppelt zu entstehen.
- **Arbeitsplatz aus dem Eintritt anlegen:** Die Aufgabe „Arbeitsplatz einrichten“ öffnet die Maske mit der Stelle, ist danach erledigt und nennt Nummer und Raum (`can_add_workplace`, `workplaces` an der Aufgabe).

## [0.454.0] – 2026-12-30

### Neu

- **Kabel hintereinander verbinden:** „Verbinden und nächstes“ lässt das Fenster offen und wählt auf beiden Seiten den nächsten freien Anschluss (`ConnectForm`).
- **Kabel eintragen, die der Switch sieht:** Freie Anschlüsse mit gelesenem Nachbarn tragen einen blauen Punkt, die Blase bietet „Kabel eintragen“ an (`GET /api/racks/topologie/kabel?device_id=`).
- **Geräte an ein geändertes Modell anpassen:** Nach dem Speichern fragt ein Fenster, welche Geräte die neuen Anschlüsse übernehmen (`GET|POST /api/racks/modelle/{id}/geraete`); sonst steht am Gerät ein Hinweis (Migration 0214, `rack_devices.ports_outdated`).
- **IP-Adresse am Gerät vergeben:** „Adresse zuordnen“ schlägt die nächste freie Adresse eines Netzes vor (`POST /api/racks/geraete/{id}/adressen`).

## [0.453.0] – 2026-12-30

### Neu

- **Gelesene VLANs direkt am Switch übernehmen:** Ein Hinweis oben auf der Seite des Switches öffnet ein Fenster mit allem Gelesenen (`VlanOffer.tsx`, `GET|POST /api/racks/vlan-abgleich/geraete/{id}/angebot`), bei einem Stack für alle Mitglieder. Fehlende VLANs und eine vorgeschlagene Verknüpfung entstehen im selben Schritt, ganz oder gar nicht. Einzeln geht es beim Klick auf den Anschluss.
- **„Zurück“ nach Herkunft:** Detailseiten führen dorthin zurück, woher man kam, und nennen es (`BackLink` mit `toOrigin`, `fromHere` in `router.ts`). Gemerkt wird das nur im Speicher des Tabs, nicht in der Adresse; nach Neuladen oder Abmelden ist es weg.
- **Suchtext bleibt:** Nach „Zurück“ steht in Listen wieder, wonach gesucht war (`useKept`).

### Geändert

- **VLAN-Abgleich:** Leere Anschlüsse sind immer ein Angebot und keine Abweichung mehr, auch wenn am Switch schon anderes eingetragen ist. „Alle übernehmen“ (`POST …/geraete/{id}/uebernehmen`) entfällt zugunsten des Fensters. Ohne verknüpften Switch steht nicht mehr „Alles stimmt überein“.
- **Eintritt aus dem Ticket:** öffnet ein Fenster über dem Ticket. Verleih, Ausgabe und Rückgabe aus dem Ticket haben einen Rückweg dorthin.

## [0.452.0] – 2026-12-30

### Neu

- **Filter „Ohne Abteilung“** in den Listen der Netze (samt übergeordneten), VLANs, Racks und Rack-Geräte (`?ansicht=ohne-abteilung`).

### Geändert

- **Netze, übergeordnete Netze, VLANs und Racks, zuständige Abteilung ist Pflicht:** wie seit 0.449.0 bei Rack-Geräten, sobald es in den Stammdaten eine gibt (`require_department`, sonst 422), auf jedem Weg: einzeln, als Liste, aus der Firewall, von den Switches, beim Bearbeiten. Vorausgewählt ist die des Bereichs, auch an älteren Einträgen ohne Abteilung. Die Mehrfachbearbeitung trägt sie nicht mehr aus. Der Import vorhandener Einträge geht ohne weiter.
- **„Anlegen und nächstes eintragen“** bei Netzen, VLANs und Racks behält Bereich und Abteilung für den nächsten Eintrag.

### Behoben

- **Racks und Rack-Geräte, Filter „Ohne Bereich“:** Er bleibt gewählt, wenn der letzte Treffer erledigt ist, statt wieder alles zu zeigen.
- **Netze aus einer Liste:** Die Vorschau rechnet neu, wenn man den Standort ändert.

## [0.451.0] – 2026-12-30

### Behoben

- **VLAN-Abgleich, Switches mit Einschüben:** Meldet ein einzelner Switch seine Anschlüsse als „1/1“, „2/1“, „3/4“, hielt der Abgleich ihn für einen Stack und ordnete nichts zu. Jetzt zählen gleiche Namen, wenn die eigenen Anschlüsse mehrere der Nummern davor tragen (`vlan_match.py`); gilt auch für die Topologie.

## [0.450.0] – 2026-12-30

### Neu

- **Rack-Geräte und Modelle, Reihenfolge der Anschlüsse:** Die Zeilen unter „Anschlüsse“ lassen sich am Griff ziehen oder mit Pfeilen verschieben (`PortRows.tsx`). Kabel, Beschriftung und VLANs bleiben an ihren Anschlüssen. Das Ziehen teilen sich „Racks ordnen“ und die Anschlüsse (`useOrderDrag.ts`).

### Geändert

- **Anschlüsse ändern:** „Entfernen“ steht jetzt oben rechts in der Zeile, neben den Pfeilen.

## [0.449.0] – 2026-12-30

### Geändert

- **Rack-Geräte, zuständige Abteilung ist Pflicht:** sobald es in den Stammdaten eine gibt (`require_department`, sonst 422), beim Anlegen, bei gefundenen Geräten und beim Bearbeiten. Vorausgewählt ist die des Bereichs, auch an älteren Geräten ohne Abteilung. Die Mehrfachbearbeitung trägt sie bei Geräten nicht mehr aus. Der Import vorhandener Geräte geht ohne weiter, an Racks und Netzen bleibt sie freiwillig.
- **`CLAUDE.md`:** Regel „Sortieren und Gruppieren“ an 0.447.0 angepasst: Die Wahl wird je Person am Konto gemerkt, nicht mehr nur im Browser.

## [0.448.0] – 2026-12-30

### Neu

- **Gespeicherte Filter:** In Tickets, Hardware, Stellen, Arbeitsplätze, Rechnungen und Netze lassen sich Suche, Filter, Sortierung und Gruppierung unter einem eigenen Namen speichern, bewusst wählen, ändern, umbenennen und löschen (`components/SavedFilters.tsx`, `FilterBar` mit `saved`, `GET|POST /api/filter`, `PUT|DELETE /api/filter/{id}`, `core/filters.py`, Tabelle `saved_filters`, Migration 0213). Jede Person sieht nur ihre eigenen, auf allen Geräten; von selbst stellt sich nie ein Filter ein.

## [0.447.0] – 2026-12-30

### Geändert

- **Ansichten am Konto:** Sortierung und Gruppierung aller Listen, „Stacks zusammen zeigen“, „Fotos“ und „Namen“ bei den Racks, Räume oder alle Racks, die Schalter im Grundriss und die Ansicht des Standortbaums gelten je Person auf allen Geräten (`GET|PUT /api/ansichten`, `core/views.py`, `views.ts`, Tabelle `user_views`, Migration 0212). Die bisherige Wahl aus dem Browser wird übernommen. Breiten, Größen, Darstellung und Filter bleiben, wie sie waren.

## [0.446.0] – 2026-12-30

### Geändert

- **Rack-Geräte, Ausbauen:** Danach öffnet sich der Raum mit dem Rack, aus dem das Gerät kam (`rackReturn.ts`). Der frei gewordene Platz ist hervorgehoben, die Meldung bietet „Wieder einbauen“ am alten Platz und „Gerät öffnen“. Hängen noch Kabel oder Access Points am Gerät, fragt „Ausbauen“ vorher nach.
- **Rack-Geräte, „Zurück“ und Löschen:** Aus der Rackansicht geöffnet, führen beide zum Rack zurück, auch in die Ansicht mit Kabeln oder in 3D (`?von=rack`), sonst wie bisher zur Liste.
- **Meldungen:** Neben dem Knopf kann ein Link zum Eintrag stehen (`link` in `Feedback.tsx`).

### Behoben

- **Rack-Geräte, Ausbauen:** Hat inzwischen jemand anderes das Gerät umgesetzt, bleibt dessen Stand.
- **Rack-Geräte, Umsetzen:** Ein Kabel zwischen zwei Anschlüssen desselben Patchfelds zählt im Hinweis nur einmal.

## [0.445.0] – 2026-12-30

### Neu

- **Racks, Kupfer oder LWL am Patchfeld:** In der Rackansicht trägt ein Patchfeld ein Schild „Kupfer“, „LWL“ oder beide, auch auf dem Foto; LWL-Felder sind petrol. „Kabel“ und „3D“ zeichnen sie ebenso (`RackLabels.tsx`, `deviceFace.ts`). `GET /api/racks/raum/{id}` liefert dafür je Gerät `media` aus den eingetragenen Anschlüssen.
- **Racks, Schalter „Namen“:** blendet die Gerätenamen aus, eine Wahl für „Racks“, „Kabel“ und „3D“, im Browser gemerkt (`rackNames.ts`).

### Geändert

- **Racks, lange Gerätenamen:** werden bei wenig Platz in der Mitte gekürzt statt am Ende.

## [0.444.0] – 2026-12-30

### Neu

- **Anschlüsse, Steckerform bei LWL:** freiwillig SFP oder QSFP (Schacht für Module) und LC, SC, ST, E2000 oder MPO (feste Buchse), je mit Zeichnung, beim Einzeichnen im Foto und in der Zeile (`plugs.ts`, `PortForms.tsx`, Migration 0211). „Gezeichnet“ stellt sie dar.
- **Import, Export, „Aus NetBox holen“:** Die Spalte „Steckerform“ kennt die LWL-Formen; aus NetBox kommen sie von Schnittstellen und Frontanschlüssen mit.

### Behoben

- **„Gezeichnet“:** Der Name des Modells steht nicht mehr über der Nummer eines Anschlusses.

## [0.443.0] – 2026-12-30

### Geändert

- **Rack-Geräte, Bearbeiten:** Das Modell wird aus den Rack-Modellen gewählt statt eingetippt (`ModelChoice.tsx`). Art, Höhe, Tiefe und Anschlüsse kommen mit, abwählbar; ohne passendes Rack-Modell bleibt der bisherige Name stehen.
- **Rack-Geräte, Vorschau zum Modell:** `GET /api/racks/geraete/{id}/modell/{modell}` nennt vorher Kabel und Access Points, die getrennt werden (`model_change.py`). Gleiche Bezeichnung, gleiche Bezeichnung mit anderer Nummer im Stack oder eindeutig gleiche Art und Anzahl: Kabel, Beschriftung und VLANs bleiben.

### Behoben

- **Rack-Geräte:** Wer am Gerät ein anderes Modell eintrug, bekam nur den Namen; Höhe und Anschlüsse blieben die alten. Das lässt sich auch nachholen, wenn der Name schon stimmt.

## [0.442.0] – 2026-12-30

### Neu

- **Rack-Modelle zusammenlegen:** Modelle gleicher Art und Höhe lassen sich zu einem machen, aus der Auswahl in der Liste oder über einen Hinweis bei gleich gebauten Patchfeldern (`model_merge.py`, `MergeModels.tsx`, Migration 0210). Geräte bekommen nur den neuen Modellnamen. Alte Namen bleiben gemerkt, „Aus NetBox holen“ und CSV-Dateien legen sie nicht wieder an. Jedes alte Modell lässt sich wieder trennen. Nur mit „Racks & Kabel: Verwalten“.
- **Rack-Modelle, Liste:** Spalte und Sortierung „Geräte“.

### Behoben

- **Globale Suche:** Ein Treffer auf ein Rack-Modell öffnet jetzt dieses Modell statt nur der Liste.

## [0.441.0] – 2026-12-30

### Neu

- **Standorte, kleine Technikräume:** Passt die Nummer nicht in den Raum, steht sie an einem Fähnchen mit Linie daneben. Es weicht Access Points, Arbeitsplätzen und anderen Schildern aus (`planFlags.ts`).
- **Standorte, Heranfahren:** Wählt man einen kleinen Raum (Fähnchen, Liste, Suche, Link), vergrößert sich der Grundriss an dieser Stelle; „Alle Räume“ führt zurück (`PlanZoom.tsx`).
- **„Räume bearbeiten“, Lupe:** Beim Ziehen mit dem Finger zeigt eine Lupe die Stelle darunter (`PlanLens.tsx`).

### Geändert

- **„Räume bearbeiten“, kleine Räume:** Der Grundriss fährt bei kleinen Räumen von selbst heran, der Zoom reicht bis 24-fach. Beim Zeichnen greift Einrasten nie weiter als knapp die halbe Größe dessen, was schon aufgezogen ist.
- **Kleinste Größe eines Raums:** 0,3 % statt 1 % je Seite, in der Oberfläche und in `POST`/`PUT /api/inventory/…/rooms`; bei Räumen mit Ecken eine Fläche von 0,04 statt 0,1 (Prozent mal Prozent).

## [0.440.0] – 2026-12-30

### Neu

- **Anschlüsse, Art „Stacking“:** feste Art neben Kupfer, LWL und Strom; was als eigene Art so hieß, zählt dazu (Migration 0209). Import, Export und „Aus NetBox holen“ kennen sie.
- **Rack-Modelle, Fotos:** Kaltgeräte-Eingänge (C14) auf Rückseiten werden erkannt (`inlets.ts`), Doppelbuchsen zählen als ein Stacking-Anschluss. Hinten fragt die Werkbank nach der Art der Netzwerkanschlüsse.
- **Rack-Geräte, Anschlüsse:** Maus oder Fokus auf einer Kachel hebt den Anschluss auf dem Foto hervor, die Maus auf dem Foto die Kachel. Fehlen Anschlüsse auf dem Foto, steht darunter, welche und warum (`PhotoPanel.tsx`, `DevicePage.tsx`).
- **Fotofenster:** Blöcke mit einer großen Lücke lassen sich teilen, etwa zwei Steckmodule nebeneinander; stehen sie am Modell schon als eigene Zeilen, geschieht das von selbst (`likeRows` in `layout.ts`).

### Geändert

- **Rack-Modelle, Fotos:** eigenes Fenster mit den Schritten Foto, Zuschnitt und Anschlüsse (`PhotoWindow.tsx`), am Modell nur noch eine Karte je Seite. Anschlüsse einzeichnen per Klick, mit einem Rahmen oder mit den Pfeiltasten. „Übernehmen“ trägt sie selbst in die Zeilen ein; „Gehört zu“ und „Bei den Anschlüssen eintragen“ entfallen.
- **Steckerform:** Auswahl mit Zeichnung und Namen, getrennt nach „Strom rein“ und „Strom raus“ (`PortForms.tsx`).

### Behoben

- **Rack-Geräte, Foto:** Zwei Steckmodule mit eigener Bezeichnung (z. B. „A“ und „B“) fehlten auf dem Foto, wenn sie am Modell als ein Block eingezeichnet waren (`at_device` in `photo_layout.py`).
- **„Gezeichnet“:** Hochkant sitzende Stecker sind richtig gedreht, runde Lüfter gelten nicht mehr als Buchse.

## [0.439.0] – 2026-12-30

### Geändert

- **Netzplan, Internet:** Eine Linie ins Internet hat nur noch, wessen Standardroute über eine WAN-Schnittstelle führt, je Leitung eine (`exits.py`, aus Konfiguration und Routingtabelle der FortiGate, nichts gespeichert). Ohne eigenen Ausgang keine Linie; reicht es nicht für eine Aussage oder fehlt das Leserecht auf die FortiGates, bleibt „Internet (angenommen)“, jetzt gepunktet. Karte, Liste und Excel nennen die Leitungen, 3D zeigt eine Linie je Firewall.

## [0.438.1] – 2026-12-30

### Behoben

- **Standorte, „Räume bearbeiten“:** Räume haben beim Einzeichnen dieselben Farben wie in der Ansicht, Technikräume grün schraffiert, Büros und übrige blau. Ein neuer Raum wechselt die Farbe mit der gewählten Art. Der bearbeitete Raum ist nur noch am orangen Rand zu erkennen, nicht mehr an der Füllung (`PlanEditor.tsx`).

## [0.438.0] – 2026-12-30

### Neu

- **Kassettenrahmen:** Passive Geräteart mit 24 Plätzen für Kassetten, aus denen man Patchkabel zieht (`rack_cassettes`, Migration 0208, `cassettes.py`). Jede Kassette ist ein Patchkabel mit fester Nummer. Auf der Seite des Rahmens: Vorderseite, Liste, einsetzen, ändern, tauschen, als defekt melden, herausnehmen, vorhandene Kabel zuordnen, Excel-Export (`CassettePanel.tsx`).
- **Verbinden mit Kassette:** Beim Verbinden ist die nächste freie Kassette im selben Rack vorgeschlagen, die laut Hersteller reicht; sonst ein loses Patchkabel (`POST /api/racks/kabel` mit `cassette_id`). Umgekehrt lässt sich eine freie Kassette am Rahmen mit beiden Enden verbinden.

### Geändert

- **Rackansicht mit Kabeln, flach und in 3D:** Kabel aus einer Kassette laufen durch ihren Platz im Rahmen; ein Klick auf die Kassette wählt den Weg.
- **Kabelweg, Kabelliste, Suche:** nennen die Kassette. Beim Einlesen gehört ein Kabel mit der Nummer einer freien Kassette im selben Raum zu ihr.

## [0.437.0] – 2026-12-30

### Neu

- **Rack-Gerät, Foto:** Anschlüsse lassen sich auf dem Foto anklicken (`PhotoPanel.tsx`), wenn ihre Lage am Modell festgelegt ist. Die Blase öffnet am Foto; auch „Mehrere wählen“ und die Hervorhebung eines VLANs wirken dort. Am Handy und für die Tastatur bleiben die Kacheln. `GET /api/racks/geraete/{id}` liefert die Lage mit, soweit die Anschlüsse des Geräts noch denen des Modells entsprechen.

## [0.436.0] – 2026-12-30

### Neu

- **Rack-Modelle, Fotos:** Die Werkbank sucht das Gerät im Produktbild, schneidet es zu und zieht es gerade. Unsichere Funde und schräge Fotos bestätigt man an vier Ecken. Auf Wunsch entsteht aus dem Foto eine Zeichnung. Alles rechnet im Browser (`frontend/src/modules/racks/photo/`), ohne neues Paket.
- **Rack-Modelle, Anschlüsse auf dem Foto:** Lage und Nummer jedes Anschlusses, vorn und hinten. Bei Switches, Routern, Firewalls und Patchfeldern gefunden, sonst als Block eingezeichnet, und in die Zeilen unter „Anschlüsse“ übernommen (`PUT /api/racks/modelle/{id}/foto/{seite}/anschluesse`, nur mit „Verwalten“; Migration 0207).
- **Steckerform an Stromanschlüssen:** C13, C19, Schuko, C14 oder C20, an Modell und Gerät. Die Stromrichtung folgt daraus. Auch in Import und Export und bei „Aus NetBox holen“ (Migration 0207).

### Geändert

- **Export und Import der Anschlüsse:** neue Spalte „Steckerform“ hinter „Stromrichtung“. Dateien ohne sie lassen sich weiter einlesen.

## [0.435.0] – 2026-12-30

### Geändert

- **Rackansicht, freier Platz:** Ein Suchfeld ersetzt die Vorfragen und findet Rack-Geräte ohne Rack, freie Geräte aus dem IT-Bestand und Modelle, getrennt nach „Vorhandenes Gerät einbauen“ und „Neues Gerät anlegen“ (`PlaceSearch.tsx`). Danach bleiben Name, Höheneinheit und Seite, alles Weitere ist zugeklappt.
- **Namensvorschlag:** Neue Geräte bekommen den nächsten Namen nach dem Vorbild ähnlicher Geräte (`naming.ts`).
- **„Einbauen, noch eins davon“** behält das Modell und geht zum nächsten freien Platz.

### Behoben

- **Fehlerkasten in Masken:** Ein Link auf ein Feld in einem zugeklappten Bereich klappt diesen auf.
- **Suchfeld in Masken:** Die Lupe liegt nicht mehr über dem Text, und zum Leeren gibt es nur noch ein Symbol.

## [0.434.0] – 2026-12-30

### Neu

- **Topologie, Netzplan:** Um jeden Standort liegt ein Rahmen mit dem Namen des Gebäudes (`housed` in `topologyLayout.ts`).
- **Topologie, VPN-Tunnel:** Der Plan unterscheidet Tunnel über das Internet und über eine eigene Leitung. Zwei Wege zwischen denselben Firewalls sind zwei Linien, Karte, Liste und Excel nennen den Weg. Erkannt wird er an der Gegenadresse, von Hand lässt er sich festlegen (`rack_tunnel_ways`, Migration 0206, `PUT /api/racks/topologie/tunnel/weg`).

### Geändert

- **Topologie, Netzplan:** Abschnitte sind nur noch so breit und hoch, wie ihre eigenen Räume brauchen. Im Feld um einen Raum mit Core-Switch stehen die Verteiler nebeneinander, wo Platz ist.
- **Topologie, VPN-Tunnel:** Wählt sich dieselbe Gegenstelle an zwei Schnittstellen ein, werden beide Tunnel erkannt.

## [0.433.0] – 2026-12-30

### Neu

- **Kabelnummern:** Neue Patchkabel bekommen beim Verbinden die nächste Nummer, Kupfer („CU-0001“) und LWL („LWL-0001“) getrennt, Strom auf Wunsch. Präfix, Stellen und Zähler stehen unter Rack-Modelle › Kabelnummern (`GET|PUT /api/racks/kabelnummern`, nur mit „Verwalten“ änderbar). Vorhandene, importierte und aus dem Netzplan übernommene Kabel bleiben, wie sie sind.
- **Verbinden:** Nach der Wahl des Geräts stehen alle seine Anschlüsse da; freie lassen sich anklicken, belegte und unpassende sind gesperrt (`TargetPorts.tsx`).

### Geändert

- **Rack-Gerät, Anschlüsse:** Ein Klick auf einen Anschluss öffnet eine Blase direkt daneben (`PortBubble.tsx`), am Handy ein Blatt von unten. Die Seite springt nicht mehr nach unten. Der ganze Weg öffnet als Blatt von rechts.

## [0.432.0] – 2026-12-30

### Geändert

- **Topologie, Angaben zu einem Gerät:** neu aufgebaut, in Netzplan, 3D und Liste gleich (`TopologyUnit.tsx`). Name, Raum und IP-Adresse stehen fest oben, darunter die Reiter „Überblick“, „Leitungen“, „VPN“ und „Gerät“. Der Ausfall steht als Zahl da, beim HA-Verbund getrennt für eine Firewall und den ganzen Verbund. Nachbarn sind anklickbar, ab 13 Leitungen gibt es eine Suche. Neu sind belegte Anschlüsse und Zuständige.
- **Topologie, Angaben zu einem Gerät:** VLANs je Verbindung stehen nicht mehr in der Karte, sondern nur noch am Gerät selbst; die Auswahl „VLAN“ im Plan bleibt.

### Behoben

- **Topologie, Netzplan:** Ändert sich die Größe der Fläche, während die Ansicht zu einem Gerät fährt, kommt sie trotzdem dort an (`cableCamera.ts`).

## [0.431.0] – 2026-12-30

### Geändert

- **Topologie in 3D, Namen:** Gebäude und Abschnitte ohne Kasten, unter der Platte bzw. über dem Dach; Zahl der Abschnitte und Geräte am Zeiger. Namen der Räume nur noch bei gewähltem Abschnitt, Gebäude ohne Abschnitte oder gewählter Etage, am gewählten Raum, am Weg eines Geräts und beim Ausfall (`scene/NetScene.ts`). Räume mit Punkten zu klären haben einen orangefarbenen Rand.

## [0.430.0] – 2026-12-30

### Geändert

- **Aus NetBox holen, einzelne Geräte:** Schon übernommene Geräte fehlen in den Treffern, die Zählzeile nennt ihre Zahl. „Schon übernommene Geräte anzeigen“ blendet sie ein. Sichtbar bleiben Geräte, die hier noch in keinem Rack stehen oder nur am Namen erkannt sind, mit einem Hinweis am Treffer. Die Suche liest dafür in NetBox über die ersten Treffer hinaus (`nur_neue`, `search_missing` in `modules/exchange/netbox_fetch.py`).
- **Auswahl mit Suche (`ComboField`):** eigene Zählzeile (`status`) und Eingrenzung außerhalb der Eingabe (`scope`).

## [0.429.0] – 2026-12-29

### Geändert

- **Topologie, Netzplan:** Räume mit Core-Switch stehen nur noch einmal im Plan. Ihre weiteren Switches stehen in demselben Kasten statt noch einmal im Feld des Abschnitts (`topologyLayout.ts`).
- **Topologie, Netzplan:** Das Feld eines Abschnitts reicht bis zur Mitte und umschließt den Raum mit Core-Switch und Firewall. Die Reihenfolge der Abschnitte kann sich dadurch ändern.
- **Topologie, Netzplan:** Leitungen zwischen Switches der oberen und der unteren Hälfte laufen neben den Räumen in der Mitte vorbei statt hindurch.
- **Topologie, Netzplan:** Mehr Abstand zwischen Leitungen und Geräten, Räumen, Abschnitten und Standorten.

## [0.428.0] – 2026-12-29

### Neu

- **Pflegebereiche, zuständige Abteilung:** Am Bereich lässt sich eine Abteilung hinterlegen (`net_areas.department_id`, Migration 0205). Beim Anlegen von Netzen, übergeordneten Netzen, VLANs, Racks und Rack-Geräten, beim Import und beim Holen aus NetBox ist sie unter „Zuständig“ vorausgewählt, bis jemand selbst wählt (`modules/network/ownArea.ts`). Vorhandene Einträge ändern sich nicht. Solange sie an einem Bereich steht, lässt sich die Abteilung nicht löschen.

### Geändert

- **Bereich für neue Einträge:** Ist man in genau einem Bereich Mitglied, ist er vorausgewählt, auch wenn mit „Verwalten“ alle zur Wahl stehen. Eigene Bereiche stehen oben und sind gekennzeichnet. Die Listen liefern dafür je Bereich `member` und `department_id`.
- **Sicherheitskritische Pfade:** Die DNS-Abfrage beim Nameserver (`dns_authority.py`, `dnswire.py`, `internal_dns.py`) steht in `.github/sicherheitskritisch.txt`. Änderungen daran brauchen damit eine Nachprüfung.

## [0.427.0] – 2026-12-29

### Neu

- **Topologie, Netzplan:** Eine Leitung unter der Maus wird hervorgehoben, ein Tooltip nennt beide Enden.

### Geändert

- **Topologie, Netzplan:** Leitungen laufen in eigenen Spuren mit mehr Abstand, Ecken sind abgerundet (`topologyLayout.ts`). Gassen und Lücken wachsen mit der Zahl der Leitungen, die Anordnung der Geräte bleibt.
- **Topologie, Netzplan:** Die Geräte sind breiter, der Name steht in einer Zeile. Am Rand bleibt nur noch so viel Platz, wie Leitungen dort laufen.
- **Topologie, Netzplan:** Geräte lassen sich erst nach „Anordnung ändern“ verschieben. „Automatisch anordnen“ steht jetzt ebenfalls dort.

## [0.426.0] – 2026-12-29

### Geändert

- **Rack-Geräte, Rack im Fenster:** Beim Einbauen, Umsetzen und Anlegen steht das gewählte Rack neben den Feldern (`modules/racks/RackPick.tsx`), am Handy darunter. Zu sehen ist, was darin sitzt und wo das Gerät passt; ein Klick auf einen Platz trägt die Höheneinheit ein. Senkrechte Leisten erscheinen am Rand. Die Fenster „Einbauen“ und „Umsetzen“ sind dafür breiter.

## [0.425.0] – 2026-12-29

### Neu

- **Topologie, Standorte:** Meldet ein Switch einen Nachbarn an einem anderen Standort, steht das unter „Punkte zu klären“ (Art `entfernt`, `topology.py`, `topology_decide.py`). „Geht über die Firewall“ trägt das Kabel zum gewählten freien Anschluss der Firewall ein, „Direkte Leitung“ nimmt die Verbindung in den Plan.

### Geändert

- **Topologie:** Gelesene Verbindungen zwischen zwei Standorten stehen erst nach dieser Entscheidung im Netzplan, in 3D und in der Liste und zählen bis dahin nicht beim Ausfall. Ein eingetragenes Kabel gilt dort vor der Meldung.

## [0.424.0] – 2026-12-29

### Neu

- **Rackansicht, vorhandenes Gerät einbauen:** Ein Klick auf einen freien Platz fragt zuerst „vorhandenes Gerät“ oder „neues Gerät“ (`modules/racks/PlaceForm.tsx`). Zur Wahl stehen die Rack-Geräte ohne Rack, die man bearbeiten darf; was nicht mehr ins Rack passt, ist gekennzeichnet. Vorgeschlagen ist der passende Platz, der dem angeklickten am nächsten liegt. Gibt es kein Gerät ohne Rack, öffnet sich wie bisher gleich „Gerät anlegen“.

### Behoben

- **Rackansicht:** Rack-Geräte ohne Rack ließen sich über einen freien Platz nicht einbauen, die Auswahl blieb leer. Baut inzwischen jemand anderes das Gerät ein, lehnt der Server mit 409 ab (`before: null`).

## [0.423.0] – 2026-12-29

### Geändert

- **Topologie, Netzplan:** Core-Switches und Firewalls stehen im Kasten ihres Raums mit Raumname und Abschnitt (`topologyLayout.ts`). An Standorten ohne Core-Switch stehen die Firewalls in ihrem Raum über den Switches, auch der erste Switch steht jetzt im Raum; die Leitungen dort sind grau.
- **Topologie, Netzplan:** VPN-Tunnel, Internet und Kabel zwischen Standorten laufen rechtwinklig um fremde Standorte herum. Die Bögen entfallen.
- **Topologie in 3D:** unverändert; die Farben der Leitungen rechnet `topologySpace.ts` jetzt unabhängig vom Netzplan.

## [0.422.1] – 2026-12-29

### Behoben

- **Aus NetBox holen, Platz im Rack:** Vorhandene Geräte ohne Rack bekommen ihn vorausgewählt (`seated` in `modules/exchange/importer.py`); andere Abweichungen am Gerät warten bis zum nächsten Holen. Mit „Nur, was noch nicht übernommen ist“ kommt der Platz dieser Geräte mit (`seats` in `netbox_fetch.py`).
- **Geräte ohne Höheneinheit in NetBox:** Der Hinweis nennt sie mit Namen, auch mit dem Haken. Ändert sich nichts, verweist die Vorschau auf die Hinweise.

## [0.422.0] – 2026-12-29

### Geändert

- **Topologie in 3D, Gebäude und Abschnitte:** Jedes Gebäude steht auf einer Grundplatte mit Namen, jeder Abschnitt ist ein eigener Block mit Lücke, Umriss und gedämpftem Ton, nach Namen sortiert (`topologySpace.ts`, `scene/NetScene.ts`). Klick auf Gebäude, Abschnitt oder Schild und die Auswahl „Ort“ (nach Gebäuden gegliedert) heben hervor; der Rest bleibt blass stehen.
- **Topologie in 3D, Internet und VPN:** laufen am Boden um fremde Gebäude herum, alle Firewalls an einer gemeinsamen Linie „Internet“, VPN-Tunnel gestrichelt daneben, ebenso die Linie „HA“. Die Bögen durch die Luft entfallen.

## [0.421.0] – 2026-12-29

### Neu

- **DNS-Zonen, Detail eines Eintrags:** Blatt mit „Vorige“ und „Nächste“, oben steht je Typ, was der Eintrag bewirkt (`modules/network/RecordSheet.tsx`, `recordText.ts`).
- **SPF, DMARC und DKIM zerlegt:** jeder Bestandteil mit Erklärung, dazu Warnungen (`RecordMail.tsx`). Bei SPF die Zahl der DNS-Abfragen gegen die Grenze von 10 und eingebundene Dienste zum Aufklappen; deren Einträge holt der Server (`GET /api/netz/records/{id}/spf`, `modules/network/spf.py`).

### Behoben

- **Mail-Check, SPF:** Binden zwei Dienste denselben dritten ein, gilt das nicht mehr als Schleife. „redirect“ neben „all“ und alles hinter „all“ zählen nicht mehr als Abfrage, „+all“ in einem eingebundenen Dienst wird gemeldet.

## [0.420.0] – 2026-12-29

### Neu

- **DNS-Abgleich, TTL vom zuständigen Nameserver:** Öffentliche Zonen fragt der Abgleich für die TTL direkt bei ihren Nameservern (`modules/monitoring/dns_authority.py`, UDP und TCP Port 53). Die TTL ist damit genau, auch eine zu hohe in der Zone gilt als Abweichung. Antwortet keiner, bleibt es bei der bisherigen Schätzung, als „geschätzt“ gekennzeichnet. Interne DNS-Server liefern die genaue TTL, wenn sie für die Zone zuständig sind.
- **DNS-Abgleich, mehrere auf einmal:** Einträge gesammelt übernehmen oder bewusst so lassen, mit Vorschau (`POST /api/netz/abgleich/adopt/bulk`, `/accept/bulk`, höchstens 500), dazu Excel-Export (`/export`).
- **DNS-Abgleich, Entschiedenes:** steht 24 Stunden mit dem Ergebnis der Prüfung über der Liste.

### Geändert

- **DNS-Abgleich:** Liste nach Zone mit „In der Zone“ und „Im DNS“ nebeneinander, Filter nach Art der Abweichung, lange Werte über die ganze Breite mit markierter Stelle. Entschieden wird im Fenster (`ReviewDialog`) statt im Blatt; nach dem Übernehmen bleibt es offen und zeigt das Ergebnis der Prüfung. Kacheln und doppelte Filter entfallen.
- **DNS-Abgleich:** Hat sich ein Eintrag seit dem Öffnen geändert, lehnt der Server die Entscheidung mit 409 ab. Das gilt auch, wenn seit dem letzten Lauf jemand den Eintrag in der Zone geändert hat.
- **DNS-Abgleich:** Übernehmen lässt nicht geprüfte und nicht aktive Einträge stehen, die im Vergleich nicht vorkamen. Ändert sich bei „Bewusst so gelassen“ das Ziel eines CNAME oder die Antwort des zweiten Servers, ist der Eintrag wieder offen.

### Behoben

- **DNS-Abgleich:** DNS-Antworten werden strenger geprüft; unvollständige gelten als Fehler, nicht als „fehlt“. Ein unlesbarer CAA-Wert bricht den Lauf nicht mehr ab. Gleichzeitige Entscheidungen und Anstöße laufen nacheinander.

## [0.419.0] – 2026-12-29

### Neu

- **Topologie, HA-Verbund:** FortiGates, die laut IT-Monitoring ein HA-Verbund sind, gehören im Netzplan zusammen (`modules/racks/clusters.py`, ohne Migration): im selben Raum als ein Gerät, sonst mit einer Linie „HA“, in Netzplan, 3D, Liste und Excel. Der Ausfall steht je Mitglied und für den ganzen Verbund da, mit den Geräten, die nur an einem Mitglied hängen.
- **Topologie, Ausfall eines Raums:** Klick auf einen Raum, in Netzplan und 3D, zeigt, was ohne Netz ist, wenn alles darin ausfällt (`?raum=`). Die Suche findet auch Räume.

### Geändert

- **Topologie, VPN-Tunnel:** hängen am HA-Verbund statt am gerade aktiven Mitglied; ein Failover ändert den Plan nicht mehr.

### Behoben

- **Topologie:** Heißt der Eintrag im IT-Monitoring wie ein Mitglied des HA-Verbunds, meldeten Switches die Firewall nach einem Failover als unbekannt.

## [0.418.0] – 2026-12-29

### Neu

- **Standorte der Firewalls:** Welche Standorte eine FortiGate mit Access Points versorgt, erkennt die Werkbank am Rack und an schon eingezeichneten Access Points oder jemand wählt es (`modules/racks/access_point_sites.py`, `GateSites.tsx`, Tabelle `plan_gate_sites`, Migration 0204, Audit `access_point.firewall_standorte`).
- **Access Points, Liste:** Zahl der noch einzuzeichnenden je Standort und Filter „Standort“; der Excel-Export nennt den vermutlichen Standort.

### Geändert

- **Access Points einzeichnen:** Auswahl und Zahl am Grundriss zeigen zuerst nur die Geräte, deren Firewall zum Standort gehört; „Alle anzeigen“ holt die übrigen. „Platz wählen“ und der Gerätetausch zeigen passende zuerst.

## [0.417.1] – 2026-12-29

### Behoben

- **DNS-Abgleich, TTL übernehmen:** geht auch bei Ergebnissen aus Läufen vor 0.412.0, bisher fehlte dort der Knopf. Kommt ein neuer Lauf, während das Blatt offen ist, folgt das Feld für die TTL dem neuen Ergebnis; bisher blieb der alte Vorschlag stehen oder das Feld leer. Ohne Angabe (ältere Oberfläche im offenen Tab) nimmt der Server den Vorschlag.
- **DNS-Abgleich, Vorschlag für die TTL:** Volle Minuten bleiben, wie sie gemessen sind (bisher wurde z. B. 5400 zu 7200). Nur krumme Werte werden auf den nächsten üblichen aufgerundet, und das steht mit Grund am Feld.

## [0.417.0] – 2026-12-29

### Neu

- **Topologie, VPN-Tunnel:** IPsec-Tunnel zwischen den eingetragenen Firewalls, gestrichelt in Netzplan und 3D, dazu in Karte, Liste und Excel (`modules/racks/tunnels.py`). Grundlage ist der gespeicherte Stand der FortiGates; ob ein Tunnel steht, wird nicht gelesen. Sie zählen nicht als Kabel und nicht beim Ausfall.
- **Topologie, „VPN zuordnen“:** Gegenseite von Hand wählen, wo sie sich nicht erkennen lässt (`TopologyTunnels.tsx`, Tabelle `rack_tunnel_peers`, Migration 0203).

## [0.416.0] – 2026-12-29

### Neu

- **Gefundene Geräte (`/bestand/racks/geraete/gefunden`):** FortiGates und verwaltete FortiSwitches aus dem IT-Monitoring, für die ein Rack-Gerät fehlt, auswählen und gesammelt anlegen, mit oder ohne Rack, dazu Excel-Export (`modules/racks/found_devices.py`, `found_devices_api.py`, `GET` und `POST /api/racks/gefunden`). Das Modell wird je Typ einmal gewählt oder aus den gelesenen Anschlüssen neu angelegt.
- **Topologie und Rack-Geräte:** Hinweis, wie viele Geräte aus dem IT-Monitoring noch fehlen (`missing`, `found_devices`).
- **Handbuch:** Thema „Switches und FortiGates gesammelt anlegen“.

### Geändert

- **FortiGate, verwaltete Switches:** Der Abruf merkt sich je Anschluss, ob er für LWL ist und PoE liefern kann.

## [0.415.0] – 2026-12-29

### Neu

- **Topologie, Punkte klären:** Fenster je Punkt mit „Das Gelesene“ (Kabel eintragen oder ändern), „Das Eingetragene“, „Gerät anlegen“ und „Bewusst so lassen“ mit Grund, dazu Verlauf und „Wieder öffnen“ (`modules/racks/topology_decide.py`, `TopologyPoint.tsx`, Tabelle `rack_neighbor_decisions`, Migration 0202).
- **Topologie, „Als Kabel übernehmen“:** gemeldete Verbindungen im selben Raum gesammelt als Kabel eintragen (`TopologyCables.tsx`).

### Geändert

- **Topologie:** Verschobene Geräte stehen jetzt in der Werkbank und gelten für alle (Tabelle `rack_plan_offsets`); verschieben darf, wer das Gerät pflegt. Plätze, die sich bisher ein Browser gemerkt hat, gelten nicht mehr.

## [0.414.0] – 2026-12-29

### Hinzugefügt

- **Seite „Kabel“:** Alle Patchkabel über alle Räume (`GET /api/racks/kabel`, `modules/racks/cable_list.py`) neben den festen Leitungen, je ein Reiter mit gemeinsamer Suche und Trefferzahl. Dazu, wohin es hinter dem Patchfeld weitergeht, Filter nach Art und Raum, Sortieren, Gruppieren und Excel-Export (Audit `rack_kabel.exportiert`). Ein Blatt zeigt den ganzen Weg und ändert die Bezeichnung.
- **Globale Suche:** findet Patchkabel an ihrer Bezeichnung.

### Geändert

- **„Strecke“ heißt „Feste Leitung“:** in Oberfläche, Meldungen, Handbuch, Exporten und Import. Die Seite ist umgezogen (`/bestand/racks/kabel?reiter=fest`); alte Adressen, Angeheftetes und CSV-Dateien mit der Spalte „Strecke“ gehen weiter. Schnittstelle, Tabellen und Schlüssel im Audit-Log behalten ihre Namen.

## [0.413.0] – 2026-12-29

### Hinzugefügt

- **Rack-Geräte, aktiv oder passiv:** ergibt sich aus der Art (`modules/racks/activity.py`), bei Steckdosenleisten aus dem Netzwerkanschluss, nur bei „Sonstiges“ aus der Wahl am Modell oder Gerät (`passive`, Migration 0201). Neue Arten Kabelführung, Fachboden und Blende. Filter, Gruppieren, Suche und Spalte im Excel-Export; in CSV-Dateien die Spalte „Passiv“ bei Modellen und Geräten. Beim Holen aus NetBox werden die neuen Arten bei neuen Modellen am Namen erkannt.
- **Mehrere Rack-Geräte bearbeiten:** „Art“ setzen, mit Vorschau (`modules/racks/kind_change.py`, dieselben Prüfungen wie am einzelnen Gerät).
- **Gemeinsame Liste (`GroupedList`):** zweite Einteilung als Knopfleiste (`split`).

### Geändert

- **Passive Rack-Geräte:** ohne Firmware, Wartung und IP-Adressen. Vorhandene Angaben zu Firmware und Wartung bleiben gespeichert; mit zugeordneten IP-Adressen lässt sich ein Gerät nicht passiv machen (409). Bisher galt das nur für Patchfelder und IP-Adressen. Eine Steckdosenleiste nimmt neue IP-Adressen erst mit einem Netzwerkanschluss an.
- **Rackansicht, auch in der Doku:** passive Geräte sind zurückhaltender gezeichnet.

## [0.412.0] – 2026-12-29

### Geändert

- **DNS-Abgleich, Stand aus dem DNS übernehmen:** Übernommene Einträge haben bis zum nächsten Lauf den Status `uebernommen`, zählen nicht als Abweichung und zeigen das neue Soll. Die Seite sieht danach und nach „Jetzt prüfen“ selbst nach dem neuen Lauf. Die Rückmeldung nennt, was sich geändert hat; ob sich etwas übernehmen lässt, sagt der Server je Zeile (`can_adopt`, `adopt_blocked`).

### Behoben

- **DNS-Abgleich, TTL:** Das Übernehmen ließ eine abweichende TTL stehen, der Eintrag blieb abweichend. Die neue TTL gehört jetzt dazu, mit einem Vorschlag, weil Resolver oft nur die Restzeit melden.
- **DNS-Abgleich, Einträge ohne Prüfung:** Steht ein Wert schon in der Zone, aber mit ausgeschaltetem „Im Abgleich prüfen“, schaltet das Übernehmen es ein. Vorher änderte sich nichts.
- **DNS-Abgleich, CNAME:** Ist ein Name öffentlich ein CNAME geworden, kommt er beim Übernehmen in die Zone. Gleiche Werte bleiben samt Notiz stehen, auch ohne Punkt am Ende geschrieben.

## [0.411.0] – 2026-12-29

### Neu

- **Topologie in 3D (`?darstellung=3d`):** Etagen übereinander, darauf die Technikräume mit ihren Geräten und den Leitungen dazwischen, mit Auswahl nach Etage und Ort, VLAN, Suche und derselben Karte wie im Netzplan (`racks/topologySpace.ts`, `racks/scene/NetScene.ts`, `NetStage.tsx`). `GET /api/racks/topologie` nennt dafür die Lage der Etage (`level`).

### Geändert

- **3D-Ansichten:** Bild, Kamera, Tastatur und Mausrad stehen einmal für Racks und Topologie (`racks/scene/BaseScene.ts`, `SceneFrame.tsx`).

## [0.410.0] – 2026-12-29

### Neu

- **Topologie (`/bestand/racks/topologie`):** Netzplan und Liste aller Switches, Router und Firewalls mit ihren Verbindungen, Weg zur Firewall, Ausfall, VLANs (mit Recht „Netz“) und Excel-Export. Verbindungen aus Kabeln und gemeldeten Nachbarn (`modules/racks/topology*.py`, `GET /api/racks/topologie`, `POST /api/racks/topologie/export`).
- **Nachbarn der Switches:** gelesen aus Zabbix (Item `werkbank.nachbarn`) und aus den verwalteten FortiSwitches, Tabelle `rack_neighbor_readings`. Telefone, PCs und Geräte ohne Angabe ihrer Art werden nur gezählt.
- **Handbuch:** Thema „Topologie“. **Highlights:** eine Folie dazu.

## [0.409.0] – 2026-12-29

### Hinzugefügt

- **Access Points, SSIDs und Betrieb:** Das Blatt zeigt je Access Point die SSIDs laut FortiGate mit Funkbändern, Bridge oder Tunnel, VLAN und Zeitplan, dazu Anmeldung, Neustart, Leitung, gemeldeten Switch-Anschluss und Funkkanäle. Der Abruf liest dafür zusätzlich `wireless-controller/vap`, `vap-group`, `wtp-profile` und `wtp`, nur benannte Felder und keine Schlüssel.
- **VLANs am Anschluss:** Abgleich der nötigen VLANs (Verwaltung und SSIDs im Bridge-Modus) mit dem, was am Switch-Anschluss gelesen wurde (`modules/racks/access_point_wlan.py`), im Blatt, in der Liste mit Filter „VLAN fehlt“ und als Spalte im Excel-Export. Braucht „Racks & Kabel“, „FortiGate“ und „Netz“.
- **VLANs aus RADIUS:** je SSID und FortiGate von Hand hinterlegt, mit Eintrag im Audit-Log. Migration 0199.

## [0.408.0] – 2026-12-29

### Hinzugefügt

- **Aus NetBox holen, DNS-Zonen:** einzeln (`dns_zonen`) oder als Kästchen neben Netzen, VLANs und IP-Adressen, über das Plugin netbox-dns mit vollen Werten. In vorhandenen Zonen kommen fehlende Einträge dazu; abweichende sind nicht vorausgewählt, gelöscht wird nie (`exchange/netbox_dns.py`, `dns_match.py`).
- **Import, zuständige Abteilung:** wird einmal für alle neuen Netze, übergeordneten Netze, VLANs, Racks und Geräte gewählt und ist Pflicht, auch bei CSV-Dateien (`department_id`, `department_missing`). Vorhandene behalten ihre.

### Geändert

- **Verwaltung › Verbindungen › NetBox:** nur noch die Verbindung. Die eigene Übernahme der DNS-Zonen (`/api/admin/settings/netbox/import/*`) entfällt. „Verbindung prüfen“ nennt auch fehlende Leserechte für DNS.
- **Code:** Zwei Muster für Steuerzeichen (`exchange/netbox_client.py`, `tickets/mailbox_setup.py`) stehen als Raw-String im Code. Die Wirkung ist gleich, CodeQL meldet die Schreibweise damit nicht mehr; Tests halten fest, welche Zeichen wegfallen.
- **Abhängigkeiten (Dependabot):** `fastapi` 0.168.4, `ruff` 0.17.8; im Frontend Tiptap 3.35.3, `three` 0.188.0, `vite` 8.4.5, `typescript-eslint` 8.77.0; für die Tests Playwright 1.66.1 und `@lhci/cli` 0.18.0 (Lighthouse 13.9.0); Basis-Images `node` 26.15.1 und `postgres` 18.7 mit neuerem Alpine. Mit `three` 0.188 wirkt „3D“ bei den Racks etwas heller. Nachprüfung der Lieferkette in docs/security/asvs-l2.md.

## [0.407.0] – 2026-12-29

### Geändert

- **Access Points, Liste:** Ein Klick auf die Zeile öffnet die Einzelheiten als Blatt von rechts (`modules/racks/AccessPointSheet.tsx`, Adresse `?auswahl=`) statt des Grundrisses: Ort mit Ausschnitt des Grundrisses, Gerät, Weg zum Switch, Notiz und Verlauf, mit Blättern. Bearbeiten, Gerät tauschen und Anschluss wählen gehen dort auch. Zum Grundriss führen das Symbol beim Ort und „Im Grundriss zeigen“, der Weg zurück öffnet das Blatt wieder. Schnittstellen und Rechte sind unverändert.
- **Gemeinsame Liste (`GroupedList`):** kann ein Blatt neben der Liste zeigen und gibt ihm die Treffer in ihrer Reihenfolge.
- **„Platz wählen“ in der Liste:** Die Beschriftung für Vorleseprogramme beginnt jetzt mit dem sichtbaren Text (WCAG 2.5.3).
- **Sicherheitskritische Pfade:** Das Einlesen der Ticket-Mails (`mailread.py`, `mailread_child.py`) steht in `.github/sicherheitskritisch.txt`. Änderungen daran brauchen damit eine Nachprüfung.

## [0.406.0] – 2026-12-29

### Geändert

- **VLANs:** oben „Punkte zu klären“ mit offenen Abweichungen (eingetragen, am Switch) und VLANs, die auf Switches laufen, aber nicht eingetragen sind; betroffene Zeilen sind markiert, Filter „Zu klären“. Netze als Links, Anschlüsse mit Zahl der Switches (`switches`). „Aus der Firewall übernehmen“ steht im Menü neben „VLAN anlegen“, der Abgleich als Link unter der Überschrift.
- **IP-Adressen:** VLANs stehen in ihrer Farbe in der Liste.
- `GET /api/racks/vlan-abgleich` nennt je Abweichung die betroffenen VLANs (`changed`) und je Switch die nicht eingetragenen (`unknown`).

## [0.405.0] – 2026-12-29

### Geändert

- **Stellen, Liste:** Person, Arbeitsplatz mit Raum und Arten der Geräte statt Zahlen; Filter besetzt, unbesetzt und Wechsel mit Anzahl; „Zu klären“ nach Grund zusammengefasst (Austritt, Personalliste, bevorstehender Eintritt). Der Server rechnet über den ganzen Bestand (`inventory/position_usage.py`). Suche auch nach Arbeitsplatz und Raum. Der Excel-Export übernimmt alle Filter und nennt Namen ohne Konto, Nachfolge, Arbeitsplätze und Geräte.
- **Stellen, Seite:** Überblick mit Geräten, Lizenz, Tickets, Pool und Standort, dazu der Verlauf nach Tagen; freie Geräte lassen sich direkt der Stelle oder ihrem Arbeitsplatz zuordnen (`PositionDetailPage.tsx`).

### Behoben

- **Stellen, Block „Lizenz“:** Die Angaben standen ohne Gestaltung da.

## [0.404.0] – 2026-12-29

### Geändert

- **Arbeitsplätze, Liste:** Personen, Arten der Geräte und fehlende Teile der Vorlage statt Zahlen; Filter mit Anzahl, Gruppieren nach Raum, „Zu klären“ nach fehlender Ausstattung zusammengefasst. Der Server rechnet über den ganzen Bestand (`inventory/workplace_usage.py`); der Excel-Export nennt Personen, Geräte und was fehlt.
- **Arbeitsplätze, Seite:** Überblick mit Geräten, Stellen, Tickets und Standort, dazu der Verlauf nach Tagen. Freie Geräte lassen sich direkt zuordnen, auch zu einer offenen Zeile der Vorlage (`AssignDeviceDialog.tsx`).

### Hinzugefügt

- **Tickets am Arbeitsplatz:** `GET /api/tickets/by-workplace/{id}` liefert die Tickets der Personen, die dort sitzen, offene zuerst. Wer keinen Bereich der Tickets sieht, bekommt auch keine Anzahl.

## [0.403.0] – 2026-12-29

### Geändert

- **Hardware, Liste:** Spalte „Bei wem“ mit Person, Stelle oder Arbeitsplatz, Raum auch über die Zuordnung, Filter mit Anzahl (in Benutzung, frei, verliehen, ausgemustert), „Zu klären“ nach Grund zusammengefasst (`components/TodoGroups.tsx`). Der Server berechnet Stand und Zahlen über den ganzen Bestand (`inventory/hardware_usage.py`).
- **Hardware, Geräteseite:** Überblick, Technik und Verlauf; Zuordnen in einem eigenen Dialog (`PUT /api/inventory/hardware/{id}/holder`); Verlauf nach Tagen (`components/DayHistory.tsx`).
- **Verleih:** Beim Anlegen wird vor dem Speichern noch einmal geprüft, ob die Geräte verfügbar sind.

## [0.402.0] – 2026-12-29

### Geändert

- **Seite der Rack-Geräte:** Streifen mit dem Wichtigsten (`modules/racks/DeviceHead.tsx`), darunter die Reiter „Anschlüsse“, „Geräteinfos“ und „Verlauf“ (`?reiter=`). Adressen, Stack, Stromversorgung und die Quelle der VLANs stehen bei den Geräteinfos, bei USV und Leiste die Stromversorgung bei den Anschlüssen.
- **Verlauf der Rack-Geräte:** nach Tagen, mit Filter, zusammengefasst je Person; bei VLANs nur die geänderten Anschlüsse (`DeviceHistory.tsx`, `deviceHistory.ts`). Schnittstelle unverändert.

## [0.401.0] – 2026-12-29

### Hinzugefügt

- **Farbe je VLAN:** `net_vlans.color` aus der festen Auswahl (Migration 0198, vorhandene der Reihe nach Nummer); neue bekommen die am seltensten genutzte, auch aus Listen, Firewall und Import. Auswahl im VLAN, Anzeige über `modules/network/VlanTag.tsx`.
- **Abweichungen am Switch:** `GET /api/racks/vlan-abgleich/geraete/{id}` liefert dazu `deviations`, `matching` und `can_create`. Die Seite des Switches zeigt sie ganz oben (`components/TodoPanel.tsx`), an Kachel, Anschluss und Liste; „Klären“ öffnet das Fenster des Abgleichs (`modules/racks/VlanDeviation.tsx`).

### Geändert

- **VLANs am Switch:** Kacheln mit VLAN in seiner Farbe und Zahl der tagged, VLANs als Knöpfe zum Hervorheben (`PortNet.tsx`), Liste je Anschluss, je VLAN oder gleiche zusammen mit Suche (`VlanOverview.tsx`). Die Liste der gesteckten Geräte unter den Kacheln steht an Switches mit VLANs jetzt in dieser Tabelle.

## [0.400.0] – 2026-12-29

### Hinzugefügt

- **Access Points einzeichnen:** Auswahl neben dem Grundriss mit Suche und Gruppen (vermutlicher Ersatz, dann je Firewall, an diesem Standort genutzte zuerst); ein Tipp auf den Grundriss speichert ohne Fenster, mit „Rückgängig“ (`modules/inventory/DrawAccessPoints.tsx`, Adresse `?einzeichnen=`).
- **Liste „Access Points“:** „Platz wählen“ bei Geräten ohne Platz führt über die Etage zum Einzeichnen (`GET /api/racks/access-points/liste`, Feld `can_place`).

### Geändert

- **Standorte:** Statt aller Access Points ohne Platz stehen dort nur ihre Zahl und der Weg zum Einzeichnen, ohne gewählte Etage die Etagen zur Wahl. Von Hand oder ohne Gerät geht es über „Ohne FortiGate eintragen“.

## [0.399.1] – 2026-12-28

### Sicherheit

- **Sicherheits-Header:** Die Content Security Policy setzt `base-uri 'none'`, wie von ASVS 5.0 empfohlen.

## [0.399.0] – 2026-12-28

### Geändert

- **IP-Adressen, DNS-Zonen, Öffentliche IPs:** oben „Punkte zu klären“ mit Knopf zur Stelle (`components/TodoPanel.tsx`), betroffene Zeilen sind markiert; die Spalten „Hinweise“ mit „keine“ entfallen.
- **IP-Adressen:** Belegung als Balken, nächste freie Adresse mit „Vergeben“ in der Liste, Filter „Fast voll“ und Standort. Seltenere Wege zum Anlegen stehen im Menü neben „Netz anlegen“. `GET /api/netz/netze` liefert dazu `next_free`, `todo` und `todo_total`.
- **DNS-Zonen:** getrennt nach öffentlich, intern und Reverse, Stand je Zone als Balken (`ok`, `differing`, `kept`, `inactive`), Suche auch nach einzelnen Einträgen (`GET /api/netz/records/suche`).
- **Öffentliche IPs:** je Block eine Tabelle mit Adressen und freien Bereichen statt Kacheln und Liste; fremde Adressen in einem eigenen Reiter. Filter „Mit Hinweis“ und Gruppieren sind entfallen.

## [0.398.0] – 2026-12-28

### Hinzugefügt

- **Vorhandene Nummern umstellen:** Beim Ändern des Präfixes für Stellen oder Arbeitsplätze (Stammdaten › Nummernkreise) fragt ein Fenster, ob auch die vorhandenen es bekommen, mit Vorschau und Excel-Liste alt/neu (`modules/inventory/renumber.py`, `NumberRanges.tsx`). Nur das Präfix wechselt; gibt es eine neue Nummer schon, ändert sich nichts. Später nachholbar mit „Vorhandene umstellen“. Belege behalten ihre Nummern.
- **Frühere Nummern** stehen im Verlauf und an Stelle bzw. Arbeitsplatz (`former_numbers`, Migration 0197); globale Suche, Listen und Auswahlfelder finden den Eintrag darüber.

### Geändert

- Arbeitsplätze anlegen, ändern und löschen läuft nacheinander mit anderen Änderungen am Stellenplan (`lock_changes`).
- **Sicherheitsnachweis:** Im Repository steht nur noch eine knappe Fassung (`docs/security/asvs-l2.md`): Stand je Kapitel und eine Zeile je Nachprüfung. Einzelheiten zu Funden werden außerhalb des Repositorys geführt. Arbeitsregeln, PR-Vorlage und Verweise sind angepasst, die Prüfung sicherheitskritischer Pfade bleibt unverändert. Der Hinweis zur Größe von Anfragen am Reverse Proxy steht jetzt in `deploy/README.md`.

## [0.396.2] – 2026-12-28

### Behoben

- **Tickets, Mail-Eingang:** Lässt sich eine Mail nicht verarbeiten, laufen die übrigen Mails und Bereiche weiter; der Fehler steht unter „Letzte Eingänge“ bzw. am Bereich. Umfang und Aufwand je Mail sind begrenzt.
- **Tickets, Antworten von außen:** Externe Absender kommen nur in ein vorhandenes Ticket, wenn sie dazugehören (Melder, Beteiligte, Empfänger einer Weiterleitung, Antwort auf eine Mail des Tickets). Neue externe Adressen in Kopie werden nicht mehr von selbst Beteiligte. Die Sperrliste gilt für alle Postfächer.

## [0.396.1] – 2026-12-28

### Behoben

- **Handbuch, „Rechte im Überblick“ und „Berechtigungen“:** alle Bereiche mit ihren heutigen Stufen. Es fehlten FortiGate und NetBird bzw. Racks & Kabel; die Stufen bei IT-Monitoring, IT-Projekte, M365-Lizenzen und Netz waren veraltet oder unvollständig. Ein Test vergleicht beide Seiten mit `core/permissions.py`.

## [0.396.0] – 2026-12-28

### Hinzugefügt

- **Raum wechseln:** Der Name des Raums über seinen Racks öffnet eine Auswahl mit Suche, die Darstellung (Racks, Kabel, 3D) bleibt. Ganz oben stehen die Räume, zu denen eine Strecke führt, darunter alle je Standort (`modules/racks/RoomPicker.tsx`, `roomList.ts`).
- **Seite „Racks“:** beginnt mit den Räumen je Standort, auch ohne Rack, mit Suche und Filter (`RoomsOverview.tsx`); die Liste der Racks ist „Alle Racks“ (`?liste=racks`), die Wahl merkt sich der Browser.

### Geändert

- **„Räume“ bei Kabel und 3D:** dieselbe Auswahl mit Suche statt aller Räume als Kästchen (bisher `RoomChoice.tsx`); „Alle dazu“ nimmt alle verbundenen Räume, höchstens 20.
- Schilder zu anderen Räumen nennen auch das Haus, an einem anderen Standort auch diesen (`GET /api/racks/raum/{id}/kabel`, Feld `lines[].room`).
- `DropButton`: bleibt im Inhalt, auch neben dem Menü am Tablet; `sheet` öffnet am Handy ein Blatt, `heading` macht den Knopf zur Überschrift.

## [0.395.2] – 2026-12-28

### Behoben

- **Rechteprofile:** Gleichzeitige Änderungen an Profilen und an den Rechten einzelner Personen laufen nacheinander. Wird es zu viel auf einmal, antwortet der Server mit 503 und der Bitte, es gleich noch einmal zu versuchen.
- **Anmeldung:** Zusätzliche Prüfung des Anmeldetokens, auch bei der zweiten Anmeldung der Gerätezuordnung.

## [0.395.1] – 2026-12-28

### Behoben

- **Anmeldung:** Ungültige Antworten und Rücksprungziele werden sauber abgelehnt oder ignoriert und im Audit-Log festgehalten.
- **Rechte:** Änderungen der Verwaltung gelten auch, wenn sich die Person im selben Moment anmeldet.
- **Audit-Log:** Meldet sich im selben Browser jemand anderes an, steht das Ende der vorigen Sitzung im Audit-Log. Beendete Sitzungen stehen dort genau einmal.

## [0.395.0] – 2026-12-28

### Hinzugefügt

- **Handbuch, neuer Teil „Standorte, Netz und Racks“** (IT-Bestand): „So hängt alles zusammen“ mit Übersichtsgrafik, „Vom leeren System zum fertigen Rack“ mit zehn Schritten, dem Recht je Schritt und einer anklickbaren Ablaufgrafik, „Ein Beispiel von Anfang bis Ende“ mit erfundenen Daten.
- **Neue Bausteine für Themen:** Überschrift, Fragen und Antworten, Tabelle, Kabelweg, Schritte mit Recht, Grafik (SVG, breit und schmal) und Verweise auf andere Themen, die nur erscheinen, wenn die Person sie sehen darf (`handbook/types.ts`, `pages/handbook/`). Die Suche im Handbuch durchsucht sie mit.

### Geändert

- Die Themen zu Standorten, Netzen, VLANs, Racks, Geräten, Kabeln, Modellen, Access Points, Import und NetBox sind gleich aufgebaut (vorher nötig, anlegen, ändern, häufige Fragen) und kürzer. „Rack-Geräte“ und „Standorte und Räume“ sind je zwei Seiten.
- „Für:“ über einem Thema nennt ab sieben Rechten nur noch die Bereiche.

### Behoben

- Die Anleitung zu Standorten sahen nur Personen mit „IT-Bestand“, nicht mit „Standorte“.
- „Listen aus NetBox übernehmen“ beschrieb übergeordnete Netze noch wie vor 0.389.0.
- In „Rechte im Überblick“ fehlten Standorte, Software, Netz und Racks & Kabel.
- „Pflegebereiche“ führte zu den IP-Adressen statt zur Seite der Bereiche. Der Verweis erscheint nur mit „Netz: Verwalten“.

## [0.394.1] – 2026-12-28

### Behoben

- **Audit-Log, Abmeldung:** Der Eintrag nennt jetzt die Person. Ohne gültige Sitzung (abgelaufenes oder erfundenes Cookie) entsteht keiner mehr, bei gleichzeitigem Abmelden nur einer.
- **Erste Anmeldung:** Meldet sich eine Person mehrfach gleichzeitig zum ersten Mal an, führt das nicht mehr zu einem Serverfehler; Rechte und Bild werden einmal übernommen. Ebenso, wenn die Verwaltung sie im selben Moment aufnimmt (409).

### Geändert

- Sicherheitsnachweis: Funde zu „Live-Verbindungen der Dokumentation“ (0.384.1) ausführlich beschrieben (`docs/security/asvs-l2.md`).

## [0.394.0] – 2026-12-28

### Hinzugefügt

- **VLAN-Abgleich** (IT-Bestand › Netz › VLANs): vergleicht eingetragene VLANs an Switches mit denen, die Zabbix (Item `werkbank.vlans`) oder eine FortiGate für ihre FortiSwitches meldet (`modules/racks/vlan_*.py`, Migration 0196). Übernehmen, „Bewusst so lassen“ mit Grund und wieder öffnen, einzeln und für mehrere, Excel-Export, Verlauf, Hinweis in der Glocke je Switch und Zahl in den Aufgaben.
- **„VLANs lesen aus“ am Switch oder Stack:** bei gleicher Seriennummer automatisch, bei gleicher Adresse oder gleichem Namen als Vorschlag, sonst von Hand. Nicht erkannte Anschlüsse lassen sich einmal zuordnen.
- **Gelesene VLANs anlegen,** die in der Liste noch fehlen.

### Geändert

- Die Rolle des Dienstkontos in Zabbix darf zusätzlich `item.get` erlauben, ohne dass die Werkbank warnt; nötig nur für den Abgleich.

## [0.393.0] – 2026-12-28

### Hinzugefügt

- **Aus NetBox holen, einzeln wählbar:** Netze (Präfixe), VLANs und IP-Adressen getrennt oder zusammen (`parts` in `POST /api/austausch/netbox/holen`). Fehlt hier das VLAN eines Netzes, kommt es mit. IP-Adressen ohne Netz in der Werkbank bleiben weg, mit einem Hinweis für alle zusammen; für sie allein braucht es keinen Bereich. Bei einzelnen Netzen sind die IP-Adressen darin abwählbar.

### Geändert

- **Bereich für neue Einträge vorab:** Beim Holen aus NetBox wird er im Fenster gewählt, bei nur einem ist er vorbelegt. Fehlt er bei hochgeladenen Dateien, steht statt eines Fehlers je Zeile ein einziger Hinweis mit der Auswahl; die Vorschau erscheint danach.
- NetBox wird nur noch nach den Listen gefragt, die die Wahl braucht; ein fehlendes Leserecht für die anderen stört nicht mehr.

## [0.392.0] – 2026-12-28

### Hinzugefügt

- **VLANs an den Anschlüssen von Switches** (Rack-Geräte): je Anschluss höchstens eins untagged, dazu einzelne tagged oder „alle“, für mehrere Anschlüsse auf einmal (`rack_ports.vlan_id`, `rack_ports.vlan_all`, `rack_port_vlans`, `modules/racks/port_vlans.py`, `port_vlans_api.py`, Migration 0195). Freiwillig; zu sehen nur mit einem Recht „Netz“. „VLAN hervorheben“ zeigt, wo ein VLAN ankommt.
- **Seite eines VLANs:** alle Switches mit den Anschlüssen, an denen es liegt; in der Liste und im Excel-Export die Spalte „Anschlüsse“.
- **Import und Export:** in der Liste „Anschlüsse“ die Spalten „VLAN untagged“ und „VLANs tagged“. **Aus NetBox** kommen die VLANs der Schnittstellen mit, in einem Bündel die des Bündels.

### Geändert

- Beim Löschen eines VLANs nennt die Rückfrage auch die Anschlüsse; es geht nur, wenn man auch diese Geräte pflegt.

## [0.391.0] – 2026-12-28

### Hinzugefügt

- **Lizenztexte mitgeliefert:** Der Build sammelt die Lizenztexte aller Pakete der Oberfläche, der Schriften und des übernommenen Codes in `lizenzen.txt` (`frontend/licenses/collect.ts`). Verlinkt unter Konto › Werkbank als „Lizenzen“. Fehlt einem Paket der Text, bricht der Build ab.

## [0.390.0] – 2026-12-28

### Hinzugefügt

- **IT-Bestand › Racks & Kabel › Access Points:** Liste aller Access Points über alle Standorte mit Ort, Gerät, Firmware, Status, Firewall und Switch-Anschluss (`AccessPointsPage.tsx`, `modules/racks/access_point_list.py`, `GET /api/racks/access-points/liste`). Suche, Filter, Sortieren und Gruppieren, Vorgabe nach Firewall, ohne Recht „FortiGate“ nach Standort. Der Switch-Anschluss folgt Kabeln und Strecken. Zeilen führen zum Grundriss und von dort zurück.
- **Excel-Export** der Liste mit Eintrag im Audit-Log (`access_point.exportiert`); die Spalte „Firewall“ nur mit dem Recht „FortiGate“.
- **IT-Monitoring › FortiGate › Übersicht:** Zahl der Access Points, gesamt und je Gerät, mit Verweis in die Liste (nur mit dem Recht „Racks & Kabel“).

## [0.389.0] – 2026-12-28

### Hinzugefügt

- **Übergeordnete Netze** (IT-Bestand › Netz › IP-Adressen): fassen Netze zusammen und zeigen, was dazwischen frei ist (`net_parents`, `modules/network/parents.py`, `parent_api.py`, Migration 0194). Sie nehmen keine Adressen auf; was darin liegt, ergibt sich aus den Adressen. Eigene Seite mit Aufteilung und „Netz hier anlegen“, globale Suche, Audit.
- **Import und Export:** eigene Liste „Übergeordnete Netze“; im Excel-Export der Netze eine Spalte „Liegt in“ und ein drittes Blatt.

### Geändert

- Die Liste der Netze ist nach übergeordneten Netzen gegliedert (Vorgabe, abschaltbar), mit Zuklappen.
- **Aus NetBox** kommen übergeordnete Netze (Container) jetzt mit; bisher blieben sie weg.

## [0.388.0] – 2026-12-28

### Hinzugefügt

- **Rolle in der Liste der Rack-Geräte:** eigene Spalte „Rolle“ als farbige Marke mit Namen, auch am Gerät und bei der Gruppierung. Jede Rolle hat eine von acht festen Farben (Migration 0193); neue Rollen bekommen die am wenigsten genutzte.
- **Farbe wählen** in den Stammdaten und in der Verwaltung der Rollen. Bereiche ändern die Farbe ihrer selbst angelegten Rollen, umbenennen weiterhin nur, wer Rollen für alle pflegt.
- **Stacks als Block** in der Liste der Rack-Geräte: Kopf mit Name, Umfang, Master und Racks, zuklappbar, mit „Ganzen Stack zeigen“ bei Suche und Filter. Der Schalter „Stacks zusammen zeigen“ stellt die einfache Liste wieder her.

### Geändert

- Die Farben der Rollen und der Ticket-Bereiche kommen aus einer gemeinsamen Palette (`core/palette.py`, `palette.ts`).
- Rollen speichern ohne Änderung schreibt keinen Eintrag mehr ins Audit-Log.

### Behoben

- **Kabel im Raum:** Ziehen und Zoomen mit Maus oder Fingern wirkt sofort nach dem Anzeigen der Zeichnung, nicht erst kurz danach (`cableGestures.ts`). Auf langsamen Rechnern schlug deshalb ein Test fehl.

## [0.387.0] – 2026-12-28

### Hinzugefügt

- **IT-Bestand › Netz › VLANs:** VLANs als eigene Einträge mit Nummer, Name, Standort oder „überall“, Bereich, zuständiger Abteilung und Notiz (`net_vlans`, `modules/network/vlan_api.py`, Migration 0192). Eine Nummer gibt es je Standort einmal. Mit Suche, Filter, Mehrfachbearbeitung, Excel-Export, globaler Suche und Audit.
- **VLANs aus der Firewall** übernehmen, auch solche ohne eigenes Netz.
- **Import und Export:** eigene Liste „VLANs“. **Aus NetBox** kommen VLANs mit Name und Standort mit. Der NetBox-Token braucht dafür zusätzlich „view“ für VLANs und VLAN-Gruppen.

### Geändert

- **Am Netz** wählt man das VLAN aus der Liste statt eine Zahl einzutragen (`vlan_id` statt `vlan`). Vorhandene Nummern werden beim Update zu Einträgen; dasselbe VLAN lässt sich für mehrere Netze auf einmal setzen.
- Beim Einfügen einer Liste, aus der Firewall und beim Import entstehen fehlende VLANs mit, vorher angekündigt.
- FortiGate-Änderungen nennen das VLAN eines Interfaces.

## [0.386.1] – 2026-12-28

### Hinzugefügt

- **Dokumentation, Codeblock:** Batch, Apache, HTTP, TypeScript, C#, VBScript/VBA und Java als Sprachen (aus dem vorhandenen `highlight.js`). Die Auswahl ist in Gruppen geordnet (`CODE_GROUPS`).

### Behoben

- **Dokumentation, Codeblock:** PHP fehlte in der Auswahl der Sprachen. Code wird auch ohne `<?php` eingefärbt, gemischt mit HTML über die Grammatik `php-template` (`grammarFor` in `doku/CodeBlock.tsx`). Blöcke, die schon als PHP eingefügt waren (z. B. aus VS Code), sind jetzt ebenfalls farbig.

## [0.386.0] – 2026-12-28

### Hinzugefügt

- **Eigenes Recht „Standorte“:** „Lesen“ (`Standorte.Reader`) zeigt alle Etagen mit Grundriss wie bisher mit „Racks & Kabel“, „Verwalten“ (`Standorte.Admin`) erlaubt, Städte, Standorte, Abschnitte, Etagen, Grundrisse und Räume samt Art zu pflegen, immer an allen Standorten. Ohne „IT-Bestand“ antwortet der Server ohne Arbeitsplätze, Personen und Geräte, auch nach dem Speichern.

### Geändert

- **Standorte ändern** darf nur noch, wer „Standorte: Verwalten“ hat; „IT-Bestand: Bearbeiten“ allein liest. Beim Update (Migration 0191) bekommen genau die Profile und Personen mit „IT-Bestand: Bearbeiten“ diese Stufe dazu. Die übrigen Profile zeigen den neuen Bereich als Aufgabe.
- Räume in der globalen Suche stehen immer unter „IT-Bestand“.

### Behoben

- Doppelte Namen von Städten, Standorten, Abschnitten und Etagen führten in seltenen Fällen (gleichzeitig angelegt, „ß“ im Namen) zu einem Serverfehler, ebenso zu große Nummern in Anfragen.

## [0.385.1] – 2026-12-28

### Behoben

- **Aus NetBox holen:** „Nur, was noch nicht übernommen ist“ ließ schon übernommene Geräte samt der IP-Adressen weg, die ihnen hier noch fehlen. Diese kommen jetzt mit, auch wenn die Adresse schon ohne Gerät eingetragen ist (`exchange/netbox_fetch.py`).
- Kommen keine IP-Adressen, nennt ein Hinweis den Grund: fehlendes Recht „Netz“, keine Adresse an einer Schnittstelle des Geräts in NetBox, oder es fehlt hier keine.

## [0.385.0] – 2026-12-28

### Hinzugefügt

- **Access Points:** „Anschluss wählen“ beim Weg zum Switch öffnet die Angaben gleich beim Patchfeld. Gibt es kein passendes, steht dort, woran es liegt, statt dass das Feld fehlt.

## [0.384.1] – 2026-12-28

### Geändert

- **Doku, gemeinsames Bearbeiten:** Verbindungen offener Seiten sind an die Sitzung gebunden (`collab.py`, `sessions_ended` in `core/sessions.py`); endet sie, erscheint sofort die Anmeldeseite (Code 4401). Bearbeiten zählt als Nutzung der Sitzung. Höchstens 10 Verbindungen je Person und Seite.
- **Doku, Speichern:** Das Speichern wartet nicht mehr auf Browser mit langsamer oder hängender Verbindung; wer 10 Sekunden nichts abnimmt, wird getrennt und verbindet sich neu.

## [0.384.0] – 2026-12-28

### Hinzugefügt

- **Aus NetBox holen, Netze und IP-Adressen:** einzelne oder alle Netze mit allen Adressen darin, auch ohne Gerät (`exchange/netbox_nets.py`). Der DNS-Name wird der Name der Adresse, ein Hinweis nennt Abweichungen von den DNS-Zonen; virtuelle Maschinen stehen in der Notiz. Höchstens 3000 neue Einträge auf einmal.
- **Filter nach Tenant** in Suche und Übernahme, mehrere wählbar, auch „ohne Tenant“. Adressen ohne eigenen Tenant richten sich nach Gerät, sonst Netz.
- Der NetBox-Token braucht dafür zusätzlich „view“ für Prefixes und Tenants.

### Geändert

- Beim Holen von Geräten kommen Netze mit, die für ihre IP-Adressen in der Werkbank fehlen.
- „Aus NetBox holen“ steht auch Personen offen, die nur Netze pflegen; zur Wahl steht nur, was sie pflegen.

### Behoben

- **Import aus NetBox:** Neue IP-Adressen hingen daran, dass man auch die Änderungen an ihrem vorhandenen Netz übernahm. Eine Adresse, die einem Gerät seine bisherige Verwaltungsadresse nähme, ist nicht mehr vorausgewählt.

## [0.383.1] – 2026-12-28

### Behoben

- **Abmelden während laufender Anfragen:** Endet eine Sitzung, während noch Anfragen laufen, antwortet der Server mit 401 statt vereinzelt mit 500 (`load_session` in `core/sessions.py`). Ebenso, wenn sie während der zweiten Anmeldung mit dem Admin-Konto endet; dann wird kein Token gespeichert (`hold_session`). Mehrere zweite Anmeldungen derselben Sitzung zugleich laufen nacheinander.

## [0.383.0] – 2026-12-28

### Hinzugefügt

- **Stromweg bis zur USV:** Der Weg eines Stromanschlusses führt jetzt durch Steckdosenleisten hindurch bis zur USV (`WayOut.supply`, `racks/supply.py`), auch hervorgehoben in „Kabel“ und „3D“. Dafür haben Stromanschlüsse die Angabe „Stromrichtung“ (`rack_port_groups.flow`, Migration 0190), auch in Import, Export, Modellen und aus NetBox.
- **Stromversorgung am Gerät:** Neuer Abschnitt auf der Seite eines Geräts (`GET /api/racks/geraete/{id}/strom`): an USV und Leiste die Geräte, die an ihr hängen, am Verbraucher seine USVs mit Hinweis, wenn es nur eine ist.

## [0.382.0] – 2026-12-28

### Hinzugefügt

- **Racks, Größe wählbar:** „Automatisch“ (Vorgabe, füllt die Fensterhöhe), „Groß“ (füllt die Breite) und „Kompakt“, dazu „Vollbild“ (`rackSize.ts`). Die Racks stehen in einer Reihe, die in sich rollt, auch beim Ziehen eines Geräts; die Seite nutzt die ganze Fensterbreite.
- Bausteine `MenuButton` (seltene Aktionen hinter „…“) und `DropButton` (Fläche unter einem Knopf); `BackLink` und `Segmented` mit `compact`.

### Geändert

- **Racks, Kopf der Raumseite:** zwei Zeilen statt fünf. „Rack anlegen“ und „Racks ordnen“ stehen unter „…“, „mit Fotos/nur Schema“ ist ein Schalter „Fotos“, der Hinweis zum Ziehen steht im Info-Symbol. Die Leiste bleibt in „Racks“, „Kabel“ und „3D“ gleich hoch.

### Behoben

- **Kabel und 3D auf schmalen Tablets:** Die Knöpfe unter der Zeichnung ragen nicht mehr aus dem Bild.

## [0.381.0] – 2026-12-28

### Hinzugefügt

- **Senkrechte Steckdosenleisten:** Geräte der Art „Steckdosenleiste“ lassen sich seitlich ins Rack einbauen, links oder rechts, vorn oder hinten, bis zu vier je Seite und Rand (`rack_devices.edge`, Migration 0189). Sie belegen keine Höheneinheit. Zu sehen in der Rackansicht (`RackView.upright`), in „Kabel“ und „3D“ samt Anschlüssen, im Live-Baustein der Doku, in Listen, Suche, Verlauf und Excel-Export; Import und Export haben dafür die Spalte „Seitlich“.

## [0.380.0] – 2026-12-28

### Hinzugefügt

- **Racks, Kabel in 3D:** „Darstellung: 3D“ auf der Seite eines Raums (`?ansicht=3d`, `racks/scene/`): dieselben Racks, Kabel, Auswahl und Seitenleiste wie „Kabel“, drehbar, mit „Zum Gerät“ und „Vollbild“; ohne WebGL führt ein Knopf zur flachen Ansicht.
- **Mehrere Räume nebeneinander:** „Räume auswählen“ in „Kabel“ und „3D“ (`?raeume=`, `RoomChoice.tsx`, `cableRooms.ts`), höchstens 20 Räume, in 3D höchstens 20 Racks.
- Neue Abhängigkeit im Frontend: `three` (MIT) samt Typen, als eigener Teil erst beim Öffnen von „3D“ geladen (rund 150 KB gepackt). Bewusst 0.187, weil 0.188 beim Einbau jünger als 7 Tage war.

## [0.379.0] – 2026-12-28

### Hinzugefügt

- **Access Points:** zeigen, welche FortiGate das Gerät meldet (am Gerät, in den Listen, bei der Auswahl), nur mit dem Recht „FortiGate“ (`firewall` in `/api/racks/access-points`).

## [0.378.0] – 2026-12-27

### Hinzugefügt

- **Racks ordnen:** Auf der Seite eines Raums legt „Racks ordnen“ fest, in welcher Folge die Racks von links nach rechts stehen, durch Ziehen oder mit Pfeilknöpfen (`RackOrderDialog.tsx`, `PUT /api/racks/raum/{id}/reihenfolge`, `racks.position`, Migration 0188). Sie gilt für alle, überall wo Racks eines Raums zusammen stehen. Ordnen darf, wer alle Racks im Raum pflegt. Die Übersicht der Racks sortiert jetzt nach „Platz im Raum“.

### Tests

- Tests zu den Mails bei Eintritten rechnen „heute“ in der Zeit vor Ort; vorher schlugen sie kurz nach Mitternacht fehl. Die Anwendung selbst war nicht betroffen.

## [0.377.0] – 2026-12-27

### Hinzugefügt

- **Racks, Raumansicht mit Kabeln:** „Darstellung: Kabel“ auf der Seite eines Raums zeigt die Racks nebeneinander mit allen Kabeln (`GET /api/racks/raum/{id}/kabel`, `racks/cable_view.py`, `CableView.tsx`, `cableLayout.ts`). Anschluss, Kabel oder Gerät wählen hebt den Weg hervor; führt er in einen anderen Raum, steht hinter einem Trenner das Rack dort. Seitenleiste mit Raum, Gerät oder Weg (`CableSide.tsx`), gezeichnete Geräte (`deviceFace.ts`), freie Zeichenfläche zum Ziehen und Zoomen mit Maus, Fingern und Tastatur, „Alles zeigen“ und „Vollbild“ (`cableCamera.ts`, `cableGestures.ts`).

## [0.376.0] – 2026-12-27

### Hinzugefügt

- **IT-Bestand, Access Points auf dem Grundriss:** Plätze (`plan_places`) und Geräte (`plan_devices`) getrennt, mit Verlauf; setzen, verschieben, tauschen, herausnehmen, löschen (`/api/racks/access-points`, Migration 0187). Ändern mit „Racks & Kabel“ und eigenem Bereich, lesen auch mit „IT-Bestand“.
- **FortiGate:** `wifi/managed_ap` wird mitgelesen (Name, Modell, Seriennummer, Firmware, Status; keine WLAN-Clients). Der API-Benutzer braucht dafür das Leserecht für WLAN.
- Weg vom Access Point über das Patchfeld bis zum Switch, PoE-Hinweis; Nummernkreis „Access Points“; globale Suche.
- Grundriss unter „Standorte“ vergrößern (Knöpfe, zwei Finger, Strg und Mausrad).

### Behoben

- FortiGate: Lässt sich die Antwort eines Geräts nicht speichern, werden die anderen Geräte trotzdem gelesen.

## [0.375.0] – 2026-12-27

### Geändert

- **IT-Bestand, Räume einzeichnen:** Die Art des Raums (Raum, Serverraum, Etagenverteiler) steht schon im Formular „Neuer Raum“ (`PlanEditor.tsx`), vorher nur danach am Raum. Am Handy bleibt „Raum anlegen“ zu sehen.

### Dokumentation

- Sicherheitsnachweis: Funde zu „Dateien annehmen und senden“ (0.364.1) ausführlich beschrieben (`docs/security/asvs-l2.md`).

## [0.374.0] – 2026-12-27

### Hinzugefügt

- **Rolle für Rack-Geräte:** freiwillige Angabe wie „Core-Switch“, eine Liste für alle Bereiche (`inventory_rack_roles`, `rack_devices.role_id`, Migration 0186). Wer einen Bereich pflegt, legt Rollen unter „Rack-Modelle“ (`/api/racks/rollen`) oder am Gerät an und löscht eigene, unbenutzte; umbenennen mit `Racks.Admin` oder `Bestand.Editor`, auch in den Stammdaten (`/api/inventory/rack-roles`). Am Gerät, in Liste, Mehrfachbearbeitung, Verlauf, globaler Suche, Excel-Export sowie Import und Export; aus NetBox, wenn es die Rolle schon gibt.

## [0.373.0] – 2026-12-27

### Hinzugefügt

- **Nachfolge mit Übergabezeit** (Migration 0185, `modules/inventory/successions.py`): Eintritt an einer besetzten Stelle mit letztem Tag der bisherigen Person, Aufgabe „Stelle übergeben“ (`POST /api/inventory/entries/{id}/takeover`) mit Entscheidung je Gerät.
- Geräte, die die neue Person vor der Übergabe bekommt, tragen ihren Vermerk (`owner_oid`, `owner_name`); Austritt und Rückgabe holen sie nur bei ihr zurück.
- Lizenzplanung zählt eine Stelle mit Übergabezeit doppelt (`handovers`), der Abgleich mit der Personalliste legt für die neue Person keine zweite Stelle an.

### Geändert

- Ausgabe: Steht die Person beim Übergeben nicht mehr an der Stelle, lehnt der Server ab (409). Bisher gingen die Geräte still an die Person, die jetzt dort steht.
- Ausgabe anlegen, übergeben und per Link bestätigen laufen in derselben Reihe wie Personenwechsel.

## [0.372.0] – 2026-12-27

### Geändert

- **Schnellsuche (Strg+K):** zeigt unter den Seiten die ersten Treffer aus den Inhalten (`useContentHits`), ab zwei Zeichen, nach einer Tipp-Pause und mit höchstens einer Anfrage zugleich. „Alle Treffer anzeigen“ führt zur Seite „Suche“.

### Behoben

- „Standorte“ mit „Racks & Kabel“: Räume sind nach dem gezeigten Namen geordnet, Daten und lange Ziffernfolgen gelten nicht als Raumnummer.
- Knöpfe mit weißer Schrift auf hellem Grund: „Abbrechen“ in der Schnellsuche, „Alle als gelesen“ bei den Benachrichtigungen, „Löschen“ im Verlauf der IT-Tools. Die Klasse `button-quiet` gibt es nicht mehr.

## [0.371.0] – 2026-12-27

### Hinzugefügt

- **Globale Suche in den übrigen Bereichen:** Tickets, Verträge, Rechnungen, Partner, Konten, Zuständigkeiten, Ausgaben, Rückgaben, Verleihe, Eintritte, Austritte, Projektaufgaben, Jour fixes, Rack-Modelle, Lizenzverwaltung, gekaufte Lizenzen, Zugangsdaten, IT-Monitoring (Zabbix, NetBird, FortiGate) und Rückmeldungen, jeweils mit den Rechten der Seite.
- Test `test_search_coverage.py`: Jede Tabelle ist an die Suche angeschlossen oder mit Grund ausgenommen.

### Geändert

- Höchstens zwei Suchen je Person und vier insgesamt laufen zugleich, weitere warten kurz.
- FortiGate: Verschachtelte Gruppen werden bei der Suche nach einer IP nur einmal geprüft.
- NetBird: Dienste werden den Bereichen über ganze Adressen zugeordnet.

## [0.370.0] – 2026-12-27

### Hinzugefügt

- **IT-Bestand, Standorte für andere Abteilungen:** „Standorte“ gibt es auch mit „Racks & Kabel“, nur lesend: `GET /api/racks/standorte` und `/api/racks/etage/{id}` mit allen Etagen und Räumen (`racks/plans.py`), ohne Nutzung der Büros, Arbeitsplätze, Personen und Geräte. `/api/inventory` bleibt für sie gesperrt.
- **Technik und Büro getrennt:** Technikräume im Grundriss grün schraffiert mit Symbol, übrige Räume blau; „Räume zeigen“ für Grundriss, Liste und Baum; eigene Abschnitte in der Raumliste. Am Technikraum stehen seine Racks, die Suche findet Racks.
- **Globale Suche:** findet Räume auch mit „Racks & Kabel“ ohne Bestand, von Büros nur über die Nummer (`racks/search.py`).

### Geändert

- **Menü im IT-Bestand:** „Standorte“ steht als eigener Punkt oben, die Gruppe „Stellen & Orte“ heißt „Stellen & Plätze“.
- `GET /api/racks/etage/{id}` nennt alle Räume statt nur Technikräume und antwortet auch ohne Grundriss; `kind_text` und `racks` entfallen.

## [0.369.0] – 2026-12-27

### Hinzugefügt

- **Mails zu Eintritten** (Migration 0184, `modules/inventory/entry_mails.py`, `entry_mails_api.py`): Mail am ersten Tag an die neue Person, Info an die Führungskraft von Hand. Texte aus freigegebenen Seiten der Dokumentation, je Vorlage zusammengestellt, im Text oder als PDF. Auftrag `bestand.eintrittsmails` alle 15 Minuten, Glocke `bestand.eintritt_mail`.
- Seite „Mails für Eintritte“ (`/bestand/eintrittsmails`): Arbeitsbereich, Ticket-Bereich als Absender, Text der Info, Stand der Seiten.
- Antworten auf diese Mails werden im gewählten Ticket-Bereich ein Ticket mit Verweis auf den Eintritt; die zitierte Mail steht dort getrennt.

### Geändert

- `core/mail.py`: Bricht die Verbindung beim Übertragen ab, meldet `send_message` das als `MailUnclearError` (Unterart von `MailError`). Ein Fehler beim Verabschieden nach dem Versand gilt nicht mehr als Fehler.
- Vorschau des HTML-Editors als eigener Baustein (`components/HtmlPreview.tsx`).

### Behoben

- „Seiten ordnen“ in der Dokumentation: Lädt der Baum nach dem Verschieben gleich noch einmal, bleibt der Fokus auf dem Griff der Seite.

## [0.368.0] – 2026-12-27

### Geändert

- **Dokumentation, Bilder:** Beim Bearbeiten liegt nichts mehr dauerhaft auf dem Bild. Gewählt zeigt es Rahmen, Punkte an den rechten Ecken und eine Leiste mit „Klein“, „Mittel“, „Volle Breite“, „Ändern“ und „Entfernen“ (`doku/ImageBar.tsx`, `doku/ImageResize.tsx`). Tab führt vom Bild in die Leiste, Esc zurück in den Text.

## [0.367.0] – 2026-12-27

### Hinzugefügt

- **Globale Suche in Dokumentation, Racks und Netz:** Seiten, Racks, Rack-Geräte, Strecken, Netze, IP-Adressen, öffentliche IPs, DNS-Zonen und DNS-Einträge (`doku/search.py`, `racks/search.py`, `network/search.py`), jeweils mit den Rechten des Bereichs.
- **Eingebundene Objekte:** Doku-Seiten sind über die Namen der Objekte in Verweisen und Live-Bausteinen zu finden, auch in der Suche der Dokumentation. Die Namen werden bei jeder Suche mit den Rechten der suchenden Person geholt und stehen nicht im Suchtext.
- Regel „Globale Suche“ in `CLAUDE.md`.

### Geändert

- Jedes Wort wird einzeln gesucht, Reihenfolge und Feld sind egal; Treffer im Titel stehen vorn (`SearchContext` in `core/search.py`).
- Höchstens 50 Treffer je Art statt 8 je Bereich, `more` nennt Arten mit weiteren Treffern. Die Seite „Suche“ gruppiert nach Art und zeigt zuerst fünf.
- IT-Bestand: Suche auch in Art, Hersteller, Modell, Notiz, Abteilung, Gruppe und Personen ohne Konto.

### Behoben

- Die Suche der Dokumentation konnte Seiten auslassen, wenn viele Treffer auf Seiten ohne Leserecht lagen.

## [0.366.0] – 2026-12-27

### Geändert

- **Rechtestufen einheitlich benannt:** IT-Monitoring und NetBird heißen „Nutzen“ und „Verwalten“ statt „Je Bereich“ und „System-Admin“, auch in Konto, Handbuch, Hinweisen und Aufgaben. Rollen und Prüfungen sind unverändert, ältere Audit-Einträge behalten die alten Namen.
- **Verwaltung › Berechtigungen:** Gilt eine Stufe nur für einen Teil, steht das unter ihr, mit dem Weg zur Freigabe (`limitOf` in `permissionPreview.ts`).

### Behoben

- Verwaltung › Berechtigungen fragt nach, bevor ungespeicherte Stufen oder Profile beim Verlassen der Seite verloren gehen.
- Handbuch und Verwaltung › NetBird nannten für NetBird und IT-Monitoring noch die frühere Stufe „Lesen“.

## [0.365.1] – 2026-12-27

### Sicherheit

- **Dokumentation, Papierkorb:** Rückt eine wiederhergestellte Seite nach oben, weil die Seite darüber im Papierkorb liegt, behält sie deren Rechte als eigene. Das Audit-Log nennt, von welcher Seite sie stammen (`rechte_von`).
- **Dokumentation, Live-Bearbeitung:** Der Server prüft Aufbau, Tiefe und Umfang jeder Änderung, bevor er sie übernimmt (`doku/yupdate.py`).

### Behoben

- Schlägt das Speichern der Live-Bearbeitung fehl, versucht es der Server nach 10 Sekunden noch einmal; die Änderungen bleiben so lange offen.
- Nullzeichen in Eigenschaften von Bausteinen lehnt der Server mit einer Meldung ab.

## [0.365.0] – 2026-12-27

### Hinzugefügt

- **Eintritte erkennen, was schon erledigt ist:** Lizenz (Person ist in allen Gruppen der geplanten Pakete), Software (Person steht auf der Nutzerliste) und Geräte (alle Ausgaben übergeben) hakt die Werkbank selbst ab. Migration `0183`, `modules/inventory/entry_links.py`.
- **Software in Vorlagen für Eintritte:** Kontingente mit Nutzerliste lassen sich aufnehmen; `Software.Manager` setzt die Person mit einem Klick auf die Liste. Folgt die Liste einer Gruppe in Entra, steht deren Name dabei.
- **Eintritte und Tickets:** „Eintritt anlegen“ am Ticket, auch für `Lizenzen.Verwaltung`, Tickets am Eintritt, Notiz bei Abschluss und Absage. Am Ticket steht kein Name.
- Eintritt: Vorschlag für das Konto bei gleichem Namen, geplante Pakete mit Fehlbestand, „Ausgabe anlegen“ mit der Person, neue Namen aus der Personalliste mit „Eintritt anlegen“ und „Nicht nötig“.

### Geändert

- Eine Ausgabe an eine Person, deren erster Tag noch bevorsteht, verschickt die Nachricht „bereit“ nicht; der Grund steht an der Ausgabe.
- `GET /api/inventory/ticket-suggestions` steht auch `Lizenzen.Verwaltung` offen, weiter nur mit Tickets, die die Person sehen darf.

## [0.364.1] – 2026-12-27

### Sicherheit

- **Dateien annehmen und senden:** Alle Endpunkte für Dateien nutzen denselben Ablauf (`core/uploads.py`, `receive_file`), Bilder aus der Datenbank gehen stückweise hinaus (`core/blobs.py`), Datenbanksitzungen enden vor dem Senden der Antwort (`DbDep`). Je Person laufen höchstens drei Uploads zugleich, weitere warten.

### Behoben

- Gleichzeitiges Hochladen, Ersetzen und Löschen läuft je Objekt nacheinander (`named_lock`): Höchstzahlen gelten genau, und es bleiben keine Dateien ohne Eintrag liegen.

## [0.364.0] – 2026-12-27

### Hinzugefügt

- **Dokumentation, „Seiten ordnen“:** Seiten im Seitenbaum ziehen, nach dem Einschalten über dem Baum, an PC, Tablet und Handy; ein Klick auf den Griff öffnet den Dialog zum Verschieben (`modules/doku/pageDrag.ts`, `pageOrdering.tsx`, `treeOrder.ts`).
- **Dokumentation, Rechte beim Verschieben:** `GET /api/doku/pages/{id}/move` nennt vorher, für wen sich das Recht ändert. Rückfrage nur dann, mit „Bisherige Rechte behalten“ (`modules/doku/moving.py`).
- „Rückgängig“ nach dem Verschieben.

### Geändert

- `POST /api/doku/pages/{id}/move` verlangt eine Auswahl (`rights`), wenn sich Rechte ändern, und antwortet mit 409, wenn die Seite inzwischen woanders steht oder sich die Rechte seit der Rückfrage geändert haben.
- Seitenbaum und Rechteprüfung laden die Inhalte der Seiten nicht mehr mit.

### Behoben

- Ein getippter, noch nicht gespeicherter Seitentitel geht nicht mehr verloren, wenn die Seite neu lädt.
- Der Seitenbaum ist für Screenreader durchgehend eine Liste.

## [0.363.0] – 2026-12-27

### Hinzugefügt

- **Dokumentation, „Exportieren“:** eine Seite, eine Seite mit Unterseiten oder den ganzen Arbeitsbereich als PDF oder Word, mit Vorschau, Platzhaltern zum Ausfüllen und der Liste „Bleibt draußen“ (`doku/export_api.py`, `doku/export/`, `ExportDialog.tsx`). Für alle mit Leserecht, nur mit Seiten, die die Person selbst sieht; jeder Export steht im Audit-Log.
- Neues Paket `typst` (Apache-2.0) für das PDF, in einem eigenen Prozess mit Grenzen für Zeit und Speicher und ohne Zugangsdaten. Word entsteht ohne Paket. Schriften Inter, JetBrains Mono und Noto Emoji (OFL) liegen im Image.
- Vorbereitet für Mails: Seiten als Mail-HTML mit eingebetteten Bildern (`doku/export/mail.py`), noch ohne Oberfläche.

## [0.362.0] – 2026-12-27

### Hinzugefügt

- **Dokumentation, Baustein „Bild“:** über „+ Baustein“, das Bildsymbol, aus der Zwischenablage oder durch Hineinziehen, mit Pflicht-Beschreibung, Bildunterschrift und Breite in Prozent des Texts (drei Stufen oder am Rand ziehen); beim Lesen größer ansehen. Der Browser verkleinert auf 2000 Pixel und entfernt Aufnahmeort und Gerätedaten, gespeichert werden nur PNG und JPEG (`doku/images_api.py`, `image_store.py`, Tabelle `doku_images`, Migration 0182). Im Inhalt steht nur die Kennung (Knoten `image`). Ein Bild hat die Rechte seiner Seite; auf eine andere Seite eingefügt, entsteht dort eine Kopie. Nicht mehr gezeigte Bilder löscht der tägliche Auftrag nach einer Woche.

### Behoben

- Dokumentation: Text mit halben Zeichen (einzelne Surrogate) ergab beim Speichern einen Serverfehler, jetzt 422.
- E2E: Der Test zum Anheften lädt die Seite erst neu, wenn der Server gespeichert hat.

## [0.361.1] – 2026-12-27

### Sicherheit

- **Dokumentation, Verschieben:** Gelten am neuen Platz andere Rechte, trennt der Server die offenen Seiten samt Unterseiten, wie beim Ändern von Rechten (`reset_pages`). Der Wechsel steht als `seite_verschoben` im Audit-Log.
- **Dokumentation, gleichzeitige Änderungen:** Verschieben, Rechte, Anlegen, Löschen und Wiederherstellen laufen je Arbeitsbereich nacheinander (`lock_space`). Seiten können nicht mehr im Kreis hängen oder unter eine gelöschte Seite geraten. Die Live-Bearbeitung prüft die Rechte nach dem Beitritt noch einmal, bevor sie Inhalt sendet.
- **Dokumentation, Weg zur Seite:** nennt wie der Seitenbaum keine Titel von Seiten, die die Person nicht sieht, auch in Rückverweisen.

### Behoben

- Endgültiges Löschen und die nächtliche Bereinigung nehmen keine Seiten mit, die nicht im Papierkorb liegen (`rescue_pages`).

## [0.361.0] – 2026-12-27

### Hinzugefügt

- **IT-Bestand › Eintritte** (`/bestand/eintritte`): ein Vorgang je neuer Person mit den Aufgaben der IT bis zum ersten Tag, verteilt auf Lizenzverwaltung, IT-Bestand und Software. Stelle frei oder neu, Fristen in Arbeitstagen, Konto aus Entra nach Bestätigung an der Stelle, Verlauf, Excel-Export. Anlegen: `Bestand.Editor` und `Lizenzen.Verwaltung`. Migration `0181`, `modules/inventory/entries.py`.
- **IT-Bestand › Verwaltung › Vorlagen für Eintritte** (`/bestand/eintrittsvorlagen`, `Bestand.Editor`): Aufgaben, Bereich, Frist und Reihenfolge selbst festlegen, drei Vorlagen sind angelegt.
- Aufgaben auf der Startseite sowie Glocke `bestand.eintritt_neu` und `bestand.eintritt_frist`, beide ohne Namen. Geschlossene Eintritte löscht der Worker nach 12 Monaten.

### Geändert

- Eine Stelle mit offenem Eintritt lässt sich nicht löschen; beim Zusammenführen geht der Eintritt mit.

## [0.360.1] – 2026-12-27

### Sicherheit

- **Tickets:** Die Stufe aus Verwaltung › Berechtigungen gilt jetzt auch für den Zugriff. Bisher reichte die Rolle im Ticket-Bereich, „Kein Zugriff“ sperrte nicht (`tickets/access.py`, `has_level`). Ohne Stufe fehlen Personen auch in Auswahllisten, bei „reihum“ und als Empfänger von Meldungen. **Vor dem Update prüfen:** Wer eine Rolle im Ticket-Bereich hat, braucht mindestens „Nutzen“.

### Geändert

- Ist die zuständige Person ohne Stufe, gehen Erinnerung, Frist und Antwort des Melders an den Bereich, und wer dort bearbeitet, darf das Ticket übernehmen.
- Tickets › Einstellungen › Rollen: Hinweis bei Personen und Gruppen, denen die Stufe fehlt (`without_level`).

## [0.360.0] – 2026-12-27

### Hinzugefügt

- **Verwaltung › Berechtigungen, „Vorschau“:** im Profil (auch neu und ungespeichert) und bei Personen. Zeigt das Menü aus den gewählten Stufen (dieselbe Funktion wie das echte Menü), je Recht die Beschreibung, die nächste Stufe und was außer der Stufe nötig ist; Stufen lassen sich dort ändern. Freigaben kommen aus `GET /api/admin/permissions/profiles/grants`, `/profiles/{id}/grants` und `/{user_id}/grants` (`core/permission_grants.py`): Bereiche mit Namen, Arbeitsbereiche der Dokumentation und Projekte nur als Zahl. `GET /api/admin/permissions` nennt je Stufe die Rollen.

### Behoben

- Konto › Rechte: Software, Netz und Racks & Kabel fehlten in der Liste, NetBird und IT-Monitoring kannten „System-Admin“ und „Je Bereich“ nicht. Ein Test gleicht die Liste jetzt mit `core/permissions.py` ab.
- Berechtigungen: Der Text zu „IT-Monitoring, Je Bereich“ nannte noch NetBox und DNS. Zu große Nummern von Profilen ergeben 422 statt eines Serverfehlers.

## [0.359.0] – 2026-12-27

### Geändert

- **IT-Bestand › Interne Netze, Racks, Rack-Geräte:** Der Bereich ist Pflicht, sobald es einen gibt: beim Anlegen, Bearbeiten, Einfügen einer Liste, Übernehmen aus der FortiGate und in der Mehrfachbearbeitung, auch mit „Verwalten“ (422). „Aus dem Bereich nehmen“ entfällt. Ältere Einträge ohne Bereich bleiben, bis jemand ihre Angaben bearbeitet. Wer nur einen Bereich pflegt, hat ihn vorausgewählt; ein neues Gerät schlägt den Bereich seines Racks vor.
- **Import und Export, Übernahme aus NetBox:** „Bereich für neue Einträge“ gilt auch für vorhandene ohne Bereich, an denen sich etwas ändert. Eine leere Zelle „Bereich“ nimmt keinen Bereich mehr weg. Fehlt die Auswahl, nennt die Vorschau die Zahl der Zeilen (`area_missing`).

### Hinzugefügt

- Filter „Ohne Bereich“ in IP-Adressen, Racks und Rack-Geräte (`?ansicht=ohne-bereich`); der Hinweis auf der Seite „Pflegebereiche“ führt dorthin.

## [0.358.0] – 2026-12-27

### Geändert

- **IT-Bestand, Menü neu aufgeteilt:** „Geräte & Software“, „Ausgabe & Verleih“, „Stellen & Orte“, „Netz“, „Racks & Kabel“ und „Verwaltung“. In „Verwaltung“ stehen jetzt auch „Pflegebereiche“ (vorher Netz › Bereiche), „Rack-Modelle“ (vorher Racks › Modelle) und „Import und Export“ (vorher Daten). Adressen und Rechte bleiben gleich.

### Behoben

- Seiten, die der Server nicht kannte, ließen sich nicht anheften und fehlten in „Zuletzt besucht“: Strecken, Import und Export, Ausgabe, Rückgabe, Abgleich Personalliste, Meine Erfolge, Datensicherung und Rückmeldungen. Ein Test gleicht das Menü jetzt mit der Liste in `core/navigation.py` ab.

## [0.356.1] – 2026-12-27

### Behoben

- **IT-Bestand › Netz › Bereiche:** Racks und Geräte zählen getrennt („5 Racks, 40 Geräte“), auch im Hinweis auf Einträge ohne Bereich. Vorher stand dort nur die Summe. `GET /api/netz/bereiche` liefert dafür `devices` und `unassigned_devices`; `racks` und `unassigned_racks` zählen nur noch Racks.

## [0.356.0] – 2026-12-27

### Hinzugefügt

- **FortiGate › Regelwerk:** Übersicht und „Offene Punkte“ (`/monitoring/fortigate/regelwerk`, API `/api/monitoring/fortigate/rules`): 13 abschaltbare Vorgaben für Policies, getrennter Altbestand, Zuständige, Frist, „Bewusst so lassen“, Mehrfachaktionen, Excel-Export und FortiOS-Befehle zum Kopieren (`fortigate/rulecheck.py`, `rulestate.py`, Tabelle `mon_fg_rule_states`, Migration 0180).
- **Verwaltung › FortiGate-Regelwerk:** Vorlagen, Gruppen, Namen und Pflichtfelder pflegen, als JSON-Datei einlesen und sichern, mit Vorschau vor dem Speichern (`/api/admin/settings/fortigate/rulebook`).
- Aufgaben auf der Startseite und Meldung `monitoring.fortigate_regelwerk` in der Glocke.

## [0.355.0] – 2026-12-27

### Hinzugefügt

- **Dokumentation › Tabellen:** Knopf mit Menü links an der Zeile mit der Schreibmarke (Zeile darüber oder darunter einfügen, löschen).

### Geändert

- **Dokumentation › Bearbeiten:** Die Werkzeugleiste bleibt auf langen Seiten unter der Kopfleiste stehen (PC und Tablet), ebenso die Kopfzeile einer Tabelle, die ganz in die Breite passt. Die Schreibmarke hält beim Scrollen Abstand zu den stehenden Leisten.
- „Kopfzeile“ und „Tabelle löschen“ stehen am PC und Tablet im neuen Menü „Tabelle“. In einer schmalen Spalte passen die Werkzeuge zum Formatieren in eine Zeile.

### Behoben

- Am Handy verdeckte „Nach oben“ auf langen Seiten den Knopf „Mehr …“ der Tabellen-Leiste.

## [0.354.0] – 2026-12-27

### Hinzugefügt

- **Dokumentation › Live-Bausteine:** neue Art `softwarekarte` mit der Einstellung `software` (`doku/live_software.py`, `modules/doku/LiveSoftware.tsx`): Zuständige, Vertrag, Lizenzen und Entra-Gruppen einer Software oder eines Pakets. Nur mit Rechten für „Software“; keine Personen aus Nutzerlisten, Kosten, Kundennummern oder Notizen in der Antwort. Zählt als Rückverweis an der Software.

## [0.352.0] – 2026-12-26

### Hinzugefügt

- **FortiGate › Policies:** Ansicht „Nach Gruppe“ (Sequence Grouping) als Vorgabe, daneben „Nach Interface-Paar“ und „Ohne Gruppen“ (`?gruppe=`, je Person gemerkt). Köpfe mit Zahl, Positionen, Befunden und Treffern, zuklappbar und beim Scrollen angeheftet; gleichnamige Abschnitte bleiben getrennt. `GET /api/monitoring/fortigate/policies` liefert je Gerät `sections` und `contents`.
- **FortiGate › Policies:** Spalte „Schutz“ (Sicherheitsprofile, Protokoll), Kommentar unter dem Namen, Schalter „IPs und Ports zeigen“, Abschluss „Alles Übrige: Gesperrt“. Die Suche findet auch Gruppen, der Excel-Export enthält Gruppe und Kommentar.

### Geändert

- **FortiGate › Policies:** Interface über Quelle und Ziel, Aktion als Kennzeichen „Erlaubt“/„Gesperrt“, Detail neu gegliedert. Der Policy-Teil liegt in eigenen Dateien (`FortigatePoliciesPage.tsx`, `PolicyParts.tsx`, `PolicyDrawer.tsx`, `policies.ts`).

### Behoben

- **FortiGate › Policies:** Treffer und „Zuletzt“ standen auf breiten Bildschirmen doppelt in der Zeile.

## [0.351.0] – 2026-12-26

### Hinzugefügt

- **FortiGate › Abruf:** liest je Policy das Label der Sequence Group (`global-label`) und die einmaligen Zeitpläne (`firewall.schedule/onetime`, freiwillig). `GET /api/monitoring/fortigate/policies` liefert je Policy `group` (`fortigate/groups.py`).
- **FortiGate › Änderungen:** zeigt auch geänderte Gruppen und einmalige Zeitpläne.

### Behoben

- **FortiGate › Übersicht:** Liest die Werkbank nach einem Update zusätzliche Angaben, zählt der neue Stand nicht mehr als Änderung.

## [0.350.0] – 2026-12-26

### Hinzugefügt

- **IT-Budget › Partner › Ansprechpartner:** Feld „Erreichbar“ für Zeiten (freier Text, höchstens 80 Zeichen, Spalte `budget_contacts.hours`, Migration 0179). Es steht an der Karte, beim Vertrag und im Live-Baustein „Ansprechpartner“ der Dokumentation. Fehlt das Feld in einer Anfrage (offene Fenster mit älterer Version), bleibt die Angabe.

### Geändert

- Live-Bausteine: Zahlenfelder der Anfrage haben überall dieselbe Obergrenze.

## [0.349.0] – 2026-12-26

### Hinzugefügt

- **Dokumentation › Live-Bausteine:** drei neue Arten `geraet` (Gerätekarte), `rack` (Rackansicht) und `netz` (Netz) mit den Einstellungen `device`, `rack`, `side`, `subnet` und `purpose` (`doku/live_racks.py`, `modules/doku/LiveRacks.tsx`). Rechte wie in „Racks & Kabel“ und „Netz“; keine Notizen, Seriennummern oder Personen in der Antwort.

## [0.348.0] – 2026-12-26

### Geändert

- **Dokumentation › Bausteine:** Live-Bausteine, Inhaltsverzeichnis und Bitwarden-Einträge haben einen gemeinsamen Rahmen (`modules/doku/BlockFrame.tsx`), „einstellen“ und „entfernen“ sitzen als Symbole im Kopf, Entfernen fragt nach. Jede Art zeigt ihre Daten passend zum Inhalt (`modules/doku/LiveContent.tsx`), schmal als Karten.
- **Live-Baustein „Zuständigkeiten“ heißt „Ansprechpartner“:** intern mit Mail und Telefon aus Entra (`doku/live_people.py`, kurz im Arbeitsspeicher), extern mit Funktion, Themen und Hauptkontakt aus dem IT-Budget. Rechte unverändert; Notiz, Mobilnummer und Portal liefert der Server nicht. Die gespeicherte Art bleibt `zustaendigkeiten`.
- `POST /api/doku/live-bausteine/daten` liefert zusätzlich `total`, `href` und feste Werte für das Aussehen (`state`, `days`, `date`, `overdue`).

### Behoben

- Live-Bausteine zeigten höchstens 15 Zeilen, ohne zu sagen, dass es mehr gibt (außer bei DNS-Zonen).
- Der Ticketstatus hieß in der Dokumentation „In Bearbeitung“, in Tickets „In Arbeit“. Jetzt überall „In Arbeit“.
- Brach die Verbindung ab, stand über den Daten nur „lässt sich gerade nicht laden“. Jetzt bleibt der letzte Stand mit Uhrzeit und Hinweis stehen.

## [0.347.0] – 2026-12-26

### Hinzugefügt

- **Dokumentation › Tabellen sortieren:** Beim Bearbeiten ordnet das Menü im Spaltenkopf die Zeilen für alle um, beim Lesen sortiert der Spaltenkopf nur die eigene Ansicht (`modules/doku/tableData.ts`, `tableView.ts`).
- **Dokumentation › Spaltenbreite:** Am Rand der Spalte ziehen, mit Pfeiltasten ändern oder per Doppelklick an den Inhalt anpassen (`TableLayer.tsx`). Gespeichert in `colwidth`, das der Server schon prüft.

### Geändert

- Tabellen im Text haben eine deutliche Kopfzeile, runde Ecken und mehr Luft. Spalten werden nie schmaler als ihr längstes Wort.
- Die Leiste „Tabelle“ fasst Einfügen und Löschen in den Menüs „Zeile“ und „Spalte“ zusammen.

### Behoben

- Die untere Linie von Tabellen war abgeschnitten.

## [0.346.0] – 2026-12-26

### Hinzugefügt

- **IT-Budget › Einstellungen:** Schema der internen Rechnungsnummer (Vorsatz, Trennzeichen, Jahr, Stellen) mit Beispiel und Zahl der passenden vorhandenen Nummern (`modules/budget/invoice_numbers.py`, `PUT /api/budget/settings/invoice-number`).
- **IT-Budget › Rechnungen:** Prüfung der Nummern beim Tippen mit Vorschlag der passenden Schreibweise (`POST /api/budget/invoices/check`), Filter „Ohne interne Nummer“ und Hinweis auf eine vielleicht doppelte Rechnung, wenn die externe Nummer fehlt.

### Geändert

- Die interne Rechnungsnummer steht vor der externen, ist Pflicht und eindeutig; die externe ist freiwillig. Rechnungen heißen in Listen, Meldungen, Links und Excel-Dateien nach der internen Nummer. Ältere Rechnungen ohne sie bleiben gültig, lassen sich aber erst mit ihr bearbeiten oder buchen.
- Die Schnellerfassung nimmt interne und externe Nummer je Zeile.
- Excel-Export: Die Spalten heißen „Interne Rechnungsnummer“ und „Externe Rechnungsnummer“, das Blatt „Positionen“ hat beide.

### Behoben

- Dieselbe Rechnung eines Rechnungsstellers ließ sich in der normalen Maske doppelt erfassen; bisher prüfte das nur die Schnellerfassung.

## [0.345.0] – 2026-12-26

### Hinzugefügt

- **Dokumentation:** Datum im Text (Inline-Baustein `date` mit `day` als JJJJ-MM-TT, `doku/DateChip.tsx`). Einfügen über das Kalendersymbol in der Leiste oder „/“ und „Datum“, Auswahl im Kalender des Browsers mit „Heute“, „Morgen“ und „In einer Woche“; ein Klick auf das Datum ändert oder entfernt es. Der Server nimmt nur Tage an, die es gibt (1900 bis 2999), und findet sie in der Suche als TT.MM.JJJJ.

## [0.343.1] – 2026-12-26

### Behoben

- **IT-Bestand › Import und Export:** „Aus NetBox holen“ legte Modelle ohne Anschlüsse an. Sie kommen jetzt aus den Vorlagen der Gerätetypen in NetBox (`modules/exchange/templates.py`). Vorhandene Modelle ohne Anschlüsse werden beim nächsten Holen ergänzt (nur mit `Racks.Admin`), andere bleiben.
- Ein Gerät aus NetBox, das seine Anschlüsse selbst mitbringt, bekommt die seines Modells nicht zusätzlich.
- „Aus NetBox holen“ brach ab, sobald eine Liste in NetBox mehr als 20 000 Einträge hatte, auch beim Holen einzelner Geräte.

## [0.343.0] – 2026-12-26

### Geändert

- **Hinweis auf eine neue Version:** Offene Fenster fragen alle 5 statt 30 Minuten nach, dazu beim Seitenwechsel, wenn das Fenster nach vorn kommt und wenn das Netz zurückkommt, höchstens einmal in der Minute (`sw-register.ts`).
- „Was ist neu?“ steht nicht mehr auf der Karte „Neue Version verfügbar“, sondern auf einer Karte nach dem Neuladen („Werkbank ist aktuell“, mit Version).

### Behoben

- **„Neu laden“ in mehreren Fenstern:** Hatte ein Fenster schon gewechselt, tat der Knopf in den anderen nichts mehr. Jetzt lädt er immer neu; von selbst lädt kein Fenster neu.
- Nach F5 erschien die Karte wieder, obwohl schon die neue Version lief. Die Seite vergleicht ihr Hauptskript jetzt mit dem des Servers.
- Fehlt nach dem Ausrollen eine alte, nachgeladene Datei (IT-Tools, Dokumentation), wurde die ganze Werkbank weiß. Jetzt erscheint ein Hinweis mit „Neu laden“ (`components/LoadErrorBoundary.tsx`).
- Nach „Seite verlassen?“ fragte beim Neuladen zusätzlich der Browser.

### Tests

- E2E mit echtem Versionswechsel (`e2e/tests/neue-version.spec.ts`): Ein kleiner Server vor der Werkbank rollt eine „neue Version“ mit anderen Dateinamen aus.

## [0.342.0] – 2026-12-26

### Hinzugefügt

- **IT-Bestand › Racks › Gerät:** Switch-Stacks mit Name, Nummer je Mitglied (0 bis 255) und Master (`modules/racks/stacks.py`, `stack_view.py`, `/api/racks/stack`, Migration 0178). Anlegen, ändern und auflösen am Gerät; zu sehen im Rack, in der Liste (Filter, Gruppieren, Suche), im Verlauf und im Excel-Export.
- **Import und Export:** Spalten Stack, Stack-Nummer und Stack-Master bei den Geräten. „Aus NetBox holen“ und die Dateien aus NetBox bringen Stacks („Virtual Chassis“) mit (`modules/exchange/stacks.py`), auf Wunsch den ganzen Stack (`whole_stacks`).

### Behoben

- Mitglieder eines Stacks ohne eigenen Namen in NetBox kamen beim Holen nicht mit. Jetzt heißen sie nach Stack und Nummer.
- **Release-Workflow:** Bricht das Hochladen des Images ab, wird es bis zu viermal versucht (`.github/scripts/push-image.sh`). Tag und Release entstehen erst, wenn das Image in der Registry liegt; `latest` folgt danach und geht nie auf eine ältere Version zurück. Bisher konnte ein Release ohne Image erscheinen. Lässt sich nicht prüfen, ob Release oder Image schon da sind, bricht der Lauf ab, statt neu zu bauen; von Hand läuft er nur noch auf `main` und Tags.

## [0.341.0] – 2026-12-26

### Hinzugefügt

- **IT-Bestand › Import und Export:** Racks und Rack-Geräte merken sich ihre Nummer aus NetBox (`netbox_id`, Migration 0177, `modules/exchange/numbers.py`). Beim erneuten Holen oder Einlesen zählt sie vor dem Namen; Name und Raum der Werkbank bleiben. Vorhandene bekommen sie beim nächsten Übernehmen über den Namen (`links` in der Vorschau).
- „Aus NetBox holen“ zeigt in der Auswahl „schon übernommen“ (`taken`) und holt auf Wunsch nur, was noch fehlt (`only_new`).

### Geändert

- Änderungen aus NetBox an Vorhandenem sind in der Vorschau nicht mehr vorausgewählt (`held`). Neue Anschlüsse und Kabel an vorhandenen Geräten hängen nicht mehr an deren Zeile.
- **IT-Bestand › Import und Export:** Fehlt „Aus NetBox holen“, weil das Recht oder die Verbindung zu NetBox fehlt, steht dort jetzt der Grund (`netbox_missing` in `GET /api/austausch`).

### Behoben

- Namen aus NetBox, die sich nur durch unsichtbare Zeichen oder die Art des Bindestrichs unterscheiden, ergaben ein zweites Rack oder Gerät. Gibt es ein neues Rack oder Gerät wohl schon (ähnlicher Name, gleiche Seriennummer, Geräte daraus stehen hier in einem anderen Rack), steht jetzt ein Hinweis, und die Zeile ist nicht vorausgewählt.

## [0.340.0] – 2026-12-26

### Hinzugefügt

- **IT-Bestand › Racks › Modelle:** freiwillige Fotos je Modell, eins von vorn und eins von hinten (`modules/racks/photos.py`, `photo_view.py`, `GET|PUT|DELETE /api/racks/modelle/{id}/foto/{seite}`, Migration 0176). Der Browser verkleinert sie vor dem Hochladen (`components/resizeImage.ts`), dabei fallen Aufnahmeort und Gerätedaten weg.
- **IT-Bestand › Racks:** Geräte zeigen die Fotos ihres Modells über den Anschlüssen und in der Rackansicht; dort lässt sich „nur Schema“ wählen.

## [0.339.0] – 2026-12-26

### Hinzugefügt

- **IT-Bestand › Racks › Gerät:** Abschnitt „IP-Adressen“ mit beliebig vielen internen und öffentlichen Adressen, Zweck, Anschluss und den Namen aus den DNS-Zonen; zuordnen, ändern und lösen am Gerät (`modules/racks/addresses.py`, `PUT|DELETE /api/racks/geraete/{id}/adressen/…`) oder an der Adresse (`modules/network/device_links.py`, Migration 0175).
- **IT-Bestand › Netz › IP-Adressen:** freiwilliger Zweck je Adresse mit Vorschlägen, auch für mehrere auf einmal; Suche, Gruppieren und Excel-Export kennen Zweck und Rack-Gerät.
- **Import und Export:** Spalten Zweck, Gerät, Anschluss und Verwaltungsadresse bei IP-Adressen, Gerät und Anschluss bei öffentlichen. „Aus NetBox holen“ und die Dateien aus NetBox bringen die Adressen der Geräte mit.

### Geändert

- Die Verwaltungsadresse steht nicht mehr unter „Geräteinfos“, sondern als Kennzeichen an einer Adresse des Geräts. Vorhandene bleiben erhalten.

### Behoben

- Die Prüfung des Worker-Containers lädt nicht mehr die ganze Anwendung und läuft auf langsamen Servern nicht mehr in ihre Zeitgrenze.
- Wer nur einen Bereich pflegt, kann Netze und Adressen dafür auch aus NetBox-Dateien einlesen.

## [0.338.0] – 2026-12-26

### Hinzugefügt

- **IT-Bestand › Import und Export:** „Aus NetBox holen“ liest Geräte, Racks, Standorte oder alles über die vorhandene Verbindung zu NetBox, samt Modellen, Anschlüssen und Kabeln (`modules/exchange/netbox_fetch.py`, `netbox_api.py`, `GET /api/austausch/netbox/suche`, `POST /api/austausch/netbox/holen`). Danach folgt dieselbe Vorschau wie bei Dateien; NetBox wird nur gelesen.
- **Verwaltung › Verbindungen › NetBox:** „Verbindung prüfen“ nennt die Listen, die der Token dafür nicht lesen darf, und geht auch ohne das Plugin NetBox DNS.

### Behoben

- Übernahme aus NetBox: Racks mit gleichem Namen im selben Raum und nachträglich anders gezählte Anschlüsse sind Fehler in der Vorschau, statt am falschen Platz zu landen. Konsolenserver-Anschlüsse sind eine eigene Liste, Mobilfunk-Schnittstellen bleiben weg, lange Notizen werden gekürzt.

## [0.337.0] – 2026-12-26

### Hinzugefügt

- **IT-Bestand › Racks:** Beim Anlegen steht ein Name mit der nächsten freien Nummer im Feld (`GET /api/racks/raum/{id}/rackname`, `modules/racks/names.py`). Das Präfix steht je Art des Raums in den Stammdaten unter „Nummernkreise“, gezählt wird über alle Standorte.

### Geändert

- **IT-Bestand › Netz und Racks:** Zuständig für Netze, Racks und Geräte ist eine Abteilung statt einer Stelle (Migration 0174, `modules/network/responsible.py`), auch in Mehrfachbearbeitung, Gruppierung und Excel-Export. Die Abteilung kommt aus der bisherigen Stelle; hatte sie keine, bleibt die Stelle stehen, bis eine Abteilung gewählt ist.
- Eine zuständige Abteilung lässt sich nicht löschen und zählt in den Stammdaten mit.

### Behoben

- **IT-Bestand › Stammdaten:** Gleiche Namen mit „ß“ und gleichzeitige Änderungen an Abteilungen, Stellen und Nummernkreisen enden mit einem Hinweis statt mit einem Fehler.

## [0.336.0] – 2026-12-26

### Hinzugefügt

- **IT-Bestand › Import und Export:** liest auch CSV-Dateien aus NetBox (`modules/exchange/netbox.py`): Prefixe, IP-Adressen, Racks, Gerätetypen, Geräte, Schnittstellen, Front-, Rück-, Strom-, Steckdosen- und Konsolenanschlüsse, Kabel sowie Zonen und Einträge des DNS-Plugins, mit englischen oder deutschen Überschriften. Danach gelten Vorschau, Rechte und Prüfungen wie bei eigenen Dateien.
- „Orte aus NetBox“ in der Vorschau: je Standort und Lokation den Technikraum wählen; gleiche Namen sind vorgeschlagen.
- Kabel zwischen Rückanschlüssen werden zu Strecken zwischen Patchfeldern. Was NetBox beim Export kürzt oder was die Werkbank nicht kennt, steht als Fehlerzeile oder Hinweis dabei. Kabel und Anschlüsse werden nur eindeutig zugeordnet; leere Angaben aus NetBox leeren keine vorhandenen Werte.

### Behoben

- Import: Ohne Kennung darf eine Pflichtangabe leer sein, wenn es den Eintrag schon gibt; der alte Wert bleibt.
- Audit-Log des Imports zählt alle Dateien einer Liste.

## [0.335.0] – 2026-12-26

### Hinzugefügt

- **IT-Bestand › Import und Export:** zwölf Listen aus Netz und Racks (DNS-Zonen, DNS-Einträge, interne Netze, IP-Adressen, öffentliche Blöcke und Adressen, Modelle, Racks, Geräte, Anschlüsse, Kabel, Strecken) als CSV herunterladen und wieder einlesen, mehrere als ZIP (`modules/exchange`, `/api/austausch`). Eingrenzen nach Bereich und Standort, leere Vorlagen, Erklärung aller Spalten.
- Import mit Vorschau je Zeile (neu, geändert mit vorher und nachher, Fehler mit Grund), Auswahl und Fehlerzeilen als CSV. Geschrieben wird über dieselben Funktionen wie auf den Seiten, also mit denselben Rechten, Prüfungen, Verläufen und Audit-Einträgen. Gelöscht wird nie.
- Hinweis, wenn Excel Werte umgewandelt haben könnte (Datum, führende Nullen, gekürzte Zahlen); solche Zeilen sind nicht vorausgewählt.

## [0.334.0] – 2026-12-26

### Hinzugefügt

- **IT-Bestand › Rack-Geräte und Modelle:** PoE an Anschlüssen („liefert“ oder „braucht“, freiwillig mit Standard af, at oder bt), je Gruppe mit Nummern oder einzeln (Migration 0173, `modules/racks/poe.py`). Blitz an den Anschlüssen, Filter und Zahlen in der Liste, zwei Spalten im Excel-Export.
- Hinweis am Weg und beim Verbinden, wenn ein Ende PoE braucht und das andere keins oder zu wenig liefert (`GET /api/racks/anschluesse/{id}/poe`). Gesperrt wird nichts.

### Geändert

- „Anschluss beschriften“ heißt „Anschluss bearbeiten“ und enthält auch PoE.

## [0.333.0] – 2026-12-26

### Hinzugefügt

- **IT-Bestand › Racks:** Geräte in der Rackansicht ziehen, auch in ein anderes Rack im selben Raum (`modules/racks/rackDrag.ts`). Freie Plätze leuchten auf, „Rückgängig“ steht in der Meldung; `Feedback` kann dafür einen Knopf zeigen.
- Halbe Höheneinheiten: Geräte dürfen z. B. bei HE 12,5 beginnen und 0,5 oder 1,5 HE hoch sein (Migration 0172). Vorgeschlagen werden weiter ganze.

### Geändert

- `PUT /api/racks/geraete/{id}/platz` nimmt mit `before` den bisherigen Platz entgegen und lehnt ab (409), wenn das Gerät dort nicht mehr sitzt.
- **Lizenzverwaltung › Abgleich mit Entra:** Code in eine Funktion je Regel aufgeteilt (`modules/licensing/deviations.py`), ohne geändertes Verhalten; neue Tests für jede Regel mit Schlüssel und Einzelheiten.
- **IT-Bestand › Statistik:** Code in eine Funktion je Auswertung aufgeteilt (`modules/inventory/statistics.py`), ohne geändertes Verhalten; neue Tests zu Standorten, Arbeitsplätzen, Stellen, Ausmusterung, Verleih, Erneuerung und dem Abgleich mit NinjaOne und Zabbix.
- **Dokumentation:** neuer Wegweiser durch den Code (`docs/module.md`: Module, wichtigste Dateien, Abhängigkeiten); Repository-Struktur in der Spec und Voraussetzungen in `CONTRIBUTING.md` (Python 3.14, Node.js 26) auf dem heutigen Stand.
- Arbeitsregeln: Funktionen über 80 Zeilen aufteilen oder begründen.

## [0.332.0] – 2026-12-26

### Hinzugefügt

- **IT-Bestand › Rack-Geräte:** Kabel zwischen zwei Anschlüssen derselben Art im selben Raum eintragen, bezeichnen und trennen (Migration 0171, `modules/racks/cables.py`). Ein Klick auf einen Anschluss zeigt den ganzen Weg, Raum für Raum, durch Patchfelder und Strecken hindurch; an einem offenen Ende geht es direkt weiter.
- **IT-Bestand › Strecken:** fest verlegte Leitungen zwischen zwei Patchfeldern (`modules/racks/runs.py`) mit Belegung je Nummer, Suche, Mehrfachbearbeitung und Excel-Export.
- Hinweis „Raum weicht vom Rack ab“ an Geräten und an der verknüpften Hardware.

### Geändert

- Einbauen und Umsetzen ändert den Raum im IT-Bestand nur noch mit dem Recht, den Bestand zu bearbeiten, und steht dann auch im Audit-Log des Bestands.
- Ausbauen, Löschen und Umsetzen in einen anderen Raum trennt die Kabel eines Geräts, mit Verlauf an beiden Enden. Ein Patchfeld mit Strecke lässt sich nicht ausbauen oder löschen; ein Rack zieht nicht um, solange Kabel zu anderen Racks führen.
- Zieht ein Rack um, steht das auch im Verlauf seiner Geräte.

## [0.331.0] – 2026-12-26

### Hinzugefügt

- **IT-Bestand › Racks:** Racks in Serverräumen und Etagenverteilern mit Vorder- und Rückansicht, Geräte mit Anschlüssen, Beschriftungen und Geräteinfos, Modelle als Vorlagen, eigene Felder (Migration 0170, `modules/racks`). Suche, Mehrfachbearbeitung, Verlauf und Excel-Export.
- Recht „Racks & Kabel“ mit den Stufen Lesen, Pflegen und Verwalten (`Racks.Reader`, `Racks.Editor`, `Racks.Admin`). Es gelten dieselben Bereiche wie bei den internen Netzen.
- Geräte lassen sich mit freier Hardware aus dem IT-Bestand verknüpfen oder dort gleich mit anlegen; beim Einbauen gilt der Raum auch dort.
- **Standorte:** Räume lassen sich als Serverraum oder Etagenverteiler kennzeichnen, mit Filter „Technikräume“.

### Geändert

- „Bereiche“ zeigt auch die Zahl der Racks und Geräte und warnt, wenn welche keinen Bereich haben.
- Änderungen an Netzen und Racks warten höchstens 5 Sekunden aufeinander (`core/locks.py`).
- Nach dem Löschen eines Netzes erscheint eine Rückmeldung auf der Liste.

## [0.330.0] – 2026-12-25

### Hinzugefügt

- **IT-Bestand › Netz › IP-Adressen:** interne Netze mit VLAN, DHCP-Bereich, Standort, zuständiger Stelle und Adressen, in einer Liste mit den öffentlichen Blöcken (Migration 0169, `modules/network/subnets.py`). Suche über alle Adressen und DNS-Namen, Kacheln für IPv4-Netze bis 256 Adressen, nächste freie Adresse, Verlauf, Mehrfachbearbeitung und Excel-Export. Beim Vergeben auf Wunsch ein Eintrag in einer internen DNS-Zone.
- Netze und Adressen als Liste aus Excel einfügen, mit Prüfung je Zeile; Netze aus dem jüngsten FortiGate-Abruf übernehmen (mit `FortiGate.Reader`).
- **IT-Bestand › Netz › Bereiche** und Stufe „Verwalten“ (`Netz.Admin`): Bereiche legen fest, wer welche internen Netze pflegt; freigegeben an Personen oder Profile. Lesen dürfen alle mit dem Recht „Netz“.
- Hinweis auf Adressen, die im DNS oder in Zabbix vorkommen, aber nicht eingetragen sind.

### Geändert

- Eine Stelle, die für ein Netz zuständig ist, lässt sich nicht löschen; beim Zusammenführen wandern ihre Netze mit. Ein Standort mit Netzen lässt sich nicht löschen.
- Verlauf einer Adresse: Beim Löschen eines Blocks oder Netzes geht nur der Verlauf seit dessen Anlage mit.

- **CI schneller:** E2E-Tests in sechs und Backend-Tests in drei parallelen Jobs (`.github/scripts/test_parts.py`), jeder mit eigener App bzw. Datenbank; Lighthouse als eigener Job. Die Pflicht-Checks „Backend (Lint, Typen, Tests)“ und „E2E, Barrierefreiheit, Lighthouse“ fassen die Teile zusammen und sind nur grün, wenn jeder Teil grün ist.
- CI läuft nur noch für Pull Requests, täglich und von Hand, nicht mehr zusätzlich bei jedem Push auf einen Branch.
- „Sicherheitskritische Pfade“ läuft auch bei einem Lauf von Hand; ein vergessenes `test.only` lässt die E2E-Tests in der CI scheitern.

### Behoben

- „Öffentliche IPs“ ließ sich nicht anheften und fehlte unter „Zuletzt besucht“.
- Wackliger E2E-Test zu NetBird: Beispielereignisse früherer Tests verdrängten das gesuchte aus den „Letzten Ereignissen“. Der Endpunkt für Beispieldaten (nur Testumgebung) räumt sie jetzt vorher weg.

## [0.329.0] – 2026-12-24

### Geändert

- **Software, Projekte, Zeitplan, Rollen der Zuständigkeiten:** Anlegen im Fenster (`FormDialog`) statt über der Liste; Einträge im Zeitplan und Rollen auch bearbeiten, Rollen auch zusammenlegen. Software und Projekte bearbeitest du weiter auf ihrer Seite. Zeitplan: „Eintragen und nächsten erfassen“; wer nur liest, sieht den Eintrag weiter als Blatt.
- Zeitplan und Rollen: Pflichtfelder gekennzeichnet, Fehler am Feld.

## [0.328.0] – 2026-12-24

### Geändert

- **IT-Bestand › Netz:** DNS-Zonen, DNS-Einträge, IP-Blöcke und öffentliche Adressen im Fenster (`FormDialog`) anlegen und bearbeiten. Das Blatt eines Eintrags und einer Adresse zeigt die Angaben nur noch zum Lesen, mit „Bearbeiten“. DNS-Einträge und Adressen: „Anlegen und nächsten eintragen“ bzw. „Eintragen und nächste erfassen“. „Zonendatei einlesen“ bleibt ein Blatt.

## [0.327.0] – 2026-12-24

### Geändert

- **IT-Bestand › Hardware, Stellen, Arbeitsplätze:** Anlegen und Bearbeiten im Fenster (`FormDialog`) statt über der Liste bzw. in der Übersicht; die Angaben bleiben dahinter stehen. Geräte und Arbeitsplätze: „Anlegen und nächstes erfassen“ bzw. „… nächsten eintragen“ (`components/CreateActions.tsx`). Nach dem Bearbeiten von Stellen und Arbeitsplätzen erscheint eine Rückmeldung.

## [0.326.0] – 2026-12-24

### Geändert

- **IT-Budget › Partner und Konten:** Anlegen und Bearbeiten im Fenster (`FormDialog`) statt über der Liste bzw. unten im Blatt; Pflichtfelder gekennzeichnet, Fehler am Feld. Konten: „Anlegen und nächstes eintragen“.
- `useRevealOnMount` entfällt, weil keine Maske mehr in der Seite aufklappt; neu ist `components/useDirty.ts`.

## [0.325.0] – 2026-12-24

### Geändert

- **IT-Budget › Verträge:** Anlegen und Bearbeiten im Fenster (`FormDialog`) statt neben der Liste. Der Vertrag und die Liste bleiben dahinter stehen; vor dem Verwerfen von Eingaben kommt eine Rückfrage.

## [0.324.0] – 2026-12-24

### Geändert

- **Mehrere bearbeiten in allen Listen im Fenster:** M365 › Einstellungen, Zuständigkeiten, Netz (öffentliche IPs, DNS-Einträge), IT-Budget (Partner, Verträge, Budgetposten), IT-Bestand (Stellen, Arbeitsplätze, Hardware samt „Ausmustern“), Tickets und Software › Nutzer & Lizenzen („Verschieben“, „Bewusst so lassen“) nutzen `components/BulkDialog.tsx`: Felder, Vorschau des Servers und ein Knopf in einem Fenster. Die Felder unter der Aktionsleiste und das zweite Fenster entfallen.
- **Leeren ausdrücklich:** Auswahlen beginnen mit „bitte wählen“; einen Wert entfernen ist eine eigene Möglichkeit.

## [0.323.0] – 2026-12-24

### Hinzugefügt

- **IT-Bestand › Vorgänge:** „Gerät fehlt“ mustert das Gerät direkt im Fenster aus (`retire` in `POST /api/inventory/cases/{id}/decide`, dieselben Prüfungen wie am Gerät).

### Geändert

- **Mehrere bearbeiten:** Konten einordnen, Stellen bearbeiten, Person austragen, Vorgänge der Zusammenführung bewusst so lassen und Abteilung zuordnen zeigen Felder und Vorschau in einem Fenster mit einem Knopf (`components/BulkDialog.tsx`), ohne zweites Fenster zum Bestätigen.
- **IT-Bestand › Vorgänge:** Möglichkeiten als Karten, ohne „Ich übernehme“ und „Zurück auf Neu“ im Fenster; Rückfrage nur bei Entscheidungen, die sich nicht einfach zurücknehmen lassen. „Person nicht mehr aktiv“ führt zu den Austritten.
- **Zusammenführung prüfen:** Die Karten nennen direkt, welche Stelle bleibt.
- **Abgleich mit Entra:** „Der Plan stimmt, ich ändere Entra“ ist eine Anleitung zum Aufklappen statt einer Wahl.
- **Masken:** keine Nummern vor den Abschnitten bei Budgetposten, Rechnung, Vertrag, Stelle, Neuerung und Ticket. Am Vertrag erscheinen Verlängerung und Kündigungsfrist mit dem Laufzeitende. Ein neues Gerät mit Inventurnummer fragt nicht mehr nach.

## [0.322.3] – 2026-12-24

### Hinzugefügt

- **IT-Bestand › Rückgabe:** Fehlte ein Gerät bei der Rückgabe und meldet es sich später wieder in NinjaOne, legt der Abgleich eine neue Rückgabe an oder ergänzt die offene, solange das Konto der Person inaktiv ist. Voraussetzung: vorher mindestens 7 Tage kein Kontakt, in NinjaOne gefehlt oder dort neu angemeldet. Nicht, wenn der Verbleib inzwischen bekannt ist (andere Stelle, Arbeitsplatz, Raum, Verleih, laufende Ausgabe) oder der Austritt „Kein Austritt“ ist.
- **IT-Bestand › Rückgabe:** Ein Gerät, das als „fehlt“ abgeschlossen wird, steht danach in keinem Raum mehr; der letzte Raum steht im Verlauf.

### Sicherheit

- **Unsichtbare Zeichen, die die Schreibrichtung ändern** (Unicode-Bidi), kommen in keinen Text mehr: Die Oberfläche entfernt sie vor dem Senden, der Server lehnt JSON-Anfragen damit mit 422 ab (`core/hidden_chars.py`). Texte aus Entra, NinjaOne und Excel-Dateien, Doku-Seiten, Betreff und Absendername von Mails werden bereinigt; der Text von Mails bleibt, wie er kam.
- Nachprüfung mit unabhängigem Prüfer in docs/security/asvs-l2.md.

## [0.322.2] – 2026-12-24

### Behoben

- **Software, Nutzerlisten:** Wird ein Konto in Entra zum Gast, bleibt die Person in der Liste und steht unter „Zu klären“ (Abweichung `gast`), statt als gelöscht zu gelten und nach 30 Tagen zu entfallen. Folgt das Kontingent der Gruppe, zeigt die Liste nur „Konto ist Gast“.
- **Software, „Bewusst so lassen“:** Die Entscheidung zu einem Gast oder deaktivierten Konto endet, sobald sich der Stand in Entra ändert.
- **M365-Kontingente, Pakete, Konten ohne Stelle:** Gleichzeitige Änderungen führen nicht mehr zu Serverfehlern.
- **Abgleiche (Lizenzverwaltung, Software):** Laufen Knopf und stündlicher Abgleich zugleich, warten sie aufeinander. Entra wird gelesen, bevor etwas gesperrt ist. Auch sehr viele Abweichungen brechen den Abgleich nicht mehr ab.
- **Stammdaten:** Eine Abteilung mit Kontingenten lässt sich nicht löschen und nennt jetzt den Grund (vorher Serverfehler).

### Sicherheit

- Nachprüfung mit unabhängigem Prüfer in docs/security/asvs-l2.md.

## [0.322.1] – 2026-12-24

### Behoben

- **Fenster, Dialoge und Blätter:** Beim Schließen rückte die Seite weiter, wenn man vorher in eine Tabellenzeile geklickt hatte: Der Fokus kehrte zum Rahmen der langen Tabelle zurück, und der Browser holte sie ins Bild. `useModal` gibt den Fokus jetzt zurück, ohne zu scrollen; das gilt für alle modalen Bausteine. Unit- und E2E-Test.

## [0.322.0] – 2026-12-24

### Hinzugefügt

- **Abgleich mit Entra:** Gruppen aus Entra für mehrere Stellen auf einmal in den Plan übernehmen, mit Vorschau je Stelle und Bestand der Lizenzen (`AdoptDialog.tsx`, `POST /api/licensing/deviations/adopt/preview` und `/adopt`); Auswahl und Excel-Export (`POST /deviations/export`).
- **Konten ohne Stelle:** Mehrfach einordnen auch mit zuständiger Person und Prüfdatum (`responsible_oid`, `recheck_on`), im Fenster mit Vorschau.

### Geändert

- **Zu klären, IT-Bestand › Vorgänge:** Entschieden wird im Fenster in der Mitte statt im Blatt von rechts (`components/ReviewDialog.tsx`), ohne Lesemodus, mit festen Knöpfen unten. Umkehrbare Entscheidungen speichern ohne zusätzliche Rückfrage, weil das Ergebnis im Fenster steht. Regel in `CLAUDE.md` und `docs/design.md` angepasst.

### Behoben

- **Abgleich mit Entra:** „Gruppen aus Entra übernehmen“ plante ein Paket doppelt, wenn es schon auf einer anderen Stelle oder in einem Kontingent der Person stand.
- **Abgleich mit Entra:** Korrigieren und „Bewusst so lassen“ gelten nur noch für den Stand, der angezeigt war; gleichzeitige Änderungen an derselben Stelle laufen nacheinander.
- **Konten ohne Stelle:** Der Verlauf nennt die zuständige Person; deaktivierte Konten lassen sich nicht neu als zuständig eintragen.
- Meldungen („Gespeichert“, Fehler) lagen hinter offenen Fenstern.

### Sicherheit

- Nachprüfung mit unabhängigem Prüfer in docs/security/asvs-l2.md.

## [0.321.0] – 2026-12-24

### Geändert

- **Kontingente:** Wird ein Konto in Entra vom Mitglied zum Gast, bleibt die Person im Kontingent („jetzt Gast“) und steht als Abweichung `jetzt_gast` unter „Zu klären“, statt als gelöscht zu gelten und nach 30 Tagen zu entfallen. Migration 0168 (eine Spalte).

### Behoben

- **Konten ohne Stelle:** Das Prüfblatt fragt vor Schließen, Blättern und Verlassen der Seite nach, wenn etwas eingetragen ist (`dirty` in `ReviewSheet`).
- **Konten ohne Stelle:** Ordnen zwei Personen gleichzeitig ein, überschreibt die spätere nicht mehr die frühere Einordnung (`seen` beim Einordnen und Aufheben, einzeln 409, mehrfach übersprungen).

### Sicherheit

- Nachprüfung mit unabhängigem Prüfer in docs/security/asvs-l2.md.
- **Abhängigkeiten (Dependabot):** `uvicorn` 0.58.0, für die Entwicklung `mypy` 2.5.0. Drei Testhelfer haben dafür eine genauere Typangabe. Nachprüfung der Lieferkette in docs/security/asvs-l2.md (P225).

## [0.320.0] – 2026-12-24

### Geändert

- **Lizenzverwaltung, Ansehen und Bearbeiten getrennt:** Stellen und Pakete öffnen als Blatt mit Blättern (`PositionSheet.tsx`, `PackagesPage.tsx`), Anlegen und Bearbeiten im Dialog (`PositionForm.tsx`), ebenso die Mehrfachbearbeitung (`PositionBulkDialog.tsx`) und Kontoarten. Jede Maske nennt „Wirkt auf“.
- **Pakete:** Das Blatt zeigt, woraus „Geplant“ besteht (`use` in `GET /api/licensing/packages`); der Löschtext trennt Stellen, Kontingente und Konten, statt alles „Stellen“ zu nennen.
- **Stellen:** „Klären“ führt zum passenden Eintrag im Abgleich (`deviation_keys`). Vor dem Bearbeiten wird die Stelle neu gelesen.
- **Konten ohne Stelle:** Entscheidung oben im Blatt (`decide` in `ReviewSheet`), Zuständige und Prüfdatum unter „Weitere Angaben“, eingeordnete zeigen ihr Ergebnis.

### Behoben

- Dialoge: Nach „Eingaben verwerfen?“ kehrt der Fokus zum Knopf zurück (`useModal`).
- Prüfblätter: Der Stern an Pflichtfeldern steht neben der Beschriftung statt darunter.
- Ein Paket zu ändern oder zu planen, während es jemand löscht, ergab einen Serverfehler.

### Sicherheit

- Nachprüfung mit unabhängigem Prüfer in docs/security/asvs-l2.md.

## [0.319.0] – 2026-12-23

### Hinzugefügt

- **Lizenzverwaltung › Zu klären:** Abgleich mit Entra, Konten ohne Stelle, Vorgänge und Zusammenführung als Reiter unter einem Menüpunkt mit gemeinsamer Zahl (`components/PageTabs.tsx`, `NavItem.pages`). Offene Vorgänge sind jetzt auch eine Aufgabe.
- **Warnung beim Zuordnen:** Steht eine Person schon auf einer Stelle oder in einem Kontingent, sagen das Stelle und Kontingent vor dem Speichern (`GET /api/licensing/people/{oid}/places`).
- **Abgleich:** „Person aus dem Kontingent nehmen“ als Korrektur.

### Geändert

- **Menü der Lizenzverwaltung:** Übersicht, Zu klären, Stellen, Kontingente; Pakete, Personalliste und Kontoarten eingeklappt unter „Lizenzen einrichten“. „Gekaufte Lizenzen“ öffnet die Übersicht.
- **Übersicht:** Pakete je Lizenz zum Aufklappen, Blatt mit der Aufteilung von „Geplant“ und dem Verlauf je Monat, gekaufte Lizenzen ohne Paket, Abteilungen eingeklappt.
- **Kontingente:** Liste mit Suche und Filtern statt langer Karten, Personen im Blatt von rechts, Stammdaten im Dialog. Verweise öffnen genau das Kontingent.
- **Konten ohne Stelle:** „Lizenz gewollt“ verlangt ein Paket und zählt als geplant; neuer Stand „Lizenz prüfen“. Migration 0167 (eine Spalte) übernimmt das Paket, wenn das Konto genau in einer Lizenzgruppe ist.
- **Abgleich:** Konten des Tenants ohne Stelle stehen nur noch unter „Konten ohne Stelle“, freie Stellen mit Paket gelten als vorgehalten.

### Sicherheit

- Fehler der Datenbank stehen ohne Werte (Namen, Gründe) im Protokoll des Servers (`hide_parameters`).
- Nachprüfung mit unabhängigem Prüfer in docs/security/asvs-l2.md.

## [0.318.0] – 2026-12-23

### Hinzugefügt

- **Austritte** (`/bestand/austritte`): ein Vorgang je Person, sobald Entra ihr Konto deaktiviert oder löscht, mit Stelle, Geräten, Lizenz, Kontingent und Software. Jeder Bereich erledigt seinen Teil, dann schließt er sich selbst. „Kein Austritt“ mit Grund; bei wieder aktivem Konto schließt er sich, bei gelöschtem öffnet er sich wieder. Migration 0166 (zwei neue Tabellen), `modules/inventory/exits.py`, `exits_api.py`, `ExitsPage.tsx`. Aufgabe je Bereich, Glocke „Neuer Austritt“, Folien unter „Was ist neu“.

### Geändert

- **Lizenzverwaltung:** Zu Personen mit offenem Austritt gibt es keine einzelnen Meldungen im Abgleich und bei „Konten ohne Stelle“.
- **Rückgabe:** Neuer Stand „Entfallen“ für von selbst angelegte Rückgaben, wenn es kein Austritt war und noch bei keinem Gerät etwas eingetragen ist.

### Entfernt

- Vorgänge „Person nicht mehr aktiv“ im IT-Bestand; offene schließt der Abgleich mit dem Hinweis auf den Austritt, erledigte bleiben lesbar.

### Sicherheit

- Nachprüfung mit unabhängigem Prüfer in docs/security/asvs-l2.md.

## [0.317.0] – 2026-12-23

### Hinzugefügt

- **Personenwechsel mit Entscheidung je Gerät:** Verlässt eine Person mit Konto ihre Stelle, ist je Gerät eine Wahl Pflicht: zurückgeben (sofort eine Rückgabe), bleibt an der Stelle oder geht mit zu einer anderen Stelle der Person. Gilt in IT-Bestand, Lizenzverwaltung, Mehrfachbearbeitung, Vorgängen und Personalliste; ohne Wahl ändert sich nichts. `modules/inventory/person_change.py`, `PersonDevices.tsx`.

### Geändert

- **Rückgabe:** Eine offene Rückgabe wird ergänzt, statt eine zweite anzulegen, wenn die Person danach ganz geht oder jemand die Rückgabe von Hand startet. Fehlt ein Gerät und ist die Stelle inzwischen frei oder neu besetzt, hängt es danach an keiner Stelle mehr.
- **Zusammenführung prüfen:** Zwei Stellen mit verschiedenen Konten lassen sich erst zusammenführen, wenn an der aufgehenden Stelle keine Geräte ohne Entscheidung hängen.

### Sicherheit

- Nachprüfung mit unabhängigem Prüfer in docs/security/asvs-l2.md (P193–P199).

## [0.316.0] – 2026-12-23

### Hinzugefügt

- **Lizenzverwaltung › Kontingente:** Der stündliche Abgleich zieht Name und Anmeldename aus Entra nach. In Entra gelöschte Konten zeigt die Seite mit dem Tag, an dem der Eintrag wegfällt (nach 30 Tagen, wie bei der Software); kommt das Konto zurück, bleibt er. `lic_quota_members.missing_since`, Migration 0165, Audit `lizenzen.kontingent_konten_geloescht`.
- **Warnung bei doppelt geführter Lizenzgruppe:** Ist eine Entra-Gruppe Paket in der Lizenzverwaltung und Lizenzgruppe einer Software, sagen das beide Seiten. Microsoft-Lizenzen führt M365. Namen aus dem anderen Bereich nur mit Leserecht dort.

### Geändert

- **Stellen löschen folgt überall einer Regel** (IT-Bestand, Lizenzverwaltung, Mehrfachbearbeitung, Personalliste): nur ohne Hardware, Arbeitsplatz, Ausgabe, Lizenzpaket und Zuständigkeit. Die Meldung nennt alles, was noch an der Stelle hängt. Bisher ließ der IT-Bestand Arbeitsplätze und die Lizenzverwaltung Pakete zu.
- **Ein Verlauf für beide Bereiche:** Ändert die Lizenzverwaltung Besetzung, Bezeichnung, Abteilung, Beschäftigungsgruppe, Notiz oder „Nicht in der Liste erwartet“, steht das auch im IT-Bestand, bei der Besetzung mit alter und neuer Person. Das Audit-Log bleibt ohne Namen.

### Behoben

- Zu lange Texte und ungültige Nummern in der Mehrfachbearbeitung der Stellen ergeben eine Meldung statt eines Serverfehlers.

### Sicherheit

- Nachprüfung mit unabhängigem Prüfer in docs/security/asvs-l2.md (P188–P192).

## [0.315.1] – 2026-12-23

### Behoben

- **IT-Bestand › Rückgabe:** Fehlte ein Gerät bei der Rückgabe, legte der stündliche Abgleich mit Entra immer neue Rückgaben an, solange das Konto deaktiviert war. Was seit Beginn der Inaktivität als „fehlt“ abgeschlossen ist, kommt nicht noch einmal; ein weiteres Gerät ergibt weiter eine Rückgabe.
- **IT-Bestand › Stellen:** Eine Stelle mit Ausgabe zu löschen, endete in einem Serverfehler. Die Seite nennt jetzt den Grund, bei der Mehrfachbearbeitung steht „hat Ausgaben“.

## [0.315.0] – 2026-12-23

### Hinzugefügt

- **IT-Budget: „Buchen und weiter“** bucht nach der Rückfrage und öffnet die nächste zu prüfende Rechnung der Liste. Die Rückfrage nennt Budgetposten über dem Plan und einen fehlenden Beleg.
- **`DetailSheet`:** optional fester Kopf mit Blättern (`paging`, ↑↓), `tools`, feste Knopfleiste (`foot`) und Breite `wide`; Regeln in `docs/design.md`. `ReviewSheet` nutzt denselben `SheetPager`.
- **API:** `pending_cents` je Budgetposten in `GET /api/budget/overview`, `items` (Plan, Ist, „zu prüfen“ je Budgetposten) in `GET /api/budget/invoices`.

### Geändert

- **IT-Budget: Budgetposten und Rechnungen öffnen als Blatt von rechts** statt in der Ansicht neben der Liste. Am Posten steht „Noch frei“ (Geplant minus gebuchte und zu prüfende Rechnungen) statt „Verfügbar“ (Geplant minus Ist); an der Rechnung stehen Beleg, Wirkung auf die Posten und Verlauf. Summen in Übersicht und Statistik sind unverändert.
- **IT-Budget:** „Löschen“ ist überall ein roter Knopf.

### Behoben

- **IT-Budget:** Die Rückfrage beim Buchen behauptete, die Rechnung lasse sich danach nicht mehr bearbeiten; Budgetverwalter können das.
- **Rückmeldungen** rücken auch über eine Knopfleiste, die erst nach der Meldung erscheint.

## [0.314.0] – 2026-12-23

### Geändert

- **Lizenzen ohne Personen als Zahl:** Kontingente mit einem anderen Modell als „Pro Person“ führen statt der Personenliste eine Zahl „In Benutzung“ mit Notiz (`PUT …/quotas/{id}/used`, Migration 0164). Personen und Lizenzgruppen gibt es dort nicht; stehen aus früherer Zeit schon welche dort, bleibt es bei der Liste. Die Zahl zählt in der Liste der Software, am Ticket und bei den Kosten (Zeile „nicht je Person“) mit; Änderungen stehen im Verlauf.

### Behoben

- Ein Kontingent, das jemand gerade löscht, gleichzeitig zu ändern ergibt eine verständliche Meldung statt eines Serverfehlers.

## [0.313.0] – 2026-12-23

### Hinzugefügt

- **IT-Budget: Beleg beim Erfassen.** Die PDF lässt sich schon in der Rechnungsmaske wählen und steht als Vorschau daneben (Blättern, Vergrößern; pdf.js im Browser, CSP unverändert). Hochgeladen wird sie nach dem Speichern; schlägt nur das fehl, bleibt die Rechnung gespeichert, und die Seite nennt den Grund.
- **IT-Budget: „Anlegen und nächsten eintragen“** für mehrere Budgetposten nacheinander.
- **Bausteine:** `components/FormDialog.tsx` (Maske im Dialog) und `components/PdfPreview.tsx`; Regeln in `docs/design.md`, Abschnitt „Masken im Dialog“.

### Geändert

- **IT-Budget: Budgetposten und Rechnungen werden in einem eigenen Dialog angelegt und bearbeitet** statt in der Ansicht rechts. „Rechnung erfassen“ am Posten und „Sammelrechnung“ öffnen den Dialog direkt über der Liste der Budgetposten; Links mit `?neu=1&posten=` gehen weiter. Planart als Knopfleiste im Abschnitt „Zuordnen“, seltenere Angaben einer Position unter „Weitere Angaben“, Summe und Abgleich fest neben den Knöpfen. Mit Eingaben fragt der Dialog vor dem Schließen nach; der eigene Kasten vor dem Wechsel zu den Tags entfällt zugunsten von „Seite verlassen?“.
- **`ComboField`:** Esc schließt bei offener Trefferliste nur diese, nicht auch den Dialog darum herum.

### Behoben

- **IT-Monitoring › FortiGate:** Zertifikate mit nicht lesbarem Namen ergeben beim Abrufen die Meldung „Das Gerät zeigt kein lesbares Zertifikat.“ statt eines Serverfehlers.
- **Dokumentation:** Codeblöcke über 20.000 Zeichen bleiben einfarbig (`HIGHLIGHT_MAX`), damit Seiten mit sehr langem Code flüssig bleiben. Text und „Kopieren“ sind unverändert.

### Tests

- **Angemeldeter Sicherheitsscan (ZAP) in der CI zuverlässig:** Der Spider klickte manchmal auf „Abmelden“ und beendete damit die Sitzung, mit der er prüft; die Ausnahme für diese Adresse wirkt in seinem Browser nicht. Das Sitzungs-Cookie geht jetzt an jede Adresse außer `/auth/logout`. ZAP bekommt einen festen Port, weil ein belegter Zufallsport den Scan ohne Bericht enden ließ; startet ZAP trotzdem nicht, gibt es höchstens zwei neue Versuche. Umfang und Regeln sind unverändert, ebenso die Grenze von 60 Sekunden für die benutzte Sitzung ([Nachweis](docs/security/asvs-l2.md)).

## [0.312.0] – 2026-12-23

### Hinzugefügt

- **Kontingent folgt der Gruppe:** Je Kontingent einstellbar, wer die Nutzerliste führt (`leader`: „von Hand“ oder „folgt der Gruppe“, Einrichtung mit Vorschau). Folgt es der Gruppe, übernimmt jeder Abgleich Zu- und Abgänge sofort; sie stehen unter „Zu klären“, bis sie bestätigt sind (einzeln oder mehrfach). Ist die Gruppe plötzlich leer oder nicht lesbar, bleibt der alte Stand mit Warnung. `GET …/leader/preview`, `PUT …/leader`, `POST …/leader/empty`, Migration 0163.
- **Verlauf der Nutzerliste** (`software_person_changes`, `GET …/history`): Zu- und Abgänge, Verschieben, „Bewusst so lassen“ und Umstellen, bei beiden Arten, 12 Monate; je Person im Prüfblatt.
- **Glocke `software.gruppe`:** je Abgleich eine Meldung mit Zahlen, ohne Namen.

### Geändert

- Mehrfachaktionen im Hintergrund melden sich über die Glocke auch dann, wenn sie nicht mehr ausgeführt werden können.

### Behoben

- **Klick direkt nach dem Laden einer Liste** ging gelegentlich verloren (`usePath`, `useSearchParam` hörten erst kurz nach dem Anzeigen auf Wechsel der Adresse); damit ist auch der wacklige Test zum Prüfblatt der Software stabil.

### Sicherheit

- **Abhängigkeiten (Dependabot):** `cryptography` 51.0.1, `fastapi` 0.168.1, `msal` 1.40.0, `psycopg` 3.3.10, `uvicorn` 0.57.0, `ruff` 0.17.7, `highlight.js` 11.13.0, `zxing-wasm` 3.1.9, `vite` 8.4.4 und weitere Entwicklungswerkzeuge im Frontend, Playwright 1.66.0, codeql-action 4.39.7. Nachprüfung der Lieferkette in docs/security/asvs-l2.md (P181–P183).

## [0.311.0] – 2026-12-23

### Hinzugefügt

- **Räume mit Ecken:** Ein Raum kann 3 bis 24 Ecken haben (`corners` an `POST/PUT` der Räume, Migration `0162`), der Server prüft den Umriss und berechnet das umschließende Rechteck. Grundriss und Auswahl zeigen die Form.
- **Grundriss: Raumnummern ausblenden** („Raumnummern zeigen“, gemerkt im Browser), etwa wenn die Nummern schon im Bild stehen.
- **„Räume bearbeiten“ über den ganzen Bildschirm** (`PlanEditor.tsx`): Zoom mit zwei Fingern, Trackpad und Knöpfen; Rechteck mit zwei Ecken antippen oder aufziehen, Räume mit Ecken der Reihe nach antippen; Einrasten an den Nachbarn (abschaltbar); Feinschritte mit Knöpfen und Pfeiltasten; Rückgängig und Wiederholen; Vorschlag der nächsten freien Nummer.

### Geändert

- Räume lassen sich erst nach dem Auswählen verschieben oder ändern. Ändert sich die Größe, bleiben die Arbeitsplätze an ihrer Stelle im Grundriss; liegt einer danach außerhalb, nennt ihn ein Hinweis.
- Audit-Einträge zu angelegten, geänderten und gelöschten Räumen enthalten Lage und Ecken.

### Behoben

- Gleichzeitige Änderungen am selben Raum laufen nacheinander, damit Form und Arbeitsplätze zusammenpassen.

## [0.310.1] – 2026-12-23

### Behoben

- **Knopfleiste in Formularen am Handy:** `.form-actions` in einem Kasten (`.panel`) lag dauerhaft rund 40 px zu hoch und verdeckte das letzte Feld, auch ganz unten auf der Seite (z. B. den letzten Budgetposten beim Anlegen eines Vertrags). Der Kasten schneidet Überstehendes ab, deshalb haftet die Leiste darin nicht am Bildschirm; der Versatz für die untere Leiste der App entfällt dort. E2E-Test ergänzt.

### Tests

- **E2E-Tests bei mehreren Workern:** Jeder Worker meldet eigene Testpersonen an (`personId` in `e2e/tests/helpers.ts`); vorher setzten sich parallele Tests gegenseitig die Rechte derselben Person zurück. Tests, die gemeinsamen Zustand umstellen (Budgetrahmen, FortiGate, NetBird, Zabbix-Bereiche), laufen über eine Sperre nacheinander (`e2e/tests/shared.ts`). Die Rahmen-Tests stehen in `budget-rahmen.spec.ts`. Ein Rahmen-Test und einer der Zuständigkeiten setzen keine Daten anderer Tests mehr voraus.
- **`CLAUDE.md`:** Hinweis auf die Zahl in `Spacing.test.ts` entfernt, die es seit 0.308.1 nicht mehr gibt.

## [0.310.0] – 2026-12-23

### Geändert

- **IT-Bestand › Software › „Nutzer & Lizenzen“ neu aufgebaut:** Kontingent wählen (`?kontingent=`), Stand (vergeben, frei, zu klären, Abgleich), eine Personenliste aus Nutzerliste und Lizenzgruppe, Einrichtung (Entra-Gruppen, Unternehmens-App) zugeklappt am Ende. Eine Person ist eine Zeile und eine Entscheidung, auch bei mehreren Abweichungen; das Prüfblatt ändert auch „Seit“ und Notiz. Modell, Menge und Preis stehen nur noch in der Übersicht.
- **Schnittstelle:** `…/quotas/{id}/persons` (Liste, mehrere aufnehmen, Angaben, `decide`, `bulk/preview`, `bulk/apply`, `export`) ersetzt `…/quotas/{id}/users` und `…/mismatches`. Mehrfachaktionen (aufnehmen, aus der Liste nehmen, verschieben, bewusst so lassen) nach dem Standard, ab 500 im Hintergrund; ein Audit-Eintrag je Vorgang (`software.personen_entschieden`, `software.personen_exportiert`).
- **Abweichungen je Software** zählen Personen, nicht mehr einzelne Gründe.
- Bausteine: `useSelection` und `useBulkRun` nehmen auch Text-Kennungen, die Vorschau kennt `note` und `warning`, `ReviewSheet` den Abschnitt „Angaben“ (`details`).

### Behoben

- Lässt sich eine Lizenzgruppe nicht lesen, meldet der Reiter „nicht abgeglichen“ statt „Keine offenen Abweichungen“; bei mehreren Gruppen gilt niemand mehr als fehlend, nur weil eine davon nicht lesbar war. Ladefehler erscheinen als Fehler statt als leere Liste.
- Am Handy verdeckt die Leiste unten die Aktionsleiste der Mehrfachauswahl nicht mehr; in Kästen (`.panel`) steht die Leiste wie bisher am Ende der Liste (E2E-Helfer `expectSelectionBarBelowList`).
- Zwölf Monate nach „außer Betrieb“ werden mit den Listen auch die Entscheidungen „Bewusst so lassen“ geleert; danach lassen sich keine Personen mehr eintragen.
- Bereich Software: Texte ohne Trenn- und Richtungszeichen, „Seit“ frühestens 1990 ([Nachweis](docs/security/asvs-l2.md)).

## [0.309.0] – 2026-12-23

### Hinzugefügt

- **Standorte: Nummer und Nutzung trennen.** Steht beides im Namen des Raums („2.14 - Lager“), bietet die Etage `Bestand.Editor` „Aufteilung ansehen“: Vorschau aller Räume, dann wird die Nummer der Name und der Rest die Beschreibung. `GET/POST /api/inventory/floors/{id}/rooms/split`, ein Audit-Eintrag je Vorgang (`bestand.raeume_getrennt`).
- **Grundriss: Arbeitsplätze ausblenden** („Arbeitsplätze zeigen“, gemerkt im Browser) und Legende belegt/frei; freie Arbeitsplätze als Ring.

### Geändert

- **Grundriss ruhiger:** Am Raum steht nur die Nummer auf einem deckenden Schild in einer Ecke ohne Arbeitsplatz, der ganze Name im Info-Fenster und für Screenreader; dünnere Linien, hellere Flächen. Die Raumliste steht nur neben dem Grundriss, wenn dieser dabei groß genug bleibt, sonst darunter.
- **Arbeitsplätze im Grundriss:** Mit dem Finger öffnet das Antippen ein Info-Fenster mit dem Knopf „Arbeitsplatz öffnen“; größere Trefferfläche, bei dicht liegenden Plätzen gilt der nächste. Am Raum führt die ganze Zeile zum Arbeitsplatz.
- **Suche:** Räume und Arbeitsplätze auch über die Beschreibung des Raums (Schnellsuche, Baum, Auswahl mit Suche, Doku-Verweise).

### Behoben

- Räume mit demselben Namen gleichzeitig anzulegen oder umzubenennen ergibt eine verständliche Meldung (409) statt eines Serverfehlers.

## [0.308.1] – 2026-12-23

### Geändert

- **Abstände der gemeinsamen Bausteine (Schritt 2b abgeschlossen):** die letzten 78 Lücken umgestellt, unter anderem Kopfzeile und Suche, Seitenmenü und Bereichsleiste, Konto-Menü, Blatt von rechts, Aufgaben, Details, Unterschiede, Zeitleiste, Schritte, Filterleiste und Filterblatt, Formularschritte und Felder, Auswahlkarten, Bestätigungsdialog, Rückmeldungen, Mail-Empfänger, Dateiauswahl, Mehrfachaktionen, Update-Hinweis, Highlights, Assistent und Inhaltsübersicht. Symbol und Text im selben Knopf oder Link (leiser Knopf, Zurück-Link, Bereichsleiste) mit `--abstand-1` wie `.with-icon`; Rückmeldungen mit `--abstand-2`, damit sie am Handy nicht höher werden.
- **`Spacing.test.ts`:** zählt nicht mehr, sondern verlangt für jede Lücke eine Stufe; `docs/design.md` angepasst.

## [0.308.0] – 2026-12-23

### Geändert

- **M365 › Einstellungen: Mehrfachbearbeitung nach dem Standard.** Die Aktionsleiste trägt nur noch „Bearbeiten“, „Aktuellen Wert als Soll“, „Auswahl exportieren“ und „Auswahl aufheben“; „Bearbeiten“ öffnet darunter Feld (Kritikalität, Verantwortlich), neuen Wert und „Vorschau und bestätigen“ (wie Verträge, Hardware, Adressen). Vorher standen beide Felder mit je eigenem Knopf in der angehefteten Leiste; am Handy war sie dadurch rund 400 px hoch und verdeckte unter anderem „Excel-Export“. Schnittstelle unverändert. Unit-Tests für Kritikalität (auch leeren) und Verantwortlich, E2E angepasst, Handbuch angepasst.

## [0.307.7] – 2026-12-23

### Geändert

- **Abstände in den übrigen Bereichen (Schritt 2b, siebter Bereich):** 55 Lücken in Anmeldung, Start, Neuigkeiten, Einstellungen, Konto, IT-Tools, Handbuch, Nachweise, Import, Geräte (Intune), Tickets (Kennzahlen, Antwort und Notiz), Rechte, Kontakt, Erfolge, Lizenzen, Zeitplan, ACL-Simulator, Zuständigkeiten und Waben auf die Stufen umgestellt (28 px auf `--abstand-6`, 3 px auf `--abstand-0`). Zahl der alten Lücken in `Spacing.test.ts` von 133 auf 78 gesenkt; übrig sind die gemeinsamen Bausteine.

## [0.307.6] – 2026-12-23

### Geändert

- **Abstände in Evergreen und Statistiken (Schritt 2b, sechster Bereich):** 23 Lücken in Evergreen (Themen, Karten, Status, Abzeichen, Fakten, KI-Box, Phasen) und in den gemeinsamen Diagramm- und Statistikbausteinen (`.chart*`, `.stat-*`: Legenden, Ablesewerte, Steuerung, Gruppen, Monate, Messwerte, Fakten) auf die Stufen umgestellt; 3 px zwischen Monatsbalken auf `--abstand-0` (2 px). Zahl der alten Lücken in `Spacing.test.ts` von 156 auf 133 gesenkt.

## [0.307.5] – 2026-12-23

### Geändert

- **Abstände im IT-Monitoring (Schritt 2b, fünfter Bereich):** 27 Lücken in Zabbix (Übersicht, Standorte, Zellen, Legenden, Stunden), FortiGate (Zertifikate, HA-Paare, Namen, Schalter, Befunde, Topologie, FortiAnalyzer-Schritte), NetBird (Diagramm, Ziele, Schlüssel, Gruppen) und Zustand (Hinweise, Kalender, Wartungsfenster) auf die Stufen umgestellt; Lücken von 3 px zwischen Zellen in Kalendern und Rastern auf `--abstand-0` (2 px). Zahl der alten Lücken in `Spacing.test.ts` von 183 auf 156 gesenkt.

## [0.307.4] – 2026-12-23

### Geändert

- **Abstände im IT-Budget (Schritt 2b, vierter Bereich):** 25 Lücken in Karten, Spalten, Legenden, Balken, verknüpften Einträgen, Kennzahlen, Zeilenaktionen, Betragsfeldern, Vorschlägen und Aufgaben auf die Stufen umgestellt (6 → 8, 10 → 12, 14 → 16, 20 → 24 px); Zahl der alten Lücken in `Spacing.test.ts` von 208 auf 183 gesenkt.

## [0.307.3] – 2026-12-23

### Geändert

- **Abstände in Doku und IT-Projekten (Schritt 2b, dritter Bereich):** 42 Lücken in Doku (Startseite, Seitenbaum, Kopf, Seitenleiste, Tabellen- und Code-Werkzeuge, Blockmenü, Auswahl für Verweise und Live-Bausteine, Kommentare, Versionen, Tresor) und IT-Projekten (Aufgaben, Personen, Projektzeilen, Auswahl, Rollen-Legende) auf die Stufen umgestellt (6 → 8, 10 → 12, 14 → 16, 20 → 24 px); Zahl der alten Lücken in `Spacing.test.ts` von 250 auf 208 gesenkt.

## [0.307.2] – 2026-12-23

### Geändert

- **Letzte `row-button` ersetzt, Klasse entfernt:** Knöpfe nur mit Symbol über `IconButton` (Standortbaum, Seitenbaum und Inhaltsverzeichnis der Doku, Mitglieder, Projektteam, Update-Hinweis), mit Bestätigung über das neue `ConfirmIconButton` (Ansprechpartner im Projekt, Software und Zuständigkeiten am Ticket). Zeilentitel in Änderungen (M365) und Gerätezuordnung als `button-link link-title`, „Ändern“ im Auswahlfeld und „Alle Räume“ als leise Knöpfe.
- **Abstände:** Lücken in Ansprechpartnern und im Inhaltsverzeichnis der Doku auf die Stufen umgestellt; Zahl der alten Lücken in `Spacing.test.ts` von 254 auf 250 gesenkt.

## [0.307.1] – 2026-12-22

### Geändert

- **Abstände in Tickets (Schritt 2b, zweiter Bereich):** Lücken in Ticket-Liste und -Detail, Auswahlfeldern, Einstellungen, Bereich-Assistent, Upload-Liste und Erfolgen (Vitrine, Räume) auf die Stufen umgestellt; Zahl der alten Lücken in `Spacing.test.ts` von 288 auf 254 gesenkt.
- **Knöpfe statt Textlinks:** In Ticket-Detail, Ticket-Leiste, Einstellungen (Arbeit, Mail, Rechte), Bereich-Assistent und Erfolgen sind die Aktionen `button-secondary`/`button-danger`/`button-ghost` statt `row-button`; „Weiterleiten“ am Eintrag hat volle Höhe (axe `target-size` neben der angehefteten Antwortleiste).

## [0.307.0] – 2026-12-22

### Hinzugefügt

- **Öffentliche IPs: Zuständig und Verlauf.** Migration 0161: `net_ip_addresses.software_id` (Software aus dem IT-Bestand) und `net_ip_history` (Verlauf nach Adresse). Zuständige aus den Zuständigkeiten der Software (nur mit `Bestand.*`/`Software.*`), Name der Software für alle mit Netz-Recht. `GET /api/netz/ip-verlauf?adresse=`, `GET /api/netz/choices/software`; Verlauf auch bei Mehrfachaktionen und Wechsel der Adresse, er geht mit dem Block. Excel-Export mit Spalte „Software“.

## [0.306.0] – 2026-12-22

### Hinzugefügt

- **Netz, Etappe 5: Doku.** Verweise `zone`, `dnseintrag` und `ip` (`doku/refs.py`: Auflösen mit Stand aus dem letzten Abgleich, Suche, Rechte über `Netz.Reader`/`Netz.Editor`). Live-Baustein `dns` mit `zone`, `rtype` und `q` (höchstens 15 Einträge, Hinweis auf weitere); `content.py` prüft die neuen Eigenschaften. Rückverweise an der Zone (auch über den Live-Baustein), am Eintrag und an der Adresse (`DokuBacklinks`).

## [0.305.0] – 2026-12-22

### Hinzugefügt

- **Netz, Etappe 4: Firewall-Bezug der öffentlichen IPs.** Aus dem jüngsten Stand je eingeschalteter FortiGate (`mon_fg_snapshots`) die externen Adressen der VIPs (mit Ziel und Port), IP-Pools und eigenen Interface-Adressen; Bereiche über 256 Adressen werden nicht aufgelöst. Je Adresse `firewall` (`uses`, `count`), `firewall_at`, `firewall_details`; `free_in_dns` heißt jetzt `free_used` und enthält auch Adressen, die nur die Firewall nutzt (Hinweis). Einzelheiten nur mit `FortiGate.Reader`, sonst nur die Anzahl; Excel-Export mit Spalte „Firewall“.

## [0.304.1] – 2026-12-22

### Geändert

- **Abstände im IT-Bestand (Schritt 2b, erster Bereich):** Lücken in Stammdaten, Raumliste, Ausstattung, Statistik (auch Kennzahlen und Balken in Tickets und Budget), Grundriss-Editor, Ausgabe und Rückgabe, Vorgänge und Bestätigungsbox auf die Stufen umgestellt (6 → 8, 10 → 12, 14 → 16, 20 → 24 px); Zahl der alten Lücken in `Spacing.test.ts` von 303 auf 288 gesenkt.
- **Neuigkeiten:** Bilder, die noch laden, haben eine Mindesthöhe von 48 px; vorher war die Tippfläche am Handy kurz nur 2 px hoch (axe `target-size`).
- **Knöpfe statt Textlinks:** Aktionen der Stammdaten und das Entfernen einer Stelle am Arbeitsplatz sind `button-secondary`/`button-danger` mit `button-dense` statt `row-button`.

## [0.304.0] – 2026-12-22

### Hinzugefügt

- **Netz, Etappe 3: öffentliche IP-Adressen** (`/bestand/netz/ips`, `modules/network/ips.py`, Migration 0160 mit `net_ip_blocks`, `net_ip_addresses`, `net_ip_external`). Blöcke (Netz, Bezeichnung, Provider, Vertrag, Notiz; keine Überschneidung, 409), Adressen mit Zweck, Dienst, Ziel und Notiz (nur innerhalb eines Blocks, nicht Netz- oder Broadcast-Adresse). DNS aus den Zonen dazugelesen: A/AAAA aktiver Einträge öffentlicher Zonen, CNAME darauf, PTR aus Reverse-Zonen; Hinweise bei freien Adressen mit DNS-Namen, fehlendem oder abweichendem PTR. „Außerhalb eurer Blöcke“ mit Bestätigen und Wieder-öffnen (`/api/netz/ips/extern/accept|reopen`). Kacheln für IPv4-Blöcke bis 256 Adressen, Liste mit Suche, Filter, Sortieren, Gruppieren, Mehrfachbearbeitung (Zweck, Freigeben) und Excel-Export. Rechte wie bei den Zonen (`Netz.Reader`/`Netz.Editor`), Audit für alle Änderungen und Exporte.

## [0.303.0] – 2026-12-22

### Hinzugefügt

- **Netz, Etappe 2: interne Zonen über eigene DNS-Server.** Prüfung „interne DNS-Server“ (`intern`) für interne Zonen; öffentliche Zonen nur mit Resolver, interne nur mit DNS-Servern (sonst 422). Eigener kleiner DNS-Client `network/internal_dns.py` (UDP, TCP bei abgeschnittener Antwort, Port 53, 3 s, zufällige Kennung, Prüfung von Kennung, QR-Bit und Frage). Bis zu zwei Server in `/api/admin/settings/netz-dns` (`internal_servers`, nur IP-Adressen aus einer festen Liste: 10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7; eine Frist je Weg für die ganze Antwort, fremde UDP-Pakete verworfen; Einträge einer spezifischeren Unterzone nur dort geprüft; ASVS P164–P170); `POST …/netz-dns/test-intern` fragt den SOA der ersten internen Zone (Audit `einstellungen.netz_dns_getestet`). Der Abgleich fragt den ersten Server, bei Ausfall den zweiten; unterschiedliche Antworten machen den Eintrag „abweichend“ (Feld `second`, Hinweis). Zeilen tragen `source`; Texte neutral („im DNS“). Private Reverse-Zonen werden intern geprüft.

### Behoben

- **Prüfblatt:** Die rechte Seite der Gegenüberstellung stand tiefer als die linke (globale Regel `section + section`); jetzt oben bündig.

### Geändert

- **Abstands-Stufen (Schritt 2, ohne sichtbare Änderung):** Variablen `--abstand-0` bis `--abstand-6` (2/4/8/12/16/24/32 px) in `styles.css`; alle `gap`, `margin` und `padding`, die schon genau einer Stufe entsprachen, nutzen sie (keine Regel verändert ihren Wert). 303 ältere Zwischenwerte werden je Bereich umgestellt; `Spacing.test.ts` lässt ihre Zahl nur sinken. `expectControlsApart` prüft nur noch den sichtbaren Bereich, sortiert und mit gemerkter Ebene (schneller bei langen Seiten). Regeln in `docs/design.md` und `CLAUDE.md` ergänzt.

## [0.302.1] – 2026-12-22

### Behoben

- **Abstände zwischen Bedienelementen:** Knöpfe in Tabellenzellen stehen in `div.row-actions` (Software › Kontingente und Nutzer, Lizenzverwaltung › Einstellungen, Doku › Verwaltung; vorher ohne CSS, mit Leerzeichen oder `.button + .button`), Lebenszyklus der Software in `.actions`. Im Blatt hält die erste Zeile Platz für „×“ frei (`.detail-sheet > .detail-body > :first-child`). Doku-Titel mit 8 px Abstand zum Emoji. Leiste „Favoriten/Geöffnet“ mit 4 px zwischen Einträgen und zur Überschrift; Liste unter einem Filter ohne Rahmen mit 12 px Abstand.

### Hinzugefügt

- **Prüfung der Abstände:** E2E-Helfer `expectControlsApart` (läuft in `expectNoA11yViolations` auf jeder geprüften Seite): sichtbare Bedienelemente auf derselben Ebene berühren sich nicht und haben mindestens 4 px Luft; ausgenommen Elemente ineinander, Reiter, Menü- und Listeneinträge, Zeilen einer Liste untereinander, `.segmented` und Gruppen mit `data-abstand="verbunden"`. `components/Spacing.test.ts` findet Leerzeichen zwischen Knöpfen, Behälter von Aktionen ohne `gap` und Abstände am Knopf. Regel in `docs/design.md` („Abstände“) und `CLAUDE.md`.

## [0.302.0] – 2026-12-22

### Hinzugefügt

- **IT-Bestand › Netz, DNS-Zonen (Etappe 1):** Neues Modul `modules/network` mit Tabellen `net_zones` und `net_records` (Migration 0159), Rollen `Netz.Reader` und `Netz.Editor` (Bereich „Netz“ der Rechteverwaltung). Zonen anlegen, ändern, löschen; Einträge mit Prüfung der Werte, Duplikatsperre, Mehrfachbearbeitung (TTL, Prüfung, aktiv, löschen) und Excel-Export; Zonendatei (BIND) einlesen mit Vorschau („Ergänzen“/„Ersetzen“, eigener Parser `zonefile.py` mit festen Grenzen, `$INCLUDE` abgelehnt) und herunterladen. Vertrag aus dem IT-Budget nur mit Budget-Rolle wählbar und lesbar. Seiten `/bestand/netz/dns` und `/bestand/netz/dns/{id}`, Handbuch und Info-Symbole.
- **DNS-Abgleich: „Öffentlichen Stand übernehmen“** (`POST /api/netz/abgleich/adopt`, `Netz.Editor`).
- **Verwaltung › Verbindungen › NetBox (Übernahme):** Vorschau und Übernahme der Zonen aus NetBox (`/api/admin/settings/netbox/import/preview|apply`), „Verbindung entfernen“.

### Geändert

- **DNS-Abgleich** zieht von IT-Monitoring nach IT-Bestand › Netz (`/bestand/netz/abgleich`, API `/api/netz/abgleich`); das Soll kommt aus den Zonen der Werkbank statt aus NetBox. Läufe, Zeilen und bewusst gelassene Abweichungen bleiben erhalten (gleiche Schlüssel und Fingerabdrücke). `/monitoring/dns` leitet weiter. Rechte jetzt `Netz.*` statt `Monitoring.Reader`; „Jetzt prüfen“ und „Bewusst so lassen“ mit `Netz.Editor` statt Admin. Einstellungen Resolver, TTL-Vergleich und Ein/Aus unter eigenem Schlüssel `netz.dns` (`/api/admin/settings/netz-dns`, aus der NetBox-Einstellung übernommen). Benachrichtigungen des Abgleichs gehen an die Netz-Rollen.
- **IT-Monitoring:** Gruppe „NetBox“ entfällt.

### Sicherheit

- **Nachprüfung IT-Bestand › Netz** (docs/security/asvs-l2.md, P147–P158): Zonendatei ohne regulären Ausdruck zerlegt (CodeQL, ReDoS); Werte müssen in einer Zonendatei unverändert lesbar sein, auch beim Übernehmen des öffentlichen Stands und aus NetBox; Export ohne Werte, die die Datei verändern würden; CAA-Antworten mit Steuerzeichen als `\DDD`; unvollständig gelesene Zonendateien gesperrt; robuste TTL-Angaben; 409 statt 500 bei gleichzeitigem Umbenennen; NetBox-Token nur mit neuer Eingabe an eine neue Adresse; Vertrag ohne Budget-Recht weder lösbar noch mit Kennung sichtbar; interne Zonen nie über öffentliche Resolver; Audit-Log ergänzt.

## [0.301.3] – 2026-12-20

### Behoben

- **Nachrichtencenter:** Aufgabe „Neuerungen sichten“ und Glocke (`evergreen.neu`) zählten reine Info-Meldungen mit, die die Liste mit der Vorgabe „Reine Info-Meldungen ausblenden“ verbirgt; die Liste blieb dann leer. Jetzt zählen sie mit derselben Regel (`info_filter` in `evergreen/service.py`). Die Liste liefert `hidden_info` (nur durch den Schalter verborgene Treffer); die Oberfläche nennt die Zahl neben dem Schalter mit „Anzeigen“.

### Sicherheit

- **Abhängigkeiten (Dependabot):** `actions/setup-node` 7.2.0 in der CI, `typescript-eslint` 8.75.0, `fastapi` 0.165.2, `pydantic-settings` 2.16.4, `sqlalchemy` 2.1.10. Nachprüfung der Lieferkette in docs/security/asvs-l2.md (P145–P146).

### Entfernt

- **Software:** Die alte Tabelle `software_contacts` fällt weg (Migration 0158). Die Ansprechpartner stehen seit 0.297.0 in den Zuständigkeiten (Migration 0152); die Tabelle wurde seitdem nicht mehr geschrieben. Der Rückweg legt sie leer an; zurück vor 0.297.0 also nur über eine Sicherung von vor 0158 (docs/inbetriebnahme.md). Nichts davon ist in der Anwendung zu bemerken. Nachprüfung in docs/security/asvs-l2.md (P141–P144).

## [0.301.2] – 2026-12-20

### Behoben

- **Zusammenführung prüfen › Kostenstelle ohne Abteilung:** Offene Vorgänge ohne vorhandene Stelle sind erledigt („Keine Stelle mehr; die Kostenstelle fragt der nächste Abgleich ab“), per Migration 0157 und künftig beim Löschen der letzten Stelle (`forget_positions`). „Abteilung wählen“ gibt es nur noch mit Stelle (sonst 422); die Mehrfachaktion `abteilung` meldet solche Vorgänge als „keine Stelle mehr“. Die Kostenstelle merkt sich wie bisher der Abgleich mit der Personalliste („Entspricht“).
- **Wieder öffnen** eines Kostenstellen-Vorgangs ohne Stelle erledigt ihn, statt ihn offen ohne Aktion zu lassen.
- **Sicherheit:** Nachprüfung mit unabhängigem Prüfer (docs/security/asvs-l2.md, P136–P140): Wieder öffnen, Sperr-Reihenfolge im Abgleich mit der Personalliste (erst Vorgänge, dann Stellen), Migration ohne Abhängigkeit von der Auswertungsreihenfolge.

## [0.301.1] – 2026-12-20

### Behoben

- **Zusammenführung prüfen › Kostenstelle ohne Abteilung:** „Abteilung wählen“ fehlte, wenn keine Stelle mehr am Vorgang hing (Stelle gelöscht). Jetzt auch ohne Stelle (merkt die Kostenstelle für den Abgleich); die Wahl gilt für alle offenen Vorgänge mit derselben Kostenstelle (`same_cost` in der Antwort), auch in der neuen Mehrfachaktion `action: "abteilung"` in `/api/stellenplan/reviews/bulk/*`. Stellen mit einer Abteilung behalten sie; die Vorschau zeigt das je Vorgang.
- **Löschen von Stellen** (einzeln, mehrfach, Lizenzverwaltung, Personalliste) nimmt die Stelle aus den Vorgängen; offene Vorgänge ohne Stelle (beim Zusammenführen: weniger als zwei) sind erledigt („Stelle gelöscht“). Migration 0156 bereinigt bestehende Fälle.
- **Sicherheit:** Nachprüfung mit unabhängigem Prüfer (docs/security/asvs-l2.md, P128–P135): Löschen in der Lizenzverwaltung (mehrfach) räumt mit auf, feste Sperr-Reihenfolge gegen Verklemmen, gemerkte Kostenstelle als Upsert, Kennungen begrenzt, Migration robust gegen ungewöhnliche Werte, Audit mit Vorgängen.
- **Prüfblatt:** Das Kästchen „Kostenstelle merken“ stand unter statt neben seinem Text.

### Sicherheit

- **Testwerkzeuge:** `@lhci/cli` in `e2e` von 0.16 auf 0.17. Damit entfällt die alte `glob`-Version (über `chrome-launcher` 0.13 und `rimraf` 3) mit GHSA-c6wh-w8c3-cv3g; `npm audit` in `e2e` ohne Fund. 0.18 ist jünger als sieben Tage und bleibt deshalb außen vor. Betrifft nur den Lighthouse-Lauf in der CI, nicht die Anwendung.

## [0.301.0] – 2026-12-19

### Geändert

- **Zuständigkeiten an Stellen:** Neue Art `stelle` in `responsibilities` (Spalte `inventory_position_id`, Migration 0155); Name und Objekt-ID kommen beim Lesen aus der Stelle. Person direkt bleibt als Ausnahme. Umzug: Personen auf genau einer Stelle werden zur Stelle (Doppelte fallen weg), sonst `needs_position` mit Hinweis „Stelle zuordnen“; `PUT /api/responsibilities/subjects/{id}/people/{pid}/stelle` ordnet eine Stelle zu oder lässt die Person bewusst. Hinweis „Stelle unbesetzt“, unbesetzte Stellen zählen nicht für Pflichtrollen. Auswahl `GET …/choices/positions` (nur Pflegende). Mehrfachaktionen mit Stelle oder Person (`person.kind`), auch Person durch Stelle ersetzen. Link in den Stellenplan nur mit `Bestand.*`. Software-Ansprechpartner mit Stelle (Vorgabe). Doku-Live-Baustein mit Spalte „Stelle oder Partner“. Stellen in Zuständigkeiten lassen sich nicht löschen (IT-Bestand, Lizenzverwaltung, Personalliste); beim Zusammenführen wandern sie mit.
- **Sicherheit:** Nachprüfung mit unabhängigem Prüfer (docs/security/asvs-l2.md, P118–P125): Zusammenlegen von Rollen mit Stellen, Löschsperre bei Mehrfachaktionen im Stellenplan, Sperre gegen gleichzeitiges Löschen und Eintragen, Suchtext ohne Steuerzeichen (mindestens zwei Zeichen), Stelle im Audit-Log.

## [0.300.0] – 2026-12-19

### Neu

- **Zuständigkeiten in der Doku (Etappe 4):** Verweisarten `laufwerk` und `team` (Kennung des Eintrags in den Zuständigkeiten; Titel, Pfad bzw. „Team“, Link in den Eintrag; Suche nach Name und Pfad bzw. Name, ohne ausgeblendete Teams). Neuer Live-Baustein `zustaendigkeiten` mit Eigenschaft `subject` (Software, Laufwerk oder Team): Rolle, Partner, Kontakt und Person, bei Teams die Besitzer aus Entra, Hinweise des Eintrags. Verweise und Baustein sehen nur `Bestand.*` und `Software.*`, alle anderen „Kein Zugriff“. Rückverweise zählen auch den Live-Baustein (Laufwerk, Team und Software); im Blatt eines Laufwerks oder Teams „In der Dokumentation“.
- **Sicherheit:** Nachprüfung mit unabhängigem Prüfer (docs/security/asvs-l2.md, P114–P117): Rückverweise über den Live-Baustein nur mit IT-Rolle, Kennungen von Verweisen nur als ASCII-Ziffern ohne führende Null (alle Verweisarten), strenge Prüfung von `subject`.

## [0.299.0] – 2026-12-19

### Neu

- **Zuständigkeiten am Ticket (Etappe 3):** Laufwerke und Teams lassen sich mit Tickets verknüpfen (`responsibility_ticket_links`, Migration 0154). `GET /api/responsibilities/tickets/{nr}` liefert verknüpfte Laufwerke und Teams mit Zuständigen und Besitzern, Vorschläge und die Auswahl; `POST …/links`, `DELETE …/links/{id}`, `POST …/dismiss/{id}` („Passt nicht“, `responsibility_ticket_dismissals`). Vorschläge kommen aus Name (ab vier Zeichen, ganzes Wort) und Pfad eingetragener Laufwerke sowie Namen von Teams in Betreff und ursprünglicher Meldung; verknüpft wird nie von selbst. Software bleibt im Abschnitt „Software“ des Tickets. Sehen nur, wer das Ticket sieht und IT-Bestand oder Software lesen darf; verknüpfen, wer das Ticket bearbeiten darf. Audit-Einträge `zustaendigkeiten.ticket_verknuepft`/`ticket_geloest`, keine Benachrichtigung. Im Blatt eines Laufwerks oder Teams die verknüpften Tickets (`GET …/subjects/{id}/tickets`, Tickets aus fremden Bereichen nur als Anzahl).
- **Grenzen:** höchstens 1000 Laufwerke und 1000 Teams in den Zuständigkeiten.
- **Sicherheit:** Nachprüfung mit unabhängigem Prüfer (docs/security/asvs-l2.md, P106–P113): Höchstzahlen, Pfad nur als ganzes Stück mit Trennzeichen, keine Verknüpfung mit Teams, die es nicht mehr gibt, Ticket beim Ändern gesperrt, „Passt nicht“ im Audit-Log, strenge Prüfung der Kennung.

### Behoben

- **Tickets › Anonymisieren:** Wer eine Software an ein Ticket verknüpft hatte, blieb nach dem Anonymisieren als Name stehen. Jetzt wird er geleert, ebenso bei Laufwerken und Teams; die Verknüpfung selbst bleibt.

## [0.298.0] – 2026-12-19

### Neu

- **Zuständigkeiten › Teams (Etappe 2):** Teams aus Microsoft Teams lassen sich eintragen (`POST /api/responsibilities/teams`, Suche `GET …/choices/teams` nur Gruppen mit `resourceProvisioningOptions` „Team“). Die Besitzer liest die Werkbank aus Entra (`/groups/{id}/owners`, nur lesend mit den schon vergebenen Rechten `GroupMember.Read.All`/`Group.Read.All`) und gleicht sie täglich ab (Auftrag `zustaendigkeiten.teams`) sowie mit „Jetzt abgleichen“ (`POST …/subjects/{id}/team/refresh`). Hinweise „kein aktiver Besitzer“, „in Entra nicht mehr vorhanden“, „Abgleich mit Entra fehlgeschlagen“. Weitere Rollen pflegt die IT wie bei Laufwerken (`Bestand.Editor`); „Team austragen“ ändert in Teams nichts. Rollen gelten jetzt auch für Teams (`for_team`, `required_team`). Excel-Export mit Spalte „Besitzer (Entra)“. Migration 0153. In der Testumgebung ohne Verbindung zu Entra liefert `fake_teams.py` erfundene Teams.
- **Sicherheit:** Nachprüfung mit unabhängigem Prüfer (docs/security/asvs-l2.md, P100–P105): Abgleich sperrt das Team und liest Entra vorher (kein 500 bei gleichzeitigen Abgleichen), Zusammenlegen von Rollen nur mit Pflegerecht für alle betroffenen Arten, kurze Fehlertexte ohne Interna von Graph, Anfragen aus der Oberfläche ohne Wiederholungen, Gruppe im Audit-Log, kein Anmeldename der Besitzer gespeichert.

## [0.297.0] – 2026-12-19

### Neu

- **IT-Bestand › Zuständigkeiten (Etappe 1):** Neues Modul `modules/responsibilities`: wer in welcher Rolle für eine Software oder ein Laufwerk zuständig ist. Liste mit Suche, Filter („Software“, „Laufwerke“, „Mit Hinweis“), Sortieren/Gruppieren, angeheftetem Kopf, „Weitere anzeigen“ ab 200 Zeilen, bis zu drei Zuständigen je Zelle mit „+ N weitere“ und Blatt von rechts (`?auswahl=`). Laufwerke werden von Hand eingetragen. Mehrfachaktionen mit Vorschau (Person mit Rolle eintragen, austragen, ersetzen; Laufwerke löschen) und Excel-Export (je Rolle eine Spalte), beides im Audit-Log. Rollen pflegt die IT unter „Rollen“ (`/bestand/zustaendigkeiten/rollen`): gilt für Software/Laufwerke, Pflicht je Art (fehlt sie, zeigt die Liste einen Hinweis), Externe erlaubt, angeboten, Reihenfolge; vergebene Rollen lassen sich nicht löschen, nur zusammenlegen oder nicht mehr anbieten.
- **Rechte:** Sehen darf, wer IT-Bestand oder Software lesen darf; pflegen bei Software „Software verwalten“, bei Laufwerken „IT-Bestand bearbeiten“, Rollen eins von beiden. Niemand wird benachrichtigt.
- **Sicherheit:** Nachprüfung mit unabhängigem Prüfer (docs/security/asvs-l2.md, P89–P99): nur aktive Ansprechpartner von außen, Höchstzahlen und Doppelte auch bei gleichzeitigen Anfragen (Sperren, 409 statt 500), Kennungen in Listen begrenzt, neue gemeinsame Prüfung einzeiliger Texte `plain_line` in `core/validation.py` (Steuer-, Format- und Trennzeichen), IP beim Export im Audit-Log, Platzhalter in der Kontaktsuche maskiert.

### Geändert

- **Software › Ansprechpartner sind Zuständigkeiten:** Die Ansprechpartner einer Software stehen jetzt in `responsibilities` statt `software_contacts`; die Rolle kommt aus der Liste (`role_id`) statt aus freiem Text. Migration 0152 legt die Tabellen an, macht jede Software zu einem Gegenstand und übernimmt die bisherigen Ansprechpartner (je freiem Text eine Rolle, gleiche Namen wie die Vorgaben zusammengeführt, ohne Text „Ansprechpartner“). `software_contacts` bleibt mit ihren Daten stehen, wird nicht mehr geschrieben und fällt in einem späteren Release weg; ihr Fremdschlüssel auf `budget_contacts` entfällt, damit sie das Löschen im IT-Budget nicht sperrt. Ansprechpartner im IT-Budget lassen sich nicht löschen, solange sie in einer Zuständigkeit stehen (auch an Laufwerken).

### Tests

- **E2E: Aufgaben-Test scheiterte beim ersten Versuch:** Der Ausdruck `/^Neue Rückmeldungen? sichten$/` passte nicht auf die Einzahl „Neue Rückmeldung sichten“ (das `?` gilt nur für das „n“). In der CI mit frischer Datenbank gibt es beim ersten Versuch genau eine Rückmeldung; erst die Wiederholung legte eine zweite an. Jetzt `/^Neue Rückmeldung(en)? sichten$/`. Die Änderung aus #455 (`page.bringToFront()` nach der axe-Prüfung) beruhte auf einer falschen Annahme und ist wieder entfernt; eine vorübergehende Diagnose im CI-Log hatte die Ursache gezeigt.

## [0.296.3] – 2026-12-18

### Behoben

- **Rückmeldung verdeckte Knöpfe unten:** Die Meldung nach einer Aktion (z. B. „Die interne Notiz wurde gespeichert.“) lag unten mittig über haftenden Leisten wie der Antwortleiste der Tickets. Wer auf „Antworten“ zeigte, traf die Meldung; sie pausierte bei Hover und blieb stehen. `Feedback.tsx` misst jetzt unten haftende Leisten (`BOTTOM_BARS`: `ticket-composer`, `form-actions`, `selection-bar`, `doku-table-bar`, `[data-leiste-unten]`) und rückt die Meldung darüber, auch beim Scrollen. Ursache des wackeligen E2E-Tests „Tickets: Mail wird Ticket“ (am PC rund 2 von 5 Läufen rot).

## [0.296.2] – 2026-12-18

### Behoben

- **Symbole statt Schriftzeichen:** Die Sortierrichtung in Spaltenköpfen (`SortHeader`) zeigte ▲/▼, die Dienstlisten der Lizenzpakete ✓/✕. Beides jetzt mit Symbolen aus `Icon.tsx` (`pfeil-hoch`, `pfeil-runter`, `haken`, `schliessen`), wie in design.md „Symbole auf Knöpfen“ verlangt. Der Prüftest in `IconButton.test.tsx` erkennt solche Zeichen jetzt auch als Text in Anführungszeichen.

## [0.296.1] – 2026-12-18

### Behoben

- **IT-Bestand › Hardware: Umbruch mitten im Wort:** Bei mittlerer Breite (z. B. 1280 px Fenster) drückte die Tabelle die Spalte „Art“ so schmal, dass „Monitor“ mitten im Wort umbrach. Neuer gemeinsamer Baustein `table-adapt` mit `col-wide` und Unterzeile `when-narrow` (Container-Query 761–1100 px, design.md „Breite Tabellen“): „Art“, „Herkunft“ und „Garantie bis“ stehen dort unter dem Gerät.

## [0.296.0] – 2026-12-18

### Geändert

- **Bausteine besser unterscheidbar:** Nebenknöpfe (`button-secondary`, `button-danger`) mit Rand in `--farbe-rand-kontrast` (3,1:1 statt 1,6:1), Seitengrund und Ränder kräftiger (`--farbe-grund` `#edf0f4`, `--farbe-rand` `#d3d8e0`, dunkel `#0b0e14`/`#353e4f`), Hover-Zeile und Auswahl deutlicher, gewählte Zeile mit Balken links (`--farbe-auswahl-balken`), Hinweise (`hint-box`) mit Streifen links und Symbol je Art, gesperrte Felder gestrichelt, Linie unter der Kopfzeile, Zeilenkopf in Listen mit der Fläche der Zeile. Themes Petrol, Graphit und Aubergine entsprechend nachgezogen; das Branding färbt die Auswahl so weit ein, dass sie sich abhebt, und misst gegen den neuen Grund. Mindestwerte in `styles-kontrast.test.ts`, `farbthemes.test.ts` und `branding.test.ts`; design.md „Unterscheidbarkeit“, WCAG-Nachweis.

## [0.295.1] – 2026-12-17

### Geändert

- **IT-Budget: Spalten für Bewilligen und Festschreiben entfernt:** Migration `0151` entfernt `budget_frames.approved_at`/`approved_by` und `budget_plan_values.frozen_cents`/`frozen_kind` samt Prüfregeln. Seit 0.294.0 werden sie nicht mehr genutzt. Rahmen und abweichend geplante Beträge bleiben unverändert; der Rückweg legt die Spalten leer wieder an. Damit wird auch nicht mehr gespeichert, wer einen Plan festgeschrieben hat (`docs/datenschutz.md`). Zurück auf ein älteres Image geht erst nach `alembic downgrade 0150` mit diesem Image, weil ältere Images Revision 0151 nicht kennen.

### Behoben

- **Handbuch und Spec zur Jahresplanung:** Der Satz „Ist der Plan festgeschrieben, gilt er unverändert.“ im Handbuch (Plan) und die Beschreibung des Festschreibens in `docs/spec.md` passten nicht mehr zum festen Rahmen seit 0.294.0.

## [0.295.0] – 2026-12-17

### Geändert

- **NetBird: Ablauf der Anmeldung nicht mehr in der Glocke:** Neuer Schalter „Ablauf der Anmeldung von Peers melden“ unter Verwaltung › NetBird › Überwachung (`watch.login_expiry`, Vorgabe aus). Aus heißt: Der Hinweis „Anmeldung läuft ab“ und „nicht gesehen“ bei Peers mit abgelaufener Anmeldung erzeugen keine Benachrichtigung (Glocke, Mail, Push; `notifications._silenced`), bleiben aber in Übersicht, Peer-Liste und Detail. Die Änderung steht im Audit-Eintrag der Überwachung (`ablauf_melden`). Keine Migration; der Schalter liegt in den gespeicherten Einstellungen.

## [0.294.0] – 2026-12-17

### Geändert

- **IT-Budget: fester Rahmen statt Bewilligung:** Der Rahmen ist ein fester Betrag, der weiter gilt, bis für ein späteres Jahr ein anderer eingetragen ist (`effective_frame` in `modules/budget/api.py`; Übersicht, Statistik und Jahresplanung nutzen ihn). Die Einstellungen zeigen für Jahre ohne eigenen Eintrag „wie …“ und nach einer Änderung, wann, von wem und welcher Betrag vorher galt (`previous_cents` aus dem Audit-Log).
- **Kein Bewilligen und Festschreiben mehr:** Schrittleiste, „Rahmen bewilligt: Plan festschreiben“ und „Festschreiben aufheben“ entfallen samt Schnittstellen `annual-plan/{jahr}/freeze` und `…/unfreeze`. Der Plan rechnet sich immer aus Verträgen und Posten; Rahmen und Posten lassen sich jederzeit ändern. Die Spalten `approved_at`, `approved_by`, `frozen_cents` und `frozen_kind` bleiben vorerst ungenutzt stehen (kein Datenverlust).
- **Überschreitung sachlich:** Statt „Der Rahmen reicht nicht: kürze den Plan oder beantrage mehr“ steht beim Puffer, um wie viel mehr geplant ist als im Rahmen.

## [0.293.1] – 2026-12-17

### Behoben

- **Vorschau bei Mehrfachänderungen:** In der Tabelle „vorher / nachher“ des Bestätigungsdialogs brachen Spaltenköpfe und kurze Werte mitten im Wort um („vorhe r“). Die Spalten werden jetzt so breit wie ihr längstes Wort; nur Wörter, die allein nicht passen, brechen noch.

### Tests

- **Seitenzustand bei Fehlern im CI-Log:** Neuer Reporter `e2e/reporters/fehlerkontext.ts` (nur mit `CI`): Schlägt ein E2E-Test fehl, steht der Fehler mit Verlauf und dem Barrierefreiheitsbaum der Seite im Log. Die Berichte der CI lassen sich aus der Arbeitsumgebung nicht herunterladen; so lassen sich die gelegentlich roten Tests „Aufgaben“ und „Tickets: Mail wird Ticket“ beim nächsten Mal klären.

## [0.293.0] – 2026-12-16

### Geändert

- **Verwaltung: Sprungliste und ungespeicherte Änderungen:** Die Sammelseiten Allgemein, Mail & Teams, Verbindungen und Datensicherung zeigen oben „Auf dieser Seite“ mit einem Sprung je Kasten und seinem Stand aus dem Kopf des Kastens (`components/SectionIndex.tsx`). Eingaben in einem Formular mit Speichern-Knopf merkt `components/useDirtyForms.ts`, bis es abgesendet ist: In der Liste steht „nicht gespeichert“, und vor dem Verlassen fragt die Seite nach (`useLeaveGuard`).

### Dokumentation

- `docs/usability-iso9241.md`: Expertenprüfung vom 16.12.2026 eingetragen (Stand je Prinzip, Funde U1–U12 mit Stand) und ein Vorschlag für den ersten Nutzertest mit drei Rollen, drei Aufgaben je Rolle und SUS-Fragebogen.

## [0.292.0] – 2026-12-16

### Geändert

- **Benachrichtigungen übersichtlicher:** „Schnell einstellen“ setzt alle Arten mit Rückfrage auf eine Vorlage (Nur Glocke, Glocke und Push, Glocke und Mail, Alle Wege; nur Wege, die es gibt) – `applyPreset` und `NOTIFICATION_PRESETS` in `notifications.ts`. Am PC sind die Bereiche anfangs zugeklappt und zeigen ihren Stand („Glocke 3 von 4 · Push 2“, `areaSummary`). Der Einleitungstext ist auf zwei Sätze gekürzt, die Einzelheiten stehen im Handbuch.

## [0.291.0] – 2026-12-16

### Geändert

- **Ansicht am Handy:** `SortGroupFields` zeigt am Handy statt der Felder „Gruppieren“ und „Sortieren“ einen Knopf „Ansicht“ mit der aktuellen Wahl; er öffnet beide als Blatt von unten (`FilterSheet`, jetzt exportiert). Die Liste beginnt damit deutlich weiter oben. Neues Symbol `sortieren`, E2E-Helfer `chooseView`, Regel in `docs/design.md`, Abschnitt „Sortieren und Gruppieren“.

## [0.290.0] – 2026-12-16

### Geändert

Funde der Usability-Prüfung, zweiter Teil (Orientierung):

- **Gleichnamige Seiten unterscheidbar:** In „Angeheftet“ und „Zuletzt besucht“ steht unter einer Seite die Gruppe, wenn der Bereich zwei Seiten mit demselben Namen hat (z. B. „Übersicht“ unter Konfiguration und unter Lizenzverwaltung); `entryQualifier` in `components/nav/menuGroups.ts`. Symbole im Menü schrumpfen bei langen Namen nicht mehr.
- **M365-Menü kürzer:** Abgleich Personalliste, Zusammenführung prüfen und Einstellungen der Lizenzverwaltung stehen in der eingeklappten Gruppe „Lizenzen verwalten“ (wie „Verwaltung“ im IT-Bestand); „Abgleich“ heißt „Abgleich mit Entra“.
- **Startseite ohne Doppeltes:** „Nichts offen“ und „Keine“ statt „0 Bereiche“ und „0 keine“; „Was ist passiert?“ nur noch im Kasten „Seit deinem letzten Besuch“ (statt zusätzlich oben rechts und als „Alles ansehen“); die IT-Tools stehen nicht mehr unter „Bereiche im Blick“.

## [0.289.2] – 2026-12-16

### Behoben

Funde der Usability-Prüfung, erster Teil:

- **Audit-Log lesbar:** Die Spalten Person, Modul und Aktion wurden von langen Details zusammengedrückt, Namen brachen Buchstabe für Buchstabe um. Details stehen jetzt lesbar („admin: ja; rollen: A, B“) und klappen ab 120 Zeichen auf, Aktionen brechen nur am Punkt um, bei mittlerer Breite rücken Modul, Ergebnis und Herkunft unter die Aktion. Filter wirken sofort (kein Knopf „Anzeigen“ mehr), alle Module stehen zur Wahl und mit Namen statt Kürzel; das Modul-Label heißt „Verwaltung“.
- **Startseite ehrlich:** „Alles geprüft“ bei der M365-Konfiguration nur noch nach einem Abruf; sonst „Nicht eingerichtet“ bzw. „Noch kein Abruf“ ohne grüne Farbe.
- **M365-Übersicht:** Der Hinweis „Abruf noch nicht eingerichtet“ führt Admins zu Verwaltung › Verbindungen.
- **Leere Listen mit nächstem Schritt:** Neuer Baustein `components/EmptyList.tsx`: mit Filter „Keine … für diese Auswahl“ und „Filter aufheben“, ohne Filter „Noch keine …“ bzw. „Keine offenen …“. Eingesetzt in Audit-Log, Hardware, Arbeitsplätze, Tickets und M365-Änderungen; Regel in `docs/design.md`, Abschnitt „Leere Listen“.
- **Filterleiste:** Sortieren und Gruppieren stehen in allen Listen gleich neben der Suche, vor weiteren Filtern und „Filter aufheben“ (vorher rutschten sie z. B. bei Hardware in eine zweite Zeile).
- **App hinter Dialogen inert:** Solange ein Dialog im Body offen ist (z. B. eine Bestätigung), ist die App dahinter `inert` (`components/nav/useModal.ts`): nicht bedienbar und für Screenreader verdeckt. Vorher meldete axe Knöpfe am Rand des Dialogs als „teilweise verdeckt“.
- **Eigene Regeln eingehalten:** Konto › Benachrichtigungen hat einen Zurück-Link statt einer Brotkrume (Test in `components/BackLink.test.tsx` erweitert), die Suche der IT-Tools nutzt das gemeinsame Suchfeld.

## [0.289.1] – 2026-12-16

### Behoben

- **Seitenlänge mit Diagrammen:** Die nur für Screenreader gedachten Datentabellen unter den Diagrammen (M365-Übersicht „Änderungen pro Tag“, Störungen je Monat beim Tenant) waren trotz `visually-hidden` so hoch wie ihre Zeilen und verlängerten die Seite. Beim Scrollen endete das Menü dann über einer leeren Fläche. Die Tabellen stecken jetzt in einem versteckten Kasten; ein Test in `components/IconButton.test.tsx` verhindert `visually-hidden` direkt an einer Tabelle.

## [0.289.0] – 2026-12-16

### Geändert

- **Spaltenbreiten zurücksetzen:** Der Knopf steht in allen breiten Listen in der Zeile mit der Trefferzahl bei den Knöpfen der Liste, nicht mehr allein über der Tabelle (Budgetposten, Rechnungen, Hardware, Arbeitsplätze, Stellen im IT-Bestand und in der Lizenzverwaltung, Abweichungen, FortiGate-Policies und -Objekte, Tickets). Knöpfe der Liste rücken bei wenig Platz rechtsbündig in die nächste Zeile. E2E-Test für Ziehen und Zurücksetzen.

### Barrierefreiheit

- **Fokusrahmen:** Eigene Farbe `--farbe-fokus`; im hellen Thema dunkles Orange (mind. 4,6:1 gegen Fläche, Seitengrund und Auswahl statt etwa 2:1), in Kopfleiste, Anmeldeseite und dunklem Thema weiter helles Orange (WCAG 1.4.11).

## [0.288.0] – 2026-12-16

### Geändert

- **Knöpfe statt Textlinks:** Aktionen sehen nicht mehr wie unterstrichene Links aus. Neue Variante „leiser Knopf“ (`button-ghost`, dicht `button-dense`) für Ansicht und Auswahl (Spaltenbreiten zurücksetzen, mehr oder weniger zeigen, alle wählen, Excel im Bestätigungsdialog); Aktionen mit Wirkung als Nebenaktion, Entfernen, Löschen und Abmelden als Nebenaktion in Rot. `button-link` bleibt nur für Titel von Listenzeilen (`link-title`), ein Test in `components/IconButton.test.tsx` hält das fest. Regel in `docs/design.md` und `CLAUDE.md`.

## [0.287.0] – 2026-12-16

### Neu

- **IT-Budget, Jahresplanung:** Neue Seite `/budget/jahresplanung` mit Plan je Budgetposten (Fixkosten und geplant zusätzlich), Rahmen, Puffer für Ungeplantes und Hinweis auf nicht berechenbare Posten. Fixkosten mit Vertrag rechnen sich aus den Zahlungen des Vertrags im Geschäftsjahr nach Anteilen, alles andere aus dem Betrag am Posten (`planning.plan_lines`). Budgetverwalter planen je Posten abweichend mit Pflichtgrund und schreiben den Plan mit der Bewilligung des Rahmens fest (`GET /api/budget/annual-plan[/{jahr}]`, `PUT`/`DELETE /api/budget/annual-plan/{jahr}/items/{id}`, `POST …/freeze`, `POST …/unfreeze`, Excel-Export `GET …/export`). Tabelle `budget_plan_values`, `approved_at`/`approved_by` an `budget_frames` (Migration 0150). Audit-Einträge `budget.plan_abweichend`, `budget.plan_berechnung`, `budget.plan_festgeschrieben`, `budget.plan_festschreiben_aufgehoben`, `budget.planung_exportiert`. Info-Symbol `budget.berechnet`.

### Geändert

- **IT-Budget, Plan:** Übersicht, Konten, Statistik, Jahresvergleich, Tags und Mehrjahresübersicht nehmen den Plan aus der Jahresplanung (`plan.PlanBook`): festgeschrieben, sonst berechnet oder abweichend geplant. Bei Fixkosten mit Vertrag ergibt sich der Plan damit aus den Vertragszahlungen statt aus dem Betrag am Posten.
- **IT-Budget, Rahmen:** Bei festgeschriebenem Plan lassen sich Rahmen und Budgetposten mit festem Plan nicht mehr ändern bzw. löschen (409).

### Sicherheit

- **Eingabefehler (422):** Antworten nennen nur Art, Ort und Meldung, nicht mehr die abgelehnte Eingabe; Texte mit einzelnen Ersatzzeichen führen nicht mehr zu 500 (`core/validation.py`). Obergrenze für Kennungen von Budgetposten. Grund und Notiz am Rahmen ohne unsichtbare oder steuernde Zeichen.

## [0.286.0] – 2026-12-16

### Neu

- **IT-Budget, Planung und Ist:** Übersicht und Statistik (Reiter „Jahr“) zeigen Rahmen, Geplant, Erwartet bis Jahresende und Spielraum, einen Balken über den Rahmen und je Planart Plan, Ist, Erwartet, Abweichung und Zahl der Posten, dazu den Puffer für Ungeplantes und die zuletzt ungeplant dazugekommenen Posten (`plan` in `GET /api/budget/overview` und `GET /api/budget/statistics/summary`, `statistics.plan_status`). Komponente `PlanStatusPanel`. Info-Symbole `budget.erwartet`, `budget.puffer`, `budget.spielraum`.
- **IT-Budget, Budgetposten:** Filter Planart aus der Adresse (`?planart=`). Planart je Geschäftsjahr: Wer weiterläuft, zählt ab dem zweiten Jahr zu den Fixkosten (`plan.plan_type_in`, `plan_type` an den Zeilen der Übersicht).

### Geändert

- **Kopfzeile, Barrierefreiheit:** Aufgaben und Glocke nennen ab 100 Einträgen im zugänglichen Namen dieselbe Zahl wie sichtbar („99+“, WCAG 2.5.3).
- **IT-Budget, Geplant:** Ungeplante Posten haben keinen Plan (`plan.plan_in`); Geplant in Übersicht, Konten, Budgetposten, Statistik, Jahresvergleich und Tags zählt nur Fixkosten und geplant zusätzlich. Die Mehrjahresübersicht bleibt bei den erwarteten Kosten aller Posten. Die Kennzahlen oben in der Übersicht weichen „Planung und Ist“; Ist, Hochrechnung und Status der Posten stehen als Zeile darunter.

### Behoben

- **IT-Budget, Budgetposten am Handy:** Die Statusspalte bricht um; mit Beleg und Betrag wurde die Liste sonst breiter als der Bildschirm.

## [0.285.0] – 2026-12-16

### Neu

- **IT-Budget, Anteile am Vertrag:** Hat ein Vertrag mehrere Budgetposten, verteilen sich seine Kosten nach den Beträgen der Posten oder nach eigenen Anteilen in Prozent (`share_bp` an `budget_contract_items`, Migration 0149; `shares` in `POST`/`PUT /api/budget/contracts`, zusammen 100 %, sonst 422). Vertragsmaske mit „Aufteilung der Kosten“, Vertragsansicht mit Anteil je Posten (`share_bp`, `shares_manual`). Info-Symbol `budget.anteil`.

### Geändert

- **IT-Budget, Hochrechnung je Konto:** Vertragszahlungen verteilen sich nach den Anteilen auf die Konten der Posten, die im Jahr laufen, statt ganz auf das Konto mit den meisten Posten (`statistics.contract_split`, `Projection.contract_items` je Posten).

### Sicherheit

- Eigene Anteile bleiben beim Bearbeiten eines Postens mit demselben Vertrag; ändert sich die Zuordnung außerhalb der Vertragsmaske, stellen die Verträge ausdrücklich auf automatisch zurück (Audit). Anzeige der Anteile und Hochrechnung nach derselben Regel je Geschäftsjahr. Nachprüfung mit unabhängigem Prüfer in `docs/security/asvs-l2.md` (P66–P70).

## [0.284.0] – 2026-12-16

### Neu

- **IT-Budget, Planart je Budgetposten:** `fix` (Fixkosten), `geplant` (geplant zusätzlich) oder `ungeplant` (Spalte `plan_type`, Migration 0148). Beim Anlegen schlägt die Werkbank sie vor (`plan.suggest_plan_type`: Vertrag oder mehrjährig → Fixkosten, einmalig in einem künftigen Geschäftsjahr → geplant, sonst ungeplant), Monatsposten aus Verträgen sind Fixkosten; beim Ändern bleibt sie ohne Angabe. Bestehende Posten mit Vertrag oder mehrjähriger Laufzeit werden Fixkosten, alle anderen „geplant“. In der Maske als Auswahl mit Vorschlag und Begründung, in Liste und Ansicht als Kennzeichen, Filter unter „Weitere Filter“, Gruppieren nach Planart, Mehrfachbearbeitung (Feld `plan_type`) und Spalte im Excel-Export. Info-Symbol `budget.planart`.
- **IT-Budget, Rahmen je Geschäftsjahr:** Tabelle `budget_frames`, `GET /api/budget/frames`, `PUT`/`DELETE /api/budget/frames/{jahr}` (nur Budgetverwalter, Audit `budget.rahmen_gesetzt` und `budget.rahmen_entfernt`). Unter Einstellungen › „Rahmen je Geschäftsjahr“ für das Vorjahr, das laufende und die drei nächsten Jahre. Info-Symbol `budget.rahmen`.

### Geändert

- `ChoiceCards` nimmt als Überschrift auch Inhalt mit Info-Symbol.

### Sicherheit

- Einzeilige Texte im IT-Budget weisen auch DEL, C1-Steuerzeichen, Zeilentrenner und Steuerzeichen der Schreibrichtung ab. Das Audit der Mehrfachbearbeitung von Budgetposten nennt den neuen Wert und die geänderten Posten. Nachprüfung mit unabhängigem Prüfer in `docs/security/asvs-l2.md` (P61–P65).

## [0.283.0] – 2026-12-15

### Geändert

- **IT-Budget, Vertragsmaske:** Unter „Budgetposten“ stehen nur noch die zugeordneten und die freien aktiven Posten des Vertragspartners; alle anderen über „Budgetposten suchen“, höchstens 20 auf einmal mit Hinweis auf weitere. Ohne Vertragspartner und ohne Suche steht ein Hinweis statt einer langen Liste.

### Neu

- **IT-Budget, Budgetposten:** Filter „Monatsposten“ unter „Weitere Filter“ (zeigen oder ausblenden). Monatsposten sind Posten eines monatlichen Vertrags, die nur in einem Geschäftsjahr laufen; der Server liefert dafür `monthly` am Posten.

## [0.282.0] – 2026-12-15

### Geändert

- **IT-Budget, Konten nach den Listenregeln:** je Konto für das gewählte Geschäftsjahr Geplant, Ist, Hochrechnung (über dem Plan rot) und Ausschöpfung aus der Übersicht; Suche, Stand als Chips, Trefferzahl, Sortieren (auch über die Spaltenköpfe) und Gruppieren nach Art mit Summen; angehefteter Kopf. Ein Klick auf die Zeile öffnet das Konto als Blatt von rechts (`?auswahl=`) mit Beträgen, „Budgetposten dieses Kontos“ und „Bearbeiten“; der Knopf je Zeile entfällt.
- **IT-Budget, Partner:** „Bearbeiten“ und „Löschen“ je Zeile entfallen; die ganze Zeile führt zur Firma, dort stehen „Bearbeiten“ (mit Stilllegen) und „Löschen“ (nur ohne Bezüge). Der Satz über der Liste sagt das statt „Partner werden nicht gelöscht“.

## [0.281.0] – 2026-12-15

### Neu

- **IT-Budget: Hochrechnung.** Gebucht + Rechnungen „zu prüfen“ + Zahlungen laufender Verträge, die nach heute bis zum Jahresende fällig werden (`statistics.project_year`; Vertragszahlungen beim Konto mit den meisten zugeordneten Posten, Verträge ohne Posten nur in der Summe als laufende Kosten). `GET /api/budget/overview` liefert je Konto `pending_cents`, `contracts_cents`, `projection_cents` und gesamt `pending`, `contracts`, `projection`; `GET /api/budget/statistics/summary` dieselben Summen und je Konto `projection_cents`. Info-Symbol `budget.hochrechnung`.

### Geändert

- **Übersicht:** Kachel „Hochrechnung“ (noch frei bzw. über dem Plan) statt „Verfügbar“; „Budget nach Konten“ mit Geplant, Ist, Hochrechnung und Ausschöpfung, höchste Ausschöpfung zuerst, Konten ohne Beträge zum Einblenden, Verträge ohne Posten als eigene Zeile. „Konto über dem Plan“ richtet sich nach der Hochrechnung.
- **Statistik neu gegliedert:** Reiter „Jahr“ (Weg zum Jahresende mit Hochrechnung, Vergleich als Zeile, Verlauf mit Hochrechnung als gepunktete Fortsetzung, Konten sortiert nach Ausschöpfung mit Hochrechnung, Ausgaben je Monat, größte Rechnungssteller), „Jahresvergleich“ (nur noch Säulen; überlappende Balken und Balken nebeneinander entfallen), „Nach Tags“ (Tags als Kästchen, ab 13 mit Suche; gespeicherte Statistiken als Liste, Löschen als Symbolknopf mit Bestätigung). Die Kacheln Geplant, Ist, Verfügbar, „Höchste Ausschöpfung“ und „Verträge“ entfallen in der Statistik.
- **Ist bei Verträgen** zählt jetzt wie überall gebuchte Rechnungen der zugeordneten Posten im Geschäftsjahr, nicht erst abgeschlossene (entschieden); die Zahl der abgeschlossenen Posten steht weiter daneben.
- **Eine Frist für „bald kündbar“:** 60 Tage auch im Kasten der Übersicht (vorher 120), im Kennzeichen am Vertrag (vorher 120) und in der Statistik (vorher 90). `DEADLINE_WINDOW_DAYS` entfällt, `NOTICE_SOON_DAYS` gilt überall.
- **Ein Begriff:** „Ausschöpfung“ statt „Auslastung“ und „% des Geplanten“.

### Behoben

- Import: Der Hinweis nannte noch die Aufgaben auf der Startseite; sie stehen seit 0.279.0 unter „Meine Aufgaben“ oben rechts.

## [0.280.0] – 2026-12-15

### Neu

- **IT-Budget: Schnellerfassung liegengebliebener Belege.** In den Budgetposten öffnet „Rechnungen erfassen“ für die Auswahl (höchstens 50) die Seite `/budget/rechnungen/erfassen?posten=…&jahr=`. Je Posten entsteht eine eigene Rechnung mit einer Position: Rechnungssteller ist der Partner des Postens, Steuersatz der des Postens, Betrag brutto (vorbelegt mit dem offenen Rest), „schließt ab“ wie beim Erfassen, „Projekt“ und „jährlich“ wie bei der letzten Position des Postens. Einzutragen sind Rechnungsnummer, Datum (auch „für alle“) und gegebenenfalls der Betrag. `POST /api/budget/invoices/batch/preview` (speichert nichts) und `POST /api/budget/invoices/batch` (`Budget.Editor`, `Budget.Manager`) prüfen jede Zeile: Posten vorhanden, Partner vorhanden und aktiver Rechnungssteller, Rechnungsnummer beim Partner noch nicht vergeben und nicht doppelt in der Liste (ohne Groß- und Kleinschreibung). Zeilen mit Problem werden übersprungen und bleiben mit Grund stehen. Der Budgetverwalter bucht sofort. Audit je Rechnung `budget.rechnung_erfasst` (mit `schnellerfassung`) und je Vorgang `budget.rechnungen_schnellerfasst` nur mit Zahlen. Der Vorschlag `GET /api/budget/invoices/suggestion` liefert je Posten zusätzlich `partner_name`.

### Geändert

- **Sammelrechnung:** „Rechnung aus Auswahl“ heißt jetzt „Sammelrechnung“ und öffnet die Rechnungsmaske nur, wenn alle gewählten Posten denselben Partner haben; sonst ein Hinweis auf „Rechnungen erfassen“.

### Behoben

- **Gezogene Spaltenbreiten bei ausgeblendeten Nebenspalten:** War rechts eine Ansicht offen (z. B. ein Budgetposten), fielen Nebenspalten weg, die gemerkten Breiten galten aber weiter für alle Spalten. Die Tabelle füllte dann nur einen Teil der Breite, Kopf und Zeilen endeten mittendrin, und lange Nummern liefen in die Nachbarspalte. `components/ColumnResize.tsx` streckt jetzt die sichtbaren Spalten auf die ganze Breite, merkt die Breiten der ausgeblendeten weiter, verteilt beim Ziehen an die nächste sichtbare Spalte und rechnet neu, sobald sich die Breite der Liste ändert (`ResizeObserver`). Gilt für alle Listen mit ziehbaren Spalten.

## [0.279.0] – 2026-12-15

### Neu

- **Highlights „Was ist neu“** mit drei Folien zu den Aufgaben, für alle Rollen.
- **Aufgaben als Fenster:** „Meine Aufgaben“ in der Kopfzeile öffnet ein Fenster wie die Glocke (Gruppen „Mit Frist“, „Für dich“, „Zum Abarbeiten“, Weg zur Startseite, Esc und Klick daneben schließen). Am Handy öffnet „Aufgaben“ in der Leiste unten ein Blatt. Gemeinsamer Hook `components/usePopover.ts` (auch für die Glocke), Liste `components/TaskList.tsx` (auch für die Startseite).

### Geändert

- **Aufgaben vereinheitlicht** (abgestimmte Tabelle): Bereich wie im Menü plus Unterbereich (`area`), Titel als Verb in Einzahl oder Mehrzahl (`counted`), Gruppen nach festen Regeln, Ziele mit Filter (`?ansicht=…`, neu in Verträgen, Rechnungen, Nachrichtencenter, Rückmeldungen mit `neu` und `antwort`, Einstellungen mit `abweichung`; Dokumentation springt zu den offenen Kommentaren). Zertifikate und Secrets sind eine Aufgabe „Zugangsdaten erneuern“. Der Filter „Kündigung bald“ in den Verträgen nutzt jetzt dieselben 60 Tage wie die Aufgabe (`NOTICE_SOON_DAYS`; die Übersicht bleibt bei 120 Tagen). Software-Aufgabe heißt „Vorschläge aus „…“ umsetzen“. Ein fehlgeschlagener Abruf aus dem Tenant ist keine Aufgabe mehr, nur noch Glocke. Test über alle Quellen (`tests/test_tasks_rules.py`), Regeln in `docs/design.md` („Aufgaben“, „Fenster in der Kopfzeile“).

### Behoben

- Strg- und Mittelklick auf eine Aufgabe im Fenster öffnen wieder ein neues Tab.
- Farbtheme „Kontrast“: Die Zahl an Glocke und Aufgaben erreichte nur 4,44:1 (schwarz auf Orange). Neue Variable `--farbe-auf-akzent`, im Theme „Kontrast“ weiß (hell) bzw. schwarz (dunkel).

## [0.278.0] – 2026-12-15

### Neu

- **Rückmeldungen: Die Person kann antworten.** Unter „Meine Rückmeldungen“ steht bei offenen Rückmeldungen ein Feld „Antworten“ (`POST /api/feedback/{id}/my-replies`: nur die eigene, sonst 404; nur offen, sonst 409 mit Hinweis auf eine neue Rückmeldung; Melden und Antworten zusammen höchstens 10 je Stunde). Antworten tragen `side` (`it`/`person`, Migration 0147). Die Verwaltung sieht „neue Antwort“ in der Liste (`new_answer`), eine Aufgabe „Antwort auf eine Rückmeldung lesen“ und eine Glocke `rueckmeldung.antwort_person` nur mit Nummer. Der Stand bleibt unverändert; Audit `rueckmeldung.antwort_person` ohne Inhalt.

### Intern

- `styles.css`: `.facts` war zweimal mit unterschiedlichen Werten festgelegt; jetzt eine Festlegung mit genau den Werten, die vorher galten (berechnete Stile vorher und nachher verglichen, keine sichtbare Änderung).

## [0.277.0] – 2026-12-15

### Geändert

- **IT-Bestand: Reiter „Technik“ kompakter** – Garantie, Angaben aus NinjaOne und PSREF stehen als dichte Liste (`facts-dense`, Name und Wert nebeneinander, Spalten nach Platz). Was schon im Kopf der Seite steht oder doppelt wäre, fällt am Gerät weg (Seriennummer, Hersteller und Modell, Bezeichnung im Bestand, Zuletzt in NinjaOne, Typ laut NinjaOne, wenn er der Geräterolle entspricht); in Vorgängen bleibt alles. Garantie: Kennzeichen, Enddatum und Abfrage im Kopf, Garantien als Zeilen (abgelaufene leise), Produkt laut Lenovo unter „Details zur Abfrage“. PSREF ist nicht mehr eingeklappt, mit Modellname, Link und Abruf in seiner Kopfzeile. Neue gemeinsame Klassen `facts-dense`, `panel-head-actions`, `tech-part`, `inline-details`.

### Tests

- E2E für den Reiter „Technik“ (Garantie und PSREF ohne NinjaOne, alle Profile), Unit-Tests für die Anzeige und das Weglassen doppelter Angaben.

## [0.276.2] – 2026-12-14

### Tests

- E2E „Datensicherung: jetzt sichern“: Testzeit auf 90 Sekunden, passend zu den erlaubten 60 Sekunden für die Sicherung (vorher brach der Test schon nach 30 Sekunden ab).

### Behoben

- **IT-Bestand: Maschinentyp-Modell für Monitore aus der Kurzform** – Lenovo nennt in der Produkt-ID nach dem Maschinentyp oft nur den Modellteil (`…/1A2B/C3D4EF/<Seriennummer>`). Beides zusammen ergibt jetzt das Maschinentyp-Modell für PSREF, aber nur, wenn die eigene Seriennummer am Ende steht (eine kurze Seriennummer zählt nie als Modellteil). Ausgewertet werden nur ASCII-Zeichen und die gespeicherten 200 Zeichen.

### Sicherheit

- **IT-Bestand: PSREF-Abruf auf Klick begrenzt** (`POST /api/inventory/hardware/{id}/psref`): höchstens einmal je Minute und Maschinentyp-Modell (auch für andere Geräte und gleich lautende Modelle, auch nach Fehlern) und höchstens zehnmal je Person und Minute, sonst 429 mit Hinweis und `Retry-After`. Gezählt wird erst, wenn wirklich abgefragt wird (ein 409 ohne Maschinentyp zählt nicht). Zähler im Speicher wie beim Lenovo-Abruf. Behebt P40 aus dem Sicherheitsnachweis.

### Abhängigkeiten

- Frontend: tiptap 3.35.0 → 3.35.2 (`@tiptap/y-tiptap` 3.3.2), `zxing-wasm` 3.1.8, vite 8.4.1, vitest 5.1.2, `@vitejs/plugin-react` 6.3.1, eslint 10.16.0, globals 17.15.0, prettier 3.10.2, `@types/node` 26.6.11, `@types/react` 19.3.3.
- E2E: `@playwright/test` 1.65.2, `@axe-core/playwright` 4.14.1, `@types/node` 26.6.11.
- Backend: httpx 0.29.0, uvicorn 0.56.0.
- CI: `github/codeql-action` v4.39.5.
- Fasst die Dependabot-PRs #416, #392, #380, #379 und #377 zusammen; Nachweis in `docs/security/asvs-l2.md`.

## [0.276.1] – 2026-12-14

### Behoben

- **IT-Bestand: Monitore bekommen ihr Maschinentyp-Modell und damit PSREF.** Die Garantieabfrage liefert bei Monitoren nur den Katalogeintrag ohne Modell (z. B. `…/62B0`). Fehlt danach das Maschinentyp-Modell und hat das Modell keins, fragt die Werkbank zusätzlich `GET /v2.5/Product?Serial=…` ab und liest es aus der vollen Produkt-ID. Gespeichert werden das gelieferte Produkt (`product`) und, wenn es nicht klappt, der Grund (`mtm_error`; Migration `0146`); beides steht im Abschnitt „Garantie“.
- Der PSREF-Knopf fragt bei Lenovo-Geräten ohne Maschinentyp-Modell zuerst bei Lenovo nach (wenn der Abruf eingeschaltet ist) und nennt sonst den Grund.

## [0.276.0] – 2026-12-14

### Neu

- **IT-Bestand: Garantie aus der Lenovo Support-API.** Einmal pro Woche je Gerät (Auftrag `bestand.lenovo`, täglich für fällige Geräte, höchstens 500 je Lauf in Paketen zu 50) fragt die Werkbank für aktive Lenovo-Geräte die Garantie bei Lenovo ab; gesendet wird nur die Seriennummer. Gespeichert je Gerät in `inventory_warranties` (Migration `0145`). Mehrdeutige Seriennummern (Code 101) werden mit dem Maschinentyp erneut gefragt.
  - Reiter „Technik“: Abschnitt „Garantie“ mit Hinweis, Garantien, Liefer- und Kaufdatum, Lieferland und „Jetzt bei Lenovo abfragen“ (`POST /api/inventory/hardware/{id}/lenovo`, Audit `bestand.lenovo_abgerufen`).
  - Hardware-Liste: Spalte, Sortierung und Filter „Garantie“ (endet in 90 Tagen, läuft, abgelaufen, keine Daten), auch im Excel-Export.
  - Fehlt das Kaufdatum, übernimmt die Werkbank das von Lenovo (mit Eintrag im Verlauf).
  - Monitore: Das Maschinentyp-Modell aus der Antwort steht am Modell (`psref_mtm`); damit fragt PSREF auch Monitore ab.
  - Verwaltung › Verbindungen › „Lenovo Support-API“: Client-ID verschlüsselt, „Verbindung prüfen“, Stand der Abrufe (`/api/admin/settings/lenovo`).
- `modules/inventory/lenovo.py` in der Liste der sicherheitskritischen Pfade; Berechtigung in `docs/berechtigungen.md`, Datenfluss in `docs/datenschutz.md`.

## [0.275.0] – 2026-12-14

### Neu

- **IT-Budget: Rechnung aus einem Budgetposten.** „Rechnung erfassen“ in der Ansicht eines Postens öffnet die Rechnungsmaske vorbelegt (`/budget/rechnungen?neu=1&posten=ID&jahr=`): Partner des Postens als Rechnungssteller, der Posten als Position mit dem offenen Rest im Geschäftsjahr (erwartet netto minus alle erfassten Positionen, gebucht oder zu prüfen), Steuersatz des Postens, Name als Bezeichnung, „schließt ab“ wie beim Erfassen (aus bei Posten mit Vertrag). Hinweis in der Maske, Warnung bei Rechnungsdatum in einem anderen Geschäftsjahr.
- **Rechnung aus Auswahl** in der Liste der Budgetposten: eine Position je gewähltem Posten (höchstens 50); bei verschiedenen Partnern bleibt der Rechnungssteller leer, mit Hinweis.
- Neuer Endpunkt `GET /api/budget/invoices/suggestion?items=…&year=` (Rolle Bearbeiten oder Verwalten), speichert nichts; Hinweise bei abgeschlossenen, stillgelegten oder nicht laufenden Posten und wenn nichts mehr offen ist.

### Geändert

- Prüfschritt „Sicherheitskritische Pfade“: Ändert ein PR an `package.json`, `package-lock.json`, `pyproject.toml` oder `uv.lock` nur die eigene Version des Projekts, zählt das nicht als sicherheitskritische Änderung. Verglichen wird der gelesene Inhalt am Merge-Base und am PR ohne das Versionsfeld; jede andere Änderung, eine nicht lesbare Datei oder fehlende SHAs zählen weiter. Tests in `backend/tests/test_critical_paths.py`.

## [0.274.1] – 2026-12-14

### Sicherheit

- Header `Cross-Origin-Embedder-Policy: credentialless` (Hinweis aus dem ersten ZAP-Lauf).
- Excel-Import im IT-Budget: XML-Prüfung über den Parser selbst (DOCTYPE, Entitäten, externe Verweise), damit sie auch bei UTF-16 oder einem DOCTYPE hinter langen Kommentaren greift; ohne neue Abhängigkeit.

### Geändert

- Neuer CI-Job „DAST (ZAP, angemeldet)“: passiver Scan mit Test-Login als Admin und mit der Rolle für die IT-Tools, AJAX-Spider durch die Oberfläche, Abmelden ausgenommen; prüft danach, dass die Sitzung noch gilt. Bericht wird nicht hochgeladen.
- Basis-Images (`node`, `python`, `postgres`) und die Scanner Semgrep (1.188.0) und Betterleaks per Digest festgelegt; Dependabot hebt Tag und Digest im Dockerfile und in der Compose-Datei; den Datenbank-Dienst der CI, ZAP, Semgrep und Betterleaks von Hand.
- Neuer CI-Job „DAST (ZAP Baseline)“: passiver Scan der laufenden App ohne Anmeldung, Funde als Anmerkung am Check, Bericht als Artefakt; Regeln mit Stufe in `.zap/rules.tsv`.
- Opengrep geprüft und zurückgestellt (`docs/entscheidungen.md`).

## [0.274.0] – 2026-12-13

### Neu

- **Sicherheitsereignisse: Messwerte und Alarm.**
  - Der Web-Dienst zählt abgewiesene Anfragen (401, 403, 404 der API, 413, 429) je 5 Minuten in `security_counters` (Migration 0144), ohne Adresse und Person.
  - `GET /metrics` im Prometheus-Format für das Monitoring, nur mit `METRICS_TOKEN` (mindestens 32 Zeichen): abgewiesene Anfragen und sicherheitsrelevante Einträge des Audit-Logs der letzten 15 Minuten.
  - Neue Benachrichtigungsart „Sicherheitshinweis“ (`kern.sicherheit`) für Admins, immer auch per Mail und Teams: viele abgelehnte Anmeldungen oder abgewiesene Anfragen, erste Anmeldung mit Admin-Rechten, geänderte Rechte. Schwellen `SECURITY_ALARM_FAILED_LOGINS`, `SECURITY_ALARM_DENIED`.
  - Test, der jede Route unter `/api/` und `/auth/` ohne Anmeldung aufruft (neue Routen automatisch), mit begründeten Ausnahmen.

### Geändert

- **Abgleich mit dem gemeinsamen Standard für eigene Web-Apps.**
  - Schutzbedarf „hoch“ festgelegt (`docs/spec.md` 3.3); neuer Berechtigungsnachweis `docs/berechtigungen.md` für alle Anbindungen.
  - Sicherheitskritische Pfade in `.github/sicherheitskritisch.txt`; der neue CI-Schritt „Sicherheitskritische Pfade“ verlangt bei solchen Änderungen einen Eintrag im Sicherheitsnachweis.
  - Release mit Trivy-Prüfung des fertigen Images, SBOM (CycloneDX) am Release und Herkunftsnachweis des Images.
  - Compose: Grenzen für Speicher und CPU je Dienst (über `.env` anpassbar), Log-Rotation 3 × 10 MB.
  - `.npmrc` mit 7 Tagen Wartezeit und ohne Installationsskripte in `frontend/` und `e2e/`.
  - CI läuft zusätzlich täglich.
  - `CLAUDE.md`: Regeln zu Fragen, Tests, fremden Inhalten, Zugangsdaten, Sicherheitsregeln und Sitzungs-Links; Pflichten für kritische Pfade, Funde und Anbindungen.
  - `docs/datenschutz.md`: Vorschläge für alle offenen Speicherfristen (mit dem DSB abzustimmen); `docs/entscheidungen.md` neu.

## [0.273.0] – 2026-12-11

### Neu

- **Pool der Abteilung an der Stelle.**
  - Pool-Arbeitsplätze mit verantwortlicher Abteilung erscheinen bei allen Stellen genau dieser Abteilung als mögliche Arbeitsplätze: im Reiter Arbeitsplätze als Abschnitt „Pool der Abteilung (N)“ mit Zweck, Ort und Ausstattung, in der Stellenliste als „+ N Pool“.
  - Der Standort der Stelle zeigt die Räume des Pools mit „möglich über den Pool“ und die Plätze als Ring im Grundriss.
  - Am Pool-Arbeitsplatz steht „Wer ihn nutzen kann (N)“ mit den Stellen der Abteilung.
  - Nur Anzeige: Der Pool wird keiner Stelle fest zugeordnet und zählt weiter nicht als frei.

## [0.272.1] – 2026-12-11

### Behoben

- **Doppelte Stellen bei Doppelnamen und mehreren Vornamen.** Ist ein Name im anderen enthalten (mindestens zwei Teile, z. B. „Anna Muster“ und „Anna Maria Muster-Beispiel“), schlägt die Suche das Paar als Vorgang „doppelt“ mit Grund `aehnlich` und beiden Schreibweisen vor. Ähnliche Namen bilden nur Paare, keine Ketten über verschiedene Personen. Zusätze in Klammern („(Extern)“) zählen beim Vergleich nicht.
- **Abgleich mit der Personalliste:** Eine Zeile ohne Konto nimmt auch die Stelle mit Konto und ähnlichem Namen, wenn es genau eine gibt.
- **Suche nach dem Übernehmen des Abgleichs:** Sie lief in 0.272.0 nicht; der Aufruf fehlte. Jetzt läuft sie (`duplicates` im Ergebnis).

## [0.272.0] – 2026-12-11

### Neu

- **Stellenplan: doppelte Stellen finden (Migration 0143).** Neuer Vorgang „Doppelte Stelle“ unter „Zusammenführung prüfen“ (`inventory/duplicates.py`). Erkannt wird dieselbe Person auf mehreren Stellen: gleiches Konto, Konto und Name ohne Konto, zwei Namen ohne Konto (auch vertauscht, mit Komma, Vorsatzwort oder Titel) sowie verschiedene Konten mit gleichem Namen. Die Suche läuft nach jedem Abgleich mit der Personalliste und über `POST /api/stellenplan/reviews/doppelte` („Doppelte Stellen suchen“). Offene und bewusst gelassene Vorgänge entstehen nicht erneut.
- **Abgleich mit der Personalliste: Stellen, die nicht in der Liste stehen.**
  - Die Vorschau zeigt alle Stellen außerhalb der Liste (`extra`): mit Konto, mit Namen ohne Konto und freie. Dazu gehören was daran hängt, warum Löschen nicht geht (`blocker`) und vermutliche Dubletten (`duplicate_of`). Außerdem nennt sie offene Vorgänge (`reviews_open`).
  - Entscheidungen (`extras`):
    - lassen (Vorgabe)
    - Person entfernen
    - löschen, nur ohne Hardware, Arbeitsplatz, Ausgabe und Pakete; sonst 409 und es wird nichts übernommen
    - „nicht in der Liste erwartet“ (`outside_list`)
  - Übernehmen setzt `listed_at` aller Stellen der Liste auf denselben Zeitpunkt.
- **Stand zur Personalliste je Stelle** (`list_status`: gelistet, fehlt, ausserhalb) in IT-Bestand und Lizenzverwaltung.
  - Filter „Personalliste“: `GET /api/inventory/positions?liste=`.
  - Häkchen „Steht absichtlich nicht in der Personalliste“ in beiden Masken.
  - Mehrfachbearbeitung der Lizenzverwaltung mit „Person entfernen“ und „Personalliste“.

### Geändert

- **Abgleich: Namen ohne Reihenfolge.** Stellen mit Namen als Text werden ohne Reihenfolge, Komma, Vorsatzwörter und Titel verglichen („Muster, Max“ = „Max Muster“).
- **Abgleich: keine zweite Stelle mehr.** Bisher legte der Abgleich eine neue Stelle an, wenn eine Zeile ohne passendes Konto zu einer Person gehörte, die mit Konto schon auf einer Stelle sitzt. Jetzt nimmt er diese Stelle.
- **Zusammenführen:** Ein Konto in Entra geht vor einem Namen ohne Konto. Bei zwei Konten bleibt das der bleibenden Stelle, mit Hinweis im Ergebnis. `outside_list` und `listed_at` werden übernommen.

## [0.271.0] – 2026-12-10

### Geändert

- **Doku: Links schöner.** Im Text haben Links eine feine Linie (1 px, mit Abstand zur Schrift, Unterlängen frei, Linkfarbe zu 45 %), darüber wird sie 2 px und voll farbig. Links nach außen (`https://`) tragen einen kleinen Pfeil, Mail-Links (`mailto:`) einen Umschlag, als CSS-Maske; das Zeichen bricht nie allein um und gehört nicht zum Namen des Links.
- **Doku-Übersicht:** Titel in „Für dich“ und „Zuletzt geändert“ halbfett in Linkfarbe ohne Linie; die Linie erscheint beim Darüberfahren und beim Fokus. „Auf dieser Seite“ nutzt beim Darüberfahren dieselbe Linie.

## [0.270.0] – 2026-12-10

### Geändert

- **Doku: Leiste rechts ohne eigenen Scrollbalken.** „Auf dieser Seite“, Kommentare und „Seite und Versionen“ laufen jetzt wie die Ansichten rechts auf anderen Seiten mit der Seite mit und bleiben stehen, sobald ihr Ende sichtbar ist (`stickyPanes.ts`). Die Kästen haben keine feste Höhe und keinen eigenen Scrollbalken mehr; Zuklappen hält die Leiste kurz.

### Behoben

- **Doku, Diagramme: Beschriftungen saßen schief** (z. B. in Zylindern zu weit links). Die CSP blockt das `<style>` im Mess-SVG von Mermaid, gemessen wurde also ohne `text-anchor: middle` und ohne Schrift. Die Werkbank zeichnet jetzt je Darstellung und Diagrammtyp einmal vor und hängt dessen Regeln nur während des Zeichnens über `adoptedStyleSheets` an (CSSOM, von der CSP nicht betroffen). Die CSP bleibt unverändert.
- **Doku, Diagramme: „Code ausblenden“ ging nicht, solange die Schreibmarke im Code stand** (der Knopf war gesperrt). Jetzt blendet er aus und nimmt die Schreibmarke aus dem Block.

## [0.269.0] – 2026-12-10

### Geändert

- **FortiAnalyzer: Gerät über die Seriennummer finden.** Ohne Zuordnung von Hand liest die Werkbank vor der Suche nach „Geändert von“ die Geräte der ADOM. Sie nimmt das Gerät, dessen Seriennummer zur FortiGate passt; bei HA zählen die Seriennummern aller Mitglieder (`ha_peers`). Passt keine oder lässt sich die Liste nicht lesen, bleibt es wie bisher beim Hostnamen. Eine Zuordnung von Hand geht weiter vor.
- **„FortiAnalyzer prüfen“** sucht ebenso und meldet „Über die Seriennummer gefunden“.
- **Verwaltung › FortiGate › „Geräte im FortiAnalyzer“:** Die Auswahl heißt jetzt „Automatisch“. Nach dem Lesen der Geräte zeigt die Tabelle je FortiGate, welches Gerät die Seriennummer findet. Die Einstellungen liefern dafür je Gerät `serials`.
- **Fehler -32002** („None of the device(s) can be found under the adom“) bekommt einen Hinweis auf ADOM und Zuordnung.

## [0.268.0] – 2026-12-09

### Geändert

- **NetBird-Änderungen: Auslöser öfter erkannt.**
  - Neue Mitglieder einer Gruppe werden auch über „Peer hinzugefügt“ (`user.peer.add`, `setupkey.peer.add`) für genau diesen Peer zugeordnet. Das ist der Fall, wenn ein Gerät die Gruppe über die Auto-Gruppen seines Benutzers oder Setup-Keys bekommt.
  - `group.update` zählt jetzt auch für Mitglieder-Änderungen.
  - Ereignisse ohne Namen nennen den Setup-Key (`setup_key_name`) oder „API-Token / Dienstkonto“.
  - Bleibt es bei „unbekannt“, steht der Besitzer der neuen Geräte als Hinweis dabei.
- **Prüfblatt einer Änderung:** neuer Abschnitt „Ereignisse im Zeitraum“ mit allem, was NetBird zwischen den beiden Abrufen zu Objekt und Peers protokolliert hat. Dafür speichert jede Änderung ihren Zeitraum und die betroffenen Peers (`window_from`, `member_ids`, Migration 0142).

## [0.267.0] – 2026-12-09

### Geändert

- **FortiGate-Pfadanalyse erklärt, warum nichts greift.**
  - Je Gerät steht, warum Eingang und Ausgang angenommen werden: verbundenes Netz, Rückweg, vorheriges Gerät, Route mit Herkunft.
  - Ohne passende Policy listet „Warum keine“ alle Policies mit ihren Abweichungen, die mit den wenigsten zuerst. Das schließt Interfaces und Zonen ein, die bisher unsichtbar übersprungen wurden. Adressen ohne feste IP (FQDN, Land, dynamisch) sind als „nicht auswertbar“ markiert.
  - Neues Feld „Erwartete Policy“ (`expect`): Die Analyse sagt je Gerät, ob die Policy passt, woran es hängt oder welche Policy davor greift.
  - Neues Feld „Ausgang am Startgerät“ (`egress`) ersetzt die Route am ersten Gerät, z. B. bei SD-WAN.

## [0.266.0] – 2026-12-09

### Geändert

- **Neuigkeiten:** Die Seite zeigt zuerst die neuesten 10 Versionen, darunter „Weitere anzeigen“ und „Alle anzeigen“ (`ShowMore`).
  - Eine Suche läuft über alle Versionen und markiert die Treffer.
  - Ein Link `#version-X.Y.Z` und noch ungelesene Versionen klappen die Liste bis dorthin auf.
- **Ladezeit:** Die Texte der Neuigkeiten (`release-notes.ts`, rund 240 KB) lädt die Werkbank erst auf der Seite „Neuigkeiten“ nach. Version und Hinweis „neu“ kommen aus `releaseInfo.ts`, die Version aus `package.json` (`__APP_VERSION__`). Das Hauptpaket wird dadurch rund 200 KB kleiner.
- **„Was ist neu“:** Die Folien tragen ihr Datum selbst (`date` in `whats-new.ts`). Ein Test prüft, dass es zur Version in den Neuigkeiten passt.

## [0.265.0] – 2026-12-09

### Neu

- **Farbthemes.** Fünf feste Farbschemata, jeweils hell und dunkel: Werkbank (Standard), Petrol, Graphit, Aubergine und Hoher Kontrast. Sie liegen in `frontend/src/farbthemes.css` (`data-farben`) und ändern nur die Grundfarben; Status-, Bereichs-, Diagramm- und Avatarfarben bleiben gleich.
  - Die eigene Wahl gilt für das Konto: Spalte `users.color_theme` (Migration 0141), gesetzt über `PUT /api/me/color-theme`.
  - Die Verwaltung legt unter Branding den Standard fest und kann die eigene Wahl abschalten (`PUT /api/admin/branding/themes`, Audit-Log).
  - Ausgeliefert wird das über `/api/branding`, damit auch die Anmeldeseite den Standard kennt.
  - Die eigene Akzentfarbe aus dem Branding gilt nur im Theme „Werkbank“.
  - Kontraste werden rechnerisch geprüft (`farbthemes.test.ts`) und in den E2E-Tests mit axe für jedes Theme, hell und dunkel.
- **Auswahlkarten (`ChoiceCards`)** können ein kleines Vorschaubild zeigen.

## [0.264.0] – 2026-12-09

### Neu

- **Konten ohne Stelle (Lizenzverwaltung).** Neue Seite `/m365/lizenzverwaltung/konten`: Konten des Tenants (Mitglieder, keine Gäste), die weder auf einer Stelle noch in einem Kontingent stehen. Einordnen mit Art, Pflichtgrund, zuständiger Person, „Erneut prüfen am“ und „Lizenz gewollt“; Prüfblatt, Mehrfachaktion (Vorschlag übernehmen oder feste Art), Excel-Export, Verlauf. Arten mit Namensmustern für Vorschläge unter Lizenzverwaltung › Einstellungen (`/m365/lizenzverwaltung/einstellungen`), mit acht Vorgaben. Der stündliche Abgleich liest die Konten in `lic_accounts` (Migration 0140, dazu `lic_account_kinds` und `lic_account_events`); beim ersten Lesen gilt alles als Ausgangsstand. Glocke `lizenzen.konto_ohne_stelle` (neues Konto, fällige Prüfung) und Aufgabe „Konten ohne Stelle einordnen“. Lesen: `Lizenzen.Leser`, `Lizenzen.Verwaltung`, `Werkbank.Admin`; einordnen und Arten pflegen: `Lizenzen.Verwaltung` und `Werkbank.Admin`. API `/api/licensing/accounts`.

### Geändert

- **Abgleich:** Eingeordnete Konten mit „Lizenz gewollt“ erzeugen keine Warnung „In einer Paketgruppe ohne Stelle oder Kontingent“ mehr.

## [0.263.0] – 2026-12-09

### Geändert

- **Titel klickbarer Zeilen einheitlich.**
  - In allen `rowLink`-Zeilen ist der Titel (Link oder Knopf in der Kopfzelle bzw. ein direkter Link in der ersten Zelle) halbfett und ohne Unterstrich. Unterstrichen wird er beim Überfahren und beim Tastaturfokus.
  - Die Regel steht zentral in `styles.css` und in `docs/design.md` („Klickbare Zeilen“).

## [0.262.0] – 2026-12-09

### Neu

- **Gemeinsamer Stellenplan (Migration 0139).**
  - IT-Bestand und Lizenzverwaltung teilen sich die Stellen (`inventory_positions` mit `staff_group` und `person_text`). Der Lizenz-Teil `lic_positions` hängt 1:1 daran und entsteht automatisch mit jeder neuen Stelle.
  - `lic_orgs` entfällt, Kontingente hängen an `inventory_departments`.
  - Die Migration verbindet nur Sicheres (manuelle Verknüpfung, gleiche Person). Alles andere wird ein Vorgang `inventory_position_reviews`: gleiche Person, Kostenstelle ohne Abteilung, Kontingente, Verknüpfung.
  - Neue API `/api/stellenplan/reviews` mit Zusammenführen, Abteilung, Umbenennen, Kontingente verschieben, Lassen/Öffnen, Mehrfach und Export. Dazu die Seite „Zusammenführung prüfen“ in beiden Bereichen und eine Aufgabe.
  - Der IT-Bestand blendet Stellen ohne Konto und ohne Arbeitsplatz und Hardware aus (`hidden`).
- **Ein Abgleich mit der Personalliste.**
  - `inventory/staff_import.py` gilt für `Bestand.Editor` und `Lizenzen.Verwaltung` und legt Stellen ohne Konto (Name als Text) und freie Stellen an.
  - Der Lizenz-Import (`licensing/import_api.py`, `reconcile.py`) entfällt. Das Lesen der Datei steht jetzt in `licensing/personnel_file.py`.
- **Highlights an ihrer Version.**
  - `whats-new.ts` führt `HIGHLIGHTS` (neueste zuerst).
  - Die Neuigkeiten zeigen „Highlights ansehen“ im Abschnitt der Version, oben nur beim neuesten Release.
  - Folien für 0.262.0.
  - Neue Regel „Highlights“ in CLAUDE.md.

### Geändert

- Die Lizenzverwaltung filtert und gruppiert nach Abteilung statt nach Organisation und Kostenstelle.
- `GET /api/licensing/quotas` und `/quotas/export` mit `department_id` ersetzen `/orgs/{id}/quotas`.
- `/orgs` und `/inventory-positions` entfallen.
- Löschen prüft die andere Seite: Pakete bzw. Hardware, Arbeitsplätze und Ausgaben.

## [0.261.0] – 2026-12-08

### Neu

- **Lesemodus in IT-Projekten und im Prüfblatt.** `ReadingModeButton` auf den Projekt-Reitern Übersicht und Jour Fixe (endet beim Reiterwechsel) und in `ReviewSheet` (Blatt über die ganze Breite, Inhalt bis 110 Zeichen; endet beim Schließen). Regeln in `docs/design.md` und Spec ergänzt.

## [0.260.0] – 2026-12-08

### Neu

- **Zabbix: Stufe „Pflegen“ je Monitoring-Bereich.** Neue Freigabe `pflegen` (zählt als Lesen, auch bei Benachrichtigungen und „Andere Bereiche einsehen“); `/me` liefert `maintain`. `GET`/`PUT /api/monitoring/zabbix/areas/{id}/scope` (fremd 404, ohne „Pflegen“ 403, PUT mit frischer Anmeldung, „Alle Hostgruppen“ 409), Prüfung „ohne Überschneidung“ wie bei NetBird, jetzt gemeinsam in `modules/monitoring/area_overlap.py`; Audit `zabbix.bereich_umfang_geaendert`. Neue Seite `/monitoring/zabbix/bereich-pflegen` mit Link in der Übersicht; die Seite ist mit NetBird gemeinsam (`AreaScopePage`, Link `AreaScopeLink`). Info-Begriff `monitoring.bereich_pflegen`.

## [0.259.0] – 2026-12-08

### Neu

- **Breite und Lesemodus.** `layoutWidth.ts` (je Browser, `werkbank-breite`, Attribut `data-breite`, erster Stand in `public/theme.js`) mit `WidthSwitch` unter Konto › Darstellung und `menuitemcheckbox` „Breiter“ im Kontomenü; „Breiter“ hebt `.page` auf 1600 px und `.page-wide` auf 1840 px, Fließtext bleibt bei höchstens 90 Zeichen. `components/ReadingMode.tsx` (`data-lesemodus`, Esc, endet beim Verlassen der Seite) auf Doku-Seite (Ansicht), Handbuch-Thema, Neuigkeiten und Ticket; blendet Navigation, Schnellzugriff und Werkzeuge aus (Klasse `no-read`). Neue Symbole `breite` und `lesemodus`. Regel in `CLAUDE.md` und `docs/design.md` („Breite und Lesemodus“).

## [0.258.0] – 2026-12-08

### Neu

- **NetBird: Bereich pflegen mit „Bestätigen“.** `GET`/`PUT /api/monitoring/netbird/areas/{id}/scope` für Personen mit „Bestätigen“ im Bereich (fremd 404, nur Lesen 403, PUT mit frischer Anmeldung). Geprüft wird nur, was neu dazukommt: Gruppen anderer Bereiche, Gruppen-Präfixe, die heute fremde Gruppen treffen oder sich mit fremden Präfixen überschneiden, und Policy-Präfixe mit Überschneidung führen zu 422 mit Grund; Bereiche mit „Alle Gruppen“ zählen nicht und lassen sich so nicht ändern (409). Audit `netbird.bereich_umfang_geaendert`. Neue Seite `/monitoring/netbird/bereich-pflegen` mit Link unter der Bereichsauswahl, Info-Begriff `netbird.bereich_pflegen`.

## [0.257.1] – 2026-12-08

### Behoben

- **ACL-Simulator: Kopf der Matrix.** Die Matrix scrollt im eigenen Kasten; der angeheftete Kopf (`table-sticky`) hielt trotzdem Abstand zur Kopfzeile der Seite (`--kopf-hoehe`) und verdeckte die erste Zeile. In `.acl-matrix-wrap` haftet er jetzt bei `top: 0`.

## [0.257.0] – 2026-12-08

### Neu

- **Rückmeldungen als Aufgabe.** `modules/feedback/tasks.py`: Für `Werkbank.Admin` gibt es die Aufgabe „Neue Rückmeldung(en) sichten“ mit der Zahl der Rückmeldungen im Stand `neu`, Link auf Verwaltung › Rückmeldungen.

## [0.256.0] – 2026-12-08

### Neu

- **Tickets: Übergabenotiz und Benachrichtigung beim Verschieben.** `POST /api/tickets/{nr}/move` nimmt `note` (freiwillig, höchstens 2000 Zeichen) und legt sie als interne Notiz direkt nach dem Eintrag „Verschoben“ an. Neue Spalten `tickets.moved_at` und `moved_by_oid` (Migration `0138`). Neue Benachrichtigungsart `tickets.verschoben`: Ist das Ticket im Ziel frei, geht sie an Bearbeiten und Bereichsverwaltung des Ziels ohne die Person, die verschoben hat, und ersetzt dort `tickets.neu`. Reihum Zugewiesene bekommen weiter `tickets.zugewiesen`.

## [0.255.0] – 2026-12-08

### Neu

- **Tickets: Löschen in den Einstellungen.** `DELETE /api/tickets/settings/areas/{id}/categories/{cid}` und `…/solution-types/{tid}` (Bereichsverwaltung). Hängen Tickets daran, ist `?replacement=` mit einem Eintrag desselben Bereichs Pflicht (sonst 409, fremd oder derselbe 422); je Ticket ein Eintrag im Verlauf, Audit `kategorie_geloescht` bzw. `loesungsart_geloescht`. Die Einstellungen liefern je Kategorie, Lösungsart und Bereich die Zahl der Tickets (`tickets`). `DELETE /api/tickets/settings/areas/{id}?name=` löscht einen Bereich ohne Tickets (nur Ticket-Verwaltung, frische Anmeldung, Name zur Bestätigung; sonst 403/422/409), Audit `bereich_geloescht`; bei Gruppen-Rollen läuft der Gruppenabgleich an. In der Oberfläche „Löschen“ je Zeile mit Ersatz-Auswahl im Bestätigungsdialog und „Bereich löschen“ mit Eintippen des Namens.

## [0.254.1] – 2026-12-08

### Behoben

- **Handbuch: Themen für Ticket-Bereiche öffnen wieder.** Die Seite des Handbuchs und die Suche bekamen nur die App-Rollen, das Menü zusätzlich die Ticket-Rechte je Bereich vom Server. Themen für Ticket-Bearbeitende standen deshalb im Baum, öffneten aber nicht („nicht gefunden“). Jetzt nutzen Seite, Suche und Menü dieselben Rollen; ein Test öffnet jedes Thema aus dem Menü und hält die gleichen Rollen in `Layout.tsx` fest.

## [0.254.0] – 2026-12-08

### Geändert

- **NetBird: Policies über die Bereiche.** Neue Spalte `mon_nb_areas.policy_prefixes` (Migration `0137`). Überwacht wird jede Policy, deren Name auf ein Policy-Präfix eines Bereichs passt (zählt auch bei „Alle Gruppen“) oder die eine Gruppe eines Bereichs nutzt, immer beides. Solche Policies gehören auch für Sicht und Bestätigen zum Bereich; gelöschte über den Namen. In der Pflege der Bereiche steht der Abschnitt „Policies“ mit Vorschau der Treffer; die API liefert `policy_prefixes`, `prefix_policies` und `policies`. Unter Verwaltung › NetBird entfallen die Policy-Präfixe und die Schalter `by_prefix` und `by_group`. Die Migration legt die bisherigen Policy-Präfixe in den Bereich „Überwachte Gruppen“ und legt ihn bei Bedarf ohne Freigaben an. Ohne einen einzigen Bereich gelten gespeicherte Werte weiter (Beispieldaten).
- Gemeinsamer Baustein `PrefixEditor` für Präfixe in den Bereichen (Gruppen, Hostgruppen, Policies); „Hinzufügen“ nennt für Screenreader, wofür.

## [0.253.0] – 2026-12-08

### Neu

- **Neuigkeiten mit Bildern.** `images` je Abschnitt in `release-notes.ts` (Datei, Alternativtext, Beschriftung wie „Vorher“/„Nachher“, Bildunterschrift), WebP in `frontend/src/assets/neuigkeiten` (gebündelt), Anzeige paarweise nebeneinander, groß per Klick (`components/ReleaseImages.tsx`). Aufnahmen aus der Testumgebung mit `e2e/scripts/neuigkeiten-bild.mjs`. Test: Datei vorhanden, höchstens 150 KB, Alternativtext. Regel in CLAUDE.md und `docs/design.md`.

### Geändert

- **Einheitliche Zurück-Links** über `components/BackLink.tsx`: ganz oben über Modul-Label und Überschrift, Pfeil und Ziel, ohne Unterstrich, Fläche bei Hover/Fokus, 44 px Klickfläche, für Screenreader „Zurück: <Ziel>“. Umgestellt: Ticket-Einstellungen (Bereiche verwalten), Software, Hardware, Stellen, Arbeitsplätze, Budget-Partner, M365-Einstellung und -Empfehlung, gekaufte Lizenzen, IT-Tools, Doku (Fehlerseite) sowie alle „Zur Liste“-Links in Liste und Ansicht (Zabbix-Hosts, Posten, Rechnungen, Verträge, Rückgaben, Ausleihen, Ausgaben, Berechtigungen, Rückmeldungen). Test verhindert eigene Rücksprung-Links; Regel in CLAUDE.md und `docs/design.md`.

## [0.252.0] – 2026-12-08

### Neu

- **Berechtigungen: Beschreibung je Stufe.** Jede Stufe aller 14 Bereiche sagt in ein bis zwei Sätzen, was sie darf (`Level.text` in `core/permissions.py`, in `GET /api/admin/permissions` je Stufe als `text`). Unter Personen und Profilen steht unter dem Bereich die Beschreibung der gewählten Stufe, dazu „Stufen im Überblick“ zum Aufklappen. Das Handbuch (Berechtigungen) listet dieselben Texte.

## [0.251.0] – 2026-12-07

### Neu

- **Tickets: „Mails ab“ je Bereich.** Ältere Mails im Posteingang bleiben unberührt (kein Ticket, nicht verschoben, nicht gelöscht); Graph-Abruf mit Filter auf `receivedDateTime`, dazu eine Prüfung in der Werkbank. Beim Anlegen eines Bereichs mit Postfach und beim Wechsel des Postfachs gilt automatisch „jetzt“; bestehende Bereiche bleiben bei „alle“ (Migration `0136`, `ticket_areas.mail_since`). Einstellbar unter E-Mail › Eingang; ältere Oberflächen ohne das Feld ändern den Wert nicht.
- **Tickets: keine Eingangsbestätigung für Mails, die älter als 24 Stunden sind**, mit Eintrag im Ticket.
- **Tickets: „Verbindung prüfen“ mit Zahlen.** Mails im Posteingang und davon vor „Mails ab“ (`InboxCounts`; fehlt die Zahl aus Graph, bleibt sie offen, ohne die Prüfung scheitern zu lassen).

### Geändert

- **Tickets: „Bereiche verwalten“ als Knopf im Seitenkopf** der Einstellungen statt Textlink unter der Bereichsauswahl. Am Handy volle Breite; für die Ticket-Verwaltung auch sichtbar, solange es noch keinen Bereich gibt.

## [0.250.0] – 2026-12-07

### Neu

- **Bereiche: Präfixe für Gruppen (NetBird) und Hostgruppen (Zabbix).** Bis zu 20 Präfixe je Bereich, Groß-/Kleinschreibung egal, auch für später angelegte Gruppen, kombinierbar mit einzeln gewählten; Spalte `prefixes` in `mon_nb_areas` und `mon_zbx_areas` (Migration `0135`). Die Pflege zeigt beim Tippen die heutigen Treffer; die API liefert `prefixes` und `prefix_groups`. Gemeinsame Prüfung in `monitoring/prefixes.py`. „All“ zählt in NetBird nie; Änderungen an gelöschten Gruppen gehören über den Namen zum Bereich.

### Geändert

- **NetBird: überwacht werden die Gruppen der Bereiche.** Gruppen & Policies nutzt die einzeln gewählten Gruppen und Präfixe aller NetBird-Bereiche (`areas.watch_of`); „Alle Gruppen“ macht nichts zusätzlich überwacht. Das Feld „Präfixe für Gruppen“ unter Verwaltung › NetBird entfällt (`/api/admin/settings/netbird/watch` ohne `group_prefixes`), die Präfixe für Policies bleiben. Migration `0135` legt aus den bisherigen Gruppen-Präfixen den Bereich „Überwachte Gruppen“ ohne Freigaben an. Ohne einen einzigen Bereich gelten gespeicherte Präfixe weiter (Beispieldaten). Kennzeichnungen „fremde Gruppe“ und „von Hand“ beziehen sich auf die Gruppen der Bereiche.


### Tests

- E2E `tickets-bereich-assistent`: mehr Zeit (`test.slow()`), weil die Seite „Bereiche verwalten“ nach den übrigen Ticket-Tests viele Bereiche enthält und die axe-Prüfung länger braucht.

## [0.249.0] – 2026-12-07

### Neu

- **Tickets: Assistent „Neuen Bereich anlegen“.** Ersetzt das Formular unter „Bereiche verwalten“: Bereich (Name, Farbe), Postfach mit Suche in Entra (`GET /api/tickets/settings/mailbox-lookup`), Rollen (Bereichsverwaltung, optional Bearbeiten), PowerShell-Befehle für Exchange Online zum Aufnehmen des Postfachs in die Gruppe der Ticket-Postfächer und Prüfbefehl (`POST …/mailbox-script`), Anlegen und „Verbindung prüfen“ (`POST …/areas/{id}/mailbox-check`). Die Werkbank führt die Befehle nicht aus und bekommt keine Rechte in Exchange; Werte im Skript sicher maskiert. Gruppe der Ticket-Postfächer als Einstellung der Ticket-Verwaltung (`…/mailbox-setup`). Beim Wechsel des Postfachs merkt sich der Bereich das alte (Migration `0134`, `mailbox_previous`); „Befehle anzeigen“ unter „Allgemein“ nimmt es aus der Gruppe. Neue gemeinsame Bausteine `ScriptBlock` und `WizardSteps`.

### Tests

- `test_permissions.py`: Audit-Einträge sortiert lesen; der Test war je nach Reihenfolge der Zeilen in Postgres instabil.

## [0.248.1] – 2026-12-07

### Behoben

- **Zabbix: Darstellung.** Auswahl „Bereich“ als Feld der Filterleiste (Hosts, Berichte) bzw. als schlichte Filterzeile (Übersicht, Wartungen, NetBird), Hinweis auf fremde Bereiche darunter (`AreaSelect`, `ForeignAreaNote`). Leere Hinweise und Trefferzahl mit Innenabstand, Kopfzellen von Zeilen in Monitoring-Tabellen ohne grauen Hintergrund (`mon-table`), Spaltenköpfe in `case-table` auf einer Höhe. Pflege der Bereiche: `check-label` hat jetzt überall Abstand und 44 px Tippfläche, Auswahl „Recht“ als `field-control`, Entfernen als schlichter Symbolknopf.

## [0.248.0] – 2026-12-07

### Neu

- **NetBird: NetBird-Bereiche nach Gruppen.** Bereiche fassen Gruppen aus NetBird zusammen (oder alle; „All“ nicht wählbar). Stufen in NetBird jetzt „Je Bereich“ (`NetBird.Reader`) und „System-Admin“ (+ `NetBird.Approver`, neue Rolle `NetBird.Admin`). Freigaben je Bereich an Profile und Personen mit „Lesen“ oder „Bestätigen“ und „Andere Bereiche einsehen“ (nur lesend, Peers nur mit Namen). Übersicht, Peers, Netze & Dienste, Richtlinien, Befunde, Ereignisse und Änderungen filtern serverseitig nach Bereich (Auswahl oben, `?bereich=`); Netze über ihre Routing-Peers, Dienste über ihr Ziel, Richtlinien über Quelle oder Ziel. Server-Komponenten, Setup-Keys, Verlauf, Export und Abruf nur mit Sicht auf alles. Bestätigen und Meldungen zu Änderungen nur mit „Bestätigen“ im Bereich, Hinweise an die Freigaben des Bereichs. Pflege unter IT-Monitoring › NetBird › Bereiche (nur System-Admin, frische Anmeldung, Audit `netbird.bereich_*`), Aufgabe für Gruppen ohne Bereich. Ohne Bereiche gilt das bisherige Verhalten. Migration `0133`: bisherige Rechte werden zum Bereich „Alle Gruppen“. Die Pflegeseite und die Bereichsauswahl teilen sich jetzt Zabbix und NetBird.

## [0.247.0] – 2026-12-07

### Neu

- **IT-Monitoring: Monitoring-Bereiche nach Hostgruppen.** Bereiche fassen Hostgruppen aus Zabbix zusammen (oder alle). Stufen im IT-Monitoring jetzt „Je Bereich“ (`Monitoring.Reader`) und „System-Admin“ (+ neue Rolle `Monitoring.Admin`). Freigaben je Bereich an Profile und Personen mit „Lesen“ oder „Nur Berichte“ und „Andere Bereiche einsehen“ (nur lesend). Übersicht, Hosts, Wartungen und Berichte filtern serverseitig nach Bereich (Auswahl oben, `?bereich=`); Hostdetail außerhalb 404, Wartungen nennen fremde Hosts nur als Zahl. Pflege unter IT-Monitoring › Zabbix › Bereiche (nur System-Admin, frische Anmeldung, Audit `zabbix.bereich_*`), Aufgabe für Hostgruppen ohne Bereich. Benachrichtigung je Bereich ab Schweregrad (`monitoring.zabbix_warnung`, ohne Host- und Problemnamen). Ohne Bereiche gilt das bisherige Verhalten. Migration `0132`: bisherige Rechte werden zum Bereich „Alle Hostgruppen“, `Monitoring.Berichte` wird zu „Nur Berichte“ in diesem Bereich.

## [0.246.0] – 2026-12-07

### Neu

- **IT-Bestand: Tickets an Verleih, Ausgabe und Rückgabe.** Vorgänge lassen sich mit einem oder mehreren Tickets verknüpfen: beim Anlegen (Feld „Ticket“, ohne Eingabe die offenen Tickets der Person) oder später im Detail. Im Ticket zeigt der Kasten „Vorgänge im IT-Bestand“ allen, die das Ticket sehen, Art, Nummer und Stand; mit Bearbeiten im IT-Bestand legst du dort Verleih, Ausgabe oder Rückgabe mit vorbelegtem Ticket und Melder an. Interne Notizen im Ticket beim Verknüpfen, Lösen und wenn der Vorgang fertig ist; danach das Angebot „Als gelöst markieren“ (nie automatisch). Tickets aus fremden Bereichen erscheinen am Vorgang nur mit Nummer. Listen mit Ticketnummer, Filter „mit / ohne Ticket“, Suche nach „T-123“ und Spalte im Export. Nachrichten an die Person nennen das Ticket nicht. Migration `0131`, Audit `bestand.ticket_verknuepft` und `bestand.ticket_geloest`.

## [0.245.1] – 2026-12-07

### Behoben

- **Verwaltung:** Ist die Anmeldung zu alt, erscheint der Hinweis „Erneut anmelden“ jetzt auch, wenn schon das Laden einer Seite scheitert (FortiGate, NetBird, NetBox, NinjaOne) oder ein Export (Berechtigungen), nicht nur beim Speichern. Der Text unterscheidet Laden und Speichern; nach der Anmeldung geht es mit derselben Adresse samt Ansicht zurück. Test-Login kann eine ältere Anmeldung vorgeben (`login_minutes_ago`, nur Testumgebung).

## [0.245.0] – 2026-12-07

### Neu

- **Verwaltung › Berechtigungen: Profile.** Ein Profil legt die Stufe je Bereich fest und wird Personen von Hand zugewiesen; bei mehreren Profilen gilt je Bereich die höchste Stufe. Abweichungen je Person und Bereich (auch niedriger als das Profil, mit optionaler Begründung) gehen den Profilen vor und fallen weg, sobald sie dem Profil gleichen. Bestehende Rechte bleiben als Abweichungen ohne Profil erhalten. Profil ändern mit Vorschau, wer welche Stufe gewinnt oder verliert; beim Löschen bleiben die Stufen als Abweichung. Neue Ansichten „Profile“ (Matrix) und „Wer darf was?“ mit Excel-Export, Bereiche in Abschnitten, Herkunft jeder Stufe in der Farbe des Profils. Aufgabe für Admins, wenn ein neuer Bereich in den Profilen fehlt. Migration `0130`, Audit für alle Änderungen und den Export.

## [0.244.1] – 2026-12-06

### Geändert

- **Doku:** „Auf dieser Seite“ und „Kommentare“ in der Leiste rechts lassen sich einzeln auf- und zuklappen (im Browser gemerkt). Zugeklappt zeigen die Kommentare die Zahl der offenen; ist nur ein Kasten offen, bekommt er die ganze Höhe. Ein Klick auf eine kommentierte Stelle oder „Kommentieren“ klappt die Kommentare auf.

## [0.244.0] – 2026-12-06

### Neu

- **„Was ist neu“:** Nach einem großen Release zeigt die Werkbank nach der Anmeldung einmal ein Fenster mit Folien (Grafik mit Animation, Erläuterung, Link), nur zu Bereichen mit Recht. „Später“ bis zur nächsten Anmeldung (höchstens dreimal); in den Neuigkeiten „Highlights ansehen“. API `/api/whats-new`, Migration `0129`.
- **Release Notes je Person:** Die Verwaltung schaltet unter Berechtigungen Neuigkeiten, Hinweis im Kontomenü und „Was ist neu“ je Person aus und ein (`PUT /api/admin/permissions/{id}/release-notes`, Audit).

### Geändert

- Der Hinweis auf eine neue Version ist eine schwebende Karte unten rechts (Handy unten) mit „Neu laden“, „Was ist neu?“ und „Später“ (4 Stunden); ungesicherte Eingaben fragen vorher.
- Test-Login überspringt „Was ist neu“, außer mit `whats_new: true`.

## [0.243.0] – 2026-12-06

### Geändert

- **Doku: Mermaid-Diagramme** zeigen auch beim Bearbeiten nur die Grafik. Der Code erscheint, solange die Schreibmarke im Block steht; „Code anzeigen/ausblenden“ schaltet ihn je Diagramm um (nur im eigenen Fenster). Handbuch und Spec angepasst.

## [0.242.0] – 2026-12-06

### Neu

- **Doku: „Auf dieser Seite“:** Rechts neben dem Text steht dauerhaft eine Leiste mit allen Überschriften als Links (aktueller Abschnitt hervorgehoben, Sprung mit Fokus), darunter die Kommentare und zugeklappt „Seite und Versionen“. Die Leiste lässt sich ausblenden; schmaler öffnet „Inhalt und Kommentare“ ein Blatt mit beidem.
- **Doku: Baustein „Inhaltsverzeichnis“** (`/inh`): Überschriften bis Ebene 1–3, wahlweise nummeriert, aktualisiert sich selbst und erscheint im Druck. Neuer Baustein `toc` in `content.py`. Handbuch, Info-Symbole und Spec ergänzt.

## [0.241.0] – 2026-12-06

### Neu

- **IT-Bestand › Software (Teil 4 von 4):** Reiter „Nachweise“ (Lizenznachweis, Vertrag & AV, Angebot, Beauftragung, Mail, Kündigung, Sonstiges) mit Vorschau wie im Projekt; neue Einstellung `SOFTWARE_DOCUMENTS_DIR` (Vorgabe `/data/belege/software` im Volume der Belege). „Außer Betrieb nehmen“ mit offenen Punkten, „abgelöst durch“ und Nachweis; Auftrag `software.listen_leeren` leert die Nutzerlisten nach 12 Monaten. Löschen nur ohne Verknüpfungen. Zertifikate und Secrets der Unternehmens-App aus der Tenant-Überwachung (App-ID). Glocke für `Software.Manager`: Kündigungsfrist (90/30/7 Tage), ablaufende Zertifikate, neue Abweichungen. Handbuch, Info-Symbole, Datenschutz und Spec ergänzt.

### Geändert

- Die Nachweis-Ansicht der IT-Projekte ist für weitere Bereiche nutzbar (`EvidenceSource`, `EvidencePanel`).

## [0.240.0] – 2026-12-06

### Neu

- **IT-Bestand › Software (Teil 3 von 4):** Abschnitt „Software“ im Ticket mit Vorschlägen nur aus Name und Stichwörtern, „Passt nicht“ und „Von Hand verknüpfen“ (Paket oder Bestandteil); den Namen sehen alle mit Zugriff auf das Ticket, weitere Angaben nur mit „Software lesen“. Reiter „Tickets & Projekte“ an der Software mit Doku-Rückverweisen. Doku-Verweise auf Software und Bestandteile. Neues schaltbares Projekt-Modul „Software“ (Einführung, Ablösung mit „abgelöst durch“, Änderung) mit Angaben aus dem IT-Bestand und Vorschlägen zum Projektabschluss, die `Software.Manager` übernimmt (auch als Aufgabe). Migration `0128`, Handbuch, Info-Symbole, Datenschutz und Spec ergänzt.

### Geändert

- Ein entfernter Bestandteil, auf den die Doku verweist, bleibt als „entfernt“ erhalten; seine Tickets bleiben beim Paket.

## [0.239.0] – 2026-12-06

### Neu

- **IT-Bestand › Software (Teil 2 von 4):** Reiter „Nutzer & Lizenzen“ mit Nutzerliste je Kontingent (gepflegt in der Werkbank), Entra-Gruppen je Software (Lizenz, SSO, sonstige) mit stündlichem Abgleich (`software.abgleich`) und „Jetzt abgleichen“, Abweichungen als Prüfblatt mit „Bewusst so lassen“ und Grund. In Entra gelöschte Konten fallen nach 30 Tagen heraus, deaktivierte bleiben als Abweichung. Kosten je Abteilung über die Stellen im IT-Bestand mit Excel-Export; Excel-Export der Software-Liste. Handbuch, Info-Symbole, Datenschutz und Spec ergänzt.

## [0.238.0] – 2026-12-06

### Neu

- **IT-Bestand › Software (Teil 1 von 4):** Neuer Bereich für Programme, Dienste und Pakete mit eigenen Rechten „Software lesen“ und „Software verwalten“ (`Software.Reader`, `Software.Manager`). Software mit Status, Hersteller aus der Partnerliste des IT-Budgets, Stichwörtern für Tickets, Verweis auf den Passwort-Tresor und App-ID in Entra; Pakete mit Bestandteilen; Kontingente mit Lizenzmodell, Bezugsart, Menge und Preis je Lizenz (ohne Preis aus dem Vertrag gerechnet); Verknüpfung mit Vertrag, Budgetposten oder „keine Kosten“; Ansprechpartner wie im Projekt, neue landen im IT-Budget. Liste mit Ansichten (Abgleich offen, ohne Budget, Kündigungsfrist in 90 Tagen, Lizenzen fast voll, außer Betrieb), Suche der Werkbank. Verträge, Posten, Partner und Ansprechpartner, die eine Software nutzt, lassen sich im IT-Budget nicht löschen. Migration `0127`, API `/api/software`, Handbuch, Info-Symbole, Datenschutz und Spec ergänzt.

### Geändert

- Die Ansprechpartner-Ansicht der IT-Projekte ist für weitere Bereiche nutzbar (`ContactsSource`).

## [0.237.0] – 2026-12-06

### Neu
- Doku: **Diagramme mit Mermaid** (`doku/mermaid.ts`). Codeblock mit der Sprache „mermaid“, im Baustein-Menü als „Diagramm“; gezeichnet im Browser mit `securityLevel: "strict"` und als Bild eingebunden (CSP unverändert), Mermaid wird nur bei Bedarf geladen. Alle Diagrammarten, Beschreibung aus `accTitle`, Fehlermeldung mit Zeile, beim Lesen „Code anzeigen“, beim Drucken nur das Diagramm, hell und dunkel.
- Abhängigkeit `mermaid` 12.4.1 (MIT). Ausnahme von der 7-Tage-Regel auf Entscheidung des Betreibers (Version vom 01.12.2026).

### Behoben
- Doku: Zeilenumbrüche in Codeblöcken gingen beim Speichern im geprüften Inhalt verloren (Versionen, Suche, Laden ohne Live-Bearbeitung). Sie bleiben jetzt im Codeblock erhalten, außerhalb weiter nicht.

### Geändert
- Handbuch (Doku: Diagramme), Info-Symbol „Diagramm (Mermaid)“, Spezifikation und `docs/security/asvs-l2.md` angepasst.

## [0.236.1] – 2026-12-05

### Sicherheit
- Nachprüfung nach OWASP ASVS 5.0, Stufe 2, mit unabhängigem Prüfer (`docs/security/asvs-l2.md`, „Nachprüfung vom 05.12.2026“).
- Höchstgröße für jeden Anfragekörper (`REQUEST_BODY_MAX_MB`, Standard 8 MB, `core/bodylimit.py`), auch ohne Anmeldung; Datei-Endpunkte melden ihre eigene Grenze an.
- Die Auswahl „Projekt“ am Budgetposten nennt Projekte nur für Mitglieder nicht mehr an Nicht-Mitglieder aus IT-Projekte.
- Mitglieder, ihre Rechte und „nur für Mitglieder“ eines IT-Projekts ändern nur mit frischer Anmeldung.
- Live-Bearbeitung der Doku: Eigenschaften, die es im Editor nicht gibt, bleiben nicht im gemeinsamen Dokument.
- Die Test-Anmeldung ist in Produktion nicht mehr eingebunden.

### Behoben
- Suchfeld: Der Zeitgeber zum Schließen der Treffer wird beim Entfernen des Felds aufgeräumt (wackliger Test der Oberfläche in der CI).

## [0.236.0] – 2026-12-05

### Neu
- ACL-Simulator: **Szenarien speichern** (`acl_scenarios`, `acl_scenario_versions`, Migration 0126; `modules/tools/acl_store.py`, Tools.User, nur die eigene Person, fremde Kennungen 404): Speichern mit Stand (veralteter Stand 409), Speichern unter, Verlauf der letzten 20 Stände, Zurückholen, Löschen; höchstens 100 Szenarien je Person; Prüfung mit `acl_schema`; Audit ohne Inhalte.
- ACL-Simulator: tägliches **Aufräumen** (`acl_szenarien_aufraeumen`, nur mit Verbindung zu Entra): Szenarien gelöschter Konten sofort, deaktivierter Konten nach 30 Tagen.
- Gemeinsame Komponente `components/LeaveGuard.tsx` (`useLeaveGuard`): Rückfrage vor dem Verlassen bei Ungespeichertem, auch bei Zurück und Vor (`router.ts` mit Wächter); Regel in `docs/design.md`.

### Geändert
- ACL-Simulator: „Beispiel laden“ steht jetzt unter „Szenarien“ neben den eigenen Szenarien; Marke „nicht gespeichert“ statt „geändert“.
- Handbuch (ACL-Simulator, Deine Eingaben), Info-Symbole (Gespeicherte Szenarien, Verlauf eines Szenarios), Spezifikation (Tools.User) und Datenschutz angepasst.

## [0.235.1] – 2026-12-05

### Behoben
- Mailadressen (Profil, Ansprechpartner, Partner) brechen nicht mehr um; reicht der Platz nicht, enden sie mit „…“, die ganze Adresse steht im Tooltip (`MailLink`).
- Vitrine: Namen auf den Schildern werden nicht mehr getrennt; sie stehen in einer Zeile und werden bei schmalen Plätzen kleiner (Container-Query je Platz).

## [0.235.0] – 2026-12-05

### Neu
- ACL-Simulator: Reiter **Matrix** (Personen × Ordner, Klick füllt „Prüfen“) mit Excel-Export über `POST /api/tools/acl/matrix.xlsx` (Tools.User, Audit nur mit Plattform und Größe) und Reiter **Hinweise** mit Sprung zur Stelle (`engine/hints.ts`).
- ACL-Simulator: **Vorlagen** am Ordner (nur durchgehen und Unterordner bearbeiten, Schreibschutz am Stichtag, Abteilungsordner nach AGDLP) und **Auf Untergeordnete übertragen** mit Vorher/Nachher, Befehlen und Bestätigung (`transfer.ts`).

### Geändert
- Handbuch (ACL-Simulator), Info-Symbole (Matrix, Hinweise zu Rechten, Vorlage, Auf Untergeordnete übertragen) und Spezifikation angepasst.

## [0.234.0] – 2026-12-05

### Neu
- IT-Tools › Linux und Server: **ACL-Simulator** (`/it-tools/acl-simulator`). Ordner, Dateien, Personen, Gruppen und Rechte nachbauen und für Windows (NTFS und Freigabe) und Linux (POSIX-ACL) berechnen, wer wo was darf, mit Erklärkette und Ergebnis auf der anderen Plattform. Engine als eigenes TypeScript-Modul ohne Abhängigkeiten mit Unit-Tests; Fenster „Eintrag“ mit Vorschau „Wo kommt der Eintrag an?“ und icacls- bzw. setfacl-Befehl; Vererbung an und aus; Beispiel „Ablage mit Schreibschutz“; Export und Import als JSON. Prüfung der Szenarien auch auf dem Server vorbereitet (`modules/tools/acl_schema.py`).
- Tools können in voller Breite stehen (`wide` im Tool-Verzeichnis); neues Symbol „ordner“.

### Geändert
- Handbuch (IT-Tools › ACL-Simulator), Info-Symbole (Gilt für, NP, Maske, Default-ACL, Verweigern, Vererbung, Freigabe) und Spezifikation angepasst.

## [0.233.1] – 2026-12-05

### Behoben
- Mailadressen brechen auf dem Profil, bei Ansprechpartnern im Projekt und bei Partnern im IT-Budget nur noch sinnvoll um; der Teil nach dem @ bleibt zusammen (`components/MailLink.tsx`).
- Schilder in der Vitrine trennen lange Wörter mit Bindestrich statt sie abzuschneiden.

## [0.233.0] – 2026-12-05

### Geändert
- Symbole statt Schriftzeichen auf Knöpfen und Links: Schließen, Entfernen, Suche leeren, Nach oben/unten, Vorige/Nächste, Zur Liste, Auf-/Zuklappen, Hinzufügen und der Vergleich vorher/nachher nutzen jetzt die Liniensymbole aus `components/Icon.tsx` (neu: minus, pfeil-hoch, pfeil-runter, bearbeiten, mehr; `Icon` mit `small`).
- Neue Komponente `components/IconButton.tsx` für Knöpfe nur mit Symbol: Pflicht-Beschriftung als `aria-label` und Tooltip, Varianten zweitrangig, leise, Gefahr, Hauptaktion, ohne Aussehen; 44 px, klein 32 px nur am PC. Klasse `with-icon` für Symbol und Text.
- Designrichtlinie (Abschnitt „Symbole auf Knöpfen“), Arbeitsregeln und Handbuch angepasst; ein Test findet Schriftzeichen als Symbol im Code.
- Repository: versehentlich eingecheckten Verweis `e2e/node_modules` entfernt; `.gitignore` erfasst auch Verweise namens `node_modules`.

## [0.232.0] – 2026-12-05

### Neu
- IT-Projekte: neuer Reiter „Zeitplan“ (Modul `zeitplan`, Recht je Mitglied) mit Phasen, Vorgängen und Meilensteinen auf einer Zeitachse (Wochen, Monate, Quartale), Heute-Linie, Jour-Fixe-Terminen und Abhängigkeitslinien; Kennzahlen Fortschritt (nach Dauer gewichtet), nächster Meilenstein, überfällig und Ende gegen Plan; am Handy als Liste; Bearbeiten im Blatt von rechts (`project_schedule_items`, `GET/POST/PUT/DELETE /api/projects/{id}/schedule…`).
- „Beginnt nach“: Abhängigkeiten werden geprüft und gemeldet, mit Vorschlag zum Verschieben; nichts verschiebt sich von selbst, Kreise werden abgelehnt.
- „Auch unter ‚Aufgaben‘ führen“: verknüpfte Aufgabe mit Fälligkeit = Ende; erledigt ↔ 100 %.
- „Ursprünglichen Plan festhalten“ mit Bestätigung (`POST …/schedule/baseline`): Abweichung je Eintrag und beim Projektende.
- Exporte: Excel (`…/schedule/export.xlsx`), Kalenderdatei .ics mit Meilensteinen oder allen Vorgängen (`…/schedule/export.ics`, ohne Abo) und Druckansicht für PDF (A4 oder A3 quer, Zeitraum, einpassen, Liste als zweite Seite).

### Geändert
- Migration 0125: Spalten für den ursprünglichen Plan an `projects`, neue Tabelle `project_schedule_items`; bestehende Projekte bekommen das Modul Zeitplan eingeschaltet.
- Handbuch (Zeitplan, Zeitplan bearbeiten und exportieren), Info-Symbole, Spezifikation und Datenschutz angepasst.

## [0.231.0] – 2026-12-04

### Neu
- IT-Projekte im Menü: unter „Übersicht“ stehen die sichtbaren Projekte, laufende unter „Laufend“, abgeschlossene eingeklappt unter „Abgeschlossen“; Projekte lassen sich anheften.
- Rechte je Projekt (`projects/access.py`, `project_members`): Mitglieder aus Entra mit Rolle Projektleitung, Mitarbeit oder Lesen und Rechten je Modul (Budget, Jour Fixe, Aufgaben, Nachweise); Sichtbarkeit „nur Mitglieder“ (Vorgabe für neue Projekte, wer anlegt, leitet) oder offen für alle mit Recht auf IT-Projekte. Neue Stufe „Verwalten“ (`Projekte.Admin`) sieht und verwaltet alle Projekte. `GET/PUT /api/projects/{id}/team`, `GET /api/projects/people`.
- Module je Projekt ein- und ausschalten (Budget, Jour Fixe, Aufgaben, Nachweise, Links); ausgeschaltet verschwinden die Reiter, die Daten bleiben.
- Ansprechpartner wie bei den Partnern im IT-Budget: intern Personen aus Entra mit Avatar, extern Ansprechpartner von Partnern aus dem IT-Budget mit Funktion, Zuständigkeiten und Kontaktwegen; neue Partner und Ansprechpartner lassen sich im Projekt anlegen (`project_contacts`, `GET /api/projects/partners`, `POST/PUT/DELETE /api/projects/{id}/contacts`).
- Reiter „Nachweise“: Angebote, Beauftragungen, Mails, Verträge, Abnahmen, Rechnungen als PDF, PNG, JPG, .eml oder .msg (am Inhalt erkannt, bis 20 MB), mit Suche, Filter, Sortieren, Gruppieren und Excel-Export; Vorschau wie bei Ticket-Anhängen (PDF im neuen Tab, Bilder in der Ansicht, Mails als Text, .msg nur Download); bei .eml Titel und Datum vorbelegt (`project_evidence`, `/api/projects/{id}/evidence…`).
- IT-Budget: Partnerseite zeigt „In Projekten verwendet“ (`GET /api/budget/partners/{id}/projects`); Ansprechpartner und Partner, die ein Projekt nutzt, lassen sich nicht löschen (409); Zusammenlegen nimmt Nachweise mit.

### Geändert
- Migration 0124: bestehende Projekte bleiben offen wie bisher; Freitext-Ansprechpartner werden übernommen (intern mit passendem Konto, extern mit Firma als Ansprechpartner des Partners im IT-Budget).
- Suche, Doku-Verweise und Live-Bausteine zeigen nur Projekte, die die Person sieht.
- Handbuch (IT-Projekte: Menü, Ansprechpartner, Nachweise, Mitglieder, Rechte und Module), Info-Symbole, Spezifikation, Datenschutz, ASVS und Entra-Einrichtung angepasst.

## [0.230.0] – 2026-12-04

### Geändert
- „Angeheftet“ und „Zuletzt besucht“ stehen nur noch im Menü (Bereich Start), nicht zusätzlich auf der Startseite. Rechts auf der Startseite bleibt „Bereiche im Blick“; ohne sichtbare Bereiche nimmt „Braucht dich“ die ganze Breite ein.
- Handbuch (Startseite, Anheften) und Spezifikation angepasst.

## [0.229.0] – 2026-12-04

### Neu
- Startseite neu gegliedert: Kopf mit Datum, Begrüßung und Knopf „Was ist passiert?“; darunter ein Überblick mit Bereichen mit Aufgaben, Aufgaben mit Frist, Neuigkeiten seit dem letzten Besuch und (mit Recht) dem Stand der M365-Konfiguration.
- Aufgaben haben eine Gruppe (`TaskItem.group`: `frist`, `dich`, `stapel`; `GET /api/tasks` liefert `group`). „Braucht dich“ zeigt sie in „Mit Frist“, „Für dich“ und „Zum Abarbeiten“, je Aufgabe mit Modul und Anzahl; Info-Symbol `start.braucht_dich`.
- Anmeldeseite neu: links auf dunkler Fläche ein Bild der Werkbank mit pendelndem Ringschlüssel und Hammer (still bei „Bewegung reduzieren“) und Symbole der Bereiche, rechts die Anmeldung. Am Handy steht das Bild als Band über der Anmeldung.
- Nach dem Abmelden leitet der Server auf `/?abgemeldet=1`; die Anmeldeseite zeigt „Du bist abgemeldet“ mit Hinweis auf die weiter bestehende Anmeldung bei Microsoft und „Wieder anmelden“.

### Geändert
- Modul-Kacheln der Startseite werden zu „Bereiche im Blick“ (Zeilen mit Stand); „Seit deinem letzten Besuch“ in zwei Spalten mit Zeitpunkt in der Überschrift, „für dich“ statt „braucht dich“, Link „Alles ansehen“. „Angeheftet“ ohne Einträge nur als schmaler Hinweis.
- Sitzung abgelaufen: Überschrift „Erneut anmelden“ und Hinweis als farbiger Kasten.
- Handbuch (Startseite, Anmelden und abmelden) und Spezifikation angepasst.

## [0.228.0] – 2026-12-04

### Geändert
- Datenbank auf PostgreSQL 18 (`postgres:18-alpine`). Ab 18 hängt das Volume an `/var/lib/postgresql` statt `/var/lib/postgresql/data`; die Compose-Datei nutzt dafür ein neues Volume `db`. **Bestehende Installationen** steigen über eine Sicherung um (vorher sichern, neue Version starten, Sicherung zurückspielen); das alte Volume `db-data` bleibt bis dahin unverändert.
- Werkzeuge der Datensicherung im Image (`pg_dump`, `pg_restore`, `psql`) in Version 18 (`BACKUP_PG_BIN_DIR` Vorgabe `/usr/lib/postgresql/18/bin`); Sicherungen aus Version 16 lassen sich damit weiter zurückspielen.
- CI: Backend-Tests und Docker-Test gegen PostgreSQL 18.

## [0.227.0] – 2026-12-04

### Neu
- IT-Bestand › Verwaltung › Abgleich Personalliste (`/bestand/personalliste`, nur `Bestand.Editor`): Stellen mit der Personalliste abgleichen, nur Personen mit aktivem Konto in Entra (`modules/inventory/staff_import.py`, `POST /api/inventory/staff-import/read|cost-centers|preview|apply`).
  - Schritt „Kostenstellen“: je Kostenstelle passende Abteilung, gemerkte Zuordnung oder neu; Vorschlag „umbenennen“, wenn mindestens zwei und 60 % der gefundenen Personen heute in einer Abteilung sitzen; „Entspricht“ wird gemerkt (`inventory_department_aliases`, Migration 0123).
  - Neue Stellen heißen wie die Beschäftigungsgruppe, sonst wie die Kostenstelle; freie passende Stellen werden zuerst besetzt. Vorhandene Bezeichnungen bleiben (nur Hinweis).
  - Wechsel (Person auf Stelle einer anderen Abteilung) ohne Vorauswahl: anpassen, auf freie Stelle umsetzen, neue Stelle, so lassen; offene Wechsel verhindern das Übernehmen. Geräte bleiben an der alten Stelle (Hinweis mit Zahl).
- Personenabgleich mit der Personalliste (Lizenzverwaltung und IT-Bestand): weitere Merkmale als Vorschläge mit Grund (`reason`): Kurzform des Vornamens, Doppelname, vertauschter Vor- und Nachname, Mailadresse und Anmeldename (`mail` aus Entra), Tippfehler, Anzeigename. Eindeutig bleibt nur ein gleicher Name.
- Gemerkte Zuordnungen (`lic_name_links`, Migration 0122): Eine im Vorgang oder in der Vorschau gewählte Person gilt beim nächsten Abgleich als eindeutig; ansehen und „Vergessen“ auf der ersten Seite beider Abgleiche (`GET/DELETE /api/licensing/name-links`, Lizenz-Verwalter und Bestand-Bearbeiter).

### Geändert
- Abgleich-Seiten: Schritte, Spaltenzuordnung und gemerkte Zuordnungen als gemeinsame Bausteine (`modules/licensing/importParts.tsx`); Auswahlfelder in diesen Tabellen in normaler Feldgröße.

## [0.226.0] – 2026-12-04

### Neu
- Tickets › Meine Erfolge: Glasvitrine (`GlassShowcase`) mit Lichtleiste, zwei Glasböden und sechs Plätzen statt drei (`PUT /api/tickets/erfolge/vitrine` nimmt bis zu sechs Erfolge, `SHOWCASE_MAX`). Jede Auszeichnung steht im gewählten Stil auf einem Sockel mit Schild (Name und Stufe). Ein Klick auf einen Platz zeigt daneben Stufe, was zählt und den Fortschritt; „Nach vorn“ und „Nach hinten“ stellen um, „Aus der Vitrine nehmen“ macht frei, auf einem freien Platz stehen die erreichten Erfolge zum Hineinstellen.
- Profil einer Person: dieselbe Vitrine kompakt, im Stil der Person, die schaut, mit Name und Gesamtstufe im Sockel; leere Plätze bleiben dunkel.

### Behoben
- Ticketverlauf: Das Symbol bei „Weiterleiten“ an einem Eintrag steht mittig neben dem Text (`row-button` mit Symbol).

## [0.225.2] – 2026-12-04

### Behoben
- Budget › Statistik › Verlauf: Der gewählte Monat (auch beim Darüberfahren mit der Maus) legte eine Fläche über die Linien, sodass Ist, Vorjahr und Erwartet in diesem Monat fehlten. Die Linien liegen jetzt darüber (`.stat-lines` mit `z-index`, ohne Mausereignisse).
- Budget › Statistik › Verlauf: „Als Tabelle“ steht nicht mehr mitten in der Legende, sondern wie bei den Konten rechts in der Zeile mit den Werten des Monats.

## [0.225.1] – 2026-12-04

### Geändert
- Farben der Code-Hervorhebung (`--code-*`) stehen wie alle Farben in `:root` und `:root[data-theme="dunkel"]`, nicht mehr am Codeblock.
- Budget-Statistik: feste Höhen und Mindestbreiten als Klassen (`stat-plot-240/220/160`, `stat-columns-440/420`) statt Inline-Styles; berechnete Werte bleiben inline.
- `docs/design.md`: Code-Farben und Regel für Inline-Styles.

## [0.225.0] – 2026-12-04

### Geändert
- Budget › Import-Vorgang: Die Zeilen stehen als Tabelle (Zeile, Rechnungssteller, Bezeichnung, Brutto, Datum, Status, angehefteter Kopf); eine Zeile öffnet als Prüfblatt von rechts (`ReviewSheet`, Auswahl in `?auswahl=`, ↑↓ blättern). „Übernehmen und weiter“, „Überspringen“ und „Löschen“ springen zur nächsten Zeile; „Offene Zeilen prüfen“ startet bei der ersten offenen. Felder der Zeile als `Field`.

## [0.224.0] – 2026-12-04

### Geändert
- Masken nutzen durchgehend `Field` (Beschriftung über dem Feld, Hinweis darunter, Pflicht mit „*“ und `RequiredNote`, `aria-describedby` über das Feld): Einstellungen der Verwaltung (Allgemein/SMTP, Aufbewahrung, KI, Branding, NetBox, NinjaOne, Teams, Zabbix, Datensicherung, Vorlauf der Zertifikate), Ticket-Einstellungen und Ticketseite, Budget und IT-Bestand, M365, Evergreen, IT-Projekte, alle IT-Tools, Doku, Gerätezuordnung, Zabbix und der Filter im Audit-Log.
- Pflichtfelder prüft weiter auch der Browser (`required` bleibt am Element).
- `Field` kann eine zusätzliche Klasse tragen (z. B. `narrow`); „Felder mit * sind Pflicht.“ steht in `form-grid` über allen Spalten.

## [0.223.0] – 2026-12-04

### Geändert
- M365 › Änderungen und Einstellungen: „Geändert von“ mit Avatar; Personen aus dem Entra-Audit-Log bekommen ihre Objekt-ID (`cfg_changes.changed_by_oid`, Migration 0121) und damit den Link zum Profil, Anwendungen bleiben Text („Anwendung: …“).
- Doku › Live-Baustein Tickets: Zuständige mit Avatar und Profil (`who_oid`).
- Kopieren als Symbol (`CopyButton`) auch im IT-Budget („Link kopieren“, „Link zu … kopieren“) und bei der Gerätezuordnung („Request-ID kopieren“); eigener Kopierknopf und `.dev-copy-button` entfallen. `docs/design.md` „Kopieren“ ergänzt (Ausnahme: Codeblöcke der Doku).

## [0.222.0] – 2026-12-04

### Behoben
- Rückmeldung geben und andere Dialoge: Beim Tippen verlor das Feld nach jedem Buchstaben den Fokus. `useModal` startete bei jedem Neuzeichnen neu (neue `onClose`-Funktion) und setzte den Fokus auf das erste Element; jetzt liest es `onClose` über eine Referenz.

### Geändert
- IT-Bestand › Standorte: Die Seite öffnet beim zuletzt besuchten Standort (Etage mit Raum, Stadt, Standort oder Gebäudeabschnitt), gemerkt je Browser; gibt es ihn nicht mehr, die erste Etage.

## [0.221.0] – 2026-12-04

### Geändert
- Sortieren und Gruppieren (`components/SortGroup.tsx`) in weiteren Listen:
  - Tickets: der Server sortiert und gruppiert über alle Treffer (`sort`, `group` an `GET /api/tickets`, Gruppen mit Zahl in `groups`); sortieren nach Geändert, Eingetragen, Nummer, Betreff, Status, Priorität, Frist, Zuständig, Melder; gruppieren nach Status, Priorität, Bereich, Zuständig, Kategorie. „Alle Treffer wählen“ folgt derselben Reihenfolge.
  - Audit-Log: ebenso über den Server (`GET /api/audit`), sortieren nach Zeitpunkt, Person, Modul, Aktion, Ergebnis; gruppieren nach Modul, Person, Ergebnis.
  - Zertifikate und Secrets, M365-Empfehlungen, Rückmeldungen (Verwaltung) und DNS-Abgleich (Vorgabe weiter je Zone) in der Oberfläche.
- `docs/design.md`: schmale Listen neben einem Detail und Ausnahmen ohne Sortieren und Gruppieren (Zeitleisten der Änderungen, Abläufe in Schritten, Rechte-Matrix, „Was ist neu“).

### Behoben
- Suchfeld über Listen (`SearchField`): ohne Treffer zeigt `aria-controls` nicht mehr auf eine Liste, die es nicht gibt, und `aria-expanded` ist dann „false“ (axe: aria-valid-attr-value).

## [0.220.1] – 2026-12-04

### Geändert
- Lange Tabellen behalten beim Scrollen ihre Kopfzeile (`table-sticky` am `table-wrap`): Ticketliste, Audit-Log, Lizenz-Pakete und -Kontingente, Budget-Konten und Importe, NetBird Netze und Ereignisse, FortiGate Internet, M365 Snapshots, Zugangsdaten.

## [0.220.0] – 2026-12-03

### Geändert
- Kopieren als kleines Symbol direkt hinter dem Wert (`components/CopyButton.tsx`): 28 × 28 px, am Handy 44 × 44 px, Name über `aria-label`/`title`; nach dem Klick zwei Sekunden ein Haken mit „Kopiert“, bei einem Fehler ein Warnzeichen mit „Ging nicht“, beides angesagt. Gilt im Prüfblatt (Lizenz-Abgleich, DNS-Abgleich) und in allen IT-Tools (`tools/ui.tsx` nutzt jetzt denselben Baustein). Regeln in `docs/design.md`, Abschnitt „Kopieren“.

## [0.219.1] – 2026-12-03

### Behoben
- Suchfeld mit Vorschlägen (`ComboField`): „Ändern“ steht im gewählten Feld mittig und mit Abstand zum Rand; vorher schob `row-button` den Knopf nach oben.

## [0.219.0] – 2026-12-03

### Geändert
- M365 › Änderungen: eine Änderung öffnet als Prüfblatt von rechts statt im Detailbereich daneben (Auswahl in `?auswahl=`, ↑↓ blättern, Vorher und Nachher nebeneinander). Jede Bewertung bekommt den Bestätigungsdialog, danach springt das Blatt zur nächsten Änderung.

## [0.218.0] – 2026-12-03

### Neu
- DNS-Abgleich mit NetBox: „Bewusst so lassen“ für Abweichungen (nur Werkbank-Admins mit Monitoring-Lesen), mit Pflichtgrund; gilt, bis sich Status oder Werte ändern (Fingerabdruck), gelassene Einträge zählen nicht als Problem und melden sich nicht in der Glocke. Ansicht „Bewusst so gelassen“ mit „Wieder öffnen“. Tabelle `mon_dns_accepted` (Migration 0120), `POST /api/monitoring/dns/accept` und `/dns/reopen`, Audit.

### Geändert
- DNS-Abgleich: jeder Eintrag öffnet als Prüfblatt von rechts (NetBox gegen öffentlich, Name und Werte zum Kopieren, „In NetBox öffnen“, ↑↓ blättern, nach einer Entscheidung weiter zum nächsten).

## [0.217.0] – 2026-12-03

### Geändert
- FortiGate › Befunde: ein Befund öffnet als Prüfblatt von rechts (Auswahl in `?auswahl=`, ↑↓ blättern, nach einer Entscheidung weiter zum nächsten). Die Ausnahme heißt dort „Bewusst so lassen“ (Grund und Frist), aufheben „Wieder öffnen“; der Schalter heißt „Bewusst so gelassene zeigen“.
- `ReviewSheet`: „Bewusst so lassen“ kann weitere Angaben aufnehmen (z. B. die Frist), „von“ auch als `PersonName`.

## [0.216.0] – 2026-12-03

### Geändert
- NetBird › Gruppen & Policies: eine Änderung öffnet als Prüfblatt von rechts statt im Detail daneben (Auswahl in `?auswahl=`, ↑↓ blättern, Vorher/Nachher als Tabelle, nach dem Bestätigen weiter zur nächsten Änderung).

## [0.215.0] – 2026-12-03

### Geändert
- IT-Bestand › Vorgänge: ein Vorgang öffnet als Prüfblatt von rechts statt in der Ansicht daneben (Auswahl in `?auswahl=`, alte Adressen `/bestand/vorgaenge/<id>` werden umgeleitet, ↑↓ blättern, nach einer Entscheidung weiter zum nächsten). Jede Entscheidung bekommt den Bestätigungsdialog.
- `GET /api/inventory/cases/{id}` liefert `options`: die Entscheidungen, die der Server für den Vorgang annimmt; die Oberfläche zeigt nur diese.

## [0.214.0] – 2026-12-03

### Geändert
- Prüfblatt: Einträge, die man prüft und entscheidet, öffnen als einheitliches Blatt von rechts (neuer Baustein `components/ReviewSheet.tsx` mit `useReviewSelection`): Kopf mit Blättern (↑↓), was nicht stimmt, Gegenüberstellung, Betroffene, „Was du tun kannst“, „Bewusst so lassen“ mit Pflichtgrund, Verlauf. Die Auswahl steht in der Adresse (`?auswahl=`), Zurück schließt, nach einer Entscheidung springt das Blatt zum nächsten offenen Eintrag. Zuerst umgestellt: Lizenzverwaltung › Abgleich und › Vorgänge.
- Lizenz-Vorgänge: „So lassen“ bei „Nicht in der Personalliste“ verlangt einen Grund (`POST /api/licensing/cases/{id}/lassen` mit `reason`), der im Ergebnis steht.
- Regel „Prüfen und entscheiden (Prüfblatt)“ in `CLAUDE.md` und Abschnitt in `docs/design.md`.

## [0.213.0] – 2026-12-01

### Hinzugefügt

- M365 › Einstellungen: **Mehrfachaktionen** im Baum (Kästchen vor den Eigenschaften aufgeklappter Objekte, „Angezeigte wählen“, „Alle N Treffer wählen“): Kritikalität setzen oder leeren, Verantwortlich setzen oder leeren, aktuellen Wert als Soll-Wert festschreiben; Vorschau, Verlauf der Angaben je Einstellung, ab 500 im Hintergrund. Excel-Export aller Treffer bzw. der Auswahl. Endpunkte `settings/bulk/preview|apply`, `setting-ids`, `settings/export`.
- M365 › Neuerungen: Mehrfachaktionen **Notiz anfügen** (abgeschlossene werden übersprungen) und **Als gelesen markieren** (neu → bearbeitet).

## [0.212.0] – 2026-12-01

### Geändert

- Lizenzverwaltung › Abgleich: Ein Klick auf eine Abweichung öffnet ein **Blatt von rechts** auf derselben Seite, statt zu „Stellen“, „Kontingente“ oder „Pakete“ zu springen. Im Blatt stehen „Geplant“ und „In Entra“ (Pakete mit Gruppe) nebeneinander, dazu Person mit Anmeldename und die Stelle bzw. das Kontingent. Mit ↑↓ oder „Vorige“/„Nächste“ geht es zur nächsten Abweichung.

### Hinzugefügt

- Abgleich: **Plan an Entra anpassen** mit einem Klick (anderes Paket, Paket aus dem Plan nehmen, Lizenz aus dem Plan nehmen, Gruppen bzw. Zusatzgruppe übernehmen; `POST /api/licensing/deviations/fix`). Für die andere Richtung zeigt das Blatt Gruppen und Anmeldenamen zum Kopieren und einen Link ins Entra Admin Center.
- Abgleich: **Bewusst so lassen** mit Grund (Migration 0119). Die Abweichung fehlt dann in Übersicht, Stellen, Kontingenten, Glocke und Aufgaben, bis sich ihre Einzelheiten ändern; Filter „Bewusst so gelassen“ und „Wieder öffnen“.
- Gemeinsamer Baustein `components/CopyButton.tsx`.

## [0.211.0] – 2026-12-01

### Geändert

- Lizenzverwaltung: Der Import der bisherigen Lizenzliste ist ersetzt durch den **Abgleich mit der Personalliste** (Bezeichnung der Kostenstelle, Vorname, Vorsatzwort, Nachname, Beschäftigungsgruppe). Personen werden über Vorname und Nachname einzeln in Entra gesucht, mit und ohne Vorsatzwort. Eindeutiges wird übernommen (neue Stellen mit dem Paket des Blatts, bestehende Stellen bekommen Kostenstelle, Beschäftigungsgruppe und Bezeichnung, Pakete bleiben), unbesetzte Zeilen werden freie Stellen. Ohne Verbindung zu Entra wird nicht übernommen. Endpunkte `import/preview` und `import/apply` statt `import/check`.

### Hinzugefügt

- Lizenzverwaltung: **Vorgänge** aus dem Abgleich (Migration 0118, `lic_cases`): Person nicht eindeutig, Bezeichnung fehlt (Beschäftigungsgruppe leer, vorläufig die Kostenstelle), nicht in der Personalliste. Je Stelle und Art ein offener Vorgang, ein neuer Abgleich legt nichts doppelt an; Vorgänge schließen sich selbst, wenn das Problem an der Stelle weg ist. Seite „Vorgänge“ mit Detail als Blatt, Entscheidungen, Mehrfachaktion und Excel-Export.

## [0.210.1] – 2026-12-01

### Behoben

- Neues Ticket: Die Suche nach dem Melder folgt jetzt den Regeln für Masken und Suche. Vorschläge aus Entra erscheinen in einem schwebenden Fenster über der Maske (mit Avatar, Name, Mail · Abteilung), ↑↓ wählt, Enter übernimmt, Esc schließt; dazu „Wird gesucht …“, Trefferzahl, „Nichts gefunden“ und eine Meldung, wenn Entra nicht erreichbar ist. Der Name lässt sich weiter frei eintragen; Enter übernimmt nie ungefragt den ersten Vorschlag.
- Personensuche in Entra findet jetzt auch über die Mailadresse (bisher nur Anzeigename und Anmeldename); gilt für alle Personensuchen.

### Geändert

- `ComboField` kann freien Text (`freeText`) und eigene Darstellung der Treffer (`renderItem`).

## [0.210.0] – 2026-12-01

### Hinzugefügt

- IT-Projekte: Die Projektliste lässt sich sortieren (auch über die Spaltenköpfe, z. B. nach offenen Punkten oder Kosten) und nach Status gruppieren; angehefteter Tabellenkopf.
- Doku-Verwaltung: Arbeitsbereiche, Seiten mit eigenen Rechten und Papierkorb mit Suche, Trefferzahl, sortierenden Spaltenköpfen und angeheftetem Kopf; Rechte und Papierkorb lassen sich nach Arbeitsbereich gruppieren.

## [0.209.0] – 2026-12-01

### Hinzugefügt

- IT-Monitoring: FortiGate-Befunde, unbenutzte FortiGate-Objekte, NetBird-Peers und Zabbix-Hosts lassen sich sortieren (auch über die Spaltenüberschriften) und, wo es Gruppen gibt, gruppieren; angehefteter Tabellenkopf und Trefferzahl. NetBird-Änderungen mit angeheftetem Kopf und „N von M“. Neue Hilfen `sortedBy` und `groupedBy` in `components/SortGroup.tsx`.

### Geändert

- „Mehr anzeigen“ heißt bei NetBird jetzt „Weitere N anzeigen“.

## [0.208.0] – 2026-12-01

### Hinzugefügt

- M365-Änderungen: Auswahl mit „Angezeigte wählen“ und „Alle N Treffer wählen“, Bewerten über die gemeinsame Aktionsleiste mit Vorschau des Servers (`POST /api/m365-config/changes/bulk/preview` und `…/apply`, ab 500 im Hintergrund), „Excel-Export“ (`POST /changes/export`), Sortieren (`sort`) und „nicht gruppieren“; die Liste nennt die Trefferzahl.
- Neuerungen (Evergreen): mehrere Einträge abschließen, wieder öffnen oder ihre Kategorie setzen (`POST /api/evergreen/entries/bulk/…`), „Excel-Export“ (`POST /entries/export`), Sortieren und „nicht gruppieren“.

## [0.207.0] – 2026-12-01

### Hinzugefügt

- IT-Budget: Verträge lassen sich sortieren (auch über die Spaltenüberschriften) und nach Vertragspartner, Zahlweise oder AVV gruppieren, mit Zahl und Soll im Gruppenkopf; ab 200 Zeilen „Weitere anzeigen“. Partner haben eine Suche, einen Filter nach Stand, „Sortieren“ und „Gruppieren“ und einen angehefteten Tabellenkopf; der Excel-Export folgt Suche und Filter.

## [0.206.0] – 2026-12-01

### Geändert

- Tickets: „Neues Ticket“ folgt der Reihenfolge eines Anrufs. Links „Wer meldet sich“ und „Worum es geht“, rechts „Einordnen“ (am Handy darunter). Eine Person aus Entra steht als Karte mit Avatar, Funktion, Abteilung, Mailadresse und Telefon da (`GET /api/tickets/people` liefert `oid`, `job_title`, `phone`). „Beteiligte in Kopie“ ist eingeklappt, „Zuständig“ wählt „Ich“, „Niemand“ oder eine Person des Bereichs (`assignee`, `assignee_oid`; `assign_to_me` gilt weiter).

### Hinzugefügt

- Tickets: Hinweis auf offene Tickets derselben Mailadresse beim Anlegen (`GET /api/tickets/people/open`), Anhänge gleich beim Anlegen (`POST /api/tickets/{nummer}/uploads/original`), Eingangsweg „Persönlich“ (Migration 0117) und „Anlegen und nächstes“.

## [0.205.0] – 2026-12-01

### Hinzugefügt

- IT-Bestand: Hardware, Stellen, Arbeitsplätze und Vorgänge haben einen angehefteten Tabellenkopf, „Sortieren“ und „Gruppieren“ (auch über die Spaltenüberschriften), die Trefferzahl über der Liste und „Excel-Export“; Hardware, Stellen und Arbeitsplätze zusätzlich Spaltenbreiten zum Ziehen. Ausgaben, Verleih und Rückgaben bieten „Sortieren“, Trefferzahl und „Excel-Export“. Sortiert und gruppiert wird auf dem Server über alle Treffer (`core/listing.py`, Parameter `sort` und `group`); Exporte unter `POST /api/inventory/{positions,workplaces,cases,issues,loans,returns}/export` mit Audit.
- IT-Bestand: Mehrfachbearbeitung für Stellen (Abteilung setzen, löschen), Arbeitsplätze (Raum oder Vorlage setzen, löschen) und Vorgänge (übernehmen, Status setzen), mit Vorschau, Verlauf je Eintrag, Audit und ab 500 Einträgen im Hintergrund (`staff_bulk_api.py`).
- Gemeinsamer Baustein `useBulkRun` (`components/Bulk.tsx`) für Vorschau, Bestätigung und Rückmeldung einer Mehrfachaktion; `groupRuns`, `listView` und `addView` in `components/SortGroup.tsx` für seitenweise Listen.

### Geändert

- Seitenweise Listen im IT-Bestand zeigen „Weitere N anzeigen“ statt „Mehr anzeigen“. Die Suche in der Liste der Stellen nutzt die gemeinsame Filterleiste.

## [0.204.0] – 2026-12-01

### Hinzugefügt

- Mehrfachaktionen mit 500 oder mehr Einträgen, die sich ändern, laufen im Hintergrund (`core/bulk_jobs.py`, Auftrag `kern.mehrfachaktion`): Stellen, Budgetposten, Rechnungen, Verträge, Partner, Hardware und Tickets. Der Worker prüft Rolle und jeden Eintrag erneut und meldet das Ergebnis nur der Person, die die Aktion gestartet hat, über die Glocke (neue Art „Mehrfachaktion fertig“), mit den Gründen für Übersprungenes. Die Antwort von `…/bulk/apply` hat dafür das Feld `queued`.

## [0.203.0] – 2026-12-01

### Geändert

- Avatar und Link aufs Profil jetzt überall, wo Personen genannt werden: IT-Budget (Rechnungen, Import), Doku (Seite, Sperre, Kommentare, Versionen, Rechte, Papierkorb), IT-Bestand (Stellen, Ausgaben, Verleih, Rückgaben, Vorgänge, Verlauf), Gerätezuordnung, M365 (Bewertung, Verlauf der Angaben), Evergreen (Notizen), FortiGate (Ausnahmen), NetBird (Bestätigung), Rückmeldungen, Datensicherung, Aufbewahrung von Tickets und Verlauf von Lizenzstellen. Schnittstellen geben dafür die Objekt-ID mit (`…_oid`, `core/people.py`); die Doku speichert sie zu neuen Einträgen (Migration 0116). Ältere Einträge ohne Objekt-ID zeigen die Initialen ohne Link.

## [0.202.0] – 2026-12-01

### Hinzugefügt

- Tickets: Anhänge an Antworten und internen Notizen. Dateien unter „Anhänge“ hineinziehen oder auswählen (bis 10); eine Antwort schickt sie als Mail-Anhang mit. Es gelten Größengrenze und erlaubte Dateitypen des Bereichs, der Typ wird am Inhalt geprüft. Nicht gesendete Dateien löscht die Wartung nach einem Tag (`POST`/`DELETE /api/tickets/{nr}/uploads`, `attachments` in Antwort und Notiz; Migration 0115).

## [0.201.0] – 2026-12-01

### Geändert

- M365 › Snapshots: Der Stand eines Abrufs lässt sich als JSON oder Excel herunterladen (`GET /api/m365-config/snapshots/{id}/export.xlsx`); den CSV-Export gibt es nicht mehr. Sehr lange Werte werden in Excel gekürzt und stehen vollständig im JSON.

## [0.200.0] – 2026-12-01

### Hinzugefügt

- Avatar vor Personennamen (Bild aus Entra, sonst Initialen in fester Farbe je Person; externe Melder mit neutralem Symbol): Tickets (Liste, Ticketkopf, Verlauf, Melder), Verwaltung › Berechtigungen, Audit-Log, Lizenzverwaltung (Stellen, Kontingente). Baustein `PersonName`, Bild über `GET /api/personen/{oid}/bild`.
- Profilseite `/personen/{oid}` über einen Klick auf den Namen: Funktion, Abteilung, E-Mail und Telefon aus Entra (`GET /api/personen/{oid}`), gemeinsame Ticket-Bereiche mit offenen Tickets (`GET /api/tickets/personen/{oid}`) und, falls freigegeben, die Vitrine.

### Geändert

- Die Vitrine anderer Personen steht jetzt auf deren Profilseite statt hinter „Erfolge von …“ auf der Ticketseite.

## [0.199.1] – 2026-12-01

### Behoben

- Tickets › Alle Tickets: Trefferzahl und „Angezeigte wählen“ stehen wieder in einer Zeile (Zahl links, Knopf rechts) statt untereinander in der Mitte.

## [0.199.0] – 2026-12-01

### Geändert

- Exporte als Excel statt CSV: FortiGate (Policies, Adressen & Dienste, unbenutzte Objekte, Aufräumliste, Befunde), NetBird (Peers), Zabbix-Berichte und Audit-Log. Neue Pfade `….xlsx`, die alten `….csv` entfallen. Zahlen stehen als Zahlen in der Datei, Texte nie als Formel. Der Knopf heißt überall „Excel-Export“. Der Stand eines Abrufs (M365) bleibt vorerst als JSON und CSV.

## [0.198.0] – 2026-12-01

### Geändert

- Datei wählen überall gleich: Budget-Import, Rechnungsbeleg, Grundriss, Anhänge im Jour Fixe, Bildschirmfoto in der Rückmeldung, Bilder im Branding und die IT-Tools (Hash, E-Mail-Header, Zertifikate, QR-Logo, Bild-Konverter) nutzen die Fläche zum Hineinziehen oder Auswählen (`FileDrop`, jetzt auch für mehrere Dateien und mit Fehler an der Fläche).

## [0.197.0] – 2026-12-01

### Hinzugefügt

- Lizenzverwaltung › Kontingente: Mehrere Personen eines Kontingents per Kästchen wählen und auf einmal entfernen oder in ein anderes Kontingent derselben Organisation verschieben, mit Vorschau; wer im Ziel schon steht, wird übersprungen (`POST /api/licensing/quotas/{id}/members/bulk/preview`, `…/apply`). „Excel-Export“ aller Kontingente einer Organisation mit Belegung und Personen samt Abgleich (`POST /api/licensing/orgs/{id}/quotas/export`, auch für Lizenz-Leser).

## [0.196.0] – 2026-12-01

### Geändert

- Tickets: Wer im Bereich „Bearbeiten“ hat, darf ein freies Ticket jetzt direkt jeder Person des Bereichs zuweisen, nicht nur sich selbst; das gilt auch für die Mehrfachbearbeitung. Fremde Tickets übergibt weiterhin nur die zuständige Person oder die Bereichsverwaltung.

## [0.195.0] – 2026-12-01

### Hinzugefügt

- Tickets › Alle Tickets: Mehrfachauswahl für alle, die in einem Bereich bearbeiten dürfen. „Bearbeiten“ setzt Status (ohne Erinnerung), Zuständigkeit, Priorität oder Kategorie; je Ticket gelten die Rechte wie beim einzelnen Ticket, sonst „geht nicht“ mit Grund. Ohne automatische Mails an die Melder. „Auswahl exportieren“ für die Bereichsverwaltung (`POST /api/tickets/bulk/preview`, `…/bulk/apply`, `GET …/bulk/assignable`, `POST /api/tickets/export`; die Liste liefert `numbers` aller Treffer).

## [0.194.0] – 2026-12-01

### Hinzugefügt

- IT-Budget › Verträge: Mehrfachauswahl mit „Bearbeiten“ (Vertragspartner, Rechnungssteller, AVV), „Löschen“ (Budgetposten bleiben) und „Excel-Export“ mit Laufzeit, Kündigung, Beträgen, Soll und Ist (`POST /api/budget/contracts/bulk/preview`, `…/bulk/apply`, `…/export`).
- IT-Budget › Partner: Mehrfachauswahl mit „Bearbeiten“ (aktiv/stillgelegt, Vertragspartner, Rechnungssteller), „Löschen“ nur ohne Verträge, Rechnungen und Budgetposten, und „Excel-Export“ (`POST /api/budget/partners/bulk/preview`, `…/bulk/apply`, `…/export`).

## [0.193.0] – 2026-12-01

### Hinzugefügt

- IT-Budget › Rechnungen: Mehrfachauswahl mit „Buchen“ (nur Budgetverwalter) und „Löschen“ (gebuchte nur Budgetverwalter), Vorschau mit „ist schon so“ und „geht nicht“ (`POST /api/budget/invoices/bulk/preview`, `…/bulk/apply`). „Excel-Export“ des Geschäftsjahrs oder der Auswahl mit den Blättern „Rechnungen“ und „Positionen“ (`POST /api/budget/invoices/export`, alle Budget-Rollen).

## [0.192.1] – 2026-12-01

### Behoben

- Masken: Auswahl als Kästchen-Chips (z. B. „Zusatzpakete“ an der Stelle, Zuständigkeiten bei Ansprechpartnern) steht wieder in einer Zeile mit Kästchen links, statt Kästchen über dem Text. Die allgemeine Regel für Beschriftungen in `.settings-form` nimmt `.check-chip` jetzt aus.

## [0.192.0] – 2026-12-01

### Hinzugefügt

- M365 › Lizenzverwaltung: Mehrere Pakete je Stelle. Pakete haben eine Art (Basispaket wie E3 oder F3, Zusatzpaket wie Entra ID P2); eine Stelle plant höchstens ein Basispaket und beliebig viele Zusatzpakete (`lic_position_packages`, `lic_packages.kind`, Migration `0114` übernimmt die bisherigen Pakete). Maske „Basispaket“ und „Zusatzpakete“, Liste und Excel-Export mit allen Paketen, Mehrfachbearbeitung „Paket hinzufügen“, „Paket entfernen“, „Keine Lizenz“. Abgleich je geplantem Paket; „In mehreren Basispaketen“ nur noch bei zwei Basispaketen, neu „In einer Paketgruppe, die für die Person nicht geplant ist“.
- Import: mehrere Lizenzwerte in einer Zelle („E3, P2“, „E3 + P2“) ergeben mehrere Pakete; bei zwei Basispaketen gilt das erste (Hinweis).

### Geändert

- Import: Jedes übernommene Blatt muss einer vorhandenen Organisation zugeordnet werden; der Import legt keine Organisation mehr an (`org_id` Pflicht in `check` und `apply`).
- Mehrfachbearbeitung der Stellen nutzt den gemeinsamen Baustein `core/bulk.py`; `POST /api/licensing/positions/bulk` (ein Paket für mehrere) entfällt.

### Behoben

- Import: Ein erneuter Import legt Personen nicht mehr doppelt an und übernimmt keine Stelle, auf der schon eine andere Person sitzt. Jede vorhandene Stelle passt zu höchstens einer Zeile (zuerst die eigene Stelle der Person, dann freie Stellen oder solche mit demselben Namen als Text). Sitzt eine Person schon auf einer Stelle oder steht sie mehrmals in der Datei, ist „weglassen“ vorgeschlagen. Von Hand gewählte Personen gehen an die Prüfung (`persons`).

## [0.191.0] – 2026-12-01

### Hinzugefügt

- IT-Bestand › Hardware: Mehrfachbearbeitung und Excel-Export. Auswahl per Kästchen, „Angezeigte wählen“, „Alle N Treffer wählen“ (`GET /api/inventory/hardware` liefert `ids`). „Bearbeiten“ setzt Raum, Art, Hersteller und Modell oder Anschaffungsdatum, „Ausmustern“ mit Grund, Verbleib, Datum und Bestätigung für Datenträger. Vorschau mit „geht nicht“ und Grund (verliehen, reserviert, Datenträger nicht bestätigt), Eintrag im Verlauf je Gerät, Audit je Vorgang (`POST /api/inventory/hardware/bulk/preview`, `…/bulk/apply`). „Excel-Export“ aller Treffer oder der Auswahl (`POST /api/inventory/hardware/export`, beide Rollen).

## [0.190.0] – 2026-12-01

### Geändert

- M365 › Lizenzverwaltung › Import: Lizenzwerte werden je Organisation (Blatt) einem Paket zugeordnet, nicht mehr einmal für alle. „E3“ kann so in einer Organisation „E3 full“ und in einer anderen „E3 limited“ sein. `POST /api/licensing/import/check` nimmt und liefert `packages` als `{Blatt: {Wert: Paket}}`.

### Behoben

- Breite Tabellen: Knöpfe und Kennzeichen in Tabellen brechen nicht mehr mitten im Wort um, und die Zeilenüberschrift behält mindestens 12rem. Vorher quetschte eine Spalte mit viel Text (z. B. Dienste unter „Pakete“) die übrigen Spalten auf wenige Zeichen.

## [0.189.0] – 2026-12-01

### Hinzugefügt

- IT-Budget › Budgetposten: Mehrfachbearbeitung und Excel-Export. Auswahl per Kästchen, „Angezeigte wählen“, „Alle N Treffer wählen“; Aktionsleiste mit „Bearbeiten“ (Konto, Partner, IT-Projekt, aktiv/stillgelegt, Tag hinzufügen/entfernen), „Abschließen“ (gezeigtes Geschäftsjahr), „Auswahl exportieren“, „Löschen“. Vorschau mit „geht nicht“ und Grund (`POST /api/budget/items/bulk/preview`, `…/bulk/apply`), was nicht geht, wird übersprungen. „Excel-Export“ aller Treffer mit Status im Geschäftsjahr (`POST /api/budget/items/export`, alle Budget-Rollen).
- Gemeinsamer Baustein `core/bulk.py` für Vorschau und Ergebnis von Mehrfachaktionen.

### Sicherheit

- Frontend (nur Werkzeuge): `cross-spawn` per npm-Override auf 7.1.2 (GHSA-ghv9-86vm-4v8m, Befehlseinschleusung unter Windows beim Start von Batch-Dateien; kam über eslint). Bewusste Ausnahme von der 7-Tage-Regel, da Sicherheitskorrektur; betrifft nur Windows und den Build, nicht die laufende Anwendung.

## [0.188.0] – 2026-12-01

### Hinzugefügt

- Lizenzverwaltung › Stellen: Mehrfachbearbeitung und Excel-Export. Auswahl per Kästchen, „Angezeigte wählen“, „Alle N Treffer wählen“; Aktionsleiste mit „Bearbeiten“ (Paket, Abteilung, Gruppe, Kostenstelle, Beschäftigungsgruppe), „Auswahl exportieren“, „Löschen“. Bestätigung mit Vorschau des Servers (`POST /api/licensing/positions/bulk/preview`, `…/bulk/apply`), ab 50 Stellen beim Löschen mit eingetippter Zahl; „Excel-Export“ aller Treffer (`POST /api/licensing/positions/export`, auch für Lizenz-Leser).
- Gemeinsame Bausteine `components/Bulk.tsx` (`useSelection`, `SelectionBar`, `BulkSummary`), `typeToConfirm` im Bestätigungsdialog, `downloadFile` in `api.ts`.
- Regeln „Datei wählen“ und „Mehrfachbearbeitung und Excel-Export“ in CLAUDE.md und design.md.

### Geändert

- Stellen: „Paket setzen“ unter der Liste ersetzt durch die Aktionsleiste.

## [0.187.0] – 2026-12-01

### Geändert

- Lizenzverwaltung, Import: vier Schritte (Datei, Blätter zuordnen, Prüfen, Übernommen) mit Leiste oben; immer nur ein Schritt offen, beim Wechsel Sprung und Fokus zum neuen Abschnitt. Blätter als Karten mit Kurzfassung, Spalten zum Aufklappen; „Zurück“ und „Weiter zu Prüfen“; Ergebnis mit „Zu den Stellen“ und „Neuen Import starten“.

### Hinzugefügt

- `components/FileDrop.tsx`: Datei wählen als Ablagefläche, nach der Wahl Karte mit Name, Größe, Ergebnis und „Andere Datei“ (zuerst im Lizenz-Import).

## [0.186.0] – 2026-12-01

### Geändert

- Gekaufte Lizenzen: Die Summen „Gekauft“ und „Zugewiesen“ zählen nur Lizenzen mit Stichtag; Lizenzen ohne Stichtag (z. B. kostenlose) nennt ein Hinweis mit ihrer Zahl (`uncounted` in `GET /api/tenant/licenses`), in der Liste tragen sie „ohne Stichtag, nicht mitgezählt“.

## [0.185.0] – 2026-12-01

### Hinzugefügt

- Breite Tabellen: Spaltenbreiten zum Ziehen (Maus, Finger, Pfeiltasten; Doppelklick oder „Spaltenbreiten zurücksetzen“ stellt die Vorgabe wieder her), gemerkt je Tabelle im Browser, bei FortiGate-Policies und -Objekten, Lizenz-Stellen und -Abgleich, Budgetposten, Rechnungen und Tickets (`components/ColumnResize.tsx`).

### Geändert

- Tabellen machen die Seite nie breiter als den Bildschirm: lange Werte brechen um; FortiGate-Policies zeigen „Treffer“ und „Zuletzt“ bei wenig Platz unter der Aktion statt in eigenen Spalten (vorher feste Mindestbreite, die Seite lief unter die Kopfzeile).
- Regel „Breite Tabellen“ in CLAUDE.md und design.md; der E2E-Helfer `expectNoA11yViolations` prüft, dass keine Seite breiter als der Bildschirm ist.

## [0.184.0] – 2026-12-01

### Hinzugefügt

- Lizenzverwaltung, Import: Je Blatt (Organisation) lässt sich ein „Paket für Zeilen ohne Lizenz“ vorgeben (`default_package_id` in `POST /api/licensing/import/check`). Zeilen ohne eigenen Lizenzwert bekommen dieses Paket; Zeilen mit Lizenzwert behalten die Zuordnung ihres Werts.

## [0.183.0] – 2026-12-01

### Geändert

- Tickets: Beim Melder gibt es kein eigenes Feld „Beteiligte hinzufügen“ mehr. Neue Beteiligte kommen über „An“ und „Cc“ beim Antworten dazu; herausnehmen geht weiter beim Melder.

## [0.182.2] – 2026-12-01

### Geändert

- Lange Tabellen (`table-sticky`: FortiGate-Policies, Lizenz-Stellen, Abgleich, Import) scrollen nicht mehr in einem eigenen Rahmen mit zweitem Scrollbalken. Es scrollt die Seite, die Spaltenköpfe haften unter der Kopfzeile. design.md „Lange Listen“ angepasst.
- Lizenzverwaltung › Stellen: Anlegen und Detail öffnen als Blatt von rechts statt im schmalen Detail neben der Liste; neuer gemeinsamer Baustein `components/DetailSheet.tsx`.

## [0.182.1] – 2026-12-01

### Behoben

- Lizenzverwaltung, Import: Im Schritt „Blätter und Spalten zuordnen“ standen Blätter, „Schon vorhandene Stellen“ und „Prüfen“ als Spalten nebeneinander; Tabellen waren abgeschnitten und der Knopf gestreckt. Jetzt stehen alle Schritte untereinander in voller Breite.

## [0.182.0] – 2026-12-01

### Hinzugefügt

- M365-Nachrichtencenter: Vorschlag der KI für die Bewertung. Dieselbe Anfrage an die KI liefert jetzt auch Kurzfassung, „Was ändert sich für Mitarbeitende?“, „Schulung / Kommunikation“ und einen Hinweis zur Mitbestimmung (eher ja/nein mit Begründung). Der Vorschlag steht getrennt in `ev_entries.ai_assessment` (Migration `0113`), nur Bearbeitende sehen ihn, und er überschreibt nie ein Feld. Im Reiter „Unsere Bewertung“: Kasten „Vorschlag der KI“ mit „Alle leeren Felder übernehmen“ und „Verwerfen“ (`DELETE /api/evergreen/entries/{id}/ai-assessment`, Audit `eintrag.ki_bewertung_verworfen`), je Feld „Übernehmen“ oder „Ersetzen“, zur Mitbestimmung nur ein Hinweis mit „Begründung übernehmen“; unten „Vorschlag neu anfordern“. Die Auswahl Ja/Nein/Noch prüfen setzt die KI nie.

### Geändert

- KI im Nachrichtencenter: Neben Zeitplan, Auswirkung und Vorbereitung gehen jetzt auch Einleitung und „What and why“ / „What is changing“ der Meldung an die KI (weiter nur öffentlicher Text von Microsoft, nie Bewertungen, Notizen oder Daten aus dem Tenant).

## [0.181.0] – 2026-12-01

### Hinzugefügt

- Berechtigungen: neue Stufe „Lesen“ im Bereich „M365-Lizenzen“ mit der Rolle `Lizenzen.Leser` (Entra-Gruppe z. B. `GG-Werkbank-Lizenzen-Lesen`). Sie sieht alles in der Lizenzverwaltung (Übersicht, Stellen, Kontingente, Pakete, Abgleich) und die gekauften Lizenzen, ohne Knöpfe zum Ändern und mit dem Hinweis „Nur Lesezugriff“; kein Import, keine Suche in Entra. Die API erlaubt ihr nur die lesenden Endpunkte.

### Geändert

- Microsoft 365: „Lizenzen“ steht nicht mehr unter Tenant, sondern als „Gekaufte Lizenzen“ in der Lizenzverwaltung (Adresse bleibt `/m365/lizenzen`). `Tenant.Reader` sieht die gekauften Lizenzen nicht mehr (`/api/tenant/licenses` nur für `Lizenzen.Leser` und `Lizenzen.Verwaltung`); seine Startseite im Bereich ist jetzt „Benutzer“.
- Benachrichtigung „Lizenzen voll, überbucht oder Stichtag naht“ gehört jetzt zu „M365-Lizenzen“ und geht an `Lizenzen.Leser` und `Lizenzen.Verwaltung`, nicht mehr an `Tenant.Reader`.
- IT-Bestand: Der Verweis „In der Lizenzverwaltung öffnen“ im Block „Lizenz“ steht auch für Lizenz-Leser.

## [0.180.0] – 2026-12-01

### Geändert

- Lizenzverwaltung, Pakete: Die Dienste einer Lizenz stehen übersichtlicher da. Oben steht, wie viele an sind und welche aus; „Alle Dienste“ klappt die Liste nach Gruppen auf (Kommunikation und Zusammenarbeit, Office, Planen und Aufgaben, Power Platform und KI, Sicherheit und Verwaltung, Windows, Viva und Analyse). Technische Namen ohne Übersetzung stehen eingeklappt am Ende. Mehr Service-Pläne haben einen verständlichen Namen (z. B. Bookings, Loop, Defender, Windows Autopatch); `ServiceOut` hat das Feld `group`, gespeicherte Dienste werden bei der Ausgabe nach Gruppen sortiert. Neue Namen erscheinen nach dem nächsten Abgleich mit Entra.
- Dokumentation: Die Startseite heißt „Übersicht“ statt einer Begrüßung mit Vornamen.

## [0.179.1] – 2026-12-01

### Behoben

- FortiAnalyzer: Bei einem langsamen FortiAnalyzer brach die Log-Suche nach 5 Sekunden mit „dauert zu lange“ ab. Jetzt fragt die Werkbank mit wachsenden Pausen (0,5 bis 5 s) nach, je Anfrage höchstens 60 s; der Abruf im Hintergrund wartet bis zu 4 Minuten, „FortiAnalyzer prüfen“ bis zu 45 s und zählt eine dann noch laufende Suche als geklappt (mit Fortschritt). Die Meldung bei „dauert zu lange“ nennt Wartezeit und Fortschritt.
- Hinweis bei „Access denied“, Handbuch und Spec nennen die nötigen Rechte richtig: „Log View/FortiView: Read-Write“ und „Device Manager: Read-Only“ (vorher „Log View lesen“).

## [0.179.0] – 2026-12-01

### Hinzugefügt

- Lizenzverwaltung, IT-Bestand (Phase 5): Block „Lizenz“ an jeder Stelle im IT-Bestand für alle mit Leserecht (`GET /api/inventory/positions/{id}/license`): geplantes Paket mit Lizenz und Diensten, Paketgruppen der Person in Entra, Kontostatus, Abweichungen oder „passt“. Verknüpfung über die Person (Stelle oder Kontingent) oder von Hand für freie Stellen (`lic_positions.inventory_position_id`, Migration `0112`, Suche `GET /api/licensing/inventory-positions`). Der Verweis in die Lizenzverwaltung nur für den Lizenz-Verwalter.

## [0.178.0] – 2026-12-01

### Hinzugefügt

- FortiGate: Gerät im FortiAnalyzer von Hand zuordnen. Verwaltung › FortiGate › „Geräte im FortiAnalyzer“ liest die Geräte der ADOM (`GET …/analyzer/devices`) und speichert je FortiGate den Namen im FortiAnalyzer (`PUT …/devices/{id}/analyzer`, in den Einstellungen unter `analyzer_devices`). „Geändert von“ und „FortiAnalyzer prüfen“ suchen unter diesem Namen; ohne Zuordnung wie bisher unter dem Hostnamen. Fehlt das Gerät in der ADOM, nennt die Prüfung die Geräte dort.

### Geändert

- Handbuch: Die Angabe „Für: …“ über einem Thema bricht am Handy um, statt die Seite zu verbreitern.
- Berechtigungen: Der Bereich „Evergreen“ heißt jetzt „M365-Nachrichtencenter“ (Verwaltung, Konto, Handbuch, Benachrichtigungen); die Rollen `Evergreen.Reader` und `Evergreen.Editor` bleiben. „M365-Lizenzen“ steht jetzt auch unter „Meine Rechte“ und in der Übersicht der Rechte im Handbuch.

## [0.177.0] – 2026-12-01

### Hinzugefügt

- Lizenzverwaltung, Kontingente (Phase 4): Für Organisationen mit Zählweise „Kontingente“ Bereiche mit Paket und Menge (`lic_quotas`) und zugeordneten Personen aus Entra (`lic_quota_members`, Migration `0111`), API unter `/api/licensing/quotas` und `/orgs/{id}/quotas`. Je Person Abgleich mit der Gruppe des Pakets, Kontostatus und Hinweise. Die Menge zählt als geplant (Übersicht, Pakete, „mehr geplant als gekauft“); der Abgleich prüft Kontingente mit und meldet „Kontingent überbucht“. Organisationen mit Kontingenten lassen sich nicht löschen.

## [0.176.0] – 2026-12-01

### Hinzugefügt

- Lizenzverwaltung, Excel-Import (Phase 3): Seite „Import“ mit `POST /api/licensing/import/read`, `/check` und `/apply`; die Datei wird nicht gespeichert. Alle sichtbaren Blätter (je Blatt eine Organisation), Kopfzeile automatisch, Spaltenrollen mit Vorschlag (auch Kreuz-Spalten für Gruppe und Lizenz), Summen fallen weg. Lizenzwerte werden Paketen zugeordnet. Personenabgleich über Vor- und Nachname aus Entra (`/users`, Normalisierung von Groß/Klein, Umlauten, Akzenten, Bindestrichen): eindeutig, mehrdeutig, ähnlich, deaktiviert, nicht gefunden, ohne Namen. Dublettenprüfung (gleiche Person, gleiche Zeile, schon auf einer Stelle), erneuter Import mit „nur Neues“ oder „aktualisieren“ samt Änderungsliste, es wird nichts gelöscht. `xlsx_read.read_sheets` liest alle Blätter.

## [0.175.0] – 2026-12-01

### Hinzugefügt

- Lizenzverwaltung, Abgleich (Phase 2): Der Worker liest stündlich (`lizenzen.abgleich`) die Paketgruppen und ihre direkten Mitglieder (`lic_group_members`, Migration `0110`). Abweichungen werden bei jeder Anfrage gerechnet (`GET /api/licensing/deviations`): geplant, aber nicht in der Gruppe; andere Paketgruppe; Paketgruppe ohne Plan; Paketgruppe ohne Stelle; Konto deaktiviert; mehrere Paketgruppen; mehr geplant als gekauft; Hinweise doppelte Stelle und freie Stelle mit Lizenz. Ausgangsstand beim ersten Abgleich, danach meldet die Glocke neue Abweichungen einmal (`lizenzen.abweichung`, `lic_deviations_seen`); Aufgabe auf der Startseite. Neue Seite „Abgleich“, Filter „Mit Abweichung“ und Hinweis im Detail der Stellen, Übersicht mit Warnungen und je Paket geplant gegen Mitglieder.

## [0.174.0] – 2026-12-01

### Hinzugefügt

- Microsoft 365, Lizenzverwaltung (Phase 1): neue Rolle `Lizenzen.Verwaltung` (Bereich „M365-Lizenzen“). Pakete als Lizenzgruppen aus Entra (Lizenz, Dienste an/aus aus `assignedLicenses`/`disabledPlans` und `subscribedSkus`, Mitgliederzahl), Organisationen mit Zählweise, Stellen mit Person aus Entra oder Name als Text und geplantem Paket, Verlauf je Stelle ohne Namen, Paket für mehrere Stellen auf einmal, Übersicht geplant gegen gekauft je Lizenzart und je Kostenstelle und Gruppe. Nur Planung, die Werkbank schreibt nichts in Entra. Neues Modul `modules/licensing`, Migration `0109`, API unter `/api/licensing`.
- Der Lizenz-Verwalter sieht unter Tenant Lizenzen, Benutzer, Dienststatus und Nutzung (ohne Zertifikate und Secrets) und bekommt die Benachrichtigungen zu Lizenzen und Störungen.
- `PersonPicker` nimmt eine eigene Suche (`find`), damit andere Bereiche ihn mit ihren Rechten nutzen.

### Behoben

- Detail neben Listen (z. B. NetBird › Peers, FortiGate › Objekte) rutschte am Handy um die Höhe der Kopfzeile nach unten; der letzte Knopf lag dann unter der Leiste unten.
- Am Handy landen Fokus und Sprungziele nicht mehr unter der Leiste unten (`scroll-padding-bottom`).

## [0.173.2] – 2026-12-01

### Geändert

- FortiGate, FortiAnalyzer: „FortiAnalyzer prüfen“ prüft in Schritten (Anmelden und lesen über `get /sys/status`, Geräte der ADOM, Log-Suche) und zeigt je Schritt, ob er geklappt hat. Bei „Access denied“ (Code -32603) nennt die Meldung die Ursache: Die Log-Suche braucht „JSON API Access: Read-Write“, das Profil sollte nur „Log View“ lesen; nach Änderungen an den Rechten den API-Schlüssel neu erzeugen. Hinweis am Schlüsselfeld, Handbuch und Spec angepasst. Die Antwort von `/analyzer/test` ist jetzt immer 200 mit `ok` und `steps`.
- Dependabot schlägt keine Hauptversionen von Postgres mehr vor; ein solches Upgrade braucht eine Migration der Daten und kommt als eigener, geplanter PR.

## [0.173.1] – 2026-12-01

### Behoben

- FortiGate, FortiAnalyzer: Fehler der JSON-RPC-API (Feld `error`, z. B. fehlendes Recht oder falsche ADOM) erscheinen jetzt mit Code, Text und Hinweis statt als „Unerwartete Antwort des FortiAnalyzers“. Bei einer wirklich unbekannten Antwort nennt die Meldung die Feldnamen (ohne Inhalte).

## [0.173.0] – 2026-11-30

### Geändert

- IT-Budget: Die Erinnerung an den Kündigungstermin nennt den Ansprechpartner des Vertrags, sonst den Hauptkontakt des Partners, mit E-Mail oder Telefon (nur in der Glocke; Mail, Teams und Push weiter ohne Inhalt). Beim Vertrag steht bei anstehender Frist ein Hinweis, an wen man sich wendet.

## [0.172.0] – 2026-11-30

### Hinzugefügt

- Gemeinsamer Baustein `components/SortGroup.tsx` für Sortieren und Gruppieren (Auswahl in der Filterleiste, sortierende Spaltenköpfe, zuklappbare Gruppenköpfe, Wahl in der Adresse und im Browser gemerkt); neue Regel „Sortieren und Gruppieren“ in `CLAUDE.md` und `docs/design.md`.
- IT-Budget, Rechnungen: Sortieren nach Rechnungsdatum, Eingetragen, Betrag, Rechnungssteller, Rechnungsnummer; Gruppieren nach Eingang, Monat, Rechnungssteller, Konto, Status; Spalte „Eingetragen“ (`created_at` in der Antwort).

### Geändert

- IT-Budget, Budgetposten: Sortieren und Gruppieren neben der Suche statt unter „Weitere Filter“; neu Sortieren nach „Angelegt“ (`created_at` in der Antwort) und Gruppieren nach Status, IT-Projekt und Monat des Anlegens; Gruppen zuklappbar.

## [0.171.0] – 2026-11-30

### Hinzugefügt

- IT-Budget: Ansprechpartner je Partner (Person oder Team mit Funktion, Zuständigkeiten, E-Mail, Telefon, Mobil, Web, Notiz), ein Hauptkontakt je Partner, „früher“ für Ausgeschiedene, Zuordnung zu Verträgen. Nur für Budget-Bearbeiter und -Verwaltung sichtbar. Spalte „Hauptkontakt“ in der Partnerliste, Block „Ansprechpartner“ beim Vertrag, Treffer in der Suche über alle Module. Migration 0108, Endpunkte `GET/POST /api/budget/partners/{id}/contacts`, `PUT/DELETE /api/budget/contacts/{id}`.
- Gemeinsame Komponente `CheckChips` (Mehrfachauswahl als Chips) in `components/Field.tsx`, Regel in `docs/design.md`.

## [0.170.0] – 2026-11-30

### Hinzugefügt

- „Was ist passiert?“: Die Budget-Verwaltung sieht neue Budgetposten und Rechnungen, die andere angelegt haben (direkt aus dem IT-Budget, auch gleich gebuchte), unter „Zur Info“.
- FortiAnalyzer: Zertifikat bestätigen wie bei den FortiGates (Fingerabdruck SHA-256, erneuter Abruf vor dem Speichern, nicht abgelaufen; neue Adresse entfernt die Bestätigung; Audit). Endpunkte `POST/PUT/DELETE /api/admin/settings/fortigate/analyzer/certificate`.

### Geändert

- Schließbares Detail mit „×“ und Esc auch bei FortiGate › Adressen & Dienste und Befunde sowie NetBird › Peers und Gruppen & Policies; ohne Auswahl nutzt die Tabelle die ganze Breite. Gemeinsame Komponente `components/DetailPane.tsx`.
- FortiGate Policies: Tabellenkopf beim Scrollen angeheftet (gemeinsame Klasse `table-sticky`). `NameList` ist jetzt eine gemeinsame Komponente.
- Neue Regel „Lange Listen“ in `CLAUDE.md` und `docs/design.md`.

### Behoben

- Links unter „Verwendet in“ bei Adressen & Dienste sind groß genug zum Tippen.

## [0.169.0] – 2026-11-30

### Geändert

- FortiGate Policies neu aufgebaut: Reiter je Gerät, Ansicht nach Interface-Paar (zuklappbare Gruppen mit Zahl und Treffern) oder als Reihenfolge, eigene Spalte für Position und ID, Schnellfilter (mit Befunden, deaktiviert, ohne Treffer, offene Angaben), Detail als Blatt von rechts mit Vorherige/Nächste, Esc und Klick daneben; Liste bis 200 Zeilen mit „Weitere anzeigen“. CSV gilt für das gewählte Gerät.

## [0.168.0] – 2026-11-30

### Geändert

- **NetBird › Richtlinien & Ereignisse:** Setup-Keys getrennt in gültige (nach Ablauf sortiert, Zahl der bald ablaufenden im Kopf) und abgelaufene, widerrufene oder aufgebrauchte (zugeklappt). Richtlinien „Gruppiert“ (Anfang des Namens, Ziel-Gruppe, Quell-Gruppe, Status; Gruppen zuklappbar, Zahl ohne Posture Check) oder „Gesamte Liste“ mit Sortierung; Suche. Beispieldaten um einen abgelaufenen und einen widerrufenen Setup-Key ergänzt.
- **FortiGate › Internet & Topologie:** neue Reihenfolge (Kennzahlen, Topologie mit Liste, Netze), Skizze ohne Überschneidungen (Verbindungen je Gerätepaar gebündelt, Schilder weichen Geräten, Schildern und fremden Linien aus), Netze nach Gerät gruppiert, Filter nach Internet und Gerät (auch per Klick in der Skizze).
- `docs/spec.md`, Handbuch, Neuigkeiten.

## [0.167.0] – 2026-11-30

### Geändert

- **FortiGate-Policies:** Detail schließbar („×“, Esc), ohne Auswahl kein Detailbereich und Tabelle in voller Breite, Fokus zurück auf die Zeile. Quelle, Ziel und Dienst als Liste untereinander (`NameList`): Tabelle höchstens drei Einträge und „+ N weitere“, Suchtreffer vorn und hervorgehoben, Detail mit Zahl und Aufklappen ab zwölf Einträgen.
- **Kartenansicht:** Hover und Auswahl klickbarer Zeilen färben die ganze Karte statt einzelner Zellen.
- **NetBird › Gruppen & Policies:** „Überwacht“ als Kacheln (Zahl, Art, Präfix, aufklappbare Namen) statt Aufzählung.
- `docs/design.md` (schließbares Detail), Handbuch.

## [0.166.0] – 2026-11-29

### Geändert

- **Ganze Zeile klickbar.** Neue gemeinsame Funktion `components/rowLink.tsx` (`rowLink`, `LinkRow`): Klick in eine Zeile öffnet das Detail, eigene Bedienelemente der Zeile behalten ihre Aktion, kein Öffnen bei markiertem Text, Strg/Cmd- und Mittelklick öffnen Ziele in einem neuen Tab, Hover- und Auswahlstil einheitlich. Umgestellt: Tickets, FortiGate (Policies, Objekte, Befunde), NetBird (Peers, Änderungen), Bestand (Geräte, Stellen, Arbeitsplätze, Vorgänge), Budget (Importe, Partner, Verträge, Posten, Rechnungen), Projekte, Lizenzen, Zabbix-Hosts, Berechtigungen, Gerätezuordnung, Doku-Live-Baustein mit Tickets.
- Regel „Klickbare Zeilen“ in `docs/design.md` und `CLAUDE.md`, Handbuch („Aufbau der Oberfläche“).

## [0.165.0] – 2026-11-29

### Neu

- **FortiGate: Zertifikat je Gerät bestätigen.** „Zertifikat prüfen“ in Verwaltung › FortiGate liest nur das vorgelegte Zertifikat (TLS-Aufbau ohne Token und ohne Anfrage) und zeigt Fingerabdruck SHA-256, Inhaber, Aussteller und Gültigkeit. Bestätigen mit Rückfrage; der Server ruft erneut ab und speichert nur bei gleichem Fingerabdruck und gültiger Laufzeit. Danach ist genau dieses Zertifikat der einzige Vertrauensanker für das Gerät (TLS ab 1.2, ohne Namensprüfung, geprüft vor dem Senden des Tokens). Adresswechsel oder „Bestätigung aufheben“ entfernt es; alles im Audit. Kein Schalter zum Abschalten der TLS-Prüfung. Migration 0107, Endpunkte `POST`/`PUT`/`DELETE /api/admin/settings/fortigate/devices/{id}/certificate`.
- Doku: `spec.md`, `security/asvs-l2.md`, Handbuch („FortiGate einrichten“), Info-Symbol „Zertifikat“.

## [0.164.0] – 2026-11-29

### Neu

- **Startseite neu und „Was ist passiert?“.** „Braucht dich“ (bisher „Meine Aufgaben“) mit neuen Aufgaben aus NetBird (offene Änderungen für `NetBird.Approver`), Tickets (zugewiesene offene Tickets aus lesbaren Bereichen) und Doku (offene Kommentare mit Beteiligung). „Seit deinem letzten Besuch“ je Bereich ersetzt „Letzte Aktivitäten“. Neue Seite `/was-ist-passiert` mit Zeitraum (seit letztem Besuch, 24 h, 7 Tage, 30 Tage), Bereichsfilter, drei Relevanzstufen, Bündelung je Art und „Alles gesehen“. Quellen: Benachrichtigungen der Person und Doku-Seiten, die andere geändert haben, beide nur mit Recht. Letzter Besuch und Zeitraum serverseitig je Person (Migration 0106). Neue Endpunkte `/api/catchup`, `/api/catchup/summary`, `/api/catchup/period`, `/api/catchup/seen`.
- Doku: `spec.md` (6.2, 6.2a), `datenschutz.md`, `security/asvs-l2.md`, Handbuch, Info-Symbole.

### Behoben

- **Tickets:** Der Zwischenspeicher der Gruppenmitgliedschaft wird in einem Schritt eingefügt oder aktualisiert; zwei gleichzeitige Anfragen derselben Person führten sonst zu einem Fehler und ausgeblendeten Tickets.

## [0.163.1] – 2026-11-29

### Sicherheit

- **FortiGate-Pfad-Check:** Schlägt die Gegenprüfung (Policy-Lookup) fehl, liefert die API einen festen Text statt des Ausnahmetextes; Details nur noch im Server-Log (Code-Scanning-Fund #19, ASVS V16).

## [0.163.0] – 2026-11-29

### Neu

- **Dokumentation: neue Übersicht.** Suche über alle Arbeitsbereiche, „Für dich“ (Erwähnungen, offene Kommentare mit Beteiligung, offene Aufgaben auf eigenen Seiten), „Zuletzt geändert“ (alle, von mir, von anderen) und Arbeitsbereiche als Kacheln mit Zahl der Seiten, letzter Änderung und Rolle. Neuer Endpunkt `GET /api/doku/overview`, nur lesbare Seiten.
- **Dokumentation: Seitenbaum alles auf- und zuklappen.** Zwei Knöpfe über dem Baum; der Weg zur offenen Seite bleibt beim Zuklappen sichtbar.
- **Seitenmenü verstellbar.** Anfasser am rechten Rand des Seitenmenüs (ziehen, Pfeiltasten, Doppelklick zurück), Breite 200 bis 480 px, gilt für alle Bereiche und wird im Browser gemerkt.
- Doku: `spec.md`, `design.md`, `security/asvs-l2.md`, Handbuch, Info-Symbole.

## [0.162.0] – 2026-11-28

### Neu

- **IT-Monitoring › NetBird, Phase 5: Gruppen & Policies.** Überwachung von Gruppen und Policies per Präfix (Policies auch über überwachte Gruppen), Erkennung von angelegt, geändert, gelöscht, aktiviert/deaktiviert, umbenannt und Mitgliederänderungen mit Vorher/Nachher und auslösender Person aus dem Ereignisprotokoll („Entra (SCIM)“ oder „unbekannt (per Abgleich erkannt)“), Kennzeichnungen „fremde Gruppe“ (kritisch) und „von Hand“. Neue Stufe „Bestätigen“ (`NetBird.Approver`): Änderungen einzeln mit Kommentar oder alle offenen bestätigen, danach nicht mehr änderbar und im Audit. Meldungen über die Glocke je Art schaltbar, kritische Änderungen auf Wunsch per Mail und Teams an alle Bestätiger, Erinnerung an offene Änderungen nach 3 oder 7 Tagen, Aufbewahrung wählbar. Offene Änderungen als Hinweis auf der Übersicht. Migration 0105. Doku: `spec.md`, `datenschutz.md`, `security/asvs-l2.md`, Handbuch, Info-Symbole.

## [0.161.0] – 2026-11-28

### Neu

- **IT-Monitoring › NetBird, Phase 4: CrowdSec.** Netze & Dienste zeigt je Dienst den Modus von CrowdSec (aus, beobachten, sperren) und die in 24 Stunden abgewiesenen Anfragen aus dem Zugriffsprotokoll von NetBird (im Modus „beobachten“ „x wären“), nur als Zähler je Dienst und Stunde ohne Adressen. Neue Kachel CrowdSec mit aktiven Sperren aus der Local API (eigener Bouncer-Schlüssel, nur lesend) und wie viele davon eigene sind. Neuer Hinweis „öffentlicher Dienst ohne CrowdSec“ mit Ausnahmeliste „Bewusst ohne CrowdSec“ in der Verwaltung. Migration 0104. Doku: `spec.md`, `datenschutz.md`, `security/asvs-l2.md`, Handbuch, Info-Symbole.

## [0.160.0] – 2026-11-28

### Neu

- **IT-Monitoring › NetBird, Phase 3: Richtlinien & Ereignisse.** Neue Seite mit Prüfung der Richtlinien (kritisch: Quelle und Ziel „All“ mit allen Ports; Warnung: Zugriff auf Server-Gruppen ohne Posture Check, TCP/UDP mit allen Ports; Info: leere Gruppe in einer Richtlinie, Richtlinie seit über 90 Tagen deaktiviert, SCIM-Gruppen in keiner Richtlinie), Setup-Keys mit Ablauf (Hinweis bei 30 und 7 Tagen), Richtlinien mit Quelle, Ziel, Ports, Posture Checks, Status und letzter Änderung sowie dem Ereignisprotokoll (90 Tage, Filter Art und Zeitraum). Übersicht mit den letzten fünf Ereignissen, Peer-Detail mit den erreichbaren Zielen laut Richtlinien. Neue Hinweise meldet die Glocke allen mit `NetBird.Reader`; ein Hinweis, der nicht mehr zutrifft, schließt sich selbst. Verwaltung › NetBird um Server-Gruppen ergänzt. Migration 0103. Doku: `spec.md`, `datenschutz.md`, `security/asvs-l2.md`, Handbuch, Info-Symbole.

## [0.159.0] – 2026-11-28

### Neu

- **IT-Monitoring › NetBird, Phase 2: Netze & Dienste.** Neue Seite mit Server-Komponenten (Management, Signal und Relay per TCP, Reverse Proxy), Netzen mit Routing-Peers, Ausfallweg und Status (erreichbar, ohne Ausfallweg, nicht erreichbar; optional mit Ping auf ein Testziel) und den Diensten am Reverse Proxy mit HTTPS-Abruf alle 5 Minuten (Antwort, Antwortzeit, Verfügbarkeit 30 Tage, Ablauf des Zertifikats, Zugriff). Neue Hinweise: Netz ohne verbundenen Routing-Peer, Netz ohne Antwort auf den Ping, Dienst mit Fehler oder ohne Antwort (kritisch), Netz ohne Ausfallweg, Zertifikat läuft in 30 Tagen ab (Warnung). Übersicht mit Kacheln für Netze und Dienste. Verwaltung › NetBird um Signal und Relay (Host:Port) ergänzt. Migration 0102. Doku: `spec.md`, `datenschutz.md`, `security/asvs-l2.md`, Handbuch, Info-Symbole.

## [0.158.0] – 2026-11-28

### Neu

- **IT-Monitoring › NetBird, Phase 1.** Lesende Sicht auf ein selbst gehostetes NetBird über die Management-API (nur GET, Token eines Dienstkontos): Abruf alle 5 Minuten, jüngster Stand in schlanker Form, Tageswerte der verbundenen Peers und Verbindungstage je Peer (90 Tage). Übersicht mit Kacheln, Hinweisen (Anmeldung läuft ab, Client zwei Releases zurück, Freigabe offen nur wenn geliefert, 90 Tage nicht gesehen), Client-Versionen, Betriebssystemen, Verlauf 14/30/90 Tage und Druckansicht. Peers mit Suche, Filtern, Detail rechts (Gruppen, 7-Tage-Verlauf, Hinweis auf den IT-Bestand über den Hostnamen, „In NetBird öffnen“). Verwaltung › NetBird mit Adresse, verschlüsseltem Token, Ping-Schalter und Verbindungstest. Neuer Bereich „NetBird“ in der Rechteverwaltung (`NetBird.Reader`), Admins ohne Recht sehen nichts; „Jetzt abrufen“ und CSV nur für System-Admins mit Recht. Glocke an Admins nach drei fehlgeschlagenen Abrufen. Migration 0101. Doku: `spec.md`, `datenschutz.md`, `security/asvs-l2.md`, Handbuch, Info-Symbole.

## [0.157.0] – 2026-11-28

### Neu

- **IT-Monitoring › FortiGate, Phase 4: Pfad-Analyse, Internet & Topologie, Änderungen.** Pfad-Analyse über alle Geräte (VIP, Policy-Routen, Routingtabelle inkl. OSPF/BGP, erste passende Policy mit Begründung und übersprungenen Policies davor, SNAT, Profile, Befunde; weiter über Gateway oder IPsec-Gegenstelle), optional mit Gegenprüfung über den Policy-Lookup der Geräte; Grenzen in der Oberfläche. „Internet & Topologie“ mit Internet-Ausgang je internem Netz und Skizze samt Liste der Verbindungen. „Änderungen“ je neuem Stand mit Feldern vorher/nachher, Filter, „Zwei Abrufe vergleichen“; mit FortiAnalyzer „geändert von“ (Event-Logs per JSON-RPC, Migration 0100) und „FortiAnalyzer prüfen“ in der Verwaltung. Glocke `monitoring.fortigate_aenderung`. Der Abruf liest zusätzlich die Routingtabelle (Laufzeitstand) und die IPsec-Tunnel (Phase 1). Doku: `spec.md`, `design.md`, `datenschutz.md`, `security/asvs-l2.md`, Handbuch, Info-Symbole.

## [0.156.0] – 2026-11-28

### Neu

- **IT-Monitoring › FortiGate, Phase 3: Befunde und Ausnahmen.** Neue Seite „Befunde“ mit Prüfregeln über alle Geräte: hoch (any/any/ALL, aus dem Internet mit Quelle „all“ nach innen, ohne Protokoll in schützenswerter Zone), mittel (Dienst „ALL“, Ziel „all“ ins interne Netz, verdeckte Policy, gleicher Name mit anderem Inhalt, abweichendes Fabric-Objekt), Hinweis (keine Treffer im Zeitraum, unbenutzte Objekte, ins Internet ohne Sicherheitsprofile). Filter, Detail rechts, CSV; Zahlen auf der Übersicht und Befunde an der Policy. Ausnahmen mit Begründung und Frist (6/12 Monate, unbegrenzt) für `FortiGate.Editor`, mit Bestätigung und Audit; sie fallen weg, wenn die Frist abläuft oder sich der Gegenstand ändert. Glocke `monitoring.fortigate_befund` für neue Befunde hoch und mittel. Verwaltung › FortiGate um „Prüfregeln“ ergänzt (Regeln abschalten, schützenswerte Zonen, Zeitraum, Vorgabe 90 Tage). Der Abruf liest zusätzlich die SD-WAN-Zonen und ihre Mitglieder (Fingerabdruck ändert sich einmalig). Migration 0099 (`mon_fg_findings`, `mon_fg_exceptions`). Doku: `spec.md`, `design.md`, `datenschutz.md`, `security/asvs-l2.md`, Handbuch, Info-Symbole.

## [0.155.0] – 2026-11-28

### Neu

- **IT-Monitoring › FortiGate, Phase 2: Fabric-Sync und unbenutzte Objekte.** Rolle je Gerät (Quelle, Sync an, nur lokal, ohne Fabric) und Zustand je Objekt über alle Geräte (synchronisiert, Sync abweichend, lokal, lokal mehrfach mit Hinweis „Kandidat für Fabric-Sync“); Leiste „Objekt-Synchronisierung“ auf Übersicht und Adressen & Dienste, Spalte und Filter „Fabric-Sync“. Neue Seite „Unbenutzte Objekte“ mit weiter Verweisprüfung (Firewall-, Local-in- und DoS-Policies, Gruppen, IP-Pools, statische und Policy-Routen, SD-WAN-Regeln, VPN-Selektoren), Schaltern für deaktivierte Einträge und unbenutzte Gruppen, ausgeblendeten Standardobjekten, „unbenutzt seit“ (Tabelle `mon_fg_unused`, Migration 0098), Filter 30/90/365 Tage, CSV und Aufräumliste. Der Abruf liest dafür zusätzlich Local-in-, DoS-Policies, Routen, SD-WAN und VPN-Phase-2 (freiwillig); der Inhalts-Fingerabdruck ändert sich deshalb einmalig. Doku: `spec.md`, `security/asvs-l2.md`, Handbuch, Info-Symbole.

## [0.154.0] – 2026-11-28

### Neu

- **IT-Monitoring › FortiGate, Phase 1.** Lesende Sicht auf alle FortiGates einer Security Fabric (FortiOS 7.6): Abruf je Gerät direkt über die REST-API (nur GET, Token je Gerät), Konfiguration als neuer Stand nur bei Änderung, Trefferzähler und HA als Laufzeitstand. Seiten Übersicht, Policies (FortiOS-Reihenfolge, offene Angaben markiert, Suche nach IP inkl. enthaltender Netze und Gruppen, Port, Policy-ID, Filter, Detail rechts, CSV) und Adressen & Dienste (nach Namen über alle Geräte, Mitglieder je Gerät, Verwendungen mit Links, CSV). Verwaltung › FortiGate mit Geräten, Verbindungstest, CA-Zertifikat, FortiAnalyzer (für später), Abrufabstand und Aufbewahrung (1–36 Monate, Verkürzung mit Bestätigung). Neuer Bereich „FortiGate“ in der Rechteverwaltung (`FortiGate.Reader`, `FortiGate.Editor`), unabhängig von IT-Monitoring. Glocke an Admins nach drei fehlgeschlagenen Abrufen. Migration 0097. Doku: `spec.md`, `design.md`, `datenschutz.md`, `security/asvs-l2.md`, Handbuch, Info-Symbole.

## [0.153.0] – 2026-11-27

### Neu

- **Doku: Baustein „Bitwarden-Einträge“.** Verweise auf Einträge oder Sammlungen im Passwort-Tresor mit Link, Anzeigename und Hinweis (bis zu 20 je Baustein, Knoten `bitwarden`, Prüfung `vault_items`). Adresse des Tresors als neue Doku-Einstellung `vault_url` (Verwaltung › Versionen, auch in `/api/doku/me`); ohne Adresse kein Baustein. „Öffnen“ nur für Links auf diese Adresse, Warnung, wenn Name oder Hinweis wie ein Passwort aussehen. Keine Abfrage des Tresors. Doku: `spec.md`, `design.md`, `security/asvs-l2.md`, Handbuch.

## [0.152.0] – 2026-11-27

### Neu

- **Doku: Seiten über das Plus im Seitenbaum anlegen.** Plus rechts an Arbeitsbereichen (Seite oben) und Seiten (Unterseite), am PC beim Überfahren oder mit Fokus, ohne Maus immer sichtbar; Titel direkt im Baum, Enter legt an und öffnet, Esc bricht ab. Nur mit Schreibrecht, nicht im Archiv und nicht an gesperrten Seiten.
- **Doku: Emoji vor Seiten und Arbeitsbereichen.** Neue Spalte `icon` (Migration 0096), `PUT /api/doku/pages/{id}/icon`, Emoji im Baum, in Suche, Pfad, Übersicht und Seitenkopf; Arbeitsbereiche in der Doku-Verwaltung. Server prüft auf genau ein Emoji (`clean_icon`). Neue gemeinsame Komponente `components/EmojiPicker.tsx` (Suche, „Zuletzt benutzt“, Raster mit Pfeiltasten). Doku: `spec.md`, `design.md`, `security/asvs-l2.md`, Handbuch.

## [0.151.1] – 2026-11-27

### Geändert

- **Rückmeldungen: Aufbewahrung festgelegt.** Abgeschlossene Rückmeldungen („Erledigt“, „Nicht umgesetzt“) werden 30 Tage nach Abschluss ganz gelöscht, mit Antworten und Bildschirmfoto (vorher nur das Bildschirmfoto). Offene bleiben. Aufräumen im stündlichen Auftrag (`purge_feedback`). Doku: `spec.md`, `datenschutz.md` (Punkt nicht mehr offen), Handbuch.

## [0.151.0] – 2026-11-27

### Neu

- **Rückmeldungen:** Knopf mit Daumen oben rechts (am Handy im Kontomenü) öffnet „Rückmeldung geben“ über der aktuellen Seite: Fehler oder Idee mit Text, die Seite geht automatisch mit. Bei Fehlern freiwillig ein Bildschirmfoto (aufnehmen, auswählen, einfügen; im Browser verkleinert, Server prüft PNG/JPEG/WebP bis 300 KB) und sichtbar, welche technischen Angaben mitgehen (Version, Fenstergröße, Browser, letzte Fehlermeldungen des Browsers). Höchstens 10 je Stunde und Person.
- **Konto › Meine Rückmeldungen** mit Stand und Antworten; **Verwaltung › Rückmeldungen** (nur `Werkbank.Admin`) mit Filter, technischen Angaben, Bildschirmfoto, Stand und Antwort. Benachrichtigungen nur über die Glocke (`rueckmeldung.neu`, `rueckmeldung.antwort`, `rueckmeldung.stand`), ohne Inhalt. Bildschirmfotos 30 Tage nach Abschluss gelöscht.
- Neues Modul `modules/feedback`, Migration `0095`, gemeinsame Komponente `components/FeedbackDialog.tsx`.
- Kontomenü: scrollt auf kleinen Bildschirmen und endet am Handy über der Leiste unten (vorher konnte der unterste Eintrag verdeckt sein).

### Sicherheit

- Code-Scanning-Fund „Log Injection“ in `doku/collab.py` behoben: Das Protokoll enthält bei abgelehnten Nachrichten der Live-Bearbeitung nur noch eine feste Fehlerart, beim Ablehnen von Inhalt keinen Fehlertext mehr.

### Sonstiges

- Tests: `test_feedback.py`, `feedback.test.tsx`, E2E in `konto.spec.ts`. Doku: `spec.md` (6.7a), `datenschutz.md`, `design.md`, `security/asvs-l2.md`, Handbuch, Seitenhilfe.

## [0.150.1] – 2026-11-27

### Behoben

- **M365-Abruf: große Workloads in mehrere UTCM-Aufträge geteilt.** Intune (29 Typen) scheiterte jedes Mal beim Download mit 502; Arbeitsthese: das Ergebnis eines Auftrags war zu groß. Neue Einstellung `COLLECTOR_MAX_TYPES_PER_JOB` (`.env`, Vorgabe 10, gültig 1–50, ungültige Werte verhindern den Start): Jede Workload wird in möglichst gleich große Teile mit höchstens so vielen Typen geteilt (29 → 10/10/9), in stabiler Reihenfolge und mit eigener Kennung je Teil, damit fertige Aufträge im nächsten Lauf weiter übernommen werden. Alle Teile fließen in einen Abruf.
- Vor dem Anlegen zählt die Werkbank die freien Plätze bei UTCM (höchstens 12 Aufträge); Teile ohne Platz werden mit „<Workload> · Teil x/y: kein freier Platz bei UTCM“ übersprungen, ohne Gesamtfehler.
- Fehlertexte nennen Workload und Teil („Intune · Teil 2/3 · Download: …“); geklappte Teile werden übernommen, der Abruf steht auf „teilweise“.
- Protokoll: Zahl geplanter Aufträge beim Start (Warnung ab mehr als 10), je Download Workload, Teil, Typen, Objekte, Größe in KB und Dauer (ohne Inhalte).
- Tests: `test_m365_collector_parts.py`. Doku: `spec.md`, `entra-setup.md` (Intune), `deploy/.env.example`, Handbuch.

## [0.150.0] – 2026-11-27

### IT-Bestand

- **Ausgabe** (`/bestand/ausgaben`): Geräte dauerhaft an eine Person an ihrer Stelle, mit Zubehör, Zustand und Übergabeprotokoll. Ablauf Vorbereitung → Bereit zur Abholung → Übergeben. Die Vorbereitung ist eine Checkliste aus Vorlagen (je Anlass und je Hardware-Art) plus eigenen Punkten; erst wenn alles abgehakt ist, geht die Nachricht an die Person (Mail immer, Teams auf Wunsch; nur Nummer, Abholort und -zeit). Bestätigung mit Unterschrift oder getipptem Namen bei der IT oder über einen Einmal-Link ohne Anmeldung (14 Tage, nur als Hash gespeichert, Seite `/bestaetigen/<token>`). Ab dem Anlegen sind die Geräte reserviert; mit der Bestätigung hängen sie an der Stelle.
- **Rückgabe** (`/bestand/rueckgaben`): alle Geräte einer Person an ihren Stellen und aus offenen Verleihen, je Gerät zurück/offen/fehlt mit Zustand, Raum, Zubehör und „Daten gelöscht“. Entsteht automatisch, wenn Entra das Konto deaktiviert oder löscht, oder von Hand ab einer Stelle. Abschließen löst die Geräte von der Stelle und trägt Verleihe zurück.
- **Stammdaten › Ausgabe:** Zubehör je Hardware-Art, Vorlagen der Checkliste, Text der Nutzungsregeln. Neue Nummernkreise `ausgabe` (A-) und `rueckgabe` (R-).
- Neue Tabellen (Migration `0094`), Endpunkte unter `/api/inventory/issues…`, `/api/inventory/returns…`, `/api/inventory/accessories`, `/api/inventory/checklist-templates`, `/api/inventory/issue-settings`, öffentlich `/api/public/ausgabe/{token}` mit eigenem Ratelimit. Neue gemeinsame Komponente `components/SignaturePad.tsx`.

### Tickets

- **Vorschläge in „An“ und „Cc“ übersichtlicher:** Gruppen „Beteiligte“ und „Aus Entra“, je Person Kreis mit Anfangsbuchstaben, Name und darunter Mailadresse · Abteilung, Hinweis „Suche in Entra …“, deutlich sichtbare Auswahl.

### Sonstiges

- Tests: `test_inventory_issues.py`, `issues.test.tsx`, `MailRecipients.test.tsx`, E2E in `bestand.spec.ts`. Doku: `spec.md`, `datenschutz.md`, `design.md`, `security/asvs-l2.md`, Handbuch, Info-Texte.

## [0.149.0] – 2026-11-27

### Tickets

- **Einstellungen eines Bereichs neu geordnet.** Oben der Bereich (Auswahl bei mehreren), darunter vier Reiter: **Allgemein** (Name, Postfach, Rollen), **E-Mail** (Eingang, Anhänge, Mails an den Melder, automatische Mails als nummerierte Schritte, ein Speichern-Knopf unten), **Arbeit** (Kategorien, Lösungsarten, Fristen, Textbausteine) und **Pflege** (Zu prüfen, Sperrliste, Letzte Eingänge, Aufbewahrung inkl. Löschfristen des Eingangs). Neuer Bereich anlegen, alle Bereiche, Standard-Aufbewahrung, Rollenübersicht und Protokoll liegen unter „Bereiche verwalten“ (`/tickets/einstellungen/bereiche`). Alte Adressen (`kategorien`, `textbausteine`, `aufbewahrung`, `rollen`) werden umgeleitet; der Link in der Hinweis-Mail zu „Zu prüfen“ zeigt auf „Pflege“.
- Dateitypen der Anhänge in Gruppen (PDF, Bilder, Office, Text und CSV, Mails, ZIP, Sonstige) mit Sammelhäkchen.
- **„Gelöst“ im Design der Masken:** Info-Symbol an der Überschrift, „Was wurde gemacht?“ als gemeinsames Feld.
- **Personensuche in „An“ und „Cc“:** neben den Beteiligten auch Personen aus Entra (ab zwei Zeichen, über `/api/tickets/people`), mit Abteilung und Hinweis „aus Entra“. `MailRecipients` hat dafür die optionale Eigenschaft `search`.
- Tests: Unit-Tests der Einstellungen in Reitern und der Suche in `MailRecipients`, E2E der Einstellungen an die neuen Pfade angepasst. Doku: `spec.md`, `design.md`, Handbuch, Info-Texte.

## [0.148.0] – 2026-11-26

### Tickets

- **Antworten mit „An“ und „Cc“ wie im Mailprogramm.** „Antworten“ setzt den Melder in An, „Antworten an alle“ zusätzlich alle Beteiligten in Cc. Danach frei änderbar: Empfänger als Chips mit ×, Vorschläge aus den Beteiligten, neue Adressen eintippen (geprüft, werden Beteiligte). Der Melder darf aus An heraus; mindestens eine Adresse in An; kein Bcc (entschieden). Der Server lehnt Postfächer der Ticket-Bereiche als Empfänger ab.
- **Verlauf** zeigt An und Cc einer Antwort getrennt (neue Spalte `ticket_entries.recipients_cc`, Migration `0093`; ältere Einträge wie bisher).
- **Icons wie im Mailprogramm:** Pfeil zurück (Antworten), Doppelpfeil (an alle), Pfeil nach vorn (Weiterleiten), Notizblatt mit Schloss (interne Notiz), auch an den Einträgen im Verlauf.
- **Erinnerung im Design der Masken:** „Erinnern am“, „Uhrzeit“ und „Stichwort“ nutzen die gemeinsamen Felder (`Field`, neu mit Info-Symbol neben der Beschriftung).
- Neue gemeinsame Komponente `components/MailRecipients.tsx` (Empfängerfeld mit Chips und Vorschlägen). „Kopieren“ am Codeblock der Doku nutzt jetzt das Symbol aus `Icon.tsx`.
- Tests: `test_reply_with_to_and_cc`, Unit-Tests der Antwort, E2E „Mail wird Ticket …“ mit Cc.
- Versehentlich mit 0.147.0 eingecheckte lokale Playwright-Konfiguration `e2e/local.config.ts` entfernt und in `e2e/.gitignore` aufgenommen. Doku: `spec.md`, `datenschutz.md`, Handbuch, `design.md`.

## [0.147.0] – 2026-11-26

### Geändert

- **Doku: Fenster für Live-Baustein, Verweis und Tabelle in der Mitte.** Vorher hing das Fenster an der Schreibmarke und war je nach Platz mal scrollbar, mal nicht. Jetzt steht es immer in der Mitte (am Handy als Blatt von unten), Titel und „Abbrechen“/„Einfügen“ bleiben sichtbar, nur der Inhalt scrollt. Die vier Arten des Live-Bausteins stehen fest im Raster, das Fenster springt beim Wechsel nicht mehr. Auch „Einstellungen“ eines Live-Bausteins öffnet dieses Fenster.

### Abhängigkeiten

- `highlight.js` 11.11.1 → 11.11.2 (Wartungsversion, neueste, die `lowlight` mit `~11.11.0` zulässt). In 0.146.0 war versehentlich 11.11.1 eingetragen.
- Hinweis in `CodeBlock.tsx`, warum `highlight.js` bei 11.11.x bleibt (Vorgabe von `lowlight`).

## [0.146.0] – 2026-11-26

### Hinzugefügt

- **Doku: Codeblöcke mit Sprache und Hervorhebung.** Beim Bearbeiten wählst du oben am Block die Sprache (Text, Bash/Shell, PowerShell, Python, JSON, YAML, XML/HTML, SQL, INI/Config, Dockerfile, Nginx, JavaScript, CSS, Markdown, Diff). Ohne Auswahl einfarbig, keine automatische Erkennung. Beim Lesen zeigt der Block die Sprache und „Kopieren“. Farben über Klassen in hell und dunkel.
- Neue Abhängigkeiten: `@tiptap/extension-code-block-lowlight` 3.34.0 (MIT, passend zum Editor), `lowlight` 3.3.0 (MIT), `highlight.js` 11.11.1 (BSD-3-Clause, Version von `lowlight` vorgegeben, nur die genannten Sprachen eingebunden).
- Tests: Unit-Tests für Sprache, Hervorhebung, Speichern am Block, Lesen und Kopieren; E2E „Codeblock mit Sprache und Hervorhebung“ auf allen Geräten.

## [0.145.0] – 2026-11-26

### Geändert

- **M365-Neuerungen: jede Meldung als eigene Karte.** Innerhalb einer Kategorie stehen die Meldungen als einzelne Karten mit Rand und Abstand auf grauem Grund (statt Raster mit Trennlinien). Ruhiger: Titel dunkel statt als Link-Farbe, Status als Text mit Punkt (blau bei Neu) statt farbigem Badge, nur „Handeln bis …“ bleibt farbig.

## [0.144.1] – 2026-11-26

### Behoben

- **M365-Abruf: Anlegen der UTCM-Aufträge scheiterte mit 400 (BadRequest).** Seit 0.141.0 trug der Name die Workload und die Kennung der Typengruppe (39 Zeichen); UTCM lehnte das ab. Der Name ist jetzt kurz (`Werkbank <JJMMTT> <HHMMSS> <4 Zeichen der Kennung>`, 27 Zeichen), die Typengruppe steht in der Beschreibung (`Werkbank <workload> <Kennung>`, gekürzt). Name und Beschreibung werden vor dem Senden geprüft (höchstens 32 Zeichen, nur Buchstaben, Ziffern, Leerzeichen; die Grenze ist beobachtet, nicht dokumentiert). Alte Aufträge werden nur aufgeräumt, nie übernommen; `JOB_SELECT` liest die Beschreibung mit.
- **Fehlertext bei Ablehnungen von Graph vollständiger:** `graph_error_text()` hängt Validierungsdetails an (`error.details[]`, `errors`-Objekt, `innerError.message`), nur Feldnamen und Meldungen von Graph, weiter auf 300 Zeichen begrenzt, die request-id am Ende.
- Tests für Namen, Beschreibung, Erkennung der Gruppe, Prüfung vor dem Senden und den Fehlertext; `docs/spec.md` (Ablauf mit UTCM) ergänzt.

## [0.144.0] – 2026-11-26

### Geändert

- **Evergreen: Neuerungen von Microsoft 365 ziehen unter Microsoft 365.** Neue Adresse `/m365/neuerungen` (Gruppe „Neuerungen“ › „Nachrichtencenter“ im Bereich Microsoft 365, sichtbar mit den Evergreen-Rollen). Der eigene Bereich „Evergreen“ ist ausgeblendet, bis weitere Software dazukommt. Alte Adressen `/evergreen` und `/evergreen/m365[/<ID>]` leiten um; Links in Aufgaben, Benachrichtigungen, Suche, Startkachel und Handbuch zeigen auf die neue Adresse. Migration 0092 zieht angeheftete und zuletzt besuchte Seiten mit um.
- **Liste nach Kategorien statt Liste und Ansicht nebeneinander.** Acht feste Kategorien (Exchange & Outlook, Teams, SharePoint & OneDrive, Microsoft 365 Apps, Copilot & KI, Sicherheit & Identität, Geräte & Intune, Verwaltung & Allgemein), automatisch aus den Diensten (`modules/evergreen/topics.py`), je Kategorie ein aufklappbarer Abschnitt mit Farbe, Zähler und Zusammenfassung; Filter „Kategorie“ in der Filterzeile. Ein Eintrag ist eine eigene Seite mit Pfad und „Vorherige/Nächste in Kategorie“.

### Hinzugefügt

- **Kategorie von Hand** (`Evergreen.Editor`): `PUT /api/evergreen/entries/{id}/topic` (`null` = automatisch), Spalte `ev_entries.topic` (Migration 0092), Verlauf „Kategorie geändert“, Audit `eintrag.kategorie`. `EntrySummary` liefert `topic` und `topic_manual`.
- Info-Symbol „Kategorie (Neuerungen)“; Handbuch, `docs/spec.md` (8, 8.3, Seitenübersicht), `docs/design.md` und `docs/datenschutz.md` angepasst.

## [0.143.0] – 2026-11-26

### Hinzugefügt

- **Tickets: Erfolge (freiwillig).** Neue Seite Tickets › Meine Erfolge (`/tickets/erfolge`). Standard aus; gezählt wird erst ab dem Einschalten, Ausschalten löscht alles (mit Bestätigung). Sechs Kategorien mit je 30 Stufen (6 Ränge mit je 5), Schwellen bis 6.000 je nach Kategorie gestreckt; Kombi-Erfolge Allrounder und Meisterkranz. Sieben Stile der Abzeichen frei wählbar (Wappen, Neon, Fantasy, Pixel, Flach, Rangabzeichen, Sammelkarte; `achievements/badges.ts`, Animationen entfallen bei reduzierter Bewegung). Vitrine mit bis zu drei Erfolgen; mit „Mitglieder meiner Bereiche“ sehen Personen aus gemeinsamen Bereichen auf der Ticketseite Gesamtstufe und Vitrine (ohne Zahlen). Kurze Einblendung bei neuer Stufe (abschaltbar).
- Backend: `achievements.py`, `achievements_api.py` (`/api/tickets/erfolge`, `/vitrine`, `/gesehen`, `/personen/{oid}`), Migration 0091 (`ticket_achievement_profiles`, `ticket_achievement_events`, `ticket_templates.created_by_oid`). Zählstellen in Lösung, Übergabe, Zusammenführen, Eingang von außen und Antwort/Notiz (`templates`).
- Neue gemeinsame Komponente `components/PreviewChoice.tsx` (Auswahl mit Vorschau).
- Handbuch „Meine Erfolge“, Info-Symbole „Erfolge“, „Sichtbarkeit der Erfolge“, „Meisterkranz“; `docs/spec.md` und `docs/datenschutz.md` ergänzt.
- E2E: Der Erfolge-Test scrollt vor der Barrierefreiheitsprüfung nach oben (auf dem Handy lag die feste Kopfzeile über dem Info-Symbol).

## [0.142.1] – 2026-11-26

### Behoben

- **Ticketliste: Farbpunkte der Bereiche fehlten, Legende ohne Rand.** Der Klassenname `area-dot` war schon für den Aufgaben-Punkt der Navigation vergeben (absolut positioniert); die Punkte sprangen deshalb aus der Legende. Jetzt eigener Name `bereich-punkt`. Die Legende „Bereiche:“ hat denselben Innenabstand wie die Filterleiste.

## [0.142.0] – 2026-11-26

### Hinzugefügt

- **Tickets: Farbe je Bereich.** Neues Feld `ticket_areas.color` (Migration 0090, vorhandene Bereiche bekommen die acht Farben der Reihe nach), neue Bereiche die am wenigsten genutzte Farbe. Die Ticket-Verwaltung wählt sie in den Einstellungen (neue gemeinsame Komponente `components/ColorChoice.tsx`, Punkt mit Namen). In der Liste Streifen am Zeilenanfang, Punkt neben dem Bereichsnamen und Legende; die Farbe ist nie das einzige Merkmal. `/api/tickets/me` liefert `oid` und die Farben, das einzelne Ticket die Farbe seines Bereichs.
- **Tickets: eigene Tickets hervorgehoben und Zahlen in der Auswahl.** Getönte Zeile, fetter Betreff und „Du“ bei der Zuständigkeit; „Offen“, „Mir zugewiesen“ und „Nicht zugewiesen“ zeigen die Anzahl (`stats.unassigned`).

### Geändert

- **Ticket-Verlauf „Von → An“:** Jeder Eintrag zeigt Absender und Empfänger, bei Antworten weitere Empfänger als CC. Eingänge links und weiß, Antworten rechts und blau, interne Notizen gelb („Interne Notiz · nur für das Team“), Weiterleitungen nach außen türkis mit gestricheltem Rand („Weitergeleitet nach außen · der Melder sieht das nicht“, Empfänger mit „(extern)“). Gleichmäßige Abstände im Verlauf.
- **Ticket-Seitenleiste:** „Verschieben nach“ und „Beteiligte hinzufügen“ stehen untereinander (Feld volle Breite, Knopf darunter), nichts wird mehr abgeschnitten; der Bereich steht mit seiner Farbe da.

## [0.141.0] – 2026-11-26

### Behoben

- **M365-Abruf robuster:** Der tägliche Abruf scheiterte komplett, sobald der Download des einen großen UTCM-Auftrags mit 502 abbrach; alle Typen standen dann als Fehler da. Jetzt:
  - ein UTCM-Auftrag je Workload (Präfix `microsoft.<workload>.`), nacheinander, alle Ergebnisse in einem `apply_snapshot`. Scheitert eine Workload, ist der Snapshot „teilweise“, nur ihre Typen fehlen, nichts gilt als entfernt. Das Limit von 12 sichtbaren Aufträgen und das Monatskontingent werden je Workload geprüft.
  - GET-Anfragen an Microsoft Graph werden bei 429/502/503/504, Zeitüberschreitung und Verbindungsfehlern bis zu viermal wiederholt (5/15/45/90 s, `Retry-After` hat Vorrang, höchstens 120 s); POST und DELETE nie. Jede Wiederholung als WARNING im Log, ohne Tenant-Daten. Die Wartefunktion ist injizierbar.
  - Scheitert nur der Download eines fertigen Auftrags, bleibt er bei UTCM stehen; der nächste Lauf übernimmt ihn, wenn er dieselbe Typengruppe betrifft und höchstens 24 h alt ist (Kennung aus Workload und Prüfsumme der Typen im Auftragsnamen). Andere eigene, fertige Aufträge werden gelöscht.
  - Fehlertexte nennen Workload und Schritt (Auftrag anlegen, Status, Zeitüberschreitung, Download, UTCM meldet Fehler), z. B. „Exchange · Download: Microsoft Graph antwortet mit 502 (UnknownError) · request-id …“, gekürzt auf `ERROR_LENGTH`. Auch ein Totalausfall (Kontingent, Anmeldung) steht je Typ in `source_errors`.
  - SharePoint wird immer gelesen, auch wenn UTCM scheitert, mit eigenem Status.
- **Snapshots:** Info-Symbol am Ergebnis erklärt „Teilweise“; ältere Abrufe ohne Text zeigen „Kein Fehlertext gespeichert“. Handbuch (Snapshots) und `docs/spec.md` (Ablauf mit UTCM) beschreiben Gruppen, Wiederholungen und Fehlertexte.

## [0.140.0] – 2026-11-26

### Behoben

- **Doku springt nicht mehr bei kurzer Verbindungsunterbrechung:** Riss die Live-Verbindung ab („Verbindung unterbrochen – Änderungen werden nachgereicht“), wurde der Editor ausgeblendet und nach dem Wiederverbinden neu aufgebaut; die Seite sprang. Jetzt bleibt der Editor stehen, sobald die Seite einmal abgeglichen ist (`useLiveDoc` liefert `ready`). Oben steht weiter der Hinweis, und was du währenddessen schreibst, wird nachgereicht. E2E trennt die Live-Verbindung über eine WebSocket-Weiche und prüft, dass derselbe Editor bleibt.
- **Stern bei Pflichtfeldern wieder neben der Beschriftung:** Eine ältere Regel für Masken (`.settings-form label`, auch in Ticket-Lösung und Doku-Fenstern) stapelte jede Beschriftung, auch die neue `field-label`; der Stern stand darunter in einer eigenen Zeile (z. B. „Posten hinzufügen“).
- **Auswahlpunkte in Auswahlkarten 24 px groß:** Die Radio-Punkte waren 20 px; stand eine Karte beim Scrollen unter dem Seitenkopf, meldete axe die Zielgröße nach WCAG 2.5.8 (E2E IT-Bestand auf dem Handy).
- **Code-Scanning (CodeQL, Log Injection) in `doku/collab.py`:** Der Name der Ausnahme wird vor dem Protokollieren von Zeilenumbrüchen bereinigt, die Seiten-ID als geprüfte UUID geschrieben.

## [0.139.0] – 2026-11-26

### Geändert

- **Auswahl ab 5 Möglichkeiten immer als Suchfeld** (design.md §8, Entwurf „Wann welche Auswahl“). Bis 4 bleibt es bei Knopfleiste bzw. Karten:
  - Daten (`ListChoice`): 1–4 Auswahlkarten, ab 5 Suchfeld mit schwebendem Fenster (vorher ab 11).
  - Feste Werte (`FixedChoice`): einer als Text, 2–4 Knopfleiste, ab 5 Suchfeld (vorher 5–10 Karten).
  - Die Knopfleiste der IT-Tools wird ab 5 Möglichkeiten ebenfalls zum Suchfeld.
  - Neu als Suchfeld:
    - IT-Tools: Sortieren und Ausgabe (Liste bereinigen), Ausgabeformat (MAC), Codec und Paketintervall (VoIP), Format (Passwort-Hash), Netzgröße (Subnetz), JOIN-Art (SQL), Trennzeichen (Passphrase), Größe (Bilder), Schlüsseltyp (CSR), Vollsicherung am (Sicherungsplan), Art des QR-Inhalts
    - Doku: Art bei „Verweis einfügen“
    - Verwaltung: NinjaOne-Region
    - jede Datenauswahl mit 5 oder mehr Einträgen (z. B. Konto)
- Treffer im Fenster tragen ihren Wert als `data-value` (für Tests).

### Behoben

- **Texte laufen nicht mehr heraus:**
  - Karten: Der Auswahlpunkt hat eine eigene Spalte, lange Wörter werden getrennt (notfalls überall). Das Raster hält Karten mindestens 240 px breit (PC höchstens drei Spalten, Handy eine).
  - Knöpfe der Knopfleiste und Treffer im Fenster brechen um und werden höher statt breiter.
- Doku: Fenster an der Schreibmarke (z. B. „Verweis einfügen“) sind höchstens so breit wie der Editor; am Tablet ragten sie rechts heraus und waren abgeschnitten.

## [0.138.0] – 2026-11-25

### Geändert

- **IT-Tools nach design.md §8:** Alle Auswahllisten der Tools sind ersetzt (63 Stellen in 35 Tools). Die neue gemeinsame Komponente `FixedChoice` wählt nach Anzahl:
  - 2–4 Möglichkeiten: Knopfleiste
  - 5–10: Auswahlkarten
  - mehr: Feld mit Echtzeitsuche im schwebenden Fenster, z. B. Präfix im Subnetz-Rechner oder Zeitzone
- „Zeitzone hinzufügen“ sucht direkt im Feld und fügt mit der Wahl hinzu (kein eigener Knopf mehr).
- Im Passwort-Hash heißt die Aktion „Kennwort prüfen“; „Prüfen“ ist der Modus.
- Knöpfe der Knopfleiste tragen ihren Wert als `data-value` (für Tests).

### Behoben

- Doku, Live-Baustein einfügen: Mit wenigen Projekten machten die Auswahlkarten das Fenster an der Schreibmarke höher als den Bildschirm (Tablet). Beim Scrollen verrutschte es, und „Einfügen“ ließ sich nicht treffen. Im Live-Baustein wählst du Bereich, Etage, Raum, Art und Projekt deshalb immer im Suchfeld (`ListChoice` mit `compact`). Ein leeres Feld nennt seine Bedeutung, z. B. „Leer lassen: Alle deine Bereiche“.

## [0.137.0] – 2026-11-25

### Geändert

- **Masken in IT-Bestand, Doku, IT-Projekten und Verwaltung nach design.md §8:**
  - **IT-Bestand:** Gerät erfassen und bearbeiten, Ausmustern, Inventurnummer, Stelle und Arbeitsplatz nutzen `Field`, die Fehlerübersicht mit Links und die haftende Knopfleiste.
    - Art, Modell, Abteilung, Zweck, Vorlage und Grund werden mit `ListChoice` gewählt (Karten oder Suchfeld).
    - Zuordnung, Typ, Verbleib und Ausrichtung des Grundrisses sind eine Knopfleiste.
    - Knöpfe mit Verb: „Änderungen speichern“, „Gerät ausmustern“, „Inventurnummer übernehmen“, „Platz speichern“, „Umbenennen“, „Präfix speichern“, „Nutzungsdauer speichern“.
  - **Doku:**
    - Live-Baustein: Bereich, Etage, Raum, Art und Projekt per `ListChoice`, Status und Zeitraum als Knopfleiste.
    - Neue Seite: Titel mit „*“, Arbeitsbereich per `ListChoice`, Knopf „Seite anlegen“.
    - Einstellungen als Knopfleisten; „Rechte speichern“, „Einstellungen speichern“, „Arbeitsbereich anlegen“.
  - **IT-Projekte:** Neues Projekt und Einstellungen mit `Field`. Status und Art der Person sind eine Knopfleiste. Jour Fixe: „Eintrag speichern“ bzw. „Änderungen speichern“.
  - **Verwaltung:**
    - Als Knopfleiste: Art der KI-Schnittstelle, Größe beim Hochladen, Verschlüsselung der Mail, Resolver in NetBox.
    - NetBox-View per `ListChoice`, NinjaOne-Region als Auswahlkarten.
    - Berechtigungen: „Rechte speichern“.
- `Segmented` kennt Pflicht, Fehler und Kennung; neue E2E-Hilfe `pickChoice` für Karten oder Suchfeld.

## [0.136.0] – 2026-11-25

### Geändert

- **Personen- und Verweis-Auswahl über die gemeinsame Auswahl mit Echtzeitsuche** (design.md §8): Die Personensuche in Entra bei Stellen, Verleih und Vorgängen, das Hinzufügen von Personen in den Doku-Rechten und „Verweis einfügen“ in der Doku nutzen `ComboField`. Treffer stehen im schwebenden Fenster, ↑↓/Enter/Esc gelten. Die Personensuche startet ab zwei Zeichen. Die Art des Verweises wählst du auf Auswahlkarten.
- `ComboField` kennt Kennungen als Text (z. B. Objekt-IDs aus Entra), eine Mindestlänge für die Suche, einen eigenen Text ohne Treffer, Autofokus und Esc zum Schließen eines umgebenden Fensters; während des Tippens steht „Wird gesucht …“.

## [0.135.0] – 2026-11-25

### Geändert

- **Masken in IT-Budget und Tickets nach design.md §8:** Posten, Verträge, Rechnungen, Konten und „Neues Ticket“ mit `Field` (Beschriftung über dem Feld, Pflicht mit „*“, Hinweis und Fehler am Feld), Fehlerübersicht „n Angaben fehlen noch“ mit Links zu den Feldern (geprüft beim Absenden, danach live) und haftender Knopfleiste. Hauptaktionen mit Verb („Posten anlegen“, „Vertrag anlegen“, „Rechnung erfassen“, „Konto anlegen“, „Fristen speichern“, „Vorlage speichern“, „Aufbewahrung speichern“ …).
- **Auswahl nach Anzahl:** Neue gemeinsame Komponente `ListChoice` – bis zehn Möglichkeiten als Auswahlkarten, darüber als Suchfeld mit schwebendem Fenster. Genutzt für Konto (Posten, Monatsposten, Import), IT-Projekt, Budgetposten einer Rechnungsposition (statt Suchfeld plus Auswahlliste), Partner zum Zusammenlegen, Bereich und Kategorie beim neuen Ticket und Lösungsart. Feste kleine Auswahlen (AVV, Kontoart, Eingangsweg, Priorität) als Knopfleiste (`Segmented`).
- Ticket-Ausnahme: „Begründung“ mit „*“ statt „(Pflicht)“, Knopf „Ausnahme setzen“ bzw. „Ausnahme bestätigen“.
- `Field`, `ComboField`, `ChoiceCards`, `AmountFields` und die Listen-Auswahl nehmen eine feste Kennung für die Links der Fehlerübersicht; Auswahlkarten zeigen Hinweis und Fehler.

## [0.134.0] – 2026-11-25

### Neu

- **Suche über Listen mit schwebendem Trefferfenster** (design.md, Abschnitt 8) auf Hardware, Arbeitsplätze, Verleih, Vorgänge, Budgetposten, Verträge, Rechnungen, Evergreen, Zabbix-Hosts, Tickets, Projekte, Gerätezuordnung und Berechtigungen: höchstens fünf Treffer mit Zusatz und Nummer, Klick/Enter öffnet, „Alle n in der Liste“. Beschriftung überall „Suchen“, der Platzhalter sagt, wonach gesucht wird. DNS-Prüfung nur mit Suchfeld (keine Einträge zum Öffnen). `SearchHit` kennt neben `href` auch `onOpen` (Auswahl auf derselben Seite); Treffer sind Optionen ohne verschachtelte Links.

## [0.133.0] – 2026-11-25

### Neu

- **Masken und Suche einheitlich:** neue Regel in `CLAUDE.md` und Abschnitt 8 „Masken und Suche“ in `docs/design.md` (Suche in Echtzeit mit schwebendem Fenster, Feldaufbau, Fehler, Auswahl nach Anzahl der Möglichkeiten, haftende Knöpfe, schwebende Fenster). Gemeinsame Komponenten: `components/Field.tsx` (`Field`, `ChoiceCards`, `ErrorSummary`, `RequiredNote`), `components/ComboField.tsx`, `components/SearchField.tsx`, `components/floating.ts` (Lage über `position: fixed`, klappt nach oben, bleibt unter der Kopfzeile und über der Leiste am Handy), `FormStep` nach `components/FormStep.tsx`.
- **Auswahl mit Suche** (Stellen, Arbeitsplätze, Räume, Geräte, Partner, Verträge, Zabbix-Hosts, Einstellungen in Evergreen) nutzt `ComboField`: Treffer schweben über dem Inhalt statt im Fluss, Zählzeile, Pflicht mit „*“ und `aria-required` statt „(Pflicht)“ im Namen.
- **Suchfelder der `FilterBar`** mit Lupe und „✕“ zum Leeren; das schwebende Trefferfenster (`search.hits`) bauen die Seiten nach und nach ein.

## [0.132.1] – 2026-11-25

### Sicherheit

- **M365, Snapshots:** Export des Stands als JSON und CSV nur noch für Systemadmins (`Werkbank.Admin`); `Config.Reader` und `Config.Reviewer` bekommen 403, die Spalte „Export“ ist für sie ausgeblendet. Der Export enthält alle Einstellungen des Tenants.

## [0.132.0] – 2026-11-25

### Neu

- **IT-Bestand, Reiter „Technik“:** Prozessor (Name, Kerne, Threads) und lokale Laufwerke (Größe, Dateisystem; ohne freien Platz, damit sich die Kenndaten nicht bei jedem Abgleich ändern) kommen aus NinjaOne (`processors`, `volumes` aus `devices-detailed`). Lenovo PSREF steht darunter in einem eingeklappten Bereich und zeigt nur noch Eckdaten, die NinjaOne nicht kennt (Grafik, Bildschirm, Kamera, Mikrofon, Lautsprecher, WLAN, Garantie ab Werk, Support-Ende); alle Merkmale bleiben aufklappbar.
- **Dokumentation, Live-Baustein einfügen:** Vorschau unter den Feldern, die sich 300 ms nach jeder Änderung neu lädt.

### Behoben

- **Dokumentation, Baustein-Menü:** nur noch eine Scrollleiste (die Liste scrollt, das Suchfeld bleibt stehen).
- **Dokumentation, Live-Baustein einfügen:** Auswahlfelder im Design der Werkbank.

## [0.131.0] – 2026-11-25

### Neu

- **IT-Bestand, Lenovo PSREF wieder da, jetzt über die offizielle Schnittstelle** `https://psrefapi.lenovo.com` (`/psref/mobile/model/ModelDetails/{MTM}`). Einschaltbar in der Verwaltung bei NinjaOne (`psref_enabled`, Vorgabe aus). Auftrag `bestand.psref` einmal am Tag für Lenovo-Modelle, deren Name ein Maschinentyp-Modell ist (höchstens 40 je Lauf), erneut nach 30 Tagen (gefunden) bzw. 7 Tagen (nicht gefunden, Fehler). Reiter „Technik“: Name, Status, Link zur PSREF-Seite, Eckdaten (u. a. Prozessor, Arbeitsspeicher, Speicher, Garantie ab Werk, Support-Ende) und alle Merkmale; `POST /api/inventory/hardware/{id}/psref` fragt sofort ab. Gesendet wird nur das MTM. Migration `0089` (Spalten am Modell). Keine Absenderkennung mehr nötig; Monitore vorerst nicht (NinjaOne liefert für sie kein MTM).

## [0.130.0] – 2026-11-25

### Neu

- **Dokumentation, Tabellen:** Beim Einfügen Größe im Raster (bis 6 × 6) und Kopfzeile wählen (vorher fest 3 × 3). Neue Leiste „Tabelle“ mit Gruppen Zeile (darüber, darunter, löschen) und Spalte (links, rechts, löschen), Schalter „Kopfzeile“ (`toggleHeaderRow`), Position der Schreibmarke („Zeile 2, Spalte 3“) und „Tabelle löschen“ mit Bestätigungsdialog. Zelle mit der Schreibmarke umrandet, Zeile und Spalte leicht hinterlegt (ProseMirror-Dekoration). „+ Zeile hinzufügen“ unter und „+“ rechts neben der Tabelle hängen am Ende an. Am Handy eine Leiste unten (Zeile +, Spalte +, Kopfzeile, Mehr …) und ein Blatt mit allen Aktionen.

### Behoben

- **Dokumentation, Baustein-Menü:** höchstens 360 px hoch und innen scrollbar; es steht unter der Zeile, sobald dort mindestens 200 px frei sind, und klappt nur noch nach oben, wenn unten kaum Platz ist (vorher streckte es sich bei kurzen Seiten über die Werkzeugleiste).
- **Handy:** Die Leiste „Schnellzugriff“ wurde beim Platzieren von Menüs nicht erkannt (fest positionierte Elemente haben keinen `offsetParent`).

## [0.129.1] – 2026-11-25

### Behoben

- **Evergreen, Rollout-Phasen aus dem Nachrichtencenter:** Der Zeitplan wird jetzt auch unter „Rollout Schedule“, „Rollout Timeline“ und „Timeline“ gefunden (bisher nur „When this will happen“). Gibt es keinen solchen Abschnitt, zählen Zeilen, die mit einer Phase beginnen („Worldwide:“, „Targeted Release:“, „General Availability:“, „Preview:“ …) und einen Monat nennen. Frühere Termine in Klammern („previously …“) zählen nicht mehr; Beginn und Ende sind der früheste und der späteste Monat der Zeile. „Worldwide“ heißt auf Deutsch „Weltweit“. Auch die KI bekommt diese Abschnitte. Migration `0088` lässt Abschnitte und ungeprüfte Vorschläge aller Meldungen beim nächsten Abruf neu berechnen; geprüfte Werte bleiben.

## [0.129.0] – 2026-11-25

### Neu

- **Benachrichtigungen, eigene Seite:** Die Einstellungen stehen jetzt unter Konto › Benachrichtigungen (`/konto/benachrichtigungen`), erreichbar über das Kontomenü und über „Einstellungen“ in der Glocke. Das Konto zeigt nur noch einen kurzen Hinweis mit Link.
- **Töne:** Für neue Benachrichtigungen in der Glocke kann ein Ton erklingen. Der Ton wird je Bereich gewählt (Glocke, Ping, Zwei Töne, Drei Töne, Sanft, Klopfen, Gong, Dringend oder „Kein Ton“) und lässt sich anhören. Dazu: an/aus (anfangs aus), Lautstärke, Ruhezeit 18–7 Uhr, „nur im Hintergrund“. Kommen mehrere Benachrichtigungen auf einmal, erklingt ein Ton (der Bereich der neuesten); mehrere offene Tabs klingeln nur einmal. Die Töne erzeugt der Browser (Web Audio), die Einstellungen gelten nur für diesen Browser (localStorage), kein Server-Speicher.
- **Benachrichtigungen am Handy:** Statt der Tabelle je Bereich eine ruhige Liste; je Art eine Zeile mit kurzer Zusammenfassung, die Wege klappen als Schalter auf.

## [0.128.1] – 2026-11-25

### Behoben

- **Dokumentation, Baustein-Menü:** Die Seite springt beim Öffnen nicht mehr. Das Menü steht unter der Zeile, wenn dort Platz ist, sonst darüber (nie unter der Kopfzeile); reicht der Platz nirgends, scrollt es innen.
- **Baustein-Menü schließt nicht mehr ungewollt:** Es schließt nur noch, wenn der Fokus innerhalb der Seite woanders hingeht (Klick daneben, Tab), nicht mehr beim Wechsel in ein anderes Fenster oder eine andere App.
- **IT-Bestand:** Die Auswahl „Ausrichtung des Grundrisses“ sieht aus wie die übrigen Formularfelder (vorher kleine Standard-Auswahl des Browsers).

## [0.128.0] – 2026-11-25

### Neu

- **IT-Bestand, Grundriss drehen:** In den Einstellungen der Etage lässt sich die Ausrichtung des Grundrisses in Vierteldrehungen wählen (wie hochgeladen, 90° rechts, 180°, 90° links). Gedreht wird nur beim Anzeigen: Bild, Räume und Plätze bleiben ungedreht gespeichert, Namen bleiben waagerecht; Ziehen, Platzieren und die Lage in Zahlen gelten so, wie man den Grundriss sieht. Ein neues Bild behält die Drehung. `PUT /api/inventory/floors/{id}/plan/rotation`, Migration `0087` (Spalte `rotation` mit Prüfung auf 0/90/180/270), im Audit-Log `grundriss_gedreht`.

### Behoben

- **Bereichsleiste:** Kurznamen wie „Evergreen“, „Monitoring“ oder „Verwaltung“ wurden abgeschnitten, sobald die Leiste scrollte, weil der Scrollbalken Platz nahm. Die Leiste scrollt jetzt ohne sichtbaren Balken und ist etwas breiter.

## [0.127.0] – 2026-11-25

### Geändert

- **Handbuch und Verwaltung im Kontomenü:** Beide stehen nicht mehr in der Bereichsleiste links (bzw. am Handy unter „Alle Bereiche“), sondern im Kontomenü oben rechts; die Verwaltung nur für Admins. Innerhalb der Verwaltung und des Handbuchs bleiben die Seiten im Menü links. Handbuch, Spezifikation und E2E-Tests angepasst.

## [0.126.1] – 2026-11-25

### Behoben

- **Dokumentation, Baustein-Menü:** Das Menü (und die Formulare für Verweis und Live-Baustein) erscheint jetzt direkt unter der Schreibmarke statt oben über dem Text. Bisher sprang die Seite beim Einfügen weiter unten ganz nach oben. Die Seite rückt nur so weit, dass das Menü ganz zu sehen ist.
- **Baustein-Liste:** Die Einträge überlappten sich (Name und Beschreibung liefen ineinander, die Markierung deckte nur die erste Zeile). Jetzt hat jeder Eintrag seine eigene Zeile mit Abstand.

## [0.126.0] – 2026-11-25

> **Vor dem Update:** Neues Docker-Secret `backup_key` anlegen (`deploy/README.md`, Secrets anlegen, Schritt 2b). Ohne die Datei startet Compose nicht.

### Neu

- **Datensicherung (Verwaltung › Datensicherung):** Die Werkbank sichert Datenbank und alle Dateien (Belege, Ticket-Anhänge, Projektdokumente) täglich zur eingestellten Uhrzeit und auf Knopfdruck. Aufbewahrung als Anzahl (Vorgabe 14), Zustand von Schlüssel und Zielordner, vorhandene Sicherungen und letzte Läufe; fehlgeschlagene Läufe melden sich als Benachrichtigung. Auf der Seite steht die Anleitung zum Einrichten, Zurückspielen und Öffnen im Notfall.
- Verschlüsselung mit GnuPG (OpenPGP, AES-256), Passphrase im neuen Docker-Secret `backup_key`. Je Sicherung ein Ordner mit `datenbank.dump.gpg`, `dateien.tar.gpg` und `info.json` (Version, Revision, Prüfsummen).
- Kommando im Container: `python -m werkbank.backup liste | sichern | pruefen NAME | wiederherstellen NAME`. Zurückspielen nur bei angehaltener Werkbank, die Datenbank in einer Transaktion, mit Prüfung von Prüfsummen, Schlüssel und Version vorher.
- Zielordner: Docker-Volume `backups` oder ein Ordner auf dem Host über `WERKBANK_BACKUP_DIR` (z. B. ein NAS-Mount).

### Betrieb

- Image: `gnupg` und `postgresql-client-16` aus der offiziellen Paketquelle von PostgreSQL (Signaturschlüssel aus dem Debian-Paket `postgresql-common`), passend zur Datenbank 16.
- Migration `0086`: Tabelle `backup_runs`.
- CI: Der Docker-Test sichert im gebauten Image, prüft die Sicherung und spielt sie zurück.

## [0.125.1] – 2026-11-24

### Sicherheit

Sicherheitsprüfung nach OWASP ASVS 5.0 Stufe 2 mit unabhängigem Prüfer (Bericht in `docs/security/asvs-l2.md`).

- **Doku-Links mit Backslash abgelehnt (E1/P1):** Ein Link wie `/\example.com` sah intern aus, führte im Browser aber auf eine fremde Seite. Server und Editor lassen in Pfaden keinen Backslash mehr zu, ebenso die Ziele von Benachrichtigungen.
- **Rechte vergeben nur mit frischer Anmeldung (E2):** Rollen in Ticket-Bereichen vergeben und entziehen (auch beim Anlegen eines Bereichs), Personen eines Doku-Arbeitsbereichs ändern und Seitenrechte zurücksetzen verlangen jetzt wie die Verwaltung eine Anmeldung der letzten 15 Minuten. Bisher konnte sich die Ticket- bzw. Doku-Verwaltung ohne erneute Anmeldung selbst Zugriff verschaffen.
- **Abmelden nur per POST (P2):** `GET /auth/logout` meldet niemanden mehr ab; ein fremder Link oder eine Weiterleitung kann so keine Abmeldung erzwingen. Die Oberfläche nutzte schon immer POST.
- **Test-Pfade der Tickets nur in Testumgebungen (E3):** `/api/tickets/test/*` wird in Produktion gar nicht mehr eingebunden (bisher eingebunden, aber mit 404).

## [0.125.0] – 2026-11-24

### Dokumentation

- **Seiten verschieben:** Knopf „Verschieben“ rechts unter „Seite“ mit Dialog für den neuen Platz im selben Arbeitsbereich und die Reihenfolge; Unterseiten wandern mit. Die Schnittstelle gab es schon, die Oberfläche fehlte.

### Sicherheit

- Live-Bearbeitung: Bei einer fehlerhaften Nachricht steht im Log nur noch die Art des Fehlers, nicht dessen Text (CodeQL „Log Injection“, `doku/collab.py`).

## [0.124.2] – 2026-11-24

### Aufräumen

- **Workflow-Engine entfernt** (seit dem Umbau von Evergreen in 0.76 ungenutzt): `core/workflow.py`, Tabellen `workflow_instances` und `workflow_events` (Migration 0085), Abhängigkeit `pyyaml`.
- **Dokumentation:** Die Größengrenze einer Seite (1 Mio. Zeichen im JSON) war festgelegt, wurde aber nicht geprüft; jetzt weist der Server größere Seiten ab.
- Ungenutzte Konstanten und Funktionen entfernt (Backend und Frontend), ebenso die doppelte Einstellung `trusted_proxy_ips` (`TRUSTED_PROXY_IPS` wirkt weiter über das Dockerfile).
- Veraltete Schnittstellen ersetzt: `Result.tuples()` (SQLAlchemy 2.1), `HTTP_422_UNPROCESSABLE_ENTITY` und `HTTP_413_REQUEST_ENTITY_TOO_LARGE` (Starlette); `path_separator` in `alembic.ini`.
- CI: **Betterleaks** statt gitleaks (gitleaks wird nicht mehr weiterentwickelt; gleiches Konfigurationsformat, jetzt `.betterleaks.toml`), Image auf Version 1.10.1 festgelegt statt `latest`.
- `.gitignore`: `*.tsbuildinfo`.

### Abhängigkeiten

- fastapi 0.163.2, SQLAlchemy 2.1.9 (beide mindestens 7 Tage alt).
- TypeScript bleibt bei 6.0: typescript-eslint unterstützt TypeScript 7 noch nicht (`typescript <6.1`). Tiptap 3.35, vitest 5.1.1, jest-dom 8.0 und weitere sind jünger als 7 Tage und kommen mit Dependabot.

## [0.124.1] – 2026-11-24

### Konto, Handbuch und Dokumentation

- **Konto › Meine Rechte** zeigt je Bereich die Stufe aus Verwaltung › Berechtigungen (z. B. „IT-Budget · Verwalten“) statt der internen Rollennamen und des Hinweises auf Entra; die Admin-Gruppe steht als „Verwaltung“ darüber.
- Handbuch: „Für:“ und die Texte nennen Bereich und Stufe statt interner Rollennamen.
- Spec: Rechte von Tickets und Dokumentation nach der Umstellung (0.121.0), Phasen mit allen Bereichen, offener Punkt 16 (Evergreen: BR-Vorlage) hinfällig. README: Bereiche und Stand aktualisiert.

## [0.124.0] – 2026-11-24

### Tickets

- **Favoriten und Geöffnet** unter „Neues Ticket“ (PC, Tablet, im Menü am Handy): zuletzt geöffnete Tickets in fester Reihenfolge, Stern für Favoriten (eigene Gruppe, zählt nicht mit), X zum Entfernen, „Liste leeren“ mit Bestätigung, beide Gruppen aufklappbar. Je Person gespeichert und auf allen Geräten gleich; nur Tickets, die die Person sehen darf (`/api/tickets/leiste`, Migration 0084).
- **Konto › Tickets:** Höchstzahl (5, 10, 15, 25) und Ansicht (kompakt mit Status-Punkt und Legende, normal mit Status) je Konto.
- Ein Ticket öffnet direkt bei der letzten Mitteilung im Verlauf.
- Antworten per Mail: Das Logo aus dem Branding und eingebettete Bilder, die nur im Zitat früherer Mails stehen, kommen nicht mehr als Anhang ins Ticket (sie bleiben in der Original-Mail).

## [0.123.1] – 2026-11-24

### IT-Monitoring

- Die **Admin-Gruppe** allein sieht das IT-Monitoring nicht mehr (Seiten, API, Berichte, Sprung nach Zabbix, Benachrichtigung über DNS-Abweichungen); dafür braucht es die Berechtigung IT-Monitoring „Lesen“ (intern `Monitoring.Reader`).
- Die Einrichtung von Zabbix (bisher IT-Monitoring › Verbindung) steht jetzt unter **Verwaltung › Zabbix** (`/verwaltung/zabbix`).
- „Jetzt prüfen“ beim DNS-Abgleich nur für die Admin-Gruppe mit „Lesen“. Fehler von Zabbix und des DNS-Abgleichs melden sich weiter bei der Admin-Gruppe.

## [0.123.0] – 2026-11-24

### Dokumentation

- **Kommentare an Textstellen** (Phase D3): Text markieren, „Kommentieren“; Antworten, „Erledigt“ und „Wieder öffnen“, eigene Kommentare löschen (mit Bestätigung). Wer lesen darf, darf kommentieren. Die Stelle wird als relative Yjs-Position gespeichert, nicht im Inhalt (`doku_threads`, `doku_comments`, Migration 0083).
- **Erwähnungen** mit `@` (nur Personen mit Leserecht); Benachrichtigungen `doku.erwaehnung` und `doku.antwort` ohne Inhalt.
- **Verweise** auf Tickets, Geräte, Stellen, Arbeitsplätze, Räume, IT-Projekte und Verträge („#“ in der Werkzeugleiste); Titel und Status je lesender Person nach ihren Rechten, sonst „Kein Zugriff“.
- **Live-Bausteine** Ticketliste, Geräteliste, Projektstand und Vertragsfristen mit den Rechten der lesenden Person, neu alle 60 Sekunden.
- **Rückverweise** „In der Dokumentation“ bei Ticket, Gerät, Stelle, Arbeitsplatz, IT-Projekt und Vertrag, nur für Doku-Nutzende und nur lesbare Seiten.
- Info-Symbole `doku.kommentare`, `doku.verweise`; Handbuch: „Kommentare und Erwähnungen“, „Verweise und Live-Bausteine“.

## [0.122.1] – 2026-11-24

### IT-Tools

- **HTML-Editor** startet leer; die Vorlage „Mail-Signatur“ entfällt (Vorlagen: Leer, Tabelle).

## [0.122.0] – 2026-11-24

### IT-Tools

- **HTML-Editor** (Formatter): HTML eingeben, Vorschau daneben (ab Tablet darunter, am Handy umschaltbar), Breiten PC/Tablet/Handy, Vorlagen (Leer, Mail-Signatur, Tabelle), Formatieren, Kopieren, Herunterladen als .html, Leeren mit Bestätigung.
- Vorschau als eigene Seite `GET /api/tools/html-vorschau` mit eigener Sicherheitsrichtlinie (Sandbox ohne gleichen Ursprung, Skript per Hash, CSS inline, Bilder `data:` und mit „Abfragen ins Internet“ auch `https:`); Inhalt per `postMessage`, nie auf dem Server.

### Dokumentation

- spec.md (8a), asvs-l2.md, Handbuch (IT-Tools › Deine Eingaben)

### Tests

- `test_tools_html.py`, `html.test.ts`, E2E `it-tools.spec.ts`

## [0.121.0] – 2026-11-24

### Berechtigungen

- **Rechte in der Werkbank statt App-Rollen in Entra**: Verwaltung › Berechtigungen (ersetzt „Rollen“) mit Stufen je Bereich und Person (Tickets, Dokumentation, IT-Bestand, Gerätezuordnung, IT-Projekte, IT-Budget, IT-Monitoring, M365-Einstellungen, Evergreen, IT-Tools). Tabelle mit Ansicht rechts, unter 1024 px Karten; Ansicht „Nach Bereich“; „Alle Rechte entziehen“ mit Bestätigung; „Person hinzufügen“ sucht in Entra (Collector-App).
- Rechte gelten bei jeder Anfrage aus der Datenbank (`load_session`), Änderungen wirken sofort; Audit `berechtigungen.geaendert` mit vorher/nachher.
- **Einlass über zwei Gruppen**: `ENTRA_ADMIN_GROUP_ID` (Anmeldung und Verwaltung, keine Bereichsrechte) und `ENTRA_ACCESS_GROUP_ID` (Anmeldung), geprüft bei der Anmeldung über `POST /me/checkMemberGroups` (delegiert `User.Read`, transitiv). Ohne eingetragene Gruppen wie bisher über App-Rollen.
- **Einmalige Übernahme** der App-Rollen bei der ersten Anmeldung nach der Umstellung als ganze Stufen; `Werkbank.Admin` wird nicht übernommen. Gespeicherte Rechte der Verwaltung haben Vorrang.
- `GET /api/admin/roles` und `/api/admin/people` entfallen, neu `/api/admin/permissions` (Übersicht, Stufen setzen, Suche in Entra, Person aufnehmen).
- Migration `0082` (`users.permissions`, `is_admin`, `permissions_since`, `permissions_origin`); Info-Symbol „Berechtigungen“.

### Dokumentation

- entra-setup.md (1.4–1.8: Gruppen statt App-Rollen, User.Read, Übergang), spec.md (Kapitel 4, 6.1, 6.1a), inbetriebnahme.md, asvs-l2.md, datenschutz.md, `.env.example`, Handbuch (Rechte im Überblick, Verwaltung › Berechtigungen, Häufige Fragen)

### Tests

- `test_permissions.py` (Stufen, Übernahme, Gruppenregeln, sofortige Wirkung, Verwaltung, Aufnahme aus Entra), `AdminPage.test.tsx`, E2E `verwaltung.spec.ts`

## [0.120.0] – 2026-11-24

### Tickets

- **Wer antwortet, steht in der Mail** (Variante B aus dem Entwurf): Über dem Text einer Antwort „{Name} schreibt“, im Kasten die Zeile „Bearbeitet von“ (bei automatischen Mails die zuständige Person, wenn vergeben). Auch im Textteil der Mail. Absender bleibt das Postfach des Bereichs.

### Tests

- `test_tickets_mail.py` (Name über dem Text und im Kasten, ohne Zuständige keine Zeile)

## [0.119.0] – 2026-11-24

### Dokumentation (Phase D2)

- **Gemeinsam schreiben in Echtzeit**: WebSocket `/api/doku/live/{id}` (Protokoll von y-websocket), im Browser Yjs mit Tiptap (`@tiptap/extension-collaboration`, `@tiptap/extension-collaboration-caret`, `@tiptap/y-tiptap`, `y-websocket`, `y-protocols`), im Server pycrdt (`modules/doku/collab.py`, Umwandlung in `ydoc.py`).
- Server hält je offener Seite ein gemeinsames Dokument, speichert 2 Sekunden nach der letzten Änderung (Stand in `doku_pages.ystate`, Inhalt geprüft mit der Positivliste), verwirft Änderungen von Personen mit Lesen, setzt Namen der Anwesenheit selbst, trennt bei geänderten Rechten, Sperre oder beim Wiederherstellen (Neuladen).
- Anwesenheit („Gerade auf der Seite“) und Cursor anderer mit Namen; Zustand der Verbindung oben rechts. Cursor-Farben ohne style-Attribute (CSP).
- Titel weiter über die API; ganzer Inhalt über die API nur noch mit Revision.
- Dev-Server leitet WebSockets an das Backend weiter (`vite.config.ts`).
- Migration `0081`; Info-Symbol „Live-Bearbeitung“.

### Dokumentation

- spec.md (8f, D2), inbetriebnahme.md (WebSockets am Reverse Proxy, ein Prozess), asvs-l2.md, datenschutz.md, THIRD_PARTY_NOTICES.md, Handbuch

### Tests

- `test_doku_live.py` (echter Server: Abgleich, Rechte, Speichern, Sperre, Positivliste, Wiederherstellen), `doku.test.tsx`, E2E `doku.spec.ts` (zwei Personen gleichzeitig, Lesen live)

## [0.118.0] – 2026-11-24

### Dokumentation (neu, Phase D1)

- **Neuer Bereich „Doku“** (`/doku`) mit App-Rollen `Doku.Nutzer` und `Doku.Admin` (in Entra anzulegen, siehe `docs/entra-setup.md`).
- **Arbeitsbereiche** mit Personen aus Entra (Lesen, Bearbeiten, Verwalten); archivieren; im Seitenmenü der Seitenbaum mit Suche und „Neue Seite“, am Handy als Blatt.
- **Seiten** mit Editor (Tiptap 3.34.0, MIT): Text, Überschriften, Listen, Aufgaben, Hinweis- und Warnkasten, Tabellen, Code, Zitate, Trennlinie, Links; Bausteine über „+ Baustein“ oder „/“. Automatisch gespeichert; Inhalt als JSON mit Positivliste im Server, nie HTML.
- **Eigene Rechte** je Seite (Schloss), gelten auch für Unterseiten; Personen außerhalb des Arbeitsbereichs möglich; Lesen, Bearbeiten, Kein Zugriff.
- **Sperren** und Entsperren durch alle mit Bearbeiten.
- **Versionen**: automatisch nach 5, 10 oder 30 Minuten Bearbeitung (Auftrag `doku.versionen`), benennen, ansehen, wiederherstellen.
- **Papierkorb** 30 Tage (Auftrag `doku.aufraeumen`, löscht auch alte automatische Versionen).
- **Verwaltung** `/doku/verwaltung`: Arbeitsbereiche, Seiten mit eigenen Rechten, Versionen, Papierkorb.
- Migration `0080`; Handbuch „Dokumentation“, Info-Symbole Arbeitsbereich, Eigene Rechte, Gesperrte Seite, Version.

### Dokumentation

- spec.md (8f, Rollen), entra-setup.md (Rollen), asvs-l2.md, datenschutz.md, THIRD_PARTY_NOTICES.md (Tiptap, ProseMirror)

### Tests

- `test_doku.py`, `doku.test.tsx`, E2E `doku.spec.ts`

## [0.117.1] – 2026-11-24

### Tickets

- **Behoben:** Ticket-Mails (Antworten, Status-Mails, Weiterleitungen) kamen in Outlook mit kaputtem Text an („dies=r Zeile“, „=tatus“) und ohne Logo. Ursache: Das MIME für Graph `sendMail` hatte nur LF statt CRLF als Zeilenende, Exchange dekodierte quoted-printable dann nicht. Neu: `mime_bytes()` in `modules/tickets/mailbox.py`.

### Tests

- `test_tickets_mail.py`: MIME für Graph nur mit CRLF, HTML mit Umlauten und Logo lässt sich wieder sauber lesen

## [0.117.0] – 2026-11-24

### IT-Bestand

- **Standortbaum mit zwei Ansichten** statt drei Abständen (0.113.0): „Kompakt“ (eine Zeile, langer Name mit „…“, ganz im Tooltip und für Screenreader, rechts die Zahl darunter, 32 px bzw. 44 px mit dem Finger) und „Ausführlich“ (Vorgabe; ganzer Name, darunter Standorte, Etagen, Räume, freie Plätze, „ohne Grundriss“). Umschalter oben im Baum, gemerkt im Browser; die alte Einstellung wird aufgeräumt.
- Symbole je Ebene (Stadt, Standort, Gebäudeabschnitt, Etage) und „Alles einklappen“.
- `workplaces_free` je Etage in `GET /api/inventory/locations`

### Dokumentation

- spec.md, Handbuch (Standorte)

### Tests

- `test_inventory_staff.py` (freie Plätze im Baum), `locations.test.tsx`, E2E `bestand.spec.ts`

## [0.116.0] – 2026-11-24

### Tickets

- **Bilder in der Nachricht:** In Mails eingebettete Bilder (Content-ID, z. B. aus Outlook im HTML-Teil) werden jetzt wie Anhänge geprüft und abgelegt und in der Reihenfolge der Mail nummeriert; im Text steht an ihrer Stelle „[Bild n]“ als Knopf. Bisher fielen sie weg, und im Text blieben Marken wie „[cid:image001.png@…]“ stehen.
- **Vorschau von Anhängen:** Karten mit Vorschaubild oder Dateityp, „Ansehen“ und „Herunterladen“. Bilder öffnen groß mit Blättern (Knöpfe und Pfeiltasten), PDF im neuen Tab, Textdateien (TXT, CSV, EML) als Auszug der ersten 200 KB; Office-Dateien, ZIP und MSG nur als Download.
  - `GET /api/tickets/{nr}/attachments/{id}?view=true` für Bilder und PDF (inline, nur wenn der Dateianfang passt; Bilder mit Sandbox), `GET …/attachments/{id}/text`
  - `inline_number` und `preview` am Anhang; Migration `0079`

### Dokumentation

- spec.md, datenschutz.md (eingebettete Bilder), asvs-l2.md (Dateien und Anhänge), Handbuch (Verlauf)

### Tests

- `test_tickets_mail.py` (eingebettete Bilder, Vorschau, Rechte), `test_tickets_preview.py`, `tickets.test.tsx`, E2E `tickets.spec.ts`

## [0.115.0] – 2026-11-24

### Tickets

- **Lösung bei „Gelöst“:** Beim Wechsel auf „Gelöst“ (Kopf oder „Status danach“ bei einer Antwort) freiwillig Lösungsart und Lösungstext; wählbar, ob beides in der Mail an den Melder steht oder intern bleibt. Die Lösung steht bei den Angaben zum Ticket und als Eintrag im Verlauf.
  - Lösungsarten je Bereich (Einstellungen › Kategorien, Lösungen und Fristen; `/api/tickets/settings/areas/{id}/solution-types`)
  - Übersicht: „Gelöst nach Lösungsart“ (30 Tage), `solved_by_type` in `GET /api/tickets/stats`
  - Migration `0078`: Tabelle `ticket_solution_types`, Spalten `solution_type_id`, `solution_text`, `solution_public` an `tickets`; beim Anonymisieren wird der Lösungstext gelöscht

### Dokumentation

- spec.md, datenschutz.md (Lösungstext), Handbuch (Arbeitshilfen, Übersicht, Einstellungen), Info-Symbol „Lösung“

### Tests

- `test_tickets_work.py` (Lösungsarten, Gelöst mit Lösung, Mail, Statistik), `test_tickets_mail.py` (Antwort mit Lösung), `tickets.test.tsx`, E2E `tickets.spec.ts` (Gelöst mit Lösung, Lösungsart anlegen)

## [0.114.0] – 2026-11-24

### Mails

- **Ein Aussehen für alle Mails** (`core/mail_layout.py`): Logo und Name, Linie in der Akzentfarbe, Text, Fußzeile mit Text und Datenschutz-Link. Gilt für Ticket-Mails an Melder, Weiterleitungen, Benachrichtigungen und Verleih-Mails.
- **Branding der Plattform** (Verwaltung › Allgemein) bekommt ein **Logo für Mails** (nur PNG; ohne eigenes gilt das helle Logo, wenn es ein PNG ist), eine **Fußzeile** und einen **Datenschutz-Link** (beides freiwillig, Link nur https).
- **Tickets:** Die eigene „E-Mail-Gestaltung“ entfällt. Mails an Melder zeigen unter dem Text einen Kasten mit Ticketnummer, Betreff und Status in Worten (bei einer Antwort mit „Status danach“ der neue Status); die Fußzeile nennt den Bereich, nicht die Werkbank. Weiterleitungen gehen im selben Aussehen raus.
  - Migration `0077`: übernimmt Fußzeile, Datenschutz-Link und Logo der bisherigen Gestaltung ins Branding (nur, wenn dort noch nichts steht) und entfernt die Tabelle `ticket_mail_design`. Die eigene Akzentfarbe der Ticket-Mails entfällt.
  - Entfallen: `GET/PUT /api/tickets/einstellungen/design`, `PUT/DELETE …/design/logo`

### Dokumentation

- spec.md (Tickets, Benachrichtigungen, Verwaltung), security/asvs-l2.md (Branding), Handbuch (Tickets, Verwaltung)

### Tests

- `test_branding.py` (Mail-Logo nur PNG, Fußzeile, Datenschutz-Link), `test_tickets_mail.py` (neues Aussehen, Status, ohne „Werkbank“), `test_notify_channels.py`, `tickets.test.tsx`

## [0.113.0] – 2026-11-24

### IT-Bestand

- **Standortbaum:** Abstände einstellbar (kompakt, normal, weiträumig), direkt oben im Baum; der Browser merkt sich die Wahl (`werkbank-standortbaum-abstand`). Mit dem Finger bleiben Einträge auch kompakt mindestens 44 px hoch.

### Behoben

- **Standortbaum:** Seit 0.109.0 fehlten drei Regeln des Baums (Zeile mit Name und Anzahl, Hover, Hervorhebung der Auswahl); die gewählte Etage bekam dazu das Raster der Raumliste, und ihr Name brach seltsam um. Die Regeln sind wiederhergestellt.

### Dokumentation

- Handbuch: Standorte (Abstände im Baum)

### Tests

- `locations.test.tsx`: Abstände im Baum

## [0.112.0] – 2026-11-24

### Evergreen

- Status in der Liste als Auswahl unter der Suche statt seitlich scrollender Chips (`FilterBar` mit `statusSelect`, Regel „Filter-Chips nie seitlich scrollen“ in design.md)

### Tests

- E2E-Helfer `chooseStatus`/`expectStatus` erkennen die Auswahl auch am Computer

## [0.111.0] – 2026-11-24

### IT-Bestand

- **Lenovo PSREF entfernt**, solange es keinen Zugang zur offiziellen Schnittstelle gibt: kein täglicher Abruf mehr, kein Block im Reiter „Technik“, keine Einstellungen dazu in der Verwaltung bei NinjaOne.
  - Gelöscht: `psref.py`, `psref_sync.py`, Auftrag `bestand.psref`, Endpunkt `POST /api/inventory/hardware/{id}/psref`
  - Migration `0076`: entfernt die Spalten `psref_*` an `inventory_models`, offene Aufträge `bestand.psref` und die Schlüssel `psref_enabled` und `psref_user_agent` aus den NinjaOne-Einstellungen. Die gespeicherten technischen Daten gehen dabei verloren.

### Dokumentation

- spec.md, datenschutz.md (Lenovo PSREF als Empfänger entfernt), security/asvs-l2.md und Handbuch angepasst

### Tests

- `test_inventory_psref.py` und die PSREF-Tests im Frontend entfernt

## [0.110.1] – 2026-11-24

### Behoben

- **Raumliste:** „Raum suchen“ und „Zeigen“ hatten nicht das Aussehen der übrigen Such- und Auswahlfelder (im Dunkelmodus deutlich zu sehen). Sie nutzen jetzt die Felder der Filterleiste.

## [0.110.0] – 2026-11-23

### IT-Bestand

- **Pool-Arbeitsplatz** als dritter Typ neben Einzel und Geteilt: gehört absichtlich keiner Stelle (z. B. Desk-Sharing, Gast, Schulung), mit **Zweck** (Pflicht, Stammdaten) und freiwilliger **verantwortlicher Abteilung**. Zählt nie als „frei“ (Filter „Frei“, Raumliste). Neuer Filter „Pool“, Suche über Zweck und Abteilung.
  - Migration `0075`: Tabelle `inventory_workplace_purposes` mit Vorschlägen (Desk-Sharing, Gast, Schulung, Besprechung), Spalten `pool`, `purpose_id`, `department_id` an `inventory_workplaces`
  - Stammdaten: neuer Bereich „Zwecke für Pool-Arbeitsplätze“ (`/api/inventory/purposes`). Abteilungen zählen und sperren das Löschen auch bei Pool-Arbeitsplätzen.
  - Bestehende Arbeitsplätze ohne Stelle bleiben „frei“ und werden von Hand umgestellt.

### Dokumentation

- spec.md und Handbuch (Arbeitsplätze, Stammdaten), Info-Symbol „Pool-Arbeitsplatz“

### Tests

- `test_inventory_staff.py` (Pool: Prüfungen, Filter, Raumliste, Stammdaten, Rückstufung), `staff.test.tsx` (Maske Pool)

## [0.109.0] – 2026-11-23

### IT-Bestand

- **Neue Raumliste neben dem Grundriss** (`modules/inventory/RoomList.tsx`): Je Raum stehen Name, Beschreibung, belegte und freie Arbeitsplätze und Geräte. Gesucht wird über Name, Beschreibung und Personen. Statt Filter-Chips gibt es die Auswahl „Zeigen“ mit Anzahl. Ab 13 Räumen bildet die Liste zuklappbare Gruppen nach dem Anfang der Raumnummer. Die Liste hat keinen eigenen Scrollbalken mehr und ist breiter (22 rem).
- **Beschreibung am Raum** (`description`, Migration `0074`), freiwillig, im Raum zu bearbeiten. Beim Verschieben im Grundriss bleibt sie erhalten.
- `RoomOut` mit `workplaces`, `workplaces_free` und `people`

### Dokumentation

- design.md: Regel „Filter-Chips nie seitlich scrollen“ (passt eine Reihe nicht in eine Zeile, wird der Filter zur Auswahl mit Anzahl)
- spec.md und Handbuch (Standorte)

### Tests

- `test_inventory_staff.py` (Beschreibung, Belegung je Raum), `roomlist.test.tsx` (Raumnummer, Gruppen, Suche, Auswahl), `locations.test.tsx`

## [0.108.0] – 2026-11-23

### IT-Bestand

- **Lenovo PSREF wieder abrufbar:** Lenovo lehnt Abrufe ohne Browser-Kennung mit 403 und der Seite „PSREF page not found“ ab; die offizielle Schnittstelle `psrefapi.lenovo.com` verlangt eine Anmeldung. Neu ist die Einstellung „Absenderkennung für PSREF“ in der Verwaltung bei NinjaOne (`psref_user_agent`, leer: Kennung der Werkbank). Die Kennung steht nicht im Code.
- **Grund eines Fehlers sichtbar:** am Modell gespeichert (`psref_error`, Migration `0073`), im Reiter „Technik“ angezeigt, im Protokoll (`grund`) und als Warnung im Log; bei der Ablehnung durch Lenovo mit Hinweis auf die Absenderkennung

### Betrieb

- Das Backend gibt Meldungen der Werkbank (`werkbank.*`) ab `LOG_LEVEL` im Container-Log aus; bisher gingen Hinweise und Warnungen aus Anfragen verloren

### Dokumentation

- spec.md, datenschutz.md, Handbuch (IT-Bestand, PSREF)

### Tests

- `test_inventory_psref.py` (Absenderkennung, Erkennen der Ablehnung, Fehlergrund in Ansicht und Protokoll, Einstellung), `inventory.test.tsx`, `cases.test.tsx`

## [0.107.0] – 2026-11-23

### Oberfläche

- **Ansicht rechts ohne eigenen Scrollbalken:** Seiten mit Liste und Ansicht (IT-Budget, IT-Bestand, Verleih, Evergreen, Zabbix), M365-Seiten mit Detail und die Angaben im Ticket laufen mit der Seite mit und bleiben stehen, sobald ihr Ende sichtbar ist (`components/stickyPanes.ts`; CSS ohne `max-height`/`overflow` an `.case-main`, `.split-detail`, `.ticket-side`)

### IT-Budget

- Betragseingabe ohne Schnellwahl der Steuersätze; das Feld steht weiter mit 19 % vor

### Behoben

- **Auswahl mit Suche** (z. B. Stelle oder Arbeitsplatz am Gerät): Die Trefferliste wurde vom umgebenden Kasten abgeschnitten und schloss sich beim Klick auf ihre Scrollleiste. Sie steht jetzt im Fluss unter dem Feld und bleibt beim Scrollen offen.

### Dokumentation

- design.md (Liste und Ansicht), Handbuch (Steuersatz)

### Tests

- `stickyPanes.test.ts`, `budget.test.tsx` angepasst

## [0.106.0] – 2026-11-23

### IT-Budget

- **Beträge einheitlich netto oder brutto:** Budgetposten, Vertrag und Rechnungsposition haben dieselbe Eingabe (`AmountFields`): Umschalter „Ich trage ein: Netto | Brutto“, freier Steuersatz mit Schnellwahl 19/7/0 %, der andere Wert steht sofort darunter
  - Budgetposten speichern Netto und Steuersatz (`net_cents`, `tax_rate_bp`, Migration `0072`; bestehende Posten: 19 %, Netto aus dem Brutto gerechnet); Netto, Steuersatz und Brutto müssen auf 1 Cent passen
  - Vertrag nimmt wahlweise `gross_cents`; das Netto rechnet der Server
  - `net_from_gross` liegt jetzt in `contracts.py` und wird auch vom Import genutzt
- **Vertragsmaske:** Posten mit einem anderen Vertrag stehen nicht mehr zur Wahl; ein Hinweis nennt die Zahl
- **PDF-Symbol** an Budgetposten (Liste, Ansicht), Rechnungen (Liste) und Rechnungspositionen; Posten und die Posten eines Vertrags liefern dafür `invoices` mit
- **Eigene Adressen** `/budget/posten/{id}` und `/budget/rechnungen/{id}` (mit `?jahr=`); die Ansicht folgt der Adresse
- **„Link kopieren“** in den Ansichten von Posten, Rechnung und Vertrag und **„Verknüpft“** mit Sprüngen: Posten → Vertrag, Rechnungen; Rechnung → Posten, deren Verträge; Vertrag → Posten, deren Rechnungen; je Eintrag Link kopieren und PDF

### Dokumentation

- spec.md (Budgetposten netto, Verträge, Rechnungen, Links und Verknüpfungen, Beleg), Handbuch (Begriffe, Budgetposten, Rechnungen, Verträge, neues Thema „Links und Verknüpfungen“), Info-Symbol „Netto oder Brutto“

### Tests

- `test_budget.py` (Netto/Brutto mit freiem Steuersatz an Posten und Vertrag, `invoices` am Posten), `budget.test.tsx` (Betragseingabe, Vertragsmaske, Links, PDF, Link kopieren), E2E `budget.spec.ts` angepasst

## [0.105.0] – 2026-11-23

### IT-Monitoring

- **Zabbix-Übersicht neu aufgebaut** nach dem freigegebenen Entwurf:
  - Gesamtstand als farbige Karte (grün, gelb, rot) mit Aufzählung und dem am meisten betroffenen Standort, daneben „Hosts erreichbar“ und „Zu erledigen“
  - offene Probleme als Balken nach Schweregrad; ein Klick filtert die Liste
  - Standorte als Kacheln mit einem Kästchen je Host (Farbe = schlimmster offener Zustand, nicht erreichbar umrandet, Wartung grau); ein Klick filtert
  - „Letzte 24 Stunden“: offene Probleme je Stunde (neue Tabelle `mon_zbx_problem_hours`, Migration `0071`, 48 Stunden)
  - ohne Einrichtung nur der Hinweis
- API: Übersicht liefert zusätzlich `site_health` und `history`

### Dokumentation

- spec.md (Übersicht, neue Tabelle), Handbuch (Übersicht), Info-Symbole „Gesamtstand“ und „Letzte 24 Stunden“

### Tests

- `test_monitoring_zabbix.py` (Standorte, Verlauf, Aufbewahrung), `zabbix.test.tsx`, E2E `monitoring.spec.ts` mit nachgebildeter Übersicht (axe auf allen Profilen)

## [0.104.2] – 2026-11-23

### Behoben

- **Zabbix:** Probleme von abgeschalteten Triggern, Items oder Hosts erschienen weiter in Übersicht, Hosts und Zählern. `problem.get` liefert sie, solange das Problem in Zabbix offen ist; die Werkbank fragt die Trigger jetzt mit `monitored` ab und lässt Probleme ohne überwachten Trigger weg, wie die Problemansicht in Zabbix.

### Tests

- `test_monitoring_zabbix.py`: Problem eines abgeschalteten Triggers wird nicht übernommen, `trigger.get` mit `monitored`

## [0.104.1] – 2026-11-23

### Behoben

- **Anrede durchgehend per du:** Begrüßung auf der Startseite mit Vornamen („Guten Morgen“, „Hallo“, „Guten Abend“ statt „Guten Tag“ mit vollem Namen); Hinweise und Fehlermeldungen in Oberfläche und Backend von der Grundform („Bitte einen Namen eintragen.“) auf du („Bitte trag einen Namen ein.“); Schritte im Handbuch auf du
- **Ticket-Mails:** Die Zeile über der Antwort heißt jetzt „Bitte antworte oberhalb dieser Zeile.“; Antworten auf ältere Mails mit der früheren Zeile werden weiter richtig abgeschnitten

### Tests

- `user.test.ts` (Vorname), `test_tickets_mail.py` (frühere Zeile), angepasste Texte in Unit- und E2E-Tests

## [0.104.0] – 2026-11-23

### Listen

- **IT-Bestand: Hardware, Stellen und Arbeitsplätze seitenweise:** Suche und Filter im Backend, je Abruf 50 Einträge mit „Mehr anzeigen“; die stille Obergrenze von 5000 Einträgen entfällt. Arbeitsplätze bekommen eine Suche. `GET /api/inventory/hardware|positions|workplaces` liefern `{items, total}` (Hardware dazu `kinds`), Löschen von Stelle und Arbeitsplatz liefert nur noch `{id}`
- **Auswahl mit Suche statt langer Auswahllisten:** am Gerät Raum und „Zugeordnet zu“ (Stelle oder Arbeitsplatz), im Budget Vertragspartner, Rechnungssteller, Vertrag am Posten und Partner beim Import (neue Komponente `ListPicker`); die Gerätemaske lädt nicht mehr alle Standorte, Stellen und Arbeitsplätze
- **Tabellen ohne eigenen Scrollbalken:** Listen mit Ansicht daneben (Vorgänge, Verleih, Evergreen, Zabbix-Hosts, Budgetposten, Rechnungen, Verträge) stehen in voller Länge und scrollen mit der Seite; Spaltenköpfe haften unter der Kopfzeile, die Ansicht daneben bleibt stehen
- **Gerätezuordnung:** Hinweis, wenn nur die neuesten 500 von mehr Geräten angezeigt werden (`total` in der Liste)
- **Weitere anzeigen** (neue Komponente `ShowMore`): Rollen je Person (50), Budget-Importe (20), Subdomains im DNS-Werkzeug (200, dazu „Alle anzeigen“; Kopieren und CSV weiter mit allen)

### Dokumentation

- design.md und spec.md (Liste scrollt mit der Seite), Handbuch (Hardware, Gerät erfassen, Arbeitsplätze)

### Tests

- `test_inventory.py`, `test_inventory_staff.py`, `test_devices_api.py`, `inventory.test.tsx`, `staff.test.tsx`, `budget.test.tsx`, `devices.test.tsx`, `ShowMore.test.tsx`

## [0.103.0] – 2026-11-22

### Tickets

- **Ticketseite nach neuem Entwurf:** Kopf mit Status-Kennzeichen und den Aktionen Mir zuweisen, Zusammenführen (jetzt eigener Knopf) und Weiterleiten; Angaben als Karten Ticket · Melder · Im IT-Bestand · Aufbewahrung, am PC rechts, auf Tablet und Handy als eingeklappter Block „Angaben“ mit Kurzfassung
- **Antworten** nur an den Melder oder **an alle** (Beteiligte in Kopie); Wechsel im offenen Antwortfeld; Empfänger stehen am Eintrag; automatische Mails gehen nur an den Melder
- **Weiterleiten** einer Nachricht oder der ursprünglichen Meldung aus dem Postfach des Bereichs, mit Text und wählbaren Anhängen; interner Eintrag im Verlauf; Antworten darauf als „Antwort von extern“ (Status bleibt, keine neuen Beteiligten); Antworten von Beteiligten als „von Beteiligten“
- Rolle **„Nur lesen“ entfernt**; bestehende Einträge dieser Rolle werden gelöscht (Migration `0070`)
- **„Gerät verknüpfen“ entfernt**; die Verknüpfung wird aus der Datenbank gelöscht (Migration `0069`), Geräte des Melders stehen weiter unter „Im IT-Bestand“
- Am Handy kurze Beschriftungen der Knöpfe unten („Antworten“, „An alle“, „Notiz“)

### Dokumentation

- spec.md, datenschutz.md, Handbuch (Ticketseite, Rollen), Info-Symbole

### Tests

- `test_tickets_mail.py` (an alle, Weiterleiten, Antworten von außen), `tickets.test.tsx`, E2E `tickets.spec.ts`

## [0.102.0] – 2026-11-22

### Tickets

- **Einstellungen in Reitern** wie im Entwurf: Bereiche · Kategorien und Fristen · E-Mail-Eingang · E-Mail-Gestaltung (nur Ticket-Verwaltung) · Textbausteine · Aufbewahrung · Rollen; eigene Adressen je Reiter (`/tickets/einstellungen/<reiter>?bereich=`); Bereichsauswahl statt langer Seite; „Rollen und Protokoll“ ist jetzt der Reiter „Rollen“ (Menüpunkt entfällt)
- **Melder im IT-Bestand:** Block „Im IT-Bestand“ am Ticket mit Stelle, Abteilung, Arbeitsplätzen, Geräten und offenen Verleihen (Zuordnung Mailadresse = UPN), nur mit Rechten im IT-Bestand
- **Tickets der Person** auf der Seite einer Stelle im IT-Bestand (`GET /api/tickets/by-position/{id}`), fremde Bereiche nur als Anzahl
- **Geräte ohne Schalter je Bereich:** sichtbar mit Rechten im IT-Bestand, verknüpfen zusätzlich mit „Bearbeiten“; Optionen „Nur diese Arten“, „Geräte des Melders vorschlagen“, „Tickets beim Gerät zeigen“ entfallen; Migration `0068`
- **Melder aus Entra** beim Anlegen (`GET /api/tickets/people`): Vorschläge ab zwei Buchstaben, Auswahl übernimmt die Mailadresse; freie Eingabe bleibt
- Link der Benachrichtigung „Neue Mail zu prüfen“ führt direkt zum Reiter E-Mail-Eingang des Bereichs

### Dokumentation

- spec.md, datenschutz.md, Handbuch (Einstellungen, Arbeitshilfen, Liste), Info-Symbole

### Tests

- `test_tickets_inventory.py`, `tickets.test.tsx`, E2E `tickets.spec.ts` (Reiter, Melder im IT-Bestand)

## [0.101.0] – 2026-11-22

### Tickets (Phase 4: Betrieb)

- **Übersicht** (`/tickets/uebersicht`, Startseite des Bereichs) mit Kennzahlen (offen, mir zugewiesen, neu und frei, wartet, Erinnerung, gelöst in 30 Tagen; mit Fristen überfällig und eingehalten), Listen „Mir zugewiesen“ und „Neu und nicht zugewiesen“, Eingang nach Weg und offen nach Kategorie; `GET /api/tickets/stats`
- **Export als Excel** der gefilterten Liste, nur für die Bereichsverwaltung und nur aus ihren Bereichen, ohne Texte; jeder Export im Protokoll; `GET /api/tickets/export`
- **Aufbewahrung:** Vorgabe der Ticket-Verwaltung (Standard aus), Abweichung je Bereich, anonymisieren oder vollständig löschen nach Monaten oder Jahren ab dem Schließen; Vorschau „Beim nächsten Lauf betroffen“ vor dem Speichern; täglicher Auftrag `tickets.aufbewahrung` mit Protokoll der Läufe
- **Ausnahmen** je Ticket mit Begründung durch die Bereichsverwaltung, ein Jahr gültig, Benachrichtigung 30 Tage vor Ende (`tickets.ausnahme`), ohne Bestätigung verfallen
- Anonymisierte Tickets lassen sich nicht mehr ändern; eine Mail mit ihrer Nummer wird ein neues Ticket
- **Rollen und Protokoll** (`/tickets/protokoll`): Rollen je Bereich und Protokoll des Moduls
- **Fristen je Bereich** für „Letzte Eingänge“ ohne Ticket (Vorgabe 90 Tage, Wartungslauf) und „Zu prüfen“ ohne Entscheidung (Vorgabe 30 Tage, beim Abruf in „Ignoriert“ verschoben)
- Benachrichtigung `tickets.pruefen` an die Bereichsverwaltung bei neuen Mails unter „Zu prüfen“ (nur Bereich und Link)
- Migration `0067`

### Intern

- Excel-Schreiber von `modules/budget/xlsx.py` nach `core/xlsx.py` verschoben (gemeinsam für IT-Budget und Tickets); kein neues Paket

### Dokumentation

- spec.md (Stand T4, Entscheidungen), datenschutz.md, Handbuch (Übersicht; Aufbewahrung, Export und Protokoll), Info-Symbole

### Tests

- `test_tickets_ops.py`, `tickets.test.tsx`, E2E `tickets.spec.ts` (Übersicht, Aufbewahrung mit Ausnahme, Export, Protokoll)

## [0.100.0] – 2026-11-22

### Tickets (Phase 3: Arbeitshilfen)

- **Kategorien** je Bereich mit vorgeschlagener Priorität; Auswahl beim Anlegen und am Ticket; Endpunkt für Mitglieder `GET /api/tickets/areas/{id}/categories`
- **Fristen (optional)** je Bereich und Priorität für erste Reaktion und Lösung, in Arbeitszeit (Wochentage, Uhrzeiten, `TICKETS_TIMEZONE`); Pause bei „Wartet auf Rückmeldung“; Benachrichtigung bei 80 % an die zuständige Person, bei Überschreitung an die Bereichsverwaltung; auf Wunsch Mail an den Melder bei verpasster Frist; ohne Fristen erscheint nirgends eine Frist
- **Erinnerung** als Status mit Zeitpunkt (Vorgabe 08:00) und Stichwort, erst nach „Bestätigen“; Auftrag `tickets.erinnerungen` alle 5 Minuten
- **Übergabe:** „Person benachrichtigen“ beim Zuweisen an andere; Benachrichtigungen `tickets.neu`, `zugewiesen`, `antwort`, `erinnerung`, `frist_bald`, `frist_ueberschritten` über Glocke, Mail, Teams und Push, nur mit Nr. und Link
- **Zusammenführen** mit Vorschlägen und Suche, Bestätigung, optional Mail an den Melder; Einträge mit „aus T-…“; spätere Mails landen im Ziel
- **Geräte (optional):** Ticket mit Hardware aus dem IT-Bestand verknüpfen (Suche, Geräte des Melders zuerst); Tickets zum Gerät im IT-Bestand
- **Textbausteine** für Antworten und Notizen mit Platzhaltern und „Status danach“; Einfügen im Antwortfeld über `/kürzel`; Vorschau samt Signatur in den Einstellungen
- Liste mit Spalten Kategorie und Frist (nur wenn vorhanden) und Hinweis „überfällig“
- Migration `0066`

### Dokumentation

- spec.md (Stand T3), datenschutz.md, Handbuch (Arbeitshilfen), Info-Symbole, `deploy/.env.example` (`TICKETS_TIMEZONE`)

### Tests

- `test_tickets_work.py`, `tickets.test.tsx`, E2E `tickets.spec.ts` (Zusammenführen, Textbaustein, ohne Fristen keine Frist, Einstellungen)

## [0.99.0] – 2026-11-22

### Tickets (Phase 2: E-Mail)

- **E-Mail-Eingang** je Bereich über Microsoft Graph (App „Werkbank Tickets“, per RBAC auf die Ticket-Postfächer beschränkt), Abruf alle 5 Minuten (`tickets.postfaecher`): neue Mail → neues Ticket, Antworten über `[#T-…]` im Betreff oder `In-Reply-To`/`References`, Personen in Kopie werden Beteiligte
- Nur der neue Teil einer Antwort; Zitate eingeklappt; HTML wird in Text umgewandelt; Original als .eml am Ticket
- Filter: Abwesenheit, Unzustellbar, Newsletter, Sperrliste, Schleifenschutz (10 je Absender und Stunde); externe Absender annehmen, unbekannte prüfen („Zu prüfen“) oder ablehnen
- Anhänge: Positivliste je Bereich, Prüfung am Inhalt, Größengrenze; entfernte Anhänge mit Hinweis; Download nur als Anhang
- Ordner „Verarbeitet“ und „Ignoriert“, endgültiges Löschen nach 30 bzw. 7 Tagen; Message-ID gegen doppelte Verarbeitung
- Antwort auf geschlossene Tickets: wieder öffnen innerhalb von X Tagen, immer, oder neues Ticket mit Bezug
- **Antworten an den Melder** aus dem Postfach des Bereichs mit „Status danach“; Eingangsbestätigung und automatische Mails je Bereich; HTML und Text, Logo eingebettet, „Bitte oberhalb dieser Zeile antworten.“
- **E-Mail-Gestaltung** (Ticket-Verwaltung): Akzentfarbe, Logo, Fußzeile, Datenschutz-Link; je Bereich Absendername, Titel, Signatur
- Protokoll „Letzte Eingänge“; Migration `0065`
- Worker bindet das Volume der Belege ein (Anhänge)

### Dokumentation

- entra-setup.md (4b: App „Werkbank Tickets“, RBAC für Anwendungen), spec.md, datenschutz.md, Handbuch (E-Mail), Info-Symbole, `.env.example`, `docker-compose.yml`

### Tests

- `test_tickets_mail.py`, `tickets.test.tsx`, E2E `tickets.spec.ts` (Mail → Ticket, Antwort, geschlossenes Ticket, Notiz ohne Mail, Einstellungen)

## [0.98.0] – 2026-11-22

### Verwaltung

- **Berechtigungen für den Abruf prüfen** (Verwaltung › Verbindungen, `POST /api/admin/collector/check`): Rechte der Collector-App aus ihrem Token und die Anwendungsberechtigungen des Dienstprinzipals von UTCM je Typ aus `COLLECTOR_RESOURCES`; fehlende Rechte mit den betroffenen Typen. Entra-Rollen werden nicht geprüft (Hinweis). Audit `rechte_geprueft`

### Dokumentation

- spec.md (7.1), entra-setup.md (`Application.Read.All`), Handbuch (Verwaltung), Info-Symbol

### Tests

- `test_m365_permissions.py`, `CollectorCheck.test.tsx`, E2E in `verwaltung.spec.ts`

## [0.97.0] – 2026-11-22

### Tickets (neu, Phase 1)

- Neues Modul **Tickets** (spec.md 8e): Bereiche (z. B. Abteilungen) mit Rollen je Bereich: Bereichsverwaltung, Bearbeiten, Nur lesen; vergeben an Entra-Gruppen (Objekt-ID) oder einzelne Personen
- Gruppenmitgliedschaft serverseitig über Microsoft Graph (`transitiveMemberOf`, Zwischenspeicher `TICKETS_MEMBERSHIP_CACHE_MINUTES`, Vorgabe 5); stündlicher Abgleich der Gruppenmitglieder (`tickets.gruppen`); kein Gruppen-Claim
- Neue App-Rollen `Tickets.Nutzer` (nur Anmeldung) und `Tickets.Verwaltung` (Bereiche, Postfächer, Rollen; kein Zugriff auf Tickets)
- Tickets von Hand erfassen (Anruf, von Hand), Liste mit Suche und Auswahl, Ticketseite mit festem Kopf, Verlauf (Meldung oben, letzte vier Einträge), interne Notizen, Priorität, Beteiligte, Verschieben in einen anderen Bereich
- Status und Zuständigkeit gelten erst nach „Bestätigen“ (Zusammenfassung, „Verwerfen“, Übergabenotiz); Schutz vor gleichzeitigen Änderungen (409)
- Zuweisung neuer Tickets „wer zuerst übernimmt“ oder „reihum“; Gelöst → Geschlossen nach 5 Tagen (`tickets.wartung`)
- Fremde Tickets ergeben 404; Protokoll des Moduls (`ticket_audit`, 3 Jahre) und Audit-Log
- Migration `0064`

### Dokumentation

- spec.md (8e, Rollen, Phasen), entra-setup.md (App-Rollen, `GroupMember.Read.All`), datenschutz.md, Handbuch „Tickets“, Info-Symbole, `.env.example`

### Tests

- `test_tickets.py`, `tickets.test.tsx`, E2E `tickets.spec.ts`

## [0.96.0] – 2026-11-22

### M365-Konfiguration

- **Snapshots kürzer:** Die Seite zeigt zuerst die letzten 10 Abrufe, „Weitere 10 anzeigen“ lädt nach (`GET /api/m365-config/snapshots?limit=&offset=`)
- Quellen je Abruf als Zusammenfassung (vollständig, mit Fehler); die Fehler sind aufklappbar und nach fehlender Berechtigung des Dienstprinzipals von UTCM gruppiert
- **Aufbewahrung der Abrufe:** Abrufe ohne Änderungen werden nach `COLLECTOR_SNAPSHOT_KEEP_DAYS` Tagen gelöscht (Vorgabe 90, 0 = nie); Abrufe mit Verlauf und die letzten 10 bleiben. Audit `snapshots_bereinigt`

### Dokumentation

- spec.md (7.1), Handbuch (Snapshots), `.env.example`

### Tests

- `test_m365_versioning.py` (Aufbewahrung), `test_m365_api.py` (seitenweise), `SnapshotsPage.test.tsx`, `snapshotSources.test.ts`

## [0.95.0] – 2026-11-22

### IT-Bestand

- **Statistik neu aufgebaut** (nach dem klickbaren Entwurf): sechs Kennzahlen, die ihren Bereich öffnen; Bereiche Überblick, Alter & Erneuerung, Standorte & Arbeitsplätze, Verleih, Ausmusterung und Datenqualität; Filter nach Hersteller, Art, Standort und Abteilung; Klick auf einen Balken filtert die Seite; je Auswertung Balken oder Tabelle statt Kreis; Druckansicht
- Neue Auswertungen: Hersteller, Erneuerungsbedarf je Geschäftsjahr und überfällig nach Art, Ausstattung der Arbeitsplätze, freie Geräte im Lager, Stellen mit und ohne Hardware, am häufigsten verliehene Arten, Pünktlichkeit der Rückgabe und Dauer, Verbleib und Datenträger-Löschung bei der Ausmusterung, fehlende Angaben, nicht online in NinjaOne, Lücken aus dem Zabbix-Abgleich; Betriebssysteme ohne Herstellersupport hervorgehoben
- **Nutzungsdauer je Hardware-Art** in den Stammdaten (`PUT /api/inventory/kinds/{id}/lifetime`, Migration `0063`)
- API `GET /api/inventory/statistics` liefert jetzt Kennzahlen und Bereiche (`kpis`, `sections`) statt der bisherigen Felder `charts`, `loans`, `retired`

### Dokumentation

- spec.md (Statistik), Handbuch (Statistik, Stammdaten), Info-Symbole

### Tests

- `test_inventory_statistics.py` (Filter, Nutzungsdauer, Verleih), `statistics.test.tsx`, `inventory.test.tsx`, E2E in `bestand.spec.ts`

## [0.94.0] – 2026-11-22

### IT-Bestand

- **Stelle › Hardware:** zeigt neben der Hardware direkt an der Stelle auch die Hardware an den Arbeitsplätzen der Stelle, deutlich getrennt („Direkt an der Stelle“, „Über Arbeitsplätze“ je Arbeitsplatz mit Hinweis „über Arbeitsplatz“ und Zahl der weiteren Stellen bei geteilten Plätzen); API `workplace_hardware`
- **Verleih mit Startdatum:** neues Feld „Ab“ (`start_on`). Liegt es in der Zukunft, ist der Verleih „Geplant“: Geräte sofort reserviert, Nachricht zur Ausgabe am Startdatum (Auftrag `bestand.verleih`), Filter „Geplant“, „Reservierung aufheben“ mit Bestätigung ohne Vorgang und ohne Nachricht; Rückgabedatum nie vor dem Start
- **Standortbaum:** Namen stehen in voller Breite, die Zahl darunter; dadurch kein Umbruch mehr mitten im Namen neben der Zahl

### Dokumentation

- spec.md (Stellen, Verleih), Handbuch (Stellen, Verleih), Info-Symbole

### Tests

- `test_inventory_staff.py`, `test_inventory_loans.py` (geplanter Verleih, Reservierung aufheben), `staff.test.tsx`, `loans.test.tsx`, E2E in `bestand.spec.ts`

## [0.93.0] – 2026-11-22

### Oberfläche

- **Rückmeldungen immer sichtbar:** neue gemeinsame Komponente `components/Feedback.tsx`. Meldungen nach einer Aktion erscheinen unten mittig fest am Bildschirmrand (auf dem Handy über der Leiste unten), auch auf langen Seiten. Erfolg (`role="status"`) verschwindet nach 6 Sekunden, pausiert bei Maus oder Fokus; Fehler (`role="alert"`) bleiben bis zum Schließen
- Umgestellt: Verwaltung (KI, Branding, Ablaufwarnungen, NetBox, NinjaOne, Push, Teams, Internet für IT-Tools, Zabbix), Konto (Sitzungen, Geräte für Push, Benachrichtigungen), M365 (Übersicht, Änderungen), Gerätezuordnung, Evergreen-Steckbrief, IT-Budget (Konten, Partner, Verträge, Budgetposten, Rechnungen, Statistik, Einstellungen, Import), IT-Projekte (Einstellungen, Aufgaben, Jour Fixe), IT-Bestand (Vorgänge, Verleih, Arbeitsplätze, Standorte), IT-Monitoring (DNS-Abgleich, Zabbix), Verlauf der IT-Tools
- Meldungen, die zu einem einzelnen Feld gehören, bleiben am Feld

### Dokumentation

- Neue Regel: Rückmeldungen nach einer Aktion stehen auf PC, Tablet und Handy immer im sichtbaren Bereich (`CLAUDE.md`, `docs/design.md` › Rückmeldungen); WCAG-Nachweis ergänzt

### Tests

- `Feedback.test.tsx`; E2E in `budget.spec.ts` prüft, dass die Meldung im sichtbaren Bereich steht und sich schließen lässt

## [0.92.0] – 2026-11-22

### IT-Monitoring

- **Quelle Zabbix, Stufe 3: Berichte** (spec.md 8b): Seite `/monitoring/zabbix/berichte` mit Verfügbarkeit je Geschäftsjahr (aus den Budget-Einstellungen), aufgeteilt nach Standort oder Hostgruppe, Monatsübersicht, Zielwert (Vorgabe 99,5 %, auf der Verbindungsseite änderbar), häufigsten Auslösern und längsten Ausfällen; Export als CSV und über die Druckansicht als PDF, beides im Audit
- Neue App-Rolle `Monitoring.Berichte`: nur die Berichte, nur Summen ohne Hostnamen und Auslöser (serverseitig)
- Collector-Aufgabe „berichte“ (`zabbix/reports.py`): je abgeschlossenem Tag `event.get` für Ausfälle (Tag `scope: availability` ab Hoch) und alle Probleme, verdichtet zu Ausfallzeiten je Host und Tag, Auslösern je Monat und Ausfällen; Wartungszeiten beobachtet die Werkbank jede Minute selbst. Nicht rückwirkend, ab dem ersten Lauf
- Tabellen `mon_zbx_downtime`, `mon_zbx_trigger_stats`, `mon_zbx_outages`, `mon_zbx_report_days`, `mon_zbx_maint_log`, Spalte `mon_zbx_status.reports_since` (Migration `0062`)
- Verbindung zu Zabbix: Bei einer Weiterleitung nennt die Meldung das Ziel (ohne Abfrage); HTTP 401/403 von einem Proxy davor wird nicht mehr als ungültiges Token gemeldet
- Zabbix-Seiten lassen sich anheften (Navigation)
- Verwaltung › Zabbix: optionale eigene Adresse für „In Zabbix öffnen“, wenn die Werkbank Zabbix über einen anderen Zugang erreicht als die Menschen

### Oberfläche

- Filterleiste auf dem Handy: Das Feld „Zustand“ bekommt seine nötige Breite, „Weitere Filter“ rutscht bei Bedarf in die nächste Zeile; lange Einträge werden nicht mehr abgeschnitten
- Druckansicht ohne Kopfzeile, Menüs, Info-Symbole und Bedienelemente

### Dokumentation

- spec.md 8b, ASVS- und Datenschutz-Nachweis, Entra-Einrichtung (Rolle und Gruppe), Handbuch „Berichte zur Verfügbarkeit“ und Hinweise zur Fehlersuche bei „Zabbix einrichten“, Info-Symbole für Verfügbarkeit, Zielwert und Ausfall

### Tests

- `test_monitoring_zabbix.py` (Berichtsdaten, Rechte, CSV, Weiterleitung, 403), `test_navigation.py`, `reports.test.tsx`, `zabbix.test.tsx`, `navigation.test.ts`, E2E in `monitoring.spec.ts`

## [0.91.0] – 2026-11-22

### IT-Monitoring

- **Quelle Zabbix, Stufe 2: Abgleich mit dem IT-Bestand** (spec.md 8b): `zabbix/inventory.py` verknüpft Hosts und aktive Geräte nur über die Seriennummer (ohne Leerzeichen, Groß- und Kleinschreibung egal; bei doppelter Seriennummer zählt das Gerät mit der kleinsten ID). Lücken: „Nicht überwacht“ (nur Geräte der Hardware-Arten, die der Admin auf der Verbindungsseite wählt), „Ohne Bestandseintrag“, „Seriennummer fehlt“ (nur überwachte Hosts)
- Tabellen `mon_zbx_unmonitored` (bewusst nicht überwacht, mit Begründung) und `mon_zbx_host_links` (Zuordnung von Hand für Hosts ohne Seriennummer) (Migration `0061`)
- Neue Endpunkte `GET /api/monitoring/zabbix/unmonitored`, `PUT`/`DELETE /devices/{id}/unmonitored`, `POST`/`DELETE /hosts/{id}/link`; nur mit `Bestand.Editor` zusätzlich, jede Aktion im Audit und im Verlauf des Geräts
- Übersicht: drei neue Zeilen unter „Zu erledigen“ mit Sprung in die Hosts. Hosts: Filter für die Lücken, Spalte IT-Bestand, Ansicht „Nicht überwacht“ mit Geräten, Begründung und Bestätigung; Host-Ansicht mit dem Gerät im IT-Bestand, Zuordnen und Lösen. Verbindung: Auswahl der Hardware-Arten. Der Filter für abgeschaltete Hosts heißt in der Adresse jetzt `abgeschaltet`

### Dokumentation

- spec.md 8b, ASVS-Nachweis, Handbuch „Abgleich mit dem IT-Bestand“, Info-Symbole für die drei Lücken

### Tests

- `test_monitoring_zabbix.py` (Abgleich, Rechte, Aktionen), `zabbix.test.tsx`, E2E in `monitoring.spec.ts`

## [0.90.0] – 2026-11-22

### IT-Monitoring

- **Quelle Zabbix, Stufe 1 (nur lesen)** (spec.md 8b): neues Modul `backend/werkbank/modules/monitoring/zabbix/` mit API-Client für Zabbix 7.x und 8.0 (`client.py`: nur API-Token im Header `Authorization: Bearer`, `apiinfo.version` ohne Token, keine `hostinterface.*`-Methoden, Zustand der Wartungen selbst errechnet, weil 8.0 „Approaching“ in „Upcoming“ umbenennt und die API ihn nicht liefert), Collector im Worker (Auftrag `monitoring.zabbix` jede Minute: Probleme und Zustand jede Minute, Wartungen alle 15 Minuten, Hosts mit Gruppen, Templates und Inventar sowie Prüfung des Dienstkontos stündlich; ein Ausfall von Zabbix lässt den Auftrag nie scheitern, der letzte Stand bleibt sichtbar)
- Tabellen `mon_zbx_hosts`, `mon_zbx_problems`, `mon_zbx_maintenances`, `mon_zbx_group_sites`, `mon_zbx_runs`, `mon_zbx_status` (Migration `0060`); keine Werte von Items, keine Quittierungs-Kommentare, keine Benutzernamen, aus dem Inventar nur Seriennummer, Modell und Typ
- Seiten `/monitoring/zabbix` (Übersicht mit „Zu erledigen“, Kennzahlen, Problemen mit Filter nach Standort und Mindest-Schweregrad, nicht erreichbaren Hosts und Wartungen), `/monitoring/zabbix/hosts` (Tabelle mit Ansicht rechts), `/monitoring/zabbix/wartungen` und `/monitoring/zabbix/verbindung` (nur Admins: Zustand, Version, Ablauf des Tokens, Abfragen, Rolle des Dienstkontos mit Warnungen, Zuordnung Hostgruppe → Standort des IT-Bestands, Tag für Zertifikate); „In Zabbix öffnen“ an Host und Problem
- Verwaltung › Verbindungen › Zabbix: Adresse, API-Token (verschlüsselt), CA-Zertifikat, Ein/Aus, „Verbindung prüfen“
- Glocke für Admins: Zabbix dreimal hintereinander nicht abfragbar, Token läuft in 30 Tagen ab, Rolle erlaubt zu viel
- Seitenmenü von IT-Monitoring mit den Gruppen „Zabbix“ und „NetBox“; der Bereich öffnet mit der Zabbix-Übersicht. Für die spätere Startseite liefert der DNS-Abgleich `GET /api/monitoring/dns/summary`
- Schweregrade mit Farben, die sich auch in der Helligkeit unterscheiden, immer mit Text

### Dokumentation

- spec.md 8b (Quellen als Module, Monitoring-Start, Zabbix), Rolle `Monitoring.Berichte` in Abschnitt 4 (kommt mit den Berichten), ASVS- und Datenschutz-Nachweis, Handbuch „Übersicht, Hosts und Wartungen“ und „Zabbix einrichten“ (Dienstkonto in Zabbix 7 und 8.0)

### Tests

- `test_monitoring_zabbix.py` mit nachgebildeten Antworten für Zabbix 7.0 und 8.0 (`tests/fixtures/zabbix/`), `zabbix.test.tsx`, E2E in `monitoring.spec.ts`

## [0.89.0] – 2026-11-22

### IT-Tools

- **Bild-Konverter mit PDF in beide Richtungen** (`tools/image-convert/`): neues Zielformat „PDF“ – alle Bilder und PDF-Seiten der Liste ergeben eine PDF, je Seite ein Bild als JPEG (eigener Schreiber `pdf.ts`, ohne Zusatzpaket); wahlweise je Datei eine eigene PDF. Seitengröße A4 (hoch oder quer nach dem Bild, 1 cm Rand, kleine Bilder nicht vergrößert) oder so groß wie das Bild (96 dpi, höchstens 200 Zoll); Qualität und Hintergrund für Transparenz wie bei JPEG
- **PDF als Eingabe:** PDFs lassen sich wie Bilder hinzufügen (Erkennung an `%PDF-`, Vorschau der ersten Seite). Jede gewählte Seite wird ein Bild in jedem Zielformat, mehrere Seiten kommen als ZIP (`name-seite-01.png` …), eine einzelne Seite direkt; Auflösung 72, 150 oder 300 dpi (höchstens 10 000 px je Seite und 40 Megapixel), Seitenangabe wie „1-3, 5“ für alle PDFs der Liste; ICO und Favicon-Paket aus der ersten gewählten Seite. Höchstens 500 Seiten je PDF; kennwortgeschützte PDFs werden mit Hinweis abgelehnt
- **pdf.js** (`pdfjs-dist` 6.5.438, Apache-2.0) zeichnet die Seiten im Browser, wird erst beim Öffnen einer PDF geladen (`pdfread.ts`). Schriften, CMaps und WebAssembly-Dekoder liefert die Werkbank unter `/pdfjs/` selbst aus (Vite-Plugin `pdfjsAssets` in `vite.config.ts`, ohne QuickJS); die Sicherheitsrichtlinie bleibt unverändert. Optionale Abhängigkeit `@napi-rs/canvas` per `overrides` auf 1.1.1 festgelegt, weil 1.2.0 jünger als 7 Tage ist. Lizenzhinweise in `THIRD_PARTY_NOTICES.md`

### Dokumentation

- Regel 6 in `CLAUDE.md` und `CONTRIBUTING.md`: nichts ins Repo, was Rückschlüsse auf Betreiber, Personen oder Orte erlaubt; Testdaten und Verweise auf den externen Entwurf neutralisiert (#163)

### Tests

- `pdf.test.ts` (Seitenlage, Aufbau und Querverweise der PDF, Seitenangaben, Grenzen beim Zeichnen), Erkennung von PDF; E2E Bild-Konverter mit Bild und PDF zu einer PDF und einer PDF-Seite als PNG (`fixtures/drei-seiten.pdf`)

## [0.88.1] – 2026-11-22

### Behoben

- **Info-Blasen** (`components/InfoTip.tsx`): Die Blase liegt jetzt fest im Fenster (`position: fixed`), misst ihren Platz und bleibt mit 8 px Abstand im sichtbaren Bereich; ist unten kein Platz, öffnet sie nach oben, der Pfeil zeigt weiter auf das „i“. Vorher wurde sie in Karten mit `overflow` abgeschnitten, z. B. im IT-Budget auf der Übersicht. Text „Geplant“ in `help/terms.ts` an die Übersicht angepasst
- **IT-Bestand › Statistik**: Die Seite war seit 0.86.0 kaputt, weil die Budget-Statistik die Klassen `.stat-grid`, `.stat-bar` und `.stat-legend` neu belegt hatte (Karten lagen übereinander und über dem Kopf). Die Klassen der Budget-Statistik heißen jetzt `.stat-gridline`, `.stat-yearbar` und `.stat-keys`
- **Verwaltung › Allgemein**: Die drei Bildfelder für Logos und Favicon liefen aus der Karte und übereinander (`fieldset` mit `min-width: min-content`); jetzt `fieldset { min-width: 0 }` und `input[type="file"] { max-width: 100% }`. Auswahl „Größe beim Hochladen“ breit genug für ihren Text
- **IT-Tools**: Das Suchfeld „Tool suchen“ war nur eine dünne Linie; jetzt wie die anderen Eingabefelder
- **Kartenköpfe** (`.panel-head`): Titel und Knöpfe brechen bei wenig Platz um, die Knöpfe stehen dann gemeinsam in einer Zeile unter dem Titel statt übereinander (z. B. Arbeitsplatz, Stelle, Jour Fixe, Rollen und Ansprechpartner)
- **Listen mit Knöpfen** im IT-Budget (Tags, Partner): „Umbenennen/Bearbeiten“ und „Löschen“ stehen nebeneinander
- **Standorte**: Lange Raumnamen brechen im Grundriss um, die Raum-Seite neben dem Grundriss bleibt in ihrer Karte
- **Handbuch › Begriffe A–Z**: Begriffe, Erklärungen und Links laufen nicht mehr aus der Seite (Handy, Tablet und PC)
- **Audit-Log** in der Kartenansicht (Handy, Tablet): Aktion und Details brechen um
- Kurzname „Verwaltung“ in der Bereichsleiste nicht mehr abgeschnitten; lange Wörter in Hinweisen der Verwaltung brechen um

## [0.88.0] – 2026-11-21

### Bedienung

- **Bestätigungsdialog** (spec.md 6.10b, design.md „Bestätigen“): neue Komponente `components/ConfirmDialog.tsx` mit `ConfirmButton` und `useConfirm`. PC und Tablet ein Fenster in der Mitte, Handy ein Blatt von unten (Griff, Wischen nach unten bricht ab), Rolle `alertdialog`, Fokus zuerst auf „Abbrechen“, Esc und Klick daneben brechen ab, offen und gesperrt, solange die Aktion läuft; bei Unumkehrbarem roter Knopf (`--farbe-gefahr`, hell und dunkel), Warnsymbol und Hinweis
- Alle bisherigen Rückfragen direkt in der Seite („Wirklich löschen“, „Ja, …“, „Doch nicht“) auf den Dialog umgestellt: Löschen im IT-Budget (`DeleteButton`), Rechnung löschen, Partner zusammenlegen, Import abbrechen, Projekt, Jour Fixe, Stelle, Arbeitsplatz, Standorte, Räume und Stammdaten löschen, Inventurnummer, Gerät anlegen mit Inventurnummer, Ausmustern, Tool-Verlauf löschen
- Neu mit Rückfrage: Rechnung buchen, Budgetposten abschließen und wieder öffnen, Import-Datei verwerfen, Evergreen-Eintrag abschließen und wieder öffnen, Jour-Fixe-Anhang entfernen, Aufgabe löschen, Grundriss entfernen, Gerätezuordnung (Jetzt freigeben, Zur Freigabe senden, Verwerfen, Admin-Konto trennen), anderes Gerät bzw. alle anderen Geräte abmelden, Push-Gerät entfernen, Branding-Bild entfernen
- `useModal` kennt jetzt mehrere offene Fenster: Tasten gelten nur dem obersten (Esc in der Rückfrage schließt nicht die Geräte-Ansicht dahinter)

### Dokumentation

- Regel „Bestätigen“ in `docs/design.md` und `CLAUDE.md`, `docs/spec.md` 6.10b, Handbuch „Aufbau der Oberfläche“

### Tests

- `ConfirmDialog.test.tsx`, Hilfen `test/confirm.ts` und `confirmDialog` in den E2E-Hilfen; betroffene Unit- und E2E-Tests auf den Dialog umgestellt

## [0.87.0] – 2026-11-21

### Konto

- **Angemeldete Geräte** (spec.md 6.1): Das Konto listet alle eigenen gültigen Sitzungen, dieses Gerät zuerst und markiert, mit Gerät, angemeldet seit und zuletzt aktiv. Andere Geräte lassen sich einzeln oder mit „Auf allen anderen Geräten abmelden“ alle auf einmal abmelden; dieses Gerät weiter über „Abmelden“. Ersetzt den bisherigen Abschnitt „Sitzung“
- Neue Endpunkte `GET /api/account/sessions`, `DELETE /api/account/sessions/{id}` (nur eigene, nicht die laufende) und `POST /api/account/sessions/logout-others` (`core/account_sessions.py`); Audit `sitzung.beendet`, `sitzungen.andere_beendet`
- Gerät als Kurzbeschreibung aus der Browserkennung aus festen Wörtern („Edge unter Windows“, `core/user_agent.py`), neue Spalte `user_sessions.device` (Migration `0059`); ältere Sitzungen erscheinen als „Unbekanntes Gerät“

### Dokumentation

- `docs/spec.md` 6.1 und Seitenübersicht, `docs/datenschutz.md` (Sitzungen), `docs/security/asvs-l2.md` (Sitzungen verwalten)

## [0.86.1] – 2026-11-21

### Sicherheit

- **Image-Scan in der CI:** neuer Job „Trivy (Docker-Image)“ im Workflow „Sicherheit“ (jeder PR, Push auf `main`, wöchentlich). Er baut das Image aus `backend/Dockerfile`, speichert es als Datei und prüft es mit Trivy ohne Zugriff auf den Docker-Socket; Abbruch bei HIGH und CRITICAL, für die es ein Update gibt (`--ignore-unfixed`). Begründete Ausnahmen in `.trivyignore`, die auch der Dateisystem-Scan liest
- **Trivy festgelegt:** `aquasec/trivy:0.76.1` mit Digest statt `latest` (Angriff auf die Trivy-Lieferkette im März 2026, CVE-2026-33634)
- **Laufzeit-Image gehärtet:** Debian-Sicherheitsupdates beim Bauen (behebt u. a. CVE-2026-85091 in zlib); pip und ensurepip werden nach der Installation entfernt, mit ihnen die von pip mitgebrachten Bibliotheken (msgpack, urllib3, setuptools)

### Dokumentation

- `docs/spec.md` (Container-Scan), `docs/repo-setup.md` (neuer Pflicht-Check „Trivy (Docker-Image)“)

## [0.86.0] – 2026-11-21

### IT-Budget

- **Statistik neu** (spec.md, IT-Budget › Statistik): drei Reiter „Überblick“, „Konten und Partner“ und „Nach Tags“; oben Geschäftsjahr und Vergleichsjahr als Auswahlliste
- Neuer Endpunkt `GET /api/budget/statistics/summary`: Plan, Ist, Ist je Monat, je Konto und je Rechnungssteller eines Jahres, Ist des Vergleichsjahrs bis zum selben Tag und im ganzen Jahr, Verträge (Jahreskosten, Kündigungstermine in 90 Tagen, die nächsten drei)
- Neuer Endpunkt `GET /api/budget/statistics/compare`: Plan, Ist und Ist bis zum Stichtag je Konto für das gewählte Jahr und die vier davor (`modules/budget/statistics.py`)
- `POST /api/budget/statistics/query` liefert zusätzlich je Tag die Jahre (`per_tag`) und das Ist bis zum selben Tag (`actual_to_date_cents`)
- Jahresvergleich mit Mehrfachauswahl der Jahre, „Nach Konto“/„Nach Art“, „Bis heute“/„Ganzes Jahr“ und den Darstellungen Säulen (knapp überlappend), überlappende Balken und Balken nebeneinander; Farben aus der Diagrammpalette (`--chart-1` bis `--chart-5`), erwartete Kosten gestrichelt, jede Grafik auch als Tabelle (`StatisticsCharts.tsx`)
- Rückblick/Ausblick der Tag-Statistik entfällt; den Zeitraum bestimmt das oben gewählte Jahr
- Info-Symbole „Ausschöpfung“, „Vergleich mit einem früheren Jahr“ und „Jahresvergleich“; Handbuch-Thema „Mehrjahresübersicht, Statistik und Excel“ überarbeitet

### Tests

- `tests/test_budget_statistics.py` (Stichtage, Überblick, Jahresvergleich, Tags je Jahr, Rechte); E2E der Statistik mit Überblick und Jahresvergleich; Zeitlimit des langen Budget-Durchlaufs auf 90 Sekunden

## [0.85.0] – 2026-11-21

### Evergreen

- **KI-Vorschläge für Rollout und Steckbrief** (spec.md 8.4, 6.9): Der KI-Anbieter aus der Verwaltung liest Rollout-Phasen, Betroffen, Standard und Steuerbar aus dem Text der Meldung von Microsoft (`modules/evergreen/ai_suggest.py`). Übergeben werden nur Titel, Dienste und die Abschnitte „When this will happen“, „How this affects your organization“ und „What you need to do to prepare“. Die Antwort muss ein festes JSON-Format haben (Pydantic-Prüfung, höchstens 6 Phasen, Monate `JJJJ-MM`), sonst wird sie verworfen. Vorschläge füllen nur ungeprüfte Felder und sind violett als „KI-Vorschlag, ungeprüft“ markiert (`ai_suggested`); die Regeln bleiben Ersatz und überschreiben KI-Vorschläge nicht
- Gefragt wird bei neuen Meldungen und geändertem Zeitplan (stündlicher Auftrag `evergreen.ki_vorschlaege`, `ai_pending`), einmalig für alle offenen Meldungen (Migration `0058`) und über „KI-Vorschlag holen“ (`POST /api/evergreen/entries/{id}/ai-suggestion`, nur `Evergreen.Editor`, höchstens alle 10 Minuten je Eintrag). Die Höchstzahl je Stunde gilt für Evergreen gesamt. Verlauf „KI-Vorschlag“, Audit `eintrag.ki_vorschlag` bzw. `ki.vorschlaege` bei Fehlern
- **Eigener Schalter** „Vorschläge für Evergreen einschalten“ in Verwaltung › KI-Texte (`evergreen` in den KI-Einstellungen), unabhängig von den Beschreibungen in M365
- Neues Badge `pill-ki` (violett, Variablen `--farbe-ki-…` hell und dunkel) und Info-Symbol „KI-Vorschlag, ungeprüft“

### Tests

- Audit-Abfragen in `test_evergreen_api.py` sortiert und auf den Testlauf begrenzt (liefen je nach Reihenfolge anderer Tests unterschiedlich)

### Dokumentation

- `docs/spec.md` 6.9, 8.4 und offener Punkt 17, `docs/datenschutz.md` (was an den KI-Anbieter geht)

## [0.84.0] – 2026-11-21

### Handbuch

- **Neu geordnet** (spec.md 6.11): Bereiche in der Reihenfolge der Bereichsleiste, darin Teile wie im Seitenmenü und je Thema eine eigene Seite (`/handbuch/<bereich>/<thema>`); die Texte sind unverändert übernommen, nur neu sortiert. Neue Typen `Area`, `Part`, `Topic` (`handbook/types.ts`), Hilfen `areasFor`, `topicsFor`, `findTopic`, `topicPath`, `parseHandbookPath`. Alte Adressen werden nicht weitergeleitet
- **Eigenes Seitenmenü** (`components/nav/HandbookMenu.tsx`): Suche, „Übersicht“, Bereiche zum Aufklappen mit Zahl der Themen (Zustand je Browser), Teile als Überschriften; am Handy „Alle Themen“ als Blatt von unten
- **Themenseite** mit Pfad, Rollen, Verweis in die Werkbank, „Weitere Themen in …“ und vor/zurück; Bereichsseite mit allen Themen
- **Neue Themen** „Info-Symbole und Hilfe“ (Grundlagen) und „Begriffe A–Z“ (Fragen und Hilfe)

### Alle Bereiche

- **Info-Symbole „i“** (`components/InfoTip.tsx`, Texte in `help/terms.ts`): kurze Erklärung als Blase mit „Mehr im Handbuch“, passend zur hellen und dunklen Darstellung (neue Variablen `--farbe-blase…`), bedienbar per Klick, Tastatur und Esc. Eingebaut an Kennzahlen und Begriffen in M365 (Überwachte Einstellungen, Abweichungen, Gelesene Objekte, Kritikalität, Soll-Wert, Punkte, Auswirkung auf Nutzer), Tenant (Frei, Handlungsbedarf), Gerätezuordnung (Ziel-Tenant, Konformität), Evergreen (Steckbrief, Rollout, Vorschlag, Mitbestimmung, Info-Meldungen), IT-Budget (Geplant, Ist, Verfügbar, AVV, Kündigungstermin, Wenn nicht gekündigt), IT-Projekte (Veranschlagt, Ist) und IT-Bestand (Inventurnummer, Herkunft, Datenträger, überfällig)
- **„Hilfe“ am Seitentitel** neben dem Stern, führt zum passenden Thema im Handbuch (Zuordnung `PAGE_HELP` in `help/terms.ts`)
- Auf Handbuch-Seiten ist in der Bereichsleiste nur noch „Handbuch“ markiert

### Dokumentation

- `CLAUDE.md`: Info-Symbole bei jeder Änderung mitpflegen und das Ergebnis nennen; `docs/spec.md` 6.11 und Screens, `docs/design.md` (Info-Symbol, Hilfe am Seitentitel, Handbuch-Menü), `docs/a11y-wcag22.md`

## [0.83.0] – 2026-11-21

### Evergreen

- **Liste und Ansicht statt Tabelle** (spec.md 8.3): Liste mit fester Breite (280–360 px) und eigener Scrollleiste; Suche, Status-Chips Offen, Neu, Mit Frist, Abgeschlossen (mit Zahl, seitlich scrollbar), Schalter „Reine Info-Meldungen ausblenden“ (Kategorie `stayInformed` ohne „User impact“/„Admin impact“, Standard an, `werkbank-evergreen-info` im Browser). Offene Einträge in Gruppen Mit Frist (nach Frist), Neu, In Bearbeitung mit haftenden Überschriften; der ganze Listeneintrag ist ein Link mit `aria-current`. `GET /api/evergreen/entries` liefert bis zu 500 Einträge ohne Seiten (`limit`), neuer Status `frist`, `hide_info`, Zähler `due` und `done`, je Eintrag `kind` (Art) und `info_only`. Filter „Bearbeitet“ und „Alle“ entfallen in der Oberfläche
- **Steckbrief:** Kopfzeile mit EV- und MC-Nummer, Veröffentlichung und Status; Badges Dienst, Art (aus den Kennzeichen), Betrifft Nutzer/Admins, Größere Änderung, Handlung nötig; Kacheln Betroffen, Standard, Steuerbar, Handeln bis (orange bei Frist oder „eingeschaltet“)
- **Rollout als Zeitstrahl** (neue Komponente `components/Timeline.tsx`): Monate als Spalten, Balken je Phase, Linie „heute“, früherer Plan schraffiert; dieselben Angaben als Liste für Screenreader
- **Drei Reiter** (neue Komponente `components/Tabs.tsx`, Pfeiltasten, Pos1/Ende): Unsere Bewertung (Kurzfassung, Änderung für Mitarbeitende, Schulung, Mitbestimmung Ja/Nein/Noch prüfen mit Begründung, verknüpfte Einstellung, Steckbrief und bis zu 6 Phasen), Text von Microsoft (Abschnitte zum Aufklappen, `lang="en"`), Notizen und Verlauf
- **Bewertung speichern:** `PUT /api/evergreen/entries/{id}/assessment` (nur `Evergreen.Editor`, auch an abgeschlossenen Einträgen); geänderte Felder mit vorher/nachher im Verlauf („Bewertung geändert“, `ev_notes.details`) und im Audit-Log (`eintrag.bewertet`); ein neuer Eintrag wird „bearbeitet“. Einstellungen zum Verknüpfen sucht `GET /api/evergreen/settings` (höchstens 20); den Link zur Einstellung sieht nur, wer die M365-Konfiguration lesen darf. `LookupPicker` nimmt dafür eine eigene Suche an
- **Nachrichtencenter:** Kennzeichen (`tags`) werden übernommen; der Text wird an den Überschriften in Abschnitte zerlegt (`modules/evergreen/rules.py`). Aus „When this will happen“ entstehen per Regeln (ohne KI) Vorschläge für Rollout-Phasen, aus den Kennzeichen für „Betroffen“, markiert als „Vorschlag, ungeprüft“ bis zum Speichern der Bewertung. Ändert Microsoft den Zeitplan, bleiben der alte Text und die alten Phasen als „vorher“ erhalten (Verlauf „Zeitplan geändert“). Bestehende Meldungen ergänzt der nächste Abruf
- Migration `0057`: neue Spalten an `ev_entries` (Kennzeichen, Abschnitte, Zeitplan vorher, Steckbrief, Phasen, Bewertung, `setting_id`) und `ev_notes.details`
- Rollenbeschreibungen von `Evergreen.Reader` und `Evergreen.Editor` nennen die Bewertung

### Alle Bereiche

- **Liste und Ansicht** (Verleih, Evergreen): unter 1200 px ist das Seitenmenü eingeklappt wie mit „Menü einklappen“ (Bereichsleiste bleibt, „Menü ausklappen“ öffnet es für die Seite wieder; `listViewPage` in `Layout.tsx`), unter 1100 px statt 1024 px erst nur die Liste; Liste höchstens 360 px breit
- Blaue Status-Badges haben einen feinen Rahmen (neue Farbe `--farbe-info-rand` in hell und dunkel), damit sie auf einer gewählten Zeile sichtbar bleiben

### Dokumentation

- `docs/spec.md` Kapitel 8 (8.1, 8.3, neu 8.4), Datenmodell, Screens, offene Punkte 16 (BR-Vorlage) und 17 (Vorschläge per Regeln); `docs/design.md` mit den Mustern Steckbrief, Zeitstrahl und Reiter

## [0.82.0] – 2026-11-21

### IT-Budget

- **Neuer Aufbau nach dem klickbaren Entwurf:** Budgetposten, Rechnungen und Verträge als Tabelle mit Ansicht rechts (wie die Vorgänge im IT-Bestand, Trenner 30–75 %, im Browser gemerkt); Anlegen und Bearbeiten in derselben Ansicht, Masken in nummerierten Abschnitten mit Pflichtfeldern und Zusammenfassung in Worten
- **Feste Nummer je Budgetposten** `BP-<Jahr>-<laufende Nummer>` (z. B. BP-2026-012): Jahr = erstes Geschäftsjahr beim Anlegen, laufende Nummer je Jahr, ändert sich nie. Spalten `number_year`, `number_seq` mit eindeutiger Kombination, Migration `0056` nummeriert bestehende Posten je Jahr in der Reihenfolge der Anlage. Vergabe unter einer Datenbanksperre (`modules/budget/numbers.py`), auch beim Import. `number` in `ItemOut`, `item_number` an Rechnungspositionen, `number` an den Posten eines Vertrags. Die Suche über alle Module findet Posten über die Nummer und öffnet ihn
- **Budgetposten:** Spalten Nr., Budgetposten, Konto, Partner, Geplant, Ist, Status, Vorjahr; sortieren über die Spaltenköpfe (`aria-sort`), gruppieren nach Konto, Partner oder gar nicht; Status-Filter mit „Ohne Partner“; Ansicht mit Schrittfolge des Status, Geplant/Ist/Verfügbar, Angaben und den Rechnungen auf dem Posten; Feld „Betrag (Brutto)“, bei einmaligen Posten heißt das Jahr „<Geschäftsjahr>“ statt „Ab <Geschäftsjahr>“
- **Farben nach der Designrichtlinie:** „offen“ orange, „Rechnung liegt vor“ blau, „abgeschlossen“ grün
- **Rechnungen:** Suche, Filter Zu prüfen/Gebucht/Alle, Rechnungssteller und Konto; Ansicht mit Positionen, Beleg und Aktionen; in der Maske zuerst der Rechnungssteller, seine Posten stehen oben in der Auswahl
- **Verträge:** Kennzahlen (laufend, Soll, Ist, AVV fehlt), Filter Laufend, Kündigung bald, Gekündigt, AVV fehlt, Alle sowie Partner und Turnus; Maske mit Turnus zuerst und passend benanntem Betragsfeld. **Monatsposten anlegen:** `POST /api/budget/contracts/{id}/monthly-items` legt für einen monatlichen Vertrag je fälliger Zahlung im Geschäftsjahr einen Posten an (Partner und Bruttobetrag aus dem Vertrag, dem Vertrag zugeordnet, vorhandene Monate übersprungen), Audit `budget.monatsposten_angelegt`. Neue Rechenhilfe `due_dates` (Fälligkeiten im Zeitraum), `expected_cents` nutzt sie
- **Übersicht:** „Zu erledigen“ mit Sprung in die Liste, Kennzahlen Geplant, Ist, Verfügbar, Budgetposten; Budget nach Konten getrennt nach laufenden Kosten und Investitionen mit Auslastung; Kündigungstermine und „Zuletzt gebucht“. Prognose entfällt in der Übersicht

### Alle Bereiche

- **Filter über Listen als gemeinsame Komponente** `components/FilterBar.tsx`: am Computer und Tablet Suche, beschriftete Filter und Status-Chips mit Anzahl („Offen · 3“) in einer Zeile, „Filter aufheben“; am Handy Status als Auswahl und „Weitere Filter“ in einem Blatt von unten (modal, „Zurücksetzen“, „Fertig“). Umgestellt: Vorgänge, Verleih, Hardware, Arbeitsplätze, Evergreen, IT-Projekte, M365-Änderungen und -Empfehlungen, Zertifikate und Secrets, DNS-Abgleich, Gerätezuordnung, Import-Vorgänge und Import-Zeilen. `ListSearch` entfällt
- **Listen am Handy als Karten:** `table-cards` deutlicher (Rahmen, Abstand, Schatten, Gruppen und Summen), dazu Partner, Konten, Import-Vorgänge, Projekte, Lizenzen, Zertifikate, DNS-Einträge, Snapshots, Audit-Log, Rollen und Personen; Tabellen mit Ansicht rechts (`case-table`) und Listen mit Ansicht (`case-item`) unter 1024 px als Karten
- Gemeinsame Bausteine `FormStep` (Masken in Abschnitten) und `segmented` (Knopfleiste mit `aria-pressed`), sortierbare Spaltenköpfe `th-sort`
- `docs/design.md`: Filterzeile, Karten am Handy, Masken in Abschnitten, Tabelle mit Ansicht rechts auch im IT-Budget, Statusfarben; `docs/spec.md`, `docs/a11y-wcag22.md`, `docs/security/asvs-l2.md` und Handbuch angepasst

## [0.81.0] – 2026-11-21

### IT-Budget

- **Import abbrechen:** Knopf „Import abbrechen“ im Vorgang (mit Rückfrage). Offene und übersprungene Zeilen werden gelöscht, übernommene Zeilen und ihre Budgetposten bleiben; der Vorgang steht als „abgebrochen“ in der Liste (Filter „Abgeschlossen“) und ist keine Aufgabe mehr. `POST /api/budget/imports/{id}/cancel`, Audit `budget.import_abgebrochen`
- **Zeilen löschen:** offene oder übersprungene Zeilen einzeln löschen (mit Rückfrage), übernommene bleiben. `DELETE /api/budget/imports/{id}/rows/{row}`, Audit `budget.import_zeile_geloescht`

## [0.80.0] – 2026-11-21

### IT-Budget

- **Partner am Budgetposten (Pflicht):** neues Feld beim Anlegen und Ändern (`partner_id`, Migration `0055`). Ältere Posten ohne Partner zeigen „Partner fehlt“ und brauchen ihn beim nächsten Speichern. Die Liste zeigt den Partner, die Suche findet ihn. Partner zusammenlegen nimmt Posten mit, ein Partner mit Posten lässt sich nicht löschen, die Partnerseite zeigt seine Posten. Rechnungen behalten ihren eigenen Rechnungssteller
- **Budgetposten:** Spalten „Prognose“ und „Abweichung“ entfernt (Übersicht unverändert)
- **Import aus Excel legt keine Rechnung mehr an:** „Übernehmen“ legt nur den Budgetposten mit dem gewählten Partner an; Rechnungsnummer, interne Nummer und Datum aus der Datei stehen in der Notiz des Postens. Rechnungsfelder und Steuersatz entfallen in der Zeile und beim Start, ebenso die Hinweise zu fehlender Rechnungsnummer und fehlendem Datum. Die Zeile merkt sich ihren Posten (`budget_import_rows.item_id`, für frühere Übernahmen aus der Rechnung nachgetragen). API `take`: nur noch `description`, `account_id`, `gross_cents`, `yearly`, Partner

## [0.79.0] – 2026-11-21

### IT-Budget

- **Budgetposten abhaken:** Unter „Budgetposten“ gibt es „Abschließen“ und „Wieder öffnen“ für das gewählte Geschäftsjahr (`Budget.Editor`, `Budget.Manager`). Neue Endpunkte `POST /api/budget/items/{id}/close` und `…/reopen`, gespeichert je Posten und Jahr (Tabelle `budget_item_closures`, Migration `0054`), Audit `budget.posten_abgeschlossen` und `budget.posten_wieder_geoeffnet`. Der Haken „schließt den Posten ab“ an der Rechnungsposition bleibt; was eine Rechnung abschließt, öffnet „Wieder öffnen“ nicht
- **Verträge mit Soll und Ist je Geschäftsjahr** (Auswahl oben, `GET /api/budget/contracts?year=`): Soll = im Jahr fällige Zahlungen (nach Kündigung nur bis zum Kündigungstag), Ist = gebuchte Rechnungen der zugeordneten Posten, die im Jahr abgeschlossen sind, dazu „x von y Posten abgeschlossen“. Neue Felder `year_actual_cents`, `closed_items`, `year`, `years`
- Liste der Verträge: Betrag je Zahlung mit Turnus, bei monatlich, vierteljährlich und halbjährlich dazu die Summe eines vollen Jahres; Spalten Soll und Ist; Summen Soll und Ist oben. Die Vertragsmaske zeigt die Jahressumme schon bei der Eingabe

## [0.78.0] – 2026-11-21

### IT-Budget

- **Import aus Excel: je Zeile ein eigener Budgetposten.** Das Pflichtfeld „Budgetposten“ beim Übernehmen entfällt. Übernehmen legt den Posten aus der Zeile an (Name aus der Bezeichnung, sonst der Partner, im Konto doppelt: mit Nummer wie „Mobilfunk (2)“; erwartete Kosten = Betrag, im Geschäftsjahr des Imports) und eine gebuchte Rechnung, die ihn abschließt. Gewählt wird nur noch das Konto
- Der Start eines Imports legt keinen Posten „Allgemein <Geschäftsjahr>“ mit dem Konto-Budget mehr an, nur noch fehlende Konten. Bereits angelegte „Allgemein“-Posten bleiben unverändert
- „Vorschläge für die Planung“ (Zeilen mit „Jährlich“) verlängert den Posten der Zeile ins folgende Geschäftsjahr (bis auf Weiteres oder nur dieses Jahr) mit änderbaren Kosten je Jahr, statt einen zweiten Posten anzulegen
- API: `take` erwartet `account_id` statt `item_id`; `plan` ohne `name`, Antwort `extended` statt `created`/`existing`; Zeilen liefern den angelegten Posten (`item_id`, `item_name`)

## [0.77.0] – 2026-11-21

### Gerätezuordnung (neu)

- **Neue Seite** Microsoft 365 › Geräte › „Gerätezuordnung“ (`/m365/geraete/zuordnung`) mit eigener Rolle `Geraete.Zuordnung` (**in Entra anlegen und zuweisen**, siehe `docs/entra-setup.md`, Kapitel 4a). Vorlage: AutopilotQR (MIT, Hinweis in `THIRD_PARTY_NOTICES.md`)
- **QR-Code aus der Windows-Einrichtung scannen** (Device Preparation): Kamera mit laufender Erkennung oder Foto; Erkennung mit `zxing-wasm` 3.1.6 (MIT, enthält ZXing-C++ unter Apache 2.0), WASM selbst gehostet, erst beim ersten Scan geladen. Der Server prüft den Code und baut die Gerätedaten für Microsoft
- **Zwei Abläufe:** sofort freigeben (Ziel-Tenant bestätigen, Richtlinie wählen) oder „Zur Freigabe senden“; freigeben kann dieselbe oder eine andere Person, „Verwerfen“ löscht den Eintrag. Gerätedaten verschlüsselt, höchstens 24 Stunden, danach gelöscht
- **Admin-Konto:** zweite Anmeldung über den Server (Autorisierungscode mit PKCE, Rückweg `/auth/geraete/callback`) mit delegierten Berechtigungen der Werkbank-App; nur das Zugriffstoken, verschlüsselt und an die Sitzung gebunden, höchstens 60 Minuten. Keine Anwendungsberechtigung mit Schreibrecht
- **Microsoft Graph (beta):** Device-Preparation-Richtlinien, Duplikatsperre über die Seriennummer, `importTenantAssociatedDevice` mit Bestätigung (alle 3 s bis 30 s); 429 mit `Retry-After` höchstens dreimal, 5xx ohne neuen Versuch mit den Voraussetzungen am Gerät, Request-ID immer sichtbar
- **Status** Wartet auf Freigabe › Vorab zugeordnet › Zugeordnet › In Intune registriert, nach 7 Tagen ohne Fortschritt „Nicht abgeschlossen“. Auftrag `geraete.status` alle 5 Minuten: löscht abgelaufene Gerätedaten und Tokens, prüft offene Einträge nur lesend mit der Collector-App, wenn `DEVICES_MONITOR_ENABLED=true` (Berechtigungen `DeviceManagementServiceConfig.Read.All`, `DeviceManagementManagedDevices.Read.All`)
- Aufgabe „Geräte warten auf Freigabe“; Benachrichtigungen `geraete.zugeordnet` und `geraete.registriert`; Audit je Gerät
- Datenbank: Migration `0053_geraetezuordnung` (Tabellen `dev_associations`, `dev_admin_sessions`)

### Sicherheit

- CSP `script-src 'self' 'wasm-unsafe-eval'` für die QR-Erkennung, `Permissions-Policy` `camera=(self)`
- IT-Tools › CSR: Der angezeigte OpenSSL-Befehl maskiert im Betreff jetzt auch Backslash und Plus, nicht nur den Schrägstrich (CodeQL-Meldung „Incomplete string escaping“)
- IT-Budget › Excel-Export: In XML verbotene Zeichen U+FFFE und U+FFFF stehen im regulären Ausdruck jetzt als Escape statt unsichtbar im Quelltext (CodeQL-Meldung „Overly permissive regular expression range“, Wirkung unverändert)

### Dokumentation

- `docs/spec.md` Kapitel 7c, `docs/entra-setup.md` Kapitel 4a (Umleitungs-URI, delegierte Berechtigungen, Zustimmung, Intune-Rolle, Collector), Datenschutz, ASVS, WCAG, Design, `deploy/.env.example`, Handbuch-Kapitel „Microsoft 365: Gerätezuordnung“; neu `THIRD_PARTY_NOTICES.md`

### Tests

- Lesen des QR-Codes mit erfundenen Daten und optionalem Golden-Test aus `backend/tests/fixtures-private/` (per `.gitignore` ausgeschlossen), Rollen, Freigabe durch eine andere Person, Verwerfen, Löschen nach 24 Stunden, Graph mit nachgestellten Antworten, Oberfläche (Vitest) und E2E `geraete.spec.ts` mit nachgestelltem Graph

## [0.76.0] – 2026-11-21

### Evergreen

- **Nur noch für die IT:** Der Freigabe-Ablauf mit Fachabteilungen, Betriebsrat und Geschäftsführung, die geplante Umsetzung (Soll-Werte mit Prüfung) und der Eingang entfallen. Rollen jetzt `Evergreen.Reader` und `Evergreen.Editor` statt `Evergreen.IT`, `.Team`, `.Betriebsrat` und `.GF` (**in Entra anlegen und zuweisen**, siehe `docs/entra-setup.md`)
- **Unterabschnitt je Software:** zunächst „Microsoft 365“ (`/evergreen/m365`); weitere Software lässt sich später ergänzen (`software` am Eintrag). `/evergreen` führt zu Microsoft 365
- **Einträge statt Eingang und Vorgänge:** Jede Meldung aus dem Nachrichtencenter wird ein Eintrag mit Status „neu“; dazu Einträge von Hand und aus erkannten Änderungen der M365-Konfiguration. Aktualisiert Microsoft eine Meldung, werden die Angaben übernommen und im Verlauf vermerkt; der Status bleibt
- **Status neu → bearbeitet → abgeschlossen:** Bearbeiter fügen Notizen an (mehrfach, auch verschiedene Personen); die erste Notiz setzt „bearbeitet“. Abschließen und wieder öffnen jeweils mit optionaler Notiz
- **Liste und Ansicht** wie die Vorgänge im IT-Bestand: Tabelle mit Nr., Titel, Dienst, Eingang, Bearbeitet von, Status; Filter, Suche (auch nach `MC…`), Ansicht rechts mit einstellbarer Breite
- **Aufgaben und Benachrichtigungen nur für Bearbeiter:** Aufgabe „Microsoft 365: neue Einträge sichten“; eine Benachrichtigung „Neue Einträge“ je Software mit Anzahl (statt einer je Meldung). Leser haben keine Aufgaben aus Evergreen
- Startseite: Kachel zeigt offene und neue Einträge. M365-Konfiguration: „Evergreen-Eintrag anlegen“ bei einer Änderung (nur `Evergreen.Editor`); der Hinweis „Geregelt durch Evergreen-Vorgang“ entfällt, gesetzte Soll-Werte bleiben

### Anmeldung

- Abstand zwischen dem Hinweis „Sitzung abgelaufen“ und dem Knopf „Mit Microsoft anmelden“ (der Hinweis klebte am Knopf)

### Daten (Migration 0052)

- **Löscht alle bisherigen Evergreen-Daten** (Vorgänge, Meldungen, geplante Umsetzung, Protokoll des Ablaufs), wie beschlossen. Vor dem Update ein Backup ziehen. Der nächste Abruf holt die Meldungen der letzten 30 Tage neu
- Neue Tabellen `ev_entries` und `ev_notes`. Entfernt werden auch Benachrichtigungen, Stummschaltungen und Kanäle der alten Arten, offene Aufträge `evergreen.umsetzung_pruefen` und angeheftete oder besuchte Seiten unter `/evergreen`
- Die Ablauf-Engine (`core/workflow.py`) bleibt im Kern, wird aber von keinem Bereich mehr genutzt; ihre Tests laufen mit einem Beispiel-Ablauf

### Technik

- Breit scrollt die Ansicht rechts für sich wie die Tabelle (IT-Bestand und Evergreen); die Seite bleibt stehen, das „×“ rutscht nicht mehr unter die Kopfzeile
- Trenner zwischen Tabelle und Ansicht als gemeinsame Komponente (`components/SplitHandle.tsx`), genutzt von IT-Bestand › Vorgänge und Evergreen

### Repository

- `CLAUDE.md`: beim Versionssprung `backend/uv.lock` neu erzeugen

### Tests und Dokumentation

- Backend-Tests für Einträge, Statuswechsel, Rechte, Nachrichtencenter, Aufgaben, Benachrichtigungen und Suche neu; Frontend-Tests für die Seite; E2E `evergreen.spec.ts` neu, übrige E2E auf die neuen Rollen umgestellt
- `docs/spec.md` (Kapitel 8 neu, Rollen, Benachrichtigungen, Datenmodell), `entra-setup.md`, `datenschutz.md`, `security/asvs-l2.md`, `a11y-wcag22.md`, `design.md`, `inbetriebnahme.md` und Handbuch angepasst

## [0.75.0] – 2026-11-21

### IT-Bestand

- **Vorgänge ohne Auswahl über die ganze Breite:** In 0.74.0 stand die Tabelle erst nach dem Klick auf einen Vorgang richtig; die Regel für die Tabelle verlor gegen die allgemeine für Liste und Ansicht
- **Feld „Art“** mit Rahmen und Höhe wie das Suchfeld; schmal stehen Suche und Art in einer Zeile („Art“ nur für Screenreader)
- **Breite von Tabelle und Ansicht einstellbar:** Trenner zum Ziehen, mit Pfeiltasten, Pos1/Ende, Doppelklick setzt zurück (30–75 %), gemerkt im Browser (`werkbank-vorgaenge-breite`). Ist die Tabelle breit genug, zeigt sie alle Spalten (Container-Query); „×“ bleibt oben rechts
- **Entscheidung kompakter:** Möglichkeiten als Chips statt Kacheln; die Erklärung steht hinter „i“ (Knopf mit `aria-expanded`) und zur gewählten Möglichkeit unter den Chips. Bei „Neu in NinjaOne“ und „Neuer Monitor“ gruppiert: Zuordnen, Ohne Zuordnung, Nicht neu anlegen

### Tests und Dokumentation

- Frontend-Tests für Trenner (Tastatur, gespeicherte Breite) und die Erklärung per „i“
- `docs/design.md`, `docs/a11y-wcag22.md` und Handbuch angepasst

## [0.74.0] – 2026-11-20

### IT-Bestand

- **Vorgänge kompakter:** Kopf in einer Zeile (Titel, Zahl offener Vorgänge, Stand des Abgleichs mit NinjaOne, „Jetzt abgleichen“), Beschreibungstext entfällt (steht im Handbuch). Suche, Status und Art in einer Zeile über der Liste
- **Vorgänge als Tabelle:** Spalten Nr., Titel, Art, Eingang, Bearbeitet von, Status über die ganze Breite; die ganze Zeile ist anklickbar, der Titel ist der Verweis. Ein gewählter Vorgang öffnet rechts daneben (54/46), die Tabelle zeigt dann nur Nr., Titel und Status; „×“ schließt die Ansicht
- **Vorgänge auf dem Handy:** unter 1024 px eine Zeile je Vorgang (Nummer, Art und Eingang klein über dem Titel, Status rechts), Status-Chips in einer Zeile zum Wischen, gewählt nur die Ansicht mit „‹ Zur Liste“
- Verleih bleibt bei Liste und Ansicht

### Tests und Dokumentation

- Frontend-Tests für Tabelle, Klick auf die Zeile und Schließen der Ansicht; E2E `bestand.spec.ts` angepasst
- `docs/design.md`, `docs/a11y-wcag22.md` und Handbuch angepasst

## [0.73.1] – 2026-11-20

### Technik

- **Python 3.14:** Docker-Image (`python:3.14-slim`) und CI laufen mit Python 3.14 statt 3.12; `requires-python`, ruff und mypy entsprechend. ruff-Anpassungen für 3.14 (Rückgabetypen ohne Anführungszeichen, `except` ohne Klammern nach PEP 758)
- **Lockfile für das Backend:** `backend/uv.lock` mit festen Versionen und Hashes (erzeugt mit uv 0.13.8; `[tool.uv] exclude-newer = "7 days"` nimmt nur Versionen, die mindestens 7 Tage alt sind). Docker und CI installieren nur von dort (`--require-hashes`), die CI prüft mit `uv lock --check`, ob Lockfile und `pyproject.toml` zusammenpassen. Dependabot betreut jetzt `uv` statt `pip`; Hauptversionen kommen als eigener PR
- Anleitung zum Neuerzeugen des Lockfiles in `docs/repo-setup.md`

### Repository

- **Node 26:** Frontend-Build im Docker-Image (`node:26-alpine`), CI und Lockfile-Workflow mit Node 26 (LTS bis April 2029) statt 22 (Wartung bis April 2027); `@types/node` passend auf 26. Node dient nur zum Bauen und Testen, die Anwendung selbst läuft mit Python
- `CLAUDE.md`: Regel, aktuelle stabile Versionen von Frameworks und Paketen und ihre aktuellen Schnittstellen zu nutzen, wenn möglich (Prüfung vor neuen Abhängigkeiten, Updates in eigenem PR, Major-Updates nach Rückfrage)

## [0.73.0] – 2026-11-20

### IT-Bestand

- **Auswahl mit Suche:** Neuer Endpunkt `GET /api/inventory/lookup` (Stellen, Arbeitsplätze, Räume, Geräte; höchstens 20 Treffer mit Gesamtzahl, Geräte ohne ausgemusterte, `computers=true` nur Notebooks und PCs). Neue Combobox `LookupPicker` statt langer Auswahllisten bei der Entscheidung im Vorgang (Stelle, Arbeitsplatz, Raum, vorhandenes Gerät) und beim Arbeitsplatz (Raum, Stellen)
- **Arbeitsplatz anlegen:** Raum ist Pflicht (Oberfläche und Server, nur beim Anlegen); der Grundriss der Etage erscheint gleich darunter, ein Klick in den Raum setzt den Platz (freiwillig, `spot_x`/`spot_y` beim Anlegen)
- **Standorte neu aufgebaut:** Baum links ein- und ausblendbar (gemerkt im Browser), jede Ebene mit eigenem Pfeil zum Auf- und Zuklappen, der Name öffnet die Ebene. Rechts genau die Auswahl: Stadt, Standort und Abschnitt mit eigener Seite (`/bestand/standorte/{stadt|standort|abschnitt}/{id}`), „Neuer …“, Umbenennen und Löschen dort; Etage mit anklickbarem Pfad und „Etage bearbeiten“ (Grundriss, Name, Reihenfolge, Löschen); gewählter Raum mit Arbeitsplätzen neben dem Grundriss statt darunter. Der Block „Standorte pflegen“ entfällt
- **Navigation:** Neues Symbol für „Verwaltung“ (Person mit Schild); das alte Zahnrad sah aus wie die Sonne für „hell“
- **Vorgänge und Verleih:** Suche und Filter oben in der Liste, neuer Filter „Art“ bei den Vorgängen (`kind`), Liste mit fester Höhe und eigenem Scrollen, Ansicht daneben bleibt stehen; unter 1024 px erst nur die Liste, gewählt nur die Ansicht mit „Zur Liste“

### Tests und Dokumentation

- Backend `test_inventory_lookup.py` (Treffer, Grenzen, Rechte, Pflicht-Raum, Platz beim Anlegen), Filter nach Art; bestehende Tests legen Arbeitsplätze mit Raum an (`tests/inventory_rooms.py`)
- Frontend-Tests für Auswahl mit Suche, Arbeitsplatz anlegen, Standorte (Raum neben dem Grundriss, Baum auf und zu, Abschnitt mit neuer Etage) und Liste der Vorgänge; E2E `bestand.spec.ts` angepasst
- `docs/spec.md`, `docs/design.md`, `docs/security/asvs-l2.md`, `docs/a11y-wcag22.md` und Handbuch angepasst

## [0.72.0] – 2026-11-20

### Navigation

- **Bereichsleiste** (76 px) ganz links: Symbol mit Kurznamen je Bereich, voller Name als Tooltip und `aria-label`, Abschnitte Start | M365, Evergreen | Monitoring, Bestand | Budget, Projekte | Tools; am Fuß Verwaltung (nur Admin) und Handbuch. Punkt am Symbol bei offenen Aufgaben im Bereich
- **Seitenmenü** (256 px): Name des Bereichs, Seiten in Gruppen zum Auf- und Zuklappen (`aria-expanded`, Zustand je Browser); neue Gruppen im IT-Budget (Überblick, Ausgaben, Stammdaten, Verwaltung anfangs eingeklappt) und im IT-Bestand (Bestand, Verleih, Verwaltung anfangs eingeklappt); „Menü einklappen“ lässt nur die Bereichsleiste stehen. Der Menüpunkt bleibt auch auf Detailseiten hervorgehoben
- **Kontomenü** oben rechts (Initialen oder Bild) mit Konto, Release Notes, Hell/Dunkel/Automatisch, „Zuletzt besucht leeren“ und Abmelden; Menü-Muster mit Tastatur. Die alten Knöpfe am Fuß der Navigation, „Abmelden“ und die Person in der Kopfzeile entfallen
- **Anheften und „Zuletzt besucht“:** Stern neben jeder Seite im Seitenmenü und hinter dem Seitentitel; Gruppen „Angeheftet“ und „Zuletzt besucht“ im Start-Bereich und auf der Startseite. Gespeichert je Person auf dem Server: Tabelle `nav_entries` (Migration 0051), `GET/PUT/POST/DELETE /api/navigation`, nur eigene Einträge, nur Pfade aus einer Liste erlaubter Seiten mit derselben Rollenlogik (`core/navigation.py`), höchstens 20 bzw. 10 Einträge, Filter nach Rollen auch bei der Ausgabe
- **Schnellsuche** (Strg+K / ⌘K, Suchfeld in der Kopfzeile): findet Seiten nach Name, Gruppe und Bereich, nur mit Recht; ohne Eingabe „Zuletzt besucht“; modaler Dialog mit Combobox, Fokusfalle und Rückgabe des Fokus; „In allen Einträgen suchen“ führt zur Seite „Suche“
- **Handy** (bis 760 px): feste Leiste unten mit Start, Suche, Aufgaben und Menü (`safe-area-inset-bottom`); „Menü“ öffnet ein Blatt von unten mit den Seiten des Bereichs und „‹ Alle Bereiche“; Schnellsuche im Vollbild mit „Abbrechen“; schmalere, haftende Kopfzeile
- Neue Symbole in `Icon.tsx` (Stern, Pfeile, Menü, Schließen, Konto, Abmelden, Automatisch, Aufgaben, Glocke, Löschen, Evergreen, Gerät); keine Symbole mehr direkt im Markup von Kopfzeile und Glocke

### IT-Bestand

- Neue Aufgabe „Offene Vorgänge bearbeiten“ für `Bestand.Editor` (`modules/inventory/tasks.py`); damit bekommt „Bestand“ in der Bereichsleiste einen Punkt

### Tests und Dokumentation

- Backend: `test_navigation.py` (Rechte, nur eigene Einträge, Grenzen, Filter nach Entzug der Rolle, Aufgabe für offene Vorgänge); Frontend: `navigation.test.ts`, `nav.test.tsx`, Startseite; E2E für Desktop, Tablet und iPhone mit axe (`navigation.spec.ts`, `mobile.spec.ts`), bestehende E2E-Tests auf die neue Navigation umgestellt
- `docs/design.md`, `docs/spec.md`, `docs/datenschutz.md` („Zuletzt besucht“ als Nutzungsspur), `docs/security/asvs-l2.md`, `docs/a11y-wcag22.md` und Handbuch angepasst

## [0.71.0] – 2026-11-20

### IT-Bestand

- **Info-Fenster an den Plätzen im Grundriss:** Maus darüber oder Tastaturfokus zeigt Nummer, Raum, Typ, die Stellen mit Person und die Hardware am Arbeitsplatz und an seinen Stellen (höchstens 6, Rest als „und n weitere“); Klick öffnet den Arbeitsplatz. Bei Berührung öffnet das erste Antippen das Info-Fenster, das zweite den Arbeitsplatz. Treffer mindestens 24 px, Text auch für Screenreader
- Die Plätze erscheinen jetzt auch bei „Standorte“ (nicht im Bearbeiten-Modus)
- `GET /floors/{id}` liefert je Platz zusätzlich `shared`, `positions`, `hardware` und `hardware_more`
- Spec, Datenschutz und Handbuch angepasst

## [0.70.0] – 2026-11-20

### IT-Bestand

- **Ort sichtbar:** Unter dem Titel von Stelle, Arbeitsplatz und Gerät steht eine Ortszeile (Raum · Etage · Abschnitt · Standort · Stadt) mit Link zu „Standorte“. Der Reiter „Standort“ zeigt den Grundriss mit hervorgehobenen Räumen und den Plätzen der Arbeitsplätze; neu auch bei der Stelle (alle Räume ihrer Arbeitsplätze, Wahl der Etage). Geräte ohne eigenen Raum zeigen den Ort über ihren Arbeitsplatz oder ihre Stelle. API `GET /api/inventory/whereabouts/{art}/{id}`
- **Platz im Raum:** Bearbeiter setzen den Platz eines Arbeitsplatzes per Klick in den Grundriss oder per Zahlen (Prozent im Raum); `PUT /api/inventory/workplaces/{id}/spot`, Eintrag im Verlauf und im Audit-Log. Beim Raumwechsel entfällt der Platz. Die Etage liefert die Plätze mit (`workplaces`). Migration 0050
- **Arbeitsplätze ohne Bezeichnung:** Das Feld entfällt; Arbeitsplätze heißen nach ihrer Nummer, in Listen mit Raum (z. B. „AP-012 · Raum 2.14“). Vorhandene Bezeichnungen bleiben in der Datenbank, werden aber nicht mehr angezeigt

## [0.69.0] – 2026-11-20

IT-Bestand, Schritt 8: Statistik.

### IT-Bestand

- **Statistik** (`/bestand/statistik`): Geräte je Art, je Modell, nach Alter, je Standort, wo die Geräte sind, Betriebssystem, Verleih (offen, überfällig, neue Verleihe je Monat) und Ausmusterungen je Jahr mit Gründen. Filter nach Hersteller; je Auswertung Umschalter Balken/Kreis und Tabelle mit Anteil. Gezählt werden aktive Geräte, ausgemusterte nur bei den Ausmusterungen. API `GET /api/inventory/statistics?maker=`
- **Anschaffungsdatum** am Gerät (Anlegen, Bearbeiten, Übersicht, Verlauf); Grundlage für das Alter, bei Monitoren ersatzweise das Baujahr aus dem Custom Field. Migration 0049
- Diagrammfarben 4 bis 8 und „Andere“ als CSS-Variablen (Farbfolge der Diagramme, hell und dunkel)
- Neuer Menüpunkt „Statistik“ im IT-Bestand

### Behoben

- Die Suchfelder über den Listen „Vorgänge“ und „Verleih“ und im Standortbaum sehen jetzt aus wie die übrigen Eingabefelder (Höhe 44 px, Rand, Abstand innen)

## [0.68.0] – 2026-11-20

IT-Bestand, Schritt 7: Abgleich mit Entra.

### IT-Bestand

- Auftrag `bestand.entra` jede Stunde: prüft die Personen an Stellen und in offenen Verleihen über `GET /users/{id}`. Ist Entra nicht erreichbar oder nicht eingerichtet, ändert der Lauf nichts
- Name und Anmeldename (beim Verleih auch die Mailadresse) werden aus Entra nachgezogen, mit Eintrag im Verlauf der Stelle bzw. der verliehenen Geräte
- Neuer Vorgang **„Person nicht mehr aktiv“**, wenn ein Konto deaktiviert oder gelöscht ist: je Stelle und je offenem Verleih, einmal je Zeitraum der Inaktivität. Entscheidungen bei Stellen: Stelle frei machen, neue Person eintragen (der Server liest sie aus Entra), erst mal so lassen; beim Verleih: geklärt. Schließt sich selbst, wenn das Konto wieder aktiv ist oder der Verleih vollständig zurück ist
- Migration 0048 (`inventory_person_states`); Spec, Datenschutz, ASVS, Entra-Einrichtung und Handbuch angepasst

## [0.67.1] – 2026-11-20

### Behoben

- **Personensuche im IT-Bestand** (Stelle besetzen, neuer Verleih): meldete „Die Anmeldedaten für Entra sind nicht lesbar“, weil das Zertifikat der Collector-App nur im Container `worker` eingebunden war, die Suche aber im Container `web` läuft. `deploy/docker-compose.yml` bindet `collector_client_key.pem` und `collector_client_cert.pem` jetzt auch in `web` ein; `deploy/README.md` angepasst. **Beim Update die neue `docker-compose.yml` übernehmen.**

## [0.67.0] – 2026-11-20

### IT-Bestand

- **Vorgänge und Verleih:** Sofortsuche über der Liste (auf dem Server, kurze Verzögerung beim Tippen). Vorgänge werden in Nummer, Titel und Angaben durchsucht, Verleihe in Nummer, Person und den Geräten (Name, Seriennummer, Inventurnummer)
- Beide Listen laden seitenweise (50 Einträge) mit „x von y“ und „Mehr anzeigen“; die API hat dafür `q`, `offset`, `limit` (höchstens 200) und liefert `total`. Nach einer Änderung lädt die Liste so viele Einträge neu, wie zu sehen waren

## [0.66.0] – 2026-11-20

IT-Bestand, Schritt 6: Verleih.

### IT-Bestand

- **Verleih** (`/bestand/verleih`): Geräte an eine Person aus Entra verleihen, mit Rückgabedatum (höchstens ein Jahr) und optionaler Notiz. Ein Verleih hat eine Nummer aus dem neuen Nummernkreis „Verleih“ (Vorgabe `L-`) und kann mehrere Geräte umfassen. Verleihbar sind aktive Geräte ohne Stelle und Arbeitsplatz, die nicht schon verliehen sind (Datenbank-Index: ein Gerät höchstens einmal offen). Liste mit Ausgeliehen, Überfällig, Zurück und Alle
- Rückgabe einzeln oder vollständig; je Rückgabe ein Vorgang „Rückgabe prüfen“ (Entscheidungen: geprüft und zurück ins Lager mit optionalem Raum, defekt oder unvollständig). Rückgabedatum beim Verleih änderbar
- **Nachrichten an die Person** per Mail und Teams (über den vorhandenen SMTP-Server und Teams-Workflow): bei Ausgabe, zwei Tage vor dem Rückgabedatum, bei Überfälligkeit am Tag danach und dann wöchentlich, bei vollständiger Rückgabe. Inhalt nur Verleihnummer und Datum. Auftrag `bestand.verleih` alle 15 Minuten; bis zu fünf Versuche, nach drei Tagen verfallen; Stand je Nachricht beim Verleih sichtbar
- Die Mailadresse liest der Server über die Objekt-ID selbst aus Entra (`GET /users/{id}`); deaktivierte Konten werden abgelehnt. Die Personensuche liefert dafür zusätzlich `mail`
- Vorgang **„Verleih überfällig“** am Tag nach dem Rückgabedatum (Entscheidungen: verlängern, geklärt); schließt sich, wenn alles zurück ist. Nach „geklärt“ kommt erst nach einem neuen Rückgabedatum wieder einer
- **Gerät:** Hinweis „Verliehen an …“ mit Link; verliehene Geräte lassen sich nicht einer Stelle oder einem Arbeitsplatz zuordnen und nicht ausmustern
- Neues Icon „Verleih“; Migration 0047, Spec, Datenschutz, ASVS und Handbuch angepasst

## [0.65.0] – 2026-11-20

IT-Bestand, Schritt 5: Monitore aus dem Custom Field in NinjaOne und technische Daten aus Lenovo PSREF.

### IT-Bestand

- **Monitore aus NinjaOne:** Ist in der Verwaltung der interne Name des Custom Fields eingetragen, liest der Abgleich es für alle Geräte über `/v2/queries/custom-fields` (seitenweise). Eine Zeile je Monitor, Felder mit `|` getrennt (Hersteller-Kennung aus EDID, Modell, Seriennummer, ProductCode, Baujahr-KW, Anschluss, zuletzt gesehen); Kopfzeile und Zeilen ohne Seriennummer fallen weg, bekannte Hersteller-Kennungen (LEN, DEL, HWP, SAM …) werden zu Namen
- Erkannt wird ein Monitor an der Seriennummer. Neu an einem **PC mit Arbeitsplatz**: direkt an diesen Arbeitsplatz. Neu an einem **Notebook** oder PC ohne Arbeitsplatz: Vorgang „Neuer Monitor“ mit vorgeschlagenem Arbeitsplatz (der des Rechners oder der erste seiner Stelle); Entscheidungen: am Arbeitsplatz anlegen, der Stelle zuordnen, nicht übernehmen (wird nicht wieder gemeldet)
- Hängt ein bekannter Monitor an einem anderen Rechner, ändert sich nur „Angeschlossen an“ mit Eintrag im Verlauf; Arbeitsplatz oder Stelle bleiben
- **Technik:** beim Monitor „Angeschlossen an“ mit Link und die Werte aus dem Custom Field; beim Rechner die angeschlossenen Monitore
- „Verbindung prüfen“ zählt auch die Monitore im Custom Field
- **Lenovo PSREF** (in der Verwaltung bei NinjaOne einschaltbar, Vorgabe aus): Auftrag `bestand.psref` einmal am Tag für Lenovo-Modelle, die im Bestand vorkommen. Rechner über den Maschinentyp als Modellname (z. B. `10T7004BGE`, `/api/model/Info/SpecData`), Monitore über den Produktschlüssel aus dem Modellnamen (`/api/product/Compare/LoadSpecData`, Schreibweisen `ThinkVision_<Modell>_Monitor` und `ThinkVision_<Modell>`). Gespeichert je Modell: Name, Link, Merkmale, Status, Zeitpunkt; erneut nach 30 Tagen (gefunden) oder 7 Tagen (nicht gefunden, Fehler), höchstens 40 Modelle je Lauf mit Pause dazwischen. Gesendet wird nur die Modellbezeichnung
- **Technik:** Abschnitt „Lenovo PSREF“ mit Link, Kamera, Mikrofon und Lautsprecher (soweit genannt), Eckdaten und allen Merkmalen zum Aufklappen; Bearbeiter können mit „Bei PSREF abrufen“ sofort neu abfragen (`POST /api/inventory/hardware/{id}/psref`)
- Die PSREF-Schnittstellen sind nicht offiziell dokumentiert; ändert Lenovo sie, steht beim Modell „Abruf fehlgeschlagen“ oder „nicht gefunden“, der Bestand bleibt unberührt
- Migrationen 0045 und 0046, Spec, Datenschutz, ASVS und Handbuch angepasst

## [0.64.0] – 2026-11-20

IT-Bestand, Schritt 4: Abgleich mit NinjaOne und Vorgänge.

### IT-Bestand

- **Abgleich mit NinjaOne** alle 30 Minuten (Auftrag `bestand.ninjaone`): Anmeldung als API-App mit Client-ID und Secret (OAuth 2.0 Client Credentials, Scope „monitoring“), gelesen werden nur Arbeitsplatzrechner (Windows, macOS, Linux) über `/v2/devices-detailed` und `/v2/policies`. Erkennung erst über die NinjaOne-ID, dann über die Seriennummer; der Hostname ist nur ein Hinweis. Hostname, Kenndaten (Betriebssystem, IP-Adressen, Arbeitsspeicher, Richtlinie, zuletzt online) werden übernommen und stehen im Verlauf. Liefert NinjaOne keine Geräte, obwohl welche verknüpft sind, bricht der Lauf ohne Änderungen ab
- **Vorgänge** (`/bestand/vorgaenge`): Eingang für neue Geräte aus NinjaOne und Geräte, die dort fehlen; Nummer aus dem Nummernkreis (Vorgabe `V-`), Status neu, in Bearbeitung, fertig; „Ich übernehme“, Notizen, Verlauf. Entscheidungen für neue Geräte: Stelle, Arbeitsplatz, Lager (mit Raum), „Ist dasselbe Gerät“ (vorhandenes Gerät übernimmt den Eintrag), nicht aufnehmen (wird nicht wieder gemeldet). Für fehlende Geräte: ausgemustert (erst nach dem Ausmustern), verloren oder gestohlen, prüfen; taucht ein Gerät wieder auf, schließt sich der Vorgang
- Neue Geräte aus NinjaOne bekommen Art (Notebook oder PC nach Bauform), Hersteller und Modell; fehlen Hersteller oder Modell in den Stammdaten, legt die Werkbank sie an
- **Gerät:** neuer Reiter „Technik“ mit den Kenndaten aus NinjaOne; Hostname und Seriennummer verknüpfter Geräte lassen sich nicht von Hand ändern
- **Verwaltung › Verbindungen:** NinjaOne mit Region, Client-ID und Secret (verschlüsselt gespeichert), „Verbindung prüfen“; Stand und „Jetzt abgleichen“ auf der Seite Vorgänge
- **Auswahl nach Organisation und Geräterolle** (je mehrfach, leer heißt alle): Listen aus NinjaOne (`/v2/organizations`, `/v2/roles`, nur Rollen für Arbeitsplatzrechner) über `POST /api/admin/settings/ninjaone/options`. Die Auswahl legt fest, welche neuen Geräte einen Vorgang bekommen; verknüpfte Geräte gleicht die Werkbank weiter ab, damit eine geänderte Auswahl keine Vorgänge „fehlt“ auslöst. Organisation und Geräterolle stehen im Reiter „Technik“
- **Standorte:** gleichmäßigere Abstände im Baum, in der Raumliste und in den Formularen; Namen im Baum brechen nur noch an Leerzeichen um, die Anzahl rutscht bei Platzmangel in die nächste Zeile
- **Benachrichtigungen:** neuer Vorgang (Bearbeiter des IT-Bestands) und fehlgeschlagener Abgleich, nur mit Nummer und Link
- Migration 0044, Spec, Datenschutz, ASVS und Handbuch angepasst

## [0.63.0] – 2026-11-20

IT-Bestand, Schritt 3: Stellen, Arbeitsplätze und Ausstattungsvorlagen.

### IT-Bestand

- **Stellen:** neue Seiten `/bestand/stellen` (Liste mit Suche) und je Stelle mit den Reitern Übersicht, Arbeitsplätze, Hardware und Verlauf; Nummer aus dem Nummernkreis, Abteilung, Besetzung durch eine Person aus Entra (Suche über Microsoft Graph mit `User.Read.All`, nur für `Bestand.Editor`); Löschen nur ohne Hardware
- **Arbeitsplätze:** neue Seiten `/bestand/arbeitsplaetze` (Liste mit Filtern einzeln, geteilt, frei, Ausstattung fehlt) und je Arbeitsplatz mit den Reitern Übersicht, Ausstattung, Hardware, Standort und Verlauf; Einzelarbeitsplatz höchstens eine Stelle, geteilter mehrere
- **Ausstattungsvorlagen** in den Stammdaten: Zeilen mit passenden Hardware-Arten und Anzahl; am Arbeitsplatz zeigt die Werkbank, was fehlt (Hardware am Platz und an seinen Stellen, jedes Gerät zählt einmal)
- **Stammdaten:** neu Abteilungen, Ausstattung Arbeitsplatz und Nummernkreise (Präfix je Kreis, Vorgabe `ST-` und `AP-`)
- **Gerät:** „Zugeordnet zu“ Stelle oder Arbeitsplatz (höchstens eins), mit Link in der Übersicht und im Verlauf; die Liste findet Geräte auch darüber
- **Suche** der Werkbank findet Stellen und Arbeitsplätze
- **Verlauf** je Stelle und Arbeitsplatz; Audit-Log ohne Namen von Personen
- Räume mit Arbeitsplätzen und Hardware-Arten in einer Vorlage lassen sich nicht löschen
- Migration 0043, Spec, Entra-Einrichtung, Datenschutz, ASVS und Handbuch angepasst

## [0.62.0] – 2026-11-20

IT-Bestand, Schritt 2: Standorte mit Grundrissen und Räumen.

### IT-Bestand

- **Standorte:** neue Seite `/bestand/standorte` mit Baum Stadt › Standort › Gebäudeabschnitt › Etage (zugeklappt, offen ist der Weg zur gewählten Etage), Suche über alle Ebenen und Räume, Raumliste neben dem Grundriss; auf schmalen Bildschirmen „Etage wechseln“ statt des Baums
- **Grundriss** je Etage als PNG, JPEG oder WebP (Prüfung am Inhalt, 50 bis 12 000 Pixel je Seite, höchstens `INVENTORY_PLAN_MAX_MB`, Vorgabe 10 MB), gespeichert in der Datenbank; Auslieferung mit `Cache-Control: no-store`, `nosniff` und `Content-Security-Policy: default-src 'none'; sandbox`
- **Räume** als Rechtecke auf dem Grundriss: aufziehen, verschieben, Größe ändern; ohne Maus über Zahlenfelder (Lage in Prozent). Lage wird serverseitig geprüft
- **Pflege der Struktur** für `Bestand.Editor`: anlegen, umbenennen, löschen (nur, was leer ist; Räume nur ohne Hardware)
- **Gerät:** Raum zuordnen (beim Erfassen und Bearbeiten), Angabe „Standort“ in der Übersicht, neuer Reiter „Standort“ mit hervorgehobenem Raum, Spalte „Standort“ in der Liste und in der Suche; Raumwechsel steht im Verlauf
- **Suche** der Werkbank findet auch Räume
- Migration 0042, Spec, Datenschutz, ASVS und Handbuch angepasst

## [0.61.0] – 2026-11-20

Neuer Bereich IT-Bestand, Schritt 1: Hardware von Hand, Inventurnummer, Ausmustern, Stammdaten.

### IT-Bestand

- **Rollen** `Bestand.Reader` (ansehen) und `Bestand.Editor` (pflegen); neuer Bereich „IT-Bestand“ in der Navigation mit „Hardware“ und „Stammdaten“
- **Hardware:** Liste mit Status-Filter (im Bestand, ausgemustert, alle), Suche über Bezeichnung, Art, Modell, Seriennummer, Inventurnummer und Hostname, Filter nach Art; Gerät mit Reitern Übersicht und Verlauf
- **Erfassen und Bearbeiten** von Hand; Seriennummer (ohne Groß-/Kleinschreibung) und Inventurnummer sind eindeutig, bei einer Doppelung nennt die Antwort das andere Gerät
- **Inventurnummer** mit eigenem Endpunkt (`PUT /api/inventory/hardware/{id}/inventory-no`) und Rückfrage in der Oberfläche, auch beim Anlegen
- **Ausmustern** statt Löschen: Grund aus den Stammdaten, Verbleib (entsorgt, verkauft oder abgegeben, an Leasing zurück, beim Hersteller), Datum (höchstens ein Tag in der Zukunft wegen Zeitzone), Notiz; bei Arten mit Datenträger ist die Bestätigung „gelöscht oder vernichtet“ Pflicht. „Wieder in Betrieb nehmen“ macht es rückgängig
- **Verlauf** je Gerät; Texte erzeugt die Werkbank selbst, Darstellung nur als Text
- **Stammdaten:** Hardware-Arten mit Merkmal „hat Datenträger“, Hersteller mit Modellen, Gründe fürs Ausmustern; Startwerte über die Migration; verwendete Einträge lassen sich nicht löschen
- **Suche** der Werkbank liefert Geräte (LIKE-Platzhalter werden als Text behandelt)
- **Audit-Log** für alle Änderungen (Modul `bestand`), ohne Personendaten
- **Tabellen als Karten:** neue gemeinsame Klasse `table-cards` mit `data-label` je Zelle; unter 760 px Breite des Bereichs werden Zeilen zu Karten
- Migration 0041, Spec, Entra-Einrichtung, Datenschutz, ASVS und Handbuch angepasst

## [0.60.0] – 2026-11-18

Abstände im Menü einstellbar.

### Werkbank

- **Konto › Darstellung › Abstände im Menü:** Kompakt, Normal oder Weiträumig. Ändert die Höhe der Einträge (34, 44 oder 52 px), die Luft zwischen Einträgen und zwischen Gruppen; wirkt zusammen mit der Schriftgröße. Bei Bedienung mit dem Finger bleiben Einträge auch kompakt mindestens 44 px hoch. Gespeichert je Browser, beim Laden ohne Springen gesetzt
- Spec und Handbuch angepasst

## [0.59.1] – 2026-11-18

KI-Texte mit Anthropic: Verbindungstest schlug fehl.

### Werkbank

- **Anthropic:** Neuere Modelle lassen das Mitdenken nicht abschalten (400: „thinking.type.disabled is not supported for this model“). Die Werkbank schickt jetzt adaptives Mitdenken mit geringem Aufwand (`thinking: adaptive`, `output_config.effort: low`) und erlaubt 4.000 Tokens, damit Denken und der kurze Text Platz haben; der Text bleibt auf 1.500 Zeichen begrenzt
- Spec und Hinweis in der Verwaltung angepasst

## [0.59.0] – 2026-11-18

KI-Texte: Anthropic direkt anbinden.

### Werkbank

- **KI-Texte, Art der Schnittstelle:** neben „OpenAI-kompatibel“ jetzt „Anthropic (Claude)“ über die eigene Schnittstelle von Anthropic (`/messages`, Kopfzeilen `x-api-key` und `anthropic-version`). Mitdenken ist ausgeschaltet und `temperature` wird nicht geschickt; über die Kompatibilitätsschicht lehnten Claude-5-Modelle die Anfrage mit 400 ab. Bei Wahl von Anthropic und leerer Adresse setzt die Oberfläche `https://api.anthropic.com/v1`
- Bestehende Einstellungen bleiben OpenAI-kompatibel
- **Fehlermeldung des Anbieters:** Verbindungstest und Auftrag nennen sie jetzt mit (gekürzt auf 200 Zeichen, einzeilig, nie der Schlüssel)
- Spec und Handbuch angepasst

## [0.58.0] – 2026-11-18

Schriftgröße im Menü einstellbar.

### Werkbank

- **Konto › Darstellung › Schriftgröße im Menü:** Klein, Normal, Groß oder Sehr groß (90, 100, 115 oder 130 %). Gilt für die Navigation links und das aufgeklappte Menü auf dem Handy, nicht für die Seiten; Symbole und Menübreite wachsen mit, Einträge bleiben mindestens 44 px hoch. Gespeichert je Browser wie die Darstellung, beim Laden ohne Springen gesetzt (`public/theme.js`), andere Tabs übernehmen die Auswahl
- Auf der Kontoseite stehen die Überschriften beider Auswahlen jetzt sichtbar
- Handbuch angepasst

## [0.57.1] – 2026-11-18

Microsoft 365: Abruf der Nutzung schlug fehl.

### Microsoft 365

- **Nutzung:** Microsoft liefert die Berichte je nach Tenant von einem regionalen Host statt von `reports.office.com`; die Werkbank lehnte diese Adresse ab („Unerwartete Download-Adresse des Berichts“). Erlaubt sind jetzt alle Hosts `reports*.office.com` (auch mit Unterdomänen), weiterhin nur HTTPS, ohne eigenen Port und ohne Token
- Die Fehlermeldung nennt den abgelehnten Host (nie den Pfad mit dem Download-Schlüssel)
- Doku: Spec, Entra-Einrichtung, Inbetriebnahme, Datenschutz

## [0.57.0] – 2026-11-18

Diagramme: kleine Änderungen werden sichtbar.

### Werkbank

- **Liniendiagramme** (Lizenzen, Benutzer, Nutzung, DNS-Abgleich): Jede Reihe steht in einem eigenen Feld mit eigener Achse, eng um ihre Werte statt einer gemeinsamen Achse ab dem kleinsten Wert aller Reihen. Vorher verschwanden kleine Änderungen (wenige Stück bei Hunderten) als gerade Linie, besonders neben einer Reihe mit ganz anderer Größe. Mindestens vier Einheiten Bereich, damit eine Änderung um 1 nicht das ganze Feld füllt; bei positiven Werten nie unter null
- Spec und Handbuch angepasst

## [0.56.0] – 2026-11-17

Microsoft 365: Nutzung der Dienste.

### Microsoft 365

- **Nutzung (neue Seite unter Tenant):** aktive und inaktive Benutzer je Dienst (Exchange, OneDrive, SharePoint, Teams, Viva Engage) für 7, 30, 90 oder 180 Tage, Verlauf der aktiven Benutzer je Tag und Dienst (auch als Tabelle); Rolle `Tenant.Reader`
- Abruf über die Collector-App alle 12 Stunden (`TENANT_USAGE_ENABLED`, Berechtigung `Reports.Read.All`): nur die Berichte mit Summen (`getOffice365ServicesUserCounts`, `getOffice365ActiveUserCounts`), nie Berichte je Person; Download von `reports.office.com` ohne Token, andere Adressen werden abgelehnt; Tageswerte bleiben drei Jahre
- API: `GET /api/tenant/usage?days=7|30|90|180`
- Migration 0040: Tabellen `tenant_usage_periods` und `tenant_usage_days`

### Doku

- Spec 4 und 7a, Seitenübersicht; Entra-Einrichtung 4.1 (`Reports.Read.All`), Inbetriebnahme (ausgehend `reports.office.com`), Datenschutz, `.env.example`, Handbuch (Nutzung, Rollen)

## [0.55.0] – 2026-11-17

Microsoft 365: Snapshots vergleichen und exportieren; Rolle Werkbank.Auditor entfällt.

### Microsoft 365

- **Snapshots vergleichen:** zwei Abrufe wählen (Vorgabe: vorletzter und letzter), Liste aller neuen, geänderten und entfernten Einstellungen mit Wert vorher und nachher; der ältere Abruf ist immer „vorher“, fehlgeschlagene Abrufe sind nicht wählbar; höchstens 2.000 Zeilen, der Rest steht im Export
- **Snapshots exportieren:** Stand eines Abrufs als JSON oder CSV (Semikolon, UTF-8 mit BOM, Schutz vor Formel-Injektion); Download ohne Cache, jeder Export im Audit-Log (`snapshot.export`)
- API: `GET /api/m365-config/snapshots/compare?from=&to=`, `GET /api/m365-config/snapshots/{id}/export.json`, `GET …/export.csv` (Config.Reader oder Config.Reviewer)

### Werkbank

- **Rolle `Werkbank.Auditor` entfällt:** Audit-Log und Rollenübersicht sehen nur noch Admins; wer die Rolle in Entra noch hat, verliert den Zugriff aufs Audit-Log

### Doku

- Spec: offene Punkte bereinigt (MFA und Datenschutz regelt der Betreiber außerhalb der Werkbank), Snapshots, Stand der Umsetzung; Entra-Einrichtung und ASVS ohne Auditor-Rolle; Handbuch (Snapshots, Rollen)

## [0.54.0] – 2026-11-17

Push aufs Handy.

### Werkbank

- **Push:** Die Verwaltung schaltet Push unter Verwaltung › Mail & Teams ein; dabei entsteht ein VAPID-Schlüsselpaar, der private Teil liegt verschlüsselt in der Datenbank
- Konto: „Push auf diesem Gerät einschalten“ (Erlaubnis des Browsers), Liste der Geräte mit Entfernen, Testnachricht; je Art die neue Spalte „Push“ (Vorgabe: aus); auf iPhone/iPad Hinweis, dass Push nur in der App vom Home-Bildschirm geht
- Versand alle 2 Minuten als Sammelnachricht je Person an alle ihre Geräte: Name, Bereich und Anzahl, nie fachliche Inhalte; Tippen öffnet „Benachrichtigungen“; verschlüsselt nach RFC 8291 und signiert nach RFC 8292, ohne Zusatzpaket; nur an bekannte Push-Dienste, abgelaufene Abos werden gelöscht
- API: `GET /api/notifications/push`, `POST …/push/subscriptions`, `POST …/push/subscriptions/remove`, `DELETE …/push/subscriptions/{id}`, `POST …/push/test`, `PUT /api/admin/settings/push`; Einstellungen je Art mit `push`
- Migration 0039: Tabelle `push_subscriptions`, Spalte `notifications.pushed_at`

### Doku

- Spec 6.7 und 11, Datenschutz, Betrieb (ausgehende Verbindungen), Handbuch (Konto, Verwaltung, Hilfe)

## [0.53.0] – 2026-11-17

Microsoft 365: Intune in der Konfiguration.

### Microsoft 365

- **Intune:** Anleitung und Auswahl der Typen für UTCM (`COLLECTOR_RESOURCES`) in fünf Gruppen: Compliance, Konfigurationsprofile, Endpunktsicherheit, App-Schutz und App-Konfiguration, Registrierung (inkl. Autopilot); verständliche Namen dieser Bereiche im Baum

### Doku

- Einrichtung (`docs/entra-setup.md` 4.6 Intune, Grenzen jetzt 4.7), `.env.example`, Spec 7.1, Datenschutz

## [0.52.0] – 2026-11-17

Microsoft 365: Teams und SharePoint in der Konfiguration.

### Microsoft 365

- **SharePoint und OneDrive:** Der Abruf liest mit `COLLECTOR_SHAREPOINT_ENABLED=true` zusätzlich die Mandanteneinstellungen über Microsoft Graph (`/admin/sharepoint/settings`, Berechtigung `SharePointTenantSettings.Read.All`); Quelle `graph:sharepoint`, ein Objekt „SharePoint und OneDrive“ unter SharePoint › Mandanteneinstellungen; zählt nicht gegen das Kontingent von UTCM; schlägt es fehl, ist der Abruf teilweise erfolgreich und nichts gilt als entfernt
- **Teams:** Anleitung und Auswahl der organisationsweiten Richtlinien für UTCM (`COLLECTOR_RESOURCES`), verständliche Namen der Teams-Bereiche im Baum
- Snapshots: Die Quelle SharePoint heißt „SharePoint und OneDrive (Graph)“

### Doku

- Einrichtung (`docs/entra-setup.md` 4.4 Teams, 4.5 SharePoint und OneDrive, 4.6 Grenzen), `.env.example`, Spec 7.1, Datenschutz, Handbuch

## [0.51.0] – 2026-11-17

Dienststatus ohne doppelten Kalender.

### Microsoft 365

- Dienststatus: Der Kalender je Dienst steht nur noch im Würfel der Kachel (jetzt mit Legende); der Abschnitt unten heißt „Meldungen der letzten 90 Tage“ und enthält nur noch die Liste

### CI

- `npm audit` blockiert nur noch bei Lücken in Paketen der ausgelieferten App (`--omit=dev`); Treffer in Entwicklungs- und Testwerkzeugen erscheinen als Warnung. Anlass: eine neue Lücke in `picomatch` (nur in Vite, Vitest und ESLint) ohne korrigierte Version

### Doku

- Spec, ASVS, Handbuch (Dienststatus)

## [0.50.0] – 2026-11-17

DNS-Abgleich mit Filtern je Stand und aufgeräumtem Layout.

### IT-Monitoring

- DNS-Abgleich: Die Kacheln oben (Geprüft, In Ordnung, Abweichend, Fehlt öffentlich, Fehler bei der Abfrage, Neu) filtern per Klick die Einträge
- Filter über der Liste: Probleme, Abweichend, Fehlt öffentlich, Fehler, In Ordnung, Neu, Alle, jeweils mit Anzahl; auch über die Adresse (`?ansicht=abweichend` usw.)
- Layout: Suchfeld wie im Rest der Werkbank, je Zone eine Überschrift mit Anzahl statt einer Tabellenüberschrift in der Mitte, Werte ohne Aufzählungspunkte, abweichende Werte markiert, Spalten oben ausgerichtet

### Doku

- Spec (Seitenübersicht), Handbuch (DNS-Abgleich)

## [0.49.0] – 2026-11-17

Dienststatus übersichtlicher; Zertifikate ohne Handlungsbedarf gleich als Waben.

### Microsoft 365

- Dienststatus: Jede Kachel hat ein Würfel-Symbol, das den Kalender der letzten 90 Tage dieses Dienstes zeigt (Maus: beim Darüberfahren; Tastatur und Handy: Antippen, Escape schließt)
- Dienststatus: Meldungen gegliedert in Art, Dienst und Stand, darunter Titel, dann Kennung, Zeitraum ohne Sekunden und Dauer
- Dienststatus: Von den in den letzten 30 Tagen beendeten Meldungen stehen zuerst die fünf neuesten, „Alle anzeigen“ zeigt den Rest; eine Meldung aus einem Link bleibt sichtbar
- Zertifikate und Secrets: Ohne Handlungsbedarf öffnet die Seite mit der Wabenansicht

### Doku

- Handbuch (Dienststatus, Zertifikate und Secrets)

## [0.48.0] – 2026-11-17

Verwaltung als eigener Bereich; letzte Aktivitäten auf der Startseite.

### Werkbank

- **Verwaltung** ist ein eigener Bereich in der Navigation (nur `Werkbank.Admin`) mit den Seiten Allgemein (`/verwaltung`: Branding, Aufbewahrung des Audit-Logs, Vorlauf für Zertifikate und Secrets), Rollen (`/verwaltung/rollen`), Mail & Teams (`/verwaltung/mail-teams`), Verbindungen (`/verwaltung/verbindungen`: KI-Texte, NetBox, Abfragen ins Internet) und Audit-Log (`/audit`); nach der erneuten Anmeldung geht es zurück auf dieselbe Seite
- Der Bereich „Werkbank“ enthält nur noch Start und Suche; der leere Platzhalter „Reports“ ist entfernt
- `Werkbank.Auditor` sieht das Audit-Log nicht mehr in der Oberfläche, die Schnittstelle `/api/audit` bleibt für die Rolle lesbar
- Handy: „Abmelden“ steht unten im Menü statt in der Kopfzeile; das Logo wurde dort seit 0.46.0 zusammengedrückt und rutschte unter Glocke und Aufgaben
- Startseite: „Letzte Aktivitäten“ mit den acht neuesten Meldungen der Glocke, gelesen oder nicht; ein Klick öffnet die Seite und markiert die Meldung als gelesen

### IT-Budget

- Budgetposten: Ist im Formular schon etwas eingetragen, fragt „Tags verwalten“ vor dem Wechsel nach, statt die Eingaben stillschweigend zu verwerfen

### Doku

- Spec: Reports für die M365-Konfiguration entfallen, kein Virenscan, Domains aus der Planung genommen, Verwaltung ohne Beschränkung auf das interne Netz (Step-up genügt), Seitenübersicht und Stand der Umsetzung aktualisiert
- Handbuch: Überblick, Startseite, Verwaltung und Audit-Log

## [0.47.0] – 2026-11-17

Einstellungen und Änderungen in Microsoft 365 übersichtlicher gegliedert.

### Microsoft 365

- Einstellungen als aufklappbarer Baum Dienst › Bereich › Objekt › Eigenschaft statt einer Zeile je Eigenschaft; je Knoten Zähler für offene Änderungen und Abweichungen, je Objekt die Zahl der Eigenschaften und „entfernt“; Eigenschaften mit kurzem Wert, erst beim Aufklappen geladen; bei Suche oder „Nur Abweichungen“ sind Dienste und Bereiche offen; eine direkt geöffnete Einstellung klappt ihren Weg auf
- Änderungen nach Dienst › Bereich gegliedert (Bereich mit der neuesten Änderung zuerst), Auswahl „Dienst und Bereich“ mit Anzahl, „Alle auswählen“ je Bereich; die Zähler der Status-Filter gelten für den gewählten Dienst und Bereich
- API: `GET /api/m365-config/settings/tree`; `GET …/settings` mit `area` und `object_id`; `GET …/changes` mit `workload` und `area`, Antwort mit `groups`, Änderungen mit `area`

### Doku

- Spec (Seitenübersicht M365), Handbuch (Einstellungen, Änderungen bewerten)

## [0.46.0] – 2026-11-17

Dienststatus mit Gründen und lesbarem Kalender; Tags am Budgetposten sichtbar.

### Microsoft 365

- Dienststatus: Die Kachel richtet sich nach den offenen Meldungen (Störung, Hinweis, in Ordnung) statt nach dem Übersichtsstatus von Microsoft und nennt sie als Grund mit Sprung zur Meldung; der Status laut Microsoft steht klein dabei
- Offen ist eine Meldung, solange ihr Status nicht behoben, beendet, Fehlalarm oder ausgesetzt ist; unbekannte Status gelten nicht mehr als Einschränkung
- „Letzte 90 Tage“ als Kalender mit größeren Feldern (Wochen als Spalten, Montag oben, Monatsnamen) und darunter die Liste der Meldungen des Zeitraums mit Dauer
- API: `services[].level`, `services[].reasons`, `timeline_issues`

### IT-Budget

- Tags stehen im Formular des Budgetpostens sichtbar statt unter „Weitere Angaben“; der Budgetverwalter sieht den Weg zu Einstellungen › Tags

### Behoben

- Ausfalldauer: Gleichzeitige Störungen eines Dienstes zählen nur einmal, Fehlalarme gar nicht mehr (auch nicht in Zahlen, Kalender und Monaten); Störungen über den Jahreswechsel werden auf beide Jahre verteilt
- Microsoft 365 › Änderungen: Die Detailansicht neben der Liste lässt sich auf großen Bildschirmen bis zum Ende scrollen
- Handy: Mit offenem Menü passte „Abmelden“ oben rechts nicht ganz auf den Bildschirm; der Name in der Kopfzeile kürzt sich bei Platzmangel, das Menü macht die Seite nicht mehr breiter

### Doku

- Spec (Dienststatus), Handbuch (Dienststatus, Budgetposten)

## [0.45.0] – 2026-11-17

Import aus Excel im IT-Budget; neues Symbol der Werkbank.

### IT-Budget

- Neuer Unterbereich **Import** (`/budget/import`, nur `Budget.Manager`): je Excel-Datei ein Vorgang (Entwurf → in Arbeit → abgeschlossen), Zeilen einzeln übernehmen oder überspringen
- Lesen von .xlsx ohne Zusatzpaket (`xlsx_read.py`): erstes sichtbares Blatt, geteilte und eingebettete Texte, Zahlen, Datumsformate, gespeicherte Werte von Formeln; Grenzen für Archiv, Größe, Zeilen und Spalten; XML mit DOCTYPE/ENTITY wird abgelehnt
- Erkennung des bisherigen Aufbaus (`excel_import.py`): Geschäftsjahr aus der Überschrift, Kopfzeile, Kontospalten mit Nummer darüber, „Jährlich“, Konten mit Budget unter der Tabelle; Kostenstelle und „Projekte“ werden ignoriert; Hinweise je Zeile
- Start: Geschäftsjahr, Steuersatz als Vorgabe, Art neuer Konten; fehlende Konten und je Konto ein einmaliger Posten „Allgemein <Geschäftsjahr>“ mit dem Budget aus der Datei
- Zeile übernehmen: Partner (gleich, ähnlich ohne Rechtsform, je Firma entschieden, neu oder frei gewählt), gebuchte Rechnung mit einer Position, Netto aus Brutto, schließt den Posten nicht ab; doppelte Rechnungsnummer je Partner wird abgelehnt
- Vorschläge für die Planung: übernommene Zeilen mit „Jährlich“ als Budgetposten ab dem folgenden Geschäftsjahr
- Aufgabe auf der Startseite für offene Vorgänge; Audit-Log `budget.import_…`
- API: `GET`/`POST /api/budget/imports`, `GET`/`DELETE /api/budget/imports/{id}`, `POST …/{id}/start`, `POST …/{id}/rows/{row}/take|skip|reopen`, `POST …/{id}/plan`
- Migration 0038: Tabellen `budget_imports`, `budget_import_rows`

### Werkbank

- Neues Standard-Favicon und neue App-Icons (Werkbank von vorn mit Schraubenschlüssel und Hammer) und dasselbe Zeichen links oben in der Kopfzeile, solange kein eigenes Logo hinterlegt ist; ein eigenes Favicon oder Logo aus dem Branding hat weiter Vorrang

### Behoben

- Breite Tabellen machten die Seite auf Handy und Tablet breiter als den Bildschirm, wenn Text nur für Screenreader am rechten Rand der Tabelle stand; Tabellen halten ihn jetzt in ihrem Scrollbereich

### Doku

- Spec 7b, ASVS, Handbuch (IT-Budget › Import aus Excel)

## [0.44.0] – 2026-11-17

Neuer Bereich IT-Projekte; Rollen je Person in der Verwaltung.

### IT-Projekte

- Neuer Bereich **IT-Projekte** (`/projekte`) mit den Rollen `Projekte.Reader` (lesen) und `Projekte.Editor` (anlegen und pflegen)
- Projektliste mit Status, veranschlagt, geplant, Ist, offenen Punkten und letztem Jour Fixe; Filter nach Status, Suche
- Projekt mit den Reitern Übersicht, Budget, Jour Fixe, Aufgaben und Einstellungen (`/projekte/{id}/…`)
- Budget: veranschlagtes Budget (brutto) im Projekt; geplant und Ist aus den Budgetposten des IT-Budgets mit diesem Projekt (geplant = Prognose minus gebuchtes Ist je Geschäftsjahr der Laufzeit, Posten ohne Ende bis zum laufenden Geschäftsjahr, stillgelegte Posten planen nichts mehr); Summen je Geschäftsjahr; Hinweis bei Überschreitung
- Jour Fixe: Einträge mit Datum, Titel und Protokoll in Markdown (Überschriften, Listen, Checklisten, Zitate, fett, kursiv, Code, nur https-Links); Darstellung ohne HTML, eigener kleiner Parser ohne neue Abhängigkeit; Leiste zum Formatieren und Vorschau; bis 10 PDF-Anhänge je Eintrag mit je bis 20 MB (Prüfung auf echtes PDF, Ablage unter zufälligem Namen, Download nur als Anhang)
- Aufgaben: grobe Liste mit Text, zuständig (Freitext) und Datum, abhaken, löschen
- Einstellungen: Name, Beschreibung, Status, Laufzeit, veranschlagtes Budget mit Freigabedatum und Notiz, interne und externe Ansprechpartner als Freitext (keine Abfrage aus Entra), Links (nur https) mit Reihenfolge; Projekt löschen (Budgetposten bleiben und verlieren nur die Zuordnung)
- Suche findet Projekte nach Name und Beschreibung
- API: `GET`/`POST /api/projects`, `GET /api/projects/choices`, `GET`/`PUT`/`DELETE /api/projects/{id}`, `GET /api/projects/{id}/budget`, Aufgaben unter `/api/projects/{id}/tasks`, Jour Fixe unter `/api/projects/{id}/meetings` mit Anhängen unter `…/files`
- Neue Einstellungen `PROJECT_DOCUMENTS_DIR` (Vorgabe `/data/belege/projekte`, im vorhandenen Volume der Belege) und `PROJECT_DOCUMENT_MAX_MB` (Vorgabe 20)
- Migration 0037: Tabellen `projects`, `project_people`, `project_links`, `project_tasks`, `project_meetings`, `project_meeting_files`; Spalte `budget_items.project_id`

### IT-Budget

- Budgetposten haben das Feld **Projekt** (höchstens eins; abgeschlossene Projekte nur, wenn der Posten schon dazugehört); Filter „Projekt“ in der Liste der Budgetposten, Link zum Projekt für Personen mit Projekt-Rolle

### Verwaltung

- Rollen: neue Ansicht **Nach Person** mit allen Rollen der letzten Anmeldung je Person, Suche und Filter „Nur Personen ohne Rolle“; API `GET /api/admin/people` (nur Admin)

### Doku

- Spec, Entra-Einrichtung (neue App-Rollen), Datenschutz, ASVS, Betrieb, Handbuch

## [0.43.0] – 2026-11-16

IT-Tools je Konto: Favoriten, zuletzt genutzte Tools und Verlauf der Einstellungen.

### IT-Tools

- Favoriten gelten fürs Konto statt nur im Browser; bisherige Favoriten aus dem Browser wandern beim ersten Laden mit
- „Zuletzt genutzt“ oben in der Übersicht (die letzten sechs geöffneten Tools)
- Verlauf: Einstellungen eines Tools (nur, was in der Adresszeile steht) werden nach zwei Sekunden ohne Änderung gespeichert; auf der Seite eines Tools „Zuletzt verwendete Einstellungen“, neue Seite **Verlauf** (`/it-tools/verlauf`) nach Tagen, Löschen je Eintrag oder alles, Schalter „Verlauf speichern“; höchstens 200 Einträge und 90 Tage je Person
- API: `GET`/`PUT /api/tools/prefs`, `POST /api/tools/recent`, `GET`/`POST`/`DELETE /api/tools/history`, `DELETE /api/tools/history/{id}`
- Migration 0036: Tabellen `tool_prefs`, `tool_history`

### Kern

- Verändernde Anfragen können „leise“ sein (`{ quiet: true }`) und laden dann Aufgaben und Glocke nicht neu

### Doku

- Spec 8a, Datenschutz, ASVS, Handbuch

## [0.42.0] – 2026-11-16

Neuer Bereich IT-Monitoring mit dem DNS-Abgleich mit NetBox.

### IT-Monitoring

- Neuer Bereich **IT-Monitoring** mit der Rolle `Monitoring.Reader` (Admins sehen ihn immer)
- **DNS-Abgleich mit NetBox** (`/monitoring/dns`): Auftrag `monitoring.dns_netbox` alle 4 Stunden; prüft jeden aktiven Eintrag aus NetBox (Plugin netbox-dns) im öffentlichen DNS über einen festen Resolver (DNS über HTTPS); Status in Ordnung, abweichend, fehlt öffentlich, Fehler, inaktiv; Normalisierung wie im IT-Tool (relative Namen, IPv6, TXT, CAA, SOA ohne Seriennummer, TTL optional); ausgenommen nicht aktive Zonen, Reverse-Zonen privater Adressen, extern delegierte Subdomains
- Seite mit Kennzahlen, Verlauf der letzten 90 Tage, Ansichten Probleme / Neu seit dem letzten Lauf / Alle, Suche, Tabelle je Zone mit Link nach NetBox; „Jetzt prüfen“ für Admins
- Glocke: neue Probleme gegenüber dem vorletzten Lauf und fehlgeschlagene Läufe
- Verwaltung › Allgemein › NetBox: Adresse, API-Token (verschlüsselt), optional CA-Zertifikat (PEM), View, Resolver, TTL-Vergleich, Ein/Aus, „Verbindung prüfen“
- DNS-Antworten liest jetzt auch der Server (Wire-Format nach RFC 1035)
- Migration 0035: Tabellen `mon_dns_runs`, `mon_dns_rows`

### Doku

- Spec 8b und Screens, Entra-Einrichtung (Rolle und Gruppe), Datenschutz, ASVS, Handbuch

## [0.41.0] – 2026-11-16

Benachrichtigungen zusätzlich per Mail und Teams, einstellbar im Konto.

### Benachrichtigungen

- Mail und Teams: Auftrag `kern.benachrichtigungen_versand` alle 15 Minuten, je Person und Kanal höchstens eine Sammelnachricht mit der Zahl der neuen, ungelesenen Benachrichtigungen je Bereich und Link, ohne fachliche Inhalte; Name, Farbe und Logo (PNG, eingebettet) aus dem Branding, Anrede mit „du“
- Teams über einen Workflow in Power Automate, der die Adaptive Card als Flow-Bot in den Chat der Person stellt; Adresse in Verwaltung › Allgemein (verschlüsselt, nie ausgegeben, nur Adressen von Power Automate bzw. Logic Apps), mit Testnachricht; Anleitung `docs/teams-workflow.md`
- Konto: neue Tabelle je Art mit Glocke, Mail und Teams (Mail und Teams anfangs aus); die Einstellungen sind von der Seite „Benachrichtigungen“ ins Konto gewandert
- API: `GET`/`PUT /api/notifications/settings` mit `mail`, `teams` und `channels`; `PUT /api/admin/settings/teams`, `POST /api/admin/settings/teams/test`
- Migration 0034: Tabelle `notification_channels`, Spalten `mailed_at` und `teams_at`

### Verwaltung

- SMTP: Hinweistext angepasst; der Versand nutzt jetzt auch eine HTML-Mail mit Textteil

### Doku

- Spec 6.7 und Screens, Datenschutz (Empfänger SMTP und Power Automate), Anleitung zum Teams-Workflow, Handbuch

## [0.40.1] – 2026-11-16

Zähler in der Navigation bleiben auch in der App am Handy aktuell.

### Behoben

- Antworten unter `/api`, `/auth` und `/health` tragen `Cache-Control: no-store`; Browser und Proxys dürfen sie nicht zwischenspeichern (Profilbilder und Branding behalten ihre eigene Regel). Vorher konnte ein Zähler einen alten Stand zeigen
- Zähler und Glocke laden zusätzlich neu, wenn das Fenster den Fokus zurückbekommt oder die installierte App aus dem Hintergrund zurückkommt (`focus`, `pageshow`)

### Doku

- ASVS-Nachweis ergänzt

## [0.40.0] – 2026-11-16

Handbuch in der Werkbank.

### Handbuch

- Neue Seite **Handbuch** (`/handbuch`) mit sieben Kapiteln: Erste Schritte, Microsoft 365 (Konfiguration und Tenant), Evergreen, IT-Budget, IT-Tools, Verwaltung und Audit-Log, Fragen und Hilfe
- Kapitel und Abschnitte je Rolle; Admins sehen alles; Kapitel ohne passende Rolle gelten als nicht vorhanden
- Je Kapitel Inhaltsverzeichnis, Anleitungen in Schritten, Begriffe, Hinweise und Verweise auf die Seiten; Sprung zu Abschnitten über `#abschnitt`
- Suche im Handbuch; die Seite „Suche“ zeigt passende Abschnitte mit (im Browser gesucht)
- Erreichbar über die Navigation (unten), die Seite „Konto“ und die Suche
- Inhalte als Daten in `frontend/src/handbook/content.ts`, nur als Text dargestellt

### Doku

- Spec 6.11 und Screens ergänzt; CLAUDE.md: Regel zum Handbuch gilt ab jetzt, mit Ort der Inhalte

## [0.39.0] – 2026-11-16

Benachrichtigungen mit Glocke in der Kopfzeile. Dienststatus mit Diagrammen und Links ins Admin Center.

### Benachrichtigungen

- Glocke in der Kopfzeile mit der Zahl der ungelesenen Benachrichtigungen und den neuesten zehn zum Aufklappen (Escape und Klick außerhalb schließen); neue Seite **Benachrichtigungen** mit den letzten 100 und den Einstellungen je Person (alle Arten an, einzeln abschaltbar); Link dazu auf der Seite „Konto“
- 15 Arten aus M365-Konfiguration, Tenant (nur Störungen, nicht Hinweise), Evergreen, IT-Budget und Kern (siehe Spec 6.7); Empfänger nach Rollen der letzten Anmeldung, die API filtert zusätzlich nach den Rollen der Sitzung
- Auftrag `kern.benachrichtigungen` alle fünf Minuten; jedes Ereignis wird einmal gemeldet, beim ersten Lauf einer Art gilt der Bestand als gemeldet; Aufbewahrung 90 Tage
- API: `GET /api/notifications`, `POST /api/notifications/{id}/read`, `POST /api/notifications/read-all`, `GET`/`PUT /api/notifications/settings`
- Migration 0033: Tabellen `notifications`, `notification_marks`, `notification_kinds`, `notification_mutes`

### Microsoft 365 › Tenant

- Dienststatus: Zeitleiste der letzten 90 Tage je Dienst, Ausfalldauer je Dienst und Jahr, Störungen pro Monat über drei Jahre (wählbar je Dienst); jede Meldung mit Link ins Microsoft 365 Admin Center; ein Link aus einer Benachrichtigung öffnet die Meldung direkt

### Doku

- Spec (6.7, 7a, Screens) und Datenschutz ergänzt

## [0.38.0] – 2026-11-16

Microsoft 365: Dienststatus. Zähler in der Navigation bleiben aktuell.

### Microsoft 365 › Tenant

- Neue Seite **Dienststatus**: Ampel für Exchange Online, Microsoft Teams, SharePoint Online und Microsoft Entra, offene und in den letzten 30 Tagen beendete Störungen und Hinweise mit den Mitteilungen von Microsoft, „Ausfälle je Dienst“ je Jahr
- Abruf über die Collector-App alle 15 Minuten (`TENANT_HEALTH_ENABLED`, `TENANT_HEALTH_INTERVAL_MINUTES`, Berechtigung `ServiceHealth.Read.All`); Mitteilungen als Text ohne HTML; Aufbewahrung drei Jahre
- Migration 0032: Tabellen `tenant_service_health` und `tenant_service_issues`

### Navigation

- Die Zähler in Navigation und Kopfzeile laden die Aufgaben nach jeder Änderung, beim Zurückkehren ins Fenster und alle fünf Minuten neu; vorher blieben erledigte Aufgaben bis zum nächsten Seitenwechsel stehen

### Doku

- Spec, Einrichtung (Entra, `.env.example`) und Datenschutz ergänzt

## [0.37.0] – 2026-11-16

IT-Tools: Abfragen ins Internet über den Werkbank-Server, vier weitere Tools, Tools in der Suche.

### IT-Tools

- **DNS Lookup:** mehrere Typen und Resolver (Cloudflare, Google, Quad9) im Vergleich, zusammengefasst oder nebeneinander, Export als Text, CSV und JSON, Subdomains finden (Zertifikats-Logs über crt.sh und typische Namen)
- **DNS-/Mail-Check:** MX, SPF mit der Grenze von 10 Lookups und include-Baum, DMARC, DKIM, MTA-STS, Nameserver, DNSSEC, CAA mit Ampel und Erklärung
- **RDAP (WHOIS):** Domain, IP-Adresse oder Netz, AS-Nummer bei der zuständigen Registry; Registrar, Ablauf, Status, Nameserver, Kontakte
- **Passwort prüfen:** Stärke im Browser, auf Knopfdruck Abgleich mit Have I Been Pwned (k-Anonymität, nur fünf Zeichen des Hashs)
- Die Abfragen stellt der Server (`/api/tools/net/…`, Rolle `Tools.User`): feste Ziele, nur https, keine internen Adressen, Zeitlimit und Höchstgröße, eigenes Rate-Limit (300 je Minute, `RATE_LIMIT_TOOLS_NET_PER_MINUTE`); DNS-Abfragen gehen gebündelt (bis 20 je Anfrage)
- Abweichungen zur Toolbox: keine eigenen Resolver; abgefragte Namen stehen nicht in der Adresszeile (ein Verweis aus dem E-Mail-Header-Tool gibt die Domain mit, das Tool nimmt sie gleich wieder heraus)
- Kategorie „Zertifikate“ heißt jetzt „Zertifikate und Kennwörter“

### Verwaltung

- Unter Allgemein lassen sich die Abfragen der IT-Tools ins Internet ausschalten (Vorgabe: an, mit Audit-Eintrag)

### Suche

- Die Seite „Suche“ zeigt passende IT-Tools sofort, auch während der Server noch sucht oder wenn seine Suche fehlschlägt

### Doku

- Spec 8a und Datenschutz (Empfänger) ergänzt
- gitleaks nimmt den Test des DNS-/Mail-Checks aus: Er enthält nur öffentliche DKIM-Schlüssel

## [0.36.0] – 2026-11-16

IT-Budget: Den Vertrag gibt der Budgetposten vor, nicht die Rechnungsposition.

### IT-Budget

- Rechnungspositionen hängen nur noch am Budgetposten; die Vertragsauswahl an der Position entfällt. Angezeigt wird der Vertrag des Postens
- Ein Budgetposten hat höchstens einen Vertrag. Er lässt sich am Posten wählen und weiterhin am Vertrag zuordnen; ein Posten mit anderem Vertrag ist am Vertrag nicht wählbar (Server: 409)
- Verträge lassen sich ohne Budgetposten anlegen
- „Schließt den Budgetposten ab“ ist vorbelegt aus, wenn der Posten einen Vertrag hat
- Ein Vertrag lässt sich löschen, auch wenn Rechnungen auf seinen Posten liegen; die Posten bleiben ohne Vertrag
- Kündigungsfrist am Vertrag als Auswahl: keine oder 0 bis 12 Monate (ein älterer, längerer Wert bleibt wählbar)
- Migration 0031: Spalte `contract_id` der Rechnungspositionen entfällt (die bisherigen Einträge gehen verloren); je Posten bleibt höchstens die Zuordnung zum zuerst angelegten Vertrag, eindeutiger Schlüssel auf `budget_contract_items.item_id`

### Behoben

- Lint-Fehler in der SVG-Erkennung des Bild-Konverters (überflüssige Zuweisung)

## [0.35.0] – 2026-11-16

IT-Tools: QR-Code, Bild-Konverter und Zertifikats-Tools aus der IT-Toolbox.

### IT-Tools

- **QR-Code-Generator:** Text, Link, WLAN, Kontakt (vCard), E-Mail, Telefon und SMS; Fehlerkorrektur, Rand, Farben, Kürzel oder Logo in der Mitte; Download als SVG oder PNG
- **Bild-Konverter:** PNG, JPEG, WebP, GIF, BMP, SVG, ICO und AVIF in PNG, JPEG, WebP, AVIF, ICO, SVG oder ein Favicon-Paket; Größe ändern, Qualität, mehrere Dateien, ZIP, Einfügen aus der Zwischenablage
- **Zertifikate anzeigen und umwandeln:** Zertifikate, Ketten, CSRs, Schlüssel und PFX lesen; Kette prüfen, Schlüssel zuordnen; Export als PEM, DER, Fullchain, P7B, PFX (modern oder kompatibel), Webserver-Paket und .p15 für APC-Netzwerkkarten
- **CSR erstellen:** RSA oder ECDSA mit SANs, Schlüssel auf Wunsch verschlüsselt, passender OpenSSL-Befehl
- Neue Kategorie „Zertifikate“
- Anders als in der Toolbox stehen Inhalte des QR-Codes, das Kürzel und die Angaben des CSR nicht in der Adresszeile; die „zuletzt verwendeten Angaben“ des CSR-Tools (im Browser gespeichert) wurden nicht übernommen
- Der OpenSSL-Befehl setzt die Namen in einfache Anführungszeichen, damit die Shell beim Einfügen nichts daraus ausführt
- Vorschaubilder als `data:`-Adresse statt `blob:`, passend zur Sicherheitsrichtlinie

### Tests

- Testzertifikate neu erzeugt, mit `example.com` und Adressen aus dem Dokumentationsbereich
- Browser-Test für QR-Code, Bild-Konverter, CSR und Zertifikate

### Sicherheit

- Erkennung von SVG ohne regulären Ausdruck über Kommentare (CodeQL: mögliches exponentielles Backtracking)
- gitleaks und Trivy nehmen nur die zwei Dateien mit privaten Testschlüsseln der Zertifikats-Tools aus (`.gitleaks.toml`, `trivy-secret.yaml`), mit Begründung

## [0.34.0] – 2026-11-16

IT-Tools: fünf weitere Tools aus der IT-Toolbox.

### IT-Tools

- **Amortisation:** Amortisationsdauer statisch und mit Kalkulationszins, Kapitalwert, Rendite und Verlauf je Jahr
- **Backup-Planer:** Vollsicherung, inkrementell oder differenziell; Wochenplan mit Speicherbedarf, Sicherungsdauer und der Kette für eine Wiederherstellung
- **Netzplan:** Vorgänge mit Dauer und Vorgängern, Vorwärts- und Rückwärtsrechnung, Puffer, kritischer Pfad als Diagramm und Tabelle; Zeilen aus Excel einfügbar
- **Nutzwertanalyse:** Kriterien gewichten, Alternativen bewerten, Rangfolge mit Balken und Bewertungsmatrix
- **E-Mail-Header und Rückläufer:** Zustellweg mit Verzögerungen, SPF/DKIM/DMARC, Spamfilter, Rückläufer mit Erklärung der Fehlercodes; auch .eml- und Outlook-.msg-Dateien. Alles bleibt im Browser
- Neue Kategorie „Planung“
- Tabellen von Netzplan und Nutzwertanalyse stehen anders als in der Toolbox nicht in der Adresszeile

## [0.33.0] – 2026-11-16

IT-Budget: Budgetposten als Vorgang mit erwarteten Kosten, Laufzeit und Status; Verträge mehreren Posten zuordnen; Tag-Liste in den Einstellungen; Mehrjahresübersicht mit Excel-Export; Masken gegliedert.

### IT-Budget

- **Posten hinzufügen als Vorgang:** Konto, Bezeichnung, erwartete Kosten je Geschäftsjahr und Laufzeit (einmalig, mehrere Jahre, bis auf Weiteres). Die erwarteten Kosten sind der Plan und gelten in jedem Jahr der Laufzeit. Tags, Notiz und Stilllegen stehen unter „Weitere Angaben“
- **Entfallen:** Plan je Posten und Jahr, Freigabe des Plans (Entwurf/freigegeben), „Plan bearbeiten“, Vorschläge aus Verträgen und der Partner am Budgetposten. Der Partner steht an der Rechnung
- **Status je Posten und Geschäftsjahr:** offen, Rechnung liegt vor, abgeschlossen. Er ergibt sich aus den Rechnungspositionen; abgeschlossen ist ein Posten, sobald eine gebuchte Position mit dem neuen Kennzeichen „Schließt den Budgetposten ab“ auf ihm liegt. Das Kennzeichen ist vorbelegt, außer die Position gehört zu einem Vertrag
- **Prognose:** abgeschlossen das Ist, sonst das Höhere aus erwarteten Kosten und Ist. Statt „Frei“ zeigen Budgetposten und Übersicht die Abweichung von der Erwartung
- **Verträge mehreren Budgetposten zuordnen:** Die Zuordnung ist nur eine Verknüpfung. Verträge binden kein Budget mehr; „Durch Verträge gebunden“ entfällt in Übersicht und Budgetposten. Ins Budget gehen Vertragskosten allein über die Rechnungspositionen. Am Vertrag stehen die Zahlungen im Geschäftsjahr nur zur Information
- **Tag-Liste:** Tags pflegt der Budgetverwalter unter Einstellungen (anlegen, umbenennen, löschen); Umbenennen und Löschen wirken auf alle Posten und gespeicherten Statistiken. Am Budgetposten werden Tags aus der Liste gewählt, nicht mehr frei eingetippt
- Übersicht: Kennzahl „Offene Budgetposten“ statt „Durch Verträge gebunden“
- **Budgetposten:** Spalte Status, Filter nach Status, Laufzeit unter dem Namen
- **Rechnungsposition:** Budgetposten mit Suchfeld und nach Status im Geschäftsjahr des Rechnungsdatums gruppiert, mit erwarteten Kosten
- **Mehrjahresübersicht** (vorher Mehrjahresplanung): erwartete Kosten, Ist und Status je Posten über fünf Jahre, Ausblick oder Rückblick, nur lesend
- **Excel-Export** der Mehrjahresübersicht mit einem zweiten Blatt aller Rechnungspositionen des Zeitraums. Die Datei schreibt die Werkbank selbst, ohne neue Abhängigkeit; Texte stehen nie als Formel in den Zellen
- **Vertragsmaske** in Abschnitte gegliedert (Vertrag und Partner, Kosten, Laufzeit); AVV, Kündigung und Notiz unter „Weitere Angaben“
- Rollentexte von Budget Bearbeiter und Budgetverwalter an die tatsächlichen Rechte angepasst
- Migration 0029: Tabelle `budget_tags`, gefüllt mit allen bis dahin vergebenen Tags. Migration 0030: Tabelle `budget_contract_items`; jeder Vertrag behält seinen bisherigen Posten als Zuordnung, die Spalte `budget_contracts.item_id` entfällt
- Migration 0028: Posten mit Plan bekommen die Laufzeit vom ersten bis zum letzten geplanten Jahr und die erwarteten Kosten des ersten Jahrs; weichen Beträge ab oder fehlen Jahre, steht der bisherige Plan in der Notiz, ebenso ein bisheriger Partner. Posten ohne Plan laufen im laufenden Geschäftsjahr mit 0 Euro. Positionen ohne Vertrag schließen ab, Positionen mit Vertrag nicht. Die Tabellen `budget_plans` und `budget_years` entfallen

## [0.32.0] – 2026-11-16

IT-Budget: Rechnungen mit Positionen für mehrere Budgetposten.

### IT-Budget

- **Rechnung mit Positionen:** Eine Rechnung besteht aus Kopf (Rechnungssteller, Nummern, Datum) und einer bis 50 Positionen. Jede Position hat ihren Budgetposten, optional einen Vertrag, Netto, Steuersatz, Bezeichnung und die Kennzeichen „Projekt“ und „jährlich“. Eine Rechnung lässt sich damit auf mehrere Budgetposten verteilen und kann mehrere Steuersätze enthalten
- **Abgleich mit dem Beleg:** Wer den Rechnungsbetrag laut Beleg einträgt, sieht, wie viel noch nicht verteilt ist; gespeichert wird erst, wenn die Positionen den Betrag ergeben. Der Server prüft dasselbe
- Das Formular ist in die Abschnitte Kopf, Positionen und Summe gegliedert. Die Liste zeigt je Rechnung ihre Positionen
- Ist, Gebundenes, Statistik, Partner-Detail und die Sperren beim Löschen rechnen je Position
- Migration 0027: Jede bestehende Rechnung bekommt genau eine Position mit ihren bisherigen Angaben; Posten, Vertrag und Steuersatz stehen danach an der Position

## [0.31.0] – 2026-11-16

IT-Budget: Tags am Budgetposten und Statistik nach Tags.

### IT-Budget

- **Tags:** Jeder Budgetposten kann bis zu zehn Tags tragen. Im Formular werden schon vergebene Tags vorgeschlagen; ein vorhandener Tag behält seine Schreibweise
- **Filtern und Suchen:** Die Seite Budgetposten hat einen Suchtext (Name, Konto, Partner, Tag) und einen Filter nach Tag; ein Klick auf einen Tag in der Liste filtert ebenfalls. Die Summe zeigt dann nur die gezeigten Posten. Die Suche oben findet Budgetposten über Name, Notiz und Tag
- **Neue Seite „Statistik“:** Plan und Ist aller Budgetposten mit den gewählten Tags über fünf Geschäftsjahre, als Diagramm und Tabelle, im Rückblick oder im Ausblick. Vorgabe: einer der Tags reicht; mit einem Haken müssen alle Tags passen
- **Gespeicherte Statistiken:** IT und Budgetverwalter speichern eine Auswahl unter einem Namen und löschen sie wieder; sichtbar sind sie für alle Rollen des Budgets. Speichern und Löschen stehen im Audit-Log
- Migration 0026 (Spalte `budget_items.tags`, Tabelle `budget_statistics`)

## [0.30.1] – 2026-11-16

M365-Konfiguration: keine Schein-Änderungen bei umsortierten Listen; Fehlertext je Quelle am Snapshot; Diagramme repariert.

### M365-Konfiguration

- **Behoben:** Eine Liste einfacher Werte (Texte, Zahlen), die die Quelle nur in anderer Reihenfolge liefert, galt als Änderung. Solche Listen werden jetzt wie Mengen behandelt: sortiert gespeichert und unabhängig von der Reihenfolge verglichen. Auch gegen früher unsortiert gespeicherte Stände entsteht keine Änderung mehr. Listen mit Objekten behalten ihre Reihenfolge
- **Snapshots zeigen den Grund:** Meldet die Quelle für einen Ressourcentyp einen Fehler, steht ihr Fehlertext jetzt in der Snapshot-Liste unter „Fehler“. Für ältere Snapshots gibt es keinen Text
- **Behoben: Diagramme.** Das Balkendiagramm „Änderungen je Tag“ in der Übersicht und die Verlaufsdiagramme bei Lizenzen und Benutzern teilten sich seit 0.19.0 eine CSS-Klasse und verstellten sich gegenseitig: Die Balken standen untereinander statt nebeneinander, die Verlaufsdiagramme ragten über ihren Rahmen. Beide haben jetzt eigene Klassen
- Migration 0025 (eine neue Spalte)

## [0.30.0] – 2026-11-16

IT-Budget: PDF-Beleg an der Rechnung.

### IT-Budget

- **Beleg hochladen:** An jede Rechnung lässt sich ein PDF hängen (höchstens 15 MB), ersetzen und wieder entfernen. Alle mit Budget-Rolle können den Beleg herunterladen
- Gebuchte Rechnungen: Den Beleg ändert nur der Budgetverwalter
- Die Dateien liegen in einem eigenen Volume unter zufälligen Namen, nicht in der Datenbank. Geprüft wird der Inhalt der Datei, nicht nur die Endung
- Migration 0024 (drei neue Spalten)

### Betrieb

- **Neues Volume `belege`** in `deploy/docker-compose.yml`. Es entsteht beim nächsten Start von selbst und **gehört zusammen mit `db-data` in die Sicherung** (`deploy/README.md`)
- Einen Virenscan der hochgeladenen Dateien gibt es nicht

## [0.29.0] – 2026-11-16

IT-Budget: Planung über mehrere Jahre mit Entwurf und Freigabe.

### IT-Budget

- **Mehrjahresplanung:** neue Seite mit dem Plan aller Budgetposten für das laufende und die fünf folgenden Geschäftsjahre. Unter jedem Feld steht, was aus Verträgen zu erwarten ist; leere Felder lassen sich daraus füllen
- **Entwurf und Freigabe:** Der Plan eines Geschäftsjahrs ist „Entwurf“ oder „freigegeben“. Freigeben und die Freigabe aufheben darf der Budgetverwalter. Ein freigegebener Plan lässt sich nicht ändern
- **Die IT plant mit:** Im Entwurf tragen IT und Budgetverwalter den Plan ein. Bisher durfte das nur der Budgetverwalter
- **Vorhaben anmelden:** Beim Anlegen eines Budgetpostens lassen sich gleich der Plan für das gewählte Jahr und ein üblicher Partner eintragen. Der Partner ist beim Erfassen einer Rechnung auf diesem Posten vorausgewählt
- Die Jahreswahl reicht fünf Jahre voraus
- Ein Partner, der an einem Budgetposten hängt, lässt sich nicht löschen; beim Zusammenlegen wandert die Zuordnung mit
- Migration 0023 (eine neue Tabelle, eine neue Spalte). Vorhandene Jahre gelten als Entwurf

## [0.28.0] – 2026-11-16

IT-Budget: Rechnungen mit Prüfung, Ist und Prognose; Partner im Detail und zusammenlegen.

### IT-Budget

- **Rechnungen:** neue Seite. Erfasst werden Rechnungssteller, Rechnungsnummer, interne Nummer, Datum, Budgetposten, optional Vertrag, Netto und Steuersatz, dazu die Kennzeichen „Projekt“ und „jährlich“. Das Brutto rechnet die Werkbank; weicht die Rechnung um Cent ab, lässt sich ihr Brutto eintragen
- **Prüfen und buchen:** Die IT erfasst, der Budgetverwalter prüft und bucht. Erfasst er selbst, ist die Rechnung sofort gebucht. Nur Gebuchtes zählt zum Ist. Offene Rechnungen stehen dem Budgetverwalter als Aufgabe auf der Startseite
- **Ist und Prognose:** Übersicht und Budgetposten zeigen Ist (gebuchte Rechnungen) und Prognose (Ist plus noch gebunden). „Gebunden“ ist jetzt der Rest der Vertragskosten, der noch nicht gebucht ist. „Frei“ ist der Plan abzüglich der Prognose. Die Balken zeigen Ist und Prognose
- **Partner im Detail:** Klick auf einen Partner zeigt seine Verträge, die betroffenen Budgetposten und seine Rechnungen
- **Partner zusammenlegen:** Der Budgetverwalter kann einen doppelt angelegten Partner mit einem anderen zusammenlegen, z. B. nach einem Schreibfehler. Verträge und Rechnungen wandern zum Ziel, der andere Partner wird gelöscht
- **Löschen mit Bestätigung:** Verträge, Budgetposten, Rechnungen und Partner lassen sich löschen. Ein Vertrag nur ohne Rechnungen, ein Partner nur ohne Verträge und Rechnungen, ein Budgetposten nur ohne Verträge und Rechnungen (seine Pläne werden mitgelöscht). Sonst nennt die Werkbank, was noch dranhängt
- Migration 0022 (eine neue Tabelle)
- Noch nicht enthalten: Beleg als PDF, Auswertung über fünf Jahre, Export und Import

## [0.27.0] – 2026-11-15

IT-Budget: Oberfläche näher am Entwurf.

### IT-Budget

- **Gemeinsamer Kopf** auf allen Seiten mit Kostenstelle und laufendem Geschäftsjahr
- **Gewähltes Geschäftsjahr gilt für alle Seiten**, bis die Werkbank neu lädt
- **Formulare klappen auf:** „Konto anlegen“, „Budgetposten anlegen“, „Partner anlegen“ und „Vertrag anlegen“ stehen als Knopf über der Tabelle; das Formular erscheint erst nach dem Klick oder über „Bearbeiten“ und schließt nach dem Speichern
- **Vertragsdetail:** Klick auf einen Vertrag zeigt Vertragsdaten, Fristen und die Zuordnung zum Budget
- **Hinweis „Nur Lesezugriff“** für Personen ohne Schreibrecht
- Die Navigation des Bereichs bleibt, wie sie ist (keine Reiter)
- Nur Oberfläche: keine Änderung an Daten, API oder Rechten

## [0.26.0] – 2026-11-15

IT-Budget: Budgetposten unter den Konten, Verträge mit Netto und Steuersatz.

### IT-Budget

- **Budgetposten:** Unter jedem Konto stehen jetzt Posten (wofür das Geld gedacht ist). Geplant wird je Posten, das Konto zeigt die Summe. Neue Seite „Budgetposten“ mit Plan, gebunden, frei und Vorjahr; dort wird der Plan bearbeitet
- **Verträge laufen auf einen Budgetposten** statt direkt auf ein Konto
- **Netto und Steuersatz am Vertrag:** Erfasst wird der Nettobetrag mit Steuersatz (Standard 19 %), das Brutto rechnet die Werkbank. Fürs Budget zählt weiter das Brutto
- Die Übersicht zeigt Kennzahlen, Balken, Termine und Handlungsbedarf; die Plantabelle steht jetzt bei den Budgetposten
- **Umstellung vorhandener Daten (Migration 0021):** Jedes Konto mit Plan oder Vertrag bekommt einen Posten „Allgemein“, der beides übernimmt. Vorhandene Verträge behalten ihr Brutto; ihr Netto wird gleichgesetzt und der Steuersatz steht auf 0 %. Bitte danach Posten umbenennen und bei den Verträgen Netto und Steuersatz nachtragen

## [0.25.0] – 2026-11-15

IT-Budget: Partner, Verträge und „gebunden“; Übersicht nach dem Entwurf.

### IT-Budget

- **Partner:** Firmen als Vertragspartner, Rechnungssteller oder beides anlegen, ändern und stilllegen
- **Verträge:** mit Vertragspartner, abweichendem Rechnungssteller, Konto, Betrag und Turnus, Laufzeit, Verlängerung, Kündigungsfrist und Stand des AVV. Die Liste zeigt Jahreskosten und den nächsten Kündigungstermin
- **Gebunden:** Die erwarteten Kosten aus Verträgen zählen je Konto und Geschäftsjahr; die Übersicht zeigt Plan, gebunden und frei
- **Übersicht neu aufgebaut** nach dem Entwurf: Kennzahlen als Karten, Budget nach Konten als Balken, Kündigungstermine der nächsten 120 Tage und Handlungsbedarf (mehr gebunden als geplant, Kosten ohne Plan, AVV fehlt). Farben und Dunkelmodus bleiben die der Werkbank
- **Aufgabe auf der Startseite:** Verträge, deren Kündigungstermin in höchstens 60 Tagen ansteht
- Migration 0020 (zwei neue Tabellen)
- Noch nicht enthalten: Rechnungen mit Beleg (damit auch Ist und Prognose), Budgetposten unterhalb der Konten, Vertragsdetail mit Dokumenten, Auswertung, Export und Import

## [0.24.0] – 2026-11-15

Neuer Bereich IT-Budget: Konten und Plan je Geschäftsjahr.

### IT-Budget

- **Neuer Bereich „IT-Budget“** mit drei Rollen: `Budget.Reader` (lesen), `Budget.Editor` (zusätzlich Konten pflegen) und `Budget.Manager` (zusätzlich Plan und Einstellungen)
- **Einstellungen:** Beginn des Geschäftsjahrs (erster Tag eines Monats), Bezeichnung des Geschäftsjahrs und Kostenstelle
- **Konten:** anlegen, ändern und stilllegen, je Konto mit Art „laufende Kosten“ oder „Investition“
- **Übersicht:** Plan je Konto für ein Geschäftsjahr mit Vorjahr und den Summen für laufende Kosten, Investitionen und gesamt. Der Budgetverwalter bearbeitet den Plan direkt in der Tabelle
- Alle Beträge sind brutto. Jede Änderung steht im Audit-Log
- Migration 0019 (zwei neue Tabellen)
- Die drei Rollen müssen in Entra angelegt und zugewiesen werden (`docs/entra-setup.md` 1.6)
- Noch nicht enthalten: Partner, Verträge, Rechnungen mit Beleg, Auswertung über fünf Jahre, Export und Import

## [0.23.0] – 2026-11-15

Tenant: Zertifikate und Secrets als Waben.

### Tenant

- **Wabenansicht:** Die Seite „Zertifikate & Secrets“ hat neben der Liste eine zweite Ansicht. Jede Wabe steht für ein Zertifikat oder Secret und zeigt Anwendung, Restlaufzeit und Ablaufdatum, das Dringendste zuerst. Die Farbe folgt der Einstufung, abgelaufene Einträge haben zusätzlich einen kräftigen Rand
- Lange Namen werden an Leerzeichen oder Bindestrich auf zwei Zeilen umbrochen und sonst mit „…“ gekürzt. Der volle Name steht im Tooltip und in den Einzelheiten
- Klick oder Eingabetaste auf eine Wabe zeigt darunter Art, Bezeichnung, Ablauf, Stand und App-ID
- Die Zahl der Waben je Zeile richtet sich nach der Breite des Fensters

## [0.22.0] – 2026-11-15

Tenant: Zertifikate und Secrets mit Ablaufdatum und Aufgaben.

### Tenant

- **Zertifikate und Secrets:** Neue Seite im Bereich Microsoft 365 unter „Tenant“. Sie zeigt die Zertifikate und Secrets der App-Registrierungen und die Signaturzertifikate der Unternehmensanwendungen mit SAML, sortiert nach Ablauf, mit Restlaufzeit und Einstufung (im Blick behalten, läuft bald ab, dringend, abgelaufen). Zuerst steht der Handlungsbedarf, auf Wunsch alle Einträge
- **Aufgaben:** Ablaufende und abgelaufene Einträge stehen für Personen mit `Tenant.Reader` auf der Startseite und als Zähler in der Navigation
- **Vorlauf einstellbar:** Verwaltung › Allgemein, Standard 60, 30 und 7 Tage
- Gelesen und gespeichert werden nur Anwendung, Art, Bezeichnung und Daten, nie der geheime Wert eines Secrets
- Der Abruf ist freiwillig: `TENANT_CREDENTIALS_ENABLED=true` in der `.env`, vorher der Collector-App `Application.Read.All` geben (`docs/entra-setup.md` 4.1). Er läuft im selben Abstand wie Lizenzen und Benutzerzahlen
- Migration 0018 (eine neue Tabelle)
- Noch nicht enthalten: Benachrichtigung per Mail

## [0.21.0] – 2026-11-15

IT-Tools: AD und M365, weitere Generatoren.

### IT-Tools

- **Neue Kategorie „AD und M365“:** AD-Zeitstempel (FILETIME und Generalized Time), DN-Zerleger, ImmutableID ↔ objectGUID, LDAP-Escaper, userAccountControl
- **Weitere Generatoren:** Passphrase-Generator (deutsche Wortliste mit 7776 Wörtern, gemeinfrei), Passwort-Hash für htpasswd und /etc/shadow (erzeugen und prüfen), Prüfsummen für Text und Dateien, HMAC, Lorem ipsum
- Kennwörter, Schlüssel, Nachrichten, Dateien, Namen aus dem Verzeichnis und Kennungen von Konten bleiben im Browser und stehen nicht in der Adresszeile. Abweichung von der IT-Toolbox: Dort standen die GUID und der Benutzername für htpasswd in der Adresszeile
- Die Wortliste der Passphrasen (etwa 70 KB) liegt in der Werkbank und wird erst beim Öffnen des Tools geladen

## [0.20.0] – 2026-11-15

IT-Tools: Rechner und Cron.

### IT-Tools

- **Neue Kategorie „Rechner“:** RAID-Rechner (Kapazität, Plattenbedarf, Ausfall simulieren), Speichereinheiten (GB ↔ GiB), Speicherbedarf mit Komprimierung, Übertragungsdauer, Verfügbarkeit, Stromkosten, USV (Leistung und Laufzeit), VoIP-Bandbreite
- **Cron-Ausdruck erklären** in der Kategorie „Linux und Server“: Klartext und die nächsten zehn Ausführungen
- Die Zahlen der Rechner stehen in der Adresszeile, damit sich ein Link teilen lässt. Die Liste der Komponenten im Verfügbarkeits-Rechner und die ausgefallenen Platten im RAID-Rechner stehen dort nicht
- Abweichung von der IT-Toolbox: Im Stromkosten-Rechner fehlt der Verweis auf die Amortisationsrechnung, weil es dieses Tool in der Werkbank noch nicht gibt

### Geändert

- **Diagramme größer und besser lesbar** (Lizenzen, Benutzer): Das Diagramm wird jetzt in echten Pixeln gezeichnet und passt seine Breite dem Platz an, statt als Ganzes verkleinert zu werden. Schrift und Linien bleiben dadurch auf jedem Gerät gleich groß; dazu größere Achsenschrift, kräftigere Linien, mehr Höhe und Abstand zum Rand. Gibt es erst einen Tag, erklärt ein Hinweis, dass die Linie mit den nächsten Abrufen entsteht

## [0.19.0] – 2026-11-15

Neues Modul Tenant mit Lizenzen und Benutzerzahlen; Kategorien der IT-Tools in der Navigation; Tools in der Suche; Kopfzeile bleibt stehen.

### Tenant (neu)

- **Lizenzen:** Liste aller Lizenzen mit gekauft, zugewiesen, frei, nächstem Stichtag der Abos und Hinweisen (aufgebraucht, überbucht, Einheiten in Kulanzfrist oder gesperrt, Stichtag in höchstens 30 Tagen, Testabo). Ein Klick zeigt den Verlauf als Diagramm (30 Tage bis 3 Jahre)
- **Benutzer:** Zahl der Konten (gesamt, Mitglieder, Gäste, aktiv, deaktiviert, mit Lizenz) mit Verlauf. Gelesen und gespeichert werden nur Summen, keine Namen
- Der Stand wird täglich festgehalten und drei Jahre aufbewahrt
- Neue App-Rolle `Tenant.Reader` (in Entra anlegen und zuweisen, `docs/entra-setup.md` 1.6 und 1.8). Die Seiten stehen im Bereich Microsoft 365 unter „Tenant“
- Der Abruf ist freiwillig: `TENANT_MONITOR_ENABLED=true` in der `.env`, vorher der Collector-App `Organization.Read.All` und `User.Read.All` geben (`docs/entra-setup.md` 4.1)
- Neues Liniendiagramm als eigene Komponente (ohne fremde Bibliothek): eine Achse, feste Farbfolge für hell und dunkel, Werte per Zeiger oder Regler, immer mit Tabelle

### IT-Tools

- **Kategorien in der Navigation:** Neben „Alle Tools“ steht jede Kategorie als eigener Eintrag mit eigener Seite. Auf der Seite eines Tools ist seine Kategorie hervorgehoben
- **Suche:** Die Seite „Suche“ findet auch IT-Tools, wenn die Person die Rolle `Tools.User` hat

### Behoben

- **Kopfzeile und Navigation auf langen Seiten:** Die Kopfzeile scrollte mit dem Inhalt weg, und die Navigation endete danach oberhalb des unteren Rands. Ab Tablet-Breite bleibt die Kopfzeile jetzt stehen, die Navigation haftet darunter und füllt die Höhe. Auf dem Handy bleibt es beim bisherigen Verhalten

## [0.18.0] – 2026-11-15

IT-Tools: Konverter und Text.

### IT-Tools

- **Neue Kategorie „Konverter“:** CSV ↔ JSON, JSON ↔ YAML ↔ TOML, Zahlensysteme (mit Zweierkomplement), Unix-Zeitstempel, Zeitzonen-Umrechner
- **Neue Kategorie „Text“:** Schreibweise ändern, Listen bereinigen (auch zwei Listen vergleichen), Regex-Tester, Zeichen zählen (findet unsichtbare Zeichen), Text-Diff
- **SQL: Formatter und JOINs** in der Kategorie „Formatter“: Abfragen einrücken oder kürzen, JOINs an zwei Beispieltabellen ausprobieren, mit Mengendiagramm
- Eingegebene Texte, Listen, Tabellen und Abfragen bleiben im Browser und stehen nicht in der Adresszeile. Dort stehen Optionen, die Zahl, der Zeitstempel und der reguläre Ausdruck
- Der Zeitzonen-Umrechner merkt sich die Liste der Zeitzonen im Browser
- Abweichung von der IT-Toolbox: CSV ↔ JSON hat keinen Knopf zum Herunterladen als Datei, das Ergebnis lässt sich kopieren. Im SQL-Tool stehen die Beispieltabellen nicht in der Adresszeile

## [0.17.1] – 2026-11-15

Fertiges Image aus der GitHub-Registry statt Build auf dem Server.

### Deployment

- **Image aus der Registry:** Der Release-Workflow baut zu jedem Release das Image und veröffentlicht es als `ghcr.io/extrempro/werkbank:X.Y.Z` und `latest` (`linux/amd64`). `deploy/docker-compose.yml` verwendet dieses Image und baut nicht mehr. Ein Update ist damit `docker compose pull` und `docker compose up -d`; Verwaltungswerkzeuge erkennen neue Images. Bisher musste das Image auf dem Server gebaut werden, was manche Werkzeuge bei einem Neu-Bereitstellen nicht tun
- Feste Version über `WERKBANK_IMAGE`. Die Variablen `WERKBANK_REF`, `WERKBANK_BUILD_CONTEXT` und `WERKBANK_DOCKERFILE` entfallen
- **Umstieg:** Compose-Datei aktualisieren, Images holen, neu bereitstellen (`deploy/README.md`, Abschnitt „Image“). Daten und Secrets bleiben unberührt
- Selbst bauen (Entwicklung, CI) mit dem Zusatz `deploy/docker-compose.build.yml`
- Entfernt: `deploy/Dockerfile` und `deploy/.dockerignore` (das Dockerfile, das den Quellcode beim Bauen von GitHub holte)

## [0.17.0] – 2026-11-15

IT-Tools: Encoding und Formatter.

### IT-Tools

- **URL-Encoder:** kodieren (Parameterwert, Formular, ganze URL), dekodieren und eine URL in Bestandteile und Parameter zerlegen. Ein Kennwort in der URL wird nicht angezeigt
- **HTML-Entities:** Sonderzeichen in Entities und zurück, Umfang wählbar
- **JWT-Decoder:** Header, Claims mit Erklärung, Gültigkeit; Signatur mit Secret, öffentlichem Schlüssel (PEM) oder JWKS prüfen
- **SAML-Decoder:** SAMLRequest und SAMLResponse lesen (XML, Base64, Deflate, ganze URL), mit NameID, Attributen, Gültigkeit, Signatur und Zertifikat als PEM
- **Neue Kategorie „Formatter“:** JSON, YAML und XML prüfen und einheitlich formatieren, mit Fehlermeldung samt Zeile bei YAML und XML
- Token, Schlüssel, SAML-Nachrichten und alle eingegebenen Texte bleiben im Browser und stehen nicht in der Adresszeile

### Behoben

- **Neue Version wurde nicht bemerkt:** Ein offenes Fenster fragte nie von selbst nach einer neuen Version, weil der Browser das nur beim Laden einer Seite tut und die Werkbank ihre Seiten ohne Neuladen wechselt. Jetzt fragt sie alle 30 Minuten nach, außerdem wenn das Fenster wieder sichtbar wird oder das Netz zurückkommt (höchstens alle 5 Minuten). Der Hinweis „Neue Version verfügbar“ erscheint dann wie bisher

### Tests

- Die Tests für JWT und SAML laufen in der Node-Umgebung, weil sie Web Crypto und `DecompressionStream` brauchen

## [0.16.0] – 2026-11-15

IT-Tools: fünf weitere Netzwerk-Tools.

### IT-Tools

- **Subnetting-Bits:** geborgte Bits, neue Maske, Schrittweite, Rechenweg und die entstehenden Subnetze
- **Netze zusammenfassen:** Liste von Netzen, Adressen und Bereichen zur kleinsten CIDR-Liste (IPv4 und IPv6)
- **Firewall-Regeln prüfen:** Regelwerk mit Testpaket (First Match), findet Regeln, die nie erreicht werden
- **MAC-Adressen:** Umformatieren, Art erkennen, EUI-64 und IPv6-Link-Local, Hersteller aus der Liste der IEEE. Die Liste (rund 1,8 MB) liegt in der Werkbank und wird erst geladen, wenn eine Adresse eingegeben ist; es gibt keine Abfrage nach außen
- **Port-Nachschlagewerk:** über 150 gebräuchliche Ports, dazu Firewall-Befehle für Windows und Linux. Der Name der Regel im Befehl enthält nur harmlose Zeichen, auch wenn der Suchbegriff aus einem geteilten Link stammt
- Listen von Netzen, Regelwerke und MAC-Adressen stehen nicht in der Adresszeile; dort stehen nur Optionen

## [0.15.0] – 2026-11-15

Neuer Bereich IT-Tools (Pilot).

### IT-Tools

- **Neuer Bereich „IT-Tools“** in der Navigation, mit Übersicht, Suche und Favoriten. Sichtbar mit der neuen App-Rolle `Tools.User` (in Entra anlegen und zuweisen, `docs/entra-setup.md` 1.6 und 1.8)
- **Fünf Tools zum Start:** Subnetz-Rechner (IPv4 und IPv6, Aufteilen, Adresse prüfen, Bereich als CIDR-Blöcke), chmod-Rechner, Base64, UUID-Generator und Passwort-Generator. Rechenlogik und Tests stammen aus der eigenständigen IT-Toolbox, die Oberfläche ist im Aussehen der Werkbank neu gebaut
- Alle Tools rechnen vollständig im Browser; es gibt keine Abfragen an den Server oder an fremde Dienste
- Einstellungen eines Tools stehen in der Adresszeile, damit sich ein Link teilen lässt. Kennwörter und eingegebene Texte stehen dort nie
- Startseite: Kachel „IT-Tools“ für Personen mit der Rolle

## [0.14.0] – 2026-11-15

Exchange Online als weiterer Dienst.

### M365-Konfiguration

- **Exchange Online:** Der Abruf über UTCM verarbeitet jetzt auch Exchange-Einstellungen. Exchange-Objekte werden über ihre Kennung (`Identity`) adressiert; zwei Objekte desselben Typs teilen sich nie einen Pfad. Eingeschaltet wird Exchange je Installation: Rechte für den Dienstprinzipal von UTCM vergeben und die Typen in `COLLECTOR_RESOURCES` eintragen (`docs/entra-setup.md`, Abschnitt 4.3). Die Voreinstellung bleibt bei Entra
- **Verständliche Bereichsnamen:** In der Einstellung und im Baum steht statt des technischen Typs ein Name, z. B. „Bedingter Zugriff“ oder „Transportregeln“
- Angaben zur Anmeldung des Abrufs (z. B. `TenantId`) werden nicht mehr als Einstellung gespeichert, falls ein Snapshot sie enthält

### Aufräumen

- `.gitleaksignore` entfernt: Der dort ausgenommene Commit ist nicht Teil von `main`

## [0.13.0] – 2026-11-15

Eigene Bereiche für Microsoft 365 und Evergreen in der Navigation.

### Oberfläche

- **Bereiche in der Navigation:** Oben in der Navigation lässt sich zwischen „Werkbank“ (Start, Suche, Reports, Audit-Log, Verwaltung), „Microsoft 365“ (Übersicht, Änderungen, Einstellungen, Empfehlungen, Snapshots) und „Evergreen“ (Vorgänge, Eingang) umschalten. Die Navigation zeigt immer nur die Seiten des gewählten Bereichs; wer eine Seite direkt aufruft, landet automatisch im passenden Bereich. Weitere Tools bekommen künftig je einen eigenen Bereich
- Der Umschalter erscheint nur, wenn die Person Zugriff auf mehr als einen Bereich hat. Offene Aufgaben eines anderen Bereichs stehen als Zahl am Umschalter

## [0.12.0] – 2026-11-15

Empfehlungen aus Microsoft Secure Score.

### M365-Konfiguration

- **Neue Seite „Empfehlungen“:** Empfehlungen („Controls“) aus Microsoft Secure Score mit Stand und Punkten im Tenant, gefiltert nach offen, erfüllt und alle. Das Detail zeigt Microsofts Statustext, die Hinweise zur Umsetzung und einen Link zur Stelle im Admin-Portal. Titel und Texte kommen von Microsoft und sind auf Englisch
- **Zuordnung zu Einstellungen:** Microsoft liefert keinen Bezug zu einzelnen Einstellungen. Reviewer ordnen einer Empfehlung deshalb von Hand Einstellungen zu; die Empfehlung erscheint dann auch in der Einstellung
- **Abruf:** einmal täglich, standardmäßig aus. Einschalten mit `SECURE_SCORE_ENABLED=true`, nachdem die Collector-App die Berechtigung `SecurityEvents.Read.All` bekommen hat (`docs/entra-setup.md`)

### Behoben

- Im Baum der Einstellungen ist die gewählte Einstellung jetzt auch für Screenreader als aktuelle Seite gekennzeichnet

### Technik

- Neue Tabellen `cfg_recommendations` und `cfg_recommendation_links` (Migration 0016), neuer Auftrag `m365_config.secure_score`

## [0.11.0] – 2026-11-15

Bilder passen sich beim Hochladen an, klare Hinweise zur Anmeldung.

### Verwaltung

- **Branding: Bilder werden beim Hochladen angepasst.** Zu große Logos verkleinert die Werkbank im Browser (längste Kante höchstens 800 Pixel), Favicons setzt sie auf 256 Pixel im Quadrat, ein nicht quadratisches Bild mittig mit durchsichtigem Rand. JPEG-Dateien werden angenommen und in PNG umgewandelt. Vergrößert wird nie; die Meldung nennt die Größe vorher und nachher
- **Wahl „Größe beim Hochladen“:** „Automatisch anpassen“ (Standard) oder „Original behalten“. Im Original muss das Bild die Grenzen selbst einhalten
- **Erneute Anmeldung:** Scheitert eine Änderung in der Verwaltung, weil die Anmeldung zu alt ist, erscheint oben ein deutlicher Hinweis mit dem Knopf „Erneut anmelden“, der danach zur selben Seite zurückführt

### Oberfläche

- **Abgelaufene Sitzung:** Läuft die Sitzung ab, während die Werkbank offen ist, erscheint sofort die Anmeldeseite mit Hinweis, statt dass einzelne Seiten nur „konnte nicht geladen werden“ melden. Geprüft wird bei jeder Abfrage und wenn der Tab wieder nach vorn kommt. Nach der Anmeldung geht es auf derselben Seite weiter

### Behoben

- Beim Speichern in der Verwaltung wurde eine zu alte Anmeldung nicht als solche erkannt; es erschien nur die knappe Meldung des Servers

## [0.10.0] – 2026-11-15

KI-Texte mit frei einstellbarem Anbieter.

### Verwaltung

- **KI-Texte unter Verwaltung › Allgemein:** Adresse einer OpenAI-kompatiblen Schnittstelle, Modell, Schlüssel und Höchstzahl neuer Texte je Stunde, dazu „Verbindung testen“. Der Schlüssel liegt verschlüsselt in der Datenbank (Secret `settings_key`) und wird nie ausgegeben. Mit Schlüssel muss die Adresse mit `https://` beginnen; ohne Schlüssel ist auch ein eigener Dienst im internen Netz möglich. Standard: ausgeschaltet

### M365-Konfiguration

- **Beschreibungen per KI:** Für Einstellungen ohne eigene Beschreibung erzeugt der Worker stündlich einen kurzen Text. An den Anbieter gehen nur Dienst, Bereich und Name der Eigenschaft, nie Werte, Namen von Objekten oder andere Daten aus dem Tenant. Deshalb gilt ein Text für alle Einstellungen derselben Art
- **Kennzeichnung:** Der Text steht in der Einstellung mit „KI-generiert, ungeprüft“, im Baum mit dem Kennzeichen „KI“. Reviewer geben ihn frei („KI-generiert, geprüft“) oder verwerfen ihn; verworfene Texte werden nicht neu erzeugt. Eine von Hand gepflegte Beschreibung hat immer Vorrang
- Kennt das Modell eine Einstellung nicht, entsteht kein Text

### Technik

- Neue Tabelle `cfg_ai_texts` (Migration 0015), neuer Auftrag `m365_config.ki_texte`

## [0.9.0] – 2026-11-15

Branding in der Verwaltung, Werkbank als Zeichen.

### Verwaltung

- **Branding unter Verwaltung › Allgemein:** Name der Anwendung, eigene Akzentfarbe, Logo für hellen und für dunklen Hintergrund sowie ein eigenes Favicon. Nur für Admins kurz nach einer Anmeldung; jede Änderung steht im Audit-Log
- **Akzentfarbe mit geprüftem Kontrast:** Aus der gewählten Farbe leitet die Oberfläche die Farben für Knöpfe, Links und Hervorhebungen ab und passt sie getrennt für hell und dunkel so an, dass die Kontraste nach WCAG 2.2 AA eingehalten bleiben
- **Bilder:** nur PNG und WebP (Favicon nur PNG, quadratisch), höchstens 256 KB; geprüft wird der Inhalt der Datei. SVG wird nicht angenommen
- Name, Farbe und Bilder erscheinen auch auf der Anmeldeseite und sind deshalb ohne Anmeldung abrufbar (`GET /api/branding`)

### Oberfläche

- **Neues Zeichen:** Favicon, App-Symbole und das Zeichen in der Kopfzeile zeigen jetzt eine Werkbank

### Technik

- Neue Tabelle `branding_assets` (Migration 0014)

### Deployment

- `deploy/.dockerignore` lässt das Dockerfile ausdrücklich im Build-Kontext. Werkzeuge, die den Kontext selbst packen und sich wörtlich an die Ignore-Liste halten, schickten sonst einen leeren Kontext und scheiterten mit „dockerfile parse error on line 1“

## [0.8.0] – 2026-11-15

Einstellungen als Baum mit Detail daneben.

### Oberfläche

- **M365-Konfiguration › Einstellungen nach dem Entwurf:** links der Baum nach Workload mit Name, Eigenschaft und Kennzeichen (offen, weicht ab, BR für durch Beschluss geregelt, entfernt), rechts die gewählte Einstellung mit Wert, Beschreibung und Verlauf. Suche und Filter stehen über dem Baum. Auf schmalen Bildschirmen erscheint nur die Einstellung, mit „Zurück zu den Einstellungen“
- **Schraffierter Platzhalter** im Detailbereich, solange nichts gewählt ist: bei Einstellungen, Änderungen und Evergreen-Vorgängen (nur wo Liste und Detail nebeneinander stehen)
- API: Einstellungen liefern zusätzlich die Anzahl offener Änderungen und ob der Soll-Wert aus einem Evergreen-Vorgang stammt

## [0.7.0] – 2026-11-15

Navigation mit Symbolen, einklappbar, mit Schnellzugriffen.

### Oberfläche

- **Navigation mit Symbolen:** Jeder Menüpunkt hat ein Symbol. Die Leiste lässt sich auf breiten Bildschirmen einklappen; dann bleiben nur die Symbole sichtbar (Namen weiter für Screenreader und als Tooltip). Die Wahl gilt für den jeweiligen Browser
- **Schnellzugriffe am Fuß der Navigation:** Neuigkeiten (mit Punkt, solange die aktuelle Version noch nicht geöffnet wurde) und ein Umschalter zwischen heller und dunkler Darstellung
- **Menüpunkt „Neuigkeiten“ entfällt;** die Seite ist über den Schnellzugriff und die Seite „Konto“ erreichbar
- **Knopf „Nach oben“** unten rechts, sobald man ein Stück nach unten gescrollt hat
- Die Navigation bleibt beim Scrollen stehen

## [0.6.0] – 2026-11-15

Verwaltung: allgemeine Einstellungen mit Mailversand und Aufbewahrungsfrist.

> **Vor dem Update:** Im Secrets-Ordner auf dem Server muss die neue Datei `settings_key` liegen, sonst startet Compose nicht. Anlegen mit `openssl rand -base64 48 | sudo tee settings_key > /dev/null` und `sudo chmod 444 settings_key` (siehe `deploy/README.md`, Schritt 2a).

### Hinzugefügt

- **Verwaltung › Allgemein:** neuer Bereich für Einstellungen der Werkbank, nur für Admins kurz nach einer Anmeldung
- **Mailversand (SMTP):** Server, Port, Verschlüsselung (STARTTLS, TLS, keine), Absender, Benutzername und Passwort in der Oberfläche einstellbar; „Testmail an mich senden“. Das Passwort liegt verschlüsselt in der Datenbank (Schlüssel als Secret-Datei `settings_key`), wird nie ausgegeben und nur über eine verschlüsselte Verbindung verwendet
- **Aufbewahrung des Audit-Logs:** Einträge werden nach 90 Tagen gelöscht (einstellbar von 30 bis 3650 Tagen). Der Worker löscht stündlich und protokolliert die Bereinigung. Der Datenbank-Trigger lässt das Löschen nur für diesen Auftrag zu und nie für Einträge, die jünger als 30 Tage sind
- API: `GET /api/admin/settings`, `PUT /api/admin/settings/smtp`, `POST /api/admin/settings/smtp/test`, `PUT /api/admin/settings/audit-retention`

### Dokumentation

- Dokumentation produktneutral formuliert: Reverse Proxy und Git-Sync ohne Produktnamen, keine Angaben mehr zu einzelnen Installationen

## [0.5.0] – 2026-11-15

Suche über alle Module.

### Hinzugefügt

- **Suche:** Suchfeld in der Kopfzeile (auf schmalen Bildschirmen über „Suche“ in der Navigation) und Ergebnisseite `/suche`. Gesucht wird in Einstellungen (Pfad, Name, Beschreibung, Begründung), erkannten Änderungen (geändert von, Kommentar) und Evergreen-Vorgängen (Nummer, Titel, Dienst, Zusammenfassung)
- API: `GET /api/search?q=…`. Jedes Modul liefert nur Treffer, die die Person auch auf den Seiten des Moduls sehen darf; Vorgänge erscheinen für Betriebsrat und Geschäftsführung erst nach der Vorlage

### Geändert

- Anrede in der Oberfläche einheitlich „du“ festgelegt (`docs/design.md`, `CLAUDE.md`)

## [0.4.0] – 2026-11-15

Evergreen im neuen Aussehen.

### Oberfläche

- **Evergreen nach dem Entwurf:** Vorgänge als Karten mit Filter-Chips samt Anzahl; auf breiten Bildschirmen steht der geöffnete Vorgang neben der Liste. Im Vorgang: Kopf mit Nummer, Dienst und Quelle, Status-Kennzeichen, Hinweis zur Frist, Schrittleiste, Entscheidung in einem hervorgehobenen Bereich, Protokoll als Liste
- API: `GET /api/evergreen/items` liefert zusätzlich die Anzahl je Ansicht (nur sichtbare Vorgänge)

### Dokumentation

- Alle Dokumente auf den Stand von Version 0.3 gebracht: README (Status, Technik, Betrieb), Spezifikation (Deployment, Versionen, Screens mit Stand der Umsetzung, CI, Repository-Struktur, Phasen, offene Punkte), Designrichtlinie und `CLAUDE.md` (tatsächliche Ordner), Repository-Einrichtung (Status-Checks, Releases), Inbetriebnahme (Update, Konto, Profilbild), ASVS-Nachweis, Barrierefreiheit, Mitarbeit (lokale Entwicklung), PR-Vorlage

### Geändert

- **Deployment:** Neues `deploy/Dockerfile`, das den Quellcode beim Bauen selbst von GitHub holt. Compose baut standardmäßig damit, sodass der Ordner `deploy/` zum Bauen genügt (z. B. bei einem Git-Sync). Stand wählbar über `WERKBANK_REF`; Bauen aus einem ausgecheckten Repository über `WERKBANK_BUILD_CONTEXT=..` und `WERKBANK_DOCKERFILE=backend/Dockerfile`

## [0.3.0] – 2026-11-14

Seite „Konto“ und Profilbild aus Entra.

### Hinzugefügt

- **Konto:** Eigene Seite mit Name, E-Mail, Profilbild, Rollen samt Beschreibung, Sitzung (angemeldet seit, läuft ab, Abmelden), Darstellung und Version der Werkbank. Erreichbar über den Namen in der Kopfzeile
- **Profilbild aus Entra ID:** Wird bei der Anmeldung im Namen der Person geholt (delegierte Berechtigung `User.Read`), in der Datenbank gespeichert und allen angemeldeten Personen angezeigt (Kopfzeile, Konto, Rollen in der Verwaltung). Abschaltbar, Standard aus: `ENTRA_PROFILE_PHOTO=true`. Ohne Bild erscheinen die Initialen
- API: `GET /api/users/{id}/avatar`; `/api/me` liefert zusätzlich Kennung, Ablauf der Sitzung, Adresse des Profilbilds und Version

### Geändert

- Die Auswahl der Darstellung (hell/dunkel) steht nur noch auf der Seite „Konto“
- Anleitung für Updates: Ein Neu-Bereitstellen kann das alte Image behalten; die Befehle zum Neubauen stehen in `deploy/README.md`

## [0.2.0] – 2026-11-14

M365-Konfiguration im neuen Aussehen.

### Oberfläche

- **M365-Konfiguration, Einstellung im Detail nach dem Entwurf:** Kopf mit Pfad, Leiste mit aktuellem Wert, Gültigkeit, Kritikalität und Soll-Wert, Hinweis bei Regelung durch einen Evergreen-Vorgang, Verlauf als Zeitleiste mit Vorher/Nachher und Bewertung
- **M365-Konfiguration nach dem Entwurf:** Übersicht mit Kennzahlen (offen und davon kritisch, letzte 7 und 30 Tage, beschriebene Einstellungen), Diagramm „Änderungen pro Tag“ und letzten Änderungen; Änderungen mit Filter-Chips samt Anzahl, Liste und Detailbereich mit Vorher/Nachher, Beschreibung, Vorschlägen für den Kommentar und Regelhinweis; Einstellungen nach Workload gruppiert
- API: `GET /api/m365-config/overview` liefert zusätzlich die neuen Kennzahlen und die Änderungen je Tag (Parameter `tz` für die Zeitzone), `GET /api/m365-config/changes` die Anzahl je Bewertung sowie Workload, Kritikalität und Beschreibung je Änderung

### Geändert

- **Releases automatisch:** Wird ein PR mit neuer Version in `main` gemergt, legt der Workflow `release.yml` Tag und GitHub Release an. Er prüft vorher, dass die Version an allen Stellen gleich ist
- Jeder PR mit einer Änderung an der Anwendung hebt die Version an und bringt die Einträge für Änderungsprotokoll und Neuigkeiten mit

## [0.1.0] – 2026-11-14

Erste Version mit den Modulen M365-Konfiguration und Evergreen.

### Oberfläche

- **Neuigkeiten:** Seite mit den Änderungen je Version, die man in der Anwendung bemerkt (Quelle: `frontend/src/release-notes.ts`); Hinweis „neu“ in der Navigation, bis die aktuelle Version geöffnet wurde
- **Kopfzeile, Navigation und Startseite nach dem Entwurf:** Logo mit Untertitel, Aufgaben-Symbol mit Zähler, Person mit Initialen und Rolle; Zähler an den Menüpunkten; Startseite mit Begrüßung, Datum, Aufgaben mit Modul-Kennzeichen und Kacheln je Modul
- **Heller und dunkler Modus:** „Automatisch“ folgt der Einstellung des Geräts; die Auswahl unten in der Navigation gilt für den jeweiligen Browser
- Schriften Inter und JetBrains Mono werden mit der Anwendung ausgeliefert (kein Abruf von fremden Servern), Lizenzen in `frontend/src/fonts/`

### Sicherheit

- **Erneute Anmeldung für die Verwaltung (Step-up):** Die Verwaltung öffnet sich nur, wenn die Anmeldung höchstens 15 Minuten alt ist; sonst bietet die Oberfläche die erneute Anmeldung an
- **Begrenzung der Anfragerate** für Anmeldung, API und Exporte (Antwort 429 mit `Retry-After`), einstellbar über `RATE_LIMIT_*`
- Jede Anmeldung beendet die vorherige Sitzung des Browsers
- Service Worker nimmt Nachrichten nur von der eigenen Herkunft an (CodeQL `js/missing-origin-check`)
- Frontend: `minimatch` für typescript-eslint auf 11.0.8 angehoben (GHSA-g3hv-75wg-m249, nur Entwicklungswerkzeug)
- E2E-Werkzeuge: Abhängigkeits-Audit in der CI, `basic-ftp` per `overrides` auf eine sichere Version gezwungen (9 Lücken mit hoher Schwere über Lighthouse CI)
- GitHub Actions auf feste Commit-Hashes gepinnt und auf aktuelle Hauptversionen gehoben
- Dependabot mit 7 Tagen Wartezeit für neue Versionen
- Sicherheitsnachweis bezieht sich verbindlich auf OWASP ASVS 5.0.0, Stufe 2

### Hinzugefügt

- **Evergreen, Abschluss:** Aus einer erkannten Änderung in M365-Konfiguration lässt sich ein Vorgang anlegen; Zähler der offenen Aufgaben in der Kopfzeile
- **Evergreen, Umsetzung:** Geplante Umsetzung mit Soll-Werten je Vorgang, optional verknüpft mit einer überwachten Einstellung. Der Schritt „Umsetzung“ schließt automatisch, sobald alle Soll-Werte umgesetzt sind (vom Abruf gemeldet oder von der IT bestätigt). Soll-Werte gelten danach dauerhaft an der Einstellung; vorläufige Sperre bis zum Beschluss mit Hinweis bei nahem Rollout
- **Evergreen, Nachrichtencenter:** Der Worker liest die Meldungen von Microsoft in einen Eingang. Größere Änderungen und Meldungen mit Frist werden automatisch zu Vorgängen, alle anderen lassen sich übernehmen oder beiseitelegen. Hinweis am Vorgang, wenn Microsoft die Meldung nachträglich ändert. Braucht `ServiceMessage.Read.All` für die Collector-App
- **Evergreen, Vorgänge:** Vorgänge anlegen, Liste mit Ansichten (Offen, Wartet auf mich, Abgeschlossen, Alle), Detailseite mit Schrittleiste, Angaben, Entscheidung je Rolle und Protokoll; Beschluss des Betriebsrats im Auftrag erfassen (mit Sitzungsdatum); Frist bis zum Rollout; Aufgaben je Rolle auf der Startseite. Betriebsrat und Geschäftsführung sehen Vorgänge erst nach Vorlage
- **Workflow-Engine:** Abläufe in YAML (Schritte, Rollen, Aktionen, Kommentarpflicht, Erfassen im Auftrag, automatische Aktionen), unveränderliches Protokoll je Aktion. Erster Ablauf: Evergreen von der IT-Bewertung bis zur Umsetzung (noch ohne Oberfläche)
- **Audit-Log:** Spalte „Herkunft“ mit der gekürzten IP-Adresse, auch im CSV-Export
- **Deployment:** Compose baut das Image standardmäßig aus `main` auf GitHub (passend zu einem Git-Sync, der nur `deploy/` holt), bindet die Zertifikate für Anmeldung und Abruf als Docker-Secrets ein und nimmt den Secrets-Ordner aus `WERKBANK_SECRETS_DIR`. Anleitung für die erste Inbetriebnahme (`docs/inbetriebnahme.md`)
- **Meine Aufgaben:** Die Startseite zeigt, was zu tun ist (offene Änderungen bewerten, Abweichungen vom Soll-Wert prüfen, fehlgeschlagener Abruf für Admins); Zähler in der Navigation
- **M365-Konfiguration, Angaben je Einstellung:** Beschreibung, Begründung „Warum bei uns so“, Kritikalität, Verantwortliche, Link zu Microsoft Learn und Soll-Wert, jeweils mit eigenem Verlauf. Abweichungen vom Soll-Wert werden markiert, lassen sich filtern und stehen in der Übersicht. Bei Kritikalität „Hoch“ braucht auch „gewollt“ einen Kommentar
- **M365-Konfiguration, Oberfläche:** Übersicht (offene Änderungen, letzter Abruf, Monatskontingent), Einstellungen mit Suche und Verlauf je Einstellung, Änderungen einzeln oder gesammelt als gewollt/ungewollt bewerten (Kommentar bei „ungewollt“ Pflicht, Zurücksetzen möglich), Snapshots, Abruf außer der Reihe für Admins
- **M365-Konfiguration, Abruf aus dem Tenant:** Der Worker holt einmal täglich einen UTCM-Snapshot (Entra: Conditional Access, benannte Standorte, Autorisierungsrichtlinie), vergleicht ihn mit dem Bestand und trägt „Geändert von“ aus dem Entra-Audit-Log nach. Zählt das Monatskontingent von UTCM mit. Aktiv erst, wenn `COLLECTOR_CLIENT_ID` gesetzt ist
- **M365-Konfiguration, Versionierung:** Tabellen für Abrufe, Einstellungen, Versionen und Änderungen; Erkennung von neu, geändert und entfernt; ignorierte Felder; erster Abruf einer Quelle als Ausgangsstand (noch ohne Abruf aus dem Tenant und ohne Oberfläche)
- **Worker** für Hintergrundaufträge (eigener Container, Auftragsliste in PostgreSQL). Erster Auftrag: stündliches Aufräumen abgelaufener Sitzungen und Anmeldevorgänge
- Seite **Audit-Log** für Admin und Auditor: Filter nach Modul, Aktion und Zeitraum, seitenweises Laden, CSV-Export (geschützt vor Formel-Injektion, Export wird protokolliert)
- **Verwaltung → Rollen**: App-Rollen mit Beschreibung und den Personen, die sie bei der letzten Anmeldung hatten (nur Anzeige, maßgeblich ist Entra)
- Sicherheitsnachweis nach OWASP ASVS Stufe 2 für Phase 1 (`docs/security/asvs-l2.md`)
- Frontend-Grundgerüst (React, Vite, TypeScript): Login-Seite, Layout mit Kopfzeile und Navigation nach Rollen, Startseite, Platzhalter für die Module, mobiles Menü
- PWA: Manifest, Icons, Offline-Seite, Service Worker (nur App-Hülle im Cache, nie API-Daten; Update-Hinweis statt stillem Wechsel)
- Backend liefert die Oberfläche aus (inkl. Fallback für Seitenpfade, ohne API-Pfade zu überdecken); statische Dateien komprimiert und dauerhaft cachebar
- Docker-Image baut Frontend und Backend gemeinsam
- E2E-Tests mit Playwright (Desktop, Tablet, Handy), axe-core und Lighthouse CI
- Workflow „Lockfile und Formatierung“ für Feature-Branches
- Anmeldung über Microsoft Entra ID (OIDC, Authorization Code Flow mit PKCE, Backend-for-Frontend): Zertifikat oder Secret, Mandantenprüfung, nur bekannte App-Rollen
- Serverseitige Sitzungen: zufälliges Token im `__Host-`-Cookie, in der Datenbank nur als Hash; 30 Minuten Leerlauf, höchstens 8 Stunden
- Rollenprüfung serverseitig (`require_roles`), `/api/me` für die Oberfläche
- CSRF-Schutz: verändernde Anfragen nur von der eigenen Origin
- Schutz vor offenen Weiterleitungen nach der Anmeldung
- Audit-Einträge für Anmeldung, Ablehnung und Abmeldung
- Test-Login für automatische Tests, in Produktion technisch ausgeschlossen
- Anleitung zur Einrichtung in Microsoft Entra ID (`docs/entra-setup.md`): App-Registrierung, App-Rollen, Gruppen, Conditional Access für MFA
- PostgreSQL als Datenbank (Docker-Dienst `db`, nur internes Netz, Passwort als Docker-Secret)
- Migrationen mit Alembic, automatisch beim Start
- Kern-Tabellen `users` und `audit_log`. Das Audit-Log ist per Datenbank-Trigger nur anhängend (kein UPDATE, DELETE, TRUNCATE), IP-Adressen werden gekürzt gespeichert
- Bereitschaftsprüfung `/health/ready` (Datenbank erreichbar)
- Backend-Grundgerüst (FastAPI) mit Healthcheck `/health`, Sicherheits-Headern und abgeschalteter API-Dokumentation
- Dockerfile (non-root, Healthcheck) und `deploy/docker-compose.yml` mit Web-Dienst
- Grundgerüst des Repositorys: Spezifikation, Dokumentationsvorlagen, CI-Workflows (inkl. CodeQL), Dependabot, MIT-Lizenz, Verhaltenskodex, Issue-Vorlagen, Arbeitsregeln
