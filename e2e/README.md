# End-to-End-Tests

Werkzeuge: **Playwright** mit **axe-core** (Barrierefreiheit nach WCAG 2.2 AA) und **Lighthouse CI**.

Je Bereich gibt es eine oder mehrere Dateien `tests/<bereich>.spec.ts`; der Name sagt, worum es geht. Die wichtigsten:

| Tests | Inhalt |
|---|---|
| `login`, `navigation`, `mobile`, `konto`, `darstellung` | Anmelden und Abmelden, Menü je Recht, Bedienung am Handy, Konto, Hell und Dunkel |
| `pwa`, `neue-version` | Manifest, Offline-Seite, keine API-Daten im Cache, Hinweis auf eine neue Version |
| `m365`, `evergreen`, `lizenz*`, `geraete` | Microsoft 365; die Konfiguration nur im leeren Zustand, weil die Testumgebung keinen Tenant hat |
| `bestand*`, `eintritt*`, `austritte`, `software`, `standorte-*`, `statistik`, `zustaendigkeiten*` | IT-Bestand |
| `netz`, `ip-adressen`, `vlan-abgleich`, `racks*`, `topologie`, `access-points`, `austausch` | Netz, Racks und Kabel, Import und Export |
| `monitoring*`, `fortigate`, `netbird*` | IT-Monitoring |
| `tickets*`, `doku`, `budget*`, `projekte*`, `it-tools`, `acl-simulator` | die übrigen Bereiche |
| `aufgaben`, `suche`, `benachrichtigungen`, `verwaltung`, `handbuch`, `neuigkeiten` | gemeinsame Funktionen |

Gemeinsame Hilfen: `tests/helpers.ts` (Anmelden, axe-core, Abstände), `tests/shared.ts` (Sperre für Tests mit gemeinsamem Zustand). Bilder für die Neuigkeiten macht `scripts/neuigkeiten-bild.mjs`.

- **Geräteprofile:** Desktop, Tablet (iPad), Handy (iPhone). Tablet und Handy laufen vorerst als Chromium-Emulation. Echte WebKit-Tests folgen, sobald die Testumgebung HTTPS hat.
- **Anmeldung:** Test-Login, nur aktiv bei `ENVIRONMENT=test` und `ENABLE_TEST_LOGIN=true`
- **Lighthouse:** Mindestwerte in `lighthouserc.json` (Barrierefreiheit und Best Practices ≥ 95, Performance ≥ 85 als Warnung)

## Lokal ausführen

```bash
# im Wurzelverzeichnis: App im Testmodus starten (siehe .github/workflows/ci.yml, Job E2E)
cd e2e
npm ci
npx playwright install chromium
npx playwright test
npx lhci autorun
```

## Abhängigkeiten

`package.json` erzwingt über `overrides` sichere Versionen von Unterpaketen, für die die Werkzeuge selbst noch keine Aktualisierung liefern:

| Paket | Grund |
|---|---|
| `basic-ftp` ≥ 6.2.6 | Lücken mit hoher Schwere (Denial of Service) in älteren Versionen, eingebunden über Lighthouse CI → proxy-agent → get-uri |

Die CI prüft die E2E-Werkzeuge mit `npm audit --audit-level=high`.
