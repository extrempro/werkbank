# Werkbank

Open-Source-Plattform für IT-Abteilungen mit gemeinsamer Anmeldung (Microsoft Entra ID), Rechten je Bereich, Aufgabenliste, Benachrichtigungen, Audit-Log und Handbuch. Sie wird selbst betrieben (Docker Compose), die Oberfläche ist auf Deutsch.

**Bereiche**

- **Microsoft 365**: erfasst die Einstellungen des Tenants, erkennt Änderungen, führt einen Verlauf je Einstellung und vergleicht mit Soll-Werten. Dazu Empfehlungen aus Secure Score, Neuerungen aus dem Nachrichtencenter (Evergreen) mit Bewertung und Notizen, Lizenzverwaltung mit Abgleich gegen Entra, Benutzerzahlen, Dienststatus, Nutzung sowie ablaufende Zertifikate und Secrets.
- **Gerätezuordnung**: neue Windows-Geräte per QR-Code erfassen und freigeben.
- **IT-Monitoring**: Zabbix (Hosts, Probleme, Wartungen, Berichte zur Verfügbarkeit), FortiGate (Policies, Befunde, eigenes Regelwerk, Pfad-Analyse, Änderungen) und NetBird (Peers, Netze, Richtlinien). Alles nur lesend.
- **IT-Bestand**
  - *Geräte und Personen:* Hardware, Stellen, Arbeitsplätze, Eintritte und Austritte, Ausgabe, Rückgabe und Verleih, Statistik; Abgleich mit NinjaOne und einer Personalliste.
  - *Software und Zuständigkeiten:* Lizenzen, Kontingente, Nutzerlisten, Nachweise und wer wofür zuständig ist.
  - *Standorte:* Grundrisse mit Räumen, Arbeitsplätzen, Racks und Access Points.
  - *Netz:* DNS-Zonen mit Abgleich gegen das öffentliche DNS, IP-Adressen, VLANs, öffentliche IPs.
  - *Racks und Kabel:* Rackansicht (flach und in 3D), Geräte, Anschlüsse, Patchkabel und feste Leitungen, Stromweg, Netzplan.
  - *Import und Export:* Listen als CSV, einmalige Übernahme aus NetBox.
- **Tickets**: Ticketsystem für Bereiche mit eigenem Postfach (E-Mail-Eingang, Antworten, Fristen, Textbausteine, Aufbewahrung).
- **Dokumentation**: Seiten in Arbeitsbereichen mit gemeinsamer Bearbeitung in Echtzeit, Kommentaren, Verweisen, Live-Bausteinen, Diagrammen und Export als PDF und Word.
- **IT-Budget**: Konten, Budgetposten, Jahresplanung, Verträge mit Fristen, Partner und Rechnungen.
- **IT-Projekte**: Projekte mit Budget, Zeitplan, Jour Fixe, Aufgaben und Nachweisen.
- **IT-Tools**: Rechner, Generatoren und Konverter für den IT-Alltag, dazu ein ACL-Simulator.

Für alle Bereiche gemeinsam: Startseite mit offenen Aufgaben, globale Suche, Benachrichtigungen (Glocke, Mail, Teams, Push), Rechteprofile, Datensicherung und Installation als App auf Handy, Tablet und PC.

> Stand und offene Punkte: [`docs/spec.md`](docs/spec.md), Kapitel 15 und 16. Änderungen je Version: [`CHANGELOG.md`](CHANGELOG.md) und [Releases](https://github.com/extrempro/werkbank/releases).

## Dokumentation

| Dokument | Inhalt |
|---|---|
| [`docs/spec.md`](docs/spec.md) | Funktionen, Datenmodell, Screens, Rahmenbedingungen |
| [`docs/module.md`](docs/module.md) | Wegweiser durch den Code: Module, wichtigste Dateien, Abhängigkeiten |
| [`docs/entscheidungen.md`](docs/entscheidungen.md) | Technische Entscheidungen mit Grund |
| [`docs/design.md`](docs/design.md) | Designrichtlinie und einheitliche Bedienung |
| [`docs/datenschutz.md`](docs/datenschutz.md) | Datenschutz (DSGVO) |
| [`docs/a11y-wcag22.md`](docs/a11y-wcag22.md) | Barrierefreiheit nach WCAG 2.2 AA |
| [`docs/usability-iso9241.md`](docs/usability-iso9241.md) | Gebrauchstauglichkeit nach ISO 9241 |
| [`docs/security/asvs-l2.md`](docs/security/asvs-l2.md) | Sicherheitsnachweis nach OWASP ASVS Stufe 2 (knappe Fassung) |
| [`docs/repo-setup.md`](docs/repo-setup.md) | Einrichtung des GitHub-Repositorys |
| [`deploy/README.md`](deploy/README.md) | Deployment mit Docker Compose, Secrets, Git-Sync, Updates |
| [`docs/inbetriebnahme.md`](docs/inbetriebnahme.md) | Erste Inbetriebnahme Schritt für Schritt mit Prüfschritten |
| [`CHANGELOG.md`](CHANGELOG.md) | Änderungsprotokoll je Version |
| [`docs/entra-setup.md`](docs/entra-setup.md) | Einrichtung in Microsoft Entra ID (App-Registrierungen, Gruppen, MFA) |
| [`docs/berechtigungen.md`](docs/berechtigungen.md) | Berechtigungen der Werkbank bei anderen Systemen, je mit Begründung |
| [`docs/teams-workflow.md`](docs/teams-workflow.md) | Benachrichtigungen in Teams einrichten |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Mitarbeit: Branches, Commits, Pull Requests |
| [`SECURITY.md`](SECURITY.md) | Sicherheitslücken melden |
| [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) | Hinweise zu Fremdcode |
| [`CLAUDE.md`](CLAUDE.md) | Arbeitsregeln für Claude |

## Technik

Python/FastAPI · PostgreSQL · React/Vite/TypeScript (PWA) · Docker Compose · GitHub Actions. Geplant für weitere Dienste: PowerShell 7.

## Betrieb

- Docker Compose (`deploy/docker-compose.yml`), Konfiguration über `deploy/.env` (Vorlage: `deploy/.env.example`), Secrets als Dateien auf dem Host
- Veröffentlichung hinter einem Reverse Proxy, an dem TLS endet
- Für den Betrieb genügt der Ordner `deploy/` (z. B. per Git-Sync eines Docker-Verwaltungswerkzeugs ab Branch `main`). Das Image kommt fertig aus der GitHub-Registry (`ghcr.io/extrempro/werkbank`, für `linux/amd64`). Eine neue Version läuft erst, wenn du das neue Image holst und neu bereitstellst, siehe [`deploy/README.md`](deploy/README.md)
- Welche Version läuft, steht in der Werkbank auf der Seite „Konto“

## Mitmachen

Beiträge sind willkommen, siehe [`CONTRIBUTING.md`](CONTRIBUTING.md) und [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).
Sicherheitslücken bitte **nicht** als Issue melden, sondern wie in [`SECURITY.md`](SECURITY.md) beschrieben.

## Lizenz

[MIT](LICENSE)
