# Gebrauchstauglichkeit – ISO 9241

Prüfung bei jedem größeren Feature und vor jedem Minor-Release. Grundlage: ISO 9241-110 (Interaktionsprinzipien) und ISO 9241-11 (Effektivität, Effizienz, Zufriedenstellung).

Status: ✅ erfüllt · ⚠️ teilweise · ❌ offen

**Stand:** 16.12.2026, Prüfung mit Version 0.289, Korrekturen bis 0.293.0 – Expertenprüfung (Durchsicht aller Seiten am PC mit 1440 px und am Handy mit 390 px, Testumgebung mit erfundenen Daten, Rolle mit allen Rechten). Ein Test mit Menschen steht noch aus (siehe „Nutzertest“).

## ISO 9241-110 – Interaktionsprinzipien

| Prinzip | Prüffrage | Status | Notiz |
|---|---|---|---|
| Aufgabenangemessenheit | Kann jede Rolle ihre Aufgabe ohne unnötige Schritte erledigen? Führt „Meine Aufgaben“ direkt zum Ziel? | ⚠️ | Aufgaben führen gefiltert zum Ziel, Mehrfachbearbeitung und Prüfblatt sparen Schritte. Am Handy lagen Filter, Gruppieren und Sortieren vor dem ersten Treffer (U9, behoben), die Benachrichtigungen hatten über 200 Felder auf einer Seite (U10, behoben). Offen: ob die Aufgaben je Rolle wirklich ohne Umwege gehen, zeigt erst der Nutzertest. |
| Selbstbeschreibungsfähigkeit | Ist jederzeit klar, wo man ist, was der Status bedeutet und was als Nächstes passiert? | ⚠️ | Modul-Label, Überschrift, Info-Symbole und Hilfe je Seite sind überall da. Gleichnamige Seiten („Übersicht“ 6×, „Einstellungen“ 5×) tragen in persönlichen Listen jetzt ihre Gruppe (U7), ein grünes „Alles geprüft“ ohne Abruf ist behoben (U2). Die Seitentitel selbst bleiben kurz, der Bereich steht im Modul-Label. |
| Erwartungskonformität | Sehen gleiche Dinge gleich aus und verhalten sich gleich (siehe `design.md`)? | ⚠️ | Gemeinsame Bausteine mit Tests für Knöpfe, Zurück-Links, Personen, Listen. Abweichungen gefunden und in 0.289.2 behoben: Audit-Log mit Knopf „Anzeigen“ statt Sofortfilter, Brotkrume statt Zurück-Link, eigenes Suchfeld bei den IT-Tools, Sortieren in zweiter Zeile (U1, U5, U6). |
| Erlernbarkeit | Kommen BR und GF ohne Schulung zurecht? Gibt es Hinweise beim ersten Mal? | ⚠️ | Handbuch je Rolle, Info-Symbole, „Was ist neu“. Ob BR und GF ohne Hilfe zurechtkommen, ist ungeprüft (Nutzertest). |
| Steuerbarkeit | Kann man abbrechen, zurückgehen, Bewertungen zurücksetzen? | ✅ | Zurück-Links, Esc und Zurück schließen Blätter, „Filter aufheben“, „Wieder öffnen“ bei „Bewusst so gelassen“, Auswahl in der Adresse. Seit 0.293.0 fragen die Verwaltungsseiten nach, bevor ungespeicherte Änderungen verloren gehen (U11). |
| Robustheit gegen Benutzungsfehler | Werden Fehler verhindert (deaktivierte Buttons mit Begründung, Bestätigung bei Tragweite)? Sind Fehlermeldungen hilfreich? | ⚠️ | Bestätigungsdialog mit Vorschau für jede Aktion mit Folgen, Zahl eintippen ab 50 Einträgen. Hinweise ohne Weg zur Lösung und leere Listen ohne nächsten Schritt sind in 0.289.2 behoben (U3, U4); mehrere Speichern-Knöpfe auf einer Verwaltungsseite sind jetzt mit „nicht gespeichert“ und Rückfrage abgesichert (U11). |
| Benutzerbindung | Ist die Oberfläche ruhig, klar und angenehm? Werden Rückmeldungen gegeben? | ⚠️ | Ruhige Gestaltung, Rückmeldungen immer sichtbar, Hell/Dunkel, Farbthemes. Doppeltes auf der Startseite ist entfernt (U12). Lange Menüs in M365 und IT-Monitoring sind nur teilweise gekürzt (U8). |

## Funde der Prüfung vom 16.12.2026

| # | Fund | Prinzip | Stand |
|---|---|---|---|
| U1 | Audit-Log: Spalten zerquetscht, Details als Rohdaten, Filter erst mit „Anzeigen“, Modulliste unvollständig | Erwartungskonformität | behoben in 0.289.2 |
| U2 | Startseite meldet „Alles geprüft“, obwohl der Abruf nie lief | Selbstbeschreibung | behoben in 0.289.2 |
| U3 | Hinweis „nicht eingerichtet“ in der M365-Übersicht ohne Link | Robustheit | behoben in 0.289.2 |
| U4 | Leere Listen unterscheiden nicht „noch nichts da“ und „Filter blendet alles aus“, kein nächster Schritt | Robustheit | behoben in 0.289.2 (`EmptyList`) |
| U5 | Brotkrume statt Zurück-Link (Benachrichtigungen), eigenes Suchfeld (IT-Tools) | Erwartungskonformität | behoben in 0.289.2 |
| U6 | Sortieren rutscht hinter weitere Filter in eine zweite Zeile | Erwartungskonformität | behoben in 0.289.2 |
| U7 | Gleichlautende Seitennamen, „Abgleich“ neben „Abgleich Personalliste“ | Selbstbeschreibung | behoben in 0.290.0 (Gruppe als Zusatz in persönlichen Listen, „Abgleich mit Entra“) |
| U8 | Lange Menüs, auch für nicht eingerichtete Verbindungen | Benutzerbindung | teilweise in 0.290.0: M365 mit eingeklappter Gruppe „Lizenzen verwalten“; nicht eingerichtete Verbindungen bleiben sichtbar (im Betrieb sind sie eingerichtet) |
| U9 | Am Handy ein Bildschirm voller Filter vor dem ersten Treffer | Aufgabenangemessenheit | behoben in 0.291.0 (Knopf „Ansicht“) |
| U10 | Benachrichtigungen: über 200 Felder, langer Einleitungstext | Aufgabenangemessenheit | behoben in 0.292.0 (Vorlagen, zugeklappte Bereiche, kurzer Text) |
| U11 | Verwaltung: lange Sammelseiten, mehrere Speichern-Knöpfe, kein Hinweis auf ungespeicherte Änderungen | Steuerbarkeit | behoben in 0.293.0 („Auf dieser Seite“ mit Stand, „nicht gespeichert“, Rückfrage beim Verlassen) |
| U12 | Startseite: „Braucht dich“ doppelt, „0 keine“, zwei Wege zu „Was ist passiert?“, „62 Tools“ ohne Nutzen | Benutzerbindung | behoben in 0.290.0 |

Nicht geprüft: Tickets (ohne Einrichtung in der Testumgebung), Verhalten mit großen Datenmengen und Ladezeiten.

## ISO 9241-11 – Messung (vor Version 1.0)

| Kennzahl | Ziel | Ergebnis |
|---|---|---|
| Effektivität: BR erfasst eine Stellungnahme ohne Hilfe | 100 % von 3 Testpersonen | noch nicht gemessen |
| Effizienz: Änderung bewerten (vom Öffnen bis gespeichert) | unter 60 Sekunden | noch nicht gemessen |
| Zufriedenstellung: kurzer Fragebogen (z. B. SUS) | Wert ≥ 75 | noch nicht gemessen |

## Nutzertest (Vorschlag)

Ein kleiner Test findet die meisten Hürden schon mit wenigen Personen. Vorschlag für die erste Runde:

**Wer:** je eine Person aus Betriebsrat, Geschäftsführung und IT, die die Werkbank noch nicht oder kaum benutzt hat. Freiwillig, ohne Bewertung der Person.

**Wo und womit:** die Testumgebung mit erfundenen Daten, am eigenen Arbeitsplatz-PC; eine Person zusätzlich am Handy. Nie eine echte Instanz.

**Ablauf je Person, etwa 30 Minuten:**

1. Kurz erklären: Geprüft wird die Werkbank, nicht du. Laut denken hilft.
2. Drei Aufgaben ohne Hilfe, jeweils mit Zeit und Ergebnis (geschafft / mit Hinweis / nicht geschafft):
   - Betriebsrat: „Gib zu einer Neuerung in Microsoft 365 eine Stellungnahme ab.“ – „Finde heraus, was sich seit deinem letzten Besuch getan hat.“ – „Stell ein, dass du Benachrichtigungen nur in der Glocke bekommst.“
   - Geschäftsführung: „Wie viel ist vom IT-Budget dieses Jahres schon ausgegeben?“ – „Finde den Vertrag mit der längsten Laufzeit.“ – „Öffne die Jahresplanung für das nächste Jahr.“
   - IT: „Bewerte eine erkannte Änderung in Microsoft 365.“ – „Gib ein Gerät an eine Person aus.“ – „Finde im Audit-Log deine eigene Anmeldung von heute.“
3. SUS-Fragebogen (10 Fragen, Skala 1–5), danach zwei offene Fragen: „Was war am schwersten?“ und „Was hat dir gefallen?“.

**Festhalten:** nur Rolle, Aufgabe, Zeit, Ergebnis, Stellen mit Zögern und der SUS-Wert. Keine Namen, keine Aufnahmen von Bildschirm oder Stimme. Ergebnisse als neue Funde (U…) in diese Datei, die Kennzahlen oben eintragen.

**Danach:** Funde nach Häufigkeit und Schwere ordnen, in PRs beheben und die Messung vor Version 1.0 wiederholen.
