# Module im Überblick

Wegweiser durch den Code: was jedes Modul tut, welche Dateien man zuerst liest und auf welche anderen Module es zugreift. Fachliche Regeln stehen in [`spec.md`](spec.md), Gründe für technische Entscheidungen in [`entscheidungen.md`](entscheidungen.md).

## So ist der Code aufgeteilt

- **Backend** (`backend/werkbank`): `main.py` setzt die Anwendung zusammen und bindet die Schnittstellen aller Module ein. `core/` enthält, was alle nutzen: Anmeldung, Rechte, Audit-Log, Suche, Aufgaben, Benachrichtigungen, Excel, Dateien annehmen (`uploads.py`) und Bilder senden (`blobs.py`). Je Fachbereich gibt es einen Ordner in `modules/`.
- **Worker** (`backend/werkbank/worker`): gleicher Code in einem eigenen Container. Er führt regelmäßige Abrufe und lange Aufträge aus; `worker/tasks.py` listet alle Auftragsarten.
- **Frontend** (`frontend/src`): `modules/` ist wie im Backend nach Fachbereich aufgeteilt (`m365` gehört zu `m365_config`; `people` und `feedback` haben ihre Seiten in `pages/`), `components/` enthält die gemeinsamen Bausteine, `pages/` die Seiten ohne eigenes Modul, `tools/` die IT-Tools.
- **Tests:** meist `backend/tests/test_<modul>*.py`, im Frontend neben der Datei (`*.test.tsx`), E2E in `e2e/tests`.

## Wiederkehrende Dateinamen im Backend

| Datei | Inhalt |
|---|---|
| `models.py` | Tabellen; ein guter Einstieg, um ein Modul zu verstehen |
| `api.py`, `*_api.py` | Schnittstellen für die Oberfläche, mit Prüfung der Rechte |
| `service.py` | Gemeinsame Abläufe ohne HTTP, für API, Worker oder andere Module |
| `access.py` | Wer was sehen und ändern darf. Anders benannt: `network/areas.py`, `racks/common.py`, `responsibilities/service.py`, `m365_config/permissions.py`, `areas*.py` in `monitoring` |
| `bulk_api.py` | Mehrfachbearbeitung mit Vorschau |
| `sync.py`, `jobs.py` | Abgleich mit anderen Systemen und Aufträge für den Worker |
| `search.py`, `tasks.py`, `notifications.py` | Was das Modul zur Suche (geprüft von `tests/test_search_coverage.py`), zu „Meine Aufgaben“ und zur Glocke beiträgt |

Nicht jedes Modul hat alle Dateien. In größeren Modulen heißen Schnittstellen auch nach ihrem Thema, z. B. `inventory/staff.py` oder `network/ips.py`.

## Module

„Greift zu auf“ nennt die Module, aus denen das Modul Code einbindet (Stand 0.456.0).

| Modul | Aufgabe | Zuerst lesen | Greift zu auf |
|---|---|---|---|
| `budget` | IT-Budget: Konten, Budgetposten, Verträge, Rechnungen, Jahresplanung und Statistik. | `plan.py`, `contracts.py`, `planning.py`, `api.py` | `projects`, `software` |
| `devices` | Gerätezuordnung: neue Windows-Geräte erfassen und bei Microsoft importieren. | `service.py`, `graph.py`, `api.py` | `inventory`, `m365_config` |
| `doku` | Dokumentation: Seiten in Arbeitsbereichen, gleichzeitiges Bearbeiten, Verweise auf andere Bereiche. | `access.py`, `service.py`, `content.py`, `collab.py`, `yupdate.py`, `refs.py`, `search.py`, `images_api.py`, `image_store.py`, `export_api.py`, `export/` | `budget`, `inventory`, `monitoring`, `network`, `projects`, `racks`, `responsibilities`, `software`, `tickets` |
| `evergreen` | Neuerungen der eingesetzten Software einlesen, bewerten und abschließen. | `message_center.py`, `rules.py`, `service.py` | `inventory`, `m365_config` |
| `exchange` | Import und Export der Listen aus Netz und Racks als CSV, auch aus NetBox; schreibt nur über die Funktionen der beiden Module. | `importer.py`, `tables.py`, `netz.py`, `racks.py`, `cabling.py`, `csvfile.py`, `netbox.py` (übersetzen), `stacks.py` (Stacks aus NetBox), `templates.py` (Anschlüsse der Modelle), `netbox_client.py`, `netbox_fetch.py`, `netbox_nets.py` (Netze und IP-Adressen), `netbox_vlans.py` (VLANs), `netbox_dns.py`, `dns_match.py` (DNS-Zonen), `netbox_api.py` (aus der Schnittstelle holen) | `monitoring`, `network`, `racks` |
| `feedback` | Rückmeldungen (Fehler und Ideen) aus der Werkbank. | `api.py` | – |
| `inventory` | IT-Bestand: Hardware, Stellen, Arbeitsplätze, Standorte, Verleih, Ausgabe, Eintritte, Austritte und Vorgänge; Abgleich mit NinjaOne. | `models.py`, `api.py`, `staff.py`, `locations.py`, `sync.py`, `cases.py`, `hardware_usage.py` (bei wem, frei, zu klären), `workplace_usage.py` (Ausstattung je Arbeitsplatz), `position_usage.py` (Arbeitsplatz, Geräte und offene Punkte je Stelle), `department_page.py` (Abteilungen: was sie nutzen, wofür sie zuständig sind), `overview.py`, `overview_parts.py` und `overview_planning.py` (Statistik: Überblick und Planung), `age.py` (Alter, Nutzungsdauer) | `doku`, `licensing`, `m365_config`, `network`, `racks`, `responsibilities`, `software`, `tickets`, `tools` |
| `licensing` | Lizenzverwaltung: Lizenzen je Stelle planen und mit den Gruppen in Entra vergleichen (nur lesend). | `models.py`, `deviations.py`, `accounts.py`, `sync.py` | `budget`, `inventory`, `m365_config`, `software`, `tenant` |
| `m365_config` | Einstellungen des Microsoft-365-Tenants abrufen, Änderungen erkennen, mit Soll-Werten vergleichen. | `collector.py`, `normalize.py`, `versioning.py` | – |
| `monitoring` | IT-Monitoring. Eigene Ordner für `fortigate`, `netbird` und `zabbix`; direkt im Modul liegt der DNS-Abgleich. FortiGate-Regelwerk: `fortigate/rulebook.py` (Vorgaben), `rulecheck.py` (prüfen), `rulestate.py` (Stand je Policy), `rules_api.py`, `rules_admin.py`. | `dns_check.py`, `compare.py`, `dns_authority.py` (TTL vom zuständigen Nameserver), `zabbix/visible.py` (welche Hosts andere Module nennen dürfen) | `budget`, `exchange`, `inventory`, `network`, `racks`, `tools` |
| `network` | Netz im IT-Bestand: DNS-Zonen, öffentliche IP-Adressen, interne und übergeordnete Netze, VLANs und die Bereiche, die regeln, wer was pflegt. | `models.py`, `api.py`, `ips.py`, `subnets.py`, `parents.py` (Gliederung, freie Bereiche), `parent_api.py`, `spf.py` (fremde SPF-Einträge holen), `vlans.py` (Regeln für Nummern), `vlan_api.py`, `sites.py` (Standorte mit Farbe und Kurzname), `check_api.py` (DNS-Abgleich: ansehen und entscheiden), `internal_dns.py`, `device_links.py` (Adressen am Rack-Gerät), `behind.py` (Gerät hinter Adresse oder DNS-Eintrag), `used_hosts.py` (Gerät zu einer genutzten Adresse finden), `used_api.py` (gesammelt übernehmen), `responsible.py`, `areas.py`, `search.py` | `budget`, `inventory`, `monitoring`, `racks`, `responsibilities`, `software`, `tools` |
| `people` | Profilseite einer Person. | `api.py` | `inventory` |
| `projects` | IT-Projekte: Projekte mit Budget, Team, Zeitplan, Jour Fixe und Aufgaben. | `access.py`, `api.py`, `schedule_api.py` | `budget`, `inventory` |
| `racks` | Racks, Geräte darin, Anschlüsse, Kabel und feste Leitungen. | `models.py`, `common.py`, `racks.py`, `plans.py` (Standorte zum Lesen ohne Bestand, auch für „Standorte: Lesen“), `devices.py`, `addresses.py`, `model_merge.py`, `model_names.py` (Modelle zusammenlegen, frühere Namen), `photos.py` (Fotos je Modell), `photo_layout.py` (Anschlüsse auf dem Foto), `stacks.py` (Switch-Stacks), `cable_numbers.py` (Kabelnummern je Art), `cassettes.py` (Kassettenrahmen und ihre Seite), `cassette_link.py` (welches Kabel aus welcher Kassette kommt), `roles.py` (Rolle mit Farbe aus den Stammdaten), `activity.py` (aktiv oder passiv, Kupfer oder LWL am Patchfeld), `kind_change.py` (Art ändern, einzeln und für mehrere), `cables.py`, `cable_list.py` (Seite „Kabel“: alle Patchkabel und Verbindungen, Export), `connections.py` (Verbindungen von Ende zu Ende), `cable_view.py` (Kabel eines Raums), `room_lines.py` (Leitung vom Gerät ohne Rack zum Patchfeld), `room_names.py` (was von einem Büro zu sehen ist), `floor_devices.py` (Geräte aus Bestand und Racks auf dem Grundriss), `supply.py` (Stromweg bis zur USV), `port_use.py` (freie Anschlüsse je Switch), `port_vlans.py` und `port_vlans_api.py` (VLANs an Anschlüssen), `vlan_readings.py` (Gelesenes speichern), `vlan_match.py` (Anschlüsse zuordnen), `vlan_links.py` (Switch und Quelle), `vlan_compare.py`, `vlan_check_api.py`, `vlan_sync.py` (Abgleich, Hinweise), `vlan_uplink.py` (wohin VLAN 1 über den Uplink führt), `way_ends.py` (was am anderen Ende steckt), `vlan_commands.py` und `vlan_commands_api.py` (Befehle zum Umstellen von VLAN 1), `vlan_auto.py` und `vlan_auto_api.py` (Gelesenes von selbst am Anschluss, Umstellen, Festhalten), `neighbor_models.py` und `neighbor_readings.py` (gemeldete Nachbarn), `topology.py`, `topology_graph.py`, `topology_api.py` (Netzplan), `topology_decide.py` (klären, anordnen), `tunnels.py` (VPN-Tunnel), `exits.py` (Leitungen ins Internet), `clusters.py` (HA-Verbund), `bundles.py` (zu welchem Stack oder Cluster ein Gerät gehört), `found_devices.py` und `found_devices_api.py` (Geräte aus dem IT-Monitoring gesammelt anlegen), `runs.py` (feste Leitungen), `run_tests.py` und `run_tests_api.py` (Prüfprotokolle), `report.py`, `report_read.py` und `report_read_child.py` (Messwerte aus dem PDF), `fiber.py` (Fasertyp), `reach.py` (was eine LWL-Leitung schafft, Grenzwerte), `search.py`, `plan_models.py` und `access_points.py` (Access Points auf dem Grundriss, dazu `access_point_view.py`, `access_point_list.py`, `access_point_links.py`, `access_point_sync.py`, SSIDs und VLANs am Anschluss: `access_point_wlan.py`, `access_point_wlan_api.py`, Standorte der Firewalls: `access_point_sites.py`, `access_point_sites_api.py`) | `inventory`, `network`, `monitoring` |
| `responsibilities` | Zuständigkeiten: wer für Software, Laufwerke und Teams in welcher Rolle zuständig ist. | `models.py`, `service.py`, `api.py`, `positions.py` (Stelle suchen, zeigen, verschieben; auch für Konten und Einstellungen) | `budget`, `inventory`, `licensing`, `m365_config`, `projects`, `software`, `tickets` |
| `software` | Software im IT-Bestand: Pakete, Kontingente, Nutzerlisten und Abgleich mit Entra. | `models.py`, `api.py`, `counting.py`, `reconcile.py` | `budget`, `doku`, `inventory`, `licensing`, `projects`, `responsibilities`, `tenant`, `tickets` |
| `tenant` | Lizenzen, Benutzerzahlen, Nutzung und Dienststatus des Tenants. | `inventory.py`, `usage.py`, `health.py` | `m365_config` |
| `tickets` | Ticketsystem mit Postfach je Bereich, Fristen und Mails an Melder. | `access.py`, `service.py`, `inbound.py`, `mailparse.py`, `mailread.py`, `outbound.py`, `sla.py` | `inventory`, `m365_config`, `responsibilities`, `software` |
| `tools` | IT-Tools: Abfragen ins Internet und gespeicherte Listen; gerechnet wird sonst im Browser. | `net.py`, `api.py` | `inventory` |

Einige Module greifen gegenseitig aufeinander zu, zum Beispiel `inventory` und `licensing` (gemeinsamer Stellenplan) oder `network` und `monitoring` (DNS-Abgleich). Solche Zugriffe stehen teils erst innerhalb einer Funktion, damit sich die Module beim Laden nicht gegenseitig blockieren.

## Neues Modul

Ordner in `backend/werkbank/modules` und `frontend/src/modules` anlegen, die Schnittstelle in `main.py` einbinden, die Tabellen in `backend/migrations/env.py` eintragen und die Tabelle oben ergänzen. `main.py` und `migrations/` sind sicherheitskritische Pfade (`.github/sicherheitskritisch.txt`).
