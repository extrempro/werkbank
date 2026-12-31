# Sicherheitsnachweis – OWASP ASVS Stufe 2

> **Grundlage:** OWASP ASVS **5.0.0**, Stufe 2. Erste Prüfung über alle Kapitel am 24.11.2026, Nachprüfungen seitdem bei jeder Änderung an sicherheitskritischen Pfaden (`.github/sicherheitskritisch.txt`) mit unabhängigem Prüfer.
>
> Diese Fassung ist bewusst knapp. Funde, Angriffswege und offene Punkte stehen nur im ausführlichen Nachweis, der außerhalb des Repositorys geführt wird. Was behoben wurde, steht in [`CHANGELOG.md`](../../CHANGELOG.md). Lücken bitte vertraulich melden, siehe [`SECURITY.md`](../../SECURITY.md).

## Stand je ASVS-Kapitel

| Kapitel | Stand |
|---|---|
| V1 Encoding und Sanitization | erfüllt |
| V2 Validierung und Geschäftslogik | erfüllt |
| V3 Web-Frontend | erfüllt |
| V4 API und Web-Services | erfüllt |
| V5 Dateien | erfüllt |
| V6 Authentifizierung | erfüllt (nur Entra ID, MFA über Conditional Access beim Betreiber) |
| V7 Sitzungen | erfüllt |
| V8 Autorisierung | erfüllt |
| V9 Self-contained Tokens | erfüllt |
| V10 OAuth und OIDC | erfüllt |
| V11 Kryptografie | erfüllt |
| V12 Sichere Kommunikation | teilweise (TLS und HSTS am Reverse Proxy beim Betreiber) |
| V13 Konfiguration | erfüllt |
| V14 Datenschutz | erfüllt |
| V15 Sicheres Programmieren und Architektur | erfüllt |
| V16 Logging und Fehlerbehandlung | erfüllt |
| V17 WebRTC | nicht zutreffend |

Die Maßnahmen beschreibt [`docs/spec.md`](../spec.md), Kapitel 12.1.

## Nachprüfungen

Eine Zeile je Pull Request, der sicherheitskritische Pfade ändert, neueste oben: Thema, berührte Pfade, Prüfung und Testdateien. Keine Funde, keine Angriffswege, auch nicht nach dem Beheben. Ältere Nachprüfungen (bis 0.396.2) stehen im ausführlichen Nachweis.

| Datum | Version | Thema | Berührte Pfade | Prüfung |
|---|---|---|---|---|
| 31.12.2026 | 0.471.0 | Switch-Stacks erkennen, Quelle für alle Mitglieder | Versionsdateien | unabhängiger Prüfer (Rechte je Rolle, Bereich und Mitglied, Folgen für Quellen und Zuordnungen, ungewöhnliche gelesene Namen, gleichzeitige Zugriffe); `tests/test_vlan_check.py`, `tests/test_vlan_commands.py`, `tests/test_vlan_commands_api.py` |
| 31.12.2026 | 0.470.0 | Befehle zum Umstellen am Switch, nur zum Anzeigen | `backend/werkbank/main.py`, Versionsdateien | unabhängiger Prüfer (Rechte je Rolle, Bereich und Stack, Inhalt der Antwort, ungewöhnliche gelesene Daten, Laufzeit); `tests/test_vlan_commands.py`, `tests/test_vlan_commands_api.py`, `vlan-abgleich.spec.ts` |
| 31.12.2026 | 0.469.0 | VLAN 1 über den Uplink, Hinweis am Switch | `backend/migrations/versions/0217_vlan_ueber_uplink.py`, Versionsdateien | unabhängiger Prüfer (Rechte je Rolle und Bereich, Inhalt der neuen Antworten, automatische Einträge, Laufzeit bei vielen Kabeln); `tests/test_vlan_uplink.py`, `tests/test_migration_0217.py`, `vlan-abgleich.spec.ts` |
| 31.12.2026 | 0.468.0 | PCs und Notebooks mit dem Hostnamen als Anzeigename | `backend/werkbank/modules/inventory/issues.py`, `backend/werkbank/modules/inventory/locations.py` (Anzeigename, Suche), Versionsdateien | unabhängiger Prüfer (Rechte je Rolle, Ausgaben, Suche); `tests/test_inventory_label.py`, `tests/test_monitoring_zabbix.py`, `inventory.test.tsx`, `bestand.spec.ts` |
| 31.12.2026 | 0.467.0 | Gelesene VLANs von selbst an den Anschlüssen, Umstellen je Switch, Festhalten | `backend/migrations/versions/0216_vlans_automatisch.py`, `backend/werkbank/main.py` (Router), Versionsdateien | unabhängiger Prüfer (Rechte je Rolle und Bereich, Eingaben, gleichzeitige Änderungen, Migration); `tests/test_vlan_auto.py`, `tests/test_migration_0216.py`, `vlan-abgleich.spec.ts` |
| 31.12.2026 | 0.466.0 | Seite „Racks“: Tabelle nach Standort, kurze Einträge am Handy, schmale Kacheln | nur Versionsdateien | unabhängiger Prüfer; `rooms.test.tsx`, `racks.spec.ts` |
| 31.12.2026 | 0.465.0 | Standorte: Bedienung über dem Grundriss, Raumliste mit Personen und Objekt-ID | `backend/werkbank/modules/inventory/locations.py` (Antwort der Etage), Versionsdateien | unabhängiger Prüfer; `tests/test_inventory_staff.py`, `tests/test_racks.py`, `bestand.spec.ts` |
| 31.12.2026 | 0.464.0 | Standort-Marke bei Hardware, Arbeitsplätzen, Rack-Geräten und im Standortbaum | nur Versionsdateien | unabhängiger Prüfer (Rechte je Rolle und Endpunkt); `tests/test_network_sites.py`, `tests/test_racks.py`, `standort-marke.spec.ts` |
| 31.12.2026 | 0.463.0 | Liste der Access Points neu gestaltet, Farbe der Standorte in der Liste | nur Versionsdateien | unabhängiger Prüfer (Rechte, Ausgaben, Export); `tests/test_access_point_sites.py`, `tests/test_access_points.py`, `tests/test_access_point_wlan.py` |
| 31.12.2026 | 0.462.0 | Seite „Racks“ mit gezeichneten Racks, „Platz für“ und Suche nach Geräten | nur Versionsdateien | unabhängiger Prüfer (Rechte je Rolle, Eingaben aus der Adresse, Export und Auswahl); `tests/test_racks.py`, `rooms.test.tsx`, `racks.spec.ts` |
| 31.12.2026 | 0.461.0 | DNS-Abgleich als Reiter der DNS-Zonen | nur Versionsdateien | unabhängiger Prüfer an laufender Instanz; `ZonePages.test.tsx`, `CheckPage.test.tsx`, `tests/test_network_check.py` |
| 31.12.2026 | 0.460.0 | Standorte mit Farbe in den Netz-Listen, Standort am öffentlichen Block | `backend/migrations/versions/0215_standort_farbe.py`, `backend/werkbank/modules/inventory/locations.py`, Versionsdateien | unabhängiger Prüfer (Rechte je Rolle, Eingaben, Import und Export, Migration); `tests/test_network_sites.py`, `tests/test_migration_0215.py`, `tests/test_exchange.py`, `tests/test_exchange_netbox.py`, `netz.spec.ts` |
| 31.12.2026 | 0.459.0 | Eine Ladeanzeige für die ganze Werkbank (nur Oberfläche) | nur Versionsdateien | unabhängiger Prüfer (Anzeige statt Text, keine geänderten Abfragen und Rechte); `components/Loading.test.tsx`, `ladeanzeige.spec.ts` |
| 31.12.2026 | 0.458.1 | DNS-Anfragen für Wildcard-Einträge | `backend/werkbank/modules/tools/net.py`, Versionsdateien | unabhängiger Prüfer; `tests/test_tools_net.py`, `tests/test_dns_authority.py` |
| 31.12.2026 | 0.458.0 | Startseite: Stand der Systeme und Einträge einzeln | `backend/werkbank/main.py` (neue Schnittstelle), `backend/werkbank/modules/devices/tasks.py`, Versionsdateien | unabhängiger Prüfer; `tests/test_start_systems.py`, `tests/test_netbird_areas.py`, `tests/test_fortigate_rules.py`, `tests/test_entries.py`, `tests/test_devices_api.py`, `tests/test_doku_overview.py` |
| 30.12.2026 | 0.456.0 | Statistik im IT-Bestand: Überblick, Planung, Filter nach Standort und Pflegebereich in den Listen | nur Versionsdateien | unabhängiger Prüfer (Rechte je Rolle, Eingaben, Zahlen gegen Listen); `tests/test_inventory_overview.py`, `statistik.spec.ts` |
| 30.12.2026 | 0.455.0 | Rechnungssteller in der Rechnungsmaske, Arbeitsplatz aus der Aufgabe im Eintritt | nur Versionsdateien | Rechte in `tests/test_entries.py`; `budget.spec.ts`, `eintritte.spec.ts` |
| 30.12.2026 | 0.454.0 | Kabel hintereinander, Geräte an ein geändertes Modell anpassen, neue IP-Adresse am Gerät | `main.py` (ein Router mehr), Migration 0214, Versionsdateien | unabhängiger Prüfer (Rechte, Bereiche, Sperren, Migration auf und ab); `tests/test_racks_model_change.py`, `test_rack_addresses.py`, `test_topology_decide.py`, `racks-ablauf.spec.ts` |
| 30.12.2026 | 0.453.0 | Gelesene VLANs am Switch übernehmen, „Zurück“ nach Herkunft, Suchtext nur im Speicher des Tabs | nur Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_vlan_check.py`, `router.test.tsx`, `vlan-abgleich.spec.ts` (Abmelden und zweite Person im selben Tab) |
| 30.12.2026 | 0.452.0 | Netze, übergeordnete Netze, VLANs und Racks: zuständige Abteilung ist Pflicht | nur Versionsdateien | unabhängiger Prüfer; `tests/test_network_subnets.py`, `tests/test_network_vlans.py`, `tests/test_network_parents.py`, `tests/test_racks.py`, `tests/test_exchange.py`, `ip-adressen.spec.ts` |
| 30.12.2026 | 0.450.0 | Rack-Geräte und Modelle: Reihenfolge der Anschlüsse ändern | nur Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_racks_port_order.py`, `portOrder.test.tsx`, `racks-anschluesse.spec.ts` |
| 30.12.2026 | – | Arbeitsregel zum Merken der Sortierung an 0.447.0 angepasst | `CLAUDE.md` (ein Satz) | unabhängiger Prüfer; `tests/test_views.py`, `ansichten.spec.ts` |
| 30.12.2026 | 0.448.0 | Gespeicherte Filter je Person | `backend/werkbank/main.py`, `backend/migrations/versions/0213_gespeicherte_filter.py`, Versionsdateien | unabhängiger Prüfer; `tests/test_filters.py`, `SavedFilters.test.tsx`, `gespeicherte-filter.spec.ts` |
| 30.12.2026 | 0.447.0 | Gewählte Ansichten (Sortierung, Schalter) am Konto | `backend/werkbank/main.py`, `backend/migrations/versions/0212_ansichten.py`, Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_views.py`, `views.test.ts`, `ansichten.spec.ts` |
| 30.12.2026 | 0.446.0 | Rack-Geräte: nach dem Ausbauen zurück zum Rack, wieder einbauen, Rücksprung nach Herkunft | nur Versionsdateien | unabhängiger Prüfer an laufender Instanz; `rackReturn.test.tsx`, `racks-ausbauen.spec.ts` |
| 30.12.2026 | 0.445.0 | Racks: Kupfer oder LWL am Patchfeld, gekürzte Namen, Schalter „Namen“ | nur Versionsdateien | unabhängiger Prüfer; `tests/test_racks.py`, `rackLabels.test.tsx`, `CableView.test.tsx`, `racks-schilder.spec.ts` |
| 30.12.2026 | 0.444.0 | Rack-Modelle und -Geräte: Steckerform auch bei LWL, auch in Import und „Aus NetBox holen“ | `backend/migrations/versions/0211_lwl_formen.py`, Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_migration_0211.py`, `tests/test_racks_supply.py`, `tests/test_racks_photos.py`, `photo.test.ts`, `drawFront.test.ts`, `plugField.test.tsx`, `racks.spec.ts` |
| 30.12.2026 | 0.443.0 | Rack-Geräte: Modell auswählen statt eintippen, Größe und Anschlüsse nach Vorschau übernehmen | nur Versionsdateien | unabhängiger Prüfer; `tests/test_racks_model_change.py`, `modelChoice.test.tsx`, `racks.spec.ts` |
| 30.12.2026 | 0.442.0 | Rack-Modelle zusammenlegen und wieder trennen | `backend/migrations/versions/0210_modelle_zusammenlegen.py`, `backend/werkbank/main.py`, Versionsdateien | unabhängiger Prüfer; `tests/test_racks_model_merge.py`, `tests/test_exchange_netbox_api.py`, `mergeModels.test.tsx`, `racks-modelle.spec.ts` |
| 30.12.2026 | 0.441.0 | Standorte: kleine Technikräume mit Fähnchen, Heranfahren, kleinere Mindestgröße eines Raums | `backend/werkbank/modules/inventory/locations.py`, Versionsdateien | unabhängiger Prüfer; `tests/test_inventory.py`, `tests/test_inventory_room_shape.py`, `planeditor.test.tsx`, `planview.test.tsx`, `standorte-kleine-raeume.spec.ts` |
| 30.12.2026 | 0.440.0 | Rack-Modelle: Fotofenster in drei Schritten, Stromeingänge erkennen, Art „Stacking“, Steckerformen mit Zeichnung | `backend/migrations/versions/0209_stacking.py`, Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_migration_0209.py`, `tests/test_racks.py`, `tests/test_racks_found.py`, `tests/test_racks_photos.py`, `photo.test.ts`, `PhotoWindow.test.tsx`, `drawFront.test.ts`, `photos.test.tsx`, `racks.spec.ts` |
| 30.12.2026 | 0.439.0 | Netzplan: Leitungen ins Internet aus den Standardrouten, nur mit Leserecht auf die FortiGates | nur Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_topology_exits.py`, `topologyPage.test.tsx` |
| 30.12.2026 | 0.438.1 | Standorte: Räume beim Einzeichnen nach Art gefärbt | nur Versionsdateien | unabhängiger Prüfer; `planeditor.test.tsx`, `bestand.spec.ts` |
| 30.12.2026 | 0.438.0 | Racks: Kassettenrahmen, Kassetten beim Verbinden, Kabel durch die Kassette in der Rackansicht | `backend/werkbank/main.py`, `backend/migrations/versions/0208_kassetten.py`, Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_racks_cassettes.py`, `cassettePanel.test.tsx`, `racks-kassetten.spec.ts` |
| 30.12.2026 | 0.437.0 | Rack-Gerät: Anschlüsse auf dem Foto anklicken | nur Versionsdateien | unabhängiger Prüfer; `tests/test_racks_photos.py`, `portBubble.test.tsx`, `racks.spec.ts` |
| 30.12.2026 | 0.436.0 | Rack-Modelle: Produktfotos zuschneiden und zeichnen, Lage der Anschlüsse auf dem Foto, Steckerform | `backend/migrations/versions/0207_steckerform.py`, Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_migration_0207.py`, `tests/test_racks_photos.py`, `tests/test_racks_supply.py`, `photo.test.ts`, `PhotoField.test.tsx`, `drawFront.test.ts`, `photos.test.tsx`, `racks.spec.ts` |
| 30.12.2026 | 0.435.0 | Rackansicht: Gerät über einen freien Platz suchen und einbauen | nur Versionsdateien | unabhängiger Prüfer; `racks.test.tsx`, `racks.spec.ts` |
| 30.12.2026 | 0.434.0 | Netzplan: Weg der VPN-Tunnel anzeigen und festlegen, Gebäude, kleinere Abschnitte | `backend/migrations/versions/0206_tunnel_wege.py`, Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_topology_tunnels.py`, `topologyPage.test.tsx`, `topology.test.ts` |
| 30.12.2026 | 0.433.0 | Racks: Blase am Anschluss, Gerät mit Anschlüssen beim Verbinden, Kabelnummern je Art | nur Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_racks_cable_numbers.py`, `tests/test_exchange.py`, `portBubble.test.tsx`, `cableNumbers.test.tsx`, `cables.test.tsx`, `racks.spec.ts` |
| 30.12.2026 | 0.432.0 | Topologie: Angaben zu einem Gerät neu aufgebaut | nur Versionsdateien | unabhängiger Prüfer an laufender Instanz; `topology.test.ts`, `topologyPage.test.tsx`, `cableCamera.test.ts`, `topologie.spec.ts` |
| 30.12.2026 | 0.431.0 | Topologie in 3D: Namen ohne Kasten | nur Versionsdateien | unabhängiger Prüfer; `scene/NetStage.test.tsx`, `e2e/tests/topologie.spec.ts` |
| 30.12.2026 | 0.430.0 | Aus NetBox holen: schon übernommene Geräte in der Suche ausblenden | nur Versionsdateien | unabhängiger Prüfer; `tests/test_exchange_netbox_api.py`, `exchange.test.tsx`, `austausch.spec.ts` |
| 29.12.2026 | 0.429.0 | Netzplan: Räume mit Core-Switch nur einmal, größere Abstände | nur Versionsdateien | unabhängiger Prüfer an laufender Instanz; `topology.test.ts` |
| 29.12.2026 | 0.428.0 | Pflegebereiche: hinterlegte Abteilung, eigener Bereich vorausgewählt | `backend/migrations/versions/0205_bereich_abteilung.py`, Versionsdateien | unabhängiger Prüfer; `tests/test_network_subnets.py`, `tests/test_migration_0205.py`, `tests/test_exchange_netbox_api.py`, `ownArea.test.ts` |
| 29.12.2026 | – | DNS-Abfrage beim Nameserver in die Liste der sicherheitskritischen Pfade aufgenommen | `.github/sicherheitskritisch.txt` (drei Einträge dazu) | Prüfschritt der CI mit alter und neuer Liste ausgeführt; kein eigener Prüfer, weil nur Einträge dazukommen und kein Code geändert ist. Die drei Dateien selbst: unabhängiger Prüfer bei 0.420.0, `tests/test_dns_authority.py`, `tests/test_dnswire.py` |
| 29.12.2026 | 0.427.0 | Netzplan: Abstand der Leitungen, breitere Geräte, Verschieben nach „Anordnung ändern“ | nur Versionsdateien | unabhängiger Prüfer an laufender Instanz; `topology.test.ts`, `topologyPage.test.tsx`, `topologie.spec.ts` |
| 29.12.2026 | 0.426.0 | Rack im Fenster beim Einbauen und Umsetzen | nur Versionsdateien | unabhängiger Prüfer; `racks.test.tsx`, `upright.test.tsx`, `racks.spec.ts` |
| 29.12.2026 | 0.425.0 | Topologie: Meldungen von anderen Standorten klären, Kabel zur Firewall eintragen | nur Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_topology_decide.py`, `topologyPage.test.tsx` |
| 29.12.2026 | 0.424.0 | Vorhandene Rack-Geräte aus der Rackansicht einbauen | nur Versionsdateien | unabhängiger Prüfer; `tests/test_racks.py`, `racks.test.tsx`, `racks.spec.ts` |
| 29.12.2026 | 0.423.0 | Topologie, Netzplan: Firewalls und Core-Switches im Raum, Leitungen um fremde Standorte herum | nur Versionsdateien | unabhängiger Prüfer; `topology.test.ts`, `topologySpace.test.ts`, `topologyPage.test.tsx` |
| 29.12.2026 | 0.422.1 | Aus NetBox holen: Platz im Rack für vorhandene Geräte | nur Versionsdateien | unabhängiger Prüfer; `tests/test_exchange_netbox_api.py` |
| 29.12.2026 | 0.422.0 | Topologie in 3D: Gebäude und Abschnitte abgrenzen | nur Versionsdateien | unabhängiger Prüfer; `topologySpace.test.ts`, `scene/NetStage.test.tsx` |
| 29.12.2026 | 0.421.0 | DNS-Zonen: Details eines Eintrags, SPF, DMARC und DKIM zerlegt, Abruf fremder SPF-Einträge über den Server | Versionsdateien | unabhängiger Prüfer; `tests/test_network_spf.py`, `records.test.ts`, `recordText.test.ts`, `ZonePages.test.tsx` |
| 29.12.2026 | 0.420.0 | DNS-Abgleich: TTL vom zuständigen Nameserver, mehrere Einträge entscheiden, Export | nur Versionsdateien | unabhängiger Prüfer; `tests/test_dns_authority.py`, `tests/test_dnswire.py`, `tests/test_network_check.py`, `CheckPage.test.tsx` |
| 29.12.2026 | 0.419.0 | Topologie: HA-Verbund, Ausfall eines Raums | nur Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_topology_ha.py`, `topologyPage.test.tsx` |
| 29.12.2026 | 0.418.0 | Standorte der Firewalls für neue Access Points | `backend/migrations/versions/0204_firewall_standorte.py`, Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_access_point_sites.py`, `accessPointsPage.test.tsx` |
| 29.12.2026 | 0.417.0 | Topologie: VPN-Tunnel zwischen Firewalls, Gegenseite zuordnen | `backend/migrations/versions/0203_vpn_tunnel.py`, Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_topology_tunnels.py`, `topologyPage.test.tsx` |
| 29.12.2026 | 0.416.0 | Gefundene Switches und Firewalls gesammelt als Rack-Geräte anlegen | `backend/werkbank/main.py`, Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_racks_found.py`, `foundDevices.test.tsx` |
| 29.12.2026 | 0.415.0 | Topologie: gemeinsame Anordnung, Punkte klären, Verbindungen als Kabel übernehmen | `backend/werkbank/main.py`, `backend/migrations/versions/0202_netzplan.py`, Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_topology_decide.py`, `tests/test_topology.py`, `topologyPage.test.tsx` |
| 29.12.2026 | 0.414.0 | Liste aller Patchkabel mit Export, Suche nach Kabeln, frühere Spaltennamen beim Import | `backend/werkbank/main.py`, Versionsangaben | unabhängiger Prüfer; `tests/test_racks_cables.py`, `tests/test_search_areas.py`, `tests/test_exchange.py`, `tests/test_navigation.py` |
| 29.12.2026 | 0.413.0 | Aktive und passive Rack-Geräte, Art für mehrere Geräte setzen | `backend/migrations/versions/0201_rack_passiv.py`, Versionsangaben | unabhängiger Prüfer; `tests/test_rack_activity.py`, `tests/test_migration_0201.py` |
| 29.12.2026 | 0.411.0 | Topologie in 3D | nur Versionsdateien | unabhängiger Prüfer; `tests/test_topology.py`, `topologyPage.test.tsx`, `topologySpace.test.ts` |
| 29.12.2026 | 0.410.0 | Topologie: Nachbarn der Switches einlesen, Netzplan und Liste | `backend/werkbank/main.py`, `backend/migrations/env.py`, `backend/migrations/versions/0200_nachbarn.py`, Versionsdateien | unabhängiger Prüfer an laufender Instanz; `tests/test_topology.py`, `tests/test_neighbor_readings.py`, `tests/test_navigation.py`, `topologyPage.test.tsx` |
| 29.12.2026 | 0.409.0 | SSIDs der Access Points und Abgleich der VLANs am Switch-Anschluss | `backend/migrations/versions/0199_access_point_wlan.py`, Versionsangaben | unabhängiger Prüfer; `tests/test_access_point_wlan.py`, `tests/test_migration_0199.py` |
| 29.12.2026 | – | Abhängigkeiten aus fünf Dependabot-PRs (616–620) | `frontend/package.json`, `frontend/package-lock.json`, `e2e/package.json`, `e2e/package-lock.json`, `backend/pyproject.toml`, `backend/uv.lock`, `backend/Dockerfile`, `deploy/docker-compose.yml`, `.github/workflows/ci.yml` (nur Postgres-Digest) | unabhängiger Prüfer: Herkunft, Prüfsummen, Alter, Lizenzen, Änderungen der Laufzeitpakete, Image-Digests; keine Angriffstests, weil kein Anwendungscode geändert ist |
| 28.12.2026 | – | Einlesen der Ticket-Mails in die Liste der sicherheitskritischen Pfade aufgenommen | `.github/sicherheitskritisch.txt` (zwei Einträge dazu) | Prüfschritt der CI mit alter und neuer Liste ausgeführt; kein eigener Prüfer, weil nur Einträge dazukommen und kein Code geändert ist. Die beiden Dateien selbst: unabhängiger Prüfer bei 0.396.2, `tests/test_tickets_mail_intake.py` |
| 29.12.2026 | 0.408.0 | Aus NetBox holen: DNS-Zonen, zuständige Abteilung beim Import | nur Versionsdateien | unabhängiger Prüfer; `tests/test_exchange_netbox_api.py`, `tests/test_exchange.py`, `tests/test_network.py` |
| 29.12.2026 | 0.406.0 | Übersicht der VLANs mit offenen Abweichungen | `frontend/package.json`, `frontend/package-lock.json`, `e2e/package.json`, `e2e/package-lock.json`, `backend/pyproject.toml`, `backend/uv.lock` (jeweils nur die Versionsnummer) | unabhängiger Prüfer; `tests/test_vlan_check.py`, `tests/test_rack_port_vlans.py`, `tests/test_network_vlans.py` |
| 29.12.2026 | 0.405.0 | Stellen: neue Liste und Seite, Filter, Export | nur Versionsdateien | unabhängiger Prüfer; `tests/test_inventory_position_usage.py`, `tests/test_inventory_staff.py` |
| 29.12.2026 | 0.404.0 | Arbeitsplätze: neue Liste und Seite, Geräte zuordnen, Tickets am Arbeitsplatz | nur Versionsdateien | unabhängiger Prüfer; `tests/test_inventory_workplace_usage.py`, `tests/test_tickets_inventory.py` |
| 29.12.2026 | 0.403.0 | Hardware: neue Liste und Geräteseite, direkt zuordnen | nur Versionsdateien | unabhängiger Prüfer; `tests/test_inventory_hardware_usage.py`, `tests/test_inventory.py` |
| 29.12.2026 | 0.402.0 | Seite der Rack-Geräte mit Reitern und neuem Verlauf | nur Versionsdateien | unabhängiger Prüfer; `frontend/src/modules/racks/deviceHistory.test.tsx`, `racks.test.tsx`, `portVlans.test.tsx` |
| 29.12.2026 | 0.401.0 | Farbe je VLAN, Abweichungen auf der Seite des Switches | `backend/migrations/versions/0198_vlan_farbe.py`, Versionsdateien | unabhängiger Prüfer; `tests/test_network_vlans.py`, `tests/test_vlan_check.py`, `tests/test_migration_0198.py` |
| 28.12.2026 | 0.399.1 | Content Security Policy an die Empfehlung von ASVS 5.0 angeglichen | `backend/werkbank/security.py`, Versionsangaben | unabhängiger Prüfer mit gebautem Frontend; `tests/test_devices_api.py` |
| 28.12.2026 | 0.399.0 | Listen IP-Adressen, DNS-Zonen und Öffentliche IPs neu gestaltet, Suche nach DNS-Einträgen | `frontend/package.json`, `frontend/package-lock.json`, `e2e/package.json`, `e2e/package-lock.json`, `backend/pyproject.toml`, `backend/uv.lock` (jeweils nur die Versionsnummer) | unabhängiger Prüfer; `tests/test_network.py`, `tests/test_network_subnets.py`, `tests/test_routes_anonymous.py` |
| 28.12.2026 | 0.398.0 | Vorhandene Stellen und Arbeitsplätze auf ein neues Präfix umstellen | `backend/migrations/versions/0197_fruehere_nummern.py`, Versionsangaben | unabhängiger Prüfer; `tests/test_inventory_renumber.py` |
| 28.12.2026 | – | Nachweis im Repository gekürzt, Arbeitsregeln dazu angepasst | `CLAUDE.md`, `.github/sicherheitskritisch.txt` (nur Kommentar), `.github/pull_request_template.md` | unabhängiger Prüfer; Prüfschritt in der CI unverändert (`tests/test_critical_paths.py`) |

> Die Prüfungen ersetzen keinen externen Penetrationstest.
