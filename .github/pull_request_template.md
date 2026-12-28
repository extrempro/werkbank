## Was ändert sich?

<!-- Kurz beschreiben, was und warum. Bezug zur Spec (Kapitel) angeben. -->

## Art der Änderung

- [ ] Neue Funktion
- [ ] Fehlerbehebung
- [ ] Sicherheit
- [ ] Dokumentation
- [ ] Wartung / Abhängigkeiten

## Checkliste

- [ ] Tests ergänzt bzw. angepasst (Unit und E2E)
- [ ] `CHANGELOG.md` ergänzt. Ändert der PR die Anwendung: Version angehoben, Abschnitt `## [X.Y.Z]` angelegt, Eintrag in `frontend/src/release-notes.ts` (siehe `CONTRIBUTING.md`)
- [ ] Handbuch, Info-Symbole und Neuigkeiten geprüft und bei Bedarf angepasst
- [ ] Rechte serverseitig geprüft
- [ ] Keine Secrets, Hostnamen oder Tenant-IDs im Code
- [ ] Designrichtlinie eingehalten (`docs/design.md`)
- [ ] Barrierefreiheit geprüft (`docs/a11y-wcag22.md`)
- [ ] ASVS-Nachweis aktualisiert, falls sicherheitsrelevant
- [ ] Datenschutzdokument aktualisiert, falls neue personenbezogene Daten
- [ ] Service Worker: keine API-Daten im Cache, Update-Verhalten getestet
- [ ] Sicherheitskritische Pfade (`.github/sicherheitskritisch.txt`) berührt? Wenn ja: welche, Nachprüfung mit unabhängigem Prüfer, Angriffstests, Zeile in `docs/security/asvs-l2.md`
- [ ] Neue Anbindung oder neue Berechtigung bei einem anderen System in `docs/berechtigungen.md`
- [ ] Neue Daten über Personen oder neue Rechte genannt
- [ ] Keine unbehobenen oder noch nicht ausgerollten Funde im PR-Text, in Commits oder Doku
- [ ] Keine Beschreibung von Lücken oder Angriffswegen im PR-Text, in Commits oder Doku, auch nicht nach dem Beheben
- [ ] Was nicht geprüft wurde, genannt

## Screenshots (bei Oberflächenänderungen)

<!-- Desktop, Tablet, Handy -->
