# Einrichtung in Microsoft Entra ID

Diese Anleitung beschreibt, was im Entra Admin Center (https://entra.microsoft.com) angelegt wird.
Alle Beispiele verwenden `werkbank.example.com`. Ersetze das durch die öffentliche Adresse deiner Werkbank.

Microsoft ordnet das Menü des Entra Admin Centers gelegentlich neu. Stimmt ein Pfad wie „Identität → Anwendungen“ nicht mehr, führt die Suche oben im Portal (z. B. „App-Registrierungen“, „Bedingter Zugriff“) zum selben Ziel.

> **Nichts davon gehört ins Repository.** Tenant-ID, Client-ID und öffentliche Adresse kommen in die Umgebungsvariablen des Projekts (`.env` bzw. Verwaltungswerkzeug), Zertifikate und Secrets in den Secrets-Ordner auf dem Server (`WERKBANK_SECRETS_DIR`, z. B. `/opt/werkbank/secrets`, siehe [`deploy/README.md`](../deploy/README.md)). Secrets nie in Chats, Issues oder Commits einfügen.

## Überblick

| App-Registrierung | Zweck | Wann |
|---|---|---|
| **Werkbank** | Anmeldung der Benutzer, Rollen | immer |
| **Werkbank (Entwicklung)** | Anmeldung bei lokaler Entwicklung über `localhost` | optional |
| **Werkbank Collector** | Lesender Zugriff auf die Tenant-Konfiguration ohne Benutzer | für alles aus Microsoft 365 und die Personensuche |
| **Werkbank Tickets** | Postfächer der Ticket-Bereiche | freiwillig, siehe 4b |

Voraussetzung: **Entra ID P1** für alle Werkbank-Nutzer. Das wird für Conditional Access und für die Rollenzuweisung über Gruppen benötigt.

---

## 1. App-Registrierung „Werkbank“ (Anmeldung)

### 1.1 Anlegen

Entra Admin Center → **Identität → Anwendungen → App-Registrierungen → Neue Registrierung**

| Feld | Wert |
|---|---|
| Name | `Werkbank` |
| Unterstützte Kontotypen | **Nur Konten in diesem Organisationsverzeichnis** (ein Mandant) |
| Umleitungs-URI | Plattform **Web**, `https://werkbank.example.com/auth/callback` |

→ **Registrieren**

Von der Übersichtsseite notieren (für die Umgebungsvariablen):

- **Anwendungs-ID (Client)** → `ENTRA_CLIENT_ID`
- **Verzeichnis-ID (Mandant)** → `ENTRA_TENANT_ID`

### 1.2 Authentifizierung

App-Registrierung → **Authentifizierung**

| Einstellung | Wert |
|---|---|
| URL für Front-Channel-Abmeldung | leer lassen (derzeit ohne Wirkung: Das Sitzungs-Cookie der Werkbank wird bei eingebetteten Aufrufen aus Sicherheitsgründen nicht mitgesendet. Die Sitzung endet über „Abmelden“ oder nach 30 Minuten Leerlauf) |
| Implizite Genehmigung (Zugriffstoken, ID-Token) | **beide aus** (die Werkbank nutzt den Authorization Code Flow mit PKCE) |
| Öffentliche Clientflows zulassen | **Nein** |

### 1.3 Zertifikat oder geheimer Clientschlüssel

Die Werkbank meldet sich als vertraulicher Client an. Beim Server (Backend-for-Frontend) bleiben alle Tokens, der Browser sieht nur ein Session-Cookie.

**Empfohlen: Zertifikat** (läuft nicht so schnell ab und ist schwerer zu missbrauchen als ein Secret):

```bash
# auf dem Server, im Secrets-Ordner (z. B. /opt/werkbank/secrets)
sudo openssl req -x509 -newkey rsa:3072 -sha256 -days 730 -nodes \
  -keyout entra_client_key.pem -out entra_client_cert.pem \
  -subj "/CN=Werkbank Login"
sudo chmod 444 entra_client_key.pem entra_client_cert.pem
```

→ App-Registrierung → **Zertifikate & Geheimnisse → Zertifikate → Zertifikat hochladen** → `entra_client_cert.pem`.
Der private Schlüssel (`entra_client_key.pem`) verlässt den Server nicht.

**Alternative: Geheimer Clientschlüssel** (einfacher, aber höchstens 24 Monate gültig):
→ **Neuer geheimer Clientschlüssel**, Ablauf 12 Monate, den **Wert** sofort im Secrets-Ordner als `entra_client_secret` speichern. Er wird nur einmal angezeigt. Die mitgelieferte `docker-compose.yml` bindet nur das Zertifikat ein; für diese Variante muss dort das Secret `entra_client_secret` statt der beiden Zertifikatsdateien eingetragen werden.

Ablaufdatum in den Kalender eintragen. Später überwacht die Werkbank das selbst (Verwaltung → Konnektoren).

### 1.4 Tokenkonfiguration

App-Registrierung → **Tokenkonfiguration → Optionalen Anspruch hinzufügen** → Tokentyp **ID**:

- `email`
- `preferred_username`
- `auth_time` (empfohlen): Zeitpunkt der letzten echten Anmeldung. Damit erkennt die Werkbank bei der erneuten Anmeldung für die Verwaltung (Step-up), ob wirklich neu angemeldet wurde. Ohne diesen Anspruch zählt der Zeitpunkt der Rückkehr von Entra.

Gruppenansprüche sind **nicht** nötig. Die Werkbank fragt die beiden Gruppen aus 1.8 bei der Anmeldung über Graph ab; der Gruppen-Anspruch im Token wäre ab 200 Gruppen unvollständig.

### 1.5 API-Berechtigungen

App-Registrierung → **API-Berechtigungen**

Microsoft Graph, **delegiert**:

- `openid`
- `profile`
- `email`

- `User.Read` – nötig, sobald die Gruppen aus 1.8 eingetragen sind, und für das **Profilbild** (`ENTRA_PROFILE_PHOTO=true`). Die Werkbank fragt damit bei der Anmeldung im Namen der Person nur zwei Dinge ab: ob sie in der Admin- bzw. Zugangs-Gruppe ist (`POST /me/checkMemberGroups`, auch verschachtelt) und ggf. ihr eigenes Bild (`/me/photos/120x120`).

Ohne Gruppen und ohne Profilbild kann `User.Read` entfernt werden; die Werkbank ruft Graph dann nicht im Namen des Benutzers auf.
→ **Administratorzustimmung für <Mandant> erteilen**

**Reihenfolge beim Einschalten des Profilbilds:** erst `User.Read` eintragen und die Administratorzustimmung erteilen, danach `ENTRA_PROFILE_PHOTO=true` setzen und die Werkbank neu starten. Fehlt die Zustimmung, schlägt die Anmeldung fehl.

### 1.6 App-Rollen (nur noch für die Umstellung)

Seit Version 0.121.0 vergibt die Werkbank die Rechte selbst (Verwaltung › Berechtigungen, siehe 1.8). Die App-Rollen braucht es nur noch für den Übergang:

- Bei der **ersten Anmeldung nach der Umstellung** übernimmt die Werkbank die App-Rollen der Person **einmal** als Stufen je Bereich (z. B. `Budget.Manager` → IT-Budget „Verwalten“, `Tenant.Reader` → M365-Einstellungen „Lesen“). Danach zählen App-Rollen nicht mehr. Hat ein Admin für die Person schon vorher Rechte gespeichert, wird nichts übernommen.
- `Werkbank.Admin` wird nicht übernommen; in die Verwaltung kommt nur die Admin-Gruppe.
- Solange `ENTRA_ADMIN_GROUP_ID` und `ENTRA_ACCESS_GROUP_ID` leer sind, entscheiden die App-Rollen weiter, wer sich anmelden darf (mindestens eine Rolle) und wer in die Verwaltung darf (`Werkbank.Admin`).

Wenn alle einmal angemeldet waren und die Gruppen eingetragen sind, können die App-Rollen und ihre Zuweisungen in Entra entfernt werden. Für eine neue Einrichtung sind sie nicht nötig. Die bisherigen Rollen:

| Anzeigename | Wert | Beschreibung |
|---|---|---|
| Werkbank Admin | `Werkbank.Admin` | Verwaltung der Werkbank: Module, Konnektoren, Regeln, Audit-Log |
| Konfiguration Leser | `Config.Reader` | M365-Konfiguration ansehen und exportieren |
| Konfiguration Prüfer | `Config.Reviewer` | Änderungen bewerten, Beschreibungen und Soll-Werte pflegen |
| Evergreen Leser | `Evergreen.Reader` | Evergreen-Einträge mit Bewertung und Notizen ansehen |
| Evergreen Bearbeiter | `Evergreen.Editor` | Evergreen-Einträge anlegen, bewerten, Notizen anfügen, abschließen und wieder öffnen |
| IT-Tools Nutzer | `Tools.User` | Bereich IT-Tools öffnen (Rechner, Generatoren, Konverter) |
| Tenant Leser | `Tenant.Reader` | Lizenzen und Benutzerzahlen des Tenants mit Verlauf ansehen |
| Lizenz-Verwalter | `Lizenzen.Verwaltung` | Lizenzverwaltung ändern und importieren, gekaufte Lizenzen; im Tenant Benutzer, Dienststatus und Nutzung ohne Zertifikate und Secrets |
| Lizenz-Leser | `Lizenzen.Leser` | Lizenzverwaltung (Übersicht, Stellen, Kontingente, Pakete, Abgleich) und gekaufte Lizenzen nur lesen |
| Budget Bearbeiter | `Budget.Editor` | IT-Budget ansehen; Konten, Budgetposten, Verträge, Partner und Rechnungen pflegen |
| Budgetverwalter | `Budget.Manager` | Wie Bearbeiter, dazu Rechnungen buchen und die Einstellungen festlegen |
| Budget Leser | `Budget.Reader` | IT-Budget ansehen |
| Monitoring Leser | `Monitoring.Reader` | Bereich IT-Monitoring ansehen (z. B. DNS-Abgleich mit NetBox) |
| Monitoring Berichte | `Monitoring.Berichte` | Nur die Berichte von IT-Monitoring ansehen und exportieren, ohne Hostdetails |
| Projekte Leser | `Projekte.Reader` | Eintritt in IT-Projekte: eigene und offene Projekte; was erlaubt ist, regelt das Projekt (Mitglieder und Rechte) |
| Projekte Bearbeiter | `Projekte.Editor` | zusätzlich Projekte anlegen; in offenen Projekten alles pflegen |
| Projekte-Verwaltung | `Projekte.Admin` | alle Projekte sehen und verwalten (seit 0.231.0 nur als Stufe „Verwalten“ in der Verwaltung, keine App-Rolle in Entra nötig) |
| IT-Bestand Leser | `Bestand.Reader` | IT-Bestand ansehen: Hardware, Stellen, Arbeitsplätze, Standorte und Stammdaten |
| Gerätezuordnung | `Geraete.Zuordnung` | Neue Windows-Geräte per QR-Code scannen, zur Freigabe senden, mit Admin-Konto freigeben, verwerfen (Kapitel 4a) |
| Tickets Nutzer | `Tickets.Nutzer` | Nur Anmeldung für Mitglieder von Ticket-Bereichen ohne andere Rolle; den Zugriff auf Tickets regeln die Rollen je Bereich in der Werkbank |
| Doku Nutzer | `Doku.Nutzer` | Bereich Dokumentation öffnen; welche Seiten, regeln die Arbeitsbereiche in der Werkbank |
| Doku-Verwaltung | `Doku.Admin` | Arbeitsbereiche anlegen und Personen zuordnen, Versionen und Papierkorb verwalten (Inhalte nur als Mitglied) |
| Ticket-Verwaltung | `Tickets.Verwaltung` | Ticket-Bereiche anlegen, Postfächer eintragen, Rollen der Bereiche vergeben (kein Zugriff auf Tickets) |
| IT-Bestand Bearbeiter | `Bestand.Editor` | IT-Bestand pflegen: Hardware erfassen, Inventurnummern setzen, ausmustern, Stellen besetzen (Personensuche in Entra), Arbeitsplätze, Stammdaten; Standorte und Räume nur mit der Stufe „Standorte: Verwalten“ aus der Verwaltung |

Für alle Rollen gilt:
- **Zulässige Mitgliedstypen:** Benutzer/Gruppen
- **Möchten Sie diese App-Rolle aktivieren?** ja

Die Werte müssen **genau so** geschrieben sein, die Werkbank prüft sie wörtlich.

### 1.7 Zugriff auf zugewiesene Personen beschränken

Entra Admin Center → **Identität → Anwendungen → Unternehmensanwendungen → Werkbank**

- **Eigenschaften → Zuweisung erforderlich?** → **Ja**
  Ohne diese Einstellung könnte sich jede Person aus dem Mandanten anmelden (ohne Rolle, aber mit Zugriff auf die Login-Seite dahinter).
- **Eigenschaften → Für Benutzer sichtbar?** → nach Wunsch (erscheint dann in „Meine Apps“)

### 1.8 Gruppen für Anmeldung und Verwaltung

Zwei Sicherheitsgruppen anlegen (Namen frei wählbar):

| Gruppe | Wirkung | Eintrag in `.env` |
|---|---|---|
| Admin-Gruppe, z. B. `GG-Werkbank-Admin` | darf sich anmelden und in die Verwaltung; **keine** Rechte in den Bereichen | `ENTRA_ADMIN_GROUP_ID` |
| Zugangs-Gruppe, z. B. `GG-Werkbank-Zugang` | darf sich anmelden; die Rechte in den Bereichen vergibt die Verwaltung | `ENTRA_ACCESS_GROUP_ID` |

Eingetragen wird jeweils die **Objekt-ID** der Gruppe (Gruppe → Übersicht). Beide Werte nur zusammen setzen, sonst startet die Werkbank nicht. Mitglieder verschachtelter Gruppen zählen mit. Wer in keiner der beiden Gruppen ist, wird bei der Anmeldung abgelehnt (Audit-Log: `keine_gruppe`). Die Gruppen werden bei jeder Anmeldung geprüft; wer aus einer Gruppe entfernt wird, verliert den Zugang mit dem Ende seiner laufenden Sitzung (höchstens `SESSION_MAX_HOURS`). Rechte in den Bereichen wirken dagegen sofort.

Mit „Zuweisung erforderlich“ (1.7) beide Gruppen der Unternehmensanwendung zuweisen (Benutzer und Gruppen → Benutzer/Gruppe hinzufügen, Rolle „Standardzugriff“). Achtung: Diese Zuweisung löst verschachtelte Gruppen **nicht** auf. Wer nur über eine Untergruppe Mitglied ist, braucht dann eine eigene Zuweisung, oder „Zuweisung erforderlich“ wird auf **Nein** gestellt; die Werkbank lässt trotzdem nur Mitglieder der beiden Gruppen ein.

#### Bisher: Gruppen den App-Rollen zuweisen (nur für die Umstellung)

Je Rolle eine Sicherheitsgruppe. **Die Gruppennamen sind frei wählbar**, z. B. nach eurem bestehenden Namensschema. Die Werkbank sieht die Gruppen nicht, sie wertet nur die **App-Rollen** aus (deren Werte aus 1.6 müssen exakt stimmen). Vorschlag:

| Gruppe | Rolle |
|---|---|
| `GG-Werkbank-Admin` | Werkbank.Admin |
| `GG-Werkbank-Config-Reader` | Config.Reader |
| `GG-Werkbank-Config-Reviewer` | Config.Reviewer |
| `GG-Werkbank-Evergreen-Leser` | Evergreen.Reader |
| `GG-Werkbank-Evergreen-Bearbeiter` | Evergreen.Editor |
| `GG-Werkbank-Tools` | Tools.User |
| `GG-Werkbank-Tenant` | Tenant.Reader |
| `GG-Werkbank-Lizenzen` | Lizenzen.Verwaltung |
| `GG-Werkbank-Lizenzen-Lesen` | Lizenzen.Leser |
| `GG-Werkbank-Budget-IT` | Budget.Editor |
| `GG-Werkbank-Budget-Verwaltung` | Budget.Manager |
| `GG-Werkbank-Monitoring` | Monitoring.Reader |
| `GG-Werkbank-Monitoring-Berichte` | Monitoring.Berichte |
| `GG-Werkbank-Projekte-Lesen` | Projekte.Reader |
| `GG-Werkbank-Projekte` | Projekte.Editor |
| `GG-Werkbank-Bestand-Lesen` | Bestand.Reader |
| `GG-Werkbank-Bestand` | Bestand.Editor |
| `GG-Werkbank-Budget-Leser` | Budget.Reader |
| `GG-Werkbank-Geraete` | Geraete.Zuordnung |

Dann: Unternehmensanwendungen → Werkbank → **Benutzer und Gruppen → Benutzer/Gruppe hinzufügen** → Gruppe wählen → Rolle wählen → **Zuweisen**. Für jede Gruppe wiederholen.

Hinweis: Zuweisungen über Gruppen gelten nur für direkte Mitglieder. Verschachtelte Gruppen werden bei App-Rollen nicht aufgelöst.

---

## 2. Conditional Access: MFA für die Werkbank

Entra Admin Center → **Schutz → Bedingter Zugriff → Richtlinien → Neue Richtlinie**

| Feld | Wert |
|---|---|
| Name | `CA-Werkbank-MFA` |
| Benutzer → Einschließen | **Alle Benutzer** (betrifft nur die Werkbank, siehe Zielressourcen) |
| Benutzer → Ausschließen | Notfallkonten (Break-Glass), falls vorhanden |
| Zielressourcen → Einschließen | **Apps auswählen → Werkbank** |
| Gewähren | **Zugriff gewähren → Authentifizierungsstärke erforderlich → Multi-Faktor-Authentifizierung** |
| Richtlinie aktivieren | zuerst **Nur Bericht**, nach einigen Tagen ohne Auffälligkeiten **Ein** |

Vor dem Einschalten:
- Personen ohne MFA-Methode (z. B. Geschäftsführung mit Lesezugriff auf das Budget) informieren und Microsoft Authenticator einrichten lassen.
- In den Anmeldeprotokollen prüfen, ob „Nur Bericht“ wie erwartet greift.

---

## 3. Optional: App-Registrierung „Werkbank (Entwicklung)“

Für die lokale Entwicklung eine eigene Registrierung, damit Produktions-Zugangsdaten nie auf Entwickler-PCs liegen.

Wie in Abschnitt 1, mit diesen Unterschieden:
- Name: `Werkbank (Entwicklung)`
- Umleitungs-URI: `http://localhost:8080/auth/callback` (bei `localhost` erlaubt Entra `http`)
- Nur Entwickler zuweisen, Rollen nach Bedarf
- Geheimer Clientschlüssel mit kurzer Laufzeit (z. B. 3 Monate)

Für die automatischen Tests (CI) wird **keine** Entra-Registrierung benötigt: Dort ersetzt ein Test-Login die Anmeldung. Er ist in Produktion technisch ausgeschlossen.

---

## 4. App-Registrierung „Werkbank Collector“

Der Collector liest die Einstellungen des Tenants über **Unified Tenant Configuration Management (UTCM)** in Microsoft Graph. Grundsätze:

- Eigene Registrierung, **keine** Umleitungs-URI, **nur Anwendungsberechtigungen**
- Anmeldung **nur per Zertifikat**, kein Secret
- Die Werkbank ändert keine Einstellung des Tenants.

> **Stand:** Diese Schritte folgen der Dokumentation von Microsoft für die voreingestellten Entra-Typen.

### 4.1 App-Registrierung anlegen

1. **App-Registrierungen → Neue Registrierung**, Name `Werkbank Collector`, nur dieses Verzeichnis, keine Umleitungs-URI.
2. **Zertifikate & Geheimnisse → Zertifikate**: ein eigenes Zertifikat hochladen (Erzeugung wie in 1.3, Dateinamen `collector_client_key.pem` und `collector_client_cert.pem`).
3. **API-Berechtigungen → Microsoft Graph → Anwendungsberechtigungen**, danach **Administratorzustimmung erteilen**:

| Berechtigung | Wofür |
|---|---|
| `ConfigurationMonitoring.ReadWrite.All` | Snapshots bei UTCM anstoßen, abholen und wieder entfernen. Das Schreibrecht betrifft nur diese Snapshot-Aufträge, nicht die Einstellungen des Tenants. Mit `ConfigurationMonitoring.Read.All` allein lassen sich keine Snapshots erstellen. |
| `AuditLog.Read.All` | „Geändert von“: Wer eine Einstellung geändert hat, steht im Entra-Audit-Log. |
| `ServiceMessage.Read.All` | Evergreen: Meldungen aus dem Nachrichtencenter lesen (jede Meldung wird ein Eintrag). |
| `SecurityEvents.Read.All` | Freiwillig: Empfehlungen aus Microsoft Secure Score lesen (Seite „Empfehlungen“). Erst danach in der `.env` `SECURE_SCORE_ENABLED=true` setzen; ohne die Berechtigung schlägt der Abruf fehl. |
| `Organization.Read.All` und `User.Read.All` | Freiwillig: Lizenzen und Benutzerzahlen lesen (Seiten „Lizenzen“ und „Benutzer“). Gelesen werden gekaufte und zugewiesene Lizenzen, die Abos mit ihrem Stichtag und die **Zahl** der Konten; Namen von Personen ruft die Werkbank nicht ab. `User.Read.All` erlaubt bei Microsoft grundsätzlich das Lesen aller Benutzerprofile, eine engere Berechtigung für die reine Anzahl gibt es nicht. Erst danach in der `.env` `TENANT_MONITOR_ENABLED=true` setzen; ohne die Berechtigungen schlägt der Abruf fehl. **IT-Bestand:** Mit `User.Read.All` sucht die Werkbank beim Besetzen einer Stelle nach Personen (Name, Anmeldename, Abteilung, Position, ob das Konto aktiv ist; nur Mitglieder, keine Gäste). Gesucht wird nur, wenn jemand mit `Bestand.Editor` tippt; gespeichert wird nur die gewählte Person an der Stelle bzw. im Verleih (dort mit Mailadresse für die Nachrichten). Einmal in der Stunde prüft die Werkbank diese Personen einzeln über ihre Objekt-ID (Name, Anmeldename, Mailadresse, ob das Konto aktiv ist). Ohne die Berechtigung zeigt die Personensuche einen Hinweis, alles andere im IT-Bestand funktioniert. |
| `Application.Read.All` | Freiwillig: Zertifikate und Secrets der Anwendungen lesen (Seite „Zertifikate und Secrets“). Gelesen werden Bezeichnung und Ablaufdatum von App-Registrierungen und die Signaturzertifikate von Unternehmensanwendungen mit SAML. Den geheimen Wert eines Secrets liefert Microsoft nicht aus, die Werkbank speichert ihn nie. Erst danach in der `.env` `TENANT_CREDENTIALS_ENABLED=true` setzen; ohne die Berechtigung schlägt der Abruf fehl. Dieselbe Berechtigung braucht die Prüfung „Berechtigungen für den Abruf“ unter Verwaltung › Verbindungen, um die Rechte des Dienstprinzipals von UTCM zu lesen. |
| `GroupMember.Read.All` | Freiwillig, für das Modul **Tickets**: Die Rollen je Ticket-Bereich hängen an Entra-Gruppen. Die Werkbank prüft bei jeder Anfrage über `GET /users/{id}/transitiveMemberOf`, in welchen Gruppen eine Person ist (auch verschachtelt), und merkt sich das Ergebnis einige Minuten (`TICKETS_MEMBERSHIP_CACHE_MINUTES`, Vorgabe 5). Stündlich liest sie die Mitglieder der eingetragenen Gruppen (`GET /groups/{id}/transitiveMembers`) für die Auswahl der Zuständigen. Der Gruppen-Anspruch im Token wird bewusst nicht genutzt: Ab 200 Gruppen ist er unvollständig, Rechte würden unbemerkt fehlen. `GroupMember.Read.All` erlaubt nur das Lesen von Gruppen und ihren Mitgliedern; Namen und Mailadressen der Mitglieder kommen über `User.Read.All`. Ohne die Berechtigung gelten nur Einträge für einzelne Personen. |
| `Group.Read.All` | Freiwillig, für die **Lizenzverwaltung**: Lizenzgruppen suchen und lesen, welche Lizenz eine Gruppe vergibt und welche Dienste darin abgeschaltet sind (`assignedLicenses`). Nur lesen; die Werkbank ändert keine Gruppen und vergibt keine Lizenzen. Für die Mitgliederzahl der Gruppen braucht es zusätzlich `GroupMember.Read.All`, für die Namen der Dienste `Organization.Read.All`. Ohne die Berechtigung lassen sich keine Pakete anlegen; alles andere funktioniert. |
| `SharePointTenantSettings.Read.All` | Freiwillig: Mandanteneinstellungen von SharePoint und OneDrive lesen (Freigabe nach außen, Gastzugriff, Synchronisierung u. a., siehe 4.5). Nur lesen; die Werkbank ändert nichts. Erst danach in der `.env` `COLLECTOR_SHAREPOINT_ENABLED=true` setzen; ohne die Berechtigung bleibt der Teil SharePoint im Abruf unvollständig. |
| `ServiceHealth.Read.All` | Freiwillig: Dienststatus von Exchange Online, Microsoft Teams, SharePoint Online und Microsoft Entra mit Störungen und Hinweisen lesen (Seite „Dienststatus“). Die Meldungen enthalten keine Personendaten. Erst danach in der `.env` `TENANT_HEALTH_ENABLED=true` setzen; ohne die Berechtigung schlägt der Abruf fehl. Abstand: `TENANT_HEALTH_INTERVAL_MINUTES` (Standard 15, mindestens 5). |
| `Reports.Read.All` | Freiwillig: Nutzung der Dienste lesen (Seite „Nutzung“): aktive und inaktive Benutzer je Dienst (Exchange, OneDrive, SharePoint, Teams, Viva Engage) über 7, 30, 90 und 180 Tage und aktive Benutzer je Tag. Die Werkbank ruft nur die Berichte mit Summen ab (`getOffice365ServicesUserCounts`, `getOffice365ActiveUserCounts`), nie die Berichte je Person. `Reports.Read.All` erlaubt bei Microsoft grundsätzlich alle Nutzungsberichte; eine engere Berechtigung gibt es nicht. Microsoft liefert die Berichte als Download von `reports*.office.com` (z. B. `reports.office.com` oder regionale Hosts), diese Adresse muss erreichbar sein. Erst danach in der `.env` `TENANT_USAGE_ENABLED=true` setzen; ohne die Berechtigung schlägt der Abruf fehl. Abstand: 12 Stunden. |

### 4.2 Dienstprinzipal von UTCM einrichten

UTCM liest die Einstellungen nicht mit den Rechten der Collector-App, sondern mit einem eigenen Dienstprinzipal von Microsoft („Tenant Configuration Management“, App-ID `03b07b79-c5bc-4b5e-9bfa-13acf4a99998`). Er muss einmal im Tenant angelegt werden und die Leserechte bekommen. Mit einem Global-Administrator-Konto in PowerShell:

```powershell
Install-Module Microsoft.Graph.Authentication, Microsoft.Graph.Applications
Connect-MgGraph -Scopes 'Application.ReadWrite.All', 'AppRoleAssignment.ReadWrite.All'

# Dienstprinzipal von UTCM anlegen
New-MgServicePrincipal -AppId '03b07b79-c5bc-4b5e-9bfa-13acf4a99998'

# Microsoft verlangt außerdem den Dienstprinzipal „M365 Admin Services“. Meist gibt es ihn schon:
if (-not (Get-MgServicePrincipal -Filter "AppId eq '6b91db1b-f05b-405a-a0b2-e3f60b28d645'")) {
    New-MgServicePrincipal -AppId '6b91db1b-f05b-405a-a0b2-e3f60b28d645'
}

# Leserechte für die voreingestellten Entra-Typen vergeben (siehe Tabelle unten)
$graph = Get-MgServicePrincipal -Filter "AppId eq '00000003-0000-0000-c000-000000000000'"
$tcm   = Get-MgServicePrincipal -Filter "AppId eq '03b07b79-c5bc-4b5e-9bfa-13acf4a99998'"
$rechte = @(
    'Policy.Read.All', 'Application.Read.All', 'Group.Read.All', 'User.Read.All',
    'RoleManagement.Read.Directory', 'Agreement.Read.All', 'CustomSecAttributeDefinition.Read.All'
)
foreach ($name in $rechte) {
    $role = $graph.AppRoles | Where-Object { $_.Value -eq $name }
    New-MgServicePrincipalAppRoleAssignment -ServicePrincipalId $tcm.Id -BodyParameter @{
        AppRoleId = $role.Id; ResourceId = $graph.Id; PrincipalId = $tcm.Id
    }
}
```

Welche Leserechte ein Ressourcentyp braucht, legt Microsoft fest ([Liste der Entra-Typen](https://learn.microsoft.com/en-us/graph/utcm-entra-resources)). Für die voreingestellten Typen:

| Ressourcentyp | Leserechte des Dienstprinzipals von UTCM |
|---|---|
| `microsoft.entra.conditionalaccesspolicy` | `Policy.Read.All`, `Application.Read.All`, `Group.Read.All`, `User.Read.All`, `RoleManagement.Read.Directory`, `Agreement.Read.All`, `CustomSecAttributeDefinition.Read.All` |
| `microsoft.entra.namedlocationpolicy` | `Policy.Read.All` |
| `microsoft.entra.authorizationpolicy` | `Policy.Read.All` |

Die vielen Rechte für Conditional Access braucht UTCM, um in den Richtlinien genannte Benutzer, Gruppen, Rollen und Anwendungen mit Namen statt mit Kennungen auszugeben. Im Snapshot und damit in der Werkbank stehen deshalb auch Namen von Konten, die in Richtlinien ein- oder ausgeschlossen sind (siehe [`datenschutz.md`](datenschutz.md)). Diese Rechte erhält der Dienstprinzipal von Microsoft, nicht die Werkbank.

Fehlt dem Dienstprinzipal ein Recht, schlägt nicht das Anlegen des Snapshots fehl, sondern erst der Abruf. Die Werkbank zeigt den Abruf dann als fehlgeschlagen; die Fehlerangabe von UTCM steht im Protokoll des Workers. Für weitere Ressourcentypen (`COLLECTOR_RESOURCES`) braucht der Dienstprinzipal die dort genannten Leserechte.

### 4.3 Exchange Online dazunehmen (freiwillig)

UTCM kann auch Einstellungen von Exchange Online lesen ([Liste der Exchange-Typen](https://learn.microsoft.com/en-us/graph/utcm-exchange-resources)). Die Werkbank ist für die organisationsweiten Einstellungen gedacht (Transport, Schutz, Zugriff), nicht für einzelne Postfächer oder Gruppen. Dafür sind zwei Dinge nötig.

**1. Rechte für den Dienstprinzipal von UTCM.** Laut Microsoft braucht er zum Lesen die Anwendungsberechtigung `Exchange.ManageAsApp` (bei „Office 365 Exchange Online“) und je nach Typ die Entra-Rolle „Globaler Leser“ (Organisation, Transport, Zugriff) oder „Sicherheitsleseberechtigter“ (Schutz-Richtlinien). Beides sind reine Leserechte.

```powershell
Install-Module Microsoft.Graph.Authentication, Microsoft.Graph.Applications, Microsoft.Graph.Identity.Governance
Connect-MgGraph -Scopes 'Application.Read.All', 'AppRoleAssignment.ReadWrite.All', 'RoleManagement.ReadWrite.Directory'

$tcm = Get-MgServicePrincipal -Filter "AppId eq '03b07b79-c5bc-4b5e-9bfa-13acf4a99998'"
$exo = Get-MgServicePrincipal -Filter "AppId eq '00000002-0000-0ff1-ce00-000000000000'"

# Anwendungsberechtigung Exchange.ManageAsApp
$role = $exo.AppRoles | Where-Object { $_.Value -eq 'Exchange.ManageAsApp' }
New-MgServicePrincipalAppRoleAssignment -ServicePrincipalId $tcm.Id -BodyParameter @{
    AppRoleId = $role.Id; ResourceId = $exo.Id; PrincipalId = $tcm.Id
}

# Entra-Rollen zum Lesen
foreach ($name in 'Global Reader', 'Security Reader') {
    $definition = Get-MgRoleManagementDirectoryRoleDefinition -Filter "DisplayName eq '$name'"
    New-MgRoleManagementDirectoryRoleAssignment -BodyParameter @{
        PrincipalId = $tcm.Id; RoleDefinitionId = $definition.Id; DirectoryScopeId = '/'
    }
}
```

Die Rolle „Globaler Leser“ ist weitreichend (Lesen im ganzen Tenant). Wer sie dem Dienstprinzipal nicht geben möchte, lässt sie weg und beschränkt sich auf die Schutz-Richtlinien, für die „Sicherheitsleseberechtigter“ genügt.

**2. Typen in `COLLECTOR_RESOURCES` ergänzen** (kommagetrennt, hinter den vorhandenen Einträgen), danach die Werkbank neu starten:

| Gruppe | Ressourcentypen |
|---|---|
| Organisation und Transport | `microsoft.exchange.organizationconfig`, `microsoft.exchange.transportconfig`, `microsoft.exchange.transportrule`, `microsoft.exchange.accepteddomain`, `microsoft.exchange.remotedomain`, `microsoft.exchange.inboundconnector`, `microsoft.exchange.outboundconnector`, `microsoft.exchange.dkimsigningconfig` |
| Schutz | `microsoft.exchange.antiphishpolicy`, `microsoft.exchange.hostedcontentfilterpolicy`, `microsoft.exchange.hostedoutboundspamfilterpolicy`, `microsoft.exchange.malwarefilterpolicy`, `microsoft.exchange.safeattachmentpolicy`, `microsoft.exchange.safelinkspolicy`, `microsoft.exchange.quarantinepolicy`, `microsoft.exchange.atppolicyforo365` |
| Zugriff und Freigabe | `microsoft.exchange.owamailboxpolicy`, `microsoft.exchange.mobiledevicemailboxpolicy`, `microsoft.exchange.sharingpolicy`, `microsoft.exchange.authenticationpolicy` |

Hinweise:

- **Schrittweise vorgehen:** erst wenige Typen eintragen, einen Abruf abwarten und in der Übersicht prüfen, wie viele Objekte gelesen wurden. Jedes Objekt zählt gegen das Monatskontingent (4.7).
- **Nicht eintragen:** Typen je Postfach oder Gruppe (z. B. `mailboxsettings`, `mailboxpermission`, `sharedmailbox`, `distributiongroup`). Das sind keine Tenant-Einstellungen, sie enthalten Personendaten und verbrauchen das Kontingent.
- **„Geändert von“** bleibt bei Exchange leer: Wer etwas geändert hat, steht nicht im Entra-Audit-Log.
- **Personenbezug:** Regeln und Richtlinien können Adressen und Namen enthalten (z. B. Bedingungen einer Transportregel). Sie stehen dann als Wert in der Werkbank (`docs/datenschutz.md`).
- Der erste erfolgreiche Abruf eines neuen Typs ist dessen Ausgangsstand: Die Einstellungen erscheinen, ohne dass Änderungen gemeldet werden. Änderungen erkennt die Werkbank ab dem zweiten Abruf.

### 4.4 Microsoft Teams dazunehmen (freiwillig)

UTCM liest auch die Einstellungen von Microsoft Teams ([Liste der Teams-Typen](https://learn.microsoft.com/en-us/graph/utcm-teams-resources)). Die Werkbank ist für die **organisationsweiten Richtlinien** gedacht, nicht für einzelne Teams, Personen, Telefonnummern oder Warteschleifen.

**1. Rechte für den Dienstprinzipal von UTCM.** Laut Microsoft genügen zum Lesen die Entra-Rolle „Globaler Leser“ und die Graph-Berechtigung `Organization.Read.All`. Wer Exchange nach 4.3 eingerichtet hat, hat „Globaler Leser“ schon vergeben.

```powershell
$tcm = Get-MgServicePrincipal -Filter "AppId eq '03b07b79-c5bc-4b5e-9bfa-13acf4a99998'"
$graph = Get-MgServicePrincipal -Filter "AppId eq '00000003-0000-0000-c000-000000000000'"
$role = $graph.AppRoles | Where-Object { $_.Value -eq 'Organization.Read.All' }
New-MgServicePrincipalAppRoleAssignment -ServicePrincipalId $tcm.Id -BodyParameter @{
    AppRoleId = $role.Id; ResourceId = $graph.Id; PrincipalId = $tcm.Id
}
```

**2. Typen in `COLLECTOR_RESOURCES` ergänzen** (kommagetrennt), danach die Werkbank neu starten:

| Gruppe | Ressourcentypen |
|---|---|
| Zugriff und Gäste | `microsoft.teams.federationconfiguration`, `microsoft.teams.guestmeetingconfiguration`, `microsoft.teams.guestmessagingconfiguration`, `microsoft.teams.guestcallingconfiguration`, `microsoft.teams.clientconfiguration` |
| Besprechungen, Chat und Anrufe | `microsoft.teams.meetingpolicy`, `microsoft.teams.meetingconfiguration`, `microsoft.teams.messagingpolicy`, `microsoft.teams.channelspolicy`, `microsoft.teams.eventspolicy`, `microsoft.teams.filespolicy`, `microsoft.teams.callingpolicy` |
| Apps und Updates | `microsoft.teams.apppermissionpolicy`, `microsoft.teams.appsetuppolicy`, `microsoft.teams.updatemanagementpolicy`, `microsoft.teams.upgradeconfiguration` |

Hinweise:

- **Nicht eintragen:** Typen je Person oder Team (`user`, `userpolicyassignment`, `grouppolicyassignment`, `usercallingsettings`, `onlinevoiceuser`, `onlinevoicemailusersettings`) und die Telefonie im Detail (Warteschleifen, Wählpläne, Sprachrouten, Netzwerkstandorte). Sie enthalten Personendaten oder Rufnummern und verbrauchen das Kontingent.
- Wie bei Exchange: schrittweise eintragen, der erste Abruf ist der Ausgangsstand, „Geändert von“ bleibt leer.

### 4.5 SharePoint und OneDrive dazunehmen (freiwillig)

UTCM kann SharePoint nicht lesen. Die Werkbank liest deshalb die **Mandanteneinstellungen von SharePoint und OneDrive** selbst über Microsoft Graph (`GET /admin/sharepoint/settings`), im selben Abruf wie UTCM. Dazu gehören u. a. die Freigabe nach außen (`sharingCapability`), erlaubte und gesperrte Domänen, Synchronisierung, Loop und die Aufbewahrung von OneDrive gelöschter Personen.

1. Der Collector-App die Anwendungsberechtigung `SharePointTenantSettings.Read.All` geben (Tabelle in 4.1) und zustimmen.
2. In der `.env` `COLLECTOR_SHAREPOINT_ENABLED=true` setzen und die Werkbank neu starten.

Die Einstellungen erscheinen unter „SharePoint › Mandanteneinstellungen“ als ein Objekt „SharePoint und OneDrive“. Sie zählen nicht gegen das Kontingent von UTCM. Schlägt das Lesen fehl (z. B. ohne Berechtigung), gilt der Abruf als teilweise erfolgreich; der bisherige Stand bleibt erhalten. Microsoft liefert über Graph nur einen Teil der Einstellungen aus dem SharePoint Admin Center. „Geändert von“ bleibt leer.

### 4.6 Intune dazunehmen (freiwillig)

UTCM liest auch Richtlinien aus Intune ([Liste der Intune-Typen](https://learn.microsoft.com/graph/utcm-intune-resources)). Die Werkbank ist für Richtlinien und Profile gedacht, nicht für einzelne Geräte, Personen oder Apps im Bestand.

**1. Rechte für den Dienstprinzipal von UTCM.** Laut Microsoft braucht er je nach Typ diese Graph-Anwendungsberechtigungen, alle nur lesend: `DeviceManagementConfiguration.Read.All` (Compliance, Konfiguration, Endpunktsicherheit), `DeviceManagementApps.Read.All` (App-Schutz, App-Konfiguration), `DeviceManagementServiceConfig.Read.All` (Registrierung, Autopilot) und `Group.Read.All` (Zuweisungen an Gruppen).

```powershell
$tcm = Get-MgServicePrincipal -Filter "AppId eq '03b07b79-c5bc-4b5e-9bfa-13acf4a99998'"
$graph = Get-MgServicePrincipal -Filter "AppId eq '00000003-0000-0000-c000-000000000000'"
foreach ($name in 'DeviceManagementConfiguration.Read.All', 'DeviceManagementApps.Read.All',
                  'DeviceManagementServiceConfig.Read.All', 'Group.Read.All') {
    $role = $graph.AppRoles | Where-Object { $_.Value -eq $name }
    New-MgServicePrincipalAppRoleAssignment -ServicePrincipalId $tcm.Id -BodyParameter @{
        AppRoleId = $role.Id; ResourceId = $graph.Id; PrincipalId = $tcm.Id
    }
}
```

**2. Typen in `COLLECTOR_RESOURCES` ergänzen** (kommagetrennt, alle mit dem Präfix `microsoft.intune.`), danach die Werkbank neu starten:

| Gruppe | Ressourcentypen |
|---|---|
| Compliance | `devicecompliancepolicywindows10`, `devicecompliancepolicyios`, `devicecompliancepolicymacos`, `devicecompliancepolicyandroid`, `devicecompliancepolicyandroiddeviceowner`, `devicecompliancepolicyandroidworkprofile` |
| Konfigurationsprofile | `deviceconfigurationpolicywindows10`, `deviceconfigurationpolicyios`, `deviceconfigurationpolicymacos`, `deviceconfigurationpolicyandroidworkprofile`, `deviceconfigurationpolicyandroiddeviceowner`, `deviceconfigurationendpointprotectionpolicywindows10`, `deviceconfigurationidentityprotectionpolicywindows10`, `settingcatalogcustompolicywindows10`, `windowsupdateforbusinessringupdateprofilewindows10`, `windowsupdateforbusinessfeatureupdateprofilewindows10` |
| Endpunktsicherheit | `antiviruspolicywindows10settingcatalog`, `accountprotectionpolicy`, `endpointdetectionandresponsepolicywindows10`, `settingcatalogasrrulespolicywindows10`, `exploitprotectionpolicywindows10settingcatalog` |
| App-Schutz und App-Konfiguration | `appprotectionpolicyios`, `appprotectionpolicyandroid`, `appconfigurationpolicy` |
| Registrierung | `deviceenrollmentplatformrestriction`, `deviceenrollmentlimitrestriction`, `deviceenrollmentstatuspagewindows10`, `windowsautopilotdeploymentprofileazureadjoined`, `windowsautopilotdeploymentprofileazureadhybridjoined` |

Hinweise:

- **Aufteilung:** Bei vielen Typen fragt die Werkbank Intune in mehreren Aufträgen ab, höchstens `COLLECTOR_MAX_TYPES_PER_JOB` Typen je Auftrag (Vorgabe 10, z. B. 29 Typen → 10/10/9). Scheitert ein Teil weiter beim Download mit 502, den Wert in der `.env` kleiner setzen und die Werkbank neu starten.
- **Kontingent:** Intune hat oft viele Profile; jedes zählt als Objekt (4.7). Erst eine Gruppe eintragen und nach einem Abruf in der Übersicht nachsehen, wie viele Objekte gelesen wurden.
- **BitLocker und Firewall** stehen bei Windows im Profil „Endpunktschutz“ (`deviceconfigurationendpointprotectionpolicywindows10`); eigene Typen dafür nennt Microsoft für UTCM nicht.
- **Nicht eintragen:** Gerätebereinigung, Rollen und Rollenzuweisungen, Wi-Fi-, VPN- und Zertifikatsprofile sowie Kiosk-Profile. Sie enthalten Netzwerk- und Zertifikatsangaben oder gehören nicht zu den Richtlinien, die die Werkbank überwacht.
- Zuweisungen nennen Gruppen über ihre ID. Wie bei Exchange gilt: der erste Abruf ist der Ausgangsstand, „Geändert von“ bleibt leer.

### 4.7 Grenzen von UTCM

- höchstens **20.000 gelesene Objekte pro Monat** (jede Richtlinie zählt als ein Objekt); deshalb ruft die Werkbank standardmäßig einmal täglich ab
- Snapshots werden von Microsoft höchstens 7 Tage aufbewahrt; den Verlauf hält die Werkbank selbst
- Voraussetzung laut Microsoft: Microsoft 365 E3 oder Entra ID P1

## 4a. Gerätezuordnung (freiwillig)

Für die Seite „Gerätezuordnung“ (Microsoft 365 › Geräte). Neue Windows-Geräte werden per QR-Code aus der Einrichtung dem Tenant zugeordnet (Windows Autopilot Device Preparation). Grundsätze:

- **Schreiben nur mit einem Admin-Konto, delegiert:** Die Person meldet sich in der Werkbank zusätzlich mit ihrem Admin-Konto an. Die Werkbank-App bekommt dafür delegierte Berechtigungen, **keine** Anwendungsberechtigung mit Schreibrecht.
- **Lesen im Hintergrund mit der Collector-App:** nur Leserechte, damit der Status ohne Admin-Konto weiterläuft.

### 4a.1 Werkbank-App (Anmeldung mit dem Admin-Konto)

1. App-Registrierung „Werkbank“ → **Authentifizierung** → bei der Plattform **Web** eine zweite Umleitungs-URI eintragen: `https://werkbank.example.com/auth/geraete/callback`.
2. **API-Berechtigungen → Berechtigung hinzufügen → Microsoft Graph → Delegierte Berechtigungen:**

| Berechtigung | Wofür |
|---|---|
| `DeviceManagementServiceConfig.ReadWrite.All` | Gerät importieren (`importTenantAssociatedDevice`), Duplikat und Status lesen |
| `DeviceManagementConfiguration.Read.All` | Device-Preparation-Richtlinien zur Auswahl lesen |
| `DeviceManagementManagedDevices.Read.All` | Registrierung in Intune prüfen (Gerätename, Konformität) |
| `User.Read` | Admin-Konto anzeigen (Anmeldename) |

3. **Administratorzustimmung für <Mandant> erteilen.** Ohne Zustimmung scheitert die Anmeldung mit dem Admin-Konto.

4. **Admin-Konten zuweisen:** Mit „Zuweisung erforderlich“ (1.7) lässt Entra nur zugewiesene Konten an die App, auch bei dieser zweiten Anmeldung. Die Admin-Konten daher ebenfalls zuweisen, z. B. eine Gruppe mit den Admin-Konten mit der Rolle `Geraete.Zuordnung`. Die Werkbank wertet die Rollen des Admin-Kontos nicht aus; entscheidend ist die Rolle des angemeldeten Office-Kontos.

Delegiert heißt: Die Werkbank kann nur, was das Admin-Konto selbst in Intune darf. Die Anmeldung muss aus dem eigenen Tenant kommen; die Werkbank hält nur das Zugriffstoken, verschlüsselt und höchstens 60 Minuten, nie ein Aktualisierungstoken. Die Richtlinie für MFA (Kapitel 2) gilt auch für diese Anmeldung, weil sie über dieselbe App läuft.

### 4a.2 Intune-Rolle für die Admin-Konten

Intune Admin Center → **Mandantenverwaltung → Rollen → Alle Rollen → Erstellen**, z. B. `Werkbank Gerätezuordnung`, mit diesen Rechten:

- **Registrierungsprogramme:** Gerät lesen, Gerät erstellen, Gerät löschen
- **Gerätekonfigurationen:** Zuweisen (Richtlinie beim Import mitgeben)
- **Verwaltete Geräte:** Lesen

Danach die Rolle den Admin-Konten (oder einer Gruppe mit ihnen) zuweisen, Bereich nach Bedarf. Fehlt die Rolle, meldet die Werkbank „Keine Berechtigung“ und ändert nichts.

### 4a.3 Collector-App (Status im Hintergrund)

1. App-Registrierung „Werkbank Collector“ → **API-Berechtigungen → Microsoft Graph → Anwendungsberechtigungen:** `DeviceManagementServiceConfig.Read.All` und `DeviceManagementManagedDevices.Read.All`, beide nur lesend. **Administratorzustimmung erteilen.**
2. In der `.env` `DEVICES_MONITOR_ENABLED=true` setzen und die Werkbank neu starten.

Die Werkbank prüft offene Einträge dann alle 5 Minuten, höchstens 7 Tage lang. Ohne diese Einstellung prüft „Alle aktualisieren“ mit dem verbundenen Admin-Konto.

**Bitte im eigenen Tenant prüfen:** Die Schnittstelle `tenantAssociatedDevices` ist bei Microsoft nur in der Beta und nicht dokumentiert. Ob sie mit Anwendungsberechtigungen lesbar ist, zeigt der erste Lauf; bei einem Fehler steht er im Protokoll des Workers, und „Alle aktualisieren“ mit Admin-Konto geht weiterhin.

### 4a.4 Rolle in der Werkbank

App-Rolle `Geraete.Zuordnung` (1.6) einer Gruppe zuweisen (1.8). Das Recht in Intune hängt am Admin-Konto, nicht an der Rolle: Wer die Rolle hat, aber kein berechtigtes Admin-Konto, kann scannen und zur Freigabe senden, aber nicht freigeben.

---

## 4b. App-Registrierung „Werkbank Tickets“ (Postfächer, freiwillig)

Das Modul Tickets liest die Postfächer der Bereiche (z. B. `it@example.com`), verschiebt und löscht dort Mails und sendet Antworten **als** dieses Postfach. Dafür gibt es eine eigene App-Registrierung, deren Rechte in Exchange Online **nur für die Ticket-Postfächer** gelten (RBAC für Anwendungen). Ohne diese App bleiben Tickets von Hand möglich.

### 4b.1 App-Registrierung anlegen

1. **App-Registrierungen → Neue Registrierung**, Name `Werkbank Tickets`, nur dieses Verzeichnis, keine Umleitungs-URI.
2. **Zertifikate & Geheimnisse → Zertifikate:** dasselbe Zertifikat wie bei der Collector-App hochladen (`collector_client_cert.pem`). Die Werkbank nutzt es dann ohne weitere Docker-Secrets. Für ein eigenes Zertifikat die Pfade `TICKETS_MAIL_CLIENT_KEY_FILE` und `TICKETS_MAIL_CLIENT_CERT_FILE` setzen und die Dateien als Docker-Secrets einbinden (Dienste `web` und `worker`).
3. **Keine** Graph-Berechtigungen `Mail.*` in Entra vergeben und keine Administratorzustimmung dafür. Eine in Entra erteilte Berechtigung gilt für **alle** Postfächer und hebt die Beschränkung unten auf.

### 4b.2 Rechte in Exchange Online auf die Ticket-Postfächer beschränken

Eine E-Mail-aktivierte Sicherheitsgruppe (oder Verteilergruppe) anlegen, z. B. `Ticket-Postfaecher`, und die freigegebenen Postfächer der Bereiche als Mitglieder eintragen. Dann mit einem Exchange-Administrator:

```powershell
Connect-ExchangeOnline
$appId    = '<Anwendungs-ID der App „Werkbank Tickets“>'
$objectId = '<Objekt-ID der Unternehmensanwendung „Werkbank Tickets“>'
New-ServicePrincipal -AppId $appId -ObjectId $objectId -DisplayName 'Werkbank Tickets'

$group = Get-DistributionGroup 'Ticket-Postfaecher'
New-ManagementScope -Name 'Werkbank Ticket-Postfaecher' `
    -RecipientRestrictionFilter "MemberOfGroup -eq '$($group.DistinguishedName)'"

foreach ($role in 'Application Mail.ReadWrite', 'Application Mail.Send') {
    New-ManagementRoleAssignment -App $appId -Role $role `
        -CustomResourceScope 'Werkbank Ticket-Postfaecher'
}

# Prüfen: erlaubt für ein Ticket-Postfach, verweigert für ein anderes
Test-ServicePrincipalAuthorization -Identity $appId -Resource it@example.com
Test-ServicePrincipalAuthorization -Identity $appId -Resource person@example.com
```

| Rolle | Wofür |
|---|---|
| `Application Mail.ReadWrite` | Posteingang lesen, Mails als MIME abholen, Ordner „Verarbeitet“ und „Ignoriert“ anlegen, Mails dorthin verschieben und nach der Frist endgültig löschen |
| `Application Mail.Send` | Antworten und Mails an den Melder **als** Postfach des Bereichs senden |

Änderungen an der Gruppe wirken nach einiger Zeit (Exchange speichert die Rechte zwischen). Ein neues Ticket-Postfach braucht nur die Mitgliedschaft in der Gruppe. Den Namen der Gruppe trägst du in der Werkbank unter Tickets › Einstellungen › Bereiche verwalten › „Postfächer für Tickets“ ein; der Assistent „Neuen Bereich anlegen“ zeigt dann die passenden Befehle zum Kopieren (aufnehmen, beim Wechsel das alte Postfach entfernen, prüfen).

### 4b.3 Werte und Einstellungen

- `.env`: `TICKETS_MAIL_CLIENT_ID` (Anwendungs-ID) und `TICKETS_INTERNAL_DOMAINS` (eigene Maildomänen, kommagetrennt; andere Absender gelten als extern). Danach die Werkbank neu starten; der Worker ruft die Postfächer alle 5 Minuten ab.
- Die Postfächer trägt die Ticket-Verwaltung je Bereich unter Tickets › Einstellungen ein.
- Änderungsbenachrichtigungen (Webhook) nutzt die Werkbank nicht; sie bräuchten eine aus dem Internet erreichbare Adresse.

## 5. Werte für die Umgebungsvariablen

```dotenv
PUBLIC_URL=https://werkbank.example.com
ENTRA_TENANT_ID=<Verzeichnis-ID>
ENTRA_CLIENT_ID=<Anwendungs-ID der Registrierung „Werkbank“>
COLLECTOR_CLIENT_ID=<Anwendungs-ID der Registrierung „Werkbank Collector“>
```

Dateien im Secrets-Ordner (Schritt für Schritt: [`deploy/README.md`](../deploy/README.md), Abschnitt „Secrets anlegen“):

- `postgres_password`
- `entra_client_key.pem` und `entra_client_cert.pem`
- `collector_client_key.pem` und `collector_client_cert.pem`
- `settings_key`

## Checkliste

- [ ] App-Registrierung „Werkbank“ angelegt (1.1)
- [ ] Authentifizierung eingestellt (1.2)
- [ ] Zertifikat hochgeladen oder Secret erstellt (1.3)
- [ ] Optionale Ansprüche `email`, `preferred_username`, `auth_time` (1.4)
- [ ] Delegierte Berechtigungen und Administratorzustimmung (1.5)
- [ ] App-Rollen angelegt (1.6)
- [ ] „Zuweisung erforderlich“ = Ja (1.7)
- [ ] Gruppen angelegt und Rollen zugewiesen (1.8)
- [ ] CA-Richtlinie `CA-Werkbank-MFA` im Modus „Nur Bericht“ (2)
- [ ] App-Registrierung „Werkbank Collector“ mit Zertifikat, Berechtigungen und Administratorzustimmung (4.1)
- [ ] Dienstprinzipale von UTCM angelegt, Leserechte vergeben (4.2)
- [ ] Freiwillig: Exchange (4.3), Teams (4.4), SharePoint und OneDrive (4.5), Intune (4.6)
- [ ] Freiwillig: Gerätezuordnung – Umleitungs-URI, delegierte Berechtigungen, Zustimmung, Intune-Rolle, Leserechte der Collector-App, `DEVICES_MONITOR_ENABLED` (4a)
- [ ] Werte in den Umgebungsvariablen und Dateien im Secrets-Ordner auf dem Server (5)
