# Sicherheitsnachweis – OWASP ASVS Stufe 2

> **Stand:** 05.12.2026, Version 0.236.0 mit den Korrekturen der Nachprüfung (alle Bereiche: Kern, M365-Konfiguration, Lizenzverwaltung, Evergreen, IT-Budget, IT-Projekte, Dokumentation, IT-Bestand, Gerätezuordnung, IT-Monitoring mit FortiGate und NetBird, IT-Tools, Tickets, Rückmeldungen, Verwaltung).
> **Grundlage:** OWASP ASVS **5.0.0** (Mai 2025), Stufe 2. Verweise auf einzelne Anforderungen im Format `v5.0.0-<Kapitel>.<Abschnitt>.<Anforderung>`.
> **Letzte Prüfung:** Nachprüfung am 05.12.2026 mit unabhängigem Prüfer über alles, was seit 0.125.1 dazugekommen ist, siehe [Nachprüfung vom 05.12.2026](#nachprüfung-vom-05122026). Erstprüfung über alle Kapitel V1–V17 am 24.11.2026, siehe [Prüfung vom 24.11.2026](#prüfung-vom-24112026). Die Übersicht nach Themen beschreibt die Maßnahmen. Wo sie noch von `Werkbank.Admin` spricht, gilt heute: Verwaltung über die Admin-Gruppe in Entra, die übrigen Rechte als Stufen je Bereich in der Werkbank.

Status: ✅ umgesetzt und getestet · ⚠️ teilweise · ❌ offen · n/a nicht anwendbar

## Übersicht nach Themen

| Thema | Maßnahmen (umgesetzt durch) | Nachweis (getestet durch) | Status |
|---|---|---|---|
| **Authentifizierung** | Nur Microsoft Entra ID, OIDC Authorization Code Flow mit PKCE über MSAL, vertraulicher Client mit Zertifikat (bevorzugt) oder Secret aus Docker-Secrets; Prüfung von Mandant (`tid`), Objekt-ID und Gruppen (Zugang, Admin); „Zuweisung erforderlich“ in Entra; MFA über Conditional Access (`backend/werkbank/core/auth.py`, `docs/entra-setup.md`) | `tests/test_auth.py`: Entra-Ablauf, falscher Mandant, ohne Rolle, Fehlerantwort, fehlender Anmeldevorgang | ✅ (MFA: Entra-Konfiguration) |
| **Kein eigener Passwortspeicher** | Keine lokalen Konten, keine Passwörter in der Werkbank | – | ✅ |
| **Test-Zugang** | Test-Login nur bei `ENVIRONMENT=test/development`, sonst Startabbruch; in Produktion nicht eingebunden (`config.py`, `auth.py`, `main.py`) | `test_test_login_not_allowed_in_production`, `test_test_login_hidden_when_disabled` | ✅ |
| **Sitzungen** | Serverseitig; Zufallstoken (256 Bit) im Cookie `__Host-werkbank` (`Secure`, `HttpOnly`, `SameSite=Lax`, `Path=/`); in der Datenbank nur SHA-256-Hash; Leerlauf 30 min, höchstens 8 h; Abmelden löscht serverseitig (`core/sessions.py`) | `test_session_token_not_stored_in_plain_text`, `test_idle_timeout`, `test_logout_ends_session`, `test_session_ended_during_request_is_401`, `test_doku_sitzung.py` | ✅ |
| **Erneute Anmeldung für Verwaltung (Step-up)** | Verwaltung nur, wenn die Anmeldung höchstens `STEP_UP_MINUTES` alt ist (`require_recent_login` in `core/deps.py`); sonst 403 mit Hinweis, die Oberfläche bietet die erneute Anmeldung an (`prompt=login`). Der Claim `auth_time` von Entra wird ausgewertet, wenn vorhanden | `tests/test_step_up.py`, `AdminPage.test.tsx` | ✅ (`auth_time`: Entra-Konfiguration) |
| **Sitzungswechsel bei Anmeldung** | Jede Anmeldung beendet die vorherige Sitzung des Browsers und vergibt ein neues Token (`core/auth.py`) | `test_new_login_replaces_old_session` | ✅ |
| **Sitzungen verwalten** | Konto › Angemeldete Geräte: nur eigene Sitzungen sichtbar und beendbar (Objekt-Prüfung `user_id`), die laufende nur über „Abmelden“; „Auf allen anderen Geräten abmelden“ löscht alle übrigen Sitzungen serverseitig samt daran hängender Daten (z. B. Admin-Token der Gerätezuordnung); CSRF-Schutz über die Origin-Prüfung; Audit (`core/account_sessions.py`) | `test_account_sessions.py`, E2E `konto.spec.ts` | ✅ |
| **Zugriffskontrolle** | Rollenprüfung serverseitig bei jeder Anfrage (`require_roles`), Navigation nur Komfort; Audit-Log und Rollenübersicht nur Admin (`core/deps.py`, `core/audit_api.py`) | `test_role_check`, `test_audit_forbidden_for_other_roles`, E2E `verwaltung.spec.ts` | ✅ |
| **Objektberechtigung** | M365-Konfiguration: Lesen nur mit `Config.Reader`/`Config.Reviewer`, Bewerten nur `Config.Reviewer`, Abruf anstoßen nur `Werkbank.Admin`; die Daten sind mandantenweit, keine Objekte einzelner Personen (`modules/m365_config/api.py`) | `tests/test_m365_api.py`, E2E `m365.spec.ts` | ✅ |
| **CSRF** | Verändernde Anfragen nur mit eigener Origin bzw. eigenem Referer (`core/csrf.py`), zusätzlich `SameSite=Lax` | `test_post_without_origin_is_rejected`, `test_post_with_foreign_origin_is_rejected` | ✅ |
| **Weiterleitungen** | Nach der Anmeldung nur relative Pfade innerhalb der Werkbank (`_safe_return_to`) | `test_open_redirect_is_prevented` | ✅ |
| **Eingabevalidierung** | Pydantic-Modelle und Query-Grenzen (Längen, Wertebereiche) für alle Parameter | Tests der Endpunkte | ✅ |
| **Größe von Anfragen** | Jeder Anfragekörper ist begrenzt (`REQUEST_BODY_MAX_MB`, Standard 8 MB), auch ohne Anmeldung und ohne ehrliche Längenangabe; Datei-Endpunkte melden ihre eigene, höhere Grenze an (`core/bodylimit.py`, `allow_body`) | `tests/test_bodylimit.py` (413 für JSON und gestückelte Körper, eigene Grenze der Datei-Endpunkte, jeder Endpunkt mit `request.stream()` meldet seine Grenze an) | ✅ |
| **Ausgabekodierung / XSS** | React kodiert Ausgaben, keine HTML-Darstellung von Nutzertexten, kein `dangerouslySetInnerHTML`; CSP ohne `unsafe-inline` | Semgrep (XSS-Regeln), CodeQL | ✅ |
| **Excel-Export** | Texte als Inline-Text, nie als Formel (`core/xlsx.py`); Export wird protokolliert, `Cache-Control: no-store` | `test_safe_cell`, `test_audit_export_is_excel_and_logged` | ✅ |
| **Sicherheits-Header** | CSP (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'` u. a.; `script-src 'self' 'wasm-unsafe-eval'` nur für die selbst gehostete QR-Erkennung der Gerätezuordnung, kein `unsafe-eval` für JavaScript), `Permissions-Policy` mit `camera=(self)` (Kamera nur für die eigene Herkunft, Mikrofon, Ort und Zahlung aus), `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, COOP/CORP (`security.py`); HSTS am Reverse Proxy | `test_security_headers_present`, `test_security_headers_on_frontend` | ✅ (HSTS: Proxy-Konfiguration) |
| **API-Dokumentation** | OpenAPI/Swagger in Produktion abgeschaltet | `test_api_docs_disabled` | ✅ |
| **Kommunikation** | TLS am Reverse Proxy; Container nur an `BIND_IP` gebunden; Proxy-Header nur von `TRUSTED_PROXY_IPS` | Docker-Smoke-Test | ⚠️ HTTPS-Tests folgen |
| **Datenbank** | Nur internes Docker-Netz, Passwort als Docker-Secret, ORM ohne zusammengesetzte SQL-Strings | Backend-Tests gegen PostgreSQL | ✅ |
| **Protokollierung** | Audit-Log nur anhängend (Datenbank-Trigger gegen UPDATE/DELETE/TRUNCATE, Ausnahme nur die Aufbewahrungsfrist); Anmeldung, Ablehnung mit Grund, Abmeldung, Export; IP gekürzt (`core/audit.py`, Migration 0001) | `test_audit_update_is_rejected`, `…delete…`, `…truncate…`, `test_audit_entry_is_written` | ✅ |
| **Abruf aus dem Tenant** | Eigene App-Registrierung nur mit Zertifikat; Zugriff nur auf `https://graph.microsoft.com` (Adressen aus Antworten werden geprüft, keine Weiterleitungen); keine Änderung von Tenant-Einstellungen; Fehlertexte gekürzt; Abruf im Audit-Log (`modules/m365_config/utcm.py`, `collector.py`) | `tests/test_m365_collector.py` | ✅ |
| **Evergreen** | Lesen nur mit `Evergreen.Reader` oder `Evergreen.Editor`; anlegen, Notizen, abschließen und wieder öffnen nur `Evergreen.Editor` (serverseitig je Endpunkt); Statuswechsel nur über diese Endpunkte mit Prüfung des Ausgangsstatus (409); Eingaben mit Längengrenzen (Titel 500, Notiz 4000, Text 20 000); Software und Status als feste Werte; Texte nur als Text ausgegeben; jede Änderung im Audit-Log (`modules/evergreen/`) | `tests/test_evergreen_api.py`, E2E `evergreen.spec.ts` | ✅ |
| **Nachrichtencenter** | Abruf nur lesend mit der Collector-App; HTML der Meldungen wird vor dem Speichern in reinen Text umgewandelt (Skripte entfallen), Ausgabe als Text; lesbar nur mit Evergreen-Rolle (`modules/evergreen/message_center.py`) | `tests/test_evergreen_messages.py` | ✅ |
| **Einstellungen in der Verwaltung** | Nur `Werkbank.Admin` kurz nach einer Anmeldung (Step-up); Eingaben geprüft (Servername ohne Protokoll, Adressen und Namen ohne Zeilenumbrüche gegen Header-Injektion); das SMTP-Passwort liegt mit Fernet (AES-128-CBC, HMAC-SHA256) verschlüsselt in der Datenbank, der Schlüssel als Docker-Secret `settings_key`; es wird nie ausgegeben oder protokolliert und nur über STARTTLS/TLS mit Zertifikatsprüfung verwendet; Testmail nur an die eigene Adresse; Änderungen im Audit-Log (`core/admin_settings.py`, `core/app_settings.py`, `core/mail.py`) | `tests/test_admin_settings.py`, E2E `verwaltung.spec.ts` | ✅ (Versand an einen echten Server nur mit nachgestelltem Versand getestet) |
| **Rückmeldungen** | Senden nur angemeldet, höchstens 10 je Stunde und Person; Text ohne Steuerzeichen (nur als Text ausgegeben), Seite nur als Pfad der Werkbank (kein `//`, kein `\\`), technische Angaben gekürzt und ohne Zeilenumbrüche (Log- und Darstellungs-Injection), Bildschirmfoto nur PNG/JPEG/WebP am Inhalt geprüft bis 300 KB, nur bei Fehlern; Lesen fremder Rückmeldungen und des Bilds nur `Werkbank.Admin` (sonst 404/403), Bild mit festem Typ, `nosniff`, `no-store`; Benachrichtigungen ohne Inhalt; Audit ohne Texte (`modules/feedback`) | `tests/test_feedback.py`, `feedback.test.tsx`, E2E `konto.spec.ts` | ✅ |
| **Doku: Log Injection** | Code-Scanning-Fund #18 (`doku/collab.py`): Das Protokoll nennt bei abgelehnten Nachrichten nur noch eine feste Fehlerart und die Kennung der Seite, beim Ablehnen von Inhalt keinen Fehlertext mehr (0.151.0) | `test_doku_*.py` | ✅ |
| **Doku: Übersicht** | `GET /api/doku/overview` nur mit Doku-Rolle und nur aus Seiten, die die Person lesen darf (Rechteprüfung wie im Baum); Erwähnungen nur mit eigener Kennung; `changes` und `limit` nur aus festen Werten (0.163.0) | `test_doku_overview.py` | ✅ |
| **Startseite: Was ist passiert?** | `/api/catchup` liefert nur Benachrichtigungen der eigenen Person, beim Lesen nach den Rollen der laufenden Sitzung gefiltert, und Doku-Seiten mit Leserecht; keine Zahlen aus nicht lesbaren Bereichen; Zeitraum nur aus festen Werten, Bereich höchstens 64 Zeichen; `PUT`/`POST` mit CSRF-Prüfung; Ziele im Browser nur als Pfade in der Werkbank (`safeLink`) (0.164.0) | `test_catchup.py`, `test_doku_overview.py`, `CatchupPage.test.tsx` | ✅ |
| **Startseite: Aufgaben aus NetBird, Tickets, Doku** | NetBird nur mit `NetBird.Approver`; Tickets nur aus Bereichen mit Leserecht (Gruppenprüfung wie in den Tickets); Doku nur lesbare Seiten (0.164.0) | `test_catchup.py`, `test_tickets_tasks.py`, `test_doku_overview.py` | ✅ |
| **Ausgabe: Einmal-Link ohne Anmeldung** | Token aus `secrets.token_urlsafe(32)`, gespeichert nur als SHA-256, 14 Tage gültig, nur im Status „bereit“, nach Bestätigung, Abbruch oder neuem Link ungültig; Pfad `/api/public/ausgabe/{token}` mit eigenem Ratelimit (wie Anmeldung), Origin-Prüfung für POST, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`; Antwort nur Nummer, Name, Geräte, Zubehör, Nutzungsregeln; Bestätigung im Audit-Log mit IP (gekürzt). Unterschrift nur als PNG bis 200 KB, am Inhalt geprüft, Auslieferung nur mit Bestand-Rolle, `nosniff`, `no-store` (`modules/inventory/issues.py`) | `tests/test_inventory_issues.py`, `issues.test.tsx`, E2E `bestand.spec.ts` | ✅ |
| **Branding (Logos, Favicon, Name, Farbe, Mails)** | Ändern nur `Werkbank.Admin` kurz nach einer Anmeldung (Step-up), jede Änderung im Audit-Log; Bilder nur PNG und WebP (Favicon und Logo für Mails nur PNG), Fußzeile der Mails ohne Steuerzeichen, höchstens 1000 Zeichen, in Mails kodiert; Datenschutz-Link nur `https://` ohne Leerzeichen; höchstens 256 KB, Format und Abmessungen werden am Dateiinhalt geprüft, kein SVG; die Oberfläche verkleinert und wandelt Bilder vorab im Browser um (JPEG zu PNG), die Prüfung auf dem Server bleibt maßgeblich; Auslieferung mit festem Inhaltstyp und `nosniff`; Farbe nur als `#rrggbb`, Name ohne Steuerzeichen und nur als Text ausgegeben; die Oberfläche übernimmt nur Bildadressen der eigenen API. Lesen ist bewusst ohne Anmeldung möglich (Anmeldeseite) (`core/branding.py`, `frontend/src/branding.ts`) | `tests/test_branding.py`, `branding.test.ts`, E2E `verwaltung.spec.ts` | ✅ |
| **KI-Anbieter** | Einrichten nur `Werkbank.Admin` kurz nach einer Anmeldung (Step-up), Änderungen und Verbindungstests im Audit-Log ohne Schlüssel; Schlüssel mit Fernet verschlüsselt in der Datenbank, nie ausgegeben, nur über `https://` gesendet; Adresse geprüft (nur http/https, keine Zugangsdaten, keine Abfrageparameter), Weiterleitungen werden nicht verfolgt; der Verbindungstest gibt nur Erfolg oder eine feste Fehlermeldung zurück, nie die Antwort des Anbieters (kein Auslesen interner Dienste); an den Anbieter gehen nur Dienst, Bereich und Eigenschaftsname; Antworten werden gekürzt und ausschließlich als Text angezeigt (`core/ai.py`, `modules/m365_config/ai_texts.py`) | `tests/test_ai_texts.py`, `AiSettings.test.tsx`, E2E `verwaltung.spec.ts` | ✅ (gegen einen echten Anbieter nicht getestet) |
| **Empfehlungen (Secure Score)** | Abruf nur über die festen Adressen von Microsoft Graph mit der Collector-App, standardmäßig aus; Texte von Microsoft werden vor dem Speichern von HTML befreit und nur als Text angezeigt, Links nur mit `https://`; Lesen für `Config.Reader`/`Config.Reviewer`, Zuordnen und Lösen nur `Config.Reviewer`, beides im Audit-Log (`modules/m365_config/secure_score.py`, `recommendations_api.py`) | `tests/test_recommendations.py`, `RecommendationsPage.test.tsx`, E2E `m365.spec.ts` | ✅ (gegen den echten Dienst nicht getestet) |
| **IT-Tools** | Rechnen vollständig im Browser, keine Abfragen an den Server oder an fremde Dienste (CSP `connect-src 'self'` bleibt unverändert); Zufall für Kennwörter und UUIDs aus `crypto.getRandomValues`, ohne Modulo-Verzerrung; in der Adresszeile stehen nur Optionen, nie Kennwörter oder eingegebene Texte; Ausgaben nur als Text; Sichtbarkeit über die Rolle `Tools.User`; Favoriten, zuletzt genutzte Tools und Verlauf je Konto serverseitig nur für die eigene Person (Rolle und Eigentum geprüft), gespeichert werden nur Kennungen und die Einstellungen aus der Adresszeile (Schlüssel und Längen begrenzt, 200 Einträge, 90 Tage) (`frontend/src/tools/`, `backend/werkbank/modules/tools/account.py`) | `tools.test.tsx`, `account.test.ts`, `test_tools_account.py`, Tests der Rechenlogik je Tool, E2E `it-tools.spec.ts` | ✅ |
| **IT-Tools › HTML-Editor** | Vorschau nur in eigener Seite mit eigener Richtlinie (`sandbox allow-scripts` ohne `allow-same-origin`, Skript nur per Hash, kein `form-action`, kein `base-uri`, Bilder nur `data:` bzw. mit Internet `https:`), zusätzlich `sandbox`-Attribut am iframe; HTML nur über den eigenen `MessageChannel` der Vorschau (kein `postMessage` an `*`), Skripte, Meta-Weiterleitungen, `base` und Rahmen werden vor dem Einsetzen entfernt, Inline-Handler und `javascript:` verbietet die Richtlinie; Inhalt nie auf dem Server (`modules/tools/html_preview.py`, `frontend/src/tools/html-editor/`) | `test_tools_html.py`, `html.test.ts`, E2E `it-tools.spec.ts` | ✅ |
| **IT-Budget: Monatsposten aus einem Vertrag** | `POST /api/budget/contracts/{id}/monthly-items` nur mit `Budget.Editor` oder `Budget.Manager` serverseitig; nur monatliche Verträge, nur aktive Konten, Geschäftsjahr in festen Grenzen; legt nichts doppelt an (gleicher Name im Konto wird übersprungen); Nummern der Posten werden unter einer Datenbanksperre vergeben (eindeutig je Jahr); Audit `budget.monatsposten_angelegt` (`backend/werkbank/modules/budget/api.py`, `numbers.py`) | `test_budget.py` | ✅ |
| **IT-Budget: Import aus Excel** | Nur `Budget.Manager` serverseitig; Entwürfe sieht nur, wer sie hochgeladen hat; .xlsx bis 10 MB, auch ohne ehrliche Längenangabe nie mehr in den Speicher; Lesen ohne Zusatzpaket mit Grenzen für Einträge, entpackte Größe, Zeilen und Spalten (Zip-Bombe), XML mit DOCTYPE oder ENTITY wird abgelehnt (keine Entitäten, kein XXE); Formeln werden nie ausgewertet, nur ihr gespeicherter Wert gelesen; die Datei wird nicht gespeichert; Werte aus der Datei nur als Text dargestellt; jede Entscheidung im Audit-Log (`backend/werkbank/modules/budget/xlsx_read.py`, `excel_import.py`, `imports.py`) | `test_budget_import.py`, `imports.test.tsx`, E2E `budget-import.spec.ts` | ✅ |
| **IT-Projekte** | Rollen `Projekte.Reader` (lesen) und `Projekte.Editor` (ändern) serverseitig; Aufgaben, Jour Fixe und Anhänge immer über ihr Projekt geprüft (fremde Kennungen ergeben 404); die Auswahl am Budgetposten (`/api/projects/choices`, nur Name und Status) auch für Budget-Rollen; Eingaben ohne Steuerzeichen und mit Höchstlängen, Links nur https ohne Zugangsdaten (Server und Oberfläche); Protokolle in Markdown werden im Browser selbst zerlegt und nur als Text dargestellt, nie als HTML, Links darin nur https mit `rel="noopener noreferrer"`; PDF-Anhänge mit Prüfung des Dateianfangs, Höchstgröße auch ohne ehrliche Längenangabe, Ablage unter zufälligem Namen, Download nur als Anhang mit `nosniff` und `no-store`; Audit-Log ohne Namen von Personen (`backend/werkbank/modules/projects/`, `frontend/src/modules/projects/`). Seit 0.231.0 Rechte je Projekt (`projects/access.py`): jede Anfrage prüft Sichtbarkeit (sonst 404) und das Recht je Modul (sonst 403), Projektleitung für Einstellungen, Mitglieder, Ansprechpartner und Löschen; Suche, Doku-Verweise und Menü nur sichtbare Projekte. Nachweise: Art am Inhalt (PDF, PNG, JPEG, .eml, .msg mit OLE-Kennung), sonst 415, Höchstgröße auch ohne Längenangabe, Ablage unter zufälligem Namen; Ansehen nur PDF (CSP `default-src 'none'; object-src 'self'; frame-ancestors 'none'`) und Bilder (Sandbox), Mails als reiner Text vom Server (HTML nur als Text), sonst Download als `application/octet-stream`, immer `nosniff` und `no-store` | `test_projects.py`, `test_projects_team.py`, `projects.test.tsx`, E2E `projekte.spec.ts` | ✅ |
| **Dokumentation** | App-Rollen `Doku.Nutzer` und `Doku.Admin`; jede Seite wird im Server über Arbeitsbereich und eigene Rechte geprüft (auch Unterseiten, Suche, Versionen, Rechte), Baustein „Bitwarden-Einträge“ nur mit https-Links, Name und Hinweis ohne Steuerzeichen und mit Höchstlängen, höchstens 20 Einträge, keine weiteren Felder (`vault_items`); geöffnet wird nur ein Link auf die eingestellte Tresor-Adresse (https, ohne Zugangsdaten), mit `noopener noreferrer`, keine Abfrage des Tresors durch den Server; Emoji an Seiten und Arbeitsbereichen nur als genau ein Emoji aus den Emoji-Zeichenbereichen (`clean_icon`, sonst 422), Ausgabe nur als Text; fremde Seiten 404, nur Lesen 403, Verwaltung ohne Inhalte; Inhalt nur als JSON des Editors mit Positivliste der Bausteine und Eigenschaften, Grenzen für Tiefe, Bausteine und Text, nie HTML; Links nur `https:`, `mailto:` und Pfade der Werkbank mit festem `rel="noopener noreferrer nofollow"` (Server und Oberfläche); Speichern mit Revision gegen das Überschreiben fremder Änderungen; Live-Bearbeitung über WebSocket nur mit Sitzung und passender Herkunft (`Origin`), Rechte im Server je Verbindung (Lesen: eigene Änderungen werden verworfen), Namen der Anwesenheit vom Server, Nachrichten höchstens 2 MB, gespeicherter Inhalt mit derselben Positivliste, Neuverbinden bei geänderten Rechten, kein Abgleich zwischen Tabs; Kommentare nur mit Leserecht (nicht im Archiv), Löschen nur eigener, Erwähnungen nur von Personen mit Leserecht (im Server geprüft), Benachrichtigungen ohne Inhalt; Verweise und Live-Bausteine speichern nur Art, Nummer und Filter, Titel und Daten löst der Server je Person nach den Rechten des Zielbereichs auf (ohne Recht keine Angaben), Rückverweise nur auf lesbare Seiten; Bestätigung für Sperren, Wiederherstellen und Löschen; Audit ohne Inhalte (`backend/werkbank/modules/doku/`, `frontend/src/modules/doku/`) | `test_doku.py`, `test_doku_live.py`, `test_doku_live_racks.py`, `test_doku_d3.py`, `doku.test.tsx`, `d3.test.tsx`, E2E `doku.spec.ts` | ✅ |
| **IT-Bestand** | Rollen `Bestand.Reader` (lesen) und `Bestand.Editor` (ändern) serverseitig; Eingaben ohne Steuerzeichen und mit Höchstlängen, Kennungen der Stammdaten werden geprüft; Seriennummer und Inventurnummer eindeutig (Datenbank-Index für die Inventurnummer); Ausmustern nur mit Pflichtangaben, bei Arten mit Datenträger nur mit Bestätigung der Löschung; Verlaufstexte erzeugt der Server, Darstellung nur als Text; Suche mit maskierten LIKE-Platzhaltern; Grundrisse nur als PNG, JPEG oder WebP mit Prüfung am Inhalt und Größengrenze, Auslieferung mit `no-store`, `nosniff` und Sandbox-CSP, nur für Bestand-Rollen; Raumlage serverseitig geprüft; Löschen nur leerer Ebenen; Stellen und Arbeitsplätze nur mit Bearbeiterrolle; Personensuche in Entra nur für `Bestand.Editor`, Suchtext ohne Anführungszeichen und Backslash, Adressen nur zu Microsoft Graph; Objekt-ID der Person geprüft (UUID); Einzelarbeitsplatz höchstens eine Stelle und Gerät höchstens an Stelle oder Arbeitsplatz (serverseitig und Datenbank-Prüfung); Nummernkreis-Präfix mit fester Zeichenmenge; NinjaOne nur über feste Regionen-Hosts mit https, Secret verschlüsselt (Fernet, `settings_key`) und nie ausgegeben, Antworten von NinjaOne geprüft und gekürzt, nur lesender Scope; Vorgänge nur für `Bestand.Editor` änderbar, Entscheidungen serverseitig geprüft; Verleih nur für `Bestand.Editor`, Person und Mailadresse liest der Server selbst aus Entra (Objekt-ID geprüft, keine Adresse vom Client), Nachrichten an die Person nur mit Verleihnummer und Datum (Mail-Teile kodiert, Teams nur über den eingetragenen Workflow), ein Gerät höchstens einmal offen verliehen (Teilindex); Tickets an Verleih, Ausgabe und Rückgabe: Verknüpfen und Lösen nur `Bestand.Editor`, nur Tickets aus lesbaren Bereichen (sonst 404), fremde Tickets am Vorgang nur mit Nummer, Vorschläge nur aus lesbaren Bereichen, Notizen im Ticket intern, „Als gelöst markieren“ über die Ticket-Schnittstelle mit deren Rechten und Schutz vor gleichzeitigen Änderungen; Statistik nur lesend für Bestand-Rollen, nur Zahlen ohne Personen; Abgleich mit Entra nur lesend, bei Fehlern ohne Änderungen, neue Person einer Stelle aus einem Vorgang liest der Server selbst aus Entra (nur aktive Konten); Lenovo PSREF nur an die feste Adresse `https://psrefapi.lenovo.com` und die Lenovo Support-API nur an `https://supportapi.lenovo.com/v2.5/warranty` (nur geprüfte Seriennummern, Client-ID verschlüsselt) ohne Weiterleitungen und mit Zeitlimit, gesendet nur ein geprüftes MTM (zehn Zeichen A–Z/0–9), Antworten geprüft, HTML-Zeichen aufgelöst und Tags entfernt, gekürzt und nur als Text dargestellt, Links nur zu `https://psref.lenovo.com/`; Audit-Log ohne Personendaten (`backend/werkbank/modules/inventory/`, `frontend/src/modules/inventory/`) | `test_inventory.py`, `inventory.test.tsx`, `locations.test.tsx`, `test_inventory_staff.py`, `staff.test.tsx`, `test_inventory_ninja.py`, `test_inventory_psref.py`, `test_inventory_lenovo.py`, `test_inventory_loans.py`, `test_inventory_ticket_links.py`, `test_inventory_entra.py`, `test_inventory_statistics.py`, `statistics.test.tsx`, `loans.test.tsx`, `cases.test.tsx`, `ticketLinks.test.tsx`, E2E `bestand.spec.ts`, `bestand-tickets.spec.ts` | ✅ |
| **Gerätezuordnung** | Rolle `Geraete.Zuordnung` serverseitig für alle Endpunkte; Schreiben bei Microsoft nur delegiert mit dem Admin-Konto der Person (zweiter Autorisierungscode-Flow mit PKCE über MSAL auf dem Server, `state` an die Sitzung gebunden, Mandant des Kontos geprüft), keine Anwendungsberechtigung mit Schreibrecht; nur das Zugriffstoken wird gespeichert, verschlüsselt (Fernet, `settings_key`), an die Sitzung gebunden (Löschen mit der Sitzung), höchstens 60 Minuten, kein Aktualisierungstoken, Cookie `__Host-` für den Rückweg; QR-Code serverseitig neu geprüft (Länge ≤ 4096, entpackt ≤ 16 KB, Pflichtfelder, strenge Prozent-Dekodierung), Gerätedaten (deviceLink) nie im Log, Audit oder in Antworten, wartend verschlüsselt und nach Freigabe, Verwerfen oder 24 Stunden gelöscht; Richtlinie nur aus der Liste von Microsoft (Name nicht vom Client); Duplikatsperre vor dem Import; Graph nur unter `https://graph.microsoft.com`, Folgeseiten nur mit diesem Präfix, 429 mit `Retry-After` höchstens dreimal, Fehlertexte für die Oberfläche fest hinterlegt; Intune-Link nur mit geprüfter GUID; Test-Admin nur in Test/Entwicklung; Audit je Gerät (`backend/werkbank/modules/devices/`, `frontend/src/modules/devices/`) | `test_devices_devicelink.py`, `test_devices_api.py`, `test_devices_graph.py`, `devices.test.tsx`, E2E `geraete.spec.ts` | ✅ (App-Zugriff auf `tenantAssociatedDevices` im Tenant prüfen) |
| **Verwaltung › Berechtigungen** | Einlass nur für Mitglieder der Zugangs- oder Admin-Gruppe, geprüft bei der Anmeldung im Namen der Person (`/me/checkMemberGroups`, nur die zwei konfigurierten Gruppen, Fehler = Ablehnung); Verwaltung nur über die Admin-Gruppe, nie aus der Werkbank vergebbar; Lesen und Ändern der Rechte nur `Werkbank.Admin` mit frischer Anmeldung; nur bekannte Bereiche und Stufen (422), Rechte gelten bei jeder Anfrage aus der Datenbank (Entzug wirkt sofort); Profile und Abweichungen: Rollen werden serverseitig aus beiden berechnet, Begründungen höchstens 200 Zeichen und nur als Text angezeigt, Löschen eines Profils entzieht niemandem unbemerkt Rechte (Stufen bleiben als Abweichung), Vorschau vor dem Ändern; Profil-Endpunkte, Freigaben für die Vorschau und Export nur `Werkbank.Admin` mit frischer Anmeldung, Export im Audit-Log; Projekte und Arbeitsbereiche in der Vorschau nur als Zahl; jede Änderung mit vorher/nachher im Audit-Log; Aufnahme aus Entra nur über die Objekt-ID und serverseitige Abfrage des Namens (`backend/werkbank/core/permissions*.py`, `core/permission_grants.py`, `core/profiles.py`, `core/groups.py`) | `test_permissions.py`, `test_permission_profiles.py`, `test_step_up.py`, `AdminPage.test.tsx`, E2E `verwaltung.spec.ts` | ✅ |
| **IT-Monitoring (NetBox)** | Rolle `Monitoring.Reader` oder `Werkbank.Admin` serverseitig; Zugriff auf NetBox nur auf die eine in der Verwaltung eingetragene https-Adresse (Admin, frische Anmeldung), ohne Weiterleitungen, mit Zeitlimit und Seitenbegrenzung, Zertifikatsprüfung immer an (optional eigenes CA-Zertifikat statt Abschalten); API-Token verschlüsselt (`settings_key`), nie ausgegeben, nicht im Audit-Log; DNS-Abfragen nur an die festen öffentlichen Resolver der IT-Tools (https, Port 443, nur öffentliche Adressen); Werte aus DNS und NetBox nur als Text dargestellt, Links nach NetBox nur mit https (`backend/werkbank/modules/monitoring/`) | `test_monitoring.py`, `DnsCheckPage.test.tsx`, `NetboxSettings.test.tsx`, E2E `monitoring.spec.ts` | ✅ |
| **IT-Budget: Ansprechpartner** | Personenbezogene Angaben zu Ansprechpartnern nur für `Budget.Editor` und `Budget.Manager` (serverseitig auf jeder Route, auch Partnerliste, Vertragsangabe und Suche; `Budget.Reader` 403 bzw. ohne Angaben); Eingaben einzeilig ohne Steuerzeichen, E-Mail, Telefon und Web (nur https) per Muster geprüft, Zuständigkeiten nur aus fester Liste, Zuordnung nur zu Verträgen des Partners; Links nur `mailto:`, `tel:` und `https:` mit `rel="noopener noreferrer"`; Texte nur als Text dargestellt; Löschen mit Bestätigung; Audit ohne Werte (0.171.0) (`backend/werkbank/modules/budget/contacts.py`) | `test_budget_contacts.py`, `budget.test.tsx`, E2E `budget.spec.ts` | ✅ |
| **Lizenzverwaltung** | Rolle `Lizenzen.Verwaltung` serverseitig auf jeder Route (`/api/licensing`), andere Rollen und Admins ohne Recht 403; der Lizenz-Verwalter liest im Tenant Lizenzen, Benutzer, Dienststatus und Nutzung, Zertifikate und Secrets bleiben bei `Tenant.Reader` (403); Eingaben einzeilig ohne Steuerzeichen und mit Höchstlängen, Objekt-IDs als GUID geprüft, Verweise auf Organisation und Paket geprüft (422); Entra nur lesend über die Collector-App (Gruppe per Objekt-ID, Suche über `$search` mit maskiertem Begriff); Verlauf und Audit ohne Namen der Personen auf Stellen; Abgleich im Worker nur lesend, Mitglieder der Gruppen nur für den Lizenz-Verwalter sichtbar; Glocke ohne Inhalte in Mail, Teams und Push; Excel-Import: nur `.xlsx` (415 sonst), höchstens 10 MB, Archiv- und XML-Schutz wie beim Budget-Import, Datei wird nicht gespeichert, Zellen einzeilig und begrenzt, höchstens 3000 Zeilen je Blatt und 20 Blätter; Kontingente nur für Organisationen mit Zählweise „Kontingente“; Block „Lizenz“ im IT-Bestand mit Bestand-Rolle, Verweis in die Lizenzverwaltung nur für den Lizenz-Verwalter, Suche nach Stellen im IT-Bestand nur für ihn (Platzhalter maskiert, höchstens 20 Treffer) | `tests/test_licensing.py`, `tests/test_licensing_import.py` | ✅ |
| **IT-Monitoring (FortiGate)** | Rollen `FortiGate.Reader` (lesen, Excel-Export) und `FortiGate.Editor` („Jetzt abrufen“) serverseitig auf jeder Route, unabhängig von `Monitoring.Reader`, Admins ohne Recht 403; Verwaltung nur `Werkbank.Admin` mit frischer Anmeldung; nur der Server spricht mit den Geräten, nur GET, nur die je Gerät eingetragene https-Adresse ohne Pfad, Benutzerangaben, Abfrage oder Fragment (keine SSRF über Pfade), ohne Weiterleitungen, Zeitlimit 20 s, Antworten höchstens 40 MB, TLS-Prüfung immer an (optional eigenes CA-Zertifikat oder je Gerät ein bestätigtes Zertifikat: nur dieses eine wird als Vertrauensanker geladen, TLS ab 1.2, Laufzeit geprüft, Prüfung beim Verbindungsaufbau vor dem Token; Bestätigung nur nach erneutem Abruf mit gleichem Fingerabdruck, abgelaufene abgelehnt, Adresswechsel entfernt sie, Audit; kein Schalter zum Abschalten der Prüfung, 0.165.0); API-Tokens und FortiAnalyzer-Schlüssel verschlüsselt (`settings_key`), nie ausgegeben; Gerätenamen nur `[A-Za-z0-9._-]`; Texte aus den Geräten nur als Text dargestellt; CSV und Aufräumliste (nur gewählte, serverseitig erneut geprüfte Objekte, höchstens 2000) gegen Formel-Einschleusung geschützt und im Audit; Ausnahmen zu Befunden nur mit `FortiGate.Editor`, Befund serverseitig neu berechnet (kein vom Browser gelieferter Fingerabdruck), Begründung Pflicht, Frist nur 6/12 Monate oder unbegrenzt, Bestätigung und Audit, automatisches Entfernen im Audit; Prüfregeln nur Admin, Zonennamen nach festem Muster, Audit mit vorher/nachher; Pfad-Analyse nur mit `FortiGate.Reader`, Eingaben streng geprüft (IPv4, Protokoll aus fester Liste, Port 1–65535, Gerät nur aus der eigenen Liste), Gegenprüfung nur als GET an die eingetragenen Geräte; FortiAnalyzer nur über die eingetragene https-Adresse mit denselben Schutzmaßnahmen (keine Weiterleitungen, TLS-Prüfung, Zeit- und Größenlimit), auch hier optional ein bestätigtes Zertifikat nach denselben Regeln (vor dem Schlüssel geprüft, gespeichert in den Einstellungen, Adresswechsel entfernt es, Audit, 0.170.0), JSON-RPC nur zur Log-Suche, Antworten gekürzt und nur als Text angezeigt; Vergleich nur von Ständen desselben Geräts; Entfernen eines Geräts mit Bestätigung; Aufbewahrung 1–36 Monate, Verkürzung mit Bestätigung und im Audit; Test-Endpunkt nur mit Test-Anmeldung (`backend/werkbank/modules/monitoring/fortigate/`) | `test_fortigate.py`, `test_fortigate_pin.py`, `fortigate.test.tsx`, E2E `fortigate.spec.ts` | ✅ |
| **IT-Monitoring (NetBird)** | Rolle `NetBird.Reader` serverseitig auf jeder Route, unabhängig von `Monitoring.Reader`, Admins ohne Recht 403; seit 0.248.0 NetBird-Bereiche: ohne `NetBird.Admin` filtert der Server Übersicht, Peers, Netze, Dienste, Richtlinien, Befunde, Ereignisse und Änderungen auf die freigegebenen Bereiche (Freigabe je Profil oder Person, „Lesen“ oder „Bestätigen“), Parameter `bereich` nur Ziffern (422/403/404), Peers und Änderungen außerhalb 404, fremde Bereiche („Andere Bereiche einsehen“) nur lesend und Peers nur mit Namen, Bestätigen nur in Bereichen mit „Bestätigen“ (sonst 403/404), Server-Komponenten, Setup-Keys, Export und Abruf nur mit Sicht auf alle Peers; Pflege der Bereiche nur `NetBird.Admin` mit frischer Anmeldung, im Audit; Benachrichtigungen nur an Personen mit Freigabe im Bereich des Objekts; „Jetzt abrufen“ und Excel-Export zusätzlich nur `Werkbank.Admin`; Verwaltung nur `Werkbank.Admin` mit frischer Anmeldung; nur der Server spricht mit NetBird, nur GET, nur die eingetragene https-Adresse ohne Pfad, Benutzerangaben, Abfrage oder Fragment (keine SSRF über die Adresse), ohne Weiterleitungen, Zeitlimit 20 s, Antworten höchstens 40 MB, TLS-Prüfung immer an; API-Token verschlüsselt (`settings_key`), nie ausgegeben; Peer-ID in Pfaden auf 64 Zeichen begrenzt; HTTPS-Prüfung nur der Domains aus NetBird (Domain-Muster geprüft, nur Port 443, keine Weiterleitungen, Inhalt nicht gelesen, Zeitlimit), TCP nur zu Signal/Relay aus der Verwaltung (Host:Port-Muster), Ping nur zu IP-Adressen aus NetBird mit festen Argumenten ohne Shell; Passwörter und PINs der Dienste werden nicht gespeichert; Bestätigen von Änderungen serverseitig nur mit `NetBird.Approver` (zusätzlich zu `NetBird.Reader`), einmalig (409 bei erneutem Versuch), Person und Zeitpunkt vom Server, Kommentar begrenzt und nur als Text dargestellt, im Audit; Verkürzen der Aufbewahrung mit Bestätigungsdialog; Mail und Teams für kritische Änderungen nur als Sammelnachricht ohne Inhalt; CrowdSec: Local API nur mit http/https-Adresse ohne Pfad, Benutzerangaben, Abfrage (Admin-Eintrag), nur GET `/v1/decisions`, ohne Weiterleitungen, Zeit- und Größenlimit, Bouncer-Schlüssel verschlüsselt und nie ausgegeben (http nur mit Warnung in der Maske); aus dem Zugriffsprotokoll nur Zähler je Dienst und Stunde, höchstens 30 Seiten je Abruf; Setup-Keys ohne Schlüssel, Ereignisse nur mit fester Liste von Angaben (keine Verbindungsadressen, Seriennummern, Schlüssel); Art und Zeitraum des Ereignisprotokolls nur aus festen Werten, Seitengröße begrenzt; Filter nur aus festen Listen; Texte aus NetBird nur als Text dargestellt; CSV gegen Formel-Einschleusung geschützt und im Audit; Test-Endpunkt nur mit Test-Anmeldung (`backend/werkbank/modules/monitoring/netbird/`) | `test_netbird.py`, `test_netbird_areas.py`, `test_migration_0133.py`, `netbird.test.tsx`, `netbird/areas.test.tsx`, E2E `netbird.spec.ts`, `netbird-bereiche.spec.ts` | ✅ |
| **IT-Monitoring (Zabbix)** | Rolle `Monitoring.Reader` oder `Werkbank.Admin` serverseitig; seit 0.247.0 Monitoring-Bereiche: ohne `Monitoring.Admin` filtert der Server Übersicht, Hosts, Probleme, Wartungen und Berichte auf die Hosts der freigegebenen Bereiche (Freigabe je Profil oder Person, „Lesen“ oder „Nur Berichte“, „Andere Bereiche einsehen“ nur lesend), Parameter `bereich` nur Ziffern (403 ohne Freigabe, 404 unbekannt), Hostdetail außerhalb 404, Geräte ohne Host, Markieren und Zuordnen nur mit Sicht auf alle Hosts; Pflege der Bereiche nur `Monitoring.Admin` mit frischer Anmeldung, im Audit; Benachrichtigung je Bereich nur an Personen mit „Lesen“, ohne Host- oder Problemnamen, Verbindungsseite und Zuordnung nur `Werkbank.Admin` (Speichern mit frischer Anmeldung); nur der Server spricht mit der API, nur die eine eingetragene https-Adresse, ohne Weiterleitungen, Zeitlimit 10 s, Antworten höchstens 20 MB, Zertifikatsprüfung immer an (optional eigenes CA-Zertifikat); API-Token verschlüsselt (`settings_key`), nie ausgegeben, nur im Header `Authorization: Bearer`, nie im Body; nur lesende Methoden, Warnung bei Rolle mit Platzhalter, Ablehn-Liste, Schreibrechten oder mehr als nötig und 30 Tage vor Ablauf des Tokens; Texte aus Zabbix nur als Text dargestellt; Sprung nach Zabbix nur mit Kennungen aus Ziffern; keine Quittierungs-Kommentare und Benutzernamen übernommen; Berichte: `Monitoring.Berichte` nur Summen je Standort oder Gruppe ohne Hostnamen und Auslöser (serverseitig weggelassen), CSV-Export gegen Formel-Einschleusung geschützt, CSV- und Druck-Export im Audit; Weiterleitungen nie gefolgt, Fehlermeldung nennt nur Host und Pfad des Ziels; Abgleich mit dem IT-Bestand: „bewusst nicht überwacht“ und Zuordnung von Hand nur mit `Bestand.Editor` zusätzlich (sonst 403), nur aktive Geräte, Zuordnung von Hand nur für Hosts ohne Seriennummer (sonst 409), Begründung höchstens 200 Zeichen, jede Aktion im Audit und im Verlauf des Geräts (`backend/werkbank/modules/monitoring/zabbix/`) | `test_monitoring_zabbix.py`, `test_monitoring_areas.py`, `test_migration_0132.py`, `zabbix.test.tsx`, `areas.test.tsx`, E2E `monitoring.spec.ts`, `monitoring-bereiche.spec.ts` | ✅ |
| **Aufbewahrung des Audit-Logs** | Löschen nach der eingestellten Frist (Standard 90 Tage) durch den Worker; der Trigger erlaubt DELETE nur mit Ankündigung in derselben Transaktion und nie für Einträge unter 30 Tagen; UPDATE und TRUNCATE bleiben gesperrt; die Bereinigung wird protokolliert (Migration 0013, `worker/tasks.py`) | `test_audit_purge_removes_only_entries_past_retention` | ✅ |
| **Suche** | `/api/search` nur angemeldet; Begriff 2 bis 100 Zeichen; Platzhalter der Datenbank werden maskiert; jedes Modul liefert nur Treffer, die die Person auf seinen Seiten sehen darf (Evergreen nur mit Evergreen-Rolle); Namen eingebundener Objekte in Doku-Seiten mit den Rechten der suchenden Person (`core/search.py`, `modules/*/search.py`) | `tests/test_search.py`, `tests/test_search_areas.py`, E2E `suche.spec.ts` | ✅ |
| **Aufgaben** | `/api/tasks` nur angemeldet; jedes Modul liefert nur, was die Rollen der Person erlauben (`core/tasks.py`, `modules/m365_config/tasks.py`) | `test_tasks_depend_on_role_and_state` | ✅ |
| **Gepflegte Angaben** | Nur `Config.Reviewer`; Längen begrenzt; Link nur mit `https://` (kein Skript-Link); Ausgabe als Text; Verlauf und Audit-Log (`modules/m365_config/api.py`) | `test_metadata_validation`, `test_metadata_update_history_and_audit` | ✅ |
| **Fehlerbehandlung** | Keine Stacktraces nach außen, Health-Endpunkte ohne Details | `test_health_ok`, `test_ready_with_database` | ✅ |
| **Rate-Limits** | Höchstzahl Anfragen pro Minute und Absender-IP für Anmeldung, API und Exporte, Antwort 429 mit `Retry-After`; Zähler nur im Arbeitsspeicher, begrenzte Größe (`core/ratelimit.py`) | `tests/test_ratelimit.py` | ✅ |
| **Hintergrundaufträge** | Worker ohne Port nach außen, gleiche Härtung wie der Web-Dienst; führt nur fest hinterlegte Auftragsarten aus; Fehler im Audit-Log; räumt abgelaufene Sitzungen und Anmeldevorgänge weg (`werkbank/worker/`) | `tests/test_worker.py`, Docker-Smoke-Test | ✅ |
| **IT-Bestand: Auswahl mit Suche** | `GET /api/inventory/lookup` nur mit Bestand-Rolle (`Reader`), Art als feste Liste (422 bei anderen), Suchbegriff höchstens 100 Zeichen und nur als Text verglichen (keine Muster, keine SQL-Teile), höchstens 20 Treffer; liefert nur, was die Seiten des IT-Bestands ohnehin zeigen. Beim Anlegen eines Arbeitsplatzes prüft der Server den Raum (Pflicht) und den Platz (beide Werte, 0 bis 100) | `tests/test_inventory_lookup.py`, `cases.test.tsx`, `staff.test.tsx`, E2E `bestand.spec.ts` | ✅ |
| **Navigation (Anheften, Zuletzt besucht)** | `/api/navigation` liefert und ändert nur Einträge der angemeldeten Person (keine ID in der Anfrage); gespeichert werden nur Pfade aus einer festen Liste erlaubter Seiten, die dieselbe Rollenlogik wie die Navigation nutzt (`core/navigation.py`); fremde Adressen, Detailseiten und Seiten ohne Rolle werden abgelehnt (422) bzw. bei Besuchen nicht gemerkt; beim Ausgeben wird erneut gefiltert, damit nach dem Entzug einer Rolle nichts mehr erscheint; höchstens 20 angeheftete und 10 zuletzt besuchte Seiten; Antworten mit `no-store`, der Service Worker speichert sie nicht | `tests/test_navigation.py`, `navigation.test.ts`, `nav.test.tsx`, E2E `navigation.spec.ts` | ✅ |
| **Profilbild** | Optional (`ENTRA_PROFILE_PHOTO`); Abruf nur des eigenen Bildes mit der delegierten Berechtigung `User.Read`, nur von `https://graph.microsoft.com`, Zeitlimit; nur JPEG/PNG (am Dateianfang geprüft), höchstens 512 KB; das Zugriffstoken wird nicht gespeichert; Auslieferung nur an angemeldete Personen mit festem Medientyp und `nosniff`; ein Fehler beim Abruf verhindert die Anmeldung nicht (`core/avatar.py`) | `tests/test_avatar.py`, E2E `konto.spec.ts` | ✅ (Abruf gegen Microsoft Graph nur mit nachgestellten Antworten getestet) |
| **Tickets: Assistent für neue Bereiche** | Befehle, Gruppe und Nachschlagen nur Ticket-Verwaltung (sonst 403), „Verbindung prüfen“ zusätzlich Bereichsverwaltung des Bereichs; Mailadresse nach festem Muster (422); die Werkbank erzeugt PowerShell nur als Text und führt nichts aus, keine Rechte in Exchange; alle Werte als PowerShell-Text in einfachen Anführungszeichen, `'` und U+2018 bis U+201B verdoppelt, Steuerzeichen (auch U+2028/2029) entfernt, Name der Gruppe ohne Steuerzeichen (422); Änderung der Gruppe im Protokoll | `test_tickets_mailbox_setup.py`, `wizard.test.tsx`, E2E `tickets-bereich-assistent.spec.ts` | ✅ |
| **Tickets: Leiste** | Einträge nur der eigenen Objekt-ID; Öffnen und Stern nur für Tickets aus Bereichen der Person (sonst 404), Ausgabe filtert bei jedem Abruf nach den aktuellen Bereichsrechten; Höchstzahl nur 5/10/15/25, Obergrenze 200 Einträge je Person (`backend/werkbank/modules/tickets/recent_api.py`) | `test_tickets_recent.py`, `ticketBar.test.tsx`, E2E `tickets.spec.ts` | ✅ |
| **Dateien und Anhänge** | Uploads durch Personen nur mit Prüfung am Dateianfang: Belege im IT-Budget (PDF, bis 15 MB) Dokumente in IT-Projekten (PDF, bis 20 MB) nur als Download und Nachweise in IT-Projekten (PDF, Bilder, Mails, bis 20 MB) mit Vorschau wie bei Ticket-Anhängen, Grundrisse im IT-Bestand (PNG/JPEG/WebP, bis 10 MB) mit eigener Sandbox-CSP, Fotos je Rack-Modell (PNG/JPEG/WebP, bis 1 MB, ebenso), Bilder in Doku-Seiten (PNG/JPEG, bis 3 MB, ebenso, Rechte der Seite, `test_doku_bilder.py`), Branding (PNG/WebP, bis 256 KB), Excel-Import (.xlsx, bis 10 MB). Anhänge aus Ticket-Mails: Typ über den Dateianfang (Positivliste je Postfach), Größengrenze, Ablage außerhalb des Webroots unter zufälligem Namen, Zugriff nur über das Ticket mit Bereichsprüfung; Download als Anhang, Vorschau nur für Bilder (Sandbox ohne Skripte) und PDF nach erneuter Prüfung des Dateianfangs, Text nur als Auszug, immer `nosniff` und `no-store` (`backend/werkbank/modules/tickets/preview.py`) | `test_tickets_mail.py`, `test_tickets_preview.py`, `tickets.test.tsx` | ✅ |
| **Browser-Speicher / PWA** | Service Worker cacht nur die App-Hülle, `/api` und `/auth` nie; Antworten unter `/api`, `/auth` und `/health` tragen `Cache-Control: no-store` (Browser und Proxys speichern sie nicht), außer Profilbilder und Branding mit eigener Regel; keine Fachdaten im lokalen Speicher (dort nur die gewählte Darstellung und die zuletzt gesehene Version der Neuigkeiten) | E2E `pwa.spec.ts` (Cache-Inhalt), Offline-Seite, `test_api_answers_are_never_stored` | ✅ |
| **Konfiguration und Container** | Container ohne Root, schreibgeschütztes Dateisystem, keine Capabilities, `no-new-privileges`; Secrets nur als Docker-Secrets | Trivy (Konfiguration), Docker-Smoke-Test | ✅ |
| **Lieferkette** | Actions per Commit-Hash gepinnt, Dependabot mit 7 Tagen Wartezeit, Lockfiles (npm; Python in `backend/uv.lock` mit Hashes, Installation nur mit `--require-hashes`), `npm audit` (blockierend für App-Pakete, Warnung für Entwicklungswerkzeuge)/`pip-audit`, Semgrep, CodeQL, Betterleaks, Trivy | CI-Workflows `ci.yml`, `security.yml`, `codeql.yml` | ✅ |
| **Secrets im Repository** | Betterleaks (Nachfolger von gitleaks, Image auf Version festgelegt), GitHub Secret Scanning mit Push Protection, `.gitignore` für Schlüssel und `.env` | `security.yml` | ✅ |

## Prüfung vom 24.11.2026

**Was geprüft wurde:** Produktions-Build der Oberfläche (`vite build`) mit dem Backend in zwei Instanzen auf eigener Datenbank: eine mit `ENVIRONMENT=production` ohne Test-Anmeldung, eine Testinstanz mit Test-Anmeldung, um Sitzungen je Rolle anzulegen. Es gab Testzugänge für jede Stufe in jedem Bereich (Admin, Doku-Verwaltung, Doku-Mitglieder mit und ohne Bearbeiten, Ticket-Verwaltung, zwei Ticket-Bereiche, Budget, Projekte, Bestand, Tools, M365, Evergreen, Monitoring, Berichte, Gerätezuordnung, ohne Rechte). Die Werkbank hat nur einen Mandanten. Die Trennung wurde deshalb zwischen Doku-Arbeitsbereichen und Ticket-Bereichen geprüft.

**Vorgehen:** Bestandsaufnahme aller 403 HTTP-Routen und des WebSockets, dann echte Anfragen gegen die laufenden Instanzen (curl, Skripte): anonym und mit jeder Rolle gegen alle Routen, IDOR mit fremden Kennungen, CSRF-Varianten, gespeichertes XSS, Weiterleitungen, Uploads und Downloads, SSRF, WebSocket, Sitzungen, Header. Danach hat ein unabhängiger Prüfer, der nur Adressen, Testzugänge und den Code kannte, die Instanzen selbst angegriffen. Jeder Fund wurde nachgestellt, behoben, mit Tests abgesichert und der Angriff gegen den korrigierten Stand wiederholt.

### Funde und Korrekturen (eigene Prüfung)

| # | Fund | Schwere | Stand |
|---|---|---|---|
| E1 | Doku-Links mit Backslash (`/\example.com`) bestanden die Prüfung „beginnt mit `/`, nicht mit `//`“. Browser lesen `\` wie `/` und öffnen eine fremde Seite. Wer in einem Arbeitsbereich bearbeiten darf, konnte so einen intern aussehenden Link auf eine Phishing-Seite legen (kein Skript, die CSP greift). | mittel | ✅ behoben: `_valid_href` (`doku/content.py`) und `allowedLink` (`DokuEditor.tsx`) lehnen Backslash in Pfaden ab, ebenso `safeLink` für Ziele von Benachrichtigungen. Tests: `test_content_whitelist`, `doku.test.tsx`, `notifications.test.ts`; Nachtest: 422 |
| E2 | Rechte vergeben ohne frische Anmeldung außerhalb der Verwaltung: Die Ticket-Verwaltung kann sich als Bereichsverwaltung eintragen (und erhält damit Zugriff auf die Tickets), die Doku-Verwaltung kann sich als Mitglied eines Arbeitsbereichs eintragen. Beides steht im Audit-Log, verlangte aber keine Anmeldung der letzten 15 Minuten wie `/api/admin`. | niedrig | ✅ behoben (Entscheidung Betreiber): Rollen in Ticket-Bereichen vergeben und entziehen, Bereich anlegen, Personen eines Arbeitsbereichs ändern (Verwaltung und Arbeitsbereichs-Verwaltung) und Seitenrechte zurücksetzen nur mit frischer Anmeldung (`check_recent_login`). Seitenrechte („Rechte und Teilen“) bewusst ohne, sie geben niemandem mehr als den Zugriff auf diese Seiten. Tests: `test_granting_rights_needs_recent_login` (Doku, Tickets) |
| E3 | Die Test-Pfade der Tickets (`/api/tickets/test/*`, ohne Anmeldung) waren auch in Produktion eingebunden und nur in der Funktion mit 404 gesperrt. Ein Fehler in dieser einen Prüfung hätte sie geöffnet. | niedrig | ✅ behoben: werden nur noch bei `ENVIRONMENT=test/development` mit Test-Anmeldung eingebunden (`main.py`). Test: `test_test_routes_only_in_test_environment`; Nachtest Produktion: Pfad existiert nicht |
| E4 | Kein HSTS aus der Anwendung | Info | bewusst: HSTS setzt der Reverse Proxy (`docs/inbetriebnahme.md`) |
| E5 | Push-Abo: Wer die geheime Endpunkt-Adresse eines Browsers kennt, kann das Abo auf sich umschreiben | Info | akzeptiert: Die Adresse vergibt der Push-Dienst zufällig, sie verlässt den Browser nur zur Werkbank |
| E6 | Stufe „Nutzen“ bei Tickets wirkt nicht auf die Schnittstelle. Zugriff ergibt sich allein aus den Rollen in den Bereichen. | Info | ✅ behoben in 0.360.1: Ohne Stufe zählt die Rolle im Bereich nicht (Nachprüfung 0.360.1) |

### Funde des unabhängigen Prüfers

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P1 | Gespeicherter Link auf fremde Seiten über `/\host` in Doku-Seiten (wie E1) | mittel | ✅ behoben mit E1 |
| P2 | `GET /auth/logout` beendete die Sitzung. Eine fremde Seite konnte per Link oder Weiterleitung abmelden (Belästigung, keine Daten- oder Rechtefolgen). | niedrig | ✅ behoben: Abmelden nur per POST mit Origin-Prüfung; die Oberfläche nutzte schon POST, eine Front-Channel-Abmeldung ist nicht eingerichtet (`docs/entra-setup.md`). Test: `test_logout_ends_session` (GET 405, fremde Origin 403); Nachtest: Sitzung bleibt bei GET bestehen |
| P3 | Kein HSTS aus der Anwendung | Info | wie E4 |
| P4 | IT-Tools: Zwischen der Prüfung der Zieladresse (nur öffentliche IPs) und der Verbindung löst `httpx` den Namen erneut auf (DNS-Rebinding) | Info | akzeptiert: Die Ziele stehen fest (DNS-über-HTTPS-Anbieter, IANA-RDAP-Liste, Pwned Passwords, crt.sh) und sind nicht frei eingebbar; die Verbindung ist immer https mit Zertifikatsprüfung auf den Namen, ein umgebogener Name auf einen internen Server scheitert am Zertifikat; Abfragen ins Internet sind standardmäßig aus |

### Ohne Fund geprüft

- **Zugriff:** anonym alle Routen 401 (außer Branding und Health); jede Rolle nur ihre Bereiche (Budget, Projekte, Bestand, Monitoring, Berichte, Gerätezuordnung, M365, Evergreen, Tools); IDOR mit fremden Kennungen bei Tickets, Anhängen, Doku-Seiten, Unterseiten, Versionen, Rechten, Verschieben, Rückverweisen, Kommentaren → 404; Erwähnungen nur an Personen mit Leserecht; Suche zeigt nur Erlaubtes; Selbst-Eintragen in fremde Arbeitsbereiche → 404.
- **CSRF:** POST/PUT/PATCH/DELETE ohne Origin, mit fremder Origin, `null`, Präfix-Täuschung und Referer mit `@` → 403; keine CORS-Header.
- **Anmeldung und OIDC:** MSAL mit `state`, `nonce` und PKCE, Prüfung von `tid`, Anmeldevorgang nur einmal gültig, neue Sitzung je Anmeldung; Rücksprungziel mit `//`, `/\`, Tab, Zeilenumbruch abgewiesen; Admin-Konto der Gerätezuordnung an die eigene Sitzung gebunden.
- **Sitzungen:** `__Host-`-Cookie, Secure, HttpOnly, SameSite=Lax; Abmelden löscht serverseitig; andere Geräte abmelden; fremde Sitzungs-ID → 404; frische Anmeldung für alle Schreibzugriffe unter `/api/admin` und für Berechtigungen.
- **XSS und Injection:** Doku nur als Editor-JSON mit Positivliste; `javascript:`, `data:`, `vbscript:`, Tab, `//host` abgewiesen; React ohne `dangerouslySetInnerHTML`; LIKE-Platzhalter maskiert, ORM ohne zusammengesetztes SQL; CSV mit `safe_cell`, xlsx mit Inline-Text; Log-Einträge der Live-Bearbeitung ohne Fehlertext.
- **Dateien:** Mail-Anhänge HTML/SVG abgelehnt, PDF/Bilder nur nach Prüfung am Dateianfang mit Sandbox-CSP, sonst Download mit `nosniff`, Dateiname als `filename*`; Belege und Projektdokumente nur als Download; Branding nur PNG/WebP.
- **SSRF:** IT-Tools nur https auf Port 443 zu öffentlichen Adressen ohne Weiterleitung; NetBox, Zabbix, FortiGates und KI nur auf die eingetragenen Adressen, ohne Weiterleitungen.
- **WebSocket:** fremde Origin, ohne Cookie, ohne Recht → Abbruch 4403; Nur-Leser können nichts schreiben.
- **Header und Fehler:** CSP, `nosniff`, Referrer-, Permissions-Policy, COOP/CORP, `no-store` für `/api` und `/auth`; `/docs` und `/openapi.json` nicht erreichbar; keine Stacktraces.
- **Abhängigkeiten:** `npm audit` (Oberfläche, E2E) ohne Fund, `pip-audit` ohne Fund.

## Nachprüfung vom 05.12.2026

**Was geprüft wurde:** Stand 0.236.0. Seit der Erstprüfung (0.125.1) sind rund 250 Routen dazugekommen (jetzt rund 640 und der WebSocket): Lizenzverwaltung mit Abgleich und Excel-Import, FortiGate und NetBird im IT-Monitoring, Ausgabe und Rückgabe im IT-Bestand mit Bestätigungs-Link ohne Anmeldung, Personalliste, Rückmeldungen, Profilseiten und Bilder, Mehrfachaktionen und Excel-Exporte in allen Listen, Anhänge an Antworten in Tickets, Rechte je Projekt mit Nachweisen und Zeitplan, „Was ist passiert?“, Datensicherung, ACL-Simulator mit gespeicherten Szenarien. Geprüft wurde wieder der Produktions-Build mit zwei Instanzen auf eigener Datenbank (eine mit `ENVIRONMENT=production`, eine Testinstanz für die Sitzungen je Rolle), mit Testzugängen für jede Rolle, zwei Ticket-Bereichen, zwei Doku-Arbeitsbereichen und Projekten nur für Mitglieder.

**Vorgehen:** wie am 24.11.: Bestandsaufnahme der neuen Routen, echte Anfragen gegen die laufenden Instanzen (anonym und je Rolle gegen alle Routen, fremde Kennungen, CSRF-Varianten, Uploads, Excel-Dateien mit Zip-Bombe und Entitäten, Sitzungen, frische Anmeldung, Header, Rate-Limits), danach ein unabhängiger Prüfer, der nur Adressen, Testzugänge und den Code kannte. Die Funde vom 24.11. wurden gegengeprüft. Jeder Fund wurde nachgestellt, behoben, mit Tests abgesichert und der Angriff gegen den korrigierten Stand wiederholt.

### Funde und Korrekturen (eigene Prüfung)

| # | Fund | Schwere | Stand |
|---|---|---|---|
| E7 | `GET /api/projects/choices` (Auswahl „Projekt“ am Budgetposten) nannte Name und Status aller Projekte, auch der Projekte nur für Mitglieder, jeder Person mit einem Recht in IT-Projekte. Ein solches Projekt soll es für Nicht-Mitglieder nicht geben, auch nicht dem Namen nach. | niedrig | ✅ behoben: Wer nur Rechte in IT-Projekte hat, bekommt die Projekte, die er sieht. Das IT-Budget sieht weiter alle Namen (Entscheidung, siehe unten). Test: `test_choices_hide_member_only_projects_from_non_members`; Nachtest: fremder Bearbeiter sieht das Projekt nicht mehr |
| E8 | Keine Grenze für die Größe eines Anfragekörpers: Der Server las jeden JSON-Körper ganz in den Speicher, bevor er die Anmeldung prüfte. Ohne Anmeldung ließen sich so beliebig große Anfragen schicken (150 MB nachgestellt, der Speicher des Prozesses wuchs um dieselbe Menge); mehrere davon gleichzeitig können den Dienst lahmlegen. Daten oder Rechte sind nicht betroffen. | mittel | ✅ behoben: `BodyLimitMiddleware` (`core/bodylimit.py`) bricht über `REQUEST_BODY_MAX_MB` (Standard 8 MB) mit 413 ab, auch bei fehlender oder falscher Längenangabe. Datei-Endpunkte melden ihre eigene Grenze an (`allow_body`), sonst gilt die allgemeine. Tests: `tests/test_bodylimit.py`; Nachtest: 150 MB ohne Anmeldung → 413, Speicher unverändert; Uploads bis zur Grenze des Bereichs gehen weiter |
| E9 | Mitglieder und Rechte eines IT-Projekts ließen sich ohne frische Anmeldung ändern, anders als Rollen in Ticket-Bereichen und Personen in Doku-Arbeitsbereichen (E2). Eine Ausweitung eigener Rechte war damit nicht möglich. | Info | ✅ behoben (Entscheidung Betreiber): Mitglieder, ihre Rechte und „nur für Mitglieder“ ändern nur mit frischer Anmeldung (`check_recent_login` in `projects/team_api.py`); Module ein- und ausschalten ohne. Test: `test_changing_members_needs_recent_login` |
| E10 | `/auth/test-login` war in Produktion eingebunden und nur in der Funktion gesperrt (404). Ungültige Eingaben verrieten den Pfad mit 422. | Info | ✅ behoben wie E3: Der Pfad wird nur bei `ENVIRONMENT=test/development` mit Test-Anmeldung eingebunden (`main.py`). Test: `test_test_login_hidden_when_disabled`; Nachtest Produktion: Pfad existiert nicht |
| E11 | Unbehandelte Fehler (500) kommen als „Internal Server Error“ ohne die Sicherheits-Header. Aufgefallen bei `/auth/login` ohne eingerichtete Anmeldung an Entra (nur in der Testumgebung). | Info | akzeptiert: reiner Text ohne Interna und ohne Inhalte von außen; in Produktion ist Entra eingerichtet |

### Funde des unabhängigen Prüfers

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P5 | Live-Bearbeitung der Doku: Ein veränderter Client mit Bearbeiten-Recht konnte über den WebSocket Eigenschaften in das gemeinsame Dokument schreiben, die es im Editor nicht gibt (`onclick`, `style`, `data-…`). Der gespeicherte Inhalt (JSON) war sauber, der gespeicherte Stand des gemeinsamen Dokuments (`ystate`) behielt sie aber. Ausgeführt wurde davon nichts: Der Editor setzt nur Eigenschaften aus seinem Schema, und die CSP verbietet Inline-Skripte. | niedrig | ✅ behoben: Trägt das gemeinsame Dokument fremde Eigenschaften (`has_foreign_attrs`), speichert der Server nur den geprüften Inhalt, verwirft den Stand des gemeinsamen Dokuments und lädt den Raum neu; beim nächsten Öffnen entsteht es aus dem geprüften Inhalt. Tests: `test_live_drops_foreign_attributes_from_shared_document`, `test_foreign_attributes_are_detected`, `schema.test.tsx` (Schema des Editors und Liste des Servers passen zusammen). Rest: Wer gerade mitliest, bekommt die Änderung bis zum Speichern (höchstens 2 Sekunden) zugestellt; sein Editor verwirft sie |
| P6 | Die Verbindungen in der Verwaltung (NetBox, Zabbix, FortiGate, FortiAnalyzer, NetBird, CrowdSec, KI, SMTP) erreichen auch interne Adressen; die KI-Adresse darf ohne Schlüssel `http` sein. Die IT-Tools sperren interne Adressen dagegen. | Info | akzeptiert: Diese Verbindungen sind für interne Systeme gedacht, nur Admins mit frischer Anmeldung tragen sie ein, Weiterleitungen werden nicht verfolgt, jede Änderung steht im Audit-Log |

### Ohne Fund geprüft

- **Funde vom 24.11. gegengeprüft:** E1/P1 (Backslash in Links), E2 (frische Anmeldung für Rechte), E3 (Test-Pfade der Tickets fehlen in Produktion), P2 (Abmelden nur per POST) halten; alle 45 verändernden Routen unter `/api/admin` verlangen die frische Anmeldung (mit gealterter Sitzung nachgestellt).
- **Zugriff:** anonym alle Routen 401, offen nur Branding, Health, Anmeldung und der Bestätigungs-Link; ohne Rechte alle Bereiche 403; jede Rolle nur ihre Bereiche; Leserollen erreichen keine verändernde Route (nur Exporte).
- **Objekte:** Tickets über Bereichsgrenzen (lesen, Mehrfachaktionen, Export, Uploads, Zusammenführen, Leiste, Suche, Aufgaben, „Was ist passiert?“) → 404 oder leer; Projekte nur für Mitglieder samt Aufgaben, Zeitplan, Jour Fixe, Nachweisen, Exporten und Team → 404, Leser im Projekt → 403, fremde Kennungen über ein eigenes Projekt → 404, Mitglied ohne Recht auf IT-Projekte → 403; ACL-Szenarien, Rückmeldungen, Benachrichtigungen, Sitzungen und Verlauf der IT-Tools nur für die eigene Person; Doku-Arbeitsbereiche, Seitenrechte, Versionen, Kommentare und Live-Bausteine.
- **Ohne Anmeldung:** Bestätigungs-Link der Ausgabe: 256 Bit Zufall, in der Datenbank nur der Hash, 14 Tage und einmal gültig, begrenzt auf 60 Abrufe je Minute und Absender (429 nachgestellt), POST nur mit eigener Origin, Antwort ohne Gerätedaten anderer.
- **CSRF, CORS, WebSocket:** wie am 24.11., zusätzlich Port, Schema, Groß- und Kleinschreibung; WebSocket der Doku mit fremder oder fehlender Origin → 4403, Leser können nichts schreiben.
- **XSS und Injection:** kein `dangerouslySetInnerHTML`; Links aus Eingaben nur `https` (Projekt-Links, Ansprechpartner, Markdown im Jour Fixe, Tresor-Verweise der Doku nur zur eingestellten Adresse); HTML-Vorschau der IT-Tools in eigener Sandbox ohne Zugriff auf die Werkbank; Sortier-, Gruppier- und Suchparameter mit Sonderzeichen; Excel-Exporte mit Formeln als Text.
- **Dateien:** Nachweise und Ticket-Anhänge nach Inhalt erkannt, Vorschau nur PDF und Bilder mit enger CSP, sonst Download mit `nosniff`; Excel-Importe: Zip-Bombe (200 MB), 5000 Einträge, Entitäten und externe Entitäten (auch in UTF-16) abgelehnt; Profilbilder nur JPEG und PNG.
- **Ausgehende Verbindungen:** alle Adressen der Verwaltung nur `https` ohne Benutzerangaben, Pfad und Weiterleitungen (CrowdSec auch `http`, Teams und Push nur zu den Diensten von Microsoft bzw. den Push-Diensten); FortiGate mit bestätigtem Zertifikat je Gerät; Ping der NetBird-Prüfung ohne Shell und nur mit geprüfter IP-Adresse.
- **Geheimnisse:** Einstellungen liefern nur „ist gesetzt“, nie Schlüssel; nichts im Bundle der Oberfläche.
- **Begrenzung:** Anmeldung und Bestätigungs-Link 60 je Minute nachgestellt (429 mit `Retry-After`).
- **Abhängigkeiten:** `pip-audit` ohne Fund; `npm audit` der Oberfläche ohne Fund; in den Testwerkzeugen (`e2e`) bleibt `glob` 7 über `@lhci/cli` (nur in der CI, die verwundbare Funktion wird dort nicht benutzt).

## Nachprüfung vom 13.12.2026 (Repository, CI und Betrieb)

**Was geprüft wurde:** Abgleich mit dem gemeinsamen Standard für eigene Web-Apps: neue Liste sicherheitskritischer Pfade mit CI-Schritt, Release mit Trivy-Prüfung des Images, SBOM und Herkunftsnachweis, Grenzen und Log-Rotation in Compose, `.npmrc`. Keine Änderung am Code der Anwendung.

**Vorgehen:** eigene Prüfung beim Umsetzen; danach ein unabhängiger Prüfer, der den Code nicht geschrieben hat, mit dem Auftrag, die Änderungen zu brechen (Umgehen der Prüfung, Injection in Workflows, Rechte, Fehlerfälle). Jeder Fund nachgestellt und behoben oder begründet.

### Funde des unabhängigen Prüfers

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P7 | Ein Muster der Liste traf keine Datei (Bereichstrennung im IT-Monitoring liegt eine Ebene tiefer). | mittel | ✅ behoben; der CI-Schritt bricht jetzt ab, wenn ein Muster keine Datei trifft |
| P8 | Umbenennen einer kritischen Datei (mit Änderung) umging die Prüfung, weil nur der neue Name gemeldet wurde; Dateinamen mit Sonderzeichen kamen geschützt in Anführungszeichen und passten nicht. | mittel | ✅ behoben: `--no-renames`, `-z`, `core.quotePath=false` |
| P9 | Skript und Liste liefen aus dem Stand des PRs; ein PR konnte seine eigene Prüfung abschwächen. | mittel | ✅ behoben: Prüfung mit Skript und Liste aus `main`, zusätzlich mit der Liste des PRs |
| P10 | Liste unvollständig (öffentliche Bestätigung per Link, WebSocket, Zugriffsprüfungen einzelner Module, Audit, Benachrichtigungen, Netzabfragen der IT-Tools, Migrationen, Abhängigkeiten). | mittel | ✅ ergänzt |
| P11 | Ein Image, das nach einem Abbruch nachgeholt wird, entstand aus dem aktuellen Stand von `main` statt aus dem Commit des Tags. | niedrig | ✅ behoben: Bau aus dem Commit des Tags, Label `revision` passend |
| P12 | Der Log-Treiber in Compose überschreibt den des Docker-Hosts; der Hinweis zur zentralen Weitergabe griff so nicht. | niedrig | ✅ Doku angepasst: Sammler auf dem Host oder eigene Override-Datei |
| P13 | Rechte für den Herkunftsnachweis auf Workflow- statt Job-Ebene; SBOM vor dem Push hochgeladen. | Info | ✅ behoben |
| P14 | Jede Änderung am Nachweis erfüllt den CI-Schritt; er erinnert, erzwingt aber keinen Inhalt. Tags von Hand könnten ein Release von einem ungeprüften Commit auslösen. | Info | akzeptiert: Lesen des Nachweises gehört zum Mergen; **Betreiber:** Tag-Schutzregel für `v*` in GitHub |
| E12 | Eine neue Regel von Semgrep meldet P-256 in `core/webpush.py` als zu schwache Kurve. | Info | akzeptiert: Web Push schreibt P-256 vor (RFC 8291, RFC 8292); Browser nehmen keine andere Kurve an. Ausnahme mit Begründung im Code (`nosemgrep`) |

### Ohne Fund geprüft

- Injection in `release.yml`: alle Werte über `env` und in Anführungszeichen, Version per Muster geprüft, Ausgaben nur in `with:`.
- Reihenfolge: Trivy vor dem Push; bricht Trivy ab oder fehlt die Datenbank, wird nichts veröffentlicht.
- Der neue CI-Schritt läuft bei PRs aus Forks nur mit Leserechten.
- Compose: `read_only`, `cap_drop`, `no-new-privileges` unverändert, Grenzen wirksam.
- `ignore-scripts` bricht nichts (keine Installationsskripte in den Abhängigkeiten).

## Nachprüfung vom 13.12.2026 (Sicherheitsereignisse, 0.274.0)

**Was geprüft wurde:** Zähler abgewiesener Anfragen (`core/security_events.py`, Middleware, Migration 0144), `/metrics` mit Token, Benachrichtigungsart `kern.sicherheit`, neuer Test aller Routen ohne Anmeldung.

**Vorgehen:** eigene Prüfung und Tests; unabhängiger Prüfer mit eigenen Angriffstests gegen die Testumgebung (Token-Varianten, Fluten der Zähler, Unterdrücken und Fluten von Alarmen, Lücken im Routentest).

### Funde des unabhängigen Prüfers

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P15 | Der Test aller Routen ließ den WebSocket der Live-Bearbeitung und `/metrics` aus. | mittel | ✅ behoben: eigener Test für WebSockets (ohne Sitzung und mit fremder Origin: Schließen mit 4403), `/metrics` dabei, Zähltest gegen unbemerktes Herausfallen |
| P16 | Das Token für `/metrics` wurde auch ohne „Bearer“ angenommen, „bearer“ klein abgelehnt; Leerzeichen am Ende in der `.env` sperrte den Endpunkt. | niedrig | ✅ behoben: Schema ohne Groß-/Kleinschreibung, nur „Bearer“, Token getrimmt |
| P17 | Fehlversuche an `/metrics` wurden weder gezählt noch begrenzt. | niedrig | ✅ behoben: gezählt (401) und Ratenbegrenzung wie bei der Anmeldung |
| P18 | `/health` schrieb ohne Anmeldung bei jedem Aufruf gezählte Werte in die Datenbank. | niedrig | ✅ behoben: höchstens alle 5 Sekunden |
| P19 | Einzelne Ereignisse (erste Admin-Anmeldung, Rechteänderung) gingen verloren, wenn der Worker länger als 15 Minuten stand; die Aufnahme einer Person und angelegte oder gelöschte Profile fehlten. | niedrig | ✅ behoben: 24 Stunden zurück, je Eintrag ein Schlüssel, alle Aktionen der Rechteverwaltung |
| P20 | Abgelaufene Sitzungen in vielen Tabs erzeugen 401 und können die Schwelle „abgewiesene Anfragen“ erreichen; Schwellenalarme können am Stundenwechsel doppelt kommen; das Fenster ist 15 bis 20 Minuten lang. | Info | akzeptiert: höchstens eine Meldung je Art und Stunde, Schwelle einstellbar (`SECURITY_ALARM_DENIED`) |

### Ohne Fund geprüft

- Vergleich des Tokens in konstanter Zeit; ohne Token kein Endpunkt (404), kurzes Token verhindert den Start; Antwort `no-store`, nur Summen und Version.
- Zähler: feste Menge an Arten, Abschnitte zu 5 Minuten, Aufräumen nach 7 Tagen; keine eingeschleusten Werte möglich; Schreiben im Threadpool, bei Datenbankfehler bleiben die Zahlen im Speicher.
- Alarmtexte nur mit Art und Uhrzeit, nur für Admins, Link aufs Audit-Log.
- Reihenfolge der Middleware: zählt auch 429, 403 der Origin-Prüfung und 413.
- `/metrics` steht im Service Worker unter „nur Netzwerk“.

## Nachprüfung vom 14.12.2026 (Digests, DAST, Opengrep)

**Was geprüft wurde:** Basis-Images und Scanner per Digest (Digests per temporärem Workflow aus der Registry gelesen), neuer CI-Job mit ZAP Baseline, Probelauf mit Opengrep 2.1.0. Keine Änderung am Code der Anwendung.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| E13 | Semgrep lief ohne Versionsangabe (immer die neueste), Betterleaks nur per Tag, Basis-Images nur per Tag. | mittel | ✅ behoben: per Digest |
| E14 | Kein automatischer Scan der laufenden App. | mittel | ✅ ZAP Baseline in der CI (passiv); Grenzen: ohne Anmeldung und über HTTP ohne TLS (HSTS und Secure-Cookies nicht wirklichkeitsnah). Erster Lauf ohne FAIL; Hinweise: fehlender Cross-Origin-Embedder-Policy-Header, private IP im Code der IT-Tools (Beispielwerte), cachebare statische Dateien. Angemeldeter Scan offen; dessen Bericht nicht als öffentliches Artefakt hochladen |
| E15 | Opengrep: Signatur des Binärprogramms gegen das Zertifikat aus dem Release-Workflow des Projekts geprüft (die Kette bis Sigstore und das Transparenzlog nicht). Regeln seit Januar 2025 ungepflegt, neue Python-Syntax nur teilweise gelesen. | Info | Wechsel zurückgestellt |

## Nachprüfung vom 14.12.2026 (0.274.1: COEP, XML-Import, angemeldeter Scan)

| # | Fund | Schwere | Stand |
|---|---|---|---|
| E16 | Header `Cross-Origin-Embedder-Policy` fehlte (ZAP 90004). | niedrig | ✅ `credentialless`; alle Inhalte kommen laut CSP ohnehin von `self` |
| E17 | Die Prüfung des Excel-Imports auf DOCTYPE und Entitäten verglich Bytes; bei UTF-16 oder einem DOCTYPE hinter langen Kommentaren griff sie nicht (expat begrenzt Entitäts-Expansion trotzdem, externe Entitäten lädt es nicht). | niedrig | ✅ Prüfung über die Rückmeldungen des Parsers (wie defusedxml, ohne neue Abhängigkeit), Tests für UTF-16, langen Kommentar und Parameter-Entität |
| E18 | DAST nur ohne Anmeldung. | mittel | ✅ zusätzlich angemeldet je Rolle (Admin, IT-Tools), Abmelden ausgenommen, Sitzung danach geprüft; Bericht nicht öffentlich |
| P21 | Unabhängiger Prüfer: Eine unbekannte oder nicht unterstützte Kodierung in der XML-Deklaration führte zu einem Fehler 500 statt einer sauberen Ablehnung (schon vorher so). | niedrig | ✅ als „keine lesbare Excel-Datei“ abgelehnt, mit Test |
| P22 | Unabhängiger Prüfer: Der angemeldete Scan bewies nicht, dass ZAP das Cookie wirklich mitschickte. | mittel | ✅ Job prüft, dass die Sitzung noch mindestens 60 Sekunden nach der Anmeldung benutzt wurde |
| P23 | Unabhängiger Prüfer: Ein alter Service Worker kann beim Wechsel auf 0.274.1 ein Worker-Skript ohne neuen Header aus dem Cache liefern; der Browser blockiert dann den Worker (PDF im Bild-Umwandler), bis neu geladen wird. | Info | akzeptiert: einmalig beim Update, „Neu laden“ behebt es |
| E19 | Erster angemeldeter ZAP-Lauf: kein FAIL. Hinweise: CSP der HTML-Vorschau der IT-Tools mit `style-src 'unsafe-inline'` und `https:` für Bilder (gewollt: eigene Seite in `sandbox allow-scripts` ohne Herkunft, `default-src 'none'`, Skript nur per Hash); Einstellungen im `localStorage` (Darstellung, Filter, keine Sitzungsdaten); Zeitstempel in Skripten; private IP als Beispielwert der IT-Tools. | Info | akzeptiert |


## Nachprüfung vom 14.12.2026 (Prüfschritt „Sicherheitskritische Pfade“: Versionsanhebungen)

Geändert: `.github/scripts/critical_paths.py`. Eine Änderung an `package.json`, `package-lock.json`, `pyproject.toml` oder `uv.lock` zählt nicht als sicherheitskritisch, wenn die Datei am Merge-Base und am PR auf beiden Ständen eine normale Datei (Modus `100644`) ist und der gelesene Inhalt ohne die eigene Projektversion typgenau gleich ist. Alles andere zählt weiter. Unabhängiger Prüfer mit Angriffen in einem eigenen Klon (Python 3.12 wie im Runner), danach Nachprüfung der Korrekturen.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P24 | Unabhängiger Prüfer, vor dem Mergen: Die Ausnahme prüfte Dateiart und Modus nicht; eine durch einen Symlink ersetzte Datei mit passend gewähltem Linkziel galt als „nur Version“. | hoch | ✅ Ausnahme nur für normale Dateien (`git ls-tree`, Modus `100644`, Blob) auf beiden Ständen; Test mit Symlink und Moduswechsel |
| P25 | Unabhängiger Prüfer: Vergleich nicht typgenau (`true` gleich `1`, TOML-Datum gleich Text). | niedrig | ✅ Vergleich über typgenaue Serialisierung; Tests |
| P26 | Unabhängiger Prüfer: Ungültiges UTF-8 oder sehr tiefe Verschachtelung führten zu einem Absturz (Prüfung rot, nicht grün). | Info | ✅ abgefangen, die Datei zählt als geändert |

**Ohne Fund geprüft:** doppelte JSON-Schlüssel, Escapes, BOM, `NaN`, Typwechsel der Version, `packages[""]` im npm-Lockfile, Versionen fremder Pakete und Quellenwechsel im `uv.lock`, gelöschte, neue und umbenannte Dateien, Submodule, Pfade mit Sonderzeichen, fehlende oder falsche SHAs, Aufruf im Workflow (Skript und Liste aus `main`).

## Nachprüfung vom 14.12.2026 (0.276.0: Lenovo Support-API)

Neu: `modules/inventory/lenovo.py` (Anfragen ins Internet, in der Liste der sicherheitskritischen Pfade), `lenovo_sync.py`, `lenovo_admin.py`, Migration `0145`; Garantie in Gerät, Liste und Export. Feste Adresse `https://supportapi.lenovo.com/v2.5/warranty`, nur `POST`, ohne Weiterleitungen, Zeitlimit 30 s; gesendet werden nur geprüfte Seriennummern (`[A-Za-z0-9-]{4,40}`, mit Maschinentyp `.XXXX`), form-kodiert; Client-ID nur sichtbares ASCII, verschlüsselt gespeichert (Fernet, `settings_key`), nie ausgegeben, im Audit nur „geändert ja/nein“. Unabhängiger Prüfer gegen die laufende Testinstanz (je Rolle) und den Code, danach Nachprüfung der Korrekturen.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P27 | Client-ID mit Zeichen außerhalb von ASCII ließ sich speichern; beim Senden brach der Abruf mit 500 ab, der tägliche Lauf blieb stehen. | niedrig | ✅ nur sichtbares ASCII beim Speichern und vor jeder Anfrage; Tests |
| P28 | Antwort mit falschem Typ (z. B. `"Warranty": 5`) oder sehr tief verschachteltes JSON führte zu 500 und hielt das Paket fest. | niedrig | ✅ nur Listen werden gelesen, Fehler beim Lesen werden zu einem festgehaltenen Abruffehler; Tests |
| P29 | `enabled` nahm auch Texte wie „yes“ als „an“. | Info | ✅ `StrictBool`; Test |
| P30 | Bei „keine Daten“ oder „mehrdeutig“ blieben alte Garantiedaten in Liste, Filter und Export stehen. | Info | ✅ werden geleert; Test |
| P31 | Abruf auf Klick ohne Begrenzung, auch nach Fehlern und parallel. | niedrig | ✅ höchstens einmal je Minute und Gerät (Zähler im Speicher mit Sperre), 429; Tests |
| P32 | Muster mit `$` ließen einen abschließenden Zeilenumbruch zu (über die API nicht erreichbar, Eingaben werden gekürzt). | Info | ✅ `fullmatch`, auch beim Maschinentyp für PSREF |
| P33 | Bei 422 steht die abgelehnte Eingabe (auch eine ungültige Client-ID) in der Antwort an den Admin, der sie gerade eingegeben hat. | Info | akzeptiert: geht nur an die eingebende Person, nicht ins Log; betrifft die ganze Anwendung |
| P34 | Die Größengrenze der Antwort greift erst nach dem Lesen. | Info | akzeptiert: feste Adresse bei Lenovo über TLS |

**Ohne Fund geprüft:** Zugriff je Rolle (ohne Anmeldung 401; Leser lesen, Abruf und Verwaltung 403; Verwaltung nur Admins mit frischer Anmeldung), Massenzuweisung, Filter- und Sortierwerte (feste Listen, sonst 422), Zuordnung der Antwort nur über angefragte Seriennummern, Maschinentyp nur bei exaktem Muster, Texte gekürzt und nur als Text dargestellt (kein HTML, keine Links aus Lenovo-Daten), Excel-Spalte als Datumszelle, Kaufdatum nur wenn leer, `psref_mtm` nie überschrieben, ausgemusterte und fremde Geräte nicht abgefragt, Migration mit `CASCADE`.

## Nachprüfung vom 14.12.2026 (0.276.1: Maschinentyp-Modell über die Produktabfrage)

Geändert: `modules/inventory/lenovo.py` (gemeinsame Anfragefunktion an die feste Adresse, neue Abfrage `GET /v2.5/Product?Serial=…` nur für Geräte ohne Maschinentyp-Modell), `lenovo_sync.py`, `psref_sync.py` (PSREF-Knopf fragt bei fehlendem Maschinentyp-Modell zuerst bei Lenovo), Migration `0146`. Unabhängiger Prüfer mit Code, Tests und eigenen Proof-of-Concepts gegen einen nachgestellten Server, danach Nachprüfung der Korrekturen.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P35 | Eine Seriennummer mit zehn Zeichen am Ende der Produkt-ID wurde als Maschinentyp-Modell gelesen und dauerhaft am Modell gespeichert. | mittel | ✅ nur ein Teil, der mit dem davorstehenden Maschinentyp beginnt; eigene Seriennummer am Ende wird abgeschnitten; Tests |
| P36 | Zuordnung der Antwort: eine einzelne ID eines anderen Geräts oder zwei verschiedene IDs zur selben Seriennummer wurden einem Gerät zugeordnet. | niedrig | ✅ bei zwei IDs nichts zuordnen; Einzel-Rückfall nur, wenn die ID mit dem Modell endet; Tests |
| P37 | Der Lenovo-Abruf über den PSREF-Knopf stand nicht im Audit-Log. | niedrig | ✅ `bestand.lenovo_abgerufen` mit `anlass: psref`, auch bei 409; Tests |
| P38 | Begrenzung nur je Gerät; viele Geräte nacheinander konnten das Kontingent der Client-ID aufbrauchen. | niedrig | ✅ zusätzlich 10 Abrufe je Person und Minute für beide Knöpfe; 429 mit Hinweis; Tests |
| P39 | Eine fremde Seriennummer, die mit dem Maschinentyp beginnt, würde als Maschinentyp-Modell gelesen. | Info | akzeptiert: bei Lenovo-Seriennummern nicht zu erwarten; die gelieferte Produkt-ID steht zur Kontrolle unter „Garantie“ |
| P40 | Der PSREF-Abruf selbst ist nicht begrenzt (bestand schon vorher). | Info | ✅ 0.276.2, siehe Nachprüfung „PSREF-Abruf begrenzt“ |

**Ohne Fund geprüft:** Parameter- und Header-Injection (Seriennummern geprüft und kodiert, feste Adresse, keine Weiterleitungen), Fehlerbehandlung ohne 500 (Garantie bleibt bei Fehlern der Produktabfrage erhalten), nichts wird überschrieben (`psref_mtm` und `mtm` nur, wenn leer), Rechte (Bearbeiter, serverseitig), Transaktionen beim 409, Ausgabe der Rohdaten nur als Text, Migration `0146`.

## Nachprüfung vom 14.12.2026 (Abhängigkeiten Dezember)

Geändert: `frontend/package.json` und Lockfile (tiptap 3.35.2, vite 8.4.1, vitest 5.1.2, eslint, prettier u. a.), `e2e/package.json` und Lockfile (Playwright 1.65.2, axe-core 4.14.1), `backend/pyproject.toml` und `uv.lock` (httpx 0.29.0, uvicorn 0.56.0), `.github/workflows/codeql.yml` (codeql-action v4.39.5). Fasst die Dependabot-PRs #416, #392, #380, #379, #377 zusammen; npm-Lockfiles von Dependabot übernommen (lokales npm kennt `min-release-age` nicht). Unabhängiger Prüfer (Lieferkette, nur lesend gegen npm und PyPI, Quellvergleich httpx und uvicorn).

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P41 | `npm audit` im E2E-Ordner: 4 mittlere Meldungen in `glob` über `@lhci/cli` 0.16 (nur Testwerkzeug, schon auf `main`). Behebung mit `@lhci/cli` 0.17.0, noch keine 7 Tage alt und Breaking Change. | Info | ✅ 20.12.2026 mit `@lhci/cli` 0.17.0 (siehe Nachprüfung Lighthouse CI 0.17) |
| P42 | `pyproject.toml` nannte `uvicorn>=0.55.0`, gesperrt war 0.56.0. | Info | ✅ Untergrenze auf 0.56.0 |
| P43 | uvicorn 0.56 schreibt Pfade im Zugriffsprotokoll unkodiert (`raw_path`); CR/LF lehnt der HTTP-Parser vorher ab. | Info | akzeptiert: keine Protokoll-Injektion, Log wird nicht maschinell ausgewertet |
| P44 | Herkunft der neuen SHA von codeql-action (Tag v4.39.5) war aus der Prüfumgebung nicht abrufbar. | Info | akzeptiert: Vorschlag von Dependabot, volle SHA gepinnt, sonst keine Änderung am Workflow |

**Ohne Fund geprüft:** alle geänderten Lockfile-Einträge aus `registry.npmjs.org` bzw. `files.pythonhosted.org` mit passendem Hash (gegen `npm view` und PyPI), Alter aller neuen Versionen mindestens 7 Tage, ein neues Paket (`napi-windows-process-start-time`, optional für Windows, vom Vite-Team, mit Provenance), entfernte WASM-Laufzeit von Rolldown, keine Installationsskripte (`ignore-scripts` bleibt), httpx 0.29 ohne geänderte Standards für TLS, Weiterleitungen, Proxy und Timeout (alle Clients mit `follow_redirects=False` und Timeout), uvicorn 0.56 ohne Änderung an Proxy-Headern (`--forwarded-allow-ips` im Dockerfile gesetzt), `npm audit` im Frontend ohne Meldung, PyPI ohne Sicherheitsmeldung, codeql-Workflow ohne Änderung an Rechten oder Triggern.

## Nachprüfung vom 14.12.2026 (0.276.2: PSREF-Abruf begrenzt)

Geändert: `modules/inventory/psref_sync.py`. Der Abruf auf Klick (`POST /api/inventory/hardware/{id}/psref`, Bearbeiter) ist begrenzt: zuerst höchstens zehnmal je Person und Minute, dann höchstens einmal je Minute und Maschinentyp-Modell (Schlüssel ist das MTM, das wirklich abgefragt wird), sonst 429 mit `Retry-After`. Gezählt wird erst nach 404, 409 (ausgeschaltet) und der Nachfrage bei Lenovo; ohne MTM kommt 409 ohne Zählung. Zähler im Speicher mit Sperre (`RateLimiter`, ein Prozess). Unabhängiger Prüfer mit Code, Tests und eigenen Testskripten, danach Korrektur.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P45 | Erster Entwurf zählte je Modell-Eintrag; gleich lautende Modelle (andere Schreibweise, zweiter Hersteller „LENOVO“) fragten dasselbe MTM mehrfach ab. | mittel | ✅ Schlüssel je MTM; Test |
| P46 | Erster Entwurf zählte vor der Prüfung auf ein MTM; ein 409 sperrte den Knopf mit falscher Meldung. | niedrig | ✅ Zählung erst vor dem Abruf; Test |
| P47 | Tests prüften nicht, dass bei 429 nichts abgefragt wird, und leerten den Zähler über interne Felder. | niedrig | ✅ eingeschleuste Uhr, Abrufe gezählt; Lenovo-Test prüft die Meldung |
| P48 | 429 ohne `Retry-After`. | Info | ✅ für PSREF; der Lenovo-Knopf bleibt vorerst ohne |
| P49 | Abgewiesene Klicks zählen zur Grenze je Person. | Info | akzeptiert: strenger als nötig, verhindert, dass eine gebremste Person Modelle für andere sperrt |
| P50 | Ein Bearbeiter kann mit zehn Klicks je Minute bis zu zehn Modelle für andere sperren. | Info | akzeptiert: nur mit Bearbeiterrecht, der tägliche Lauf ist nicht betroffen |

**Ohne Fund geprüft:** parallele Anfragen (ein Abruf, Rest 429), Zählung je Konto statt je Sitzung, keine weiteren Auslöser auf Klick (Worker begrenzt, keine Mehrfachaktion), Reihenfolge Rechte, 404, 409, 429, Speicher begrenzt (`MAX_KEYS`), ein uvicorn-Prozess, Rechte unverändert, kein Audit-Eintrag ohne Abruf.

**Nachtrag 15.12.2026 – MTM aus der Kurzform der Produkt-ID** (`modules/inventory/lenovo.py`, sicherheitskritischer Pfad, unabhängiger Prüfer):

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P51 | Erster Entwurf las eine sechsstellige Seriennummer als Modellteil, wenn die Seriennummer nicht oder nicht genau am Ende stand (ohne Angabe, Schrägstrich am Ende, doppelt). Folge wäre ein falsches MTM am Modell. | niedrig | ✅ Kurzform nur mit eigener Seriennummer am Ende, nie die eigene Seriennummer, leere Teile am Ende verworfen; Tests |
| P52 | `upper()` vor der Zeichenprüfung machte aus Unicode-Zeichen ASCII (Ligatur, punktloses i). | Info | ✅ nur ASCII; Test |
| P53 | MTM wurde aus dem ungekürzten Feld gelesen, gespeichert aber nur 200 Zeichen. | Info | ✅ gelesen wird nur das Gespeicherte; Test |
| P54 | Rückfall bei der Einzelabfrage nimmt die Kurzform ohne Seriennummer am Ende nicht an. | Info | akzeptiert: bewusst vorsichtig, sonst könnte eine fremde kurze Seriennummer zählen |

Ohne Fund: MTM immer `[0-9A-Z]{10}`, vor dem Abruf erneut geprüft und mit `quote()` in die feste PSREF-Adresse, Speicherung in `String(16)`, Zuordnung in `products_with` über den letzten Teil, vorhandenes `psref_mtm` wird nicht überschrieben, Laufzeit linear und durch die Kürzung begrenzt.

## Nachprüfung vom 15.12.2026 (0.278.0: Antworten der Person auf Rückmeldungen)

Geändert: `modules/feedback` (neuer Endpunkt `POST /api/feedback/{id}/my-replies`, `side` an den Antworten, Migration 0147, Aufgabe und Benachrichtigung für Admins). Prüfung des Besitzes serverseitig (nur die eigene Rückmeldung, sonst 404 wie bei einer, die es nicht gibt; Admins ohne Besitz ebenfalls 404), nur offene (409), Text nur als Text, Melden und Antworten zusammen höchstens 10 je Stunde und Person. Unabhängiger Prüfer mit Code, Tests und eigenen Angriffstests (fremd, ohne Besitzer, Rennen mit Abschließen, gleichzeitige Anfragen, CSRF, HTML im Text, Prüfbedingung).

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P55 | Die Grenze je Stunde ließ sich mit gleichzeitigen Antworten auf mehrere eigene Rückmeldungen überschreiten (14 statt 10); beim Melden bestand das schon vorher. | niedrig | ✅ Sperre je Person (`pg_advisory_xact_lock`) vor dem Zählen, beim Melden und beim Antworten; Test mit gleichzeitigen Anfragen |
| P56 | Aufgabe und Kennzeichen bestimmten die letzte Antwort unterschiedlich (Nummer bzw. Zeit). | Info | ✅ beide nach der Nummer |
| P57 | Name der Prüfbedingung doppelt vorangestellt (Namenskonvention). | Info | ✅ vor dem ersten Ausrollen korrigiert (`ck_feedback_replies_side`) |
| P58 | Ein Admin, der selbst eine Rückmeldung gegeben hat, sieht bei der eigenen Antwort „neue Antwort“ und die Aufgabe. | Info | akzeptiert: nur Anzeige, die Benachrichtigung lässt den Autor aus |

**Ohne Fund geprüft:** fremde, nicht vorhandene und besitzerlose Rückmeldungen gleich (404), 422 vor der Besitzprüfung, 409 und 429 nur für den Besitzer, Abschließen und Antworten gleichzeitig (Sperre der Zeile, danach 409), CSRF über die Prüfung der Herkunft, Steuerzeichen und Länge (422), `side` vom Server gesetzt, Ausgabe nur als Text, keine technischen Angaben oder Bildschirmfoto an die Person, Audit ohne Inhalt, Benachrichtigung nur an `Werkbank.Admin` ohne den Autor und nur mit Nummer, keine „Antwort der IT“ an die Person für ihre eigene Antwort, Löschung der Antworten mit der Rückmeldung (`ON DELETE CASCADE`), Migration hoch und runter, Prüfbedingung greift.

## Nachprüfung vom 15.12.2026 (0.279.0: Aufgaben als Fenster und einheitlich benannt)

Geändert: Titel, Bereich und Ziel-Links der Aufgaben in allen Quellen, darunter die sicherheitskritischen Pfade `modules/devices/tasks.py`, `modules/monitoring/netbird/areas_api.py` und `modules/monitoring/zabbix/areas_api.py`; dazu `?ansicht=` als Anfangsfilter der Zielseiten, die Zustände `neu` und `antwort` bei den Rückmeldungen und das Aufgabenfenster in der Kopfzeile. Rollenprüfungen der Quellen unverändert. Unabhängiger Prüfer mit Code, Tests und eigenen Angriffstests (Rollen ohne Recht, ungültige Zustände, Werte in der Adresse).

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P59 | Strg-, Umschalt- und Mittelklick auf eine Aufgabe im Fenster oder Blatt wechselte im selben Tab statt ein neues zu öffnen. | Info | ✅ dieselbe Prüfung wie bei den übrigen Links (`isPlainClick`); Test |
| P60 | Der Projektname im Titel der Software-Aufgabe steht jetzt im Fenster auf jeder Seite, nicht nur auf der Startseite. | Info | akzeptiert: dieselbe Rolle sah ihn schon vorher, Ausgabe als Text |

**Ohne Fund geprüft:** keine Rollenprüfung geändert (alle Quellen, auch NetBird je Bereich über `confirm_scope`), `area` nur feste Texte, eine Aufgabe weniger (fehlgeschlagener Abruf jetzt als Glocke), `?state=` der Rückmeldungen nur für Admins (403) und nur feste Werte (422 bei allem anderen), `?ansicht=` nur aus fester Liste und ohne Einfluss auf Rechte oder Anfragen, Navigation nur zu festen Links des Servers (Test `test_tasks_rules`), Ausgabe als Text, keine teuren Abfragen (`answered_ids` über ORM mit Index, Liste begrenzt).

## Nachprüfung vom 16.12.2026 (0.284.0: Planart und Rahmen im IT-Budget)

Geändert: `modules/budget` (Planart `plan_type` an den Budgetposten mit Vorschlag, Filter, Mehrfachbearbeitung und Excel-Spalte; Rahmen je Geschäftsjahr mit `GET /api/budget/frames`, `PUT`/`DELETE /api/budget/frames/{jahr}` nur für `Budget.Manager`), sicherheitskritischer Pfad Migration `0148` (neue Spalte mit Prüfbedingung, Datenübernahme, neue Tabelle `budget_frames`). Unabhängiger Prüfer mit Code, Tests und eigenen Angriffstests gegen eine laufende Instanz (Rollen, Herkunft, Grenzwerte, gleichzeitige Anfragen, XSS, Excel, Audit).

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P61 | Gleichzeitiges erstes Eintragen desselben Rahmens ergab bei einzelnen Anfragen 500. | niedrig | ✅ Einfügen oder Ändern in einem Schritt (`ON CONFLICT DO UPDATE`); Test mit gleichzeitigen Anfragen |
| P62 | Gleichzeitiges Löschen desselben Rahmens ergab mehrfach 200 und mehrere Audit-Einträge. | niedrig | ✅ Löschen mit `RETURNING`, Audit nur bei gelöschter Zeile, sonst 404; Test |
| P63 | Einzeilige Texte im IT-Budget nahmen DEL, C1-Steuerzeichen, Zeilentrenner und Steuerzeichen der Schreibrichtung an (Anzeige daneben ließ sich verfälschen). | niedrig | ✅ `_single_line` weist sie ab (alle einzeiligen Felder des Moduls); Test |
| P64 | Das Audit der Mehrfachbearbeitung von Budgetposten nannte weder den neuen Wert noch die geänderten Posten. | niedrig | ✅ `wert` und `geaenderte_posten` in den Details; Test |
| P65 | Zahlenfelder nehmen auch `true`, `"100"` oder `1e3` an (Pydantic im Standardmodus, wie in der übrigen Anwendung). | Info | akzeptiert: Werte werden in Zahlen umgewandelt und geprüft, keine zusätzlichen Felder wirksam |

**Ohne Fund geprüft:** Zugriff je Rolle auf alle neuen und geänderten Endpunkte (ohne Anmeldung 401, fremde Rolle 403, Rahmen schreiben nur `Budget.Manager`, Einstellungsseite nur Budgetverwalter), Herkunftsprüfung (fehlend, fremd, `null`: 403), Grenzen für Betrag, Jahr und Notiz, Planart nur aus fester Liste (Maske und Mehrfachbearbeitung), Feld der Mehrfachbearbeitung nur aus fester Liste (kein beliebiges `setattr`), Massenzuweisung, Ausgabe nur als Text, Excel-Zellen als Text ohne Formeln, Fehlermeldungen ohne Interna, Audit beim Eintragen, Ändern und Löschen, Migration (Prüfbedingungen, Namen, Datenübernahme, Reihenfolge beim Zurückrollen; das Zurückrollen entfernt Planart und Rahmen).

## Nachprüfung vom 16.12.2026 (0.285.0: Anteile der Budgetposten am Vertrag)

Geändert: `modules/budget` (Feld `shares` beim Anlegen und Ändern von Verträgen, Ausgabe `share_bp` und `shares_manual`, Aufteilung der Vertragszahlungen in der Hochrechnung), sicherheitskritischer Pfad Migration `0149` (neue Spalte `share_bp` mit Prüfbedingung). Unabhängiger Prüfer mit Code, Tests und eigenen Angriffstests gegen eine laufende Instanz (Rollen, Herkunft, Validierung, Randfälle der Aufteilung, XSS, Audit).

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P66 | Eigene Anteile gingen beim Bearbeiten eines Postens mit Vertrag und beim Anlegen von Monatsposten still verloren (Zuordnung neu ohne Anteil, danach automatisch ohne Hinweis). | mittel | ✅ gleiche Zuordnung bleibt unberührt; kommt ein Posten anders dazu oder geht weg, stellen beide Verträge ausdrücklich auf automatisch zurück, mit Audit `budget.vertrag_anteile_zurueckgesetzt`; Tests |
| P67 | Anzeige der Anteile (über alle Posten) und Hochrechnung (nur im Jahr laufende Posten) konnten voneinander abweichen. | niedrig | ✅ eine Regel für beide (`contract_weights`), Anzeige je gewähltem Geschäftsjahr; Test |
| P68 | Anteile nahmen auch `true`, Texte und Kommazahlen an. | Info | ✅ nur ganze Zahlen (`StrictInt`); Test |
| P69 | Das Audit schrieb „automatisch“ vorher und nachher unterschiedlich. | Info | ✅ einheitlich `null` |
| P70 | Die Vorschau der Anteile im Browser rechnete bei sehr großen Beträgen ungenau. | Info | ✅ ganzzahlig mit `BigInt`; Test |

**Ohne Fund geprüft:** Zugriff je Rolle (Anlegen und Ändern nur `Budget.Editor` und `Budget.Manager`, Lesen aller Ausgaben nur mit Budget-Rolle), Herkunftsprüfung, Validierung von `shares` (Schlüssel nur die gewählten Posten, Summe genau 100 %, 0 bis 100 %, höchstens 50 Einträge, fremde oder nicht vorhandene Posten 422 bzw. 409), Massenzuweisung, Randfälle ohne 500 (keine Posten, Beträge 0, nicht laufende Posten, keine Division durch null), Ausgabe nur als Text, Fehlermeldungen ohne Interna, Audit beim Anlegen und Ändern mit Anteilen, Migration (Prüfbedingung passt zur Prüfung der API, Namen, Reihenfolge beim Zurückrollen; bestehende Zuordnungen bleiben automatisch).

## Nachprüfung vom 16.12.2026 (0.287.0: Jahresplanung im IT-Budget)

Geändert: `modules/budget` (Endpunkte `/api/budget/annual-plan`, `planning.py`, Plan aus `PlanBook` in Übersicht und Statistik, Sperren an Rahmen und Löschen von Posten im festgeschriebenen Jahr), `core/validation.py` (422 ohne Eingabe), sicherheitskritische Pfade Migration `0150` (Tabelle `budget_plan_values`, Spalten `approved_at`/`approved_by` an `budget_frames`) und `werkbank/main.py` (Fehlerbehandlung für 422). Unabhängiger Prüfer mit Code und eigenen Angriffstests gegen eine laufende Instanz (Rollen, Herkunft, Eingaben, Sperre, Gleichzeitigkeit, Excel, XSS, Audit, Migration).

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P71 | Im festgeschriebenen Jahr änderte Stilllegen, Umstellen auf ungeplant oder Löschen eines Postens den festen Plan (Löschen entfernte den festen Wert über die Löschregel der Datenbank). | mittel | ✅ Posten mit festem Wert bleiben mit Plan und Planart vom Festschreiben stehen (`frozen_kind`), Löschen solcher Posten 409; Tests |
| P72 | Nach dem Festschreiben angelegte Posten zeigten in der Jahresplanung einen berechneten Plan; Summen, Puffer und Excel wichen von der Übersicht ab. | mittel | ✅ im festgeschriebenen Jahr ohne festen Wert kein Plan (0 €, Hinweis „Nach dem Festschreiben dazugekommen“); Test |
| P73 | Rahmen ließ sich bei festgeschriebenem Plan löschen; zurück blieben feste Werte ohne Möglichkeit, das Festschreiben aufzuheben. | mittel | ✅ Ändern und Löschen des Rahmens bei festgeschriebenem Plan 409; Test |
| P74 | Bewilligter Rahmen ließ sich ohne Aufheben ändern. | niedrig | ✅ mit P73 |
| P75 | Posten-Kennungen über dem Wertebereich der Spalte und einzelne Ersatzzeichen in Texten ergaben 500. | niedrig | ✅ Obergrenze für Posten-Kennungen; 422-Antworten ohne die abgelehnte Eingabe und sicher kodiert (`core/validation.py`); Tests |
| P76 | Der Pflichtgrund nahm unsichtbare und steuernde Zeichen an (Nullbreite, Schreibrichtung). | niedrig | ✅ Steuer-, Format-, Trenn- und Ersatzzeichen abgelehnt, Grund mit mindestens drei sichtbaren Zeichen (auch Notiz am Rahmen); Tests |
| P77 | Gleichzeitiges abweichendes Planen desselben Postens ohne Rahmen konnte Änderungen verlieren und widersprüchliche Audit-Einträge schreiben. | niedrig | ✅ Zeilensperre je Posten beim Planen und Zurücknehmen |
| P78 | Planen und Festschreiben ging auch für vergangene und weit entfernte Jahre. | niedrig | ✅ nur das laufende und die drei nächsten Geschäftsjahre (422); Test |
| P79 | Betrag nahm auch Text und `true` an. | Info | ✅ `StrictInt`; Test |

**Ohne Fund geprüft:** Zugriff je Rolle (Lesen und Export mit jeder Budget-Rolle, Planen, Festschreiben und Aufheben nur `Budget.Manager`, ohne Budget-Rolle 403, ohne Anmeldung 401), Herkunftsprüfung, Grenzen für Beträge, Jahre und Kennungen, nicht passende Posten 404, Sperre bei festgeschriebenem Plan (409) auch bei gleichzeitigen Anfragen, Excel nur mit Text-Zellen (keine Formeln) und fester Dateiname, Ausgabe nur als Text, Fehlermeldungen ohne Interna, Audit für Planen, Zurücknehmen, Festschreiben, Aufheben und Export, Migration (Fremdschlüssel, Prüfbedingungen, Zurückrollen).

## Nachprüfung vom 16.12.2026 (0.288.0: Knöpfe statt Textlinks)

Geändert: sicherheitskritischer Pfad `CLAUDE.md` (neue Pflicht „Knöpfe statt Textlinks“, keine bestehende Regel geändert), dazu nur Gestaltung in `frontend/src` (Klassen der Knöpfe, Symbole). Unabhängiger Prüfer mit dem Unterschied zu `main`: keine Abschwächung der Arbeitsregeln, Bestätigungsdialoge bei allen Aktionen mit Folgen erhalten, keine Handler, Rechte oder Texte verloren, keine internen Angaben.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P80 | „Zusammenführen“ mit einem Ticket sah weiter wie ein Link aus (Titel des Kandidaten), obwohl es eine Aktion mit Folgen ist. | niedrig | ✅ Titel als Text, daneben Knopf „Zusammenführen“ (Nebenaktion, Bestätigung unverändert) |
| P81 | „Antworten“ in Kommentaren öffnet nur die Eingabe. | Info | ✅ leiser Knopf statt Nebenaktion |
| P82 | Der Test findet nur feste Klassennamen. | Info | ✅ im Test vermerkt; heute keine zusammengesetzten Klassen mit `button-link` |

## Nachprüfung vom 17.12.2026 (0.295.1: Spalten für Festschreiben entfernt)

Geändert: sicherheitskritischer Pfad Migration `0151` (entfernt `budget_frames.approved_at`/`approved_by` samt Fremdschlüssel auf `users` und `budget_plan_values.frozen_cents`/`frozen_kind` samt Prüfregeln), dazu `modules/budget/models.py`, Tests der Migrationen 0150 und 0151. Seit 0.294.0 liest und schreibt kein Code diese Spalten. Unabhängiger Prüfer mit dem Unterschied zu `main` und einer eigenen Datenbank: Suche nach verbliebenen Zugriffen, Migration mit Daten hin, zurück und wieder hin, Modelle gegen die migrierte Datenbank, Datensicherung und Wiederherstellung, Audit-Log und Rechte.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P83 | Der Nachweis in diesem Dokument fehlte noch (die CI verlangt ihn bei Migrationen). | mittel | ✅ dieser Abschnitt |
| P84 | Das Verzeichnis in `docs/datenschutz.md` nannte noch, wer einen Plan festgeschrieben hat; dieser Personenbezug fällt mit `approved_by` weg. | niedrig | ✅ Zeile angepasst, Entfall seit 0151 vermerkt |
| P85 | `docs/spec.md` beschrieb noch Festschreiben, Bewilligen und `freeze`/`unfreeze`. | niedrig | ✅ auf festen Rahmen umgeschrieben |
| P86 | Im Handbuch stand noch „Ist der Plan festgeschrieben, gilt er unverändert.“, dazu zwei veraltete Kommentare. | Info | ✅ Satz und Kommentare angepasst |
| P87 | Zurück auf ein älteres Image geht nach 0151 nur, wenn vorher mit dem neuen Image `alembic downgrade 0150` läuft; sonst startet das ältere Image nicht. | Info | ✅ im Changelog vermerkt; der Rückweg selbst ist getestet |
| P88 | Der Test der Migration prüfte nur den Rahmen, keinen Planwert mit Daten. | Info | ✅ Test legt Konto, Posten und Planwert mit festen und abweichenden Beträgen an; abweichender Betrag und Grund bleiben |

**Ohne Fund geprüft:** keine verbliebenen Zugriffe auf die entfernten Spalten in Backend, Frontend, E2E, Datensicherung, Export, Beispiel- und Testdaten (`approved_*` der Geräte-Zuordnung ist eine andere Tabelle); Migration mit Daten hin, zurück und wieder hin ohne Fehler, Rahmen (`amount_cents`, `note`, `updated_by`) und Planwerte (`hand_cents`, `reason`) unverändert; Rückweg legt Prüfregeln und Fremdschlüssel mit denselben Namen wie 0150 an; Modelle gegen die migrierte Datenbank ohne Abweichung; eine Sicherung auf Stand 0150 lässt sich einspielen und wird beim Start hochmigriert; Audit-Log, Rechteprüfungen und Endpunkte unverändert; ein Personenbezug weniger (Datensparsamkeit).

## Nachprüfung vom 19.12.2026 (0.297.0: Zuständigkeiten im IT-Bestand)

Geändert: neues Modul `modules/responsibilities` (Endpunkte `/api/responsibilities`: Liste, Gegenstände, Laufwerke, Personen, Rollen, Auswahl aus Entra und IT-Budget, Mehrfachaktionen, Export), `modules/software/api.py` (Ansprechpartner der Software laufen über die Zuständigkeiten, Rolle aus der Liste), `software/usage.py` und `budget/contacts.py` (Sperre beim Löschen im IT-Budget), neue Prüfung `plain_line` in `core/validation.py`; sicherheitskritische Pfade Migration `0152` (neue Tabellen, Übernahme von `software_contacts`, Fremdschlüssel der alten Tabelle auf `budget_contacts` entfällt), `werkbank/main.py` (Router eingebunden) sowie die Versionsdateien. Unabhängiger Prüfer mit Code und eigenen Angriffstests gegen eine laufende Instanz (alle Endpunkte je Rolle und Art, fremde Kennungen, Mehrfachaktionen, Export, Eingaben, Gleichzeitigkeit, Löschregeln, Migration hin und zurück in eigener Datenbank). Die Korrekturen sind mit Tests in `tests/test_responsibilities.py` und `tests/test_migration_0152.py` belegt und gegen die laufende Instanz wiederholt (80 gleichzeitige Einträge: höchstens 40, kein 500; Export mit IP).

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P89 | Mit „IT-Bestand bearbeiten“ ließ sich über eine selbst angelegte Rolle jeder Ansprechpartner des IT-Budgets (auch „frühere“, durch Hochzählen der Kennung) an ein Laufwerk hängen und so mit Kontaktdaten lesen; im Budget sehen diese Daten nur Budget-Bearbeitende. | mittel | ✅ Neue Einträge nur mit aktiven Ansprechpartnern (wie in der Auswahl); dass die IT eingetragene Ansprechpartner von außen in den Zuständigkeiten sieht, ist in `docs/datenschutz.md` festgehalten; Test |
| P90 | Die Höchstzahl von 40 Zuständigen je Gegenstand wurde bei gleichzeitigen Anfragen überschritten (44). | niedrig | ✅ Zeilensperre auf den Gegenstand vor dem Zählen, auch in der Mehrfachaktion; Test mit parallelen Anfragen |
| P91 | Sehr große Kennungen in Listen (Export, Mehrfachaktion, `budget_contact_ids` der Software) ergaben 500. | niedrig | ✅ Kennungen in Listen wie in Pfaden begrenzt (422); Test |
| P92 | Einzeilige Texte nahmen Zeilen- und Absatztrenner, C1-Steuerzeichen, Schreibrichtungs- und Nullbreitezeichen an, ein Name nur aus Nullbreite war möglich. | niedrig | ✅ gemeinsame Prüfung `plain_line` (`core/validation.py`, Kategorien Cc, Cf, Cs, Zl, Zp) für alle Texte des Moduls und den Namen der Software-Ansprechpartner; Pflichtnamen müssen sichtbar sein; Test |
| P93 | Beim Excel-Export fehlte die IP im Audit-Log. | niedrig | ✅ IP übergeben; an der laufenden Instanz geprüft |
| P94 | Doppelte Einträge bei gleichzeitigen Anfragen ergaben 500 (eindeutiger Index), ebenso Löschen oder Zusammenlegen einer Rolle während eines Eintrags. | niedrig | ✅ `IntegrityError` wird 409 mit Hinweis zum Neuladen (Personen, Rollen, Zusammenlegen, Mehrfachaktion, Software-Ansprechpartner); Test mit parallelen Anfragen |
| P95 | Die Höchstzahl von 60 Rollen wurde bei gleichzeitigem Anlegen überschritten; danach ließ sich die Reihenfolge nicht mehr ändern. | niedrig | ✅ Sperre beim Anlegen (`pg_advisory_xact_lock`); die Reihenfolge nimmt bis zu 500 Kennungen |
| P96 | `%` und `_` in der Kontaktsuche wirkten als Platzhalter. | Info | ✅ maskiert; Test |
| P97 | `zustaendigkeiten.rolle_geaendert` stand für zwei verschiedene Vorgänge. | Info | ✅ Rolle einer Person heißt jetzt `zustaendigkeiten.person_rolle_geaendert` |
| P98 | Migration: Steuerzeichen aus alten Freitexten landeten in Rollennamen, Kürzen ließ Leerzeichen am Ende stehen, für übersprungene Zeilen ohne Person entstanden ungenutzte Rollen. | Info | ✅ Namen bereinigt und getrimmt, Rollen nur für übernommene Zeilen; dass der Rückweg alle Änderungen nach dem Upgrade verwirft, ist im Changelog und in `docs/entscheidungen.md` vermerkt |
| P99 | „Software verwalten“ kann Rollen zusammenlegen, die an Laufwerken vergeben sind (und umgekehrt). | Info | bewusst so (spec: Rollen pflegt, wer IT-Bestand bearbeiten oder Software verwalten darf) |

**Ohne Fund geprüft:** ohne Anmeldung 401 auf allen Endpunkten; Herkunftsprüfung (ohne, fremder, `null`-Origin, nur Referer, Formular) 403; Lesen nur mit `Bestand.*` oder `Software.*`, andere Rollen 403; Pflegen je Art (Laufwerke nur `Bestand.Editor`, Software nur `Software.Manager`) über alle Endpunkte, auch über Kreuz; fremde Kennungen von Personen über einen anderen Gegenstand oder über die Software 404; Personen- und Kontaktsuche nur für Pflegende; Rollen: vergebene nicht löschbar (409), nicht entziehbar (422), doppelte Namen 409; Mehrfachaktionen prüfen jeden Eintrag, Software nicht löschbar, Audit nur mit Zahlen; Massenzuweisung ohne Wirkung; Längen, Typen, kaputtes JSON, Surrogate, große Pfad-Kennungen 422; gespeicherte Texte nur als Text, Excel nur mit Text-Zellen (keine Formeln); gleichzeitige gleiche Namen von Laufwerken und Rollen ohne 500; Löschsperre im IT-Budget für Kontakte und Partner in Zuständigkeiten (409), Zusammenlegen von Partnern behält die Verweise; Migration 0152 hin, zurück und wieder hin, jede Software als Gegenstand, Fremdschlüssel (Gegenstand CASCADE, Rolle und Budget-Kontakt RESTRICT); keine Benachrichtigungen; Audit ohne Namen von Personen. Nicht neu und unverändert: der Name einer Person aus Entra wird beim Eintragen nicht gegen Entra geprüft (wie in Projekten und Software), die 503-Meldung der Personensuche nennt den Grund aus der Graph-Schicht.

## Nachprüfung vom 19.12.2026 (0.298.0: Teams in den Zuständigkeiten)

Geändert: `modules/responsibilities` um Teams aus Entra erweitert (`teams.py` mit Suche, Angaben und Besitzern über Graph, nur lesend; `fake_teams.py` mit erfundenen Teams nur in Test- und Entwicklungsumgebung ohne Verbindung zu Entra; Endpunkte `GET …/choices/teams`, `POST …/teams`, `POST …/subjects/{id}/team/refresh`, Austragen über `DELETE …/subjects/{id}` und Mehrfachaktion), täglicher Auftrag `zustaendigkeiten.teams` in `worker/tasks.py`; sicherheitskritischer Pfad Migration `0153` (Tabellen `responsibility_teams`, `responsibility_team_owners`, Spalte `team_id` und neue Prüfregeln an `responsibility_subjects`, `for_team`/`required_team` an Rollen) sowie die Versionsdateien. Keine neue Berechtigung in Entra (`GroupMember.Read.All`/`Group.Read.All` waren schon vergeben). Unabhängiger Prüfer mit Code und eigenen Angriffstests gegen eine laufende Instanz und mit Migration hin und zurück in eigener Datenbank. Die Korrekturen sind mit Tests in `tests/test_responsibilities.py` belegt und gegen die laufende Instanz wiederholt (40 gleichzeitige Abgleiche: alle 200).

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P100 | Gleichzeitiger Abgleich desselben Teams ergab 500 (doppelter Schlüssel bei den Besitzern); der tägliche Auftrag konnte dadurch für alle übrigen Teams abbrechen. | niedrig | ✅ Erst Entra lesen, dann die Zeile des Teams sperren und schreiben; 409 statt 500 bei Restfällen; der Auftrag fängt Fehler je Team ab; Test mit parallelen Abgleichen |
| P101 | „Software verwalten“ konnte über das Zusammenlegen von Rollen Zuständigkeiten an Teams (und Laufwerken) umhängen, „IT-Bestand bearbeiten“ an Software. | niedrig | ✅ Zusammenlegen nur, wer alle Arten pflegen darf, an denen die Rolle vergeben ist (sonst 403 mit Grund); ersetzt die Einordnung „bewusst so“ von P99; Test |
| P102 | Fehlertexte von Graph (Status, Fehlercode, request-id, bei der Anmeldung MSAL-Codes) standen am Team und waren für alle Lesenden sichtbar. | niedrig | ✅ Am Team und in 503-Antworten nur kurze feste Texte, die Details im Log; Test |
| P103 | Anfragen an Graph aus der Oberfläche konnten mit Wiederholungen minutenlang dauern, bei offener Datenbank-Transaktion; Fehler der Anmeldung außerhalb von httpx ergaben 500. | niedrig | ✅ Aus der Oberfläche ohne Wiederholungen und mit 10 s Zeitlimit, Transaktion vor der Anfrage beendet, alle Fehler werden `TeamsError` (503) |
| P104 | Das Audit-Log nannte das Team nicht; nach dem Austragen war nicht mehr nachvollziehbar, welche Gruppe betroffen war. | niedrig | ✅ Objekt-ID der Gruppe in den Details von Eintragen, Abgleich und Austragen; Test |
| P105 | Anmeldename der Besitzer wurde gespeichert, aber nicht genutzt; Steuerzeichen in der Suche und in Texten aus Entra; „kein aktiver Besitzer“ auch bei gescheitertem Abgleich; die Gruppenart wurde beim Abgleich nicht erneut geprüft. | Info | ✅ Anmeldename entfällt (Datensparsamkeit), Suche mit `plain_line`, Texte aus Entra bereinigt, Hinweis nur nach erfolgreichem Abgleich, eine Gruppe, die kein Team mehr ist, gilt als „nicht mehr vorhanden“ |

**Ohne Fund geprüft:** Lesen mit `Bestand.*` und `Software.*`, andere Rollen 403; Teams suchen, eintragen, abgleichen, austragen und Personen an Teams pflegen nur mit `Bestand.Editor` (auch über Kreuz und in Mehrfachaktionen); Herkunftsprüfung; Abgleich auf Laufwerk, Software oder unbekannte Kennung 404, ungültige Kennungen 422; Personen über fremde Gegenstände 404; Besitzer über die API nicht änderbar; `group_oid` nur als Objekt-ID (Groß/Klein angeglichen), Pfadteile und OData in der Kennung 422; Graph-Adressen nur aus geprüften Objekt-IDs, Folgeseiten auf den Graph-Host begrenzt, keine Weiterleitungen, `$search` ohne Anführungszeichen und Backslash, `$filter` fest; gleichzeitiges Eintragen desselben Teams ein 201, sonst 409; Rollen-Prüfregeln für Teams; Austragen nimmt Besitzer und Zuständigkeiten mit, Software 422; Export nur mit Text-Zellen; Migration 0153 hin, zurück (nur Teams fallen weg) und wieder hin, `alembic check` ohne Abweichung; Ersatz-Teams nur ohne Verbindung zu Entra und nur in Test oder Entwicklung mit Test-Login, der tägliche Auftrag nur mit eingerichteter Verbindung; Ausgabe nur als Text.


## Nachprüfung vom 19.12.2026 (0.299.0: Laufwerke und Teams am Ticket)

Geändert: `modules/responsibilities/tickets_api.py` (Verknüpfen von Laufwerken und Teams mit Tickets, Vorschlag aus Name und Pfad, „Passt nicht“, verknüpfte Tickets am Eintrag), Router in `main.py`, Migration 0154 (`responsibility_ticket_links`, `responsibility_ticket_dismissals`), `tickets/retention.py` (Anonymisieren leert, wer Software, Laufwerke oder Teams verknüpft hat), Höchstzahl für Laufwerke und Teams. Geprüft gegen die laufende Instanz mit zwei Ticket-Bereichen und allen Rollenkombinationen, dazu unabhängiger Prüfer.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P106 | Keine Höchstzahl für Laufwerke und Teams; Vorschlag und Auswahl im Ticket wuchsen mit jedem Eintrag (2000 Laufwerke: 0,65 s und 320 KB je Aufruf). Nur mit `Bestand.Editor`. | niedrig | ✅ Höchstens 1000 Laufwerke und 1000 Teams (422, beim Laufwerk mit Sperre gegen gleichzeitiges Anlegen); Kandidaten je Aufruf nur einmal gelesen; Test |
| P107 | Ein kurzer Pfad (z. B. „tung“) wurde mitten in Wörtern erkannt und als sicherster Vorschlag ganz oben angezeigt. | niedrig | ✅ Pfad zählt nur mit Trennzeichen und als ganzes Stück (nicht mitten im Wort), `/` und `\` gleich; Test |
| P108 | Teams, die es in Entra nicht mehr gibt, ließen sich über die API verknüpfen. | niedrig | ✅ Verknüpfen 422; Lösen und „Passt nicht“ bleiben möglich; Test |
| P109 | Zwischen Prüfung und Schreiben konnte das Anonymisieren laufen; der Name, wer verknüpft hat, wäre stehen geblieben. | niedrig | ✅ Ticket beim Ändern gesperrt (`FOR UPDATE`) und danach erneut geprüft (409) |
| P110 | „Passt nicht“ stand nicht im Audit-Log. | Info | ✅ `zustaendigkeiten.ticket_vorschlag_abgelehnt`; Test |
| P111 | Verknüpfte Tickets am Eintrag: Grenze von 500 griff vor dem Filtern nach Bereichen, die Anzahl verborgener Tickets konnte zu klein sein. | Info | ✅ Erst nach sichtbaren Bereichen filtern, verborgene getrennt zählen |
| P112 | `subject_id` nahm `true` und Zahlen als Text an. | Info | ✅ Strenge Prüfung (`strict`); Test |
| P113 | Wer verknüpft hat, steht nur als Name ohne Objekt-ID. | Info | Bewusst so: wird nirgends angezeigt (keine Personenanzeige nötig), dient nur der Nachvollziehbarkeit neben dem Audit-Log; beim Anonymisieren geleert |

**Ohne Fund geprüft:** Ohne IT-Rolle (`Bestand.*`/`Software.*`) alle Endpunkte 403, auch für nicht vorhandene Tickets (keine Aufzählung); Tickets fremder Bereiche 404 wie nicht vorhandene; Verknüpfen nur mit Bearbeitungsrecht im Ticket-Bereich; Software-Einträge lassen sich hier nicht verknüpfen (422); anonymisierte Tickets 409, beim Lesen ohne Vorschläge und Auswahl; Anonymisieren leert den Namen (auch bei Software-Verknüpfungen, bisher übersehen); 20 gleichzeitige Verknüpfungen ergeben einmal 201, sonst 409, nie 500; „Passt nicht“ und Löschen parallel ohne 500; CSRF (fremder Origin, `null`, `text/plain`) 403; keine Regex-Einschleusung (Namen und Pfade mit `re.escape`), Laufzeit linear; am Eintrag aus fremden Bereichen nur die Anzahl; Migration mit `ON DELETE CASCADE`, eindeutig je Ticket und Eintrag, Rückweg vollständig; keine Benachrichtigung.


## Nachprüfung vom 19.12.2026 (0.300.0: Zuständigkeiten in der Dokumentation)

Geändert: `modules/doku/refs.py`, `content.py`, `d3_api.py`: Verweisarten `laufwerk` und `team`, Live-Baustein `zustaendigkeiten` (Eigenschaft `subject`), Rückverweise auch über den Live-Baustein; im Blatt eines Laufwerks oder Teams „In der Dokumentation“. Keine Migration. Geprüft gegen die laufende Instanz mit Doku-Rollen mit und ohne IT-Rolle, dazu unabhängiger Prüfer.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P114 | Rückverweise einer Software zählten auch den Live-Baustein „Zuständigkeiten“ für Personen ohne IT-Rolle; über eine eigene Seite ließ sich so auflisten, welche Software einen Eintrag hat. | niedrig | ✅ Live-Baustein zählt bei Rückverweisen nur für Lesende mit `Bestand.*`/`Software.*`; Test |
| P115 | Kennungen von Verweisen prüften mit `isdigit()` und nahmen hochgestellte und breite Ziffern, `0` und führende Nullen an; ein solcher Knoten ließ die Anzeige aller Verweise der Seite scheitern (422). Betrifft alle Verweisarten. | niedrig | ✅ Überall nur `[1-9][0-9]{0,11}` (Inhalt, Auflösen, Rückverweise); die Ticketsuche nimmt nur ASCII-Ziffern als Nummer; Test |
| P116 | `subject` im Live-Endpunkt nahm Zahlen als Text und `true` an. | Info | ✅ Strenge Prüfung (`strict`); Test |
| P117 | Die Auswahl für den Live-Baustein liefert alle Einträge ohne Grenze. | Info | Bewusst so: Laufwerke und Teams sind auf je 1000 begrenzt (P106), mit rund 1000 Einträgen 146 KB in 20 ms; bei Bedarf später Suche |

**Ohne Fund geprüft:** Ohne IT-Rolle liefern Auflösen, Suche, Live-Baustein und Auswahl nur `allowed: false` ohne Angaben, gleich für vorhandene und nicht vorhandene Einträge; nur lesende IT-Rollen sehen die Inhalte; Rückverweise nur auf lesbare Seiten (fremde Arbeitsbereiche, Seiten mit eigenem Recht „Kein Zugriff“ fehlen); `subject` im Seiteninhalt und im Endpunkt bei Text, negativen, riesigen Zahlen, Objekten und Listen 422; JSONPath nur mit gebundenen Variablen; Suche maskiert Platzhalter; Namen und Pfade als Text (kein HTML), Links aus Zahlen gebaut; CSRF 403.


## Nachprüfung vom 23.12.2026 (0.310.1: E2E-Tests bei mehreren Workern, Knopfleiste am Handy)

Geändert: `CLAUDE.md` (Regel „Abstände“: überholter Hinweis auf eine Zahl in `Spacing.test.ts` entfernt), Versionsdateien (nur die eigene Version), E2E-Tests (`personId`, Sperre in `shared.ts`), `styles.css` (`.panel .form-actions`). Unabhängiger Prüfer gegen den Diff.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P175 | Die Ports der Testsperre lagen im Bereich für ausgehende Verbindungen; eine zufällige Belegung hätte Tests aufgehalten. | Info | ✅ Ports darunter gewählt |
| P176 | Die CI läuft mit einem Worker und prüft den parallelen Betrieb der E2E-Tests nicht. | Info | lokal mit 4 und 6 Workern geprüft |

**Ohne Fund geprüft:** keine Regel in `CLAUDE.md` abgeschwächt; alle Rechteprüfungen (403, „Seite nicht gefunden“) in den geänderten Tests erhalten, nichts übersprungen; Sperre nur an 127.0.0.1, ohne Datenaustausch, nicht im Image; Test-Login unverändert und in Produktion gesperrt; keine internen Angaben.

## Nachprüfung vom 20.12.2026 (0.301.1: Kostenstellen in „Zusammenführung prüfen“)

Geändert: `modules/inventory/position_reviews.py` („Abteilung wählen“ auch ohne Stelle, je Kostenstelle für alle offenen Vorgänge, Mehrfachaktion `abteilung`, `forget_positions`), Löschwege für Stellen (`inventory/staff.py`, `staff_bulk_api.py`, `staff_import.py`, `licensing/api.py`, `licensing/bulk_api.py`), Migration 0156 (Altfälle). Geprüft gegen die laufende Instanz, dazu unabhängiger Prüfer.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P128 | Mehrfach löschen in der Lizenzverwaltung räumte die Vorgänge nicht auf. | mittel | ✅ `forget_positions` auch dort; Test |
| P129 | Gleichzeitig Abteilung wählen und Stelle löschen: Verklemmung (Deadlock) oder Fremdschlüsselfehler, jeweils 500. | mittel | ✅ Feste Sperr-Reihenfolge (erst Vorgänge, dann Stellen) in allen Wegen, Stellen beim Entscheiden gesperrt geladen, gelöschte übersprungen; Test |
| P130 | Abteilung wählen überschrieb Stellen mit einer anderen Abteilung ohne Hinweis; die Vorschau zeigte immer „ohne Abteilung“. | mittel | ✅ Stellen mit Abteilung behalten sie; Vorschau und Bestätigung nennen je Vorgang „N ohne Abteilung“ bzw. „bleibt: …“; Test |
| P131 | Gemerkte Kostenstelle gleichzeitig mit dem Abgleich der Personalliste: 500 (doppelter Schlüssel). | niedrig | ✅ Upsert; Test mit schon vorhandenem Schlüssel |
| P132 | Mehrfachaktion nahm nur die gewählten Vorgänge, nicht die ganze Kostenstelle; das Ergebnis zählte gleichzeitig Entschiedenes mit. | niedrig | ✅ Ganze Kostenstelle wie im Einzelfall; gezählt wird, was wirklich geändert wurde |
| P133 | Kennungen über dem Zahlenbereich der Datenbank ergaben 500. | niedrig | ✅ Obergrenzen in Pfad, Abteilung und Auswahl (422); Test |
| P134 | Migration 0156 brach bei ungewöhnlichen Werten in `position_ids` ab. | niedrig | ✅ Nur ganze Zahlen bleiben (Ziffern-Text wird Zahl), sonst leer; Test |
| P135 | Audit nannte nur Zahlen; Schließen durch Löschen steht nicht als eigener Eintrag. | Info | ✅ Vorgänge, Kostenstelle und „gemerkt“ im Eintrag; Schließen durch Löschen steht am Vorgang („Stelle gelöscht“, wer) und im Eintrag `stelle_geloescht` |

**Ohne Fund geprüft:** Leserollen 403, ohne Anmeldung 401; CSRF 403; Eingaben (Abteilung, Auswahl, Grund, Art) 422; leere Kostenstelle „betrifft keine Kostenstelle“; parallele Entscheidungen derselben Kostenstelle: genau eine gewinnt, sonst 409; Löschen über den IT-Bestand nimmt die Stelle aus den Vorgängen. `Lizenzen.Verwaltung` darf hier wie bisher entscheiden. Mehrfachaktionen ab 500 Einträgen laufen weiterhin im Vordergrund (wie „Bewusst so lassen“ schon vorher); offen für später.

## Nachprüfung vom 23.12.2026 (0.314.0: Lizenzen ohne Personen als Zahl)

Neu: `PUT …/quotas/{id}/used` in `modules/software/leader_api.py`, `modules/software/counting.py` (zählt ein Kontingent Personen oder eine Zahl), Migration 0164. Sicherheitskritischer Pfad: `backend/migrations/versions/0164_software_lizenzen_als_zahl.py`. Unabhängiger Prüfer mit Code und eigenen Angriffen auf eine laufende Instanz. Kein Fund „hoch“ oder „mittel“.

| # | Fund | Schwere | Bezug | Stand |
|---|---|---|---|---|
| P1 | Eine alte Zahl galt nach dem Wechsel zu „Pro Person“ und zurück wieder als aktuell | niedrig | V2.3 | ✅ der Wechsel löscht Zahl und Notiz und steht im Verlauf (`test_old_number_never_comes_back`) |
| P2 | Kontingent gleichzeitig ändern und löschen: Fehler 500 | niedrig | V16 | ✅ gesperrt gelesen, dann 404 |
| P3 | Unbestätigte Zu- und Abgänge wären bei der Zahl nicht mehr zu sehen | niedrig | V14 | ✅ bis zur Bestätigung bleibt die Liste (`test_unconfirmed_changes_keep_the_list`) |
| P4 | Leere Anfrage löschte die Zahl, `true` galt als 1 | Info | V2.2.1 | ✅ Pflichtfeld, nur ganze Zahlen oder leer |
| P5 | Nach dem Leeren (12 Monate außer Betrieb) ließ sich die Zahl noch ändern, die Notiz blieb | Info | V14 | ✅ 409, die Notiz wird mit geleert |
| P6 | Audit-Log nannte weder alte Zahl noch Modellwechsel | Info | V16 | ✅ vorher und nachher, Modellwechsel |

**Bewusst so:** Speichern zwei Personen gleichzeitig, gilt die letzte Zahl; der Verlauf zeigt beide.

**Ohne Fund geprüft:** ohne Anmeldung (401), fremde Rolle und `Software.Reader` (403), Kontingent einer anderen Software (404), fremder und fehlender Origin (403), Grenzwerte und falsche Typen (422), Steuerzeichen in der Notiz (422), HTML nur als Text, Aufnehmen und Verschieben von Personen in ein solches Kontingent (409, einzeln und mehrfach), 40 parallele Durchläufe mit Modellwechsel, Aufnehmen und Zahl setzen, Audit-Log ohne Notiztexte und Namen.

## Nachprüfung vom 23.12.2026 (0.312.0: Kontingent folgt der Gruppe, Verlauf der Nutzerliste)

Neu: `modules/software/leader_api.py` (`GET …/quotas/{id}/leader/preview`, `PUT …/leader`, `POST …/leader/empty`, `GET …/history`), `modules/software/follow.py` (Übernahme im Abgleich), Aktion `bestaetigen`, Migration 0163. Sicherheitskritische Pfade: `backend/migrations/versions/0163_software_gruppe_fuehrt.py`, `backend/werkbank/main.py` (nur der neue Router). Unabhängiger Prüfer mit Code und eigenen Angriffen auf eine laufende Instanz, Gruppen in der Datenbank nachgestellt. Kein Fund „hoch“.

| # | Fund | Schwere | Bezug | Stand |
|---|---|---|---|---|
| P1 | Mehrfachaktion, die auf das Umstellen eines Kontingents wartete, arbeitete mit dem alten Stand und änderte die Liste trotz „folgt der Gruppe“ | mittel | V2.3 | ✅ nach der Sperre wird alles neu gelesen (`test_switching_wins_over_changes_that_waited`) |
| P2 | Zwei Gruppen gleichzeitig entfernt: Das Kontingent folgte danach keiner Gruppe, die Liste fror ein | mittel | V2.3 | ✅ Prüfung unter Sperre von Gruppen und Kontingent |
| P3 | Verlauf wurde nur mit eingerichteter Entra-Verbindung nach 12 Monaten gelöscht | niedrig | V14 | ✅ im täglichen Auftrag, der immer läuft |
| P4 | Offene Zugänge blieben nach „Gruppe ist wirklich leer“ stehen | niedrig | V2.3 | ✅ werden mit erledigt |
| P5 | Kontingent löschen während des Abgleichs: gegenseitige Sperre, Fehler 500 | niedrig | V16 | ✅ überall dieselbe Reihenfolge (`test_removing_a_quota_waits_for_the_sync`) |
| P6 | Kontingent an der Gruppe ohne Obergrenze: Fehler 500 | niedrig | V2.2.1 | ✅ 422 |
| P7 | „Seit“ und Notiz blieben nach der Bestätigung im Verlauf gespeichert | Info | V14 | ✅ werden mit der Bestätigung gelöscht |
| P8 | Mehrfachaktion im Hintergrund, die nicht mehr geht, meldete sich nicht | Info | V16 | ✅ Meldung über die Glocke mit Grund |

**Bewusst so:** Nur eine ganz leere Gruppe hält die Übernahme an. Fallen viele, aber nicht alle weg, gilt das sofort; die Abgänge werden gemeldet, und „Seit“ und Notiz kommen zurück, wenn die Person vor der Bestätigung wieder in der Gruppe ist.

**Ohne Fund geprüft:** alle neuen Routen ohne Anmeldung (401), mit fremden Rollen (403) und mit `Software.Reader` (nur Lesen und Verlauf); Kontingent einer anderen Software (404); Verlauf bleibt auf das Kontingent beschränkt; fehlender und fremder Origin (403); Aufnehmen, Herausnehmen und Verschieben hinein und hinaus bei „folgt der Gruppe“ (409, einzeln und mehrfach); leere, gelöschte und nicht lesbare Gruppe (Liste bleibt); veraltete Vorschau (409); paralleles Abgleichen, Bestätigen und Umstellen ohne Fehler; Namen mit HTML nur als Text; Meldungen und Audit-Log nur mit Zahlen, ohne Personen. Nicht live geprüft: Antworten eines echten Entra.

## Nachprüfung vom 23.12.2026 (0.310.0: Personenliste je Kontingent)

Neu: `modules/software/persons_api.py` mit `GET|POST …/quotas/{id}/persons`, `PUT …/persons/{oid}`, `POST …/persons/decide`, `…/bulk/preview`, `…/bulk/apply` und `…/export`; die Routen `…/quotas/{id}/users` und `…/mismatches` entfallen. Sicherheitskritischer Pfad: `backend/werkbank/main.py` (nur der neue Router). Unabhängiger Prüfer mit Code und eigenen Angriffen auf eine laufende Instanz. Kein Fund „hoch“ oder „mittel“.

| # | Fund | Schwere | Bezug | Stand |
|---|---|---|---|---|
| P1 | Ziel-Kontingent ohne Obergrenze: sehr große Zahl führte zu einem Fehler 500 | niedrig | V2.2.1 | ✅ Obergrenze, 422 (`test_input_limits`) |
| P2 | Kennung einer Testanmeldung länger als die Spalte führte beim Hinzufügen zu einem Fehler 500 | niedrig | V2.2.1 | ✅ höchstens 36 Zeichen, 422 |
| P3 | Name nur aus Leerzeichen sowie Trenn- und Richtungszeichen (z. B. U+202E) wurden gespeichert; die Anzeige eines Namens ließ sich damit verdrehen | niedrig | V2.2.1 | ✅ `single_line` lehnt sie im ganzen Bereich Software ab |
| P4 | „Seit“ nahm jedes Datum an | Info | V2.2.1 | ✅ frühestens 1990 |
| P5 | Export der Personen ohne IP im Audit-Log | Info | V16 | ✅ ergänzt |
| P6 | Nach dem Leeren der Listen (12 Monate außer Betrieb) ließen sich wieder Personen eintragen, die dann nicht mehr gelöscht wurden; Entscheidungen „Bewusst so lassen“ blieben stehen | Info | V14 | ✅ 409, Entscheidungen werden mit geleert (`test_software_lifecycle.py`) |

**Bewusst so:** Das Audit-Log nennt je Vorgang Anzahl, Kontingent und Entscheidung, nicht die betroffene Person (Datensparsamkeit).

**Ohne Fund geprüft:** alle sieben Routen ohne Anmeldung (401) und mit zehn anderen Konten bzw. Rollen (403), `Software.Reader` nur Lesen und Export; Kontingent einer anderen Software in der Adresse (404) und als Ziel (422), zusätzliche Felder im Körper wirkungslos; fehlender und fremder Origin (403); Grenzen für Anzahl, Länge und Größe; doppelte und unbekannte Kennungen; Excel nur als Inline-Text ohne Formeln; Namen mit HTML nur als Text; gleichzeitiges Hinzufügen, Ändern, Herausnehmen und Verschieben ohne Fehler und ohne doppelte Einträge; keine Preise in der Antwort. Abgleich mit Gruppen, „Bewusst so lassen“ und der Auftrag im Hintergrund (Rechte werden dort neu geprüft) nur mit Tests und im Code geprüft, nicht live.

## Nachprüfung vom 22.12.2026 (0.307.0: Zuständig und Verlauf der öffentlichen IPs)

Neu: `GET /api/netz/ip-verlauf`, `GET /api/netz/choices/software`, Spalte `software_id`, Tabelle `net_ip_history` (Migration 0161). Keine sicherheitskritischen Pfade berührt. Tests in `tests/test_network_ips.py` (`test_ips_software_responsible_and_history`).

**Ohne Fund geprüft:** Verlauf nur mit `Netz.Reader`/`Netz.Editor` (`Bestand.Reader` 403), Adresse geprüft (422 bei Unsinn), höchstens 200 Einträge; Auswahl der Software nur für `Netz.Editor`; Zuständige und Link nur mit `Bestand.*`/`Software.*` (Test: ohne diese Rechte steht kein Personenname in der Antwort); unbekannte Software 422; Texte im Verlauf gekürzt (Notiz 200 Zeichen), Ausgabe nur als Text.

## Nachprüfung vom 22.12.2026 (0.306.0: Netz in der Dokumentation)

Geändert: `doku/refs.py`, `doku/content.py`, `doku/d3_api.py` (Verweise `zone`, `dnseintrag`, `ip`, Live-Baustein `dns`). Keine sicherheitskritischen Pfade berührt (`doku/access.py` und `collab.py` unverändert). Tests in `tests/test_doku_netz.py`, E2E in `e2e/tests/doku.spec.ts`.

**Ohne Fund geprüft:** Auflösen, Suche, Live-Baustein, Auswahl der Zonen und Rückverweise nur mit `Netz.Reader`/`Netz.Editor`; ohne Recht „Kein Zugriff“ ohne Titel, Stand oder Hinweis, ob es das Objekt gibt; Rückverweise nur für Seiten, die die Person lesen darf; im Seiteninhalt stehen nur Art und Kennung (Ziffern), `rtype` nur aus einer festen Liste (sonst 422, auch im Inhalt), `zone` als ganze Zahl; Werte der Einträge werden nur als Text gezeigt; die Suche nutzt Parameter und maskiert `%` und `_`.

## Nachprüfung vom 22.12.2026 (0.305.0: Firewall-Bezug der öffentlichen IPs)

Geändert: `modules/network/ips.py` liest die gespeicherten FortiGate-Stände (`mon_fg_snapshots`) und zeigt je öffentlicher Adresse VIPs, IP-Pools und Interfaces. Keine sicherheitskritischen Pfade berührt, kein neuer Zugriff auf die Geräte. Tests in `tests/test_network_ips.py` (`test_ips_firewall_from_fortigate`).

**Ohne Fund geprüft:** Einzelheiten der Firewall (Gerätename, Objektname, internes Ziel und Port) nur mit `FortiGate.Reader`; ohne dieses Recht nur die Anzahl und ein Hinweis ohne Namen, auch im Excel-Export (Test: die Antwort enthält keinen Gerätenamen); nur eingeschaltete Geräte; große Bereiche (über 256 Adressen) werden nicht aufgelöst (keine Last durch riesige VIP-Bereiche); fehlerhafte Werte im Stand werden übersprungen; Links auf die FortiGate-Objekte prüfen dort wie bisher die Rolle.

## Nachprüfung vom 22.12.2026 (0.304.0: öffentliche IP-Adressen)

Neu: `modules/network/ips.py` mit `GET /api/netz/ips`, `POST|PUT|DELETE /api/netz/ip-blocks…`, `POST|PUT|DELETE /api/netz/ips…`, Export, Mehrfachbearbeitung und Bestätigen fremder Adressen; Migration 0160. Keine sicherheitskritischen Pfade berührt (Routen über `network/api.py` übernommen, `main.py` unverändert). Eigene Prüfung mit Tests in `tests/test_network_ips.py`; kein Zugriff auf andere Systeme, keine Abfragen nach außen.

**Ohne Fund geprüft:** Rechte je Rolle für jede neue Route (Lesen nur `Netz.Reader`/`Netz.Editor`, Ändern, Export-Audit, Mehrfachaktionen und Bestätigen nur `Netz.Editor`; `Bestand.Reader` 403; ohne Anmeldung 401 über `test_routes_anonymous.py`); Vertrag nur mit Budget-Recht wählbar (403), ohne Budget-Recht nur „verknüpft“; Eingaben: Netze nur mit Präfix, strikt, ohne Scope-ID, IPv4-mapped, Loopback, Link-Local, Multicast, zu große Blöcke; Adressen nur innerhalb eines Blocks, nicht Netz/Broadcast; Texte einzeilig ohne Steuerzeichen, Längen begrenzt; Überschneidung und gleichzeitiges Anlegen über Sperre der Blöcke und eindeutige Spalten (409 statt 500); Ausgaben nur als Text (React), Excel als Inline-Text ohne Formeln; Mehrfachaktion prüft jeden Eintrag serverseitig, ein Audit-Eintrag je Vorgang; Bestätigen nur für einen aktuell vorhandenen Eintrag (404), doppelt 409, Grund Pflicht.

## Nachprüfung vom 22.12.2026 (0.303.0: interne Zonen über eigene DNS-Server)

Neu: `modules/network/internal_dns.py` (DNS-Client über UDP und TCP Port 53), `internal_servers` und `POST /api/admin/settings/netz-dns/test-intern` (nur `Werkbank.Admin`), Prüfung „intern“ der Zonen, Abfrage interner Zonen im Abgleich. Keine sicherheitskritischen Pfade berührt. Unabhängiger Prüfer gegen die laufende Testinstanz und den Code; Angriffstests in `tests/test_network.py` (`test_internal_servers_fixed_allowlist`, `test_internal_transport_deadline_and_stray_packets`, `test_records_of_child_zone_not_mixed`, `test_internal_servers_only_internal_addresses`).

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P164 | Die Frist galt nur je `recv`; ein Server, der die TCP-Antwort Byte für Byte tröpfelt, hielt einen Abgleich-Thread bzw. die Anfrage „DNS-Server prüfen“ minutenlang fest. | mittel | ✅ eine Frist von 3 s je Weg für die ganze Antwort (`_rest`), Test |
| P165 | Die Adressprüfung nutzte `is_private`; damit galten Teredo (2001::/23) und 6to4 (2002::/16) als intern, über 6to4 auch Loopback und Link-Local. | niedrig (nur Admins) | ✅ feste Liste 10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7; IPv4-mapped und Scope-IDs abgelehnt; Test |
| P166 | Ein Eintrag der öffentlichen Elternzone, der unter eine interne Unterzone fällt (gleicher Name und Typ), mischte sich mit dem internen Soll; je nach Reihenfolge ging ein interner Wert an den öffentlichen Resolver oder umgekehrt. | niedrig | ✅ solche Einträge werden nur in der spezifischeren Zone geprüft; Test |
| P167 | Ein einziges gefälschtes UDP-Paket mit falscher Kennung brach die Abfrage ab (keine Vergiftung, Kennung und Frage werden geprüft). | niedrig | ✅ fremde Pakete werden bis zur Frist verworfen; Test |
| P168 | Gleiche Server in anderer Schreibweise (`fd00::1`, `fd00:0::1`) wurden doppelt angenommen. | Info | ✅ einheitliche Schreibweise gespeichert |
| P169 | Sonderadressen (Dokumentation, Benchmark, 0.0.0.0/8) und Scope-IDs wurden angenommen. | Info | ✅ mit P165 |
| P170 | Kein Längenlimit je Server-Eintrag vor dem Parsen. | Info | ✅ höchstens 64 Zeichen je Eintrag |

**Ohne Fund geprüft:** Rechte der neuen und geänderten Endpunkte je Rolle (nur Admin für die Einstellungen, nur `Netz.Editor` für Zonen), CSRF über Origin; Namen, Ports, CIDR, oktale und hexadezimale Formen als Server abgelehnt; Kombination Art/Prüfung (intern + öffentlich und umgekehrt 422); DNS-Client gegen falsche Kennung, falsche Frage, kurze Antworten, fehlendes QR-Bit, Länge 0, abgebrochene Verbindung, Kompressionsschleifen und 300 000 Fuzz-Antworten; Fehlermeldungen ohne Interna; DNS-Antworten in der Oberfläche nur als Text, Excel ohne Formeln; Audit der Einstellung und des Tests.

## Nachprüfung vom 22.12.2026 (Abstands-Stufen, ohne Version)

Geändert: `CLAUDE.md` (Regel „Abstände“ um die Stufen ergänzt), `e2e/tests/helpers.ts` (`expectControlsApart` schneller), `components/Spacing.test.ts`, `styles.css` (Stufen als Variablen, ohne geänderten Wert). Unabhängiger Prüfer gegen den Diff.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P161 | Zählregel für alte Lücken prüfte nur „höchstens“; nach dem Umstellen wäre Spielraum für neue freie Werte geblieben. | niedrig | ✅ prüft genau die Zahl; wer umstellt, senkt sie |
| P162 | Jede Variable mit Namen auf `-gap` galt als erlaubt; damit ließ sich die Zählregel umgehen. | niedrig | ✅ nur noch die drei festen Variablen erlaubt |
| P163 | Für `margin` und `padding` gibt es keinen Test, nur die Regel. | Info | in `design.md` so festgehalten |

**Ohne Fund geprüft:** keine Regel in `CLAUDE.md` abgeschwächt; keine internen Angaben oder Rechte; axe und Breitenprüfung unverändert vor der Abstandsprüfung; Sortierung und Abbruch in `expectControlsApart` lassen keine Paare aus; Beschränkung auf den sichtbaren Bereich wie zuvor durch `elementFromPoint`.

## Nachprüfung vom 22.12.2026 (0.302.1: Regel und Prüfung für Abstände)

Geändert: `CLAUDE.md` (neue Pflicht „Abstände“, keine bestehende Zeile geändert), Versionsdateien (nur die Version), dazu `e2e/tests/helpers.ts` (`expectControlsApart`), `components/Spacing.test.ts`, Gestaltung einzelner Seiten. Unabhängiger Prüfer gegen den Diff.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P159 | Die Ausnahme `data-abstand="verbunden"` gilt für alles unter dem Behälter; an einem großen Behälter wäre die Abstandsprüfung dort still aus (andere Prüfungen nicht betroffen). | niedrig | ✅ `Spacing.test.ts` erlaubt das Attribut nur an einer festen Liste von Stellen; jede neue fällt im Review auf |
| P160 | Der Quelltext-Test zählt eine Klasse schon als „mit Abstand“, wenn sie in irgendeiner Regel mit `gap` vorkommt. | niedrig | bewusst so: Qualitätsprüfung, keine Sicherheitsfunktion; die E2E-Prüfung misst das Ergebnis im Browser |

**Ohne Fund geprüft:** keine Regel in `CLAUDE.md` abgeschwächt oder entfernt; keine internen Angaben; keine zusätzlichen Rechte für KI-Sitzungen; `expectControlsApart` läuft zusätzlich nach axe und der Breitenprüfung und kann sie nicht überspringen; Bestätigungsdialoge und gesperrte Knöpfe der geänderten Seiten unverändert; in den Abhängigkeitsdateien nur die Version.

## Nachprüfung vom 22.12.2026 (0.302.0: IT-Bestand › Netz, DNS-Zonen ohne NetBox)

Geändert: neues Modul `modules/network` (`api.py`, `check_api.py`, `admin.py`, `service.py`, `zonefile.py`, `models.py`), Migration 0159 (`net_zones`, `net_records`, Einstellung `netz.dns`), `main.py` (Router), `monitoring/admin.py` (NetBox nur noch zur Übernahme), `monitoring/dns_check.py` (Soll aus der Werkbank), `monitoring/dnswire.py` (CAA), Rollen `Netz.Reader`/`Netz.Editor`. Unabhängiger Prüfer gegen die laufende Test-Instanz (alle Rollen, 27 Endpunkte, Mock-NetBox) und den Code.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P147 | „Öffentlichen Stand übernehmen“ übernahm öffentliche Werte ungeprüft; ein CAA-Wert mit Zeilenumbruch landete in der Zone und erzeugte beim Export einen fremden Eintrag (Voraussetzung: Kontrolle über die öffentliche Antwort und ein Klick einer Person mit „Pflegen“). | mittel | ✅ Übernommene Werte durchlaufen dieselbe Prüfung wie Eingaben (422); der DNS-Parser schreibt Steuerzeichen und Nicht-ASCII in CAA wie bei TXT als `\DDD`; Tests |
| P148 | Zonendatei-Export setzte Werte roh ein; `(`, `;` und offene Anführungszeichen veränderten das Lesen der Datei (Einträge geschluckt oder abgeschnitten). | mittel | ✅ Werte müssen in einer Zonendatei unverändert lesbar sein (Sonderzeichen nur in Anführungszeichen, geschlossen; Aufbau von MX, SRV, SOA, CNAME/NS/PTR); der Export gibt ältere Werte, die das nicht erfüllen, nicht aus; Test mit Wiedereinlesen |
| P149 | Import: 500 bei hochgestellten Ziffern und Zahlen mit über 4300 Stellen als TTL. | niedrig | ✅ TTL nur aus ASCII-Ziffern, höchstens zehn je Teil; Test |
| P150 | Zeilen nach Zeile 20 000 bzw. Einträge nach 10 000 wurden still ignoriert; „Ersetzen“ hätte den ungelesenen Rest gelöscht. | niedrig | ✅ Datei gilt als unvollständig, Vorschau meldet es, Übernehmen 422; Test |
| P151 | Gleichzeitiges Umbenennen zweier Zonen auf denselben Namen: 500. | niedrig | ✅ Eindeutigkeit beim Schreiben abgefangen, 409; Test |
| P152 | NetBox: gespeicherter Token ging an eine geänderte Adresse mit, ohne neu eingegeben zu werden (Admin oder übernommene Admin-Sitzung, schon vor 0.302). | niedrig | ✅ Neue Adresse nur mit neuem Token (422); Test |
| P153 | NetBox: `count` als Text führte zu 500; doppelte Datensätze und Zonen wurden doppelt übernommen; TTL `true` als 1; übernommene Zonen ohne Konto der Person. | niedrig | ✅ `count` nur als Zahl, Zonen und Einträge je Name/Typ/Wert einmal, TTL nur als echte Zahl, Konto gespeichert |
| P154 | Ohne Budget-Recht ließ sich eine Vertragsverknüpfung lösen; die Kennung des Vertrags war sichtbar. | niedrig | ✅ Ohne Budget-Recht bleibt der Vertrag unverändert und es wird keine Kennung ausgegeben; Test |
| P155 | Audit-Log: übernommene Werte, alle Felder einer geänderten Zone und der Grund für „Bewusst so lassen“ fehlten. | niedrig | ✅ ergänzt (Werte gekürzt, Notiz nur als Länge) |
| P156 | Import-Fehlertexte ungekürzt (Typ bis 1 MB); Bindestrich am Anfang späterer Labels erlaubt; Name und Zone zusammen über 253 Zeichen; MX/SOA/CNAME an der Spitze ohne fachliche Prüfung. | niedrig | ✅ gekürzt bzw. geprüft; Tests |
| P157 | Mehrfachaktion verschwieg nicht vorhandene Kennungen; Admins ohne Netz-Recht bekamen Meldungen über fehlgeschlagene Abgleiche, die sie nicht öffnen können; interne Zonen ließen sich öffentlich prüfen (interne Namen an Cloudflare/Google/Quad9). | Info | ✅ „gibt es nicht mehr“ als eigene Gruppe; Meldung nur an Netz-Rollen; interne Zonen nur „ohne Prüfung“ (422, in der Oberfläche nicht wählbar); Tests |
| P158 | CodeQL (PR): Der reguläre Ausdruck zum Zerlegen einer Zeile der Zonendatei lief bei einem nicht geschlossenen Anführungszeichen mit vielen `\"` quadratisch (polynomielles ReDoS). | mittel | ✅ Zerlegen von Hand in einem Durchlauf; Vergleich mit dem alten Verhalten an 20 000 Zufallszeilen ohne Abweichung; Test mit 1 MB in unter 2 s |

**Ohne Fund geprüft:** Rechte je Rolle an allen Endpunkten (Lesen mit `Netz.Reader`, Ändern nur mit `Netz.Editor`, Verbindungen nur Admin; fremde und zu große Kennungen 404/422; Hintergrund-Mehrfachaktionen prüfen die Rolle erneut); Vertragswahl nur mit Budget-Recht, Existenz geprüft, ohne Recht im Excel „(kein Zugriff)“; Steuerzeichen und Unicode-Steuerzeichen in Werten abgelehnt, Notiz und Anbieter bereinigt, TTL-Grenzen, Duplikate auch bei 20 parallelen Anfragen 409, parallele Importe durch Sperre nacheinander; Parser: `$INCLUDE`/`$GENERATE` nicht ausgeführt, fremdes `$ORIGIN` sperrt, fremde absolute Namen abgelehnt, Klammern und Anführungszeichen unausgeglichen ohne Fehler, kein ReDoS (2 MB in unter 1 s); `Content-Disposition` nicht manipulierbar (Zonennamen nur `[a-z0-9_.-]`), `nosniff`; Excel schreibt Formeln als Text; „Öffentlichen Stand übernehmen“ nur für „abweichend“/„fehlt“, manipulierte Schlüssel 404/422; NetBox nur https ohne Benutzerangaben und Weiterleitungen, Token in keiner Antwort und keinem Audit; keine HTML-Ausgabe von Werten, Link im Abgleich nur mit `/bestand/`; CSRF mit fremdem oder fehlendem Origin 403; Fehlerseiten ohne Interna; Migration 0159 übernimmt nur Ein/Aus, Resolver und TTL-Vergleich (kein Token), Rückweg löscht `netz.dns` und beide Tabellen (bewusst).

## Nachprüfung vom 20.12.2026 (alte Tabelle `software_contacts`)

Geändert: Migration 0158 (`backend/migrations/versions/0158_alte_ansprechpartner_loeschen.py`) löscht `software_contacts`, das Modell `SoftwareContact` entfällt. Unabhängiger Prüfer gegen die Test-Datenbank (Verweise, Abhängigkeiten, Migrationskette hin und zurück, `alembic check`).

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P141 | Abschnitt in dieser Datei fehlte (Prüfschritt „Sicherheitskritische Pfade“). | mittel | ✅ Dieser Abschnitt |
| P142 | Rückweg unter 0152 hat danach keine Ansprechpartner der Software mehr. | niedrig | Bewusst so: festgehalten in `inbetriebnahme.md` und CHANGELOG, zurück vor 0.297.0 nur über eine Sicherung von vor 0158 |
| P143 | Freigabe zum Löschen nicht belegt. | Prozess | ✅ Auf ausdrückliche Rückfrage freigegeben, in `entscheidungen.md` festgehalten |
| P144 | Sicherungen von vor 0158 enthalten die Daten weiter. | Info | ✅ In `datenschutz.md` genannt |

**Ohne Fund geprüft:** Kein Code, kein rohes SQL, kein Export, keine Sicherung und kein Live-Baustein nutzt die Tabelle noch; keine Fremdschlüssel, Views oder Trigger darauf; Schema nach dem Rückweg wie nach 0152; Kette hin und zurück (auch bis 0151 mit Daten und bis `base`); `alembic check` ohne Abweichung.

## Nachprüfung vom 20.12.2026 (0.301.2: Kostenstellen ohne Stelle)

Geändert: `modules/inventory/position_reviews.py` (Kostenstellen-Vorgänge ohne vorhandene Stelle sind erledigt, „Abteilung wählen“ nur mit Stelle, Wieder öffnen), `inventory/staff_import.py` (Vorgänge vor den Stellen sperren), Migration 0157 (Altfälle). Ersetzt das Verhalten „auch ohne Stelle“ aus 0.301.1: die Kostenstelle fragt der Abgleich mit der Personalliste ab. Unabhängiger Prüfer gegen die Test-Datenbank.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P136 | Bewusst gelassener Kostenstellen-Vorgang, dessen Stelle danach gelöscht wird, ließ sich wieder öffnen, bot dann aber nur „Bewusst so lassen“ an. | mittel | ✅ Wieder öffnen ohne Stelle erledigt den Vorgang („Keine Stelle mehr …“, Audit `stellenplan_erledigt`), unter Sperre; Test. Bei Vorgängen zum Zusammenführen gab es das schon vorher; die Altfälle hat 0156 geschlossen. |
| P137 | Modul-Beschreibung und Handbuch nannten noch „auch ohne Stelle“. | niedrig | ✅ Angepasst |
| P138 | Abgleich mit der Personalliste änderte erst Stellen und sperrte danach beim Löschen die Vorgänge (umgekehrte Sperr-Reihenfolge, mögliches Verklemmen mit gleichzeitiger Entscheidung, schon vor 0.301.2). | niedrig | ✅ `forget_positions` für alle zu löschenden Stellen am Anfang des Übernehmens, vor jeder Änderung |
| P139 | Migration 0157 verließ sich auf die Auswertungsreihenfolge von `AND`. | Info | ✅ `CASE` wie in 0156; Test mit ungewöhnlichen Werten |
| P140 | Schließen durch Löschen und Migration ohne eigenen Audit-Eintrag je Vorgang. | Info | Bewusst so: am Vorgang stehen wer und warum, das Löschen selbst ist protokolliert (wie P135) |

**Ohne Fund geprüft:** Vorgänge mit noch einer Stelle, andere Arten, gelassene und erledigte bleiben in Migration und beim Löschen unberührt, Kontingente bleiben offen; alle Löschwege rufen `forget_positions` auf; Rechte (fremde Rolle 403); „Abteilung wählen“ ohne Stelle 422, entschieden 409, Mehrfachaktion meldet „keine Stelle mehr“; zu große Kennungen 422; gleichzeitiges Entscheiden und Löschen mit fester Sperr-Reihenfolge; Migration bei Skalar, `null`, Objekt, verschachtelten, negativen und riesigen Werten ohne Fehler.

## Nachprüfung vom 24.12.2026 (Dependabot: uvicorn 0.58, mypy 2.5)

Geändert: `backend/pyproject.toml` und `uv.lock` (`uvicorn` 0.57.0 → 0.58.0; nur Entwicklung: `mypy` 2.4.1 → 2.5.0, `librt` 0.16.0 → 0.17.0), dazu Typangaben in drei Testhelfern, weil `mypy` strenger prüft. Fasst die Dependabot-PRs #472 und #503 zusammen. Unabhängiger Prüfer (Lieferkette, nur lesend gegen PyPI, Quellvergleich).

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P225 | `uvicorn` 0.58 wählt `zttp` und `zuvloop` von selbst, sobald sie installiert sind. Käme eines davon als Abhängigkeit hinzu, wechselten HTTP-Parser oder Ereignisschleife ohne eigene Änderung. | Info | akzeptiert: Beide stehen nicht in `uv.lock`, das Image installiert nur daraus; es bleibt bei `httptools` und `uvloop` (nachgestellt). Bei neuen Abhängigkeiten im Lock darauf achten |

**Ohne Fund geprüft:** Alle 93 geänderten Dateien in `uv.lock` stimmen mit PyPI überein (Adresse, Prüfsumme, Größe) und sind mindestens 7 Tage alt; keine zurückgezogene Version, keine gemeldete Schwachstelle; keine neuen Pakete, Lizenzen, Projektadressen und Einstiegspunkte unverändert. `uvicorn` vollständig verglichen: Umgang mit Proxy-Headern, WebSockets, Grenzen und Zeitlimits unverändert. `mypy` und `librt` nach auffälligen Mustern durchsucht, kompilierte Teile nur per Prüfsumme geprüft. Die Teständerungen schwächen keine Prüfung ab.

## Nachprüfung vom 23.12.2026 (Dependabot: cryptography 51, FastAPI, Frontend, Playwright, CodeQL)

Geändert: `backend/pyproject.toml` und `uv.lock` (`cryptography` 50.0.2 → 51.0.1, `fastapi` 0.168.1, `msal` 1.40.0, `psycopg` 3.3.10, `uvicorn` 0.57.0, `ruff` 0.17.7), `frontend/package.json` und Lockfile (`highlight.js` 11.13.0, `zxing-wasm` 3.1.9, `vite` 8.4.4, `eslint`, `jsdom`, `prettier`, `typescript-eslint`, Typen), `e2e/package.json` und Lockfile (Playwright 1.66.0), `.github/workflows/codeql.yml` (codeql-action v4.39.7, per Commit gepinnt). Fasst die Dependabot-PRs #468 bis #473 und #476 zusammen; npm-Lockfiles von Dependabot übernommen. Unabhängiger Prüfer (Lieferkette, nur lesend gegen npm, PyPI und das Repository der Action, Quellvergleich der Laufzeitpakete).

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P181 | `cryptography` 51 lehnt Zertifikate mit Formfehlern im Namen ab (z. B. Umlaut in einer Mailadresse), die 50 noch las. Ein FortiGate-Gerät mit solchem Zertifikat lässt sich nicht neu anheften. | niedrig | akzeptiert: verständliche Meldung statt Fehler (nachgestellt), bestehende Verbindungen nutzen `ssl` und sind nicht betroffen |
| P182 | `msal` 1.40 lädt den privaten Schlüssel schon beim Anlegen des Clients und verlangt bei EC-Schlüsseln das Zertifikat dazu. | Info | geprüft: Die dokumentierte Einrichtung nutzt RSA, dafür unverändert |
| P183 | codeql-action 4.39.7 behebt GHSA-r4rr-x8p7-qv2x (Token für Registries und andere Repositories in späteren Schritten lesbar). | Info | ✅ angehoben; der Workflow übergibt keine solchen Token |

**Ohne Fund geprüft:** Alle geänderten Versionen (auch transitive) mindestens 7 Tage alt; Prüfsummen in den npm-Lockfiles (53 Einträge) und in `uv.lock` (104 Dateien) stimmen mit den Registern überein; ein neues Paket (`character-entities`, MIT, nur für Tests), keine Installationsskripte, keine Lizenzwechsel; `npm audit` und die Schwachstellendaten von PyPI ohne Meldung; der gepinnte Commit gehört zum Tag v4.39.7, Rechte und Auslöser des Workflows unverändert. Mit `cryptography` 50 verschlüsselte Werte (Fernet) lassen sich mit 51 entschlüsseln (nachgestellt). Prüfung der ID-Token in `msal` und Umgang mit Proxy-Headern in `uvicorn` unverändert. Binärinhalte der Pakete nur per Prüfsumme geprüft.

## Nachprüfung vom 20.12.2026 (Dependabot: setup-node, typescript-eslint, FastAPI, pydantic-settings, SQLAlchemy)

Geändert: `.github/workflows/ci.yml` und `lockfile.yml` (`actions/setup-node` 7.1.0 → 7.2.0, per Commit gepinnt), `frontend/package.json` und Lockfile (`typescript-eslint` 8.74.0 → 8.75.0), `backend/pyproject.toml` und `uv.lock` (`fastapi` 0.165.2, `pydantic-settings` 2.16.4, `sqlalchemy` 2.1.10). Übernommen aus drei Dependabot-PRs. Unabhängiger Prüfer (Lieferkette, nur lesend gegen npm, PyPI und das Repository der Action).

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P145 | Datum des Tags v7.2.0 von `setup-node` nicht abrufbar, nur das des Commits (18 Tage). | Info | geprüft: `v7.2.0` und `v7` zeigen auf den gepinnten Commit; in `action.yml` nur die neue Eingabe `allow-alpha` (aus) |
| P146 | Changelog von `pydantic-settings` 2.16.4 nicht lesbar. | Info | Patch-Release ohne Sicherheitsmeldung und ohne geänderte Abhängigkeiten; CI-Tests entscheiden |

**Ohne Fund geprüft:** Alle geänderten Versionen (auch transitive) mindestens 7 Tage alt; Prüfsummen in `package-lock.json` (12) und `uv.lock` (46 Dateien) stimmen mit den Registern überein; keine neuen Pakete, keine Install-Skripte; `npm audit` und `pip-audit` ohne Fund; Lizenzen MIT; Breaking Changes ohne Auswirkung (kein `Json`-Typ, kein `PropComparator.and_` in Ladeoptionen; Peer-Abhängigkeiten von typescript-eslint unverändert).

## Nachprüfung vom 20.12.2026 (Lighthouse CI 0.17)

Geändert: `e2e/package.json` und Lockfile (`@lhci/cli` 0.16.1 → 0.17.0, damit `chrome-launcher` 1.2.3 und `lighthouse` 13.8.0). Schließt P41: die alte `glob`-Version über `chrome-launcher` 0.13 und `rimraf` 3 (GHSA-c6wh-w8c3-cv3g) entfällt. Nur Testwerkzeug, nicht in der Anwendung. Unabhängiger Prüfer (Lieferkette, nur lesend gegen npm).

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P126 | Erster Entwurf des Lockfiles mit lokalem npm 10 erzeugt; das kennt `min-release-age` nicht, 11 Versionen waren jünger als 7 Tage. | mittel | ✅ Lockfile mit npm 11.21.3 neu erzeugt, alle geänderten Versionen mindestens 7 Tage alt (nachgeprüft) |
| P127 | Mehrere Pakete werden jetzt aus GitHub Actions mit Herkunftsnachweis veröffentlicht statt von Hand. | Info | geprüft: Nachweise verweisen auf die richtigen Repositories |

**Ohne Fund geprüft:** alle neuen oder geänderten Einträge aus `registry.npmjs.org` mit passendem Hash, keine neuen Pakete (73 fallen weg, darunter `@sentry/*`, `glob`, `rimraf`), keine Installationsskripte (`ignore-scripts` bleibt), Maintainer von `@lhci/cli` unverändert, `npm audit` in `e2e` ohne Fund. `@lhci/cli` 0.18.0 bleibt außen vor (jünger als 7 Tage).

## Nachprüfung vom 23.12.2026 (0.311.0: Räume mit Ecken einzeichnen)

Geändert: `corners` an `POST /api/inventory/floors/{id}/rooms` und `PUT /api/inventory/rooms/{id}` (`modules/inventory/locations.py`, `room_shape.py`, Migration 0162), Umrechnen der Arbeitsplätze bei geänderter Größe, neuer Editor im Browser (`PlanEditor.tsx`). Geprüft gegen die laufende Instanz und mit eigener Datenbank, dazu unabhängiger Prüfer.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P177 | Gleichzeitiges Speichern desselben Raums konnte Form, Rechteck und Plätze aus verschiedenen Ständen mischen. | mittel | ✅ Raum und Plätze gesperrt gelesen (`FOR UPDATE`); Test mit parallelen Anfragen |
| P178 | Beim Verkleinern gingen Plätze am Rand verloren (an den Rand gezogen, nicht umkehrbar). | niedrig | ✅ Lage bleibt erhalten, Hinweis in der Oberfläche; Test |
| P179 | Rundung ließ einzelne Umrisse durch, bei denen eine Ecke auf einer fremden Seite liegt, auch nach dem Umrechnen auf ein kleines Rechteck. | niedrig | ✅ Rechnen in ganzen Hundertsteln, erneute Prüfung nach dem Umrechnen (422); Test |
| P180 | Audit-Einträge zum Anlegen und Löschen eines Raums nannten Lage und Form nicht. | Info | ✅ ergänzt |

**Ohne Fund geprüft:** Anlegen, Ändern und Löschen nur `Bestand.Editor` (serverseitig), CSRF 403; Ecken nur als Zahlen von 0 bis 100, 3 bis 24 Stück, sonst 422; Raumname und Beschreibung im Editor nur als Text.

## Nachprüfung vom 23.12.2026 (0.309.0: Grundriss, Nummer und Nutzung trennen)

Geändert: `GET/POST /api/inventory/floors/{id}/rooms/split` (`modules/inventory/locations.py`, `rooms_split.py`), Beschreibung des Raums in Baum, Schnellsuche, Auswahl und Doku-Verweisen, Objekt-ID der Person und Pool-Merkmal an den Plätzen der Etage. Geprüft gegen die laufende Instanz und mit eigener Datenbank, dazu unabhängiger Prüfer.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P171 | Trennen ersetzte eine Beschreibung, die sich nur in Groß- und Kleinschreibung unterschied, ohne Hinweis in Vorschau und Audit. | niedrig | ✅ Vorhandene Beschreibung bleibt; Test |
| P172 | Gleichzeitiges Anlegen oder Umbenennen auf denselben Raumnamen ergab 500 (Daten blieben richtig). | niedrig | ✅ 409; Test mit parallelen Anfragen |
| P173 | Kennungen über dem Wertebereich der Spalte ergaben an den Standort-Endpunkten 500. | niedrig | ✅ Obergrenze (422); Test |
| P174 | Ausführen berechnet die Aufteilung neu und ist nicht an die gezeigte Vorschau gebunden. | Info | Bewusst so: gleiche Regel, Zeilen gesperrt, die Rückmeldung nennt die tatsächliche Zahl |

**Ohne Fund geprüft:** Trennen nur `Bestand.Editor` (Leser und fremde Rollen 403, ohne Anmeldung 401), unbekannte Etage 404; CSRF mit sechs Varianten 403; Beschreibung in Suche, Auswahl und Doku-Verweisen nur mit Bestand-Rolle; Objekt-ID der Person sehen nur Rollen, die sie schon in den Stellen sehen; LIKE-Platzhalter maskiert; regulärer Ausdruck ohne auffällige Laufzeit (200 000 Eingaben); 15 Runden mit je vier parallelen Aufteilungen: genau ein Audit-Eintrag, keine doppelten Namen; Audit ohne Personendaten; Raumname und Beschreibung mit HTML nur als Text; im Browser gemerkt wird nur die Wahl „Arbeitsplätze zeigen“.

## Nachprüfung vom 23.12.2026 (angemeldeter DAST-Scan in der CI)

**Was geprüft wurde:** Workflow `.github/workflows/ci.yml`, Jobs „DAST (ZAP Baseline)“ und „DAST (ZAP, angemeldet)“. Keine Änderung am Code der Anwendung. Der angemeldete Scan fiel seit dem 14.12.2026 mehrfach aus, ohne einen Treffer zu melden.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| E20 | Die Ausnahme für `/auth/logout` (`globalexcludeurl`) wirkt im Browser des Client-Spiders nicht. Klickte er „Abmelden“, endete die Sitzung des Scans; der Rest lief ohne Anmeldung. Die Prüfung aus P22 hat das jedes Mal erkannt (Job rot). | mittel (Prüfung) | ✅ Das Cookie geht an jede Adresse außer `/auth/logout`. Nachgestellt mit einer Testseite vor der App: vorher Sitzung gelöscht und `/api/me` 401, nachher Sitzung vorhanden und 200 |
| E21 | Selten endete ZAP nach etwa 30 Sekunden ohne Bericht (rc=3). Das Skript würfelt den Port von ZAP aus dem Bereich für ausgehende Verbindungen; ein belegter Port führt zu genau dieser Meldung. Ob das in den CI-Läufen die Ursache war, zeigen deren Logs nicht. | niedrig | ✅ fester Port, bei rc=3 ohne Bericht höchstens zwei neue Versuche, Fehlerzeilen aus dem Log von ZAP erscheinen im Job |
| P184 | Unabhängiger Prüfer: Die neue Schleife wiederholte auch einen Lauf mit FAIL-Treffer (rc=1), wenn nur der Bericht fehlte; der Treffer konnte so verloren gehen. | mittel | ✅ vor dem Merge behoben: neuer Versuch nur bei rc=3 ohne Bericht, jeder andere Ausgang zählt sofort |
| P185 | Unabhängiger Prüfer: Die 60-Sekunden-Prüfung zählte Sitzungen früherer Versuche mit. | niedrig | ✅ vor dem Merge behoben: nur die Sitzung des letzten Versuchs |
| P186 | Unabhängiger Prüfer: ZAP schreibt das Cookie in anderer Form in sein Log als maskiert. Nichts gelangte ins Job-Log (Testsitzung auf einem Wegwerf-Runner). | niedrig | ✅ Token einzeln maskiert, Zeilen mit Einstellungen werden nicht ausgegeben |
| P187 | Unabhängiger Prüfer: Das Cookie würde auch an fremde Hosts gesendet (schon vorher so). | Info | akzeptiert: Testsitzung, laut CSP lädt die App nichts von fremden Hosts |

**Ohne Fund geprüft:** Dauer, Regeln und Ziel des Scans unverändert; FAIL-Treffer, abgeschnittener Bericht, dreimal kein Bericht und kaum benutzte Sitzung lassen den Job weiter scheitern; kein Artefakt aus dem angemeldeten Scan; Rechte des Workflows unverändert (`contents: read`).

## Nachprüfung vom 28.12.2026 (0.396.2: Mail-Eingang der Tickets)

Geändert: Jede Mail wird in einem eigenen Prozess ohne Zugangsdaten mit Grenzen für Rechenzeit (8 Sekunden) und Speicher (640 MB) eingelesen (`mailread.py`, `mailread_child.py`). Eine Mail, die sich nicht verarbeiten lässt, hält die übrigen Mails und Bereiche nicht auf. Externe Absender kommen nur in ein vorhandenes Ticket, wenn sie dazugehören (`_may_answer`); die Sperrliste gilt für alle Postfächer; neue externe Adressen in Kopie werden nicht von selbst Beteiligte. Kein neuer Endpunkt, keine Migration, keine neuen Rechte. Personendaten: „Letzte Eingänge“ nennt auch bei nicht lesbaren Mails Absender und Betreff (gleiche Aufbewahrung wie bisher). Berührte sicherheitskritische Pfade: `backend/werkbank/modules/tickets/inbound.py`, `backend/werkbank/modules/tickets/mailparse.py`, `backend/werkbank/modules/tickets/outbound.py`, dazu die Versionsangaben. Unabhängiger Prüfer in zwei Runden mit nachgebildetem Postfach; Angriffstests in `tests/test_tickets_mail_intake.py`. Eine ausführliche Beschreibung folgt.

**Geprüft:** übergroße und verschachtelte Mails, Zeichensätze, Kopfzeilen, Anhänge bis 40 MB; Zuordnung bei offenen, geschlossenen, zusammengeführten und anonymisierten Tickets; 74 gewöhnliche Mails im Vergleich mit dem Stand davor. Hinweise der zweiten Runde sind danach mit eigenen Tests behoben, nicht erneut vom Prüfer. **Nicht geprüft:** echtes Exchange, Container mit begrenztem Speicher, gefälschte interne Absender (Aufgabe von SPF, DKIM und DMARC).

## Nachprüfung vom 28.12.2026 (0.395.2: Rechteprofile und Anmeldetoken)

Geändert: Änderungen an Rechten und Profilen laufen über eine gemeinsame Sperre nacheinander (`lock_changes`, höchstens 5 Sekunden Wartezeit, sonst 503). Bei beiden Anmeldungen prüft `token_matches` Empfänger, Aussteller und Gültigkeit des ID-Tokens (Uhren dürfen 5 Minuten abweichen). Kein neuer Endpunkt, keine Migration, keine neuen Rechte oder Personendaten. Berührte sicherheitskritische Pfade: `backend/werkbank/core/auth.py`, `backend/werkbank/core/profiles.py`, `backend/werkbank/core/permissions_api.py`, `backend/werkbank/modules/devices/admin.py`, dazu die Versionsangaben. Unabhängiger Prüfer gegen einen Testserver mit nachgebildetem Entra; Angriffstests in `tests/test_permission_profiles.py`, `tests/test_auth.py` und `tests/test_devices_graph.py`. Eine ausführliche Beschreibung folgt.

**Geprüft:** Rechte entziehen, während sich das Profil ändert oder gelöscht wird, mit bis zu 150 Mitgliedern (105 Fälle, keiner verloren); 597 gemischte Anfragen mit 18 gleichzeitig, ohne 500 und ohne Verklemmung; 59 falsche Angaben im Token, alle abgelehnt; Grenzen der Uhrzeit; normale Anmeldung auf beiden Wegen. Kleinere Hinweise dieser Prüfung sind danach mit eigenen Tests behoben, nicht erneut vom Prüfer. **Nicht geprüft:** echte Anmeldung bei Entra, Reverse Proxy.

## Nachprüfung vom 28.12.2026 (0.395.1: Anmeldung und Audit-Log)

Geändert: Antworten bei der Anmeldung und der zweiten Anmeldung der Gerätezuordnung werden strenger geprüft, Wartezeit auf Entra begrenzt, Rechteänderungen sperren die Person wie die Anmeldung, Sitzungsende beim Personenwechsel im Audit-Log. Kein neuer Endpunkt, keine Migration, keine neuen Rechte. Personendaten: Der Eintrag zum Personenwechsel verweist auf die vorige Person (gleiche Aufbewahrung). Berührte sicherheitskritische Pfade: `backend/werkbank/core/auth.py`, `backend/werkbank/core/account_sessions.py`, `backend/werkbank/core/groups.py`, `backend/werkbank/core/permissions_api.py`, `backend/werkbank/modules/devices/admin.py`, dazu die Versionsangaben. Unabhängiger Prüfer in zwei Runden gegen einen Testserver mit nachgebildetem Entra; Angriffstests in `tests/test_auth.py`, `tests/test_permissions.py`, `tests/test_account_sessions.py` und `tests/test_devices_graph.py`. Eine ausführliche Beschreibung folgt.

**Nicht geprüft:** echte Anmeldung bei Entra, Reverse Proxy.

## Nachprüfung vom 28.12.2026 (0.394.1: Abmeldung im Audit-Log, erste Anmeldung)

Geändert: `delete_session` liefert die Person der beendeten Sitzung; der Eintrag `abmeldung` nennt sie und wird zusammen mit dem Löschen gespeichert. Beim Anmelden wird die Person angelegt, falls sie fehlt, und bis zum Ende der Transaktion gesperrt. Kein neuer Endpunkt, keine Migration, keine neuen Rechte. Personendaten: Der Eintrag zur Abmeldung verweist jetzt auf die Person, wie der zur Anmeldung (gleiche Aufbewahrung). Berührte sicherheitskritische Pfade: `backend/werkbank/core/auth.py`, `backend/werkbank/core/sessions.py`, `backend/werkbank/core/permissions_api.py`, dazu die Versionsangaben. Unabhängiger Prüfer mit mehreren tausend Anfragen gegen die laufende Testinstanz.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| E34 | Das Audit-Log nannte beim Abmelden nicht, wer sich abgemeldet hat (V16.2); auch ein erfundenes Cookie ergab einen Eintrag. | niedrig | ✅ behoben: Eintrag mit Person, nur für eine Sitzung, die es gab, genau einmal; `test_logout_ends_session`, `test_logout_without_session_leaves_no_entry`, `test_parallel_logouts_leave_one_entry` |
| E35 | Meldete sich eine neue Person mehrfach gleichzeitig an, antwortete der Server vereinzelt mit 500 (V15.4). Dasselbe, wenn die Verwaltung sie im selben Moment aufnahm. | niedrig | ✅ behoben: Anmeldungen derselben Person laufen nacheinander, das Aufnehmen antwortet mit 409; `test_parallel_first_logins_create_one_person`, `test_parallel_first_logins_with_photo`, `test_add_person_who_signs_in_meanwhile` |

**An den Korrekturen ohne Fund geprüft:** 4 × 30 gleichzeitige erste Anmeldungen am Testzugang und 30 über den nachgebildeten Entra-Ablauf, Rechte genau einmal übernommen; 30 gleichzeitige Abmeldungen, ein Eintrag; Mischlast mit rund 2.400 Anfragen ohne 500 und ohne Verklemmung, keine abgemeldete Sitzung galt weiter; 105 Runden Aufnehmen gegen erste Anmeldung ohne doppelte Person; Abmelden von fremder Origin (403). **Nicht geprüft:** echte Anmeldung bei Entra, Reverse Proxy.

## Nachprüfung vom 28.12.2026 (0.394.0: VLANs einlesen und abgleichen)

Neu: gelesene VLANs der Switches aus Zabbix und von der FortiGate, Verknüpfung mit den Switches, Vergleich und Entscheidungen (`/api/racks/vlan-abgleich`, `/api/netz/vlans/switches`, Tabellen `rack_vlan_*`), Hinweise in Glocke und Aufgaben. Lesen darf, wer „Racks & Kabel“ und „Netz“ lesen darf; entscheiden, wer den Switch pflegt; eine Quelle wählen zusätzlich nur, wer sie im IT-Monitoring sieht. Neue Leserechte bei anderen Systemen: `item.get` in Zabbix, WLAN- und Switch-Controller lesend an der FortiGate, beide freiwillig (`docs/berechtigungen.md`). Personenbezogen ist nur, wer entschieden hat. Berührte sicherheitskritische Pfade: `backend/migrations/versions/0196_vlan_abgleich.py`, `backend/migrations/env.py`, `backend/werkbank/main.py`, dazu die Versionsangaben. Unabhängiger Prüfer ohne Kenntnis der eigenen Bewertung gegen eine laufende Testinstanz.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P570 | Wer irgendeinen Switch pflegt, konnte mit einer doppelt eingetragenen Seriennummer einen fremden Switch von seiner Quelle trennen; die Zuordnungen von Hand waren danach weg, ohne Eintrag im Audit-Log (V8.2). | mittel | ✅ vor dem Merge behoben: Eine bestehende Verknüpfung löst sich nur, wenn die Seriennummer sicher nicht mehr passt; jede automatische Änderung steht im Audit-Log; `test_a_second_equal_serial_does_not_unlink` |
| P571 | „Übernehmen“ meldete Erfolg, die Abweichung blieb und meldete sich jedes Mal neu, wenn ein VLAN zugleich untagged und tagged gemeldet war oder das VLAN ab Werk tagged (V2.2). | mittel | ✅ vor dem Merge behoben; `test_nothing_differs_after_taking_over` |
| P572 | Liste und Einlesen brauchten bei großen Mengen viel Zeit und Speicher; 63 KB aus einer Quelle wurden zu 40 MB (V15.2). | mittel | ✅ vor dem Merge behoben: Listen bleiben zusammengefasst, Obergrenze je Switch. Gemessen mit 300 Switches zu je 60 Anschlüssen und 200 VLANs: Liste 3 statt 9 Sekunden, dieselben 63 KB nun 0,1 MB; `test_values` |
| P573 | In einem Stack ließ sich einem Mitglied, das man nicht pflegt, ein gelesener Anschluss wegnehmen (V8.2). | niedrig | ✅ vor dem Merge behoben; `test_a_member_does_not_take_ports_of_another` |
| P574 | Hatte ein Mitglied eine eigene Quelle, führte die Wahl einer neuen zu Fehler 500, entfernte die Quelle des ganzen Stacks oder eine, die die Person nicht sehen darf (V8.2). | niedrig | ✅ vor dem Merge behoben; `test_a_member_may_have_its_own_source` |
| P575 | Wurde aus einem Switch eine andere Geräteart, blieb seine Quelle dauerhaft belegt. | niedrig | ✅ vor dem Merge behoben; `test_another_kind_of_device_frees_the_source` |
| P576 | Namen wie „lag/48“ oder „mgmt/0/5“ wurden dem Anschluss mit dieser Nummer zugeordnet, Mitglieder hinter einem Kürzel („Gi2/0/30“) nicht als solche erkannt. | niedrig | ✅ vor dem Merge behoben: im Zweifel „nicht zugeordnet“; `test_ports_are_matched_by_name_and_number`, `test_members_of_a_stack` |
| P577 | Entschied oder löschte jemand, während der Auftrag im Hintergrund rechnete, kam eine falsche Meldung oder er brach ab; das Verknüpfen konnte mit einem Abruf zusammenstoßen (V15.4). | niedrig | ✅ vor dem Merge behoben: unter der Sperre neu geprüft; `test_a_decision_during_the_job_counts`, `test_a_source_in_use_is_not_cleaned_up` |
| P578 | Von großen Mehrfachaktionen nannte das Audit-Log nur die ersten 200 Anschlüsse (V16.2). | niedrig | ✅ vor dem Merge behoben: je 200 in einem Eintrag; `test_many_at_once` |
| P579 | Eine ungültige Zeitangabe zu einem Host verwarf den Stand aller Hosts (V2.2). | niedrig | ✅ vor dem Merge behoben; `test_one_broken_time_does_not_stop_the_others` |

Aus den Hinweisen behoben: neue Tabellen in der Alembic-Umgebung angemeldet; „Bewusst so lassen“ lebt nicht wieder auf, wenn sich der Stand ändert und später zurückkehrt.

**Bewusst so:** Wer eine Seriennummer kennt und sie an einem eigenen Switch einträgt, sieht die VLANs der passenden Quelle, auch ohne Zugriff auf das IT-Monitoring; Name und Seriennummer der Quelle bleiben verborgen. Die VLANs verknüpfter Switches sind ohnehin für alle mit „Racks & Kabel“ und „Netz“ gedacht, und jede automatische Verknüpfung steht im Audit-Log. Meldet ein Switch nur ein einziges VLAN, passt ein eingetragenes „alle“ auch an einem Anschluss, der nur dieses führt; beides lässt sich nicht unterscheiden.

**Ohne Fund geprüft:** Lesen und Schreiben je Rolle und Bereich; Namen und Seriennummern der Quellen in Antworten, Verlauf und Export; CSRF; eingeschleuster Code und Formeln; ungültige, übergroße und tief verschachtelte Werte; gleichzeitige Entscheidungen und Verknüpfungen ohne Deadlock; Löschen von Switch und Quelle; Migration vor und zurück. Die Korrekturen sind mit eigenen Tests belegt, nicht erneut vom Prüfer. **Nicht geprüft:** echtes Zabbix und echte FortiGate, Versand per Push und Mail.

## Nachprüfung vom 28.12.2026 (0.393.0: Netze, VLANs und IP-Adressen einzeln aus NetBox)

Geprüft: `POST /api/austausch/netbox/holen` mit der neuen Auswahl `parts` und das Fenster „Aus NetBox holen“ mit dem Bereich vorab, durch einen unabhängigen Prüfer in eigener Umgebung mit nachgestellter NetBox. Berührte sicherheitskritische Pfade: nur die Versionsangaben (`frontend/package.json`, `backend/pyproject.toml`, Lockfiles). Keine Lücke bei Rechten oder Eingaben.

| # | Fund | Schwere | Bezug | Stand |
|---|---|---|---|---|
| P590 | Fehlte der Bereich, stand der Hinweis am Handy außerhalb des sichtbaren Teils und wurde nicht angesagt. | Mittel | WCAG 3.3.1, 4.1.3 | Behoben: zusätzlich unten im Fenster (`role="alert"`), alles Fehlende auf einmal. |
| P591 | Während des Holens ließ sich der Bereich noch ändern, die Vorschau rechnete mit dem alten. | Mittel | V2.3 | Behoben: Es gilt die letzte Wahl, die übrige Auswahl ist so lange gesperrt. |
| P592 | „Hol zuerst die Netze“ half nicht bei Adressen direkt in einem übergeordneten Netz oder ohne Netz in NetBox. | Niedrig | – | Behoben: eigener Hinweis je Fall. |
| P593 | Blieben alle IP-Adressen weg, hieß es, in NetBox gebe es keine. | Niedrig | – | Behoben. |
| P594 | Ohne Leserecht auf VLANs nannte der Hinweis eine Ersatzlösung, die es ohne Netze nicht gibt. | Niedrig | – | Behoben. |
| P595 | Kam ein Netz ohne sein VLAN, weil die Nummer hier mehrdeutig ist, fehlte der Weg zur Lösung. | Niedrig | – | Behoben: Der Hinweis nennt ihn. |
| P596 | Fehlte der Bereich, waren auch unlesbare Dateien nicht zu erkennen. | Niedrig | – | Behoben: Hinweise zu Dateien stehen schon vor der Vorschau. |

Ohne Fund geprüft: Rechte je Rolle und Bereich (nur wer Netze pflegt, holt sie; fremde Bereiche bleiben Fehlerzeilen), `parts` mit falschen, leeren und zu vielen Werten (422), Formeln und Steuerzeichen aus NetBox, falsche Typen, alle sieben Kombinationen mit und ohne Tenant und doppelter VRF, Last (4000 Netze, 6000 Adressen, 3500 VLANs: höchstens 1,4 s), Audit ohne Inhalte. Tests: `backend/tests/test_exchange_netbox_api.py`, `frontend/src/modules/exchange/exchange.test.tsx`.

## Nachprüfung vom 28.12.2026 (0.392.0: VLANs an Anschlüssen)

Neu: VLANs an den Anschlüssen von Switches (`/api/racks/geraete/{id}/vlans`, Tabelle `rack_port_vlans`), auch in Import, Export und Übernahme aus NetBox. Sehen darf sie nur, wer „Netz“ lesen darf; eintragen, wer außerdem das Gerät pflegt. Keine neuen Rollen, keine neuen Rechte bei anderen Systemen, keine neuen Daten über Personen. Berührte sicherheitskritische Pfade: `backend/migrations/versions/0195_vlans_am_anschluss.py`, `backend/werkbank/main.py`, dazu die Versionsangaben. Unabhängiger Prüfer ohne Kenntnis der eigenen Bewertung gegen eine laufende Testinstanz.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P549 | Der Tausch auf ein VLAN mit derselben Nummer an einem anderen Standort, etwa nach einem Umzug, wurde ohne Hinweis verworfen, auch beim Einlesen einer CSV (V2.2). | mittel | ✅ vor dem Merge behoben: verglichen wird der Eintrag, nicht der Text; `test_same_number_at_the_new_site`, `test_vlans_after_a_move` |
| P550 | Nach dem Umzug eines Switches ließ sich sein altes VLAN nicht mehr bearbeiten; die Meldung nannte den Namen des Geräts auch ohne „Racks & Kabel“ (V8.2). | mittel | ✅ vor dem Merge behoben; `test_vlan_stays_editable_after_a_move` |
| P551 | Aus NetBox: Wurde ein Anschluss dort „Access“, blieben seine früheren tagged VLANs stehen, ohne dass die Vorschau es zeigte. | niedrig | ✅ vor dem Merge behoben; `test_vlans_of_ports` |
| P552 | Ohne Pflegerecht für Netze fehlten die VLANs aus einer NetBox-Datei ohne Hinweis. | niedrig | ✅ vor dem Merge behoben: Hinweis in der Vorschau; `test_vlans_of_ports_need_the_right` |
| P553 | Der Export einer Person ohne „Netz“ enthielt leere VLAN-Spalten; las jemand mit „Netz“ ihn ein, löschte das die VLANs. | niedrig | ✅ vor dem Merge behoben: Die Spalten fehlen dann; `test_vlans_at_ports` |
| P554 | Eine Anfrage mit über tausend Anschlüssen und tausend VLANs sperrte Netze und Racks rund 40 Sekunden für andere (V2.4). | niedrig | ✅ vor dem Merge behoben: höchstens 50.000 Einträge je Anfrage; `test_too_many_at_once` |

Aus den Hinweisen behoben: Kommas in VLAN-Namen einer NetBox-Datei, doppelte Nummern im Export, eigene Felder mit einem Namen wie im Verlauf der VLANs, Warnung vor dem Wegfallen von VLANs in den Masken.

**Bewusst so:** Ohne „Netz“ warnen die Masken nicht vor wegfallenden VLANs, weil die Person sie nicht sehen darf; der Verlauf hält sie fest.

**Ohne Fund geprüft:** Lesen und Schreiben je Rolle und Bereich, auch über Import und Mehrfachaktion; fremde Anschlüsse und VLANs; CSRF; ungültige und extreme Eingaben; Formeln und eingeschleuster Code; gleichzeitige Änderungen ohne Deadlock; Folgen von Löschen, Umzug und Wechsel der Art; Migration vor und zurück mit Daten. Die Korrekturen sind mit eigenen Tests belegt, nicht erneut vom Prüfer. **Nicht geprüft:** echte NetBox.

## Nachprüfung vom 28.12.2026 (0.389.0: übergeordnete Netze)

Neu: übergeordnete Netze (`net_parents`, `/api/netz/uebergeordnet`), die interne Netze gliedern, mit Import, Export und Übernahme aus NetBox. Lesen darf, wer Netze lesen darf; ändern nur, wer den Bereich pflegt. Keine neuen Rollen, keine neuen Rechte bei anderen Systemen. Personenbezogen ist nur, wer zuletzt geändert hat. Berührte sicherheitskritische Pfade: `backend/migrations/versions/0194_uebergeordnete_netze.py`, `backend/werkbank/main.py`, dazu die Versionsangaben. Unabhängiger Prüfer ohne Kenntnis der eigenen Bewertung gegen eine laufende Testinstanz.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P544 | Wurde ein Netz gelöscht, während jemand es oder den Export las, antwortete der Server mit einem Fehler 500; der ganze Export scheiterte (V16.5). | niedrig | ✅ vor dem Merge behoben: 404 bzw. vollständige Datei; `test_deleted_while_reading_is_not_found` |
| P545 | Der Excel-Export einer Suche ließ übergeordnete Netze ohne Netz darin weg. | niedrig | ✅ vor dem Merge behoben; `test_export_includes_empty_hits` |
| P546 | „Ohne Bereich“ zählte übergeordnete Netze nicht mit, der Link dorthin zeigte je nach Ansicht nichts. | niedrig | ✅ vor dem Merge behoben; Test in `ParentPages.test.tsx` |
| P547 | Die Sortierung „Eingetragen“ überging übergeordnete Netze. | niedrig | ✅ vor dem Merge behoben |
| P548 | Private IPv6-Netze wie `fd00::/8` galten als zu groß. | Hinweis | ✅ vor dem Merge behoben: für übergeordnete Netze ab /7; `test_private_ipv6_may_be_large` |

**Bewusst so:** Wer in einem Zug ein Netz verkleinert und an seiner alten Stelle ein übergeordnetes Netz einliest, braucht zwei Durchgänge. 3000 neue Netze mit 500 übergeordneten in einem Import überschreiten die Grenze von 45 Sekunden; dann wird nichts gespeichert.

**Ohne Fund geprüft:** Rechte je Rolle und Bereich, auch über den Import; CSRF; rund 1.400 gleichzeitige Änderungen an Netzen, übergeordneten Netzen und Blöcken ohne Überschneidung; ungültige und extreme Netze; 3000 Netze mit 500 übergeordneten und 111 Stufen; Formeln und eingeschleuster Code; Suche ohne Recht; Rundreise der CSV; Migration vor und zurück. Die Korrekturen sind mit eigenen Tests belegt, nicht erneut vom Prüfer. **Nicht geprüft:** echte NetBox.

## Nachprüfung vom 28.12.2026 (0.388.0: Farbe der Rollen und Stacks in der Geräteliste)

Neu: Feld `color` je Rolle für Rack-Geräte, nur Werte aus der festen Palette (`core/palette.py`); `PUT` für Rollen steht dem Bereich bei selbst angelegten Rollen offen, aber nur für die Farbe. Kein neuer Endpunkt, keine neuen Personendaten. Berührte sicherheitskritische Pfade: `backend/migrations/versions/0193_rack_rollen_farbe.py` und Versionsangaben. Geprüft durch einen unabhängigen Prüfer gegen die laufende Anwendung.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P536 | „Alle N Treffer wählen“ nahm über „Ganzen Stack zeigen“ auch Geräte mit, die nicht zur Suche passen und bei langen Listen nicht zu sehen waren; das blieb bei neuer Suche so (V2.2). | mittel | ✅ vor dem Merge behoben: nur Treffer, „Ganzen Stack zeigen“ gilt für die laufende Suche; Test in `stacks.test.tsx` |
| P537 | Der Umfang im Kopf („1 von 3 hier“) stimmte nicht, wenn Suche und Gruppierung zusammenkamen. | niedrig | ✅ vor dem Merge behoben: nennt beides; Test in `stacks.test.tsx` |
| P538 | Trug kein Gerät mehr die gewählte Rolle, filterte die Liste weiter, die Auswahl zeigte aber „alle“. | niedrig | ✅ vor dem Merge behoben: dann gilt „alle“ |
| P539 | Solange es keine Bereiche gibt, darf jeder mit `Racks.Editor` die Farbe aller Rollen ändern (V8.2). | niedrig | Bewusst so, wie schon beim Löschen; in `docs/spec.md` festgehalten |
| P540 | Speichern ohne Änderung schrieb einen leeren Eintrag ins Audit-Log (V16.2). | Hinweis | ✅ vor dem Merge behoben; `test_color` |
| P541 | „Angezeigte wählen“ nimmt auch Geräte in zugeklappten Stacks. | Hinweis | Bewusst so: Der Kopf zeigt Zahl und Haken, das Handbuch nennt es |
| P542 | Ein Wert in der Adresse zeigte in Listen ohne Stacks „Filter aufheben“. | Hinweis | ✅ vor dem Merge behoben |
| P543 | Die Migration verwies noch auf einen vorläufigen Vorgänger; mit anderen Änderungen zusammen gäbe es zwei Enden. | mittel | ✅ vor dem Merge behoben: folgt auf 0192 |

**Ohne Fund geprüft:** Rechte je Rolle und Bereich beim Umbenennen, Färben und Löschen; falsche Werte für die Farbe; HTML in Namen; Anfragen von fremder Herkunft; gleichzeitige Änderungen; Migration vor und zurück. **Nur mit eigenen Tests geprüft:** Rolle beim Speichern eines Geräts neu anlegen. Die Korrekturen sind mit eigenen Tests geprüft, nicht noch einmal vom unabhängigen Prüfer.

## Nachprüfung vom 28.12.2026 (0.387.0: VLANs als eigene Liste)

Neu: VLANs als Einträge (`net_vlans`, `/api/netz/vlans`), Auswahl am Netz, Übernahme aus Firewall und NetBox, Liste in Import und Export. Lesen darf, wer Netze lesen darf; ändern nur, wer den Bereich des VLANs pflegt. Keine neuen Rollen; der NetBox-Token braucht zusätzlich „view“ für VLANs und VLAN-Gruppen. Personenbezogen ist nur, wer zuletzt geändert hat. Berührte sicherheitskritische Pfade: `backend/migrations/versions/0192_vlans.py`, `backend/werkbank/main.py`, dazu die Versionsangaben. Geprüft gegen eine Testinstanz mit nachgebauter NetBox, unabhängiger Prüfer ohne Kenntnis der eigenen Bewertung.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| E28 | Eine vor dem Update geöffnete Seite schickte noch die Nummer; das Speichern hätte das VLAN unbemerkt vom Netz genommen (V2.2). | mittel | ✅ vor dem Merge behoben: abgelehnt mit der Bitte, neu zu laden |
| P529 | Unabhängiger Prüfer: Gab es den Standort aus NetBox hier nicht, hing ein Netz danach ohne Hinweis am VLAN eines anderen Standorts (V2.2). | mittel | ✅ vor dem Merge behoben: Das VLAN bleibt leer, die Vorschau nennt die Zahl; `test_clashing_vlans_do_not_stop_the_rest` |
| P530 | Der Grund zu E28 kam in der Oberfläche nicht an. | niedrig | ✅ vor dem Merge behoben: 409 mit Text; `test_network_subnets.py` |
| P531 | Eine vor dem Update geöffnete Netzliste zeigte nach dem Neuladen der Daten nichts mehr an. | niedrig | ✅ vor dem Merge behoben: Die Schnittstelle liefert die Nummer weiter |
| P532 | War in der Maske „Netz“ das Fenster für ein neues VLAN offen, fragte die Werkbank beim Verlassen der Seite nicht nach. | niedrig | ✅ vor dem Merge behoben; Test in `SubnetPages.test.tsx` |
| P533 | Import: Ein abgewähltes VLAN entstand über sein Netz trotzdem, ohne Namen (V2.2). | niedrig | ✅ vor dem Merge behoben: Das Netz hängt an der Zeile des VLANs; `test_nets_need_their_vlan` |
| P534 | Ein VLAN und seine Netze lassen sich nicht in einer Datei an einen anderen Standort setzen. | niedrig | Bewusst so: Die Meldung nennt den Weg über „überall“ |
| P535 | Ungenaue Texte bei fehlendem Recht, beim Löschen einer Abteilung und in der Vorschau. | Hinweis | ✅ vor dem Merge behoben |

**Bewusst so:** Wer ein VLAN pflegt, ändert mit dessen Namen auch, was an Netzen anderer Bereiche steht; am Netz selbst ändert sich nichts, darum steht es dort nicht im Verlauf, aber im Audit-Log. Sehr große Übernahmen brauchen bis zu 45 Sekunden, danach bricht die Werkbank ab, ohne etwas zu ändern.

**Ohne Fund geprüft:** Rechte je Rolle und Bereich, gleichzeitiges Anlegen und Löschen, Regel „eine Nummer je Standort“ auf allen Wegen, Formeln und Steuerzeichen, Suche, Mehrfachbearbeitung im Hintergrund, Migration vor und zurück mit vorhandenen Nummern. Die Korrekturen sind mit eigenen Tests belegt, nicht erneut vom Prüfer. **Nicht geprüft:** echte NetBox und echte Firewall.

## Nachprüfung vom 28.12.2026 (0.386.0: Eigenes Recht „Standorte“)

Neu: Rollen `Standorte.Reader` und `Standorte.Admin` als eigener Bereich mit „Lesen“ und „Verwalten“. Alle schreibenden Endpunkte für Städte bis Räume verlangen jetzt `Standorte.Admin` statt `Bestand.Editor`; ohne „IT-Bestand“ fehlen Arbeitsplätze, Personen und Geräte in jeder Antwort (`sees_stock`). Migration 0191 gibt das Recht genau den bisherigen Bearbeitern. Berührte sicherheitskritische Pfade: `core/permissions.py`, `core/roles.py`, `modules/inventory/locations.py`, `backend/migrations/versions/0191_recht_standorte.py`, dazu die Versionsangaben. Geprüft gegen die laufende Testinstanz, unabhängiger Prüfer ohne Kenntnis der eigenen Bewertung.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P524 | Zu große Nummern im Inhalt einer Anfrage (Stadt, Standort, Abschnitt) führten zu 500, ohne Datenabfluss (V2.2.1; schon vorher so). | niedrig | ✅ vor dem Merge behoben: 422; `test_locations_rooms_and_plan` |
| P525 | Gleiche Namen gleichzeitig oder mit „ß“ führten zu 500 statt 409; Dubletten entstanden nicht (V15.4; schon vorher so). | niedrig | ✅ vor dem Merge behoben; `test_same_name_at_the_same_time` |
| P526 | Ablehnungen sagen auch ohne Recht auf Bestand oder Racks, dass etwas im Raum, auf der Etage oder am Standort eingetragen ist (V8.2.3). | Info | akzeptiert: nur der Grund, keine Namen und Zahlen; sonst wüsste niemand, warum es nicht geht |
| P527 | Als Technikraum gekennzeichnete Räume zeigen Namen und Nutzung allen mit „Standorte“ oder „Racks & Kabel“ (V8.1; Verhalten schon vorher so). | Info | ✅ Hinweis am Feld „Art des Raums“ |
| P528 | Die Migration schreibt nicht ins Audit-Log (V16.3). | Info | akzeptiert, wie bei früheren Rechte-Migrationen; Abweichungen tragen den Grund „Vom IT-Bestand übernommen“ |

**Bewusst so:** Wer sich seit der Umstellung auf eigene Rechte (0.121.0) noch nie angemeldet hat, bekommt aus der alten App-Rolle `Bestand.Editor` nur „IT-Bestand: Bearbeiten“; „Standorte“ vergibt dann die Verwaltung.

**Ohne Fund geprüft:** alle Routen mit sechs Rollensätzen und Kopplung mit den übrigen Rechten, Antworten nach dem Speichern, Suche, fremder Origin, Eingabegrenzen, Skripte in Namen, Grundriss-Uploads samt Entzug des Rechts währenddessen, Rechteverwaltung, Migration auf und ab in 77 Kombinationen aus Profilen und Abweichungen. Die Korrekturen sind mit eigenen Tests belegt, nicht erneut vom Prüfer. **Nicht geprüft:** echte Anmeldung über Entra, Betrieb hinter dem Proxy, Migration auf echten Daten, Löschen eines Standorts mit Netz durch den Prüfer (eigener Test vorhanden), Service Worker.

## Nachprüfung vom 28.12.2026 (0.385.1: fehlende IP-Adressen aus NetBox)

Geändert: „Nur, was noch nicht übernommen ist“ bringt IP-Adressen mit, die schon übernommenen Geräten hier fehlen; Hinweise nennen den Grund, wenn keine kommen. Kein neuer Endpunkt, keine Migration, keine neuen Rechte oder Personendaten. Berührte sicherheitskritische Pfade: nur Versionsangaben. Eigene Prüfung mit Tests, kein unabhängiger Prüfer.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| E27 | Fehlende IP-Adressen übernommener Geräte blieben ohne Hinweis weg (V2.3). | niedrig | ✅ behoben; `test_only_new_brings_missing_addresses`, `test_says_why_addresses_are_missing` |

**Ohne Fund geprüft:** Ohne „Netz“ kommen weiter keine Adressen, nur der Hinweis auf das Recht; die Verwaltungsadresse setzt nur, wer das Gerät pflegt; Geräte ohne eigenes Recht bleiben unerwähnt.

## Nachprüfung vom 28.12.2026 (0.384.1: Live-Verbindungen der Dokumentation und Sitzungen)

Geändert: Live-Verbindungen der Dokumentation sind an die Sitzung gebunden (`sessions_ended`, Prüfung alle 10 Sekunden), Zeitgrenze beim Senden, höchstens 10 Verbindungen je Person und Seite. Kein neuer Endpunkt, keine Migration, keine neuen Rechte oder Personendaten. Berührte sicherheitskritische Pfade: `backend/werkbank/core/sessions.py`, `backend/werkbank/core/auth.py`, `backend/werkbank/core/account_sessions.py`, `backend/werkbank/modules/doku/collab.py`, dazu die Versionsangaben. Unabhängiger Prüfer in zwei Runden mit rund 2.000 Anfragen und 1.700 Verbindungen gegen die laufende Testinstanz; Angriffstests in `tests/test_doku_sitzung.py`. Die Funde stammen aus der Prüfung zu 0.383.1 und den Runden danach.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P519 | Eine offene Doku-Seite blieb nach dem Ende der Sitzung verbunden (Abmelden, anderes Gerät, neue Anmeldung, Leerlauf, Höchstdauer): Änderungen anderer kamen weiter an, eigene wurden gespeichert (V7.4). Die Sitzung wurde nur beim Verbinden geprüft. Neue Verbindungen und Anfragen waren gesperrt. | hoch | ✅ behoben in 0.384.1: Beim Beenden in der Anwendung sofort getrennt (4401), sonst spätestens nach rund 10 Sekunden, ebenso bei entzogener Rolle; der Browser zeigt die Anmeldeseite. Angriff wiederholt, auch mit einem Browser, der das Trennen ignoriert; `test_open_page_ends_with_the_session`, `test_regular_check_ends_open_pages` |
| P520 | Ein Browser, der verbunden blieb, aber nichts abnahm, hielt das Speichern für alle auf der Seite auf. Wurde die Seite währenddessen gesperrt, konnten Änderungen danach noch gespeichert werden (V15.4). | mittel | ✅ behoben in 0.384.1: Speichern wird vor dem Verteilen vorgemerkt; wer 10 Sekunden nichts abnimmt, wird getrennt. Angriff wiederholt; `test_a_silent_browser_does_not_stop_saving` |
| P521 | Eine Person konnte alle 50 Verbindungen einer Seite belegen und andere aussperren (V2.4). | niedrig | ✅ behoben in 0.384.1: höchstens 10 je Person; `test_connections_per_person_are_limited` |

**Bewusst so:** Bearbeiten verlängert die Sitzung bis zur Höchstdauer, Mitlesen nicht. Fällt die Datenbank aus, bleiben Verbindungen bis zur nächsten gelungenen Prüfung offen.

**Geprüft:** Ende der Sitzung auf sechs Wegen und entzogene Rolle, auch mit Browsern, die das Trennen ignorieren; 50-mal Verbinden genau beim Ende der Sitzung; je 30 Abmeldungen zugleich mit 60 Verbindungen; letzte Eingaben vor dem Abmelden gespeichert; acht Personen gleichzeitig beim Bearbeiten, Inhalt überall gleich. **Nicht geprüft:** Reverse Proxy, Ausfall der Datenbank über längere Zeit, sehr große Seiten über langsame Leitungen.

## Nachprüfung vom 28.12.2026 (0.384.0: Netze und IP-Adressen aus NetBox)

Neu: „Aus NetBox holen“ liest Netze, ihre Adressen und Tenants (nur lesend) und filtert nach Tenant. Netze holt nur, wer Netze pflegt, Racks und Geräte nur, wer Racks pflegt. Berührte sicherheitskritische Pfade: nur Versionsangaben. Geprüft durch einen unabhängigen Prüfer mit eigenen Angriffstests gegen eine nachgebaute NetBox.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P511 | Eine neue Adresse konnte einem vorhandenen Gerät vorausgewählt und ohne Hinweis seine Verwaltungsadresse nehmen (V2.2). | mittel | ✅ behoben: nicht vorausgewählt, der Hinweis nennt die bisherige; `test_primary_address_does_not_replace_another` |
| P512 | Überschnitten sich Netze verschiedener VRFs, lagen Adressen der einen danach im Netz der anderen (V2.2). | mittel | ✅ vor dem Merge behoben: Es bleibt eins, das andere fehlt samt Adressen, mit Hinweis; `test_overlapping_vrfs_leave_one_net` |
| P513 | Große Bestände ließen sich holen, aber die Vorschau brach danach ab (V2.4). | mittel | ✅ vor dem Merge behoben: höchstens 3000 neue Einträge, der Rest beim nächsten Holen; `test_too_much_new_comes_in_parts` |
| P514 | Der Tenant-Filter überging Adressen direkt in einem übergeordneten Netz (V2.2). | mittel | ✅ vor dem Merge behoben; `test_tenant_of_a_parent_net` |
| P515 | Mit Tenant brauchte es bei vielen Netzen ein Mehrfaches an Abfragen (V2.4). | niedrig | ✅ vor dem Merge behoben: nur äußere Netze, ab 400 alle Adressen auf einmal |
| P516 | Bei mehr als 20 000 Netzen half der Rat in der Meldung nicht. | niedrig | ✅ vor dem Merge behoben: eigener Text |
| P517 | Die Zeilengrenze je Liste verlässt sich auf die Zahl, die NetBox nennt; begrenzt wird dann über Seiten und Zeit (V2.4). | niedrig | Bewusst so: Die Verbindung trägt nur ein Admin ein, 45 Sekunden und 200 Seiten sind die Grenze |
| P518 | Text zum Tenant bei Racks stimmte nicht mit dem Verhalten überein. | Hinweis | ✅ vor dem Merge behoben |

**Ohne Fund geprüft:** Netze und Adressen in fremden Bereichen; keine Namen verknüpfter Rack-Geräte ohne das Recht dazu; 18 falsche Werte in jedem Feld der Antworten von NetBox; fremde Folgeadressen beim Blättern; Formeln und Steuerzeichen in den Listen; 5.000 Netze mit 15.000 Adressen beim Holen; IPv6. **Nur am Code gelesen:** Suchen und Holen je Rolle, Grenzen der Eingaben. Die Korrekturen sind mit eigenen Tests belegt, nicht erneut vom Prüfer. **Nicht geprüft:** echte NetBox, mehrere Prozesse zugleich.

## Nachprüfung vom 28.12.2026 (0.383.1: Sitzung endet während laufender Anfragen)

Geändert: `load_session` aktualisiert den Zeitpunkt der Nutzung nur, wenn es die Sitzung noch gibt, sonst gilt die Anfrage als nicht angemeldet. Neu: `hold_session`, bevor das Token der zweiten Anmeldung an der Sitzung gespeichert wird. Kein neuer Endpunkt, keine Migration, keine neuen Rechte oder Personendaten. Berührte sicherheitskritische Pfade: `backend/werkbank/core/sessions.py`, `backend/werkbank/modules/devices/admin.py`, dazu die Versionsangaben. Unabhängiger Prüfer mit rund 6.600 Anfragen gegen die laufende Testinstanz.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| E24 | Endete die Sitzung zwischen Lesen und Aktualisieren, antwortete der Server mit 500 statt 401 (`StaleDataError`). Zugriff gab es dabei nicht. | niedrig | ✅ behoben; `test_session_ended_during_request_is_401` |
| E25 | Endete die Sitzung, während Microsoft bei der zweiten Anmeldung antwortete, scheiterte das Speichern des Tokens mit 500. Gespeichert wurde nichts. | niedrig | ✅ behoben: 401; `test_session_ended_during_second_login_stores_nothing` |
| P510 | Unabhängiger Prüfer: Zwei gleichzeitige zweite Anmeldungen derselben Sitzung ergaben vereinzelt 500 (V15.4). | niedrig | ✅ vor dem Merge behoben: nacheinander, die letzte gilt; `test_parallel_admin_logins_replace_each_other` |

**Ohne Fund geprüft:** HTTP-Anfragen nach dem Ende der Sitzung durch Abmelden, anderes Gerät, „alle anderen“, neue Anmeldung und Höchstdauer (2.892 Anfragen, keine erfolgreich); 60-mal Verbinden und Abmelden zugleich ohne verwaistes Admin-Token; Leerlauf- und Höchstdauer an der Grenze; fremde Sitzungen (404), fremde Origin (403); keine Verklemmung, keine Anfrage über zwei Sekunden; keine Tokens im Protokoll (Stichprobe). Die Korrektur zu P510 ist mit einem eigenen Test belegt, nicht erneut vom Prüfer. **Nicht geprüft:** echte Anmeldung bei Entra, Aufräumen durch den Worker, Begrenzung der Anfragen.

## Nachprüfung vom 28.12.2026 (0.383.0: Stromweg bis zur USV)

Neu: `GET /api/racks/geraete/{id}/strom` (`racks/cables.py`, Berechnung in `racks/supply.py`), Weg bis zur USV in der Antwort des Kabelwegs, Stromrichtung je Anschlussgruppe (`rack_port_groups.flow`), Spalte „Stromrichtung“ in Import und Export. Es gelten die Rechte der Rackansicht, keine Personendaten. Berührte sicherheitskritische Pfade: `backend/migrations/versions/0190_strom_richtung.py`, dazu die Versionsangaben in den Paketdateien. Geprüft gegen die laufende Testinstanz.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P505 | Fehlte die Stromrichtung weiter hinten, fehlten Geräte in der Liste an der USV ohne Hinweis (V2.3). | mittel | ✅ vor dem Merge behoben: Die Seite nennt die Geräte, bei denen Angaben fehlen; `test_racks_supply.py` |
| P506 | Eine Leiste mit zwei Eingängen galt als doppelte Versorgung, obwohl alle Geräte daran an derselben Leiste hängen (V2.3). | mittel | ✅ vor dem Merge behoben: eigene Einstufung mit Hinweis |
| P507 | Ein Import mit widersprüchlicher Stromrichtung änderte ohne Hinweis die ganze Gruppe (V2.2). | mittel | ✅ vor dem Merge behoben: Die Vorschau meldet den Widerspruch als Fehler |
| P508 | Der Aufwand stieg bei sehr vielen Geräten in einem Raum überproportional (V2.4). | niedrig | ✅ vor dem Merge behoben: ein Durchlauf ab der USV; `test_a_full_room_is_fast` |
| P509 | Ungenaue Texte bei USV hinter USV, fehlender Angabe und Kabeln im Kreis (nur Anzeige). | niedrig | ✅ vor dem Merge behoben |

**Bewusst so:** Die Anzeige ist nur so vollständig wie die eingetragenen Kabel, das steht auch auf der Seite. Hinter einer weiteren USV endet der Weg.

**Ohne Fund geprüft:** Rechte je Rolle und Bereich, ohne Anmeldung, unbekannte und ungültige Angaben, gleichzeitige Änderungen, Kreise in der Verkabelung, Migration auf und ab. **Nicht geprüft:** fremder Origin (kein neuer schreibender Endpunkt), sehr große Nummern in der Adresse.

## Nachprüfung vom 28.12.2026 (0.381.0: Senkrechte Steckdosenleisten)

Neu: seitlicher Platz für Steckdosenleisten (`rack_devices.edge`), Liste `upright` in der Rackansicht, Spalte „Seitlich“ in Import und Export. Keine neuen Endpunkte und Rechte, keine Personendaten. Berührte sicherheitskritische Pfade: `backend/migrations/versions/0189_leisten_seitlich.py`, dazu die Versionsangaben in den Paketdateien. Geprüft gegen die laufende Testinstanz, unabhängiger Prüfer ohne Kenntnis der eigenen Bewertung.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| E23 | Die Migration ließ sich außerhalb von Alembic nicht laden; Sicherung und Wiederherstellung brachen damit ab (V15.4, eigener Test). | mittel | ✅ vor dem Merge behoben; `test_backup_and_restore_roundtrip` |
| P503 | Unabhängiger Prüfer: Ein Import, der Art und Platz in einer Zeile änderte, wurde mit falscher Begründung abgelehnt (V2.3, nur Bedienung). | niedrig | ✅ vor dem Merge behoben; `test_csv_changes_kind_and_place_in_one_row` |
| P504 | Unabhängiger Prüfer: Bei sehr niedrigen Racks mit vielen Dosen wurden Dosen nicht gezeichnet (nur Darstellung). | niedrig | ✅ vor dem Merge behoben; Test in `upright.test.tsx` |

**Bewusst so:** Vier Leisten je Seite und Rand sind die Grenze; zwei volle Ränder lassen sich nicht in einem Import tauschen. Beim Zurücksetzen der Migration sind seitliche Leisten ausgebaut, ihre Kabel bleiben eingetragen.

**Ohne Fund geprüft:** Rechte je Rolle und Bereich an Einbauen, Anlegen, Mehrfachbearbeitung und Import (401, 403), fehlender Origin, ungültige und widersprüchliche Plätze (422 bzw. 409, kein 500), gleichzeitige Einbauten an der Grenze von vier, veraltete Vorschau, vor dem Update geöffnete Seiten, Formeln in CSV und Excel, Live-Bausteine und Suche ohne Recht, Migration auf und ab mit rund 50.000 Geräten. **Nur gelesen:** Export als PDF und Word, Import aus NetBox.

## Nachprüfung vom 28.12.2026 (0.380.0: Racks und Kabel in 3D, mehrere Räume)

Neu: 3D-Ansicht eines Raums (`racks/scene/`), Auswahl mehrerer Räume (`?raeume=`) und die Pakete `three` 0.187.0 (MIT, ohne eigene Abhängigkeiten) und `@types/three` (nur Entwicklung). Kein neuer Endpunkt, keine neue Berechtigung, keine Personendaten; gelesen wird jeder Raum über die vorhandenen Wege mit `Racks.*`. `GET /api/racks/raum/{id}/kabel` liest nur noch die nötigen Spalten, die Antwort ist gleich. Berührte sicherheitskritische Pfade: `frontend/package.json`, `frontend/package-lock.json`, dazu die Versionsangaben. Geprüft gegen die laufende Testinstanz, unabhängiger Prüfer.

| # | Fund (vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P502 | Die Höchstzahl an Racks in 3D galt nicht für den geöffneten Raum selbst; ein Raum mit sehr vielen Racks belegte viel Speicher im Browser der Person, die ihn öffnet (V2.4). | niedrig | ✅ vor dem Merge behoben: höchstens 20 Racks mit Hinweis, bei vielen Geräten gröbere Bilder; `cableRooms.test.ts` |

**Ohne Fund geprüft:** alle Rollen einzeln, ohne Anmeldung, unbekannte und ungültige Nummern (401, 403, 404, 422), auch über mehrere Räume; HTML und SVG in Namen von Standort, Raum, Rack, Gerät, Modell, Anschluss, Kabel und Strecke, in der flachen und der 3D-Ansicht nur als Text; `raeume`, `anschluss`, `geraet`, `ansicht` und `von` mit Skripten, riesigen Zahlen und tausenden Einträgen (höchstens 19 weitere Räume, keine Weiterleitung); keine Verstöße gegen die unveränderte CSP, keine Anfragen nach außen; fehlender oder falscher Skriptteil und fehlendes WebGL führen zu einer Meldung; keine API-Antworten im Cache. Neue Pakete: Prüfsummen wie in der Registry, alle mindestens 7 Tage alt, `npm audit` ohne Meldung, keine Installationsskripte, im gebauten Teil kein `eval`, `Function`, `fetch` oder Worker. Die Korrektur ist mit einem eigenen Test belegt, nicht erneut vom Prüfer. **Nicht geprüft:** Signaturen der Pakete, echte Grafikkarten und Handys, Safari und Firefox, der vollständige Quelltext von three.js.

## Nachprüfung vom 27.12.2026 (0.378.0: Reihenfolge der Racks im Raum)

Neu: `PUT /api/racks/raum/{id}/reihenfolge` (`racks/racks.py`), Platz je Rack (`racks.position`), Angaben `position` und `can_order` in den Antworten. Ordnen darf nur, wer alle Racks im Raum pflegt. Keine neue Berechtigungsstufe, keine Personendaten. Berührte sicherheitskritische Pfade: `backend/migrations/versions/0188_rack_reihenfolge.py`, dazu die Versionsangaben. Geprüft gegen die laufende Testinstanz, unabhängiger Prüfer.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P498 | Nach einer gleichzeitigen Änderung (409) schlug auch jeder weitere Versuch fehl, bis man die Seite neu lud (V2.3, nur Bedienung). | niedrig | ✅ vor dem Merge behoben: Die Seite lädt nach dem Fehler neu; E2E-Test |
| P499 | Racks ohne festen Platz standen in Raum und Übersicht verschieden („R-10“ vor „R-2“); die Folge nach Namen ließ sich nicht festhalten. | Info | ✅ vor dem Merge behoben: gleiche Sortierung; `test_names_count_until_someone_orders` |
| P500 | Das Audit-Log nannte nur die neue Reihenfolge und auch Aufrufe, die nichts ändern (V16.2). | niedrig | ✅ vor dem Merge behoben: vorher und nachher, nur bei Änderung; Test |
| P501 | Bei sehr vielen Racks in einem Raum hielt das Ordnen andere Änderungen an Racks sekundenlang auf (V2.4). | Info | ✅ vor dem Merge behoben: höchstens 200 Racks je Raum; Test |

**Ohne Fund geprüft:** Rechte je Rolle und Bereich (401, 403), auch gemischte Bereiche mit verschwiegenem fremdem Rack und entzogene Freigabe; fehlender und fremder Origin; fremde, doppelte, fehlende, negative und riesige Nummern (422 bzw. 409, kein 500); rund 360 gleichzeitige Anfragen (Ordnen, Umziehen, Anlegen, Löschen) ohne Verklemmung und ohne doppelte Plätze; Umgehung über das Bearbeiten eines Racks; HTML in Namen nur als Text; Verlauf und Audit. Die Korrekturen sind mit eigenen Tests belegt, nicht erneut vom Prüfer. **Nicht geprüft:** Import und Übernahme aus NetBox mit ausgeführtem Lauf, Freigabe über ein Rechteprofil.

## Nachprüfung vom 27.12.2026 (0.376.0: Access Points auf dem Grundriss)

Neu: `/api/racks/access-points` (lesen mit `Racks.*` oder `Bestand.*`, ändern nur mit `Racks.*` und eigenem Bereich), drei Tabellen, die FortiGate liefert zusätzlich `wifi/managed_ap` (nur `GET`). Keine neuen Rollen. Berührte sicherheitskritische Pfade: `backend/migrations/versions/0187_access_points.py`, `backend/migrations/env.py`, `backend/werkbank/main.py`, `backend/werkbank/modules/inventory/locations.py`, Paketdateien (nur die Version).

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P490 | Ein NUL- oder Ersatzzeichen in der Antwort einer FortiGate hielt den Abruf aller FortiGates an (V2.2, V16.5). Der Weg über Kommentare in Policies bestand schon vorher. | mittel | ✅ vor dem Merge behoben: Texte bereinigt, Fehler betreffen nur das eine Gerät; `test_shape_drops_control_characters`, `test_broken_answer_stops_only_that_gate` |
| P491 | Setzte jemand mit einer alten Ansicht ein Gerät ein, verschwand es still von einem anderen Platz (V2.3, V15.4). | mittel | ✅ vor dem Merge behoben: 409 mit dem jetzigen Platz; `test_swap` |
| P492 | Die Art eines Anschlusses ließ sich trotz aufgelegtem Access Point ändern (V2.3). | mittel | ✅ vor dem Merge behoben; `test_panel_keeps_its_kind_and_must_be_mounted` |
| P493 | Die Notiz ließ sich ohne „IT-Bestand“ durch Raten bestätigen (V8.2). | niedrig | ✅ vor dem Merge behoben; `test_note_cannot_be_guessed` |
| P494 | Ein nicht eingebautes Patchfeld ließ sich belegen, und beim Ausbauen blieb der Access Point ohne Hinweis aufgelegt (V2.3). | niedrig | ✅ vor dem Merge behoben, mit Verlauf; Test wie P492 |
| P495 | Der Stand konnte falsch sein: Vorrang einer abgeschalteten FortiGate, doppelte Einträge, gescheiterte Übernahme (V2.3, V16.5). | niedrig | ✅ vor dem Merge behoben: im Zweifel „unbekannt“, höchstens 10.000 Einträge; `test_sync_edge_cases`, `test_too_many_access_points_are_refused` |
| P496 | Zwei seltene gleichzeitige Abläufe (Etage löschen und Platz anlegen, Aufräumen und Einzeichnen) endeten mit 500 oder einem leeren Platz (V15.4). | niedrig | ✅ vor dem Merge behoben: Etage gesperrt, Aufräumen unter der Sperre der Racks |
| P497 | Seltene Buchstaben in der Seriennummer führten zu 500 (V16.5). | niedrig | ✅ vor dem Merge behoben; `test_same_serial_in_odd_letters` |

**Bewusst so:** Wer eine Seriennummer vom Gerät abliest und einträgt, bekommt den Stand aus der FortiGate dazu. Ein Access Point darf wie ein Kabel an ein Patchfeld eines anderen Bereichs.

**Ohne Fund geprüft:** fremde Bereiche und Tausch ohne Freigabe (403), ohne Anmeldung (401), CSRF mit fehlender und fremder Herkunft an allen fünf Schreibwegen, Grenzwerte und Sonderzeichen (422), je sechs gleichzeitige Anfragen auf denselben Namen, Anschluss, dasselbe Gerät und dieselbe Seriennummer, falsche Typen und 5.000 Geräte aus der FortiGate, Migration auf und ab. **Nicht geprüft:** eine echte FortiGate mit Access Points, echte Tablets und Handys.

## Nachprüfung vom 27.12.2026 (0.374.0: Rolle für Rack-Geräte)

Neu: Rollen für Rack-Geräte in den Stammdaten des IT-Bestands (`/api/inventory/rack-roles`, nur `Bestand.Editor`) und unter „Rack-Modelle“ (`/api/racks/rollen`: anlegen, wer einen Bereich pflegt, auch beim Speichern eines Geräts; löschen nur selbst angelegte ohne Gerät; umbenennen und Rollen anderer löschen nur `Racks.Admin` und `Bestand.Editor`) und ihre Zuordnung am Gerät, auch in Mehrfachbearbeitung, Import und NetBox-Übernahme (`racks/roles.py`, `racks/devices.py`, `racks/bulk_api.py`, `exchange/racks.py`, `exchange/netbox.py`). Die Rolle ist eine Angabe zum Gerät, kein Zugriffsrecht. Keine neue Berechtigungsstufe, keine Personendaten. Neu ist, dass Bereiche die gemeinsame Liste ergänzen. Berührte sicherheitskritische Pfade: `backend/migrations/versions/0186_rack_rollen.py`, `backend/werkbank/main.py` (Endpunkte angemeldet), dazu die Versionsangaben. Zweimal unabhängig geprüft mit echten Anfragen gegen eine laufende Testinstanz: zuerst Stammdaten und Zuordnung (P480–P484), dann die Pflege durch die Bereiche (P485–P489).

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P480 | Legten mehrere Personen gleichzeitig dieselbe Rolle an, kam 500 statt 409; nur in Groß- und Kleinschreibung verschiedene Namen entstanden doppelt (V15.4). | niedrig | ✅ vor dem Merge behoben: Anfragen laufen nacheinander; `test_name_is_unique_for_the_import_and_at_the_same_time` |
| P481 | „Straße“ und „STRASSE“ galten beim Anlegen als verschieden, beim Import als gleich. Der Import lehnte dann auch Änderungen an anderen Spalten ab (V2.2). | niedrig | ✅ vor dem Merge behoben: gleicher Vergleich, ohne Spalte „Rolle“ bleibt die bisherige; `test_csv` |
| P482 | Die Mehrfachaktion „Rolle“ ohne Wert entfernte die Rolle (V2.2). | Info | ✅ vor dem Merge behoben: Entfernen nur ausdrücklich; `test_at_the_device` |
| P483 | Namen in Stammdaten dürfen unsichtbare Zeichen wie U+200B enthalten, so sehen zwei Namen gleich aus (schon vorher so, alle Listen). | Info | für Rollen behoben (P486); übrige Listen akzeptiert: nur `Bestand.Editor`, Anzeige als Text |
| P484 | Das Protokoll der Mehrfachaktion nennt die Nummer der Rolle, nicht den Namen (schon vorher so bei Bereich und Abteilung). | Info | akzeptiert: Name im Verlauf des Geräts und in den Einträgen `bestand.rackrolle_*` |
| P485 | Wartete das Löschen einer Rolle auf andere Änderungen, galt eine in dieser Zeit entzogene Freigabe noch (höchstens 5 Sekunden, nur eigene unbenutzte Rollen; V8.3). | niedrig | ✅ vor dem Merge behoben: Rechte werden nach dem Warten neu gelesen; `test_rights_count_after_waiting_for_the_lock` |
| P486 | Namen aus unsichtbaren Zeichen und gleich aussehende Namen waren möglich, betrifft auch P483 (V2.2). | niedrig | ✅ vor dem Merge behoben: gemeinsame Bereinigung und Vergleich für beide Wege (`inventory/rack_roles.py`); `test_names_that_look_the_same`. Ähnliche Buchstaben anderer Schriften bleiben erlaubt |
| P487 | Keine Obergrenze für die gemeinsame Liste (V2.4). | Info | ✅ vor dem Merge behoben: höchstens 200 Rollen; Test |
| P488 | Der Protokolleintrag beim Löschen nannte den Bereich nicht. | Info | ✅ vor dem Merge behoben |
| P489 | `Bestand.Reader` liest in den Stammdaten Namen und Zahl der Geräte je Rolle auch ohne Recht für Racks. | Info | akzeptiert: Stammdaten zeigen je Eintrag die Nutzung, keine Bereiche und Geräte; in der Spec festgehalten |

**Ohne Fund geprüft:** Pflegen und Zuordnen je Rolle und Bereich (401, 403), auch gemischte Mehrfachaufträge und Import; Suche nur mit Recht für Racks; ungültige Kennungen und Namen; fremder Origin; Löschen gegen Zuordnen (135 Versuche ohne 500 und ohne verwaiste Verweise); HTML und Formeln in Namen; Import mit fehlender Spalte, leerer Zelle und unbekannter Rolle; Vorschau der Übernahme aus NetBox; Migration hoch und runter. Die Korrekturen sind mit eigenen Tests belegt, nicht erneut vom Prüfer.

**Zweite Prüfung, ohne Fund:** 13 Konten je Endpunkt; gefälschte und fremde Bereiche; Umwege über Gerät, Bereichswechsel, entzogene Freigabe, gelöschten Bereich, Mehrfachaktion und Import; keine Rolle, wenn das Speichern des Geräts scheitert; gleiche Namen parallel, Löschen gegen Zuordnen, Bereich löschen gegen Anlegen, 500 gemischte Anfragen (kein 5xx); fremder Origin; ohne Anmeldung; HTML in Namen auf allen Seiten. **Nicht geprüft:** Freigaben über Rechteprofile, Übernahme aus NetBox, Zustand ganz ohne Bereiche (dann pflegt `Racks.Editor` alles, auch diese Liste).

## Nachprüfung vom 27.12.2026 (0.373.0: Nachfolge mit Übergabezeit)

Neu: Eintritt an einer besetzten Stelle, Endpunkt `POST /api/inventory/entries/{id}/takeover`, Vermerk am Gerät (`inventory/successions.py`), Migration 0185. Geändert: Ausgabe anlegen, übergeben und per Einmal-Link bestätigen.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P470 | Lief eine Ausgabe noch, während die Stelle von Hand wechselte oder der Eintritt abgesagt wurde, ging das Gerät der neuen Person still an die bisherige und wurde bei deren Austritt zurückgefordert (V2.3, V15.4). | mittel | ✅ vor dem Merge behoben: Anlegen und Übergeben laufen in der Reihe der Personenwechsel und prüfen, ob die Person noch an der Stelle steht; `test_no_handover_to_someone_no_longer_there`, `test_cancelled_while_the_issue_asks_entra` |
| P471 | Übergabe der Geräte und der Stelle gleichzeitig ließen den Vermerk am Gerät stehen; der nächste Wechsel fragte nicht danach (V15.4). | mittel | ✅ vor dem Merge behoben; `test_handover_and_takeover_wait_for_each_other` |
| P472 | Das Konto der bisherigen Person ließ sich als Nachfolge bestätigen (V2.2). | mittel | ✅ vor dem Merge behoben; `test_account_of_the_old_person_is_refused` |
| P473 | „Falsches Konto“ nach der Übergabe hinterließ eine Nachfolge auf sich selbst und eine doppelte Lizenz (V2.3). | mittel | ✅ vor dem Merge behoben; `test_wrong_account_after_the_takeover` |
| P474 | Die Stelle ließ sich an ein in Entra deaktiviertes Konto übergeben (V2.3). | mittel | ✅ vor dem Merge behoben, dazu Hinweis im Eintritt; `test_no_takeover_by_a_disabled_account` |
| P475 | Stand an der Stelle nur ein Name, fiel ein zwischenzeitlicher Wechsel nicht auf, und das Fenster verschwieg die Geräte dort (V2.3). | mittel | ✅ vor dem Merge behoben; `test_name_without_account_must_still_be_there` |
| P476 | Der Verlauf nannte Software-Rollen den letzten Tag der bisherigen Person (V8.2). | niedrig | ✅ vor dem Merge behoben; `test_last_day_only_for_those_who_see_the_position` |
| P477 | Zusammenführen, Umbenennen, Ausmustern, Personalliste, Tickets und Zurückspielen der Migration behandelten die Nachfolge ungenau (V2.3). | niedrig | ✅ vor dem Merge behoben, je mit Test in `test_successions_edge.py` oder `test_inventory_staff_import.py` |

**Ohne Fund geprüft:** Endpunkte der Eintritte mit zehn Rollen und ohne Anmeldung, Anfragen mit fremdem oder fehlendem Origin, zwei gleichzeitige Übergaben und Nachfolgen, Austritt beider Personen während der Übergabezeit, Migration vor und zurück mit Daten, Lizenzzahlen in Übersicht, Paketen und Abgleich. **Nicht geprüft:** echtes Entra, Sperrdauer der Migration auf großen Tabellen. Die Korrekturen sind mit eigenen Tests belegt, nicht erneut vom Prüfer.

## Nachprüfung vom 27.12.2026 (0.372.0: Schnellsuche mit Inhalten, Räume mit „Racks & Kabel“)

Geändert: Die Schnellsuche zeigt Treffer der Schnittstelle `GET /api/search`; keine neuen Endpunkte und Rechte, keine Migration. Berührte sicherheitskritische Pfade: nur Versionsangaben. Zugleich nachgeprüft: Räume in der Suche und unter „Standorte“ mit „Racks & Kabel“ ohne IT-Bestand (0.370.0). Geprüft durch einen unabhängigen Prüfer, der nur die Adresse der laufenden Testinstanz, die Test-Anmeldung, die Vorgabe und den Code kannte.

| # | Geprüft | Stand |
|---|---|---|
| P463 | „Standorte“ ordnet Räume nach dem Namen, der gezeigt wird (V8.2). | ✅ `test_locations_without_stock` |
| P464 | Als Raumnummer gilt nur, was wie eine aussieht; Daten und lange Ziffernfolgen nicht (V8.2). | ✅ `test_open_name_shows_only_the_number` |

**Bewusst so:** Bis zu zwei Buchstaben vor der Nummer bleiben sichtbar („U.02“, „A2.19“), auch wenn jemand dort ein Kürzel einträgt.

**Ohne Fund geprüft:** 36 Suchbegriffe, auch Nummer mit geratener Nutzung, Teilwörter und Platzhalter: Die Suche verrät Nutzung, Beschreibung und Personen eines Büros weder über Treffer noch über Zahl, `more` oder Laufzeit (2.000 Räume); rund 370 lesende Schnittstellen mit elf Rollenkombinationen; 21 Schreibversuche abgelehnt; HTML und Skripte in Titeln erscheinen im Browser als Text; schnelles Tippen löst höchstens eine Anfrage zugleich aus; nach dem Abmelden bleiben keine Treffer. **Nicht geprüft:** Inhalt der Grundriss-Bilder, Import aus NetBox, andere Browser als Chromium.

## Nachprüfung vom 27.12.2026 (0.371.0: globale Suche in den übrigen Bereichen)

Geändert: Die Suche durchsucht auch Tickets, Verträge, Rechnungen, Partner, Konten, Zuständigkeiten, Ausgaben, Rückgaben, Verleihe, Eintritte, Austritte, Projektaufgaben, Jour fixes, Rack-Modelle, Lizenzverwaltung, gekaufte Lizenzen, Zugangsdaten (nur Angaben, keine Geheimnisse), IT-Monitoring und Rückmeldungen. Keine Migration, keine neuen Endpunkte und Rechte. Berührte sicherheitskritische Pfade: `main.py` (Anbieter der Suche angemeldet), `monitoring/netbird/areas.py` (Vergleich von Hostnamen und Adressen), Versionsangaben. Geprüft durch einen unabhängigen Prüfer, der nur die Adresse der laufenden Testinstanz, die Test-Anmeldung, die Liste der Funktionen und den Code kannte.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P460 | Viele gleichzeitige Suchen einer Person bremsten bei großen Beständen andere Seiten oder ließen sie scheitern (V2.4, V15.2). | mittel | ✅ vor dem Merge behoben: höchstens zwei Suchen je Person und vier insgesamt zugleich, weitere warten ohne Datenbankverbindung, nach 30 Sekunden 429; Gruppen der FortiGate werden je Suche nur einmal geprüft. Tests; mit 20 gleichzeitigen Suchen über 5.000 Policies bzw. 20.000 Hosts wiederholt: andere Seiten antworten meist in rund 0,2 Sekunden, keine Fehler |
| P461 | Eine besetzte Stelle war über einen Personentext auffindbar, den ihre Seite nicht zeigt (V8.2). Mit der Anwendung selbst entsteht dieser Zustand nicht. | Info | ✅ vor dem Merge behoben: Der Text zählt nur ohne Konto; Test |
| P462 | Unerwartete Daten in einem Bereich ließen die ganze Suche scheitern (V16.5). | Info | ✅ vor dem Merge behoben: Jeder Fehler eines Bereichs wird protokolliert und als `incomplete` gemeldet; Test |

**Neu als Test:** `test_search_coverage.py` verlangt für jede Tabelle einen Anschluss an die Suche oder eine begründete Ausnahme; `test_search_modules.py` prüft Treffer je Rolle und Bereich.

**Ohne Fund geprüft:** alle 38 Rollen einzeln und sechs Kombinationen gegen 361 eindeutige Marker, verglichen mit 288 Listen und Einzelseiten derselben Person; Bereiche der Tickets, von Zabbix und NetBird, Mitgliedschaft in Projekten, eigene und fremde Rückmeldungen; 92 Suchtexte (SQL- und LIKE-Zeichen, Steuerzeichen, Unicode, sehr große Zahlen, ungültige Adressen) und neun Varianten der Adresse; Links aus Namen fremder Systeme bleiben intern; ohne Anmeldung 401, andere Methoden 405, `no-store`. **Nicht geprüft:** Verhalten im Browser und hinter dem Proxy, Bereiche über Rechteprofile, zusammengeführte Tickets, Last bei Zuständigkeiten, Software, Netz, Racks und Projekten.

## Nachprüfung vom 27.12.2026 (0.370.0: Standorte mit „Racks & Kabel“ lesen)

Geändert: neuer Endpunkt `GET /api/racks/standorte`; `GET /api/racks/etage/{id}` und `/plan` für alle Etagen statt nur für solche mit Technikraum; `GET /api/inventory/locations` nennt die Art des Raums; die Auslieferung des Grundrisses ist als `plan_response` gemeinsam genutzt (`backend/werkbank/modules/inventory/locations.py`, sicherheitskritisch). Keine Migration, keine neue Stufe, aber „Racks & Kabel“ liest mehr: alle Etagen mit dem ganzen Bild (entschieden). Das steht auch an der Stufe unter Verwaltung › Berechtigungen (`core/permissions.py`, nur der Text). Geprüft durch einen unabhängigen Prüfer gegen eine laufende Testinstanz mit zehn Rollen und ohne Anmeldung, auch im Browser.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P453 | Stand die Nutzung ohne klares Trennzeichen im Namen eines Raums („2.16 Lager“), sahen Rollen mit „Racks & Kabel“ allein den ganzen Namen (V8.2, V15.3). | mittel | ✅ vor dem Merge behoben: Nur eine erkannte Nummer geht hinaus, sonst „Raum ohne Nummer“ (`racks/plans.py`, `open_name`); Test mit allen gemeldeten Schreibweisen |
| P454 | Das Bild geht mit seinen Metadaten (z. B. Autor, Ort) hinaus, jetzt an mehr Personen (V14.2, nur Stufe 3). | Info | Bewusst so: Das Bild ist für diese Rollen ganz freigegeben; Hochladen darf nur `Bestand.Editor` |
| P455 | Der neue Baum rechnete Belegung und Personen aller Räume mit und verwarf sie (V15.2). | Info | ✅ eigene Abfragen ohne Bestand |

**Globale Suche:** Räume findet auch, wer nur „Racks & Kabel“ hat. Verglichen wird nach dem Kürzen auf die Raumnummer (`racks/search.py`, `_rooms`), damit weder Treffer noch leeres Ergebnis die Nutzung eines Büros verraten (V8.2); `test_rooms_without_inventory_rights`. Dieser Teil kam nach der Nachprüfung dazu und ist nur mit eigenen Tests geprüft.

**Ohne Fund geprüft:** Rechte beim Lesen und an 17 schreibenden Anfragen (401/403), Antworten ohne Felder aus dem Bestand, Suche und Anheften, CSRF mit fünf falschen Herkünften, HTML in Namen und Beschreibungen im Grundriss (auch bei Räumen mit Ecken), Header des Bilds, unsinnige Kennungen ohne 500, Rücksprungziel `von` ohne offene Weiterleitung, rund 3000 Räume mit meist 100 ms. **Nicht geprüft:** Verhalten hinter dem Reverse Proxy, gleichzeitiges Ersetzen des Bilds, Screenreader.

## Nachprüfung vom 27.12.2026 (0.369.0: Mails zu Eintritten)

Neu: Mail am ersten Tag und Info an die Führungskraft, Texte aus freigegebenen Seiten der Dokumentation (`inventory/entry_mails.py`, `entry_mails_api.py`), Auftrag `bestand.eintrittsmails`, Antworten als Ticket im gewählten Bereich. Keine neuen Rechte. Berührte sicherheitskritische Pfade: `backend/migrations/versions/0184_eintritte_mails.py`, `backend/werkbank/core/mail.py` (Abbruch beim Übertragen von eindeutigen Fehlern getrennt), `backend/werkbank/main.py` (Router angemeldet), dazu die Versionsangaben. Geprüft von einem unabhängigen Prüfer in zwei Runden mit echten Anfragen gegen eine laufende Testinstanz und einen nachgebauten Mailserver.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P442 | Die Suche nach Zugangsdaten brauchte für lange Texte viele Sekunden und hielt so lange alle anderen auf (V1.3, V15.2). Beim Nachbessern fiel derselbe Fehler im Vergleich mit der letzten Freigabe auf. | hoch | ✅ vor dem Merge behoben: Wiederholungen und Vergleich begrenzt; `test_secret_search_stays_fast_in_long_texts`, `test_changes_show_the_place_that_differs` |
| P443 | Antwortete der Mailserver zu langsam, ging dieselbe Mail bis zu sechsmal hinaus (V2.3). | mittel | ✅ vor dem Merge behoben: Stand `unklar`, kein neuer Versuch ohne eine Person; `test_broken_transfer_is_unclear_but_refusal_is_not`, `test_graph_errors_are_told_apart` |
| P444 | Mehrere gleichzeitige Klicks schickten die Info an die Führungskraft mehrfach (V2.3, V15.4). | mittel | ✅ vor dem Merge behoben: eigener Stand vor dem Versand; `test_lead_info_goes_once` |
| P445 | Wurde während des Versands abgesagt oder das Konto geändert, ging die Mail trotzdem (V15.4). | mittel | ✅ vor dem Merge behoben: Prüfung unmittelbar vor dem Übertragen, Änderungen solange 409; `test_changes_stop_a_mail_in_preparation` |
| P446 | Fehlte eine Freigabe, ging die Mail ohne Hinweis unvollständig hinaus. Den Arbeitsbereich konnte wechseln, wer dort kein Mitglied ist (V2.3, V8.2). | mittel | ✅ vor dem Merge behoben; `test_incomplete_mail_needs_a_person`, `test_only_members_leave_the_space` |
| P447 | Die Erkennung von Zugangsdaten übersah gängige Schreibweisen (V14.2). | mittel | ✅ vor dem Merge erweitert; bleibt eine Hilfe und keine Garantie; `test_secrets_are_noticed` |
| P448 | Wenige Kilobyte mit vielen Verweisen auf ein Bild ergaben über 100 MB Vorschau (V15.2). | mittel | ✅ vor dem Merge behoben; `test_logo_marker_in_text_stays_small`, `test_repeated_pictures_do_not_blow_up_the_preview` |
| P449 | Das Fenster zur Freigabe zeigte bei langen Absätzen nicht jede Änderung, keine Linkziele und keine offenen Platzhalter; die Liste der Links endete ohne Hinweis (V2.3). | niedrig | ✅ vor dem Merge behoben; `test_approval_shows_links_long_changes_and_leftover_placeholders` |
| P450 | Die Vorschau nannte Titel ausgelassener Bitwarden-Einträge auch Personen ohne Recht an der Seite (V8.2). | niedrig | ✅ vor dem Merge behoben: außerhalb der Freigabe nur die Anzahl |
| P451 | Ein verspäteter erster Versuch überschrieb „gesendet“; fiel der Server beim Versand aus, meldete sich die Glocke nicht (V15.4, V16.5). | niedrig | ✅ vor dem Merge behoben; `test_late_first_try_keeps_the_newer_state`, `test_unclear_transfer_waits_for_a_person` |
| P452 | Kommt eine Mail als unzustellbar zurück, bleibt der Stand „gesendet“ (V16.2). | Info | akzeptiert und in `docs/spec.md` benannt |

**Ohne Fund geprüft:** 14 Anfragen mit 8 Rollen; fremde Seiten und Arbeitsbereiche; doppelter Versand der ersten Mail bei gleichzeitigen Anfragen; Schadcode und Zeilenumbrüche in Betreff, Namen und Texten; Rahmen der Vorschau; Antworten und Tickets; Protokoll und Glocke ohne Namen; Löschung nach 12 Monaten; Migration hoch und runter; Last ohne Verklemmung. Die Korrekturen der zweiten Runde (P442, P448, P449, P451) kamen nach der Prüfung; dafür liefen eigene Tests, nicht der Prüfer. **Nicht geprüft:** echtes Postfach über Graph oder SMTP, Darstellung in echten Mailprogrammen.

## Nachprüfung vom 27.12.2026 (0.367.0: globale Suche mit Dokumentation, Racks und Netz)

Geändert: Die Suche durchsucht auch die Dokumentation, Racks und das Netz, jedes Wort einzeln; Doku-Seiten sind über die Namen der Objekte zu finden, die sie einbinden. Keine Migration, keine neuen Endpunkte und Rechte. Berührte sicherheitskritische Pfade: `main.py` (Anbieter der Suche angemeldet), `CLAUDE.md` (neue Regel „Globale Suche“, vom Betreiber beauftragt), Versionsangaben. Geprüft durch einen unabhängigen Prüfer, der nur die Adresse der laufenden Testinstanz, die Test-Anmeldung und den Code kannte.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P439 | Ein Verweis mit sehr großer Kennung auf einer Doku-Seite ließ die neue Suche für alle scheitern, die die Seite lesen dürfen (V2.2, V16.5). | hoch | ✅ vor dem Merge behoben: Solche Kennungen werden verworfen, auch auf schon gespeicherten Seiten; fällt ein Bereich aus, liefern die übrigen weiter und die Seite sagt es (`incomplete`). Tests; Angriff wiederholt, Suche läuft |
| P440 | Seiten mit Tausenden Verweisen bremsten die Suche für alle und konnten sie abbrechen lassen (V2.4, V15.2). | mittel | ✅ vor dem Merge behoben: höchstens 500 eingebundene Objekte je Seite und 20.000 je Suche, ohne Doppelte. Test; Angriff wiederholt, auch mit 20 Suchen gleichzeitig: alle Anfragen beantwortet, vorher Fehler |
| P441 | Der Wert eines eigenen Felds am Rack-Gerät blieb über die Suche auffindbar, wenn es das Feld für diese Geräteart nicht mehr gibt (V8.2). Dieselbe Rolle sah den Wert vorher. | niedrig | ✅ vor dem Merge behoben: gesucht wird nur in Feldern, die die Geräteseite zeigt; Test |

**Entschieden:** Namen eingebundener Objekte stehen nicht im Suchtext der Seite, sondern werden bei jeder Suche mit den Rechten der suchenden Person geholt. Den Namen einer verlinkten Software sieht wie auf der Seite jede Person mit Leserecht.

**Ohne Fund geprüft:** 22 Rollen gegen eindeutige Marker in rund 60 Feldern, Treffer mit den Schnittstellen der Bereiche verglichen; Rechte der Dokumentation (Mitglied, Gast, „Kein Zugriff“, Unterseiten, Archiv, Papierkorb, Doku.Admin ohne Mitgliedschaft); elf Rollenkombinationen bei eingebundenen Objekten; SQL-, LIKE- und JSONPath-Zeichen, Nullzeichen, lange Eingaben; XSS (Code, Schnittstelle und CSP); Anmeldung. **Nicht geprüft:** XSS im Browser, Screenreader.

## Nachprüfung vom 27.12.2026 (0.366.0: Rechtestufen einheitlich benannt)

Geändert: Die Stufen in IT-Monitoring und NetBird heißen „Nutzen“ und „Verwalten“ statt „Je Bereich“ und „System-Admin“. Verwaltung › Berechtigungen nennt an der Stufe, wenn sie nur für einen Teil gilt, und fragt vor dem Verlassen mit ungespeicherten Änderungen nach. Keine Migration, keine neue Rolle, keine neuen Daten über Personen. Berührte sicherheitskritische Pfade: `core/permissions.py` (nur Namen und Beschreibung), `core/roles.py` (nur Kommentare), `monitoring/zabbix/areas.py`, `monitoring/zabbix/areas_api.py`, `monitoring/netbird/areas.py`, `monitoring/netbird/areas_api.py` (nur Texte und Kommentare). Geprüft von einem unabhängigen Prüfer mit echten Anfragen gegen eine eigene laufende Testinstanz.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P436 | Der neue Hinweis „Sieht nur freigegebene Bereiche“ galt auch, solange es keine Bereiche gibt und die Stufe alles zeigt (V8.1). | niedrig | ✅ vor dem Merge behoben: Zusatz „sobald es Bereiche gibt“; Test in `permissionPreview.test.ts` |
| P437 | Die neue Ablehnung bei Export und Abruf in NetBird nannte nur die Admin-Gruppe, nicht die nötige Sicht auf alle Peers. | niedrig | ✅ vor dem Merge behoben: Text nennt beides |
| P438 | Das Handbuch nannte ungenau, wer in NetBird Server-Komponenten und Setup-Keys sieht und wer Hinweise bekommt. | niedrig | ✅ behoben: Handbuch und Spezifikation beschreiben das Verhalten des Servers |

**Ohne Fund geprüft:** gleiche Rollen und Reihenfolge aller Stufen vor und nach der Änderung, jede einzeln gesetzt (`test_level_names_are_uniform`); Rechteverwaltung ohne Anmeldung 401, ohne Admin-Gruppe und mit fremder Herkunft 403, ungültige Stufen und Bereiche 422; Monitoring- und NetBird-Bereiche je Rolle, fremder Bereich 403 bzw. 404; keine Logik an den Namen der Stufen; kein XSS über Namen von Personen und Profilen; Links zur Freigabe sind feste Pfade. **Nicht geprüft:** Zabbix mit echten Hostdaten, Bestätigen von Änderungen in NetBird.

## Nachprüfung vom 27.12.2026 (0.365.1: Wiederherstellen und Speichern in der Dokumentation)

Geändert: Rechte beim Wiederherstellen aus dem Papierkorb; Prüfung der Änderungen in der Live-Bearbeitung vor dem Übernehmen; neuer Versuch nach einem Fehler beim Speichern. Berührte sicherheitskritische Pfade: `backend/werkbank/modules/doku/collab.py`, neu auf der Liste `backend/werkbank/modules/doku/yupdate.py`, dazu die Liste selbst und die Versionsangaben. Geprüft von einem unabhängigen Prüfer in zwei Runden gegen eine laufende Testinstanz, mit zufällig veränderten und mit 3 739 echten Änderungen aus dem Editor (keine davon fälschlich abgelehnt).

| # | Geprüft | Stand |
|---|---|---|
| P431 | Wiederherstellen erweitert den Zugriff nicht, auch wenn die Seite darüber gelöscht ist (V8.2, V8.3). | ✅ `keep_rights_on_restore`; `test_restore_keeps_rights_of_the_page_above` |
| P432 | Aufbau, Tiefe und Umfang jeder Änderung sind begrenzt, bevor die Bibliothek sie liest (V2.2, V15.2). | ✅ `check_update`, `TYPES_MAX`; `test_update_check_refuses`, `test_deep_documents_can_be_deleted`, `test_live_page_survives_too_many_blocks` |
| P433 | Nicht erlaubter Inhalt hält das Speichern nicht auf: Die Seite lädt den letzten geprüften Stand (V2.2, V16.5). | ✅ `test_live_page_recovers_from_deep_nesting`, `test_live_page_recovers_when_the_database_refuses`, `test_content_refuses_null_characters` |
| P434 | Längenangaben und Einträge zur Anwesenheit sind begrenzt (V2.2, V15.2). | ✅ `test_live_page_refuses_endless_lengths`, `test_awareness_is_limited` |
| P435 | Nach einem Fehler beim Speichern bleiben die Änderungen offen (V16.5). | ✅ `test_live_page_saves_again_after_a_failure` |

Nicht geprüft: Safari, Firefox, Dauerlast mit sehr vielen großen Seiten gleichzeitig.

## Nachprüfung vom 27.12.2026 (0.365.0: Eintritte mit Software, Ausgabe und Tickets verknüpft)

Geändert: automatisches Abhaken nach Abgleich und Übergabe, `tasks/{id}/assign`, Vorschläge für Konten und aus der Personalliste, Tickets an Eintritten, `GET /api/inventory/ticket-suggestions` auch für `Lizenzen.Verwaltung` (nur Tickets, die die Person sehen darf). Keine neuen Rechte. Berührte sicherheitskritische Pfade: `backend/migrations/versions/0183_eintritte_verknuepft.py`, dazu die Versionsangaben. Geprüft von einem unabhängigen Prüfer mit echten Anfragen gegen eine laufende Testinstanz und eigene Datenbanken; Entra nachgebaut.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P424 | Ein unsichtbares Zeichen im Namen einer Software machte die Vorlage unlesbar: Vorlagen und Anlegen von Eintritten endeten mit 500 (V2.2). | mittel | ✅ vor dem Merge behoben: Der Titel wird bereinigt übernommen; `test_invisible_characters_in_software_names` |
| P425 | Ein Fehler beim Abhaken hätte eine schon gespeicherte Übergabe oder einen Abgleich als Fehler gemeldet; die Übergabe wartete ohne Grenze auf die Sperre (V16.5). | mittel | ✅ vor dem Merge behoben: gekapselt, höchstens 3 Sekunden Wartezeit, je Eintritt einzeln; `test_failure_afterwards_hides_nothing`, `test_short_wait_for_the_queue` |
| P426 | Nach „Falsches Konto“ blieb die falsche Person unbemerkt auf der Nutzerliste (V2.3). | niedrig | ✅ vor dem Merge behoben: Der Verlauf nennt die Software; entfernt wird von Hand, weil die Person dort zu Recht stehen kann; `test_reopened_task_stays_open` |
| P427 | Das automatische Abhaken schloss von Hand wieder geöffnete Aufgaben erneut (V2.3). | niedrig | ✅ vor dem Merge behoben; derselbe Test |
| P428 | Im Protokoll fehlten das automatische Abhaken und das beim Anlegen verknüpfte Ticket (V16.2). | niedrig | ✅ vor dem Merge behoben; `test_automatic_steps_are_in_the_audit_log` |
| P429 | Die Prüfsumme abgelehnter Namen ist nur pseudonym und hatte keine Löschfrist (V14.2). | Info | ✅ vor dem Merge: gelöscht, sobald kein Name ohne Konto an der Stelle steht; in `docs/datenschutz.md` benannt |
| P430 | `Lizenzen.Verwaltung` verknüpft beim Anlegen ein Ticket, kann es danach aber nicht lösen (V8.2). | Info | akzeptiert: `Bestand.Editor` löst es, im Ticket steht nur die Kennung |

**Ohne Fund geprüft:** 8 Rollen gegen rund 17 Endpunkte; Aufgaben fremder Bereiche; `assign` bei Gerätekontingent, Liste mit Gruppe, geleerter Software und ohne Konto; sechs gleichzeitige Anfragen ergeben einen Eintrag; 45 Sekunden Last mit Anlegen, Bestätigen, Lösen und Absagen neben dem Abgleich ohne 500 und ohne Verklemmung; kein Name in Tickets, Glocke und Protokoll; Migration mit Daten hoch und runter; 20.000 Konten; fremder Origin; Adressparameter ohne Weiterleitung. Nicht geprüft: echtes Entra.

## Nachprüfung vom 27.12.2026 (0.364.1: Dateien annehmen und senden)

Geändert: Alle Endpunkte zum Hochladen nutzen einen gemeinsamen Ablauf (`core/uploads.py`): Rechte prüfen, Datei lesen, Sitzung, Rollen und Rechte am Objekt noch einmal prüfen, speichern. Feste Grenzen je Upload für Größe und Dauer, je Person für die Zahl gleichzeitiger Uploads und für alle zusammen für den Speicher (V2.4, V5.2, V15.2). Zählen, Ersetzen und Löschen je Objekt nacheinander (`named_lock`, V15.4). Bilder aus der Datenbank werden stückweise gesendet (`core/blobs.py`). Berührte sicherheitskritische Pfade: `core/deps.py`, `core/security_events.py`, `modules/doku/images_api.py`, dazu die Versionsangaben. Keine Migration, keine neuen Rechte, keine neuen Daten über Personen.

Geprüft von einem unabhängigen Prüfer mit echten Anfragen gegen eine eigene laufende Testinstanz, danach nachgebessert und mit seinen Skripten wiederholt. Tests: `test_uploads_slow.py`, `test_doku_bilder.py`.

Nachgetragen nach dem Ausrollen. Alle Funde waren vor dem Merge von 0.364.1 behoben:

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P465 | Beim Hochladen und Laden von Dateien blieb eine Datenbankverbindung belegt, solange die Übertragung lief. Ein angemeldetes Konto mit wenigen, sehr langsamen Übertragungen konnte so alle Verbindungen belegen und die Werkbank für alle anhalten (V2.4, V15.2). | hoch | ✅ behoben: Die Verbindung geht vor dem Lesen und vor dem Senden zurück (`receive_file`, `DbDep`), feste Höchstdauer je Upload, danach 408; `test_slow_transfers_hold_no_connection`, `test_database_session_ends_before_the_response_is_sent` |
| P466 | Viele große Übertragungen zugleich, hinein wie hinaus, lagen vollständig im Speicher und konnten den Dienst überlasten (V5.2, V15.2). | mittel | ✅ behoben: höchstens drei Uploads je Person und 200 MB für alle zusammen, weitere warten bis zu 60 Sekunden, dann 429; Bilder aus der Datenbank in Stücken von 256 KB; `test_uploads_wait_for_a_free_slot`, `test_large_images_are_sent_in_pieces`. Angriff wiederholt, der Speicher bleibt unter 500 MB |
| P467 | Gleichzeitige Uploads an dasselbe Objekt überschritten die Höchstzahl der Dateien (V2.3, V15.4). | niedrig | ✅ behoben: Zählen und Speichern je Objekt nacheinander (`named_lock`). Angriff wiederholt, die Höchstzahl gilt genau |
| P468 | Gleichzeitiges Ersetzen und gescheiterte Uploads ließen Dateien ohne Eintrag auf dem Datenträger zurück oder endeten mit einem Serverfehler (V15.4, V16.5). | niedrig | ✅ behoben: Ersetzen und Löschen je Objekt nacheinander, nach einem Fehler wird aufgeräumt; `test_parallel_plans_replace_each_other`, `test_parallel_and_failed_uploads_leave_nothing_behind` |
| P469 | Brach der Browser ein Hochladen ab, stand eine lange Fehlermeldung im Protokoll; so ließ es sich füllen (V16.5). | niedrig | ✅ behoben: Abbruch gilt als Fehler der Anfrage (400). Angriff wiederholt, kein Eintrag mehr |

**Ohne Fund geprüft:** 13 Datei-Endpunkte je Rolle, ohne Anmeldung, mit fremder Herkunft und an fremden Objekten; Abmelden, Rollenentzug und Löschen des Objekts während des Hochladens; falsche, fehlende und zu große Längenangaben, kaputtes Chunked-Encoding; Typ am Inhalt; Fehler ohne Interna. **Nicht geprüft:** Live-Bearbeitung der Doku nur im Code gelesen, Verhalten des Reverse Proxy, Inhalt der Excel- und CSV-Dateien nur an den Grenzen.

## Nachprüfung vom 27.12.2026 (0.364.0: Seiten ordnen in der Dokumentation)

Geändert: Seiten lassen sich im Seitenbaum ziehen; vor dem Verschieben nennt `GET /api/doku/pages/{id}/move` die Personen, deren Recht sich ändert, und `POST` verlangt dafür eine Auswahl. Keine Migration, keine neue Rolle, keine neuen Daten über Personen. Berührter sicherheitskritischer Pfad: `backend/werkbank/modules/doku/access.py` (Seiten ohne Inhalt laden, feste Reihenfolge), dazu die Versionsangaben. Die Entscheidung über die Rechte steht in `modules/doku/moving.py`. Geprüft von einem unabhängigen Prüfer mit Anfragen gegen eine eigene Testinstanz und im Browser.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P418 | Änderten sich die Rechte zwischen Rückfrage und Verschieben (oder vor „Rückgängig“), bekamen Personen Zugriff, die nicht in der Rückfrage standen (V2.3, V8.3). | mittel | ✅ vor dem Merge behoben: Prüfsumme der bestätigten Änderungen, sonst 409; `test_move_applies_only_confirmed_changes` |
| P419 | Scheiterte das Neuladen nach dem Verschieben, verschwand der Editor oder ein getippter Titel (V2.3). Beim Titel galt das schon vorher, wenn jemand anderes die Rechte änderte. | mittel | ✅ vor dem Merge behoben; Test in `doku.test.tsx` |
| P420 | Server und Browser sortierten bei gleicher Position verschieden; solche Seiten ließen sich nicht verschieben (V2.3). | niedrig | ✅ vor dem Merge behoben; `test_order_is_the_same_everywhere_on_a_tie` |
| P421 | Das Verschieben konnte sich mit dem automatischen Ablegen von Versionen verklemmen und endete als 500 (V15.4). | niedrig | ✅ vor dem Merge behoben: feste Reihenfolge der Sperren; `test_move_does_not_block_other_changes` |
| P422 | Bei vielen Seiten dauerte das Verschieben Sekunden, weil jede Rechteprüfung alle Inhalte lud (V15.2). | niedrig | ✅ vor dem Merge behoben: Inhalt nur, wo er gebraucht wird |
| P423 | Der Dialog zeigte einen falschen bisherigen Platz; nach Esc und nach „Rückgängig“ gingen ein Klick bzw. der Fokus verloren. | niedrig | ✅ vor dem Merge behoben |

**Ohne Fund geprüft:** Vorschau und Verschieben je Rolle, als Gast, als Doku-Verwaltung ohne Mitgliedschaft, bei gesperrten, archivierten, gelöschten und fremden Seiten (gleiche Antworten für verborgene und erfundene Ziele); „Bisherige Rechte behalten“ in 74 zufälligen Fällen mit verschachtelten eigenen Rechten; gleichzeitige Änderungen über 40 Sekunden ohne Kreis und ohne Serverfehler; Titel mit HTML im Zieh-Etikett. Die Korrekturen kamen nach der Prüfung; dafür liefen die genannten Tests, nicht der Prüfer selbst. **Nicht geprüft:** Safari und Firefox, Bildschirmleser.

## Nachprüfung vom 27.12.2026 (0.363.0: Export der Dokumentation)

Neu: Doku-Seiten als PDF und Word (`doku/export_api.py`, `doku/export/`), Paket `typst` für das PDF in einem eigenen Prozess, Fenster „Exportieren“; Mail-HTML aus Seiten (`export/mail.py`), noch ohne Aufrufer. Berührte sicherheitskritische Pfade: `backend/pyproject.toml` und `backend/uv.lock` (neues Paket), `backend/werkbank/main.py` (Router), dazu die Versionsangaben. Geprüft von einem unabhängigen Prüfer mit echten Anfragen gegen eine laufende Testinstanz und mit Messungen von Speicher und Zeit.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P411 | Eine kleine Seite mit verbundenen Tabellenzellen, vielen Inhaltsverzeichnissen oder einer sehr breiten Tabelle belegte beim Export über 1 GB im Webprozess (V15.2). | hoch | ✅ vor dem Merge behoben: Raster vor dem Anlegen geprüft, höchstens 100 Spalten und 100 000 Felder je Datei, ein Inhaltsverzeichnis je Seite; Angriff wiederholt: 422 bzw. unter 140 MB; `test_small_pages_cannot_blow_up`, `test_one_table_of_contents_and_limited_nesting` |
| P412 | Begrenzt war nur der Text, nicht die Zahl der Bausteine; Word und Aufbereitung liefen ohne Warteschlange, ein Abbruch wegen Speicher ergab 500 (V15.2). | mittel | ✅ vor dem Merge behoben: 60 000 Bausteine und Zeilen je Datei, alles nacheinander, Grenze des PDF-Prozesses auf 700 MB gesenkt (gemessen höchstens 460 MB), 422 mit Grund; `test_many_parts_over_all_pages`, `test_abort_for_memory_is_explained` |
| P413 | Eine Person konnte mit einer langen Seite Vorschau und PDF für alle 30 Sekunden belegen, auch wiederholt (V2.4, V15.2). | mittel | ✅ vor dem Merge behoben: Die Vorschau zeichnet nur den Anfang (höchstens 15 Sekunden), andere warten bis zu 30 Sekunden statt abzubrechen, 60 Exporte je Person und Minute. Rest akzeptiert: Eine Seite mit 200 000 Zeichen ohne Leerzeichen braucht etwa 10 Sekunden; `test_preview_of_long_documents_draws_only_the_beginning` |
| P414 | Einzelne Seiten machten das PDF des ganzen Arbeitsbereichs unmöglich: Überschrift im Tabellenkopf über mehrere Blätter, sehr tiefe Verschachtelung, Zahlen als Wahrheitswert, PNG mit gepacktem Farbprofil (V2.2, V5.2). | niedrig | ✅ vor dem Merge behoben: keine Sprungziele in Tabellenköpfen, ab Tiefe 12 nur Text, Zahlen umgewandelt, PNG nur mit den nötigen Teilen; Angriffe wiederholt, alle 200; `test_heading_in_repeated_table_head`, `test_png_loses_profiles_and_texts` |
| P415 | Live-Bausteine wurden ohne Obergrenze und auch bei gleichen Angaben jedes Mal abgefragt (V15.2). | niedrig | ✅ vor dem Merge behoben: gleiche einmal, höchstens 50 je Datei; 3000 Bausteine jetzt 0,2 statt 5,5 Sekunden; `test_live_blocks_are_asked_once_and_limited` |
| P416 | Der Audit-Eintrag nannte nur Startseite, Umfang und Zahl der Seiten (V16.2). | Info | ✅ vor dem Merge ergänzt: Kennungen der enthaltenen Seiten. Die Vorschau zählt wie das Lesen und wird nicht protokolliert |
| P417 | Der PDF-Prozess läuft mit derselben Kennung wie die Werkbank; eine Lücke in Typst könnte Dateien des Containers lesen (V15.2). | Info | akzeptiert: kein Weg dorthin gefunden. Umgebung leer, Inhalt nur als Daten in fester Vorlage, Lesen nur im eigenen Arbeitsordner |

**Ohne Fund geprüft:** alle Rollen, eigene Rechte auch an Unterseiten, Papierkorb, Archiv, gesperrt, ohne Anmeldung; Verweise und Live-Bausteine ohne Recht verraten nichts; CSRF; Typst-Befehle, Pfade, Pakete aus dem Netz im Inhalt; XML, Links und Beziehungen in Word; Mail-HTML; Dateiname; SVG als PNG, beschädigte Bilder, Bildbomben; Datenbankverbindungen beim Zeichnen; Reste in `/tmp` nach Abbruch; `no-store` und Service Worker. **Nicht geprüft:** Verhalten im Container mit 1 GB (nur Messwerte), echtes Word, Safari, Firefox, Live-Bausteine mit Rechten nur für Software. Die Korrekturen sind mit den Skripten des Prüfers wiederholt.

## Nachprüfung vom 27.12.2026 (0.362.0: Bilder in der Dokumentation)

Neu: Bilder zu einer Doku-Seite hochladen, ansehen und auf eine andere Seite übernehmen (`doku/images_api.py`, `image_store.py`), Knoten `image` im Inhalt, tägliches Aufräumen, Tabelle `doku_images`. Berührte sicherheitskritische Pfade: `backend/migrations/` (0182), `backend/werkbank/main.py` (Router), dazu die Versionsangaben. Geprüft von einem unabhängigen Prüfer mit echten Anfragen, über WebSocket und im Browser gegen eine eigene laufende Testinstanz.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P395 | Sehr langsames Hochladen oder Herunterladen von Bildern hielt je eine Datenbankverbindung; 16 davon hielten die ganze Anwendung auf (V2.4, V15.2). | hoch | ✅ vor dem Merge behoben: Verbindung vor dem Lesen und vor dem Senden zurückgegeben, Hochladen höchstens 60 Sekunden (408); Angriff wiederholt, ohne Wirkung; `test_slow_transfers_block_nobody` |
| P396 | Verlor jemand während des Hochladens das Recht an der Seite, wurde das Bild noch angenommen (V8.3). | niedrig | ✅ vor dem Merge behoben: Sitzung, Rechte und Sperre nach dem Lesen neu geprüft; Angriff wiederholt, 404; `test_upload_holds_no_connection_and_checks_rights_again` |
| P397 | Stand die Kennung eines fremden Bilds auf einer gemeinsamen Seite, legte Ausschneiden und Einfügen durch eine Person mit mehr Rechten dort eine Kopie an (V8.2). Die Kennung ist zufällig und müsste bekannt sein. | niedrig | ✅ vor dem Merge behoben: übernommen wird nur, was zu der Seite gehört, auf der es kopiert wurde; `test_copy_needs_read_right_on_the_source` |
| P398 | Das Aufräumen scheiterte ab 65 536 löschbaren Bildern und hielt dann auch Papierkorb und Versionen auf (V2.4). | niedrig | ✅ vor dem Merge behoben: je Seite eine Transaktion, Papierkorb und Versionen vorher abgeschlossen |
| P399 | Speicherte jemand die Seite genau während des Aufräumens, konnte ein wieder gezeigtes Bild gelöscht werden (V15.4). | niedrig | ✅ vor dem Merge behoben: Seite beim Prüfen und Löschen gesperrt; `test_cleanup_skips_a_page_somebody_is_saving` |
| P400 | Beschädigte Bilder mit gültigem Kopf werden angenommen, Zusatzangaben entfernt nur der Browser (V5.2). | Info | Bewusst so wie bei den Fotos der Racks (P325): nur an der Oberfläche vorbei; ausgeliefert mit festem Bildtyp, `nosniff` und Sandbox |
| P401 | Halbe Zeichen im Text einer Seite ergaben einen Serverfehler (V2.2, V16.5). | niedrig | ✅ vor dem Merge behoben: 422; `test_content_image_rejects_addresses_and_drops_foreign_attributes` |

**Ohne Fund geprüft:** alle Rollen, eigene Rechte, Papierkorb, gesperrt, Archiv, ohne Anmeldung; Bild über eine andere lesbare Seite (404); CSRF auch beim Übernehmen, WebSocket mit fremder Herkunft; SVG, GIF, HTML, falsche Typangabe, Maße und Größe auch ohne Längenangabe; Grenzen je Seite bei gleichzeitigen Uploads; Schadcode in Beschreibung, Unterschrift und eingefügtem HTML; Live-Bearbeitung mit fremden Eigenschaften; Header, Service Worker ohne Bilder; Bilder in Tabellen, Versionen und Papierkorb bleiben beim Aufräumen; Migration vor und zurück. **Nicht geprüft:** Safari, Firefox, echte Handys, Verhalten des Reverse Proxy. Die Korrekturen zu P395, P396 und P401 sind mit den Skripten des Prüfers wiederholt, die übrigen mit eigenen Tests geprüft. Nach der Prüfung kam die Breite in Prozent (`percent`, ganze Zahl von 10 bis 100) dazu, mit eigenem Test für fremde Werte.

## Nachprüfung vom 27.12.2026 (0.361.1: Verschieben und Rechte in der Dokumentation)

Geändert: Gelten für eine verschobene Seite andere Rechte, trennt der Server die offenen Seiten; Änderungen am Seitenbaum und an Rechten laufen je Arbeitsbereich nacheinander. Berührte sicherheitskritische Pfade: `backend/werkbank/modules/doku/access.py`, `backend/werkbank/modules/doku/collab.py`, dazu die Versionsangaben. Geprüft von einem unabhängigen Prüfer in zwei Runden mit echten Anfragen und echten Live-Verbindungen gegen eine eigene laufende Testinstanz.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| E22 | Wer durch das Verschieben den Zugriff verlor und die Seite offen hatte, blieb verbunden (V8.3). | mittel | ✅ behoben: `reset_pages` nach dem Verschieben; `test_move_applies_rights_to_open_pages` |
| P402 | Zwei gleichzeitige Verschiebungen konnten Seiten im Kreis aufhängen; sie verloren geerbte Rechte, weiteres Verschieben oder Löschen endete nie (V2.3, V15.4). | hoch | ✅ behoben: `lock_space`, `subtree` endet auch bei älteren Kreisen; `test_moves_at_the_same_time_make_no_circle`, `test_older_damage_in_the_tree` |
| P403 | Bei zwei gleichzeitigen Verschiebungen blieb eine Live-Verbindung ohne Recht offen (V8.3, V15.4). | hoch | ✅ behoben; `test_moves_at_the_same_time_reach_open_pages` |
| P404 | Wer genau während der Änderung beitrat, behielt die alten Rechte (V8.3). | mittel | ✅ behoben: zweite Prüfung nach dem Beitritt, vorher kein Inhalt; `test_joining_during_a_move_checks_rights_again` |
| P405 | Verschieben unter eine Seite, die gerade gelöscht wird: Die Seite wäre beim endgültigen Löschen mit weg gewesen (V2.3). | mittel | ✅ behoben: Sperre und `rescue_pages`; `test_move_while_the_target_is_deleted`, `test_older_damage_in_the_tree` |
| P406 | Browser, die nichts mehr abnehmen, verzögerten das Trennen anderer Seiten um je 10 Sekunden (V15.2). | mittel | ✅ behoben: gleichzeitig, höchstens 2 Sekunden je Verbindung |
| P407 | Der Weg zur Seite und die Rückverweise nannten Titel übergeordneter Seiten ohne Zugriff (V8.2). | mittel | ✅ behoben: endet wie im Seitenbaum; `test_move_applies_rights_to_open_pages` |
| P408 | Der Audit-Eintrag nannte nur die neue Quelle der Rechte (V16.2). | niedrig | ✅ behoben: vorherige und neue |
| P409 | Fiel das eigene Recht während des Wartens auf die Sperre weg, zählte noch das alte (V8.3). | mittel | ✅ behoben: `lock_space` lädt die Rechte neu; `test_waiting_changes_use_current_rights` |
| P410 | Trat jemand während des Trennens wieder bei, konnten die letzten Eingaben verloren gehen (V2.3). | mittel | ✅ behoben: Beitritt wartet auf das Speichern; `test_joining_while_the_page_is_saved` |

**Ohne Fund geprüft:** Verschieben je Rolle, als Gast, bei gesperrten, archivierten, fremden und gelöschten Seiten, in einen anderen Arbeitsbereich und unter sich selbst; ungültige Kennungen, ohne Anmeldung 401, fremde Origin 403; Eingaben kurz vor dem Trennen; Mischlast mit 24 gleichzeitigen Threads und Live-Verbindungen ohne Verklemmung und ohne Serverfehler. Die Korrekturen zu P409 und P410 kamen nach der zweiten Runde; dafür liefen die Skripte des Prüfers und eigene Tests, nicht der Prüfer selbst. **Nicht geprüft:** Rückverweise per Anfrage (nur gelesen), Reverse Proxy, sehr große Seitenbäume.

## Nachprüfung vom 27.12.2026 (0.361.0: Eintritte mit Aufgaben und Vorlagen)

Geändert: neue Endpunkte unter `/api/inventory/entries` und `/api/inventory/entry-templates`, vier Tabellen (Migration 0181), Aufgaben, Glocke und Löschung nach 12 Monaten. Keine neuen Rechte. Berührte sicherheitskritische Pfade: `backend/migrations/versions/0181_eintritte.py`, `backend/werkbank/main.py` (Router angemeldet), dazu die Versionsangaben. Geprüft von einem unabhängigen Prüfer mit echten Anfragen gegen eine eigene laufende Testinstanz; Entra nachgebaut.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P386 | Nach „Falsches Konto“ blieben Lizenz, Zugänge und Geräte als erledigt stehen. Mit dem richtigen Konto schloss sich der Eintritt sofort, ohne dass die Person etwas davon hatte (V2.3). | mittel | ✅ vor dem Merge behoben: Alles, was das Konto braucht, ist wieder offen; `test_wrong_account_reopens_its_tasks` |
| P387 | Wurde die Abteilung im selben Moment gelöscht, endete das Anlegen mit neuer Stelle als 500, ohne halbe Daten (V15.4, V16.5). | niedrig | ✅ vor dem Merge behoben: dieselbe Sperre wie beim Anlegen einer Stelle |
| P388 | Reine Software-Rollen sahen Nummer, Bezeichnung und Abteilung der Stelle, die ihnen sonst verschlossen sind (V8.2). | niedrig | ✅ vor dem Merge behoben, auch im Verlauf und Export; `test_software_roles_do_not_see_the_position` |
| P389 | Unsichtbare Zeichen in Namen, Aufgaben und Vorlagen umgingen „nicht leer“ und die Nachfrage bei doppelten Namen (V2.2). | niedrig | ✅ vor dem Merge behoben (422); `test_invisible_characters_are_refused` |
| P390 | Lag der erste Tag mehr als 31 Tage zurück, ließ sich ein offener Eintritt nicht mehr ändern (V2.3). | niedrig | ✅ vor dem Merge behoben: geprüft wird nur ein geänderter Tag; `test_late_entry_can_still_change` |
| P391 | Über Wiederöffnen oder Zusammenführen konnten zwei offene Eintritte an einer Stelle hängen, dasselbe Konto auch in zwei Eintritten (V2.3). | niedrig | ✅ vor dem Merge behoben (409); `test_one_open_entry_per_position_and_account` |
| P392 | „Falsches Konto“ ging auch bei offener Ausgabe, sie lief dann auf die falsche Person weiter (V2.3). | Info | ✅ vor dem Merge behoben (409); `test_undo_waits_for_the_open_issue` |
| P393 | Löscht der Worker einen alten Eintritt, während jemand ihn öffnet, kam 500 (V15.4). | Info | ✅ vor dem Merge behoben: gleiche Sperre |
| P394 | Verlässt die Person die Stelle bei offenem Eintritt, bleibt die Stelle bis zum Absagen vergeben; die Führungskraft wird nicht in Entra nachgeschlagen; beim Umbenennen fragt niemand nach gleichen Namen (V2.3). | Info | akzeptiert: nur Rollen, die Eintritte pflegen, sichtbar im Eintritt, kein Zugriff daran geknüpft |

**Ohne Fund geprüft:** 21 Anfragen mit 8 Rollen und ohne Anmeldung; Aufgaben fremder Bereiche; CSRF; Längen, Datumsgrenzen und zu große Nummern ohne 500; deaktivierte, unbekannte und anderswo eingetragene Konten; gleichzeitiges Anlegen, Bestätigen, Absagen, Lösen und Löschen von Stellen und Vorlagen ohne Mischstand und ohne Verklemmung; Formeln im Excel-Export; keine Namen in Glocke, Protokoll und Server-Log; Löschung nach 12 Monaten; Migration hoch und runter; 2000 Eintritte unter 1 s. **Nicht geprüft:** echtes Microsoft Graph, ein echter Austritt bei offenem Eintritt, Rate-Limits. Die Korrekturen sind mit eigenen Tests geprüft (P387 und P393 ohne eigenen Test für die Gleichzeitigkeit), nicht noch einmal vom Prüfer.

## Nachprüfung vom 27.12.2026 (0.360.1: Tickets nur mit Stufe)

Geändert: Die Rolle im Ticket-Bereich zählt nur zusammen mit einer Stufe für Tickets aus Verwaltung › Berechtigungen (E6). Berührte sicherheitskritische Pfade: `backend/werkbank/modules/tickets/access.py`, dazu die Versionsangaben. Geprüft von einem unabhängigen Prüfer mit echten Anfragen gegen eine eigene laufende Testinstanz.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P382 | Eine zuständige Person ohne Stufe bekam weiter Meldungen zu ihren Tickets (nur Nummer und Art) (V8.2). | niedrig | ✅ vor dem Merge behoben, auch für ältere Einträge in der Glocke; `test_locked_assignee_leaves_ticket_to_the_area` |
| P383 | Tickets einer Person ohne Stufe blieben unbemerkt liegen, mit „Bearbeiten“ ließen sie sich nicht übernehmen (V2.3). | mittel | ✅ vor dem Merge behoben: Meldungen an den Bereich, Übernahme möglich; derselbe Test |
| P384 | Die Bereichsverwaltung sieht in den Einstellungen, ob einer Person mit Rolle im Bereich die Stufe fehlt. | Hinweis | akzeptiert: nur „fehlt“ oder „vorhanden“, Vergabe nur mit frischer Anmeldung und im Protokoll |
| P385 | Wer sich noch nie angemeldet hat, fehlt in der Auswahl und bei „reihum“. | Hinweis | akzeptiert: ohne Stufe kein Zugriff; die Einstellungen nennen es |

**Ohne Fund geprüft:** offene Sitzungen nach dem Entzug (Rolle über Person oder Gruppe, Bearbeiten, Bereichsverwaltung, Verwalten): Liste, Suche, Detail, Ändern, Anhänge, Erfolge, Export, Einstellungen, Mehrfachaktion auch im Hintergrund; Rechte selbst zurückgeben; Aufgaben, globale Suche und Verweise der Dokumentation; Zurückgeben der Stufe wirkt sofort; Schreibweise der Objekt-Kennung. **Nicht geprüft:** echte Verbindung zu Entra, tatsächlicher Versand von Mail, Teams und Push. Die Korrekturen sind mit eigenen Tests geprüft, nicht noch einmal vom Prüfer.

## Nachprüfung vom 27.12.2026 (0.360.0: Vorschau der Berechtigungen)

Neu: drei lesende Endpunkte für die Freigaben eines Profils oder einer Person (`core/permission_grants.py`) und die Rollen je Stufe in der Übersicht. Berührte sicherheitskritische Pfade: `backend/werkbank/core/permissions_api.py` (Endpunkte, Grenzen für Nummern von Profilen), `backend/werkbank/core/permissions.py` (nur Texte, keine neue Rolle), dazu die Versionsangaben. Geprüft von einem unabhängigen Prüfer mit echten Anfragen gegen eine eigene laufende Testinstanz.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P378 | Eine Nummer eines Profils über der Grenze der Datenbank ergab einen Serverfehler, auch in älteren Endpunkten für Profile (V2.2, V16.5). | niedrig | ✅ vor dem Merge behoben: 422; `test_grants_of_unknown_subjects` |
| P379 | Waren die Gruppen aus Entra nicht abrufbar, sah das in der Vorschau aus wie „keine Rolle“ (V16.5). Der Zugriff selbst bleibt dabei gesperrt. | niedrig | ✅ vor dem Merge behoben: eigener Hinweis; `test_grants_name_unavailable_groups` |
| P380 | Mit der Freigabe „Nur Berichte“ in Zabbix zeigt das Menü Seiten, die der Server ablehnt; das gilt genauso für das echte Menü. | Hinweis | ✅ Die Vorschau nennt es |
| P381 | Die Vorschau einer Person kann den Zwischenspeicher ihrer Gruppen auffrischen, mit einer Abfrage in Entra. | Hinweis | akzeptiert: derselbe Zwischenspeicher wie im Ticketmodul, nur Admins kurz nach einer Anmeldung, durch das Ratelimit begrenzt |

**Ohne Fund geprüft:** ohne Anmeldung 401, alle übrigen Rollen 403, Admin mit alter Anmeldung 403; ungewöhnliche Kennungen und Pfade; andere Methoden 405; `no-store` und übrige Header; HTML in Namen nur als Text; keine Namen von Projekten und Arbeitsbereichen; Freigaben aus Zabbix, NetBird und Netz stimmen mit dem überein, was der Server zulässt; Menü der Vorschau gegen das echte Menü mit zufälligen Stufen; 60 Anfragen, davon 20 gleichzeitig. **Nicht geprüft:** echte Verbindung zu Entra, Freigaben für Netze über ein Profil durch den Prüfer (eigener Test vorhanden), Tablet und Handy durch den Prüfer. Die Korrekturen sind mit eigenen Tests geprüft, nicht noch einmal vom Prüfer.

## Nachprüfung vom 27.12.2026 (0.356.0: FortiGate-Regelwerk)

Neu: Regelwerk im FortiGate-Monitoring (`fortigate/rulecheck.py`, `rulestate.py`, `rules_api.py`) und die Vorgaben in der Verwaltung (`rulebook.py`, `rules_admin.py`), Tabelle `mon_fg_rule_states` (Migration 0180). Die Werkbank liest nur und ändert nichts an den Firewalls. Berührte sicherheitskritische Pfade: `backend/migrations/` (0180), `backend/werkbank/main.py` (Router, Aufgaben der Startseite), `backend/werkbank/core/permissions.py` (Beschreibung der Rechte, keine neue Rolle), dazu die Versionsangaben. Geprüft von einem unabhängigen Prüfer mit echten Anfragen gegen eine eigene laufende Testinstanz.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P370 | Ein Kommentar an einer Policy mit einem „i“ ohne Punkt im Feldnamen brach die ganze Prüfung und das Speichern des Abrufs ab (V16.5). | mittel | ✅ vor dem Merge behoben: Felder über ihre Nummer statt über den Text; ein Fehler im Regelwerk hält den Abruf nicht mehr auf; `test_comment_fields_with_turkish_i`, `test_failing_rulebook_does_not_stop_collecting` |
| P371 | „Bewusst so lassen“ galt für den Stand beim Speichern. Änderte sich die Policy nach dem Laden der Seite, war eine ungesehene Fassung freigestellt (V2.3). | mittel | ✅ vor dem Merge behoben: Die Anfrage nennt die gesehene Fassung, sonst 409 bzw. übersprungen; `test_keep_only_for_the_version_seen` |
| P372 | Steuer- und Formatzeichen aus einem Kommentar kamen in die Befehle zum Kopieren. In einer Konsole eingefügt, hätten sie die Anführungszeichen aufheben können (V1.2). | mittel | ✅ vor dem Merge behoben: Mit solchen Zeichen gibt es für diesen Wert keinen Vorschlag; `test_suggestion_never_contains_hidden_characters` |
| P373 | Ein Nullzeichen im Grund ergab einen Serverfehler; ein Grund aus unsichtbaren Zeichen galt als ausgefüllt, ebenso in Namen der Vorgaben (V2.2). | niedrig | ✅ vor dem Merge behoben: 422; `test_reason_needs_visible_text`, `test_names_reject_hidden_characters` |
| P374 | Das Audit nannte bei Mehrfachaktionen nur die Anzahl und bei geänderten Vorgaben nicht, was sich geändert hat (V16.2). | niedrig | ✅ vor dem Merge behoben: Policies (höchstens 500), Dauer und Regeln bzw. geänderte Abschnitte, Vorlagen und Gruppen; `test_bulk_and_export`, `test_admin_rulebook` |
| P375 | Speicherten zwei Admins die Vorgaben kurz nacheinander, ging die erste Änderung ohne Hinweis verloren (V2.3). | niedrig | ✅ vor dem Merge behoben: 409, wenn der geladene Stand nicht mehr gilt; `test_admin_rulebook` |
| P376 | Eine Liste mit 5000 Policies rechnet rund 1,6 Sekunden. | Hinweis | akzeptiert: nur mit Recht auf FortiGate, durch das Ratelimit begrenzt |
| P377 | Wer nur `FortiGate.Editor` ohne `FortiGate.Reader` hätte, sähe die Namen der auswählbaren Personen. | Hinweis | akzeptiert: Die Stufe „Bearbeiten“ vergibt immer beide Rollen |

**Ohne Fund geprüft:** Lesen nur mit `FortiGate.Reader`, Ändern nur mit `FortiGate.Editor`, Vorgaben nur `Werkbank.Admin` kurz nach einer Anmeldung; fremde oder fehlende Origin 403; zuständig wird nur, wer FortiGate sehen darf; unbekannte Geräte, Vorlagen und Felder; Laufzeit der Suchmuster; Formeln im Excel-Export; gleichzeitige Entscheidungen; Aufgaben und Glocke nur mit Recht; Migration vor, zurück und wieder vor. **Nicht geprüft:** Mehrfachaktion im Hintergrund ab 500 Einträgen mit laufendem Worker, Darstellung im Browser durch den Prüfer (nur im Quelltext), eine echte FortiGate. Die Korrekturen sind mit eigenen Tests geprüft, nicht noch einmal vom Prüfer.

## Nachprüfung vom 26.12.2026 (0.350.0: Ansprechpartner mit Zeiten unter „Erreichbar“)

Geändert: Spalte `budget_contacts.hours` (Migration 0179, freier Text bis 80 Zeichen), Ausgabe im IT-Budget und im Live-Baustein „Ansprechpartner“ der Dokumentation. Mitgeprüft: die Live-Bausteine Gerätekarte, Rackansicht und Netz aus 0.349.0 (`doku/live_racks.py`). Geprüft von einem unabhängigen Prüfer mit echten Anfragen gegen die laufende Testinstanz.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P364 | Zahlenfelder der Live-Bausteine waren nicht einheitlich begrenzt. | niedrig | ✅ behoben: gleiche Grenze für alle Felder (422); Test `test_invalid_input` |

**Ohne Fund geprüft:** Ansprechpartner lesen und ändern nur mit dem Recht im IT-Budget (andere Rollen 403, ohne Anmeldung 401, fremde oder fehlende Origin 403); im Live-Baustein nur mit Rechten auf IT-Bestand oder Software, ohne Notiz, Mobilnummer und Portal-Link; Steuerzeichen, Zeilenumbrüche und zu lange Texte 422; fehlt das Feld in der Anfrage, bleibt die Angabe; Audit nennt nur den Feldnamen; Migration vor, zurück und wieder vor mit vorhandenen Zeilen; Ausgabe nur als Text. Gerätekarte und Rackansicht nur mit `Racks.*`, Netz nur mit `Netz.*`, Verwaltungsadresse nur mit zusätzlichem Netz-Recht, Modell aus dem IT-Bestand nur mit dem Recht dort, Auswahllisten ohne Recht leer. **Nicht geprüft:** Kontaktdaten aus einem echten Entra, gleichzeitige Änderungen am selben Kontakt.

## Nachprüfung vom 26.12.2026 (0.343.1: Anschlüsse der Modelle aus NetBox)

Neu: „Aus NetBox holen“ liest sechs weitere Listen (Vorlagen der Gerätetypen, nur lesend) und ergänzt Modelle ohne Anschlüsse. Berührte sicherheitskritische Pfade: nur Versionsangaben. Geprüft durch einen unabhängigen Prüfer mit echten Anfragen und nachgestellten Antworten von NetBox. Rechte ließen sich nicht umgehen, Vorhandenes nicht überschreiben.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P341 | Hatte eine Liste in NetBox mehr als 20 000 Einträge, brach schon die Prüfung der Leserechte ab, auch für ein einzelnes Gerät (V2.4). | mittel | ✅ vor dem Merge behoben; `test_huge_lists_do_not_block_single_devices` |
| P342 | Mit einem unsichtbaren Zeichen im Gerätenamen kamen die Anschlüsse des Modells zu den eigenen dazu (V2.2). | mittel | ✅ vor dem Merge behoben: derselbe Vergleich wie beim Speichern; `test_ports_of_the_device_or_of_its_model` |
| P343 | Waren die Zeilen der Anschlüsse nicht gewählt, blieb ein neues Gerät ohne Hinweis leer. | mittel | ✅ vor dem Merge behoben: dann gelten die des Modells; derselbe Test |
| P344 | Fiel eine Abfrage der freiwilligen Vorlagen aus, brach das ganze Holen ab; widersprüchliche Vorlagen ergaben einen Serverfehler (V16.5). | niedrig | ✅ vor dem Merge behoben: Hinweis, der Rest kommt; `test_failing_templates_do_not_stop_the_rest` |
| P345 | PoE an jedem zweiten von 96 Anschlüssen war als Text zu lang; eine riesige Zelle in einer CSV rechnete mehrere Sekunden (V2.4). | niedrig | ✅ vor dem Merge behoben: passende Grenzen; `test_poe_at_every_second_port` |
| P346 | Wer nur einen Teil der Anschlusslisten als CSV einliest, bekommt am neuen Gerät nur diese. | niedrig | akzeptiert: Das Handbuch sagt, alle Listen zusammen einzulesen; später nachlesen ergänzt sie |
| P347 | Im Audit-Eintrag „angelegt“ stehen die Anschlüsse des Modells, auch wenn das Gerät eigene bekommt. | Hinweis | akzeptiert: Der Verlauf nennt danach die eigenen |

Ohne Fund geprüft: Holen und Ergänzen je Rolle und Bereich, auch mit selbst gebauten Dateien; vorhandene Anschlüsse, Maße und Kabel bleiben; Vorauswahl; Trennzeichen und HTML in Namen, fehlende Felder, gleiche Gerätetypen; Filter und Felder für NetBox 3.7 bis 4.5 am Quelltext. Die Korrekturen sind mit eigenen Tests geprüft, nicht noch einmal vom Prüfer.

## Nachprüfung vom 26.12.2026 (0.342.0: Switch-Stacks)

Neu: Switches lassen sich zu Stacks verbinden, auf den Seiten, per CSV und beim Holen aus NetBox. Berührte sicherheitskritische Pfade: Migration 0178 und Versionsangaben. Geprüft durch einen unabhängigen Prüfer mit echten Anfragen je Rolle und Bereich. Rechte ließen sich nicht umgehen; alle Funde betreffen Regeln und Daten.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P334 | Hatte jemand anderes inzwischen Name, Nummern oder Master geändert, überschrieb die offene Maske das still; nur geänderte Mitglieder fielen auf (V2.3). | mittel | ✅ vor dem Merge behoben: verglichen wird der ganze Stack, sonst 409; `test_rules` |
| P335 | Hieß ein Stack aus NetBox wie einer in der Werkbank, konnten Geräte an den falschen geraten (V2.2). | mittel | ✅ vor dem Merge behoben: erkannt wird er nur an seinen Geräten; `test_only_what_is_clear` |
| P336 | Standen Geräte eines Stacks aus NetBox hier in mehreren Stacks, gewann beim Holen einzelner Geräte ein beliebiger. | niedrig | ✅ vor dem Merge behoben: ohne Stack, mit Hinweis; `test_fetch_whole_stack` |
| P337 | Eigene Switches ließen sich aus einem gemischten Stack nicht herausnehmen, wenn nur ein fremder blieb oder der eigene der Master war. | niedrig | ✅ vor dem Merge behoben; `test_way_out_of_a_mixed_stack`, `stacks.test.tsx` |
| P338 | Per CSV lassen sich die Nummern zweier Mitglieder nicht tauschen. | niedrig | akzeptiert: Die Zeilen sind Fehler, nichts geht verloren; die Meldung verweist auf die Seite |
| P339 | Beim Löschen mehrerer Geräte fehlte der Stack im Audit-Eintrag, ein Stack ohne Mitglieder verschwand ohne Eintrag (V16.2). | Hinweis | ✅ vor dem Merge behoben: beides steht im Audit-Log, der Stack auch in der Vorschau; `test_bulk_delete_names_the_stack` |
| P340 | „ß“ und „ss“ galten im Import aus NetBox als gleich, auf den Seiten nicht. | Hinweis | ✅ vor dem Merge behoben: überall derselbe Vergleich |

Ohne Fund geprüft: Rechte je Rolle und Bereich für Seiten, Auswahllisten, Import, Löschen und Holen, ohne Anmeldung 401, fremder Origin 403; Adressen nur mit „Netz“; Länge, Steuerzeichen und Grenzen der Eingaben, Formeln in CSV; 40 gleichzeitige Anlagen ergeben keinen doppelten Stack, keine gegenseitige Blockade unter Last; Migration vor und zurück.

## Nachprüfung vom 26.12.2026 (Release-Workflow: Hochladen des Images)

Geändert: `.github/workflows/release.yml` (Reihenfolge Image, Herkunftsnachweis, Release, `latest`; Wiederholung beim Hochladen), neu `.github/scripts/push-image.sh`. Keine Änderung an Rechten, Token oder an der Anwendung. Geprüft durch einen unabhängigen Prüfer, der die Schritte mit nachgestellten Befehlen (docker, gh, git) ausgeführt hat.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P360 | Im ersten Entwurf bewegte sich `latest` vor Herkunftsnachweis und Release und konnte bei Wiederholungen zurückgehen. | mittel | ✅ vor dem Merge behoben: eigener letzter Schritt mit Vergleich der Tags |
| P361 | Ein Fehler der Schnittstelle bei der Frage nach dem Release galt als „fehlt“ und hätte ein veröffentlichtes Image überschrieben. | mittel | ✅ vor dem Merge behoben: nur „nicht gefunden“ zählt, sonst Abbruch; ebenso bei der Frage nach dem Image |
| P362 | Ein liegen gebliebener Entwurf galt als vorhandenes Release. | niedrig | ✅ vor dem Merge behoben: Abbruch mit Hinweis |
| P363 | Von Hand ließ sich der Workflow auf jedem Branch starten (Schreibrechte nötig). | niedrig | ✅ behoben: nur `main` und Tags |

**Ohne Fund geprüft:** keine Ausdrücke in Shell-Blöcken, Version per Muster geprüft, Anmeldung an der Registry über stdin, Trivy vor jedem Hochladen, Rechte unverändert. Die Korrekturen zu P360 bis P363 wurden danach mit denselben nachgestellten Befehlen geprüft, nicht noch einmal vom Prüfer. **Nicht geprüft:** ein echter Lauf; der neue Ablauf läuft erst nach dem Merge.

## Nachprüfung vom 26.12.2026 (0.341.0: Racks und Geräte aus NetBox wiedererkennen)

Neu: Racks und Rack-Geräte merken sich ihre Nummer aus NetBox, Vorhandenes wird in der Vorschau nicht mehr zum Überschreiben vorausgewählt, und `GET /api/austausch` nennt, ob das Recht oder die Verbindung zu NetBox fehlt. Berührte sicherheitskritische Pfade: Migration 0177 und Versionsangaben. Geprüft durch zwei unabhängige Prüfer mit echten Anfragen je Rolle und Bereich.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P326 | Am Hinweis konnten Personen ohne das Recht ablesen, ob eine Verbindung zu NetBox besteht; Adresse und Token nie (V8.2). | niedrig | ✅ vor dem Merge behoben: ohne Recht immer derselbe Hinweis; `test_errors_and_audit` |
| P327 | Der Text nannte Recht oder Freigabe, obwohl oft beides nötig ist, und bei unlesbarem Token „keine Verbindung eingerichtet“. | niedrig | ✅ vor dem Merge behoben |
| P328 | Vor den Nummern umbenannte Racks entstanden noch einmal, ihre Geräte und Adressen waren zum Umziehen vorausgewählt (V2.2). | mittel | ✅ vor dem Merge behoben: Hinweis über Inhalt und Seriennummer; `test_renamed_before_the_numbers` |
| P329 | Brauchte eine Änderung an Vorhandenem ein neues Rack oder Modell, war sie vorausgewählt und überschrieb eigene Angaben. | mittel | ✅ vor dem Merge behoben; `test_new_rack_does_not_carry_changes`, `test_model_keeps_its_size` |
| P330 | Nach der Raumwahl blieb eine Zeile gewählt, die erst dadurch etwas überschrieb. | mittel | ✅ vor dem Merge behoben; `exchange.test.tsx` |
| P331 | Die Suche nach ähnlichen Racks lief je Zeile über alle Racks und hielt den Server bei großen Dateien lange auf (V2.4). | niedrig | ✅ vor dem Merge behoben: ein Verzeichnis je Import |
| P332 | Ein neues Gerät auf dem Platz eines umziehenden scheiterte erst beim Übernehmen; Adressen virtueller Maschinen konnten an ein gleichnamiges Gerät geraten; Netze verloren den Standort, wenn die Racks schon bekannt waren. | niedrig | ✅ vor dem Merge behoben; `test_place_freed_by_a_held_change`, `test_virtual_machine_with_the_name_of_a_device`, `test_site_of_nets_from_known_racks` |
| P333 | Wer Racks pflegt, kann einem eigenen Gerät per Datei eine beliebige noch freie Nummer geben. Späteres Holen hielte das Gerät dann für ein anderes. | Hinweis | akzeptiert: nur Pflegende, im Audit-Log, jede Änderung bleibt eine bewusste Auswahl, der abweichende Name steht in der Vorschau |

Ohne Fund geprüft: Rechte je Rolle und Bereich für Übersicht, Suche, Holen, Vorschau und Übernehmen, ohne Anmeldung 401; fremde Einträge bekommen keine Nummer; vertauschte Namen und Nummern, doppelte Dateien, Teilauswahl; Migration vor und zurück.

## Nachprüfung vom 26.12.2026 (0.340.0: Fotos je Rack-Modell)

Neu: Wer „Racks & Kabel“ verwaltet, lädt je Modell freiwillig ein Foto von vorn und eins von hinten hoch. Berührte sicherheitskritische Pfade: `main.py` (neuer Router), Migration 0176, Versionsangaben. Geprüft durch einen unabhängigen Prüfer mit echten Anfragen je Rolle und im Browser gegen eine Testinstanz mit erfundenen Daten.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P318 | Das Hochladen wartete in der Ereignisschleife auf die Sperre der Racks; solange antwortete der Server niemandem, bei mehreren zugleich bis zu 30 Sekunden (V2.4, V15.2). | hoch | ✅ vor dem Merge behoben: Prüfen und Speichern laufen im Threadpool; `test_waiting_for_the_lock_blocks_nobody` |
| P319 | Wer speicherte, während der Browser das Bild noch verkleinerte, verlor es ohne Hinweis (V2.3). | mittel | ✅ vor dem Merge behoben: Speichern wartet, mit Anzeige; Test in `photos.test.tsx` |
| P320 | Bei zwei schnell nacheinander gewählten Dateien konnte die erste gewinnen (V2.3). | mittel | ✅ vor dem Merge behoben: nur die letzte Wahl gilt; Test |
| P321 | Ein inzwischen von jemand anderem entferntes Foto ließ sich nicht „entfernen“, das Fenster hing fest (V2.3). | niedrig | ✅ vor dem Merge behoben; Test |
| P322 | Nach einem Fehler bei nur einem Foto war nicht zu sehen, was schon gespeichert ist; zu schmale Bilder fielen erst danach auf (V2.2). | niedrig | ✅ vor dem Merge behoben: Fenster wechselt auf „bearbeiten“, Maße prüft auch der Browser; Test |
| P323 | Beim Löschen und Umbenennen eines Modells fehlte der Hinweis, dass Geräte ihre Fotos verlieren. | niedrig | ✅ vor dem Merge behoben |
| P324 | „Foto entfernen“ verlor den Tastaturfokus. | niedrig | ✅ vor dem Merge behoben; Test |
| P325 | Beschädigte Bilder mit gültigem Kopf werden angenommen, und Zusatzangaben entfernt nur der Browser, nicht der Server. | Info | Bewusst so: nur wer verwaltet, und nur an der Oberfläche vorbei; ausgeliefert wird mit `nosniff` und Sandbox. Lässt sich ein Foto nicht zeigen, bleibt im Rack die Zeichnung |

Ohne Fund geprüft: Rechte je Rolle und ohne Anmeldung, CSRF, SVG, HTML und angehängter Code, extreme Maße, Größengrenze auch ohne Längenangabe, langsame Uploads, gleichzeitiges Ersetzen und Löschen, Service Worker ohne Bilder, Listen mit 300 Fotos (Bilddaten werden dort nicht geladen). Nicht geprüft: Safari, Firefox, echte Handys, Screenreader.

## Nachprüfung vom 26.12.2026 (0.339.0: IP-Adressen am Rack-Gerät)

Neu: Interne und öffentliche Adressen gehören auf Wunsch zu einem Rack-Gerät und Anschluss, interne bekommen einen freien Zweck; Import, Export und die Übernahme aus NetBox kennen beides. Berührte sicherheitskritische Pfade: `main.py` (neuer Router), Migration 0175, Versionsangaben. Geprüft durch einen unabhängigen Prüfer mit echten Anfragen in zehn Rollenkombinationen und mit Bereichen gegen eine Testinstanz mit erfundenen Daten und nachgebildeter NetBox.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P310 | „Aus NetBox holen“ gab in der Geräteliste die primären Adressen auch an Personen ohne das Recht „Netz“ (V8.2). | mittel | ✅ vor dem Merge behoben: Spalte bleibt dann leer; `test_addresses_are_optional` |
| P311 | Beim Löschen eines Geräts oder Anschlusses fehlte das Lösen im Verlauf der Adresse, beim Mehrfachlöschen auch im Audit-Log (V16.2). | mittel | ✅ vor dem Merge behoben; `test_history_when_the_device_goes` |
| P312 | Löschen eines öffentlichen Blocks während eines Imports konnte mit einem Serverfehler enden; Daten blieben heil (V16.5). | niedrig | ✅ vor dem Merge behoben: gleiche Reihenfolge der Sperren, eine Verklemmung ergibt 503 |
| P313 | Bekam ein Eintrag eine andere öffentliche Adresse, stand das nicht im Verlauf des Geräts (V16.2). | niedrig | ✅ vor dem Merge behoben; `test_public_address_changes` |
| P314 | Ein Gerät mit Adressen ließ sich zum Patchfeld machen, das keine haben darf (V2.2). | niedrig | ✅ vor dem Merge behoben; `test_no_patch_panel_with_addresses` |
| P315 | Der Verlauf einer Adresse nannte Nummer und Anschluss des Rack-Geräts auch ohne „Racks & Kabel“ (V8.2). | niedrig | ✅ vor dem Merge behoben; `test_history_hides_the_device` |
| P316 | Wer nur einen Bereich pflegt, konnte Netze und Adressen aus NetBox-Dateien nicht einlesen; keine Lücke, die Prüfung war zu streng (V8.1). | niedrig | ✅ behoben; `test_addresses_within_the_own_area` |
| P317 | Wer eine Adresse mit altem Stand speicherte, löste eine zwischenzeitliche Zuordnung (V2.3). | Info | ✅ vor dem Merge behoben: 409 mit Hinweis; `test_nobody_loses_a_link` |

Ohne Fund geprüft: Zuordnen, Lösen, Auswahl, Suche und Exporte je Rolle und Bereich, auch über Import und Mehrfachaktion; Erraten von Nummern, CSRF, HTML, Formeln, Steuer- und Richtungszeichen, extreme Werte, gleichzeitiges Zuordnen und Löschen, veraltete Vorschau, Netze mit 5000 Adressen. Nicht geprüft: eine echte NetBox.

## Nachprüfung vom 26.12.2026 (0.338.0: Aus NetBox holen)

Neu: Racks, Geräte, Anschlüsse und Kabel kommen über die vorhandene Verbindung zu NetBox in dieselbe Vorschau wie Dateien. Berührte sicherheitskritische Pfade: `main.py` (neuer Router), Versionsangaben. Geprüft durch einen unabhängigen Prüfer mit echten Anfragen je Rolle und Bereich gegen eine Testinstanz mit nachgebildeter NetBox und gegen den Quelltext von NetBox 3.7, 4.2 und 4.5.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P304 | Fiel in NetBox nach einer ersten Übernahme ein Anschluss weg, konnte ein neues Kabel am Nachbaranschluss landen (V2.2). | mittel | ✅ behoben: Das Gerät gilt als anders nummeriert, die Zeilen sind Fehler; `test_port_gone_in_netbox_moves_no_cable` |
| P305 | Zwei Racks mit gleichem Namen im selben Raum: Geräte des zweiten kamen in das erste (V2.2). | mittel | ✅ behoben: Racks und Geräte sind Fehler mit Grund; `test_racks_with_the_same_name` |
| P306 | Nach Umzügen in NetBox konnten bei Auswahl nach Rack oder Standort Kabel ohne Hinweis fehlen (V2.2). | mittel | ✅ vor dem Merge behoben: Kabel und Anschlüsse werden über die Geräte gesucht |
| P307 | Bei langsamer NetBox konnte eine Person mit vielen Suchen zugleich andere Seiten aufhalten (V2.4, V15.2). | mittel | ✅ vor dem Merge behoben: höchstens vier Suchen zugleich, je 8 Sekunden; `test_slow_netbox_blocks_nobody` |
| P308 | Eine defekte oder übernommene NetBox konnte mit tröpfelnden, sehr großen oder tief verschachtelten Antworten Zeit und Speicher binden oder Serverfehler ohne Eintrag im Audit-Log auslösen (V15.2, V16.5). | niedrig | ✅ vor dem Merge behoben: Frist für die ganze Antwort, höchstens 50 MB je Seite, Abbruch steht im Audit-Log; `test_answers_of_the_server`, `test_names_arrive_as_they_are` |
| P309 | Gleichnamige Konsolen- und Konsolenserver-Anschlüsse fielen zusammen, Mobilfunk kam als LWL-Anschluss, lange Kommentare hielten Racks auf, „Verbindung prüfen“ verlangte das DNS-Plugin, ein Gerät ohne Namen fragte nach allen (V2.2, V15.2). | niedrig | ✅ behoben; `test_console_and_console_server`, `test_connection_without_the_dns_plugin` |

Ohne Fund geprüft: Rechte je Rolle und Bereich (auch nach Entzug), CSRF, Token und Adresse in Antworten, Protokollen und Audit-Log, Einfluss von Eingaben auf Pfad und Filter, Weiterleitungen, Formeln, HTML, Trenn- und Richtungszeichen in Namen, endlose Seiten und doppelte Kennungen, gleichzeitiges Holen. Nicht geprüft: eine echte NetBox.

## Nachprüfung vom 26.12.2026 (0.337.0: zuständige Abteilung und Racknamen)

Neu: Zuständig für Netze, Racks und Geräte ist eine Abteilung statt einer Stelle; neue Racks bekommen einen Namen vorgeschlagen, das Präfix steht in den Nummernkreisen. Berührte sicherheitskritische Pfade: Migration 0174, Versionsangaben. Geprüft durch einen unabhängigen Prüfer mit echten Anfragen je Rolle und Bereich gegen eine Testinstanz mit erfundenen Daten.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P300 | Eine vor dem Update geöffnete Seite hätte beim Speichern die zuständige Abteilung ohne Meldung herausgenommen (V2.2). | niedrig | ✅ vor dem Merge behoben: solche Anfragen lehnt der Server mit Hinweis ab, die Mehrfachaktion hat einen neuen Namen; `test_department_is_responsible` |
| P301 | Gleichzeitiges Ändern von Abteilungen, Stellen und Nummernkreisen und Namen mit „ß“ konnten mit Serverfehler enden; Daten blieben heil (V2.3, V16.5). | niedrig | ✅ behoben: Zeilen werden festgehalten, Namen vergleicht die Datenbank; `test_department_is_responsible` |
| P302 | Endet ein Präfix für Racks mit einer Ziffer, war die nächste Nummer nicht eindeutig (V2.2). | Info | ✅ vor dem Merge behoben: solche Präfixe werden abgelehnt; `test_suggested_rack_names` |
| P303 | Wer den IT-Bestand liest, sieht in den Nummernkreisen die nächste Racknummer, auch ohne das Recht „Racks & Kabel“. | Info | so belassen: nur eine Zahl, keine Racks |

Ohne Fund geprüft: Die Abteilung gibt keine Rechte; Pflege fremder Bereiche einzeln und mehrfach, Namen von Personen ohne Konto an älteren Einträgen, CSRF, HTML in Namen von Abteilungen, Platzhalter im Präfix, Formeln im Excel-Export, Löschen von Abteilungen und Stellen während einer Zuweisung, Übernahme der Daten in der Migration.

## Nachprüfung vom 26.12.2026 (0.336.0: CSV-Dateien aus NetBox)

Neu: Der Import nimmt CSV-Dateien aus NetBox an, übersetzt sie in die eigenen Listen und lässt Orte den Technikräumen zuordnen. Berührte sicherheitskritische Pfade: nur Versionsangaben. Geprüft durch einen unabhängigen Prüfer mit echten Anfragen je Rolle und Bereich und im Browser gegen eine Testinstanz mit erfundenen Daten.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P292 | Lange Leerraumfolgen in Namen und viele Kabel am selben Rückanschluss machten aus kleinen Dateien sehr viel Rechenarbeit; die Leserolle reichte (V1.3, V15.2). | hoch | ✅ vor dem Merge behoben: lineares Zerlegen, ein Kabel je Rückanschluss, Grenzen für Zuordnungen, Orte und Zeilen nach dem Übersetzen; übersetzt wird nur, was die Person pflegen darf; `test_hostile_files` |
| P293 | Kabel und Beschriftungen konnten ohne Hinweis am falschen Anschluss landen: Kabel ohne Anschlusslisten, nur ein Teil der Anschlüsse, gleiche Namen in zwei Listen, gleiche Gerätenamen (V2.2, V2.3). | mittel | ✅ vor dem Merge behoben: nur eindeutige Zuordnung, sonst Fehler mit Grund; `test_ports_never_guessed` |
| P294 | Fehlende Spalten leerten vorhandene Werte, z. B. Platz, Seriennummer und Notiz (in der Vorschau sichtbar, aber vorausgewählt; V2.2). | mittel | ✅ vor dem Merge behoben: Leeres aus NetBox lässt Werte stehen; `test_empty_changes_nothing` |
| P295 | Zahlen mit Tausenden Ziffern führten zu Serverfehlern (V2.2, V16.5). | mittel | ✅ vor dem Merge behoben; `test_hostile_files` |
| P296 | Geräte und Racks bzw. Netze und Orte wurden in quadratischer Laufzeit abgeglichen (V15.2). | mittel | ✅ vor dem Merge behoben: Nachschlagen statt Durchsuchen |
| P297 | Gehörten mehrere Dateien zu einer Liste, zählte das Audit-Log nur die letzte (V16.2). | mittel | ✅ behoben; `test_audit_counts_all_files` |
| P298 | Der Fingerabdruck einer Zeile nannte nicht, welcher Eintrag gemeint ist; mit anderer Raumwahl traf er ein anderes Rack (nur mit eigenen Anfragen, innerhalb der eigenen Rechte; V2.3). | niedrig | ✅ behoben; `test_digest_names_the_entry` |
| P299 | Richtungszeichen kamen als HTML-Zeichen durch die Bereinigung; ohne Recht auf Racks ließ sich ausprobieren, ob es ein Modell gibt; mehr als 1000 Orte ohne verständliche Meldung (V1.1, V8.2, V2.2). | niedrig | ✅ vor dem Merge behoben; `test_hostile_files`, `test_rooms_only_with_the_right` |

Ohne Fund geprüft: Räume und Orte je Rolle, fremde und erfundene Raumnummern, Schreiben in fremde Bereiche, HTML in Namen und Orten, Formeln in der Fehlerdatei, Validierung der Raumwahl.

## Nachprüfung vom 26.12.2026 (0.335.0: Import und Export als CSV)

Neu: Export und Import von zwölf Listen aus Netz und Racks als CSV oder ZIP mit Vorschau. Berührte sicherheitskritische Pfade: `main.py` (neuer Router), Versionsangaben. Geprüft durch einen unabhängigen Prüfer mit echten Anfragen je Rolle und Bereich gegen eine Testinstanz mit erfundenen Daten.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P290 | Eine sehr große Vorschau hielt die Sperren von Netz oder Racks bis zu 90 Sekunden; andere bekamen so lange „Gerade wird dort viel geändert“. Das ging mit der Freigabe für nur einen Bereich und stand nicht im Audit-Log (V2.4, V16.2). Auch DNS-Dateien sperrten die Netze. | mittel | ✅ vor dem Merge eingegrenzt: höchstens 45 Sekunden, DNS sperrt die Netze nicht mehr, Warten auf Zeilen begrenzt, jede Vorschau mit Person und Dauer im Audit-Log (`austausch.geprueft`); `test_dns_does_not_wait_for_nets`. Rest bewusst: Ohne Sperre würde die Vorschau nicht zeigen, was das Übernehmen ergibt; betroffen ist nur das Speichern, und es geht nur mit Pflegerecht |
| P291 | Die Vorschau verbraucht Nummern für neue Einträge, auch wenn nichts bleibt. | Info | so belassen: Lücken in Nummern sind ohne Folge |

Ohne Fund geprüft: Rechte je Rolle und Bereich (fremde Einträge ändern, Bereich wechseln, Umweg über Kennungen oder erfundene Fingerabdrücke), Vorschau ändert keine Daten, Übernehmen schreibt genau das Gezeigte, Formeln in Export und Fehlerdatei, Kopfzeilen der Downloads, Darstellung von Datei- und Zellinhalten, ZIP-Bomben und kaputte Archive, Kodierungen, Steuer- und Richtungszeichen, Größengrenzen, mehrere Importe zugleich.

## Nachprüfung vom 26.12.2026 (0.334.0: PoE an Rack-Anschlüssen)

Neu: Angaben zu PoE je Anschluss und im Modell, Hinweis am Weg und beim Verbinden, zwei Spalten im Export. Berührte sicherheitskritische Pfade: Migration 0173, Versionsangaben. Geprüft durch einen unabhängigen Prüfer mit echten Anfragen und im Browser gegen eine Testinstanz mit erfundenen Daten.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P284 | Eine erlaubte, sehr kleinteilige Nummernliste wurde beim Speichern länger als die Grenze: Anlegen endete mit Serverfehler (nichts gespeichert), am Gerät ließ sich die Maske danach nicht mehr speichern (V16.5). | mittel | ✅ vor dem Merge behoben: Grenze über der längsten gespeicherten Form; `test_devices_and_ports` |
| P285 | „Gerät dahinter braucht PoE“ zählte nur, wenn das Patchfeld das Ende des Wegs war; sonst fehlte der Hinweis. | niedrig | ✅ vor dem Merge behoben: Angaben an Patchfeldern unterwegs zählen; `test_hint_on_the_way` |
| P286 | Bei sehr vielen Anschlussgruppen stand eine Änderung an PoE im gekürzten Verlauf nicht lesbar (V16.2); das Audit-Log war vollständig. | niedrig | ✅ vor dem Merge behoben: eigene Zeile „PoE an …“ je Gruppe |
| P287 | Ein Modell, das zusammen mit einem Gerät angelegt wird, stand im Audit-Log ohne Größe und Anschlüsse. | Info | ✅ vor dem Merge behoben |
| P288 | Nummern in anderen Schriftsystemen wurden angenommen; der Hinweis verglich einen Anschluss auch mit sich selbst. | Info | ✅ vor dem Merge behoben |
| P289 | Eigene Anschlussarten mit ähnlicher Schreibweise wie „LWL“ dürfen PoE tragen; ein Standard ohne „liefert“ oder „braucht“ wird still verworfen. | Info | so belassen, betrifft nur die eigenen Angaben |

**Ohne Fund geprüft:** alle Rollen und fremde Bereiche; CSRF; rund 60 Eingaben zu Nummern, Typen und Grenzen; Regeln über Umwege (Art des Geräts, der Gruppe, Modell); 25 Runden gleichzeitiger Änderungen; der Hinweis verrät nichts, was Lesende nicht schon sehen; HTML in Namen; Formeln im Excel-Export; Migration vor und zurück. **Nicht geprüft:** Ringe und sehr lange Wege nur im Code, große Datenmengen bei der Migration. Zurück auf 0172 verwirft die Angaben zu PoE.

## Nachprüfung vom 26.12.2026 (0.333.0: halbe Höheneinheiten und Ziehen im Rack)

Neu: Höhe und Platz in halben Schritten, Geräte in der Rackansicht ziehen mit „Rückgängig“. Berührte sicherheitskritische Pfade: Migration 0172, Versionsangaben. Geprüft durch einen unabhängigen Prüfer mit echten Anfragen und im Browser gegen eine Testinstanz mit erfundenen Daten.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P281 | „Rückgängig“ überschrieb ohne Hinweis, wenn inzwischen jemand anderes das Gerät umgesetzt hatte (V2.3). Rechte und freie Plätze blieben geprüft, der Verlauf vollständig. | niedrig | ✅ vor dem Merge behoben: Der bisherige Platz geht mit, bei Abweichung 409; `test_half_heights` |
| P282 | Zahlenfelder nehmen auch `true` oder „1.5“ als Text an; der umgewandelte Wert durchläuft alle Grenzen. | Info | so belassen, keine Folge |
| P283 | Umsetzen auf denselben Platz schreibt einen Audit-Eintrag ohne Unterschied. | Info | so belassen; die Oberfläche sendet das nicht |

**Ohne Fund geprüft:** alle Rollen und fremde Bereiche; CSRF; 1500 zufällige Umbauten gegen ein eigenes Vergleichsmodell ohne Überschneidung; Grenzwerte wie NaN, Unendlich und Viertelschritte; 40 Runden gleichzeitiges Belegen; Verlauf und Audit; Formeln im Excel-Export; Namen als HTML in Rackansicht, gezogenem Etikett und Meldung; Migration vor und zurück. **Nicht geprüft:** Mehrfachaktion im Hintergrund ab 500 Einträgen, verknüpfte Geräte unter Last, Ziehen mit dem Finger durch den Prüfer (eigener Test vorhanden). Zurück auf 0171 rundet halbe Werte; vorher eine Sicherung anlegen.

## Nachprüfung vom 26.12.2026 (Regel „Lesbarkeit“, Wegweiser durch den Code)

Geändert: `CLAUDE.md` (neue Regel „Lesbarkeit“ für Funktionen über 80 Zeilen, Verweis auf `docs/module.md`; keine bestehende Regel geändert), dazu nur Dokumentation. Keine Änderung am Code der Anwendung, keine neue Version. Unabhängiger Prüfer gegen den Diff.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P279 | Die Regel hätte dazu verleiten können, sicherheitskritischen Code oder Rechteprüfungen nebenbei umzubauen. | niedrig | ✅ vor dem Merge behoben: dort im Zweifel begründen statt aufteilen; Aufteilen ändert nie das Verhalten |
| P280 | Der Wegweiser nannte als Ort der Rechteprüfung nur `access.py`. | Info | ✅ vor dem Merge behoben: die anders benannten Dateien stehen dabei |

**Ohne Fund geprüft:** keine Regel in `CLAUDE.md` abgeschwächt oder entfernt; keine zusätzlichen Rechte für KI-Sitzungen; keine internen Angaben; Modultabelle, Pfade und Versionen stimmen mit dem Code überein.

## Nachprüfung vom 26.12.2026 (0.332.0: Kabel und Strecken)

Neu: Kabel zwischen Anschlüssen, Strecken zwischen Patchfeldern, Weg eines Anschlusses; der Raum im IT-Bestand ändert sich beim Einbauen nur noch mit `Bestand.Editor`. Berührte sicherheitskritische Pfade: `main.py` (zwei Router), Migration 0171, Versionsangaben. Geprüft durch einen unabhängigen Prüfer mit echten Anfragen gegen eine Testinstanz mit erfundenen Daten.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P272 | Zog ein Rack um, zogen auch fremde Geräte darin mit, ohne Eintrag in ihrem Verlauf; der Audit-Eintrag nannte sie nicht (V16.2). | niedrig | ✅ vor dem Merge behoben: Eintrag je Gerät, Liste im Audit-Log; `test_linked_hardware`. Dass Geräte mit dem Rack umziehen, ist gewollt |
| P273 | Wer nur das andere Ende eines Kabels pflegt, konnte mit vielen Umbenennungen ältere Einträge eines fremden Geräts aus der Ansicht des Verlaufs verdrängen; gespeichert blieben sie (V16.4). | niedrig | ✅ vor dem Merge behoben: Kabel zählen für sich, gemeinsam getrennte Kabel stehen in einem Eintrag; `test_cables_do_not_hide_history` |
| P274 | Änderte das Einbauen den Raum im IT-Bestand, fehlte der Audit-Eintrag, den dieselbe Änderung von Hand schreibt (V16.2). | niedrig | ✅ vor dem Merge behoben; `test_linked_hardware` |
| P275 | Bei Ringen über 40 Stationen standen Stationen doppelt im Weg. | Info | ✅ vor dem Merge behoben; `test_ring_and_long_ways` |
| P276 | Ein Patchfeld mit einem Kabel zu sich selbst ließ sich in eine andere Art ändern, bei der das nicht erlaubt ist. | Info | ✅ vor dem Merge behoben: 409; `test_only_panels_connect_to_themselves` |
| P277 | Eigene Anschlussarten mit seltenen Buchstaben ließen sich nicht verbinden. | Info | ✅ vor dem Merge behoben; `test_own_kinds_with_rare_letters` |
| P278 | Die Meldung bei zwei fremden Enden war doppelt verneint. | Info | ✅ vor dem Merge behoben |

**Ohne Fund geprüft:** alle Endpunkte ohne Anmeldung und mit fremden Rollen; fremde Kabel, Strecken und Geräte ändern, auch über Mehrfachaktionen; CSRF mit sechs Varianten der Herkunft; fehlerhafte Eingaben; Namen als HTML im Browser auf fünf Seiten; Formeln im Excel-Export; 25 Runden gleichzeitiges Verbinden, Umbauen und Löschen, danach je Runde die Daten geprüft (kein Kabel mit einem Ende, keine ungleiche Strecke, keine Verklemmung); 1152 Kabel auf einmal getrennt in 1,7 Sekunden. **Nicht geprüft:** Mehrfachaktion im Hintergrund ab 500 Einträgen, Entzug einer Freigabe während des Wartens, Rückweg der Migration durch den Prüfer (eigener Test vorhanden).

## Nachprüfung vom 26.12.2026 (0.331.0: Racks und Geräte)

Neu: Racks in Technikräumen, Geräte mit Anschlüssen, Modelle, eigene Felder, Recht „Racks & Kabel“ (`Racks.Reader`, `Racks.Editor`, `Racks.Admin`), Verknüpfung mit dem IT-Bestand. Berührte sicherheitskritische Pfade: `core/permissions.py`, `core/roles.py`, `main.py`, `modules/inventory/locations.py`, Migration 0170, Versionsangaben. Geprüft durch einen unabhängigen Prüfer mit echten Anfragen gegen eine Testinstanz mit erfundenen Daten.

| # | Fund (alle vom unabhängigen Prüfer) | Schwere | Stand |
|---|---|---|---|
| P263 | Schreibende Anfragen warteten auf eine gemeinsame Sperre, bevor die Rechte geprüft waren, und hielten dabei eine Verbindung zur Datenbank. Mit Leserecht und großen Mehrfachaktionen ließ sich die Anwendung für andere bis zu 44 Sekunden blockieren (V15.2). | mittel | ✅ vor dem Merge behoben: Rechte zuerst und nach dem Warten erneut, Wartezeit begrenzt (503), weniger Abfragen je Gerät. Angriff wiederholt: höchstens 0,25 Sekunden; `test_rights_come_before_the_lock` |
| P264 | Stellen zusammenführen und gleichzeitig Hardware verknüpfen führte zu Verklemmungen (500), Daten blieben richtig (V15.4). | mittel | ✅ vor dem Merge behoben: gleiche Reihenfolge der Sperren, vergebene Geräte werden nicht mehr gesperrt. Angriff wiederholt: 25 Zusammenführungen, 449 Anfragen, kein Fehler |
| P265 | Anschluss beschriften, während er wegfällt, ergab 500. | niedrig | ✅ vor dem Merge behoben: 404 |
| P266 | Eigenes Feld mit seltenen Buchstaben doppelt anlegen ergab 500. | niedrig | ✅ vor dem Merge behoben: 409; `test_long_note_and_odd_letters` |
| P267 | Verlorene Beschriftungen und Änderungen weit hinten in einer Notiz fehlten im Verlauf und im Audit-Log (V16.2). | niedrig | ✅ vor dem Merge behoben; `test_ports`, `test_long_note_and_odd_letters` |
| P268 | War ein verknüpftes Gerät im IT-Bestand inzwischen vergeben, sah man ohne Recht dort weiter Name und Seriennummer (V8.2). | niedrig | ✅ vor dem Merge behoben: nur noch die Nummer und ein Hinweis, auch im Export; `test_linked_hardware` |
| P269 | Einbauen setzt den Raum eines freien Geräts im IT-Bestand, auch ohne Recht dort. | Info | so gewollt: nur freie Geräte, mit Verlauf im IT-Bestand; in `docs/spec.md` festgehalten |
| P270 | Die Sperre für Zugangsdaten in Feldnamen ließ sich mit anderen Schreibweisen umgehen. | Info | ✅ verbessert; bleibt eine Hilfe gegen Versehen, Felder legt nur „Verwalten“ an |
| P271 | Ohne Recht „Netz“ ließ sich die interne Nummer der Verwaltungsadresse erraten. | Info | ✅ vor dem Merge behoben; `test_address_number_is_not_guessable` |

**Ohne Fund geprüft:** alle Endpunkte ohne Anmeldung und mit fremden Rollen; fremde Racks, Geräte und Anschlüsse ändern, umsetzen, löschen oder in den eigenen Bereich holen, auch über Mehrfachaktionen; Preisgabe von Adressen, Inventarnummer, Notiz und Namen ohne Konto; rund 2300 fehlerhafte Eingaben; gleichzeitiges Belegen, Verknüpfen und Löschen; CSRF; Injection; Formeln im Excel-Export. **Nicht geprüft:** Mehrfachaktion im Hintergrund mit inzwischen entzogenen Rechten und Freigaben über Profile (nur im Code gelesen), Oberfläche auf XSS (Code und Header).

## Nachprüfung vom 25.12.2026 (0.330.0: interne Netze mit Bereichen)

Neu: interne Netze und Adressen, Bereiche mit Freigaben, Stufe „Verwalten“ (`Netz.Admin`), Listen einfügen, Übernahme aus dem gespeicherten FortiGate-Stand. Berührte sicherheitskritische Pfade: `core/permissions.py`, `core/roles.py`, `modules/inventory/locations.py`, Migration 0169, Versionsangaben. Geprüft durch einen unabhängigen Prüfer mit echten Anfragen gegen eine Testinstanz mit erfundenen Daten; jede Route mit zehn Rollen.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P255 | Namen von Personen ohne Konto (Freitext im Stellenplan) waren am Netz und in der Auswahl der Stelle ohne Recht im IT-Bestand zu sehen (V8.2). | mittel | ✅ vor dem Merge behoben: „Person ohne Konto“, nicht durchsuchbar; Test. Stelle und Personen mit Konto bleiben sichtbar (entschieden, spec 8d) |
| P256 | Wer nur einen Bereich pflegt, konnte mit öffentlichen oder sehr großen Netzen andere Bereiche und öffentliche Blöcke sperren (V8.2). | niedrig | ✅ vor dem Merge behoben: nur private Adressbereiche, höchstens /16 bzw. /48; Test |
| P257 | Löschen eines Netzes nahm auch den Verlauf mit, der vor dem Netz unter einem anderen Block entstanden war (V16.4). | niedrig | ✅ vor dem Merge behoben: nur seit Anlage des Netzes; Test |
| P258 | Das Audit-Log nannte bei Mehrfachaktionen nur Kennungen und höchstens 200 (V16.2). | niedrig | ✅ vor dem Merge behoben: alle Netze bzw. Adressen mit Namen; Test |
| P259 | Standort löschen und gleichzeitig zuordnen ergab 500, Daten blieben richtig (V15.4). Dasselbe möglich beim Zusammenführen von Stellen. | niedrig | ✅ vor dem Merge behoben: beide Seiten sperren |
| P260 | Löschen vieler Netze hielt die Sperre bei sehr langem Verlauf mehrere Sekunden (V15.2). | niedrig | ✅ vor dem Merge behoben: eine Suche je Eintrag statt je Netz |
| P261 | Notizen standen im Klartext im Audit-Log (V16.2). | Info | ✅ vor dem Merge behoben: nur die Länge; Test |
| P262 | Rückweg der Migration ließ Recht, Profilstufe und Verlauf zurück; Zusammenführen von Stellen fehlte im Verlauf der Netze. | Info | ✅ vor dem Merge behoben; Tests |

**Ohne Fund geprüft:** fremde Bereiche über Adresse, Anfragekörper, Listen, Mehrfach- und Hintergrundaktionen; entzogene Freigabe sofort wirksam; frische Anmeldung für Bereiche; DNS-Einträge nur mit `Netz.Editor`; keine Gerätenamen aus Hardware und Monitoring ohne Recht; je 20 gleichzeitige Anfragen für dasselbe Netz und dieselbe Adresse; Eingaben (NUL, Richtungszeichen, Scope-ID, IPv4-mapped, sehr große Netze); Last mit 3000 Netzen; Formeln in Excel; CSRF. **Bewusst so:** Ohne Bereich pflegt „Pflegen“ alle Netze, auch wieder nach dem Löschen des letzten Bereichs (die Oberfläche warnt); mit einem Profil entfallen seine Freigaben. **Nicht geprüft:** echte FortiGate und echtes Zabbix, XSS nur am Code.

## Nachprüfung vom 25.12.2026 (CI: Tests in parallelen Jobs, keine doppelten Läufe)

Geändert: `.github/workflows/ci.yml` (E2E- und Backend-Tests aufgeteilt, Lighthouse eigener Job, Sammel-Jobs mit den Namen der Pflicht-Checks, kein Lauf mehr bei Push auf einen Branch), neu `.github/scripts/test_parts.py` und `.github/actions/e2e-vorbereiten`. Keine Änderung am Code der Anwendung, keine neue Version. Geprüft durch einen unabhängigen Prüfer gegen den Diff.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P249 | `test_catchup.py` ließ Budgetdaten in der Datenbank liegen; bisher räumte eine spätere Testdatei sie zufällig weg. Nach der Aufteilung scheiterten andere Tests daran. | mittel (Prüfung) | ✅ vor dem Merge behoben: Der Test räumt selbst auf. Gegenprobe in umgekehrter Reihenfolge: vier weitere Dateien räumen jetzt auf, ein Test in `test_permissions.py` nimmt gezielt die eigene Person |
| P250 | Die Aufteilung hing an der Dateigröße: Jede geänderte Testdatei konnte andere in einen anderen Teil verschieben. | niedrig | ✅ vor dem Merge behoben: Der Teil ergibt sich nur aus dem Dateinamen; Test |
| P251 | „Sicherheitskritische Pfade“ wurde bei einem Lauf von Hand übersprungen; ein übersprungener Pflicht-Check gilt als bestanden. Bestand schon vorher. | mittel | ✅ vor dem Merge behoben: läuft immer, von Hand gegen `main` |
| P252 | Eine doppelte Zahl in der Liste der Teile ließe einen Teil der Tests unbemerkt aus. | niedrig | ✅ vor dem Merge behoben: Test prüft beide Listen |
| P253 | Ein vergessenes `test.only` hätte in der CI fast alle E2E-Tests unbemerkt ausgelassen. Bestand schon vorher. | niedrig | ✅ vor dem Merge behoben: `forbidOnly` in der CI |
| P254 | Wird das Ziel eines PRs nachträglich auf `main` geändert, startet die CI nicht von selbst. | Info | akzeptiert: Der PR bleibt gesperrt, bis ein neuer Commit kommt |

**Ohne Fund geprüft:** Ein roter, übersprungener oder abgebrochener Teil macht den Sammel-Job rot; fällt schon die Erkennung der Projektteile aus, ebenso (vorher übersprungen). Backend: dieselben 1277 Tests mit und ohne Aufteilung, jede Datei genau einmal. E2E: dieselben 693 Tests, keiner doppelt. Alle früheren Schritte noch vorhanden; Rechte unverändert (`contents: read`), keine Secrets, Actions per Commit gepinnt, in Befehlen nur Zahlen und Job-Ergebnisse. Der Lighthouse-Bericht zeigt nur die Anmeldeseite der Testumgebung.

## Nachprüfung vom 24.12.2026 (0.322.3: wieder aufgetauchte Geräte, Richtungszeichen)

Geändert: neue Schicht `core/hidden_chars.py` vor allen JSON-Anfragen, Bereinigung von Texten aus anderen Systemen, `found_again` in `inventory/issues.py` aus dem Abgleich mit NinjaOne und aus „Ist dasselbe Gerät“. Keine Migration, keine neuen Endpunkte und Rechte. Berührte sicherheitskritische Pfade: `main.py`, `core/auth.py` (nur der Anzeigename), `inventory/issues.py`, `tickets/access.py`, Versionsangaben. Geprüft durch einen unabhängigen Prüfer gegen die laufende Testinstanz; Entra und NinjaOne nachgebaut.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P243 | JSON über der Höchstgröße ergab 500 statt 413 (V16.5). | mittel | ✅ vor dem Merge behoben; Test |
| P244 | Eine neue Rückgabe entstand auch, wenn das Gerät inzwischen verliehen und zurück, im Lager oder in einer Ausgabe war (V2.3). | mittel | ✅ vor dem Merge behoben: nur bei unbekanntem Verbleib; Test |
| P245 | „Ist dasselbe Gerät“ prüfte nicht, ob der Kontakt nach der Rückgabe lag; Kontakte in der Zukunft zählten (V2.2). | niedrig | ✅ vor dem Merge behoben; Test |
| P246 | War das Konto wieder aktiv, der Abgleich aber noch nicht gelaufen, blieb die neue Rückgabe offen (V2.3). | niedrig | ✅ vor dem Merge behoben: Sie entfällt; Test |
| P247 | Brach der Abgleich zwischen Bestand und Rückgabe ab, ging der Treffer verloren (V15.4). | niedrig | ✅ vor dem Merge behoben: ein Schritt, gleiche Sperre wie Rückgabe und Personenwechsel |
| P248 | Formelergebnisse in Excel, Monitorzeilen aus NinjaOne, Links in der Doku, Betreff im Mail-Protokoll und der Anzeigename bei der Anmeldung wurden nicht bereinigt (V1.2). | niedrig | ✅ vor dem Merge behoben |

**Ohne Fund geprüft:** rund 35 Wege, die Prüfung über Kodierung, Escapes, Content-Type und doppelte Header zu umgehen; Laufzeit des regulären Ausdrucks bei 8 MB; 300 Verbindungsabbrüche; CSRF; 160 Runden mit bis zu zehn gleichzeitigen Aktionen ohne Verklemmung oder 500, höchstens eine offene Rückgabe je Person; keine Wiederholung je Abgleich; Rechte. **Nicht geprüft:** echtes NinjaOne und Microsoft Graph, Live-Bearbeitung der Doku. **Bewusst so:** Der Text von Mails bleibt unverändert.

## Nachprüfung vom 24.12.2026 (0.322.2: Gäste in Nutzerlisten, gleichzeitige Änderungen)

Geändert: Kontostand `gast` in den Nutzerlisten der Software, Sperren bei Kontingenten und bei den Abgleichen mit Entra. Keine Migration, keine neuen Endpunkte und Rechte. Berührter sicherheitskritischer Pfad: Versionsangaben. Geprüft durch einen unabhängigen Prüfer gegen die laufende Testinstanz mit mehreren Rollen und ohne Anmeldung, mit gleichzeitigen Anfragen; Entra nachgebaut.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P234 | Kontingent ändern und Paket löschen blockierten sich gegenseitig, eine der Anfragen endete mit 500 (V15.4). | mittel | ✅ vor dem Merge behoben: gleiche Reihenfolge beim Sperren; Test. Derselbe Angriff danach in 240 Anfragen ohne 500 (vorher 85) |
| P235 | Dasselbe beim Einordnen eines Kontos (V15.4); bestand schon vorher. | mittel | ✅ Reihenfolge angeglichen; Test. Derselbe Angriff danach in 280 Anfragen ohne 500 (vorher 63) |
| P236 | Gleichzeitige Abgleiche der Software scheiterten (V15.4); bestand schon vorher. | mittel | ✅ nacheinander, Entra wird vor jeder Sperre gelesen; Test. Derselbe Angriff danach in 75 Läufen ohne Fehler (vorher 50) |
| P237 | Eine Abteilung mit Kontingenten zu löschen ergab 500 (V16.5); bestand schon vorher. | mittel | ✅ 409 mit Grund; Test |
| P238 | „Bewusst so lassen“ konnte verloren gehen, wenn gleichzeitig der Abgleich rechnete (V15.4). | niedrig | ✅ vor dem Merge behoben; Test |
| P239 | Über 16.383 Abweichungen brach der Abgleich ab (V2.2). | niedrig | ✅ vor dem Merge behoben: in Blöcken; Test mit 17.000 |
| P240 | Wurde ein Gast wieder Mitglied und später erneut Gast, galt die alte Entscheidung samt Grund weiter (V2.3). | niedrig | ✅ vor dem Merge behoben, ebenso bei deaktivierten Konten; Test |
| P241 | Wurden während eines Abgleichs Personen oder Pakete entfernt, war der Lauf verloren; ein älterer Kontenabgleich konnte einen neueren überholen (V15.4); bestand schon vorher. | niedrig | ✅ erst lesen, dann sperren und ändern, Läufe nacheinander; Test |
| P242 | Entfernten zwei Vorgänge dieselbe Person aus einem Kontingent, standen zwei Einträge im Protokoll (V16.2); bestand schon vorher. | niedrig | ✅ Zeile gesperrt, der zweite bekommt 404 |

**Ohne Fund geprüft:** 40 Runden mit bis zu neun gleichzeitigen Anfragen an Kontingenten (niemand doppelt oder verloren, Protokoll stimmt); Wechsel zwischen Mitglied, Gast, deaktiviert, gelöscht und zurück samt 30-Tage-Frist und Austritten; Leserechte und CSRF an den schreibenden Endpunkten; 152 unsinnige Eingaben ohne 500. **Nicht geprüft:** echtes Microsoft Graph, Screenreader.

## Nachprüfung vom 24.12.2026 (0.322.0: „Zu klären“ im Fenster, Gruppen für mehrere übernehmen)

Geändert: neue Endpunkte `POST /api/licensing/deviations/adopt/preview`, `/adopt` und `/export`, mehrfaches Einordnen mit zuständiger Person und Prüfdatum, Entscheidungen im Fenster (`ReviewDialog`) statt im Blatt. Keine Migration, keine neuen Rechte. Geprüft durch einen unabhängigen Prüfer gegen die laufende Testinstanz mit sieben Rollen und ohne Anmeldung, mit gleichzeitigen Anfragen und im Browser; Entra nachgebaut.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P226 | Wechselte im selben Moment die Person einer Stelle, bekam die neue Person das Paket, das für die alte übernommen wurde; auch zwei Basispakete auf einer Stelle waren möglich (V2.3, V15.4). Bei der einzelnen Korrektur schon vorher. | mittel | ✅ vor dem Merge behoben: gleiche Sperre wie beim Personenwechsel, danach neu gerechnet; Test. Derselbe Angriff danach in 72 Läufen ohne falschen Plan (vorher 28) |
| P227 | Die Übernahme für mehrere ersetzte den ganzen Plan einer Stelle, auch wenn dort etwas anderes „Bewusst so gelassen“ war (V2.3). | mittel | ✅ vor dem Merge behoben: Solche Stellen bleiben außen vor, mit Grund in der Vorschau; Test |
| P228 | „Bewusst so lassen“ galt auch für einen Stand, den die Person nicht gesehen hatte (V2.3); bestand schon vorher. | niedrig | ✅ Der angezeigte Stand wird mitgeschickt, sonst 409; Test |
| P229 | Beim Einordnen nach Vorschlag konnte sich die Art zwischen Vorschau und Speichern ändern (V2.3); bestand schon vorher. | niedrig | ✅ Der angezeigte Vorschlag wird verglichen, sonst übersprungen; Test |
| P230 | Gleichzeitige Korrekturen und Ausnahmen ergaben teils 500, dieselbe Korrektur stand mehrfach im Verlauf (V15.4, V16.5); bestand schon vorher. | niedrig | ✅ nacheinander, die zweite bekommt 404; derselbe Angriff danach ohne 500 |
| P231 | Das Protokoll nannte bei Ausnahmen und Mehrfachaktionen weder Stelle noch Art oder Paket (V16.2). | niedrig | ✅ Nummern im Protokoll, keine Namen; Test. Beim mehrfachen Einordnen stehen die Konten nur in ihrem eigenen Verlauf |
| P232 | Ein Wechsel der zuständigen Person war beim mehrfachen Einordnen weder in der Vorschau noch im Verlauf zu sehen (V2.3, V16.2). | niedrig | ✅ steht in beiden, ebenso das Prüfdatum; Test. Der Verlauf kürzt weiter auf 300 Zeichen |
| P233 | Ein deaktiviertes Konto ließ sich über die Schnittstelle als zuständig eintragen (V2.2); bestand schon vorher. | Info | ✅ 422, wer schon eingetragen ist, darf bleiben; Test |

**Ohne Fund geprüft:** Rechte an 14 Anfragen, Lesende dürfen nichts ändern und keine Vorschau rechnen; CSRF an 9 schreibenden Endpunkten; leere, übergroße und unsinnige Eingaben ohne 500; veränderte Angaben zwischen Vorschau und Übernahme werden übersprungen; Formeln in beiden Excel-Dateien bleiben Text; HTML in Namen, Stellen, Paketen und Gruppen im Fenster und in der Vorschau; 2.000 Stellen und 5.000 Konten jeweils unter 1,5 s. **Nicht geprüft:** Zusammenführung und alte Vorgänge der Lizenzverwaltung mit HTML in Namen im Browser, echtes Microsoft Graph, Screenreader.

## Nachprüfung vom 24.12.2026 (0.321.0: Gäste in Kontingenten, gleichzeitiges Einordnen)

Geändert: Spalte `is_guest` (Migration 0168), neue Leseabfrage einzelner Konten in Entra mit der vorhandenen Berechtigung, Abweichung `jetzt_gast`, `seen` beim Einordnen und Aufheben, Rückfrage im Prüfblatt. Berührte sicherheitskritische Pfade: Migrationen und Versionsangaben. Geprüft durch einen unabhängigen Prüfer gegen die laufende Testinstanz mit sechs Rollen und ohne Anmeldung; Entra nachgebaut.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P219 | Nach dem Speichern fragte das Prüfblatt nach schon gespeicherten Eingaben und blieb stehen (V2.3). | mittel | ✅ vor dem Merge behoben; Unit- und E2E-Test |
| P220 | Der Abgleich hielt Konten gesperrt, während er auf Entra wartete; Einordnen wartete mit (V15.4). | mittel | ✅ vor dem Merge behoben: erst fragen, dann ändern; Test |
| P221 | Zu große Kennungen beim mehrfachen Einordnen ergaben 500 (V2.2, V16.5). | niedrig | ✅ vor dem Merge behoben (422); Test |
| P222 | Deaktivierte Konten ohne Typ in Entra wären in Kontingenten nicht als Austritt aufgefallen (V2.3). | niedrig | ✅ vor dem Merge behoben; Test |
| P223 | Eine unsinnige Objekt-ID in einem Kontingent ging in die Abfrage an Entra ein und hätte den Abgleich anhalten können (V2.2). | niedrig | ✅ nur noch gültige Kennungen; Test |
| P224 | „Einordnung aufheben“ konnte eine neuere Einordnung verwerfen und bei Gleichzeitigkeit Reste stehen lassen (V2.3, V15.4); bestand schon vorher. | niedrig | ✅ Zeile gesperrt, `seen` geprüft; Test. Derselbe Angriff danach in 35 Läufen ohne Mischstand |

**Ohne Fund geprüft:** Rechte an 27 Endpunkten, CSRF an allen schreibenden, rund 2.000 fehlerhafte Eingaben, Injection in Suche und Entra-Filter, Excel-Export, parallele Einordnungen ohne Deadlock, Frist und Rückkehr gelöschter Konten, Austritte bei Gästen. **Nicht geprüft:** echtes Microsoft Graph, Screenreader.

## Nachprüfung vom 24.12.2026 (0.320.0: neue Masken der Lizenzverwaltung)

Geändert: Stellen, Pakete, Konten ohne Stelle und Kontoarten mit getrenntem Ansehen und Bearbeiten; neue Felder `use` je Paket und `deviation_keys` je Stelle, keine neuen Endpunkte. Geprüft durch einen unabhängigen Prüfer gegen die laufende Testinstanz mit sechs Rollen und ohne Anmeldung.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P215 | Verworfene Änderungen an einer Einordnung standen beim nächsten Ändern wieder in den Feldern und wurden mitgespeichert (V2.2). | mittel | ✅ Abbrechen setzt die Felder zurück; Test |
| P216 | Paket ändern oder planen, während es gelöscht wird, ergab 500 (V15.4, V16.5); bestand schon vorher. | mittel | ✅ Die Zeile wird gesperrt; derselbe Angriff danach je 12 Läufe ohne 500 (404 bzw. 422). Kein automatischer Test |
| P217 | Fehler der Mehrfachbearbeitung standen hinter dem Dialog, am Handy unsichtbar (V16.5). | niedrig | ✅ Fehler im Dialog; Test |
| P218 | Die Maske einer Stelle arbeitete auf dem Stand vom Öffnen des Blatts und überschrieb spätere Änderungen anderer (V2.3); bestand schon vorher. | niedrig | ✅ Beim Bearbeiten neu gelesen. Ändern zwei gleichzeitig, gilt weiter das letzte Speichern, beide stehen im Verlauf |

**Ohne Fund geprüft:** Rechte je Rolle, auch für die neuen Felder (Lesende sahen dieselben Angaben schon unter Kontingente und Abgleich); fremder und fehlender Origin 403; HTML in Namen, Notizen, Diensten und in der Adresse; ungültige und zu große Eingaben 422 bzw. 409; Zahlen im Löschtext gegen den Server.

**Nicht geprüft:** Gruppen- und Personensuche gegen ein echtes Entra, Personenwechsel mit Geräten in der neuen Maske von Hand.

## Nachprüfung vom 24.12.2026 (0.319.0: Lizenzverwaltung mit „Zu klären“, Kontingenten und Übersicht)

Geändert: gewolltes Paket bei Konten ohne Stelle (Migration 0167), Korrektur „Person aus dem Kontingent nehmen“, neuer Endpunkt `GET /api/licensing/people/{oid}/places` (nur `Lizenzen.Verwaltung`), Übersicht mit Aufteilung, offene Vorgänge als Aufgabe, neues Menü. Geprüft gegen die laufende Instanz mit sieben Rollen, ohne Rolle und ohne Anmeldung, dazu unabhängiger Prüfer.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P209 | Eine Korrektur im Abgleich führte aus, was gerade galt, nicht was angezeigt war: Ein zweiter Klick auf eine veraltete Liste nahm die Person auch aus dem nächsten Kontingent (V2.3.1). | mittel | ✅ Die Seite schickt das angezeigte Ergebnis mit, bei Abweichung 409; Test |
| P210 | Wurde ein Konto mit gewollter Lizenz deaktiviert, meldete das niemand mehr (V2.3.2). | niedrig | ✅ Der Abgleich setzt es einmal auf „erneut prüfen“; Test |
| P211 | „Lizenz prüfen“ auch bei einem Zusatzpaket neben dem gewollten Paket und bei nie gelesener Gruppe, ohne Ausweg (V2.2.3). | niedrig | ✅ Beides ergibt keine Meldung mehr; Test |
| P212 | Mehrfach-Einordnen überging bei gleicher Art das gewählte Paket und löschte Zuständige und Prüfdatum ohne Hinweis; die Vorschau nahm unbekannte Pakete an (V2.2.3). | niedrig | ✅ Paket zählt mit, steht in der Vorschau, Zuständige und Prüfdatum bleiben; Test |
| P213 | Ein Paket zu löschen, änderte Konten ohne Eintrag im Verlauf (V16.3.3). | niedrig | ✅ Eintrag je Konto, Zahl im Audit-Log; Test |
| P214 | Steuerzeichen, zu große Nummern und gleichzeitiges Löschen von Art oder Paket ergaben 500; das Protokoll des Servers enthielt dabei Eingaben und Namen (V2.2.1, V15.4, V16.2.5). | niedrig | ✅ 422 bzw. Sperre, `hide_parameters` in `db.py`; Test und Angriff mit gleichzeitigen Anfragen |

**Ohne Fund geprüft:** 31 Endpunkte je Rolle (Lesende ändern nichts und sehen keine Personensuche, Rollen aus IT-Bestand und Software 403, IT-Admins nur Konten); fremder, leerer und fehlender Origin 403; HTML in Namen und Gründen; Audit-Log ohne Namen und Gründe; Formeln im Excel-Export bleiben Text; Summen der Übersicht und „Zu klären“ stimmen mit dem Menü überein; Migration hin und zurück mit Daten.

**Nicht geprüft:** echte Verbindung zu Entra, Migration mit sehr großen Datenmengen.

## Nachprüfung vom 23.12.2026 (0.318.0: ein Austritt je Person)

Geändert: neue Endpunkte `/api/inventory/exits` für IT-Bestand, Lizenzverwaltung und Software (`inventory/exits.py`, `exits_api.py`), Migration 0166, der stündliche Abgleich legt Austritte statt einzelner Vorgänge an (`inventory/entra_sync.py`). Geprüft gegen die laufende Testinstanz mit zehn Rollen, gleichzeitigen Anfragen und nachgestelltem Abgleich, dazu unabhängiger Prüfer.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P200 | War die Stelle schon frei oder neu besetzt, ließ „Kein Austritt“ oder das wieder aktive Konto die Rückgabe entfallen; die Geräte gingen still auf die Nachfolge über, und beim Wiederöffnen fehlte die Rückgabe (V2.3). | hoch | ✅ Eine Rückgabe entfällt nur, wenn alle Geräte noch bei der Person sind; sonst bleibt sie offen; Test |
| P201 | Abgleich und gleichzeitige Änderung einer Stelle konnten sich gegenseitig sperren; der Lauf brach ab (V15.4, V16.5). | mittel | ✅ Der Abgleich nimmt je Person zuerst dieselbe Sperre wie die Oberfläche |
| P202 | Die Löschfrist von 12 Monaten griff bei „Kein Austritt“ nicht (V14.2). | mittel | ✅ Es zählt nur, ob noch etwas an der Person hängt; Test |
| P203 | Bekam eine Person nach dem Abschluss nur noch eine Lizenz, blieb der Austritt auch bei wieder aktivem Konto offen (V2.3). | mittel | ✅ Solche Personen fragt der Abgleich wieder ab; Test |
| P204 | Der Abgleich arbeitete mit Stellen von vor der Abfrage in Entra; ein Wechsel dazwischen brach den Lauf ab oder trug einen falschen Namen ein (V15.4). | niedrig | ✅ Je Person unter der Sperre neu gelesen; Test |
| P205 | Ein Eintrag in der Rückgabe konnte verloren gehen, wenn sie im selben Moment entfiel (V15.4). | niedrig | ✅ Eintragen nimmt dieselbe Sperre |
| P206 | Die Glocke meldete Austritte auch Rollen, die sie nicht öffnen dürfen; einen Austritt nur mit Software konnte niemand als „Kein Austritt“ schließen (V8.2). | niedrig | ✅ Meldung nach den Teilen; `Software.Manager` entscheidet, wenn es nur um Software geht; Test |
| P207 | Der Grund bei „Kein Austritt“ war für alle Leserollen sichtbar und ließ sich mit unsichtbaren Zeichen umgehen (V14.2, V2.2). | niedrig | ✅ Nur für Rollen, die entscheiden; unsichtbare Zeichen 422; Test |
| P208 | `Lizenzen.Verwaltung` kann mit „Kein Austritt“ eine noch nicht begonnene Rückgabe entfallen lassen, ohne Rückgaben zu sehen. | Info | Bewusst so: gemeinsamer Stellenplan; nur solange alle Geräte noch bei der Person sind, mit Verlauf je Gerät |

**Ohne Fund geprüft:** alle Endpunkte mit erlaubten und fremden Rollen und ohne Anmeldung (403, 404 bzw. 401); Einzelheiten nur zum eigenen Bereich, auch in Aufgaben und Export; fremde Stellen 409, fremde Austritte 404; fehlender, fremder und leerer Origin 403; zu lange, falsche und riesige Werte 4xx; HTML nur als Text; Audit und Meldungen ohne Namen; parallele Schritte und Abgleiche: höchstens ein Austritt und eine Rückgabe je Person; Ausfall von Entra ändert nichts; Migration 0166 vor und zurück.

**Nicht geprüft:** echte Verbindung zu Entra.

## Nachprüfung vom 23.12.2026 (0.317.0: Geräte beim Personenwechsel)

Geändert: Verlässt eine Person mit Konto ihre Stelle, ist je Gerät eine Entscheidung Pflicht (`inventory/person_change.py`), auf jedem Weg, der die Person ändert; Rückgaben entstehen dabei sofort oder werden ergänzt (`inventory/issues.py`). Neue Abfragen `GET /api/inventory/positions/{id}/devices` und `POST /api/licensing/positions/devices`. Geprüft gegen die laufende Testinstanz mit allen Rollen und gleichzeitigen Anfragen, dazu unabhängiger Prüfer.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P193 | Zwei gleichzeitige Besetzungen einer freien Stelle verdrängten eine Person ohne Frage nach ihren Geräten (V2.3, V15.4). | mittel | ✅ Ein Personenwechsel nach dem anderen (Advisory Lock vor dem Lesen), dann neu geprüft; Test |
| P194 | Personenwechsel gleichzeitig mit dem Abschluss einer Rückgabe, dem Löschen der Stelle, doppeltem Absenden oder dem Zusammenführen ergab Verklemmungen und Serverfehler (V15.4, V16.5). | mittel | ✅ Alle diese Wege nehmen zuerst dieselbe Sperre; gelöschte Stelle 409; Tests mit parallelen Anfragen |
| P195 | Ein Gerät aus der offenen Rückgabe einer Person galt nach dem Umhängen auch bei der nächsten Person als entschieden (V2.3). | mittel | ✅ Zählt nur, solange es an der Herkunftsstelle hängt; Test |
| P196 | Zusammenführen zweier Stellen konnte einen gleichzeitigen Personenwechsel verwerfen (V15.4). | mittel | ✅ Gleiche Sperre, Test |
| P197 | Vorschau der Mehrfachbearbeitung meldete ungültige Ziele für „geht mit“ nicht; zwei Entscheidungen für ein Gerät wurden angenommen (V2.2). | niedrig | ✅ Als „nicht möglich“ bzw. 422; Test |
| P198 | Zu große Vorgangsnummern in der Mehrfachaktion der Vorgänge ergaben 500 (V2.2). | niedrig | ✅ Grenze der Datenbank geprüft (422) |
| P199 | `Lizenzen.Verwaltung` sieht beim Personenwechsel Name, Art und Inventurnummer der Geräte und legt Rückgaben an, ohne Rolle im IT-Bestand. | Info | Bewusst so: gemeinsamer Stellenplan, wie beim Abgleich mit der Personalliste; nur Geräte direkt an der Stelle, nur `Lizenzen.Verwaltung` |

**Ohne Fund geprüft:** neue und geänderte Endpunkte mit fünf Rollen und ohne Anmeldung (403 bzw. 401); fehlender, fremder und leerer Origin 403; fremde Geräte, Personen und Stellen in den Entscheidungen abgelehnt, nichts geändert; negative, riesige und falsche Werte 422; 10.000 Entscheidungen auf einmal; nie zwei offene Rückgaben je Person; HTML in Namen erscheint als Text; Audit-Log ohne Namen.

**Nicht geprüft:** echte Verbindung zu Entra, Mehrfachaktionen ab 500 Stellen im Hintergrund.

## Nachprüfung vom 23.12.2026 (0.316.0: Stellenplan mit einer Löschregel und einem Verlauf)

Geändert: gemeinsame Löschregel für Stellen (`personnel_list.usage`), gemeinsame Angaben aus der Lizenzverwaltung im Verlauf der Stelle, gelöschte Konten in M365-Kontingenten (`missing_since`, Migration 0165), Hinweis auf doppelt geführte Lizenzgruppen. Geprüft mit Angriffsskripten gegen die Testinstanz (Rollen, Gleichzeitigkeit, Grenzwerte, Abgleich, Migration), dazu unabhängiger Prüfer.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P188 | Löschsperre für Stellen ließ sich mit gleichzeitigen Anfragen umgehen: gerade geplante Pakete oder verknüpfte Arbeitsplätze verschwanden mit der Stelle, Hardware ergab 500 (V2.3, V15.4). | mittel | ✅ Löschen sperrt Stelle und Lizenz-Teil und zählt erst danach; wer etwas anhängt, hält die Stelle fest. 192 parallele Läufe über vier Löschwege ohne 500 und ohne Verlust, Test |
| P189 | Die Liste der Konten aus Entra wurde ab 20 Seiten still gekürzt; der neue Abgleich hätte die übrigen Personen als gelöscht gewertet (V2.2, V16.5). | niedrig | ✅ Bis 100 Seiten, darüber ein Fehler statt einer gekürzten Liste, der alte Stand bleibt; Test |
| P190 | Zu große Nummern, Überlängen und Steuerzeichen in Stellen und Mehrfachbearbeitung ergaben 500 (V2.2.1). | niedrig | ✅ 422 mit Meldung; Test |
| P191 | Der Abgleich der Kontingente brach ab, wenn gleichzeitig jemand eine Person entfernte (V15.4). | niedrig | ✅ Gerade geänderte Einträge überspringt er bis zum nächsten Lauf; Test |
| P192 | Sehr lange Namen konnten die neue Person im Verlauf abschneiden (V16.2). | Info | ✅ Namen je Seite auf 120 Zeichen gekürzt, Besetzung steht vorn; Test |

**Ohne Fund geprüft:** Lesen und Ändern je Rolle in beiden Bereichen (403 ohne Recht); Name des Pakets bzw. der Software nur mit Leserecht im anderen Bereich, sonst nur die Tatsache; Audit-Log ohne Namen und Anmeldenamen; HTML in Bezeichnung und Name erscheint als Text; fremder, leerer und fehlender Origin 403; Gruppensuche mit Sonderzeichen; leere Antwort aus Entra ändert nichts, zurückgekehrte Konten setzen die Frist zurück; Migration 0165 vor und zurück ohne Verlust von Personen.

**Nicht geprüft:** echte Verbindung zu Entra, Mehrfachaktionen ab 500 Stellen im Hintergrund, Migration mit sehr großen Datenmengen.

## Nachprüfung vom 23.12.2026 (0.315.1: Rückgabe bei fehlendem Gerät)

Geändert: `issues.py` legt aus dem Abgleich mit Entra keine weitere Rückgabe für Geräte an, die seit Beginn der Inaktivität schon mit „fehlt“ abgeschlossen sind; Stellen mit Ausgabe nennen beim Löschen den Grund. Keine neuen Endpunkte, Rechte oder Daten. Eigene Angriffstests gegen die Testinstanz und unabhängiger Prüfer (Code und Tests zu dieser Änderung). Keine Funde.

**Ohne Fund geprüft:** Mehrere Abgleiche hintereinander ergeben eine Rückgabe; ein weiteres Gerät kommt trotzdem in eine Rückgabe; nach Reaktivierung und erneuter Deaktivierung zählt das fehlende Gerät wieder; ein bei einer Person fehlendes Gerät wird bei der nächsten Person an der Stelle nicht übersprungen (Test); Löschen einer Stelle mit Ausgabe einzeln und mehrfach 409 bzw. „nicht möglich“, die Ausgabe bleibt als Nachweis; Lesende dürfen nicht löschen (403).

**Nicht geprüft:** echte Verbindung zu Entra, mehrere Hintergrundaufträge gleichzeitig.

## Nachprüfung vom 19.12.2026 (0.301.0: Zuständigkeiten an Stellen)

Geändert: Zuständigkeiten hängen in der Regel an einer Stelle (`responsibilities.inventory_position_id`, Migration 0155 mit Umzug), Auswahl `choices/positions`, „Stelle zuordnen“, Mehrfachaktionen mit Stelle oder Person, Software-Ansprechpartner mit Stelle, Löschsperren für Stellen (IT-Bestand einzeln und mehrfach, Lizenzverwaltung, Personalliste) und Mitwandern beim Zusammenführen. Geprüft gegen die laufende Instanz mit allen Rollenkombinationen, dazu unabhängiger Prüfer.

| # | Fund | Schwere | Stand |
|---|---|---|---|
| P118 | Rollen zusammenlegen verglich Stellen-Zeilen wie Externe (`budget_contact_id IS NULL`) und löschte Stellen in der Zielrolle als „doppelt“. | mittel | ✅ Gemeinsamer Vergleich je Art (Stelle, Person, extern) für Rolle ändern und Zusammenlegen; Test |
| P119 | Mehrfach löschen im Stellenplan kannte die Sperre nicht: Vorschau „löschen“, Ausführen 500 (Fremdschlüssel). | mittel | ✅ Als „nicht möglich: in Zuständigkeiten eingetragen“; Test |
| P120 | Stelle löschen und gleichzeitig eintragen ergab 500. | niedrig | ✅ Prüfung sperrt die Stellen (`FOR UPDATE`); das Eintragen wartet und scheitert mit 409/422; 15 parallele Läufe ohne 500, Test |
| P121 | NUL-Byte und Leerzeichen in der Suche nach Stellen und Ansprechpartnern ergaben 500 bzw. beliebige 20 Stellen. | niedrig | ✅ Eine Zeile ohne Steuerzeichen, mindestens zwei Zeichen (422); Test |
| P122 | Audit-Log nannte die betroffene Stelle nicht (Eintragen, Austragen, Mehrfachaktionen). | niedrig | ✅ Stelle bzw. Objekt-ID der Person (kein Name) im Eintrag; Test |
| P123 | Umzug verglich die Objekt-ID der Zuständigkeit nicht ohne Groß-/Kleinschreibung. | Info | ✅ `lower()` auf beiden Seiten |
| P124 | Name bei „Person direkt“ kommt vom Browser, nicht aus Entra. | Info | Bewusst so (wie bisher): nur Pflegende, Ausgabe als Text; die Regel ist jetzt die Stelle, deren Person aus dem Stellenplan kommt |
| P125 | Die Stellen-Suche liefert Nummer, Bezeichnung, Person und Objekt-ID auch an „Software verwalten“ ohne Rechte im IT-Bestand. | Info | Bewusst so (entschieden: Stellenname und Person sichtbar); keine Abteilung, kein Anmeldename; mindestens zwei Zeichen |

**Ohne Fund geprüft:** Pflegen je Art (Software nur „Software verwalten“, Laufwerke und Teams nur „IT-Bestand bearbeiten“) auch beim Eintragen und Zuordnen von Stellen; Stellen-Suche nur für Pflegende; Link in den Stellenplan nur mit `Bestand.*` (Liste, Software, Live-Baustein); fremde `person_id` 404, Zuordnen an einer Stelle 422, unbekannte Stelle 422; strenge Prüfung von `position_id`; Mehrfachaktionen (gleiches Ziel 422, Doppelte fallen weg, fremde Arten „keine Berechtigung“); 8 parallele Einträge derselben Stelle: einmal 201, sonst 409; Löschsperre einzeln, in der Lizenzverwaltung, beim Abgleich mit der Personalliste; Zusammenführen nimmt die Zuständigkeiten mit; Migration (eine Stelle → Stelle, mehrere oder keine → Hinweis, Doppelte weg, Rückweg); CSRF 403.

## Stand je ASVS-Kapitel (5.0.0)

| Kapitel | Stand | Umsetzung und Belege |
|---|---|---|
| V1 Encoding und Sanitization | erfüllt | Steuerzeichen der Schreibrichtung in JSON-Anfragen abgelehnt, in Texten aus anderen Systemen entfernt (`core/hidden_chars.py`), React-Ausgabe als Text, Doku als JSON mit Positivliste (`doku/content.py`), Mermaid-Diagramme mit `securityLevel: "strict"` nur als Bild (`<img>`, kein HTML im DOM), auch das gemeinsame Dokument der Live-Bearbeitung trägt nur Eigenschaften des Editors (P5), HTML aus Mails und Microsoft-Texten vor dem Speichern in Text umgewandelt, CSV/xlsx gegen Formeln, ORM; Tests `test_doku.py`, `test_safe_cell` |
| V2 Validierung und Geschäftslogik | erfüllt | Pydantic mit Längen und Wertebereichen, Höchstgröße jedes Anfragekörpers (E8), Statuswechsel mit Ausgangsprüfung (409), Grenzen für Doku-Inhalt, Rate-Limits |
| V3 Web-Frontend | erfüllt | strikte CSP ohne `unsafe-inline`, `frame-ancestors 'none'`, Links nur https/mailto/intern ohne Backslash (E1), Service Worker ohne `/api` |
| V4 API und Web-Services | erfüllt | Rollenprüfung je Endpunkt, Origin-Prüfung, OpenAPI aus, `no-store`, WebSocket mit Origin- und Rechteprüfung |
| V5 Dateien | erfüllt | Typ am Dateianfang, Größengrenzen, Ablage außerhalb des Webroots unter Zufallsnamen, Download mit `Content-Disposition` und `nosniff`, Vorschau nur in Sandbox |
| V6 Authentifizierung | erfüllt | nur Entra ID, keine Passwörter in der Werkbank, MFA über Conditional Access (Betreiber) |
| V7 Sitzungen | erfüllt | serverseitig, 256-Bit-Token, Hash in der DB, Leerlauf 30 min, höchstens 8 h, neue Sitzung je Anmeldung, Abmelden nur per POST (P2) |
| V8 Autorisierung | erfüllt | serverseitig je Anfrage und je Objekt geprüft, Rechte je Projekt (E7); Rechte vergeben nur mit frischer Anmeldung (E2, E9) |
| V9 Self-contained Tokens | erfüllt | ID-Token direkt vom Token-Endpunkt (TLS), MSAL prüft die `nonce`, die Werkbank `tid`, `iss`, `aud`, `exp` und `nbf` (`token_matches`); die Signatur bleibt nach OpenID Connect Core 3.1.3.7 ungeprüft; keine eigenen JWTs, Sitzung ist ein Referenz-Token |
| V10 OAuth und OIDC | erfüllt | Authorization Code Flow mit PKCE, vertraulicher Client, `state`/`nonce` einmalig, feste Redirect-URI, Tokens nur serverseitig (Gerätezuordnung verschlüsselt) |
| V11 Kryptografie | erfüllt | Zufall aus `secrets`, SHA-256 für Sitzungs-Hashes, Fernet für gespeicherte Schlüssel (`settings_key` als Docker-Secret), keine eigene Kryptografie |
| V12 Sichere Kommunikation | teilweise | TLS und HSTS am Reverse Proxy (Betreiber); ausgehend nur https mit Zertifikatsprüfung |
| V13 Konfiguration | erfüllt | Secrets als Docker-Secrets, Test-Anmeldung und Test-Pfade nur in Testumgebungen eingebunden (E3, E10), Container ohne Root und schreibgeschützt, Lieferkette gepinnt und geprüft |
| V14 Datenschutz | erfüllt | `no-store` für API-Antworten, keine Fachdaten im Browser-Speicher, IP im Audit-Log gekürzt, Aufbewahrungsfristen |
| V15 Sicheres Programmieren und Architektur | erfüllt | Module mit eigener Rechteprüfung, Positivlisten, Abhängigkeiten mindestens 7 Tage alt, CodeQL, Semgrep, Trivy, Betterleaks |
| V16 Logging und Fehlerbehandlung | erfüllt | Audit-Log nur anhängend (Trigger), Anmeldung, Ablehnung, Abmeldung, Rechte, Exporte; keine Tokens im Log; Fehler ohne Interna |
| V17 WebRTC | nicht zutreffend | keine WebRTC-Funktionen |

## Dokumentierte Sicherheitsentscheidungen

- **Sitzungen:** Leerlauf 30 Minuten, höchstens 8 Stunden; frische Anmeldung (höchstens 15 Minuten alt) für Schreibzugriffe in der Verwaltung, für Berechtigungen und für das Vergeben von Rechten in Ticket-Bereichen, Doku-Arbeitsbereichen und IT-Projekten (Mitglieder, Rechte, „nur für Mitglieder“).
- **Fehlversuche und Last:** Kein eigenes Passwort, Fehlversuche begrenzt Entra. Die Werkbank begrenzt je IP und Minute: Anmeldung und Bestätigungs-Link 60, API 600, Exporte 10, Internet-Abfragen der IT-Tools 300. Jeder Anfragekörper ist auf 8 MB begrenzt (`REQUEST_BODY_MAX_MB`); Datei-Endpunkte haben die Grenzen unter „Dateien“.
- **Dateien:** Ticket-Anhänge je Bereich einstellbar (Standard 15 MB, höchstens 50 MB), Typen per Positivliste, nie HTML/SVG; Belege PDF bis 15 MB; Projektdokumente PDF bis 20 MB; Grundrisse PNG/JPEG/WebP bis 10 MB; Fotos je Rack-Modell PNG/JPEG/WebP bis 1 MB; Bilder in Doku-Seiten PNG/JPEG bis 3 MB, je Seite 100 Bilder und 50 MB, Hochladen höchstens 60 Sekunden; Branding PNG/WebP bis 256 KB; Excel-Import bis 10 MB; CSV-Import bis 5 MB je Datei, 10 MB und 20 000 Zeilen zusammen, ZIP nur ohne Verschachtelung.
- **Rollen:** Verwaltung nur über die Admin-Gruppe in Entra. Die übrigen Rechte sind Stufen je Bereich in der Werkbank. Tickets brauchen eine Stufe und eine Rolle im Bereich, Doku den Rechten im Arbeitsbereich.
- **Schützenswerte Daten:** Tickets und Anhänge (Personen, Inhalte von Mails), IT-Budget mit Verträgen und Belegen, Doku-Inhalte, Tenant-Einstellungen, gespeicherte Zugangsschlüssel (NetBox, Zabbix, FortiGate, FortiAnalyzer, KI, SMTP, Admin-Token der Gerätezuordnung, verschlüsselt).
- **Protokollierung:** Anmeldungen, Ablehnungen, Abmeldungen, Rechteänderungen, Verwaltung, Exporte und Fehler der Hintergrundaufträge kommen ins Audit-Log. Aufbewahrung nach Einstellung (Standard 90 Tage), Einträge unter 30 Tagen sind nie löschbar. Keine Tokens, Passwörter oder Sitzungskennungen im Log.
- **Abmeldung:** nur per POST; keine Front-Channel-Abmeldung von Entra.
- **Datensicherung (ab 0.126.0):** Sicherungen von Datenbank und Dateien sind mit GnuPG verschlüsselt (OpenPGP, AES-256, S2K mit SHA-512 und hoher Iterationszahl); die Passphrase ist das eigene Docker-Secret `backup_key`, getrennt von `settings_key` und nie in der Datenbank. `info.json` enthält nur Version, Revision, Größen und Prüfsummen. Einstellen und „Jetzt sichern“ nur für Admins mit frischer Anmeldung, im Audit-Log; Zurückspielen nur per Kommando auf dem Server, nicht über die Oberfläche. Kommandos laufen ohne Shell mit festen Argumenten, das Datenbank-Passwort nur in der Prozessumgebung. Wiederherstellen prüft Prüfsummen und Schlüssel vorher und spielt die Datenbank in einer Transaktion ein; tar wird mit dem Filter `data` entpackt (keine Pfade außerhalb, keine Gerätedateien).

- **Projekte nur für Mitglieder (ab 0.231.0):** Für Nicht-Mitglieder gibt es sie nicht, auch nicht in Listen, Suche und Auswahl. Ausnahmen: die Projekte-Verwaltung und das IT-Budget. Wer Rechte im IT-Budget hat, sieht Name und Status aller Projekte, weil er Posten zuordnet und der Name am Posten steht.
- **Profil einer Person:** Name, Abteilung, Funktion, Mailadresse, Telefon und ob das Konto aktiv ist, sehen alle angemeldeten Personen, wie im Adressbuch von Microsoft 365. Was eine Person in einzelnen Bereichen betrifft, zeigen nur die Bereiche mit ihren eigenen Rechten.
- **Bestätigungs-Link der Ausgabe:** einziger fachlicher Pfad ohne Anmeldung. Zufallswert mit 256 Bit, nur als Hash gespeichert, 14 Tage und einmal gültig; die Nachricht geht nur an die Mailadresse bzw. den persönlichen Teams-Chat der Person aus Entra.
- **Verbindungen zu eigenen Systemen:** Adressen für NetBox, Zabbix, FortiGate, FortiAnalyzer, NetBird, CrowdSec, KI und SMTP dürfen intern sein (dafür sind sie da); nur Admins mit frischer Anmeldung tragen sie ein (P6). Die NetBird-Prüfung ruft die Dienste und Ziele ab, die in NetBird eingetragen sind.
- **Gespeicherte Szenarien des ACL-Simulators (ab 0.236.0):** nur für die eigene Person, höchstens 100 je Person und 1 MB je Szenario, im Audit-Log ohne Inhalte; gelöscht mit dem Entra-Konto, bei deaktiviertem Konto nach 30 Tagen.

## Offene Punkte

1. **Betreiber:** HSTS und TLS am Reverse Proxy, MFA und „Zuweisung erforderlich“ in Entra, Secrets als Docker-Secrets.
2. E2E-Tests über HTTPS (auch WebKit), HSTS prüfen.
3. Objektberechtigungen bei jedem neuen Modul erneut prüfen.
4. **Betreiber:** Auch am Reverse Proxy die Größe von Anfragen begrenzen (höchstens die größte Datei, 50 MB), damit große Anfragen die Werkbank gar nicht erst erreichen.
5. Tabellenzellen: Die Ausrichtung (`align`) kennt nur der Editor; der Server speichert sie nicht im geprüften Inhalt. Kein Sicherheitsthema, bei Gelegenheit angleichen.

> Diese Prüfung ersetzt keinen externen Penetrationstest. Nach größeren Änderungen wiederholen; dabei die Funde oben gegenprüfen.
