# Technische Entscheidungen

Neueste oben. Je Eintrag: Entscheidung, Grund, Version bzw. Datum. Fachliche Entscheidungen stehen in [`spec.md`](spec.md), Kapitel 16.

| Datum | Entscheidung | Grund |
|---|---|---|
| 22.12.2026 | Interne DNS-Abfragen über einen eigenen kleinen Client (`network/internal_dns.py`, UDP mit TCP-Rückfall, vorhandener Abfragebau aus `tools/net.py`) statt eines Pakets wie dnspython | nur A-, AAAA-, SOA- und Typ-Fragen an zwei feste Server; Kennung und Frage werden geprüft; kein neues Paket |
| 22.12.2026 | Interne DNS-Server nur als IP-Adresse aus einer festen Liste (10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7) statt `is_private` | keine Namensauflösung vor der Frage, kein Weg zu Loopback, Link-Local oder öffentlichen Adressen (SSRF); `is_private` schließt je nach Python-Version auch Teredo und 6to4 ein |
| 22.12.2026 | DNS-Zonen in der Werkbank statt NetBox (Modul `modules/network`, Migration 0159); der Abgleich bleibt in `monitoring/dns_check.py` mit denselben Tabellen und Schlüsseln, das Soll kommt aus `net_zones`/`net_records` | bewusst gelassene Abweichungen und der Verlauf bleiben beim Umstieg erhalten; der Name des Datenfelds bleibt „netbox“, damit die Fingerabdrücke gleich bleiben |
| 22.12.2026 | Zonendatei-Parser selbst geschrieben (`network/zonefile.py`), kein neues Paket | nur ein kleiner Teil des BIND-Formats nötig; feste Grenzen (Größe, Zeilen, Einträge), `$INCLUDE` abgelehnt; weniger Abhängigkeiten |
| 22.12.2026 | Eigene Rollen `Netz.Reader`/`Netz.Editor` statt `Bestand.*` oder `Monitoring.Reader` | auf Rückfrage entschieden; Netz und DNS betreffen andere Personen als Hardware |
| 20.12.2026 | `software_contacts` gelöscht (Migration 0158) | Auf ausdrückliche Rückfrage freigegeben (20.12.2026); die Ansprechpartner stehen seit 0.297.0 in den Zuständigkeiten. Der Rückweg legt die Tabelle nur leer an; vor 0.297.0 zurück nur über eine Sicherung von vor 0158 |
| 19.12.2026 | Zuständigkeiten: ein Gegenstand je Software bzw. Laufwerk (`responsibility_subjects` mit genau einem Verweis) statt eines Verweises nach Art und ID | ganzzahlige IDs für Liste, Auswahl und Mehrfachaktionen über alle Arten; Löschen der Software oder des Laufwerks nimmt die Zuständigkeiten per Fremdschlüssel mit |
| 19.12.2026 | `software_contacts` bleibt nach der Übernahme ein Release lang stehen, ohne Fremdschlüssel auf `budget_contacts` | Rückweg mit den alten Daten möglich; die alte Tabelle sperrt das Löschen im IT-Budget nicht mehr. Löschen der Tabelle erst nach Rückfrage |
| 14.12.2026 | Reine Versionsanhebung in `package.json`, `package-lock.json`, `pyproject.toml`, `uv.lock` löst die Prüfung sicherheitskritischer Pfade nicht aus | jeder Release-PR hebt die Version; ein Sicherheitsnachweis dafür wäre Lärm. Verglichen wird der gelesene Inhalt ohne die eigene Version, im Zweifel zählt die Änderung |
| 14.12.2026 | **Semgrep bleibt**, Opengrep zurückgestellt | Probelauf mit Opengrep 2.1.0 (Signatur geprüft) und `opengrep-rules`: Regeln seit Januar 2025 ohne Pflege, vier Python-Dateien nur teilweise eingelesen (neue Syntax). Semgrep fest per Version und Digest |
| 14.12.2026 | Basis-Images und Scanner per Digest | Schutz vor ausgetauschten Images; Dockerfile und Compose hebt Dependabot; Datenbank-Dienst der CI und Scanner von Hand (Dependabot erfasst Images in Workflows nicht) |
| 14.12.2026 | DAST zunächst passiv (ZAP Baseline) ohne Anmeldung | schnell und ohne Nebenwirkungen; angemeldeter Scan je Rolle folgt (spec 16, Nr. 18) |
| 13.12.2026 | CI-Schritt „Sicherheitskritische Pfade“ prüft mit Skript und Liste aus `main`; kein `CODEOWNERS` | ein PR kann die eigene Prüfung nicht abschwächen; `CODEOWNERS` bringt bei einer einzigen Person mit Schreibrecht nichts |
| 13.12.2026 | **Schutzbedarf hoch** (spec 3.3) mit Berechtigungsnachweis, Pflichtprüfung sicherheitskritischer Pfade, DAST und externem Pentest | öffentlich erreichbar, Anwendungsberechtigungen in Graph, Zugänge zu Monitoring- und Netzsystemen |
| 13.12.2026 | **Zurück-Links statt Pfad** bleiben (`components/BackLink.tsx`) | bewusste Abweichung vom gemeinsamen Standard: Umbau aller Seiten wäre groß, der Nutzen gering |
| 13.12.2026 | Namen der Nachweise bleiben `security/asvs-l2.md` und `a11y-wcag22.md` | viele Verweise in Code, Tests und Doku; Inhalt entspricht dem Standard |
| 13.12.2026 | `.npmrc` in `frontend/` und `e2e/` mit `min-release-age=7` und `ignore-scripts=true` | Wartezeit gilt auch für `npm install` von Hand; keine Abhängigkeit braucht Installationsskripte (geprüft mit `npm query ':attr(scripts, [install])'` u. a.) |
| 13.12.2026 | SBOM (CycloneDX) und Image-Scan im Release mit dem schon festgelegten Trivy, Herkunftsnachweis mit `actions/attest-build-provenance` | kein weiteres Werkzeug nötig; Image wird vor dem Veröffentlichen geprüft |
| 13.12.2026 | Grenzen für Speicher und CPU je Dienst (Vorgabe 1 GB, 2 CPUs, über `.env` anpassbar) und Log-Rotation 3 × 10 MB | Schutz des Hosts; Logs füllen die Platte nicht |
| 13.12.2026 | Speicherfristen als Vorschlag in `datenschutz.md` (Nachweise 3 Jahre, Arbeitsstände 6–12 Monate); automatische Löschung erst nach Abstimmung mit dem DSB | Fristen sind eine Entscheidung des Betreibers |
| 13.12.2026 | CI zusätzlich täglich | neue Lücken in Abhängigkeiten fallen auch ohne Änderung auf |
