# Berechtigungen bei anderen Systemen

> **Schutzbedarf: hoch.** Die Werkbank hält Anwendungsberechtigungen in Microsoft Graph und Zugänge zu Monitoring-, Netz- und Geräteverwaltungssystemen. Deshalb steht hier jede Berechtigung mit Zweck und Begründung, warum keine kleinere reicht.
> **Abgleich:** einmal je Halbjahr gegen die tatsächlich vergebenen Rechte (Entra › App-Registrierungen › API-Berechtigungen, Exchange-Rollenzuweisungen, Profile in den Fremdsystemen). Überzählige Rechte entziehen und das Datum unten eintragen.
> **Bei jeder neuen Anbindung** diese Datei im selben Pull Request ergänzen (Pflicht laut `CLAUDE.md`).

Grundsätze:

- Je Anbindung ein eigener Zugang, nie ein Zugang „für alles“.
- Wo möglich Zertifikat statt Geheimnis (Entra-Apps), sonst Geheimnis verschlüsselt gespeichert (`settings_key`) und nie ausgegeben.
- Nur lesende Rechte, wenn nur gelesen wird. Schreibende Rechte nur delegiert (im Namen einer angemeldeten Person) oder eng begrenzt.
- Ob eine freiwillige Anbindung eingeschaltet ist, steht in der Verwaltung unter „Verbindungen“ bzw. „Startklar“.

## Microsoft Entra ID und Graph

Einrichtung Schritt für Schritt: [`entra-setup.md`](entra-setup.md). Dort stehen zu jeder Berechtigung auch die Grenzen, die Microsoft vorgibt.

| App-Registrierung | Berechtigung | Art | Wofür | Stelle im Code | Warum keine kleinere |
|---|---|---|---|---|---|
| Werkbank (Anmeldung) | `openid`, `profile`, `User.Read` | delegiert | Anmeldung, eigenes Profilbild | `core/auth.py`, `core/avatar.py` | Mindestumfang für OIDC |
| Werkbank (Anmeldung) | `DeviceManagementServiceConfig.ReadWrite.All` | delegiert, nur mit Admin-Konto | Gerätezuordnung: Gerät importieren | `modules/devices/graph.py` | Import geht nur mit Schreibrecht; delegiert, damit nur eine angemeldete Person mit Intune-Rolle schreibt |
| Werkbank (Anmeldung) | `DeviceManagementConfiguration.Read.All`, `DeviceManagementManagedDevices.Read.All` | delegiert | Gerätezuordnung: Richtlinien und Registrierung lesen | `modules/devices/graph.py` | nur lesend |
| Werkbank Collector | `ConfigurationMonitoring.ReadWrite.All` | Anwendung | Snapshots bei UTCM anstoßen und entfernen | `modules/m365_config/` | Lesen allein erlaubt keine Snapshots; das Schreibrecht betrifft nur die Snapshot-Aufträge |
| Werkbank Collector | `AuditLog.Read.All` | Anwendung | „Geändert von“ | `modules/m365_config/` | nur lesend |
| Werkbank Collector | `ServiceMessage.Read.All`, `ServiceHealth.Read.All` | Anwendung | Evergreen, Dienststatus | `modules/evergreen/`, `modules/tenant/` | nur lesend |
| Werkbank Collector | `SecurityEvents.Read.All` (freiwillig) | Anwendung | Secure-Score-Empfehlungen | `modules/tenant/` | nur lesend |
| Werkbank Collector | `Organization.Read.All`, `User.Read.All` (freiwillig) | Anwendung | Lizenzen, Benutzerzahlen, Personensuche im IT-Bestand | `modules/tenant/`, `modules/inventory/`, `core/people.py` | Microsoft bietet keine engere Berechtigung für Zahlen oder die Suche |
| Werkbank Collector | `Application.Read.All` (freiwillig) | Anwendung | Ablauf von Zertifikaten und Secrets, Prüfung der Rechte | `modules/tenant/` | nur lesend |
| Werkbank Collector | `GroupMember.Read.All`, `Group.Read.All` (freiwillig) | Anwendung | Rollen je Ticket-Bereich, Lizenzgruppen, Teams und ihre Besitzer in den Zuständigkeiten | `modules/tickets/access.py`, `modules/licensing/`, `modules/responsibilities/teams.py` | nur lesend |
| Werkbank Collector | `SharePointTenantSettings.Read.All`, `Reports.Read.All` (freiwillig) | Anwendung | SharePoint-Einstellungen, Nutzung (nur Summen) | `modules/m365_config/`, `modules/tenant/` | nur lesend; Microsoft bietet für Summen keine engere Berechtigung |
| Werkbank Collector | `DeviceManagementServiceConfig.Read.All`, `DeviceManagementManagedDevices.Read.All` (freiwillig) | Anwendung | Status der Gerätezuordnung im Hintergrund | `modules/devices/jobs.py` | nur lesend |
| Werkbank Tickets | Exchange-Rollen `Application Mail.ReadWrite`, `Application Mail.Send` | Anwendung, auf eine Postfachgruppe begrenzt | Ticket-Postfächer abrufen, sortieren, antworten | `modules/tickets/mailbox.py`, `outbound.py` | Verschieben und Löschen nach Frist brauchen Schreibrecht; Begrenzung über einen Management Scope auf die Ticket-Postfächer |
| UTCM (Dienstprinzipal von Microsoft) | Leserechte je Typ (siehe `entra-setup.md`, 4.2 bis 4.6) | Anwendung | Konfigurationsabruf durch Microsoft | – | nur lesend; Rechte gehören dem Dienst von Microsoft, nicht der Werkbank |

## Weitere Systeme

| System | Zugang | Rechte | Wofür | Stelle im Code | Warum keine kleinere |
|---|---|---|---|---|---|
| Zabbix | API-Token eines eigenen Benutzers | Benutzerrolle nur mit Lesezugriff auf die nötigen Hostgruppen; die Werkbank ruft nur lesende Methoden auf und warnt bei Rollen mit Schreibrechten; für VLANs und Nachbarn der Switches (freiwillig) zusätzlich `item.get`, gelesen werden nur die Schlüssel `werkbank.vlans` und `werkbank.nachbarn` | IT-Monitoring | `modules/monitoring/zabbix/` | nur lesend |
| FortiGate | je Gerät eigener REST-API-Benutzer mit Trusted Hosts | Nur-Lese-Profil, nur `GET` unter `/api/v2/`; für Access Points und (seit 0.394) die VLANs verwalteter FortiSwitches zusätzlich Lesen für WLAN und Switch-Controller (`set wifi read` im `accprofile`) | Policies, Objekte, Änderungen, Access Points (Name, Modell, Seriennummer, Firmware, Status; seit 0.409 SSIDs mit VLANs und Zeitplan, Neustart, Leitung, Funkkanäle, gemeldeter Switch-Anschluss; nur benannte Felder, keine WLAN-Schlüssel), verwaltete Switches (Name, Seriennummer, VLANs und Nachbar-Switch je Anschluss) | `modules/monitoring/fortigate/` | nur lesend |
| FortiAnalyzer (freiwillig) | REST-API-Admin, JSON-API „Read-Write“ | eigenes Profil: Log View „Read-Write“, Device Manager „Read-Only“, sonst „None“ | Wer hat eine Änderung an der FortiGate gemacht | `modules/monitoring/fortigate/` | Die Log-Suche legt eine Suchaufgabe an; mit „Read“ lehnt der FortiAnalyzer ab |
| NetBird | Token eines Dienstkontos | nur `GET` auf die Management-API | Peers, Netze, Richtlinien, Ereignisse | `modules/monitoring/netbird/` | Dienstkonto mit Leserolle |
| NetBox | API-Token | Token ohne „Write enabled“ anlegen; die Werkbank liest nur. Rechte des Benutzers: „view“ für Zonen, Einträge und Views (NetBox DNS), für „Aus NetBox holen“ dazu für Standorte, Racks, Geräte, Gerätetypen, Schnittstellen, Front- und Rückanschlüsse, Strom-, Steckdosen-, Konsolen- und Konsolenserver-Anschlüsse und Kabel (DCIM), freiwillig für IP-Adressen (IPAM, seit 0.339), für Prefixe (IPAM) und Tenants (seit 0.384; ohne Prefixe keine Netze, ohne Tenants kein Filter), für VLANs und VLAN-Gruppen (IPAM, seit 0.387; ohne VLANs kommen nur Nummer und Name vom Netz, ohne VLAN-Gruppen fehlen Standorte, die nur an der Gruppe stehen; seit 0.392 auch für die VLANs an den Schnittstellen, ohne weitere Rechte) und für die Vorlagen der Gerätetypen (seit 0.343.1: interface, front port, power port, power outlet, console port und console server port template), ohne sie kommen Modelle ohne Anschlüsse | einmalige Übernahme der DNS-Zonen (seit 0.302, seit 0.408 unter „Import und Export“ durch alle, die DNS-Zonen pflegen) sowie von Racks, Geräten, Anschlüssen und Kabeln (seit 0.338) und deren IP-Adressen (seit 0.339) sowie von Netzen mit IP-Adressen (seit 0.384) und VLANs (seit 0.387) in den IT-Bestand, nur auf Knopfdruck; danach Verbindung entfernen | `modules/monitoring/admin.py`, `modules/exchange/netbox_client.py` | nur lesend |
| Interne DNS-Server (z. B. Domänencontroller, freiwillig) | kein Konto; DNS-Abfragen ohne Anmeldung | nur lesende DNS-Abfragen (UDP und TCP Port 53) auf die eingetragenen Adressen; in der Firewall bzw. im VPN nur diesen Port vom Werkbank-Host zu den Servern freigeben | DNS-Abgleich der internen Zonen (seit 0.303) | `modules/network/internal_dns.py` | keine Rechte am Verzeichnis nötig |
| Zuständige Nameserver der öffentlichen Zonen (freiwillig) | kein Konto; DNS-Abfragen ohne Anmeldung | nur lesende DNS-Abfragen (UDP und TCP Port 53) vom Werkbank-Host ins Internet; nur an öffentliche Adressen | genaue TTL im DNS-Abgleich (seit 0.420); ohne Freigabe nur geschätzt | `modules/monitoring/dns_authority.py` | gefragt werden nur Namen und Typen der geprüften öffentlichen Zonen |
| NinjaOne | OAuth 2.0 Client Credentials | Scope `monitoring` | Abgleich der Arbeitsplatzrechner | `modules/inventory/ninja.py` | kleinster Scope, der Geräte liest |
| Lenovo Support-API (`supportapi.lenovo.com`) | Client-ID von Lenovo im Header `ClientID`, verschlüsselt gespeichert (`settings_key`) | Rolle `WebAPI.Warranty`; die Werkbank ruft nur `POST /v2.5/warranty` und, für Geräte ohne Maschinentyp-Modell, `GET /v2.5/Product?Serial=…` auf (nur lesend; laut Doku Rolle `WebAPI.Content`, Lenovo nennt die Rollen der Client-ID nicht) | Garantie und Maschinentyp-Modell der Lenovo-Geräte im IT-Bestand | `modules/inventory/lenovo.py`, `lenovo_sync.py` | Lenovo vergibt Rollen je Bereich; Garantie ist der kleinste, der Garantiedaten liefert. Weitere Rollen der Client-ID (z. B. Inhalte, Teile) werden nicht genutzt |
| SMTP-Server | Konto für den Versand | Senden | Benachrichtigungen per Mail | `core/mail.py` | eigenes Konto nur für den Versand |
| Power-Automate-Workflow (Teams) | Adresse des Workflows | Aufruf des Workflows | Benachrichtigungen in Teams | `core/notify_channels.py` | Adresse wie ein Geheimnis behandelt (verschlüsselt) |
| KI-Anbieter (freiwillig, Vorgabe aus) | API-Schlüssel | Abruf von Texten | Beschreibungen von Einstellungen, Vorschläge | `core/ai.py` | übergibt keine Werte, keine Personen- oder Firmennamen |

## Abgleich

| Datum | Ergebnis | Entzogen |
|---|---|---|
| – | noch nicht durchgeführt | – |
