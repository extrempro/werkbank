# Mitarbeit an der Werkbank

Beiträge sind willkommen: Fehlermeldungen, Ideen, Dokumentation und Code. Bitte beachte den [Verhaltenskodex](CODE_OF_CONDUCT.md).

- **Fehler und Ideen:** als Issue mit der passenden Vorlage
- **Sicherheitslücken:** nie als Issue, siehe [`SECURITY.md`](SECURITY.md)
- **Größere Änderungen:** bitte zuerst ein Issue öffnen und abstimmen, bevor du Zeit investierst
- **Lizenz:** Mit deinem Beitrag stimmst du zu, dass er unter der [MIT-Lizenz](LICENSE) dieses Projekts veröffentlicht wird.
- **Keine internen Daten:** keine echten Hostnamen, Tenant-IDs, Firmen- oder Personennamen in Code, Tests oder Screenshots, und nichts, was Rückschlüsse auf Betreiber, Personen oder Standorte erlaubt (Orte, Gebäude, Hausbegriffe, Verweise auf interne Entwürfe oder Dokumente)

## Ablauf

Für externe Beiträge: Repository forken und den PR aus deinem Fork stellen. Für Mitglieder des Projekts:

1. Aktuellen Stand holen: `git switch main && git pull`
2. Branch anlegen: `git switch -c feature/kurze-beschreibung`
3. Änderungen machen, Tests lokal ausführen
4. Commits nach Conventional Commits
5. Branch pushen: `git push -u origin feature/kurze-beschreibung`
6. Pull Request gegen `main` öffnen (Vorlage ausfüllen)
7. Merge erst nach Freigabe und grünen Prüfungen

Direkte Pushes auf `main` sind gesperrt.

## Branch-Namen

| Präfix | Wofür |
|---|---|
| `feature/` | neue Funktion |
| `fix/` | Fehlerbehebung |
| `security/` | Sicherheitskorrektur |
| `docs/` | nur Dokumentation |
| `chore/` | Wartung, Abhängigkeiten, CI |

## Commit-Nachrichten

[Conventional Commits](https://www.conventionalcommits.org/de/), Beschreibung auf Deutsch:

```
feat(evergreen): BR-Beschluss im Auftrag erfassen
fix(m365): entfernte Einstellungen bei Teilabruf nicht melden
docs: Datenschutzkonzept ergänzt
```

## Versionen und Release Notes

- SemVer: `MAJOR.MINOR.PATCH`
- Jede Änderung kommt in `CHANGELOG.md`.
- Jeder PR, der die Anwendung ändert, hebt die Version an (Funktion → Minor, Fehlerbehebung → Patch) und legt im `CHANGELOG.md` den Abschnitt `## [X.Y.Z] – JJJJ-MM-TT` an. Die Version steht in `frontend/package.json`, `e2e/package.json`, `backend/pyproject.toml` und `backend/werkbank/__init__.py`. Dazu ein Eintrag in `frontend/src/release-notes.ts` für die Seite „Neuigkeiten“. PRs nur am Repository (CI, Tests, Doku) bleiben unter „Unveröffentlicht“.
- Nach dem Mergen legt der Workflow `release.yml` den Tag `vX.Y.Z` und das GitHub Release mit dem Abschnitt aus `CHANGELOG.md` an. Gibt es das Release schon oder fehlt der Abschnitt, passiert nichts.
- Ein Tag von Hand (`git push origin vX.Y.Z`) funktioniert weiterhin; der Workflow erstellt dann das Release dazu.

## Pull Requests

- Eine Sache pro PR, möglichst klein.
- Alle Prüfungen grün: Lint, Tests, E2E, Barrierefreiheit, Lighthouse, Docker, ZAP (DAST), CodeQL, Semgrep, Betterleaks, Trivy, „Sicherheitskritische Pfade“.
- Bei neuen Screens: Designrichtlinie, WCAG-Checkliste und ISO-9241-Checkliste durchgehen.
- Bei sicherheitsrelevanten Änderungen: ASVS-Nachweis aktualisieren.
- Bei neuen personenbezogenen Daten: Datenschutzdokument aktualisieren.

## Lokale Entwicklung

Voraussetzungen: Python 3.14, Node.js 26, Docker. Wo was im Code liegt, steht in [`docs/module.md`](docs/module.md).

```bash
# Backend: Lint, Typen, Tests (die Tests mit Datenbank brauchen PostgreSQL, siehe .github/workflows/ci.yml)
cd backend && pip install -e ".[dev]"
ruff check . && ruff format --check . && mypy . && pytest

# Frontend: Lint, Typen, Tests, Build
cd frontend && npm ci
npm run lint && npm run typecheck && npm test && npm run build

# Ganze Anwendung aus dem ausgecheckten Stand starten (Test-Login statt Entra)
cp deploy/.env.example deploy/.env
sed -i -e 's#^PUBLIC_URL=.*#PUBLIC_URL=http://localhost:8080#' \
  -e 's#^ENVIRONMENT=.*#ENVIRONMENT=test#' -e 's#^ENABLE_TEST_LOGIN=.*#ENABLE_TEST_LOGIN=true#' deploy/.env
./deploy/test-secrets.sh deploy/secrets
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.build.yml --env-file deploy/.env up -d --build --wait

# E2E-Tests gegen die laufende Anwendung
cd e2e && npm ci && npx playwright install chromium && npx playwright test
```

Die CI in `.github/workflows/ci.yml` ist die maßgebliche Beschreibung der Schritte. Sie läuft für jeden Pull Request; einen Branch ohne Pull Request prüfst du über Actions → CI → „Run workflow“. Der Workflow „Lockfile und Formatierung“ korrigiert auf Feature-Branches Formatierung und Lockfiles selbst.

## Regeln für Claude

Siehe [`CLAUDE.md`](CLAUDE.md).
