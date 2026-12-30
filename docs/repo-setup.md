# Einrichtung des GitHub-Repositorys

Das Repository [`extrempro/werkbank`](https://github.com/extrempro/werkbank) ist **öffentlich**.
Diese Seite listet, was bereits eingerichtet ist und was noch von Hand in den GitHub-Einstellungen zu tun ist.
Repository-Einstellungen können nur Personen mit Admin-Rechten ändern, Claude kann sie nicht setzen.

## Stand

| # | Schritt | Status |
|---|---|---|
| 1 | Repository angelegt (öffentlich) | ✅ erledigt |
| 2 | Grundgerüst als erster Commit auf `main` | ✅ erledigt |
| 3 | Secret Scanning und Push Protection | ✅ aktiv (Standard bei öffentlichen Repos) |
| 4 | Beschreibung und Topics | ⚠️ Text und Topics unten sind neu, in GitHub noch eintragen |
| 5 | Actions-Berechtigungen | ✅ erledigt |
| 6 | Branch Protection (Ruleset) für `main` | ✅ erledigt |
| 7 | Private vulnerability reporting | ✅ erledigt |
| 8 | Dependabot alerts und security updates | ✅ erledigt |
| 9 | Platzhalter ersetzen (Copyright-Inhaber, Kontakt) | ✅ erledigt |

## 4. Beschreibung und Topics

Repository-Startseite → Zahnrad bei **About**:

- Beschreibung: `Werkbank – Open-Source-Plattform für IT-Abteilungen: Microsoft 365, IT-Bestand mit Netz und Racks, Monitoring, Tickets, Doku, Budget und Projekte. Selbst betrieben, auf Deutsch.`
- Topics: `microsoft-365`, `entra-id`, `configuration-management`, `drift-detection`, `it-asset-management`, `ipam`, `dcim`, `network-monitoring`, `ticketing`, `documentation`, `fastapi`, `react`, `pwa`, `docker`, `self-hosted`

## 5. Actions-Berechtigungen

Settings → Actions → General:

- **Actions permissions:** Actions erlauben (alle oder auf GitHub- und verifizierte Actions beschränken)
- **Workflow permissions:** „Read repository contents and packages permissions“ (Workflows fordern Schreibrechte einzeln an)
- **Fork pull request workflows from outside collaborators:** „Require approval for all external contributors“. Wichtig bei einem öffentlichen Repo, damit fremde PRs nicht ungeprüft Workflows starten.

## 6. Branch Protection für `main`

Settings → **Rules** → Rulesets → **New branch ruleset**:

| Einstellung | Wert |
|---|---|
| Name | `main schützen` |
| Enforcement status | Active |
| Target branches | Include default branch |
| Restrict deletions | an |
| Block force pushes | an |
| Require linear history | an |
| Require a pull request before merging | an |
| Required approvals | siehe Hinweis |
| Require status checks to pass | an, Checks siehe unten |

**Hinweis zu Freigaben:** GitHub erlaubt nicht, den eigenen Pull Request freizugeben. Wenn du allein arbeitest, setze „Required approvals“ auf **0**. Der PR bleibt Pflicht, und die Checks müssen grün sein. Sobald eine zweite Person mitarbeitet: **1**.

**Status-Checks:** GitHub bietet sie erst zur Auswahl an, nachdem sie einmal gelaufen sind. Eintragen:

- `Dokumentation vorhanden`
- `Backend (Lint, Typen, Tests)` (fasst Lint und alle Teile der Tests zusammen; die einzelnen Teile nicht eintragen)
- `Docker-Deployment (Build, Start, Smoke-Test)`
- `Semgrep (statische Analyse, XSS)`
- `Betterleaks (Secrets)`
- `Trivy (Abhängigkeiten, Konfiguration, Secrets)`
- `Trivy (Docker-Image)`
- `CodeQL`
- `Frontend (Lint, Typen, Tests, Build)`
- `E2E, Barrierefreiheit, Lighthouse` (fasst alle E2E-Teile und Lighthouse zusammen; die einzelnen Teile nicht eintragen)
- `Sicherheitskritische Pfade`
- `DAST (ZAP Baseline)`
- `DAST (ZAP, angemeldet) (admin, Werkbank.Admin)`
- `DAST (ZAP, angemeldet) (werkzeuge, Tools.User)`

Alle sind im Ruleset als Pflicht eingetragen (Stand 30.12.2026).

## 7. Private vulnerability reporting

Settings → **Code security** (bzw. „Advanced Security“) → **Private vulnerability reporting** → Enable.
Damit funktioniert der Link „Sicherheitslücke melden“ aus den Issue-Vorlagen und aus `SECURITY.md`.

## 8. Dependabot

Settings → **Code security**:

- **Dependabot alerts**: Enable
- **Dependabot security updates**: Enable
- Versions-Updates laufen bereits über `.github/dependabot.yml`

**Code scanning:** Hier **kein** „Default setup“ für CodeQL aktivieren. `.github/workflows/codeql.yml` ist das „Advanced setup“, beides zusammen führt zu Konflikten.

## Python-Abhängigkeiten

Die Python-Pakete des Backends stehen mit festen Versionen und Hashes in `backend/uv.lock`. Docker-Image und CI installieren nur von dort (`uv export … | pip install --require-hashes`); `uv lock --check` in der CI meldet, wenn `pyproject.toml` und Lockfile nicht zusammenpassen. Dependabot (`package-ecosystem: "uv"`) hält das Lockfile aktuell, mit 7 Tagen Wartezeit.

Nach einer Änderung an `pyproject.toml` das Lockfile von Hand neu erzeugen, mit derselben uv-Version wie in Dockerfile und CI. Nur Versionen, die mindestens 7 Tage alt sind, nimmt uv von selbst (`[tool.uv] exclude-newer = "7 days"` in `pyproject.toml`):

```
cd backend
uvx uv@0.13.8 lock
```

## Releases

Keine Einrichtung nötig. Sobald ein PR mit einer neuen Version in `main` gemergt ist, legt `.github/workflows/release.yml` den Tag `vX.Y.Z` und das Release mit dem Abschnitt aus `CHANGELOG.md` an. Vorher baut er das Image und legt es in die GitHub-Registry; erst wenn es dort liegt, erscheint das Release. Ist ein Lauf rot, fehlt das Release: den Lauf unter „Actions“ erneut starten. Ein von Hand gepushter Tag erzeugt ebenfalls ein Release. Der Workflow braucht dafür Schreibrechte auf Inhalte; er fordert sie selbst an (`contents: write`).

## Deployment

Siehe [`deploy/README.md`](../deploy/README.md). Für ein öffentliches Repository braucht ein Git-Sync keinen Zugangstoken.
