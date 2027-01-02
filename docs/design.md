# Designrichtlinie

Ziel: Jeder Screen sieht gleich aufgebaut aus und wird gleich bedient. Maßstab sind die Regeln in diesem Dokument und die bestehenden Seiten.

## 1. Seitenaufbau

```
┌───────────────────────────────────────────────────────────────┐
│ Kopfzeile: Logo · Suchfeld (Strg+K) · Glocke · Aufgaben · Konto│
├──────┬──────────────┬─────────────────────────────────────────┤
│ Be-  │ Seitenmenü   │ Modul-Label (klein, Großbuchstaben)     │
│ reich│ Bereichsname │ Titel (H1) ☆                            │
│ (Sym-│ ▾ Gruppe     │ Untertitel (ein Satz)                   │
│ bole)│   Seite   ☆  │ Filter / Reiter                         │
│      │ Menü einkl.  │ Inhalt                                  │
└──────┴──────────────┴─────────────────────────────────────────┘
```

- **Bereichsleiste** (76 px, ganz links): je Bereich ein Symbol mit Kurznamen; voller Name als Tooltip und Name für Screenreader. Abschnitte durch Linien getrennt: Start | Microsoft 365 | IT-Monitoring, IT-Bestand | IT-Budget, IT-Projekte | IT-Tools; am Fuß Verwaltung (nur Admin) und Handbuch. Ein Punkt am Symbol zeigt offene Aufgaben im Bereich (aus den Zählern von „Meine Aufgaben“). Der aktive Bereich ist hinterlegt und hat `aria-current`.
- **Seitenmenü** (256 px, wächst mit der Schriftgröße im Menü): oben der Name des Bereichs, darunter die Seiten in Gruppen. Gruppen mit Überschrift klappen auf und zu (Pfeil, `aria-expanded`); der Zustand gilt je Browser. Eine Gruppe kann anfangs eingeklappt sein (z. B. „Verwaltung“ im IT-Budget und IT-Bestand). Jede Seite hat ein Symbol aus `components/Icon.tsx`. Abstände (kompakt/normal/weiträumig) und Schriftgröße aus dem Konto gelten hier.
- „Menü einklappen“ unten im Seitenmenü lässt nur die Bereichsleiste stehen (`werkbank-navigation` im Browser). Ein Klick auf einen Bereich öffnet das Menü wieder.
- **Breite verstellen** (`components/SideResizer.tsx`): Am rechten Rand des Seitenmenüs sitzt ein Anfasser (weiß mit sechs Punkten, bei Hover, Fokus und Ziehen blau mit blauer Linie, Mauszeiger Doppelpfeil). Ziehen ändert die Breite zwischen 200 und 480 px, beim Ziehen steht die Breite daneben. Tastatur: Pfeil links/rechts je 16 px, Pos1/Ende schmal/breit; Doppelklick setzt auf die Vorgabe zurück. Die Breite gilt für alle Bereiche und steht im Browser (`werkbank-seitenleiste-breite`); ohne Eintrag gilt die Vorgabe. Nicht am Handy (dort kein Seitenmenü) und nicht bei eingeklapptem Menü.
- **Anheften:** Stern neben jeder Seite im Seitenmenü (sichtbar bei Hover und Tastaturfokus, angeheftet immer) und hinter dem Seitentitel. Der Start-Bereich zeigt „Angeheftet“ (mit Chip des Bereichs) und „Zuletzt besucht“ (letzte fünf). Die Startseite wiederholt beides nicht; dort steht vor jeder Zeile das Symbol des Bereichs, zu dem sie führt (`components/AreaIcon.tsx`).
- **Kontomenü** oben rechts (Initialen oder Bild): Konto, Release Notes, Hell/Dunkel/Automatisch, „Zuletzt besucht leeren“, Abmelden. Menü-Muster mit Pfeiltasten, Pos1/Ende; Esc schließt und gibt den Fokus zurück.
- **Schnellsuche:** Das Suchfeld in der Kopfzeile und Strg+K/⌘K öffnen einen modalen Dialog, der Seiten nach Name, Gruppe und Bereich findet und darunter die ersten Treffer aus den Inhalten zeigt (Gruppen „Seiten“ und „Inhalte“, nur mit Recht). Ohne Eingabe: „Zuletzt besucht“. Pfeiltasten wählen, Enter öffnet, Esc schließt; Fokus bleibt im Dialog und kehrt danach zurück. Kommen Inhalte dazu, bleibt der markierte Treffer markiert. „Alle Treffer anzeigen“ führt zur Seite „Suche“.
- **Handy (bis 760 px):** Bereichsleiste und Seitenmenü entfallen. Unten eine feste Leiste mit Start, Suche, Aufgaben und Menü (`safe-area-inset-bottom`). „Menü“ öffnet ein Blatt von unten (bis 86 % Höhe): erst die Seiten des aktuellen Bereichs, über „‹ Alle Bereiche“ alle Bereiche mit Symbol, vollem Namen und Punkt. Keine Sterne zum Anklicken, angeheftete Seiten nur mit kleinem Stern markiert. Die Schnellsuche füllt den Bildschirm und hat „Abbrechen“. Die Kopfzeile ist schmaler (56 px) und haftet oben; alle Tippflächen mindestens 44 px.
- Ein neuer Bereich braucht nur einen Eintrag in `areasFor` (`frontend/src/navigation.ts`): Symbol, Kurzname, Abschnitt der Leiste, Gruppen. Die erlaubten Pfade für Anheften und „Zuletzt besucht“ stehen zusätzlich auf dem Server (`backend/werkbank/core/navigation.py`).
- Unten rechts erscheint nach etwas Scrollen der Knopf „Nach oben“.
- Maximale Inhaltsbreite 1180 px (Seiten mit Liste und Detail nebeneinander bis 1400 px), Abstand zum Rand 24 px (mobil 16 px).
- **Tabelle mit Ansicht rechts** (Berechtigungen in der Verwaltung; Trenner als gemeinsame Komponente `components/SplitHandle.tsx`): kompakter Kopf in einer Zeile, Suche und Filter in einer Zeile darüber, Tabelle über die ganze Breite; die ganze Zeile ist anklickbar, der Titel ist der Verweis. Gewählt: Tabelle und Ansicht nebeneinander (Start 54 %), Breite am Trenner einstellbar (30–75 %, im Browser gemerkt), schmale Tabelle nur Nr., Titel und Status, Ansicht mit dem Symbol „schliessen“. Masken zum Anlegen und Bearbeiten stehen in derselben Ansicht. Unter 1024 px eine Karte je Eintrag (Nummer, Art, Datum klein über dem Titel, rechts Status und Betrag), gewählt nur die Ansicht mit „Zur Liste“ (Symbol „zurueck“ davor).
- **Reiter zwischen Seiten** (`components/PageTabs.tsx`, seit 0.319): Gehören mehrere Arbeitslisten zu einem Menüpunkt, stehen sie als Reiter unter der gemeinsamen Überschrift, jede mit eigener Adresse, Zahl der offenen Einträge und `aria-current` (Navigation, kein `tablist`). In `navigation.ts` hängen sie mit `pages` am Menüpunkt; `whenOpen` zeigt einen Reiter nur, solange dort etwas offen ist. Der Menüpunkt bleibt hervorgehoben und zählt alle zusammen. Reiter innerhalb einer Ansicht: `components/Tabs.tsx`.
- **Filter über Listen** (gemeinsame Komponente `components/FilterBar.tsx`): Am Computer und Tablet Suche und weitere Filter in einer Zeile, jedes Feld mit sichtbarer Beschriftung, darunter der Status als Chips mit Anzahl („Offen · 3“), dazu „Filter aufheben“. Am Handy (bis 760 px) die Suche über die ganze Breite, darunter der Status als Auswahl und „Weitere Filter“ (mit Zahl der gesetzten Filter); die weiteren Filter öffnen in einem Blatt von unten mit „Zurücksetzen“ und „Fertig“. Umschalter zwischen Ansichten (z. B. Liste und Waben) sind keine Filter und bleiben Chips. Eine zweite Gruppe Chips, etwa die Kabelart mit Strich und Symbol als Legende, steht über `chips` rechts neben dem Status, am Handy im Blatt.
- **Filter einklappen** (`components/filterFold.ts`, `components/FilterFoldButton.tsx`, seit 0.473, Vorbild: „Kabel“, auch an der DNS-Zone): Auf Seiten mit langer Liste und Reitern blendet ein Knopf rechts neben den Reitern Suche und Filter aus, am Handy nur als Symbol. Überschrift und Hauptaktion bleiben stehen. Ist etwas gefiltert, zeigt `FilterBar` „Die Liste ist gefiltert“ mit „Filter aufheben“. Gemerkt am Konto.
- **Gespeicherte Filter** (`components/SavedFilters.tsx`, an `FilterBar` über `saved`, seit 0.449): Knopf mit Stern rechts neben den Status-Chips, am Handy bei „Weitere Filter“ (Blatt von unten). Jeder Eintrag zeigt den Namen und darunter in Worten, was er einstellt; daneben umbenennen und löschen. Gespeichert wird alles, was „Filter aufheben“ zurücksetzt, auch Sortierung und Gruppierung. Der Knopf nennt den gewählten Filter und zeigt „geändert“, sobald etwas abweicht; Ändern und Löschen fragen nach. Nie von selbst anwenden und nichts beim Öffnen einer Liste einstellen, sonst fehlen unbemerkt Einträge. Gibt es einen Wert nicht mehr, bleibt er beim Anwenden weg, und eine Meldung sagt es (Gründe aus „Zu klären“ gelten weiter, auch wenn gerade nichts offen ist). Neue Liste: `list` und die Schlüssel der Felder nie wieder ändern; `text` liefert `null` für Werte, die es nicht gibt, und `undefined`, solange die Auswahl noch lädt.
- **Filter-Chips nie seitlich scrollen:** Eine Reihe aus Filter- oder Status-Chips muss ohne waagerechtes Scrollen ganz sichtbar sein. Passt sie nicht in eine Zeile, etwa in einer schmalen Spalte neben dem Grundriss, in einer Liste mit fester Breite oder am Handy, wird der Filter zur Auswahl (`<select>` mit sichtbarer Beschriftung, z. B. „Zeigen“), jede Option mit Anzahl („Freie Plätze (6)“), neben oder unter der Suche. Chips, die in die nächste Zeile umbrechen, sind nur bei höchstens zwei Zeilen erlaubt. In der gemeinsamen Filterzeile schaltet `statusSelect` an `FilterBar` den Status auf die Auswahl unter der Suche (z. B. in einer Liste mit fester Breite).
- **Listen am Handy als Karten:** Jeder Eintrag ist eine eigene Karte mit deutlichem Rahmen und Abstand. Tabellen bekommen dafür `table-cards` in einem `card-wrap` (jede Zelle mit `data-label`, die Zeilenüberschrift ist der Kartentitel), Tabellen mit Ansicht rechts (`case-table`) und Listen mit Ansicht (`case-item`) werden unter 1024 px von selbst zu Karten. Auswertungen und Matrizen (Statistik, Mehrjahresübersicht, Diagramme) bleiben Tabellen zum Wischen.
- **Einstellungsseiten:** oben das Objekt (z. B. der Ticket-Bereich, Auswahl über `ListChoice`), darunter wenige Reiter nach Aufgabe (bei Tickets: Allgemein, E-Mail, Arbeit, Pflege); jeder Reiter zeigt nummerierte Panels mit Titel, Info-Symbol und einem Satz Hinweis, Zahlen mit Einheit (`.input-unit`, z. B. „Tagen“). Verwaltung über alle Objekte auf einer eigenen Seite („Bereiche verwalten“).
- **Masken in Abschnitten:** Abschnitte mit Überschrift (`FormStep`, z. B. „Was und bei wem“, „Kosten und Laufzeit“). Nummern (`number`) nur, wenn ein Abschnitt wirklich auf dem vorigen aufbaut (Personalliste, Ausgabe von Geräten), nicht als Gliederung. Darunter eine Zusammenfassung in Worten. Felder, Auswahl und Knöpfe nach Abschnitt 8 „Masken und Suche“.
- **Liste und Ansicht** (Verleih): Suche, Status und weitere Filter oben in der Liste; die Liste steht in voller Länge und scrollt mit der Seite (kein eigener Scrollbalken, Spaltenköpfe und Gruppenüberschriften haften unter der Kopfzeile); die Ansicht daneben hat ebenfalls keinen eigenen Scrollbalken: Sie läuft mit der Seite mit und bleibt stehen, sobald ihr Ende sichtbar ist; nach oben ebenso, bis ihr Anfang wieder unter der Kopfzeile steht; passt sie ganz ins Fenster, bleibt sie oben stehen (`components/stickyPanes.ts`, gilt für alle Seiten mit Liste und Ansicht, M365-Seiten mit Detail und die Angaben im Ticket). Trefferfenster von Suche und Auswahl schweben über dem Inhalt (Abschnitt 8). Unter 1200 px ist das Seitenmenü eingeklappt wie mit „Menü einklappen“ (die Bereichsleiste bleibt; „Menü ausklappen“ öffnet es für diese Seite wieder, ohne es im Browser zu merken), unter 1100 px erst nur die Liste, gewählt nur die Ansicht mit „Zur Liste“ (Symbol „zurueck“ davor).
- **Liste nach Kategorien** (M365-Neuerungen, seit 0.144): Liste über die volle Breite, je Kategorie ein Abschnitt mit farbigem Rand links (Bereichsfarben, Name immer dabei), Überschrift als Knopf zum Auf- und Zuklappen mit Zähler und einer Zeile Zusammenfassung; jede Meldung eine eigene Karte mit Rand und Abstand auf grauem Grund, im Raster. Listeneintrag ruhig: Nummer und Status als Text mit Punkt in einer Zeile, Titel dunkel, höchstens zwei Zeilen, darunter Dienst · Art und Frist in Orange (einzige Farbe); der ganze Eintrag ist ein Link. Gewählt öffnet sich der Eintrag als eigene Seite mit Pfad oben und Blättern in der Kategorie unten.
- **Steckbrief** (oberste Karte einer Ansicht, zuerst in Evergreen): Kopfzeile klein mit Nummern, Datum und Status-Badge rechts, Titel (H2), Badges, darunter Kacheln mit Kurzangaben (Beschriftung klein in Großbuchstaben, Wert, Zusatz), die umbrechen. Eine Kachel, die Handlung verlangt, ist orange hinterlegt (Farbe der Hinweisbox „Warnung“).
- **Zeitstrahl:** Monate als Spalten, ein Balken je Phase, senkrechte Markierung „heute“ in Orange. Erledigt gefüllt (Primärfarbe), kommend umrandet, ein früherer Plan schraffiert mit gestricheltem Rand. Die Grafik ist `aria-hidden`; dieselben Angaben stehen als Liste darunter.
- **Reiter in einer Ansicht:** `role="tablist"`/`tab`/`tabpanel`, Pfeiltasten wechseln, Pos1/Ende springen, nur der gewählte Reiter ist in der Tab-Reihenfolge; gewählt mit Linie unten (3 px, Primärfarbe), mindestens 44 px hoch.
- **Info-Symbol „i“** (`components/InfoTip.tsx`, Texte in `help/terms.ts`): neben Fachbegriffen, berechneten Werten (Ist, Verfügbar, Auslastung) und Feldern mit Folgen (Soll-Wert, Kritikalität, Mitbestimmung, AVV), nicht neben Selbsterklärendem. Sichtbar ein Kreis von 16 px mit kursivem „i“, Tippfläche 24 px; geöffnet blau gefüllt. Die Erklärung geht als Blase mit Spitze zum „i“ auf (höchstens 280 px breit), legt sich über den Inhalt und öffnet nach links, wenn rechts kein Platz ist. Farben passend zur Darstellung: hell weiß mit Rahmen, dunkel etwas heller als die Fläche (`--farbe-blase…`). Inhalt: höchstens zwei Sätze, darunter „Mehr im Handbuch ›“. Bedienung per Klick, Enter oder Leertaste; Esc, Klick daneben oder zweiter Klick schließt; kein reiner Hover. Das „i“ steht in einem `dt` oder neben einer Beschriftung (`field-info`), nie in `label`, `legend`, `th` oder einer Überschrift, damit deren Name gleich bleibt.
- **Hilfe am Seitentitel:** hinter dem Titel (neben dem Stern) „Hilfe“ mit Fragezeichen-Symbol, führt zum passenden Thema im Handbuch.
- **Handbuch:** eigenes Seitenmenü mit Suche, „Übersicht“ und den Bereichen zum Aufklappen (Titel in normaler Schrift mit Zahl der Themen), darin die Teile als kleine Überschriften in Großbuchstaben und die Themen; am Handy „Alle Themen“ als Blatt von unten.
- **Bausteine im Handbuch** (`pages/handbook/HandbookBlocks.tsx`, Daten in `handbook/content.ts`): Anleitungen haben immer denselben Aufbau: wofür, „Vorher nötig“, Anlegen, Ändern und Löschen, „Häufige Fragen“. Braucht jeder Schritt ein anderes Recht, steht er als `path` mit Recht, Pflichtangaben und Verweis. Tabellen werden am Handy zu Karten. Keine Bildschirmfotos, sie veralten zu schnell.
- **Grafiken im Handbuch** (`HandbookFigures.tsx`): SVG mit Farbvariablen, je eine breite und eine schmale Anordnung, umgeschaltet nach dem Platz (Container-Query, 520 px). Alles darin steht auch als Text auf der Seite. Freiwilliges ist gestrichelt und im Namen für Screenreader „freiwillig“, anklickbare Kästen sind echte Links mit sichtbarem Fokus.
- **Emoji-Auswahl** (`components/EmojiPicker.tsx`): Knopf mit dem gewählten Emoji (leer: Smiley in Grau), 44 px, im Seitenkopf 52 px mit gestricheltem Rand. Öffnet ein schwebendes Fenster (Lage aus `floating.ts`, bis 320 px breit) mit Suchfeld (`SearchField`, ohne Trefferfenster), „Zuletzt benutzt“ und Gruppen als Raster mit acht Spalten; Pfeiltasten, Pos1 und Ende bewegen den Fokus, Enter oder Klick wählt, Esc oder Klick daneben schließt, „Emoji entfernen“ unten. Ohne Bestätigung, weil sich jedes Emoji wieder ändern lässt.
- **Bausteine in der Doku** (`modules/doku/BlockFrame.tsx`): Live-Bausteine, Inhaltsverzeichnis und Bitwarden-Einträge haben denselben Rahmen. Kopf mit Symbol in der Primärfarbe, Titel und Auswahl („Beispielbereich · offen“); beim Bearbeiten rechts die Symbole „… einstellen“ und „… entfernen“ (mit Bestätigungsdialog), keine Knopfzeile darunter. Inhalt passend zur Art (`modules/doku/LiveContent.tsx`): Tabelle mit Pillen, Kalenderblatt je Frist (rot bis 30, gelb bis 90 Tage), Balken, Karten für Personen, Angaben im Raster (Gerätekarte), Rack-Zeichnung mit „Vorn“ und „Hinten“ (große Lücken in einer Zeile „⋮“), Aufteilung eines Netzes als Balken mit Legende in Worten, Softwarekarte aus Angaben im Raster, einem Balken je Kontingent (Pille gelb ab 95 %, rot ohne freie) und Tabelle der Entra-Gruppen. Fuß bei Live-Bausteinen: „Live · Stand 21:05“, Symbol zum Aktualisieren, „N weitere zeigen“ (zuerst 5 Tickets oder Adressen, sonst 8 Zeilen; im Druck alle geladenen), „15 von 42“ und Link in den Bereich. Zustände: Platzhalter beim Laden, passender Satz ohne Treffer, Schloss ohne Rechte, gelber Hinweis mit letztem Stand bei weggebrochener Verbindung. Unter 540 px Breite des Bausteins (Container-Query) eine Karte je Zeile. Die Farbe folgt festen Werten vom Server, nie dem angezeigten Text.
- **Bild in der Doku** (`modules/doku/ImageBlock.tsx`): ohne Rahmen mit Kopf, damit es wie Teil des Texts wirkt; feine Linie, runde Ecken, weißer Grund auch im dunklen Design. Beim Bearbeiten liegt nichts auf dem Bild, solange es nicht gewählt ist. Gewählt (Klick, Tippen oder Pfeiltasten im Text) bekommt es einen Rahmen, darüber eine schwebende Leiste mit „Klein“, „Mittel“, „Volle Breite“, „Ändern“ und „Entfernen“ (`ImageBar.tsx`, am Handy die letzten beiden nur als Symbol) und an den beiden rechten Ecken Punkte zum Ziehen (`ImageResize.tsx`, Fläche 32 × 32 Pixel, mit dem Finger 44 × 44). Links gibt es keine Punkte, weil das Bild links fest steht. Der untere Punkt ist ein Schieberegler mit Pfeiltasten (WCAG 2.5.7). Beim Ziehen verschwindet die Leiste, die Breite steht im Bild, und Hilfslinien zeigen die drei Stufen. Tab führt vom Bild in die Leiste, Esc zurück in den Text. Beginnt der Text mit dem Bild, steht die Leiste darin statt darüber. Fehlt das Bild, steht dort ein gestrichelter Kasten mit der Beschreibung. Beim Lesen ist das ganze Bild ein Knopf, der es im Fenster größer zeigt.
- **Baustein „Bitwarden-Einträge“** (`modules/doku/BitwardenBlock.tsx`): gemeinsamer Rahmen mit Schlüssel-Symbol, „Zugänge in Bitwarden“ und Zahl der Einträge; je Eintrag Name fett, Hinweis darunter, rechts „Öffnen“ mit Symbol „extern“ (neues Fenster). Beim Bearbeiten je Eintrag „Bearbeiten“, Nach oben und Nach unten (Symbole), „Entfernen“ und im Fuß „Eintrag hinzufügen“. Formular im Baustein-Fenster mit `Field` (Link, Anzeigename, Hinweis); Warnung vor Passwörtern als Bestätigungsdialog.
- **Liste mit mitlaufender Detailansicht** (FortiGate: Policies, Adressen & Dienste): Tabelle in einer Box, die nur seitlich scrollt und sonst mit der Seite läuft; rechts die Detailansicht, am PC `position: sticky` unter der Kopfzeile, unter 1024 px unter der Liste (Auswahl scrollt dorthin). Die Auswahl steht in der Adresse, damit Links aus anderen Seiten eine Zeile öffnen können.
- **Stufen von Befunden** (FortiGate): „Hoch“, „Mittel“, „Hinweis“ immer als Wort in der Pille (rot, gelb, blau), nie nur über die Farbe; sortiert von hoch nach Hinweis.
- **Weg über mehrere Geräte** (FortiGate, Pfad-Analyse): nummerierte Karten je Gerät in der Reihenfolge, oben das Ergebnis als Satz; Skizzen (Topologie) immer mit derselben Angabe als Liste darunter.
- **Offene Angaben** (FortiGate): „all“, „ALL“, „any“ farbig mit Rahmen und für Screenreader „(offen)“, also nicht nur über Farbe erkennbar.
- **Plus im Baum** (Doku-Seitenbaum): kleines Plus rechts an der Zeile, am PC beim Überfahren oder mit Fokus sichtbar, ohne Maus immer (44 px). Es öffnet direkt unter der Zeile ein Feld für den Titel (`Field` mit Emoji-Knopf); Enter legt an, Esc bricht ab.
- **Auswahl mit Suche** statt langer Auswahllisten (Stellen, Arbeitsplätze, Räume, Geräte): siehe Abschnitt 8 „Masken und Suche“ (`components/ComboField.tsx`).
- Symbole nur aus `components/Icon.tsx` (24 × 24, Linie, Strichstärke 2), nie direkt im Markup und nie als Schriftzeichen (Abschnitt 3, „Symbole auf Knöpfen“).

## 2. Liste und Detail

- Desktop: Liste links (oder Tabelle oben), Detail rechts.
- Tablet und Handy: Das Detail steht unter der Liste bzw. auf einer eigenen Seite mit „Zurück“.
- Solange nichts gewählt ist, zeigt der Detailbereich auf breiten Bildschirmen einen schraffierten Platzhalter mit Hinweis (`components/Placeholder`).
- Arbeitslisten, in denen Einträge geprüft und entschieden werden (Abweichungen, Vorgänge, Befunde, Änderungen), öffnen das Fenster zum Entscheiden oder das Prüfblatt, siehe „Prüfen und entscheiden“.
- Ausnahme Blatt von rechts (FortiGate, NetBird-Peers, Zabbix-Hosts, Rack-Modelle, Lizenzverwaltung › Stellen, Kontingente und Pakete, IT-Budget › Budgetposten und Rechnungen, Access Points): Bei breiten Tabellen öffnet das Detail als modales Blatt von rechts (`useModal`: Fokus im Blatt, Esc und Klick daneben schließen, Fokus zurück). Neue Blätter über `components/DetailSheet.tsx`.
  - **Blase am Element** (Anschlüsse eines Rack-Geräts und Kassetten eines Rahmens, `modules/racks/AnchorBubble.tsx`, `.port-bubble`): Für wenige Angaben und Aktionen zu einem Teil einer Zeichnung, damit die Seite beim Klick nicht springt. Nicht modal, mit Spitze, unter dem Element, sonst darüber; reicht der Platz nirgends, wählt sie die Seite mit mehr Platz und scrollt innen; Klick auf ein anderes Element verschiebt sie, Klick daneben, Esc und ein zweiter Klick schließen, der Fokus geht zum Element zurück. Am Handy dasselbe als Blatt von unten (`.sheet`); Rückmeldungen erscheinen dann oben. Mehr Inhalt gehört ins Blatt von rechts.
  - **Mehrere hintereinander eintragen** (Kabel: `ConnectForm` in `modules/racks/CableForms.tsx`): Hauptknopf „Verbinden und nächstes“, daneben „Verbinden und schließen“. Das Fenster bleibt offen, oben steht grün, was eben eingetragen wurde, und das Nächste ist vorgewählt. Der letzte Knopf heißt ab dann „Fertig“ statt „Abbrechen“ (`closeLabel`), denn es gibt nichts mehr zu verwerfen. Zum Schluss sagt die Rückmeldung, wie viele es waren.
  - **Mit Blättern** (`paging`, seit dem Umbau im IT-Budget): fester Kopf mit „Vorige“, „N von M“, „Nächste“ (auch ↑↓, nicht aus Eingabefeldern), rechts `tools` (z. B. „Link kopieren“) und „Detail schließen“; der Inhalt scrollt dazwischen; `foot` ist die feste Knopfleiste unten mit der Hauptaktion zuerst und „Löschen“ rechts außen. Geblättert wird in der Reihenfolge der gezeigten Liste, über Gruppen hinweg (`GroupedList` gibt sie über `sheet` weiter, ohne zugeklappte Gruppen); steht der Eintrag nicht in der gefilterten Liste, fehlt „N von M“, und die Knöpfe sind gesperrt. Beim Wechsel geht der Fokus auf die Überschrift.
  - **`wide`** (höchstens 1120 px) nur, wenn etwas neben den Angaben stehen muss, z. B. der Beleg einer Rechnung; sonst 640 px. Unter 900 px steht beides untereinander, die Angaben zuerst.
  - Das Wichtigste groß zuerst (z. B. „noch frei“), jede Angabe nur einmal. Bearbeiten öffnet den Dialog über dem Blatt.
- Ausgewähltes Element sichtbar markiert (Rahmen bzw. Hintergrund **und** `aria-current`).
- Gruppieren und Sortieren: siehe „Sortieren und Gruppieren“; am Handy sortiert nur die Auswahl, weil die Spaltenköpfe fehlen.
- Ausnahme Gerätezuordnung: Das Detail öffnet als modale Seitenleiste von rechts (am Handy volle Breite), der Scan als Dialog in drei Schritten (am Handy bildschirmfüllend), weil beide Abläufe vor allem am Handy neben dem Gerät laufen. Am Handy Karten statt Tabelle; der Fortschritt steht als vier Striche neben dem Status-Badge.

### Aufbau einer Listenseite

Die Liste soll so weit oben beginnen wie möglich. Reihenfolge von oben:

1. **Kopf** (`components/ListHead.tsx`): Titel, höchstens ein Satz, ein Hauptknopf. Seltenes steht hinter „…“ (`MenuButton`). Keine Kacheln mit Zahlen, die schon an Reitern oder Filtern stehen.
2. **Zu klären** (`TodoPanel`), nur wenn etwas offen ist.
3. **Reiter** mit Anzahl, wo es mehrere Ansichten gibt, rechts daneben „Filter einklappen“ (siehe „Filter einklappen“). Ohne Reiter oder bei kurzen Listen entfällt der Knopf.
4. **Filterkasten** (`FilterBar`): Suche, Auswahlen und Sortieren in einer Zeile, darunter Chips.
5. **Liste** mit Trefferzahl.

- **Typen als Marke:** Gibt es wenige feste Arten, steht jede als Marke (`components/TypeTag.tsx`) mit Symbol, Farbe und Text, in der Liste, im Detail und im Filter gleich. Die Chips des Filters sind zugleich die Legende.
- **Farbe nach Aufgabe**, nicht je Typ eine eigene: bei DNS fünf Gruppen für alle Typen. Nie nur Farbe, bei Kabeln auch Strich und Wort. Grün, Gelb und Rot bleiben dem Zustand vorbehalten; das dunkle Gelb für Singlemode ist die festgelegte Ausnahme.
- **Zuordnung an einer Stelle** im Modul (wie `recordArt.ts`, `fiber.ts`), nicht je Seite.
- **Keine Marke**, wenn die Art in der Liste überall gleich ist oder die Werte frei eingetragen werden.

### Klickbare Zeilen

- Führt eine Zeile in einer Tabelle zu einem Detail (eigene Seite, Detail daneben, Seitenblatt oder Dialog), ist die **ganze Zeile** klickbar, nicht nur der Titel. Gilt für bestehende und neue Listen.
- Für Tastatur und Screenreader bleibt ein echter Link oder Knopf im Titel zuständig. Die Zeile selbst bekommt keine `role`, kein `tabindex` und keinen eigenen Namen.
- Andere Bedienelemente in der Zeile (Links zu anderen Dingen, Knöpfe, Checkboxen, Auswahlfelder, Menüs) behalten ihre eigene Aktion und öffnen das Detail nicht.
- Kein Öffnen, wenn in der Zeile Text markiert ist (z. B. eine IP zum Kopieren).
- Hat die Zeile ein Ziel (Link), öffnen Strg/Cmd-Klick und Mittelklick es in einem neuen Tab.
- Der Titel (Link oder Knopf in der Kopfzelle der Zeile) steht halbfett in Linkfarbe, ohne Unterstrich; die Regel gilt zentral in `styles.css` für alle `rowLink`-Zeilen, nicht je Seite.
- Beim Überfahren: Mauszeiger als Hand, Zeile hinterlegt (`--farbe-hover`), Titel unterstrichen; beim Tastaturfokus ebenfalls unterstrichen, dazu der Fokusrahmen. Die gewählte Zeile bleibt markiert (`--farbe-auswahl`, `is-selected`).
- Umsetzung nur über `components/rowLink.tsx`: `<tr {...rowLink({ href })}>` für ein Ziel, `rowLink({ onOpen, selected })` für ein Detail auf derselben Seite, `<LinkRow …>` wenn das Öffnen auf Refs der Seite zugreift. Nicht je Seite nachbauen.
- Tests: Unit-Test und E2E-Test je Liste mit Detail: Klick in eine Zelle außerhalb des Titels öffnet das Detail.
- Zeilen ohne Detail (z. B. Protokolle, deren Links zu anderen Dingen führen) bleiben, wie sie sind.

### Sortieren und Gruppieren

- Listen, in denen man etwas sucht oder abarbeitet, bieten „Sortieren“ und, wo es natürliche Gruppen gibt (Konto, Partner, Status, Monat, Eingang), „Gruppieren“. Beides steht als Auswahl in der Filterleiste rechts neben der Suche (`FilterBar` `extra`), nicht unter „Weitere Filter“. Die Auswahl „Sortieren“ nennt Merkmal und Richtung in Worten („Eingetragen, neueste zuerst“), „Gruppieren“ beginnt mit „nach …“ und hat immer „nicht gruppieren“.
- Am PC sortieren auch die Spaltenüberschriften: Knopf in der Kopfzelle, `aria-sort` an der Zelle, Pfeil ▲/▼ an der gewählten Spalte; ein zweiter Klick dreht die Richtung. Am Handy (Karten) nur die Auswahl.
- Am Handy stehen „Sortieren“ und „Gruppieren“ nicht als zwei Felder über der Liste, sondern hinter einem Knopf „Ansicht“ mit der aktuellen Wahl als zweite Zeile („Nummer, aufsteigend · nach Konto“); er öffnet beide als Blatt von unten mit „Zurücksetzen“ und „Fertig“. `SortGroupFields` macht das von selbst; E2E-Tests wählen über `chooseView`.
- Jede Liste hat eine sinnvolle Vorgabe, bei Datumswerten das neueste zuerst. Wo Menschen Einträge anlegen, gibt es „Eingetragen“ bzw. „Angelegt“ als Sortierung (und bei Bedarf als Spalte mit Zeitpunkt und Person). Bei Gleichstand wird nach einem festen Merkmal (z. B. der ID) weitersortiert, damit die Reihenfolge nicht springt.
- Gruppen haben einen Kopf (`GroupHead`) über die ganze Breite: Name fett, dahinter Zahl und bei Beträgen die Summe, mindestens 44 px hoch; ein Klick klappt die Gruppe zu oder auf (`aria-expanded`). Eine neue Gruppierung klappt alles wieder auf.
- Die Wahl steht in der Adresse (`?sortierung=<merkmal>-auf|ab&gruppe=<merkmal>`, teilbar) und wird je Person am Konto gemerkt (`views.ts`, der Schlüssel endet auf `-ansicht`; ohne Adresse gilt die gemerkte, sonst die Vorgabe). Sie ersetzt den Eintrag im Verlauf, damit „Zurück“ nicht durch jede Sortierung führt. „Filter aufheben“ stellt auch Sortierung und Gruppierung auf die Vorgabe zurück.
- Umsetzung nur über `components/SortGroup.tsx` (`useSortGroup`, `SortGroupFields`, `SortHeader`, `GroupHead`, `useClosedGroups`, `compareStable`).
- **Seitenweise Listen** (der Server liefert 50 Einträge und „Weitere N anzeigen“, z. B. IT-Bestand): Sortieren und Gruppieren macht der Server über die ganze Trefferliste (`core/listing.py`, Anfrage `sort=<merkmal>-auf|ab`, `group=<merkmal>`; leere Werte stehen immer am Ende). Er legt gleiche Gruppen zusammen und liefert die Zahl je Gruppe (`groups`), die Oberfläche teilt die geladenen Zeilen mit `groupRuns` und zeigt im Gruppenkopf die Zahl des Servers. Die Vorgabe der Liste schickt die Oberfläche nicht mit (`listView`); Server und Oberfläche haben dieselbe. Kartenlisten neben einer Ansicht (Ausgabe, Verleih, Rückgabe) bieten nur „Sortieren“; Trefferzahl und „Excel-Export“ stehen darüber (`ListCount`).
- **Schmale Listen neben einem Detail** (M365-Empfehlungen, Rückmeldungen): „Sortieren“ und „Gruppieren“ stehen in der Filterleiste über der Liste, Gruppen als Zwischenüberschrift mit Zahl (`tree-title`), ohne Spaltenköpfe.
- **Ausnahmen ohne Sortieren und Gruppieren**: Änderungsverläufe, die als Zeitleiste nach Tag oder Abruf gegliedert sind (NetBird- und FortiGate-Änderungen); Abläufe in Schritten (Import der Lizenzliste, Budget-Import mit seinen Vorgängen, Gerätezuordnung); die Rechte-Matrix (Berechtigungen) und „Was ist neu“. Sie bleiben in fester Reihenfolge und bieten Filter und Suche.

- **Zusammengehörige Zeilen als Block** (Stacks und seit 0.496 HA-Cluster in der Liste der Infrastruktur, seit 0.388.0, `modules/racks/bundles.ts` und `StackHead.tsx`): Der Block steht an der Stelle seines ersten Eintrags, hat einen Kopf mit Name, Zahl und dem Wichtigsten, eine Schiene links und eine Linie unten, am Handy einen Rahmen um die Karten. Die Farbe ist neutral, damit sie nicht wie eine Rollenfarbe wirkt. Weil der Block die Sortierung bricht, lässt er sich abschalten. Lässt eine Suche Mitglieder weg, sagt der Kopf es und bietet den ganzen Block an.

### Lange Listen

- Tabellen, die länger als eine Bildschirmhöhe werden können, haben einen **angehefteten Kopf**: Die Spaltennamen bleiben beim Scrollen unter der Kopfzeile stehen, auf PC und Tablet. Es scrollt immer die Seite, die Tabelle hat keinen eigenen Scrollrahmen und keinen zweiten Scrollbalken. Am Handy, wo Zeilen als Karten erscheinen, gibt es keinen angehefteten Kopf. Umsetzung nur über die Klasse `table-sticky` am Rahmen (`table-wrap`); der Rahmen bekommt `role="region"` und einen Namen.
- Über der Liste steht die Trefferzahl („N von M“), als `role="status"`.
- Ab 200 Zeilen zeigt die Liste nicht alles auf einmal, sondern darunter „Weitere N anzeigen“. Seitenweise Listen des IT-Bestands laden je 50.
- Lange Aufzählungen in einer Zelle (z. B. Adressen, Gruppen) zeigen die ersten drei Einträge und „+ N weitere“, Suchtreffer zuerst und hervorgehoben; die ganze Liste steht im Detail (ab zwölf Einträgen aufklappbar). Umsetzung über `NameList`.
- Ist die Tabelle breit, öffnet das Detail als Blatt von rechts statt daneben (siehe oben).

### Breite Tabellen

- **Nie breiter als der Platz:** Eine Tabelle macht die Seite nie breiter als den Bildschirm, auf PC, Tablet und Handy. Der E2E-Helfer `expectNoA11yViolations` prüft das auf jeder geprüften Seite.
- **Umbrechen statt drücken:** Lange Werte (Namen, Adressen, IP-Listen) brechen um (`overflow-wrap: anywhere` in `table-wrap` und `case-table`). Einzeilig bleiben nur kurze Werte wie Zahlen, Datum oder Status. Keine feste Mindestbreite für die ganze Tabelle.
- **Spalten nach Wichtigkeit:** Wird es eng, rücken Nebenspalten als Unterzeile in eine Hauptzelle oder werden ausgeblendet, gesteuert über die Breite der Tabelle (Container-Query am `card-wrap`), nicht über die Fenstergröße. Beispiel: FortiGate-Policies zeigen die Treffer zwischen 761 und 1100 px unter „Schutz“. Gemeinsamer Baustein seit 0.296.1: Tabelle mit `table-adapt`, Nebenspalten (Kopf und Zelle) mit `col-wide`, in der Hauptzelle eine Unterzeile `when-narrow cell-sub` mit denselben Angaben; zwischen 761 und 1100 px fallen die Nebenspalten weg und die Unterzeile erscheint. Beispiel: IT-Bestand › Hardware („Art“, „Herkunft“, „Garantie bis“ unter dem Gerät), damit kurze Werte nicht mitten im Wort umbrechen.
- **Karten als letzte Stufe:** Reicht das nicht, zeigt die Tabelle Karten wie am Handy (`table-cards`). In langen Listen mit wenigen wichtigen Angaben genügt ein kurzer Eintrag je Zeile (`GroupedList` mit `compact`, Nebenspalten mit `noCard`; Beispiel Racks, seit 0.466.0). Was dort fehlt, steht im Detail.
- **Spaltenbreiten ziehen** bei breiten Arbeitslisten (FortiGate-Policies und -Objekte, Lizenz-Stellen und -Abgleich, Budgetposten, Rechnungen, Tickets): Griff am rechten Rand jedes Spaltenkopfs, mit Maus oder Finger ziehen, mit der Tastatur Pfeiltasten (Alternative zum Ziehen nach WCAG 2.5.7). Breiter ziehen nimmt der rechten Nachbarspalte Platz weg; jede Spalte behält mindestens 56 px; die Breiten gelten in Prozent, die Tabelle bleibt so breit wie ihr Platz. Der Browser merkt sich die Breiten je Tabelle; „Spaltenbreiten zurücksetzen“ (leiser Knopf in der Zeile mit der Trefferzahl, rechts bei den Knöpfen der Liste) oder Doppelklick auf einen Griff stellt die Vorgabe wieder her. In der Kartenansicht gibt es keine Griffe. Fallen Nebenspalten weg (z. B. wenn rechts eine Ansicht offen ist), füllen die sichtbaren Spalten im gemerkten Verhältnis die ganze Breite; die Breiten der ausgeblendeten bleiben gemerkt, und Ziehen verteilt an die nächste sichtbare Spalte. Umsetzung nur über `components/ColumnResize.tsx` (`useColumnResize`, `ColumnResetButton`).
- **Ausnahme Tabellen im Text der Dokumentation** (seit 0.347.0): Ihre Spalten legen die Schreibenden selbst fest, die Breiten gelten für alle und stehen im Dokument in Pixeln. Sie schieben sich im eigenen Rahmen seitlich, statt Spalten auszublenden oder Karten zu zeigen, und brechen nie mitten im Wort um. Griff und Sortiersymbol im Spaltenkopf kommen aus `modules/doku/TableLayer.tsx`, nicht aus `ColumnResize` und `SortGroup`. Beim Bearbeiten bleiben Werkzeugleiste und Kopfzeile stehen (seit 0.355.0, Höhe der Leiste in `--doku-leiste`); die Schreibmarke hält beim Scrollen Abstand dazu, damit die aktive Zelle nie verdeckt ist (WCAG 2.4.11).
- Tests: Unit- und E2E-Test je langer Liste (angehefteter Kopf, „Weitere anzeigen“, gekürzte Aufzählungen).

### Personen anzeigen (Avatar und Profil)

- Überall, wo eine Person der Werkbank genannt wird, steht vor dem Namen ihr **Avatar** (24 px rund, im Profilkopf groß). Baustein: `components/PersonName.tsx` (`Avatar` + Name), keine eigenen Varianten je Seite.
- **Bild oder Initialen:** Das Bild kommt aus Entra (bei der Anmeldung gespeichert), geladen über `GET /api/personen/<objekt-id>/bild` (ohne Bild 404, beides eine Stunde im Browser). Die Initialen liegen darunter und bleiben stehen, wenn es kein Bild gibt. Ihre Farbe ist eine von sechs, fest aus der Objekt-ID berechnet. Der Avatar ist schmückend (`aria-hidden`), vorgelesen wird nur der Name.
- **Personen außerhalb der Werkbank** (externe Melder, Mailadressen) haben ein neutrales Personen-Symbol und keinen Link.
- **Klick auf den Namen** öffnet die Profilseite `/personen/<objekt-id>`. In Zeilen, die selbst ein Link sind, ist der Name nur Text (`link={false}`).
- **Profilseite:** großer Avatar, Name, Funktion und Abteilung, E-Mail und Telefon aus Entra (für alle Angemeldeten, `GET /api/personen/<objekt-id>`); gemeinsame Ticket-Bereiche mit offenen Tickets der Person (`GET /api/tickets/personen/<objekt-id>`, sonst 404); die Vitrine nach der Regel der Erfolge. Was nicht freigegeben ist, fehlt ohne Hinweis.
- **Ohne Objekt-ID** (ältere Einträge, die nur den Namen gespeichert haben): Initialen ohne Bild und ohne Link. Personen außerhalb der Werkbank: `external`, neutrales Symbol.
- **Schnittstellen** geben neben jedem Namen die Objekt-ID mit (`…_oid`); für Werkbank-Konten (`users.id`) über `core/people.py` (`user_oids`, `oid_of`). Wer bisher nur einen Namen speichert, speichert die Objekt-ID mit (z. B. Doku, Migration 0116).
- **Eingesetzt** (seit 0.200, überall seit 0.203): Tickets (Liste, Ticketkopf, Verlauf, Melder, Aufbewahrung), Verwaltung (Berechtigungen, Audit-Log, Datensicherung, Rückmeldungen), Lizenzverwaltung (Stellen mit Verlauf, Kontingente), IT-Budget (Rechnungen, Import), Doku (Seite, Sperre, Kommentare, Versionen, Rechte, Papierkorb), IT-Bestand (Stellen, Ausgaben, Verleih, Rückgaben, Vorgänge, Verlauf von Geräten und Stellen), Gerätezuordnung, M365 (Bewertung von Änderungen, Verlauf der Angaben), Evergreen (Notizen), FortiGate (Ausnahmen), NetBird (Bestätigung). Bewusst ohne: Namen, die keine Personen der Werkbank oder aus Entra sind (Änderungen durch FortiGate-Admins, „Geändert von“ aus dem Tenant, ältere Freitext-Ansprechpartner und „zuständig“ bei Aufgaben in IT-Projekten; seit 0.231.0 stehen Mitglieder und interne Ansprechpartner mit Avatar), und die öffentliche Bestätigungsseite einer Ausgabe (ohne Anmeldung).

### Datei wählen

- Jede Dateiauswahl ist eine **Fläche zum Hineinziehen oder Auswählen** (`components/FileDrop.tsx`): Symbol, „Datei hierher ziehen“, „oder“, Knopf „Datei auswählen“; erlaubte Typen und Größe stehen in der Beschriftung darüber.
- Nach der Wahl wird daraus eine **Karte** mit Name, Größe und Ergebnis (z. B. „2 Blätter gelesen“), dazu „Andere Datei“ und, wo eine Datei wieder entfernt werden kann, „Entfernen“ (Symbol „schliessen“).
- Das native Dateifeld bleibt für Screenreader und Tests erhalten, ist aber nicht sichtbar; bedient wird über den Knopf (Tastatur) oder per Ablegen.
- Mehrere Dateien (`multiple`, z. B. Zertifikate oder Bilder im Konverter): Die Fläche bleibt stehen („Dateien hierher ziehen“, „Dateien auswählen“), die gewählten Dateien zeigt die Seite als Liste. Fehler zu Typ oder Größe stehen direkt an der Fläche (`error`, `role="alert"`).
- Eingesetzt (seit 0.198): Lizenz-Import, Budget-Import, Import und Export (seit 0.335), Rechnungsbeleg, Grundriss, Anhänge im Jour Fixe, Bildschirmfoto in der Rückmeldung, Bilder im Branding und die IT-Tools (Hash, E-Mail-Header, Zertifikate, QR-Logo, Bild-Konverter). Ausnahme: „Foto auswählen“ im Geräte-Scanner bleibt ein Knopf, weil er am Handy die Kamera öffnet.

### Mehrfachbearbeitung und Export

- Ausnahme Topologie (seit 0.415): „Punkte zu klären“ haben keine Mehrfachaktion, weil jeder Fall ein anderer ist; sie stehen auch nicht in Aufgaben und Glocke. Gefundene Verbindungen übernimmt man gesammelt im Fenster „Als Kabel übernehmen“.
- **Auswahl:** Kästchen je Zeile; im Kopf ein Kästchen für alle angezeigten Zeilen und über der Liste „Angezeigte wählen“ (auch in der Kartenansicht am Handy). Sind alle angezeigten gewählt und gibt es mehr Treffer, bietet die Leiste „Alle N Treffer wählen“; die Auswahl folgt dann dem Filter.
- **Aktionsleiste:** Sobald etwas gewählt ist, haftet unten eine Leiste mit „N ausgewählt“ (`role="status"`), den Aktionen „Bearbeiten“, „Auswahl exportieren“, „Löschen“ und rechts „Auswahl aufheben“; am Handy steht sie über der Leiste mit dem Menü. Gibt es mehr als drei Aktionen, werden sie dort zu einer Auswahl „Aktion“ mit „Weiter“. „Bearbeiten“ öffnet ein Fenster (siehe „Mehrere bearbeiten“).
- **Mehrere bearbeiten (seit 0.323.0):** Felder, Vorschau und Knopf stehen in einem Fenster (`components/BulkDialog.tsx` auf `FormDialog`). Oben die Felder, darunter die Vorschau des Servers, sobald alles Nötige eingetragen ist; sie rechnet bei jeder Änderung neu. Der Knopf nennt die Zahl („12 Stellen ändern“) und ist erst aktiv, wenn die Vorschau zu den Eingaben passt und sich etwas ändert. Dieses Fenster ist die Bestätigung, ein zweites kommt nicht. Lässt sich die Aktion nicht zurücknehmen (`danger`), ist der Knopf rot, der Hinweis steht dabei, und ab 50 Einträgen tippt man die Zahl ein. Bei nur einem änderbaren Feld entfällt „Feld“. Auswahlen beginnen mit „bitte wählen“; einen Wert leeren ist eine eigene, benannte Möglichkeit. Aktionen ohne Eingaben (z. B. Löschen) zeigen die Vorschau weiter im Bestätigungsdialog (`useBulkRun`).
- **Bestätigen mit Vorschau:** Der Server rechnet die Folgen aus (Vorschau-Endpunkt, ändert nichts). Fenster bzw. Dialog zeigen sie zusammengefasst: Zahl je Folge („werden geändert“, „sind schon so und bleiben unverändert“, „gehen nicht“ mit Grund, „werden gelöscht“), die ersten fünf Einträge vorher → nachher (beim Löschen nur die Namen), „+ N weitere“ und „Ganze Liste als Excel“. Der Knopf nennt die Zahl, die sich wirklich ändert („1.168 Stellen ändern“).
- **Viele Einträge:** Ab 50 Einträgen beim Löschen tippt man die Zahl zur Bestätigung ein (`typeToConfirm`). Ab 500 läuft die Aktion im Hintergrund; die Glocke meldet das Ergebnis mit Liste der übersprungenen Einträge.
- **Server:** prüft Rolle und jeden Eintrag; was nicht geht, wird übersprungen und genannt, statt alles abzubrechen. Je Vorgang ein Audit-Eintrag (nur Zahlen), im Verlauf jedes Eintrags die Änderung.
- **Excel-Export:** „Excel-Export“ über der Liste lädt alle Treffer des Filters, „Auswahl exportieren“ die gewählten, jeweils mit den Spalten der Liste. Erzeugt wird die Datei auf dem Server (`core/xlsx.py`, Texte nie als Formel); jeder Export steht im Audit-Log. Leserechte genügen für den Export.
- Bausteine: `components/Bulk.tsx` (`useSelection`, `SelectionBar`, `BulkSummary`, `BULK_TYPE_LIMIT`, `useBulkRun` für Vorschau, Dialog und Rückmeldung in einem), `components/BulkDialog.tsx` für Aktionen mit Eingaben, `useConfirm` aus `components/ConfirmDialog.tsx` und `downloadFile` aus `api.ts`.

### Kopieren

- Werte, die man in ein anderes System übernimmt (Anmeldename, Gruppenname, DNS-Werte), bekommen direkt dahinter das Symbol „kopieren“ (`components/CopyButton.tsx`): 28 × 28 px, am Handy 44 × 44 px, ohne Rahmen, Farbe `--farbe-text-leise`, beim Darüberfahren neutrale Fläche, sichtbarer Fokus.
- Der Name steht in `aria-label` und `title` und sagt, was kopiert wird („Anmeldename kopieren“).
- Nach dem Klick zwei Sekunden ein Haken auf grüner Fläche mit der Blase „Kopiert“, bei einem Fehler ein Warnzeichen auf roter Fläche mit „Ging nicht“; beides für Screenreader angesagt.
- Ohne Zwischenablage (kein sicherer Kontext) fehlt das Symbol.
- Gilt auch für Links zum Weitergeben (Budget: „Link kopieren“, „Link zu … kopieren“) und für Kennungen in Fehlermeldungen (Gerätezuordnung: „Request-ID kopieren“). Ausnahme: Codeblöcke in der Doku behalten „Kopieren“ mit Text in ihrer Kopfleiste.

### Prüfen und entscheiden (Fenster und Prüfblatt)

Für Listen, in denen Einträge einzeln geprüft und entschieden werden: Abweichungen, Vorgänge, Befunde, Änderungen zum Bewerten oder Bestätigen. Stammdaten-Listen (Liste und Ansicht daneben) und Seiten mit eigenem Detail (Tickets, Projekte) sind ausgenommen.

- **Fenster oder Blatt (seit 0.322.0):** Lesen = Blatt von rechts, eintragen oder entscheiden = Fenster, mehrere Schritte = eigene Seite. Im Fenster (`components/ReviewDialog.tsx`) öffnet alles unter „Zu klären“ der Lizenzverwaltung (Abgleich mit Entra, Konten ohne Stelle, Vorgänge, Zusammenführung prüfen) und die Vorgänge im IT-Bestand, seit 0.420 auch der DNS-Abgleich. Beim Blatt bleiben M365-Änderungen, FortiGate-Befunde, NetBird-Änderungen, IP-Adressen, Austritte, Budget-Import und Software-Nutzer.
- **Aufbau des Fensters:**
  - Kopf mit Art bzw. Stufe, Titel (die betroffene Person oder Stelle), „Vorige“, „N von M“, „Nächste“ und „Fenster schließen“. Kein Lesemodus.
  - Links, was nicht stimmt: Satz, Gegenüberstellung, Betroffene, Verlauf. Rechts „Was soll gelten?“ mit den Möglichkeiten als Karten (`choices`, `ChoiceCards`), „Bewusst so lassen“ zuletzt (`keep`). Nichts ist vorgewählt; Felder und Folgen (`.form-effect`) erscheinen erst mit der Wahl. Bis 900 px steht beides untereinander.
  - Knöpfe fest unten: `WindowActions` stellt die Knöpfe der gewählten Möglichkeit neben „Schließen“. Ohne Wahl steht dort „Wähl zuerst, was gelten soll.“ Eigene Masken statt Karten über `decide`.
  - Jede Karte sagt, was sie bewirkt, und ist eine echte Entscheidung: Was man außerhalb der Werkbank tun muss (z. B. Entra ändern), ist eine aufklappbare Anleitung links (`details.budget-more`), kein Punkt zur Wahl. Eine zweite Wahl hinter der ersten vermeiden: bei zwei Stellen „ST-011 behalten“ und „ST-012 behalten“ statt „Zusammenführen“ und dann „Welche bleibt?“. Was zur Entscheidung gehört, geht im selben Fenster (fehlendes Gerät ausmustern).
  - Lässt sich die Entscheidung einfach zurücknehmen (Plan ändern, einordnen, bewusst so lassen), speichert der Knopf direkt, das Ergebnis steht ja daneben. Sonst (zusammenführen, austragen, abschließen, umbenennen, `keep.final`) fragt der Bestätigungsdialog.
  - Mit Eingaben fragen Schließen, Blättern und Verlassen der Seite nach. Das Fenster merkt sich dafür jede Eingabe in ein Feld; mit `dirty` vergleicht die Seite genau. Bleibt es nach dem Speichern offen, `useWindowSaved` aufrufen.
- **Öffnen:** Ein Klick auf die Zeile öffnet den Eintrag auf derselben Seite (modal). Liste, Filter und Scrollstand bleiben. Die Auswahl steht in der Adresse (`?auswahl=<Schlüssel>`), so lässt sich ein Eintrag verlinken; Zurück im Browser, Esc, „Detail schließen“ und Klick daneben schließen, der Fokus kehrt zur Zeile zurück.
- **Aufbau des Blatts, immer in dieser Reihenfolge:**
  1. Kopf: „Vorige“ und „Nächste“ mit den Symbolen pfeil-hoch und pfeil-runter, dazwischen „N von M“ (auch per Pfeiltaste, nicht in Eingabefeldern); darunter Art bzw. Stufe als Badge und der Titel.
  2. Was nicht stimmt, in einem Satz (mit Info-Symbol, wo der Begriff erklärt werden muss).
  3. Gegenüberstellung (Soll gegen Ist, vorher gegen nachher) in zwei Kästen nebeneinander, am Handy untereinander; bei vielen Feldern als Tabelle „Feld · Vorher · Nachher“ mit hervorgehobenen Änderungen.
  4. Betroffene Personen (`PersonName`) und Objekte als Links in einer `dl.facts`.
  5. „Was du tun kannst“: die Aktionen, die der Server für diesen Eintrag anbietet (nie im Browser hergeleitet), jede mit Bestätigungsdialog, der das Ergebnis nennt. Kann die Werkbank etwas nicht selbst ändern, stehen dort die Angaben zum Kopieren (`CopyButton`) und ein Link ins richtige System.
  6. „Bewusst so lassen“, wo Ausnahmen gewollt sein können: Pflichtfeld „Grund“, Bestätigung. Der Eintrag verschwindet aus den offenen, aus Aufgaben und Glocke, bis sich seine Einzelheiten ändern. Die Liste hat dafür den Filter „Bewusst so gelassen“; dort zeigt das Blatt Grund, wer und wann, und „Wieder öffnen“ statt der Aktionen.
  7. „Angaben“, wo sich am Eintrag etwas pflegen lässt (z. B. „Seit“ und Notiz einer Person, `details`).
  8. Verlauf: wer wann was entschieden hat.
- **Nach einer Entscheidung:** Rückmeldung (`Feedback`), die Liste lädt neu, Fenster bzw. Blatt springt zum nächsten offenen Eintrag (am Ende zum vorigen, ist keiner mehr da, schließt es). **Ausnahme:** Zeigt sich erst nach der Entscheidung, ob sie gewirkt hat (DNS-Abgleich), bleibt das Fenster offen, nennt das Ergebnis und bietet „Weiter zu …“ mit dem Fokus darauf.
- **Lange Werte vergleichen** (SPF, DKIM, lange Namen): über die volle Breite untereinander, markiert nur die abweichende Stelle, sehr lange gekürzt mit „Ganz zeigen“ (`modules/network/LongValue.tsx`, `valueDiff.ts`). Farbe nie allein, dazu immer „In der Zone“ und „Im DNS“ bzw. „fällt weg“ und „kommt dazu“.
- **Ungespeicherte Eingaben:** Hat das Blatt eigene Felder, bekommt `ReviewSheet` `dirty`; Schließen, Blättern und Verlassen der Seite fragen dann „Eingaben verwerfen?“.
- **Server:** prüft Rolle und Eintrag. Gibt es den Eintrag nicht mehr: 404; ist er schon entschieden: 409 mit verständlicher Meldung.
- **Mehrfach:** Dieselben Entscheidungen gibt es als Mehrfachaktion (siehe „Mehrfachbearbeitung und Export“). Braucht sie Felder, öffnet der Knopf der Aktionsleiste ein Fenster mit Feldern und Vorschau (`BulkDialog`). Lässt sich jede Zeile einzeln abwählen (Gruppen aus Entra übernehmen), ist das Fenster selbst die Vorschau.
- Bausteine: `components/ReviewDialog.tsx`, `components/ReviewSheet.tsx` (`ReviewSheet` auf `DetailSheet`, `useReviewSelection` für Auswahl in der Adresse, Blättern und „weiter zum nächsten“), Klassen `review-*` in `styles.css`.

### Standorte anzeigen

Ein Standort steht in Listen und Angaben zu Netz, Racks, Rack-Geräten, Hardware und Arbeitsplätzen immer als Marke (`components/SiteTag.tsx`, `SiteTag`): Gebäude-Symbol, Name und Farbe (`palette.ts`, unter „Standorte“ einstellbar). Die Farbe ist nur Zusatz und wiederholt sich ab dem neunten Standort, darum fehlt der Name nie. Der Name steht ohne Stadt, solange es ihn nur einmal gibt (`short`, vom Server). Ohne Standort ist die Marke gestrichelt und sagt, was gilt („ohne Standort“, „überall“). Neben anderem in einer Zeile steht sie kleiner (`small`). Farbe und Kurzname liefert der Server einmal in der Liste der Standorte, `siteMark` sucht sie zum Verweis heraus.

Über der Liste steht die Leiste der Standorte (`SiteBar`) statt eines Filters „Standort“ in der Filterleiste: je Standort Name und Anzahl, dazu „Alle“ und „Ohne Standort“. Ein zweiter Klick hebt die Wahl auf. Am Handy und bei mehr als sechs Möglichkeiten wird sie zur Auswahl. Die Wahl steht in der Adresse (`?standort=`), „Filter aufheben“ setzt sie zurück. Zählt etwas an mehreren Standorten mit, sagt das ein Hinweis daneben.

Steht der Standort nur bei einer Angabe zum Ort (Hardware, Arbeitsplätze, Rack-Geräte), kommt die kleine Marke unter Raum und Etage (`RoomLines` in `modules/inventory/devices.tsx`), auf der Seite des Eintrags steht sie im Band des Kopfes vor Raum und Etage (`HeadFacts`). Diese Listen behalten den Filter „Standort“ und haben keine Leiste. Im Baum der Standorte trägt nur das Gebäude-Symbol die Farbe. Wo Farben schon einen Zustand zeigen (IT-Monitoring), gibt es keine farbige Marke.

### Abteilungen anzeigen

Die zuständige Abteilung, die Abteilung einer Stelle, eines Arbeitsplatzes und eines Kontingents steht immer als Marke (`components/DeptTag.tsx`, `DeptTag`): eckiges, voll gefülltes Feld mit dem Kürzel, daneben der Name auf getönter Fläche in derselben Farbe (`palette.ts`). Farbe und Kürzel (1 bis 3 Zeichen, je Abteilung eindeutig) stehen in den Stammdaten; der Server liefert sie an jedem Verweis mit (`DepartmentRef`). Die Farbe ist nur Zusatz und wiederholt sich ab der neunten Abteilung, darum fehlt der Name nie. Heißt die Abteilung wie ihr Kürzel, steht es nur einmal da. Neben anderem in einer Zeile steht sie kleiner (`small`). Ohne Abteilung ist die Marke gestrichelt und sagt, was gilt („ohne Abteilung“, „niemand“). Kann es keine geben, etwa bei freien Geräten, steht nur ein Strich.

- **Nicht verwechseln:** Personen haben einen runden Avatar, Standorte das Gebäude-Symbol, VLANs die Nummer, Rollen einen Punkt.
- **Platz in Tabellen:** eigene Spalte direkt hinter dem Namen, nie als Unterzeile unter dem Namen, auch nicht bei mittlerer Breite (Ausnahme von „Breite Tabellen“). Wird es eng, weichen andere Spalten (Klasse `table-dept`): zuerst Knöpfe und „Nächste freie“ bei den Netzen, dann „Anschlüsse“ bei den VLANs, „Garantie bis“ bei der Hardware (`table-hardware`). In Karten am Handy ist sie eine eigene Zeile. Bei den DNS-Zonen weichen „Geprüft gegen“ und „Anbieter und Vertrag“.
- **Im Kopf eines Eintrags** (DNS-Zone, öffentlicher Block) steht sie neben den übrigen Angaben. Fehlt sie am Block, steht dort für Pflegende „Abteilung wählen“.
- **Nach Abteilung gruppiert** steht die Marke nur im Kopf der Gruppe, nicht noch einmal an jeder Zeile.
- **Auch hier (seit 0.479):** Kosten je Abteilung und Personen an Kontingenten einer Software, Eintritte und Austritte, Übersicht, Vorgänge und Abgleich der Lizenzverwaltung, Stelle des Melders am Ticket und Gerätekarte in der Dokumentation.
- **Zur Abteilung führen:** An der Stelle und in der Liste der Abteilungen ist die Marke ein Link auf deren Seite (`.dept-link`), in klickbaren Zeilen anderer Listen nicht. Die Seite (`DepartmentDetailPage.tsx`) nutzt die volle Breite mit Reitern; der Überblick hat je Thema eine Zeile mit Zahl (`.dept-topics`), die zum Reiter führt.
- **Bewusst als Text:** Auswahlfelder, Sätze, Verläufe, Statistik, globale Suche, Excel und die Abteilung aus Entra an Personen; sie ist nicht die aus den Stammdaten.

### Kabel und Verbindungen anzeigen

Kabelarten unterscheiden sich überall durch Symbol, Strich und Wort, nie nur durch Farbe (`modules/racks/kindIcons.tsx`, Attribute `data-art` und `data-faser` aus `lookOf` in `fiber.ts`); fest Verlegtes ist dick, ein Patchkabel dünn. Farbe und Strich sind seit 0.475 auf der Seite „Kabel“, in der Kabelansicht und in 3D gleich:

| Kabel | Farbe | Strich |
|---|---|---|
| Kupfer | Blau (`--kabel-kupfer`) | durchgezogen |
| LWL Singlemode | dunkles Gelb (`--kabel-single`) | doppelt |
| LWL Multimode | Türkis (`--kabel-multi`) | doppelt |
| LWL ohne Angabe, gemischter Weg | blasses Türkis (`--kabel-lwl`) | doppelt |
| Strom | Anthrazit, dunkel Hellgrau (`--kabel-strom`) | gestrichelt |
| eigene Arten | Violett (`--kabel-eigene`) | durchgezogen |

Die Farben halten hell und dunkel 3:1 zum Hintergrund. In der Zeichnung eines Raums und in 3D ist Strom mittelgrau, weil Anthrazit vor Racks und Gehäusen unterginge (`--kabel-strom-zeichnung`, `WIRE_COLORS` in `scene/textures.ts`); dort heißt gestrichelt „andere Seite des Racks“, die Art steht in der Legende, am Zeiger und in der Liste. Belegte Buchsen haben dort die Farbe ihres Kabels, die Kacheln am Gerät (`port-tile`) behalten eigene.

Eine Verbindung ist eine Zeile von links nach rechts (`ConnectionPath.tsx`): Anschluss, Linie mit Kabelnummer, Patchfelder als Kästchen mit Nummer, Ziel mit Symbol der Geräteart. Ein offenes Ziel ist gestrichelt umrandet und heißt „Ziel offen“. Wird es schmal, entfällt die Zeichnung, und der Weg steht als Text unter dem Ziel. Der Stecker steht als Zeichnung mit Namen (`PlugTag`), nie nur als Bild. Der Standort ist auf dieser Seite eine Auswahl in der Filterzeile statt der Leiste, weil die Kabelart dort schon Chips hat.

### VLANs anzeigen

Ein VLAN hat überall dieselbe Farbe (`palette.ts`, am VLAN einstellbar) und steht als `VlanTag` da (`modules/network/VlanTag.tsx`): Nummer auf der Farbe, daneben der Name als Link, mehrere als `VlanTags` mit „+ N weitere“. Die Farbe ist nur Zusatz: Sie wiederholt sich ab dem neunten VLAN, darum fehlt die Nummer nie. An Kacheln (`modules/racks/PortNet.tsx`) steht das VLAN untagged unten auf seiner Farbe, dazu „+3“ für weitere tagged; der Vorlesetext beginnt mit dem sichtbaren Text und nennt die Namen.

Gelesenes, zu dem noch nichts eingetragen ist, steht an der Kachel gestrichelt und ohne Farbe (`port-tile-read`), in der Liste mit „nur gelesen“. Abweichungen vom Gelesenen haben an der Kachel einen dicken Rahmen und das Warnzeichen, in der Liste `data-klaeren` und `TodoPill`, und stehen gesammelt ganz oben auf der Seite. Die Liste der Anschlüsse bleibt in der Reihenfolge am Gerät; statt „Gruppieren“ hat sie die drei Ansichten „Je Anschluss“, „Je VLAN“ und „Gleiche zusammen“.

An Switches, die auf „vom Switch“ umgestellt sind, trägt nur die Ausnahme ein Zeichen neben der Nummer des Anschlusses (`modules/racks/VlanOrigin.tsx`): das Schloss für „festgehalten“, ein „R“ für „vergibt RADIUS“; ohne Zeichen kommt das VLAN vom Switch. Die Legende steht über den Kacheln, die Liste hat statt „Aktionen“ die Spalte „Herkunft“ mit Text. Eine Nummer ohne VLAN in der Werkbank steht gestrichelt und ohne Farbe (`OpenVlan`) mit „nicht angelegt“. Der Buchstabe „R“ kommt aus dem CSS, damit er nicht vor dem Vorlesetext der Kachel steht.

Meldet der Switch VLAN 1 und das wirkliche VLAN kommt erst über den Uplink (`modules/racks/VlanUplink.tsx`), steht an der Kachel das wirkliche VLAN mit kleinem Pfeil nach oben, in Liste und Blase „VLAN 1, über Uplink 20 Clients“. Was zu tun ist, steht einmal oben am Switch, nicht an jedem Anschluss. Der Normalfall ist ein ruhiger Hinweis ohne Warnzeichen; nur „Uplink unklar“ steht als Punkt zum Klären da.

### Geräte hinter Adressen anzeigen

Welches Gerät hinter einer Adresse oder einem DNS-Eintrag steht, zeigt überall dieselbe Marke (`modules/network/BehindDevice.tsx`, `DeviceMark`, seit 0.477): Symbol der Geräteart auf der Kachel, Name als Link, darunter Art und Ort. Im Blatt eines DNS-Eintrags steht dasselbe als Karte (`DeviceCard`) mit dem Weg vom Eintrag bis zur Adresse, im Blatt einer Adresse ist es die letzte Station des Wegs (`AddressWay.tsx`, `DeviceStop`). Die Angaben kommen fertig vom Server (`network/behind.py`); die Oberfläche rät nichts.

- Ohne Gerät steht da, warum: „kein Gerät“, „Adresse nicht eingetragen“, „nicht bei uns“ oder „verknüpft, nicht sichtbar“ (fehlendes Leserecht).
- Ein Gerät mit genau demselben Namen ist nur ein Vorschlag: gestrichelte Kachel, Fragezeichen hinter dem Namen und „Verknüpfen“. Nie von selbst verknüpfen.
- **Genutzte Adressen übernehmen** (`modules/network/UsedAddresses.tsx`, seit 0.492): ein Kasten am Netz und über allen Netzen, dahinter ein breites Fenster. Die Adressen stehen nach Sicherheit in Gruppen (sicher, vermutet, mehrere, keins), jede mit ihrem Grund. Nur „sicher“ ist vorausgewählt. Die Knopfleiste nennt Anzahl und Geräte, bevor etwas eingetragen wird. Gehört ein Gerät zu einem Stack oder Cluster, steht überall dessen Name vorn, darunter „gemeinsame Adresse“ oder der Knoten (`deviceTitle`, `groupText` in `behindApi.ts`). Derselbe Aufbau eignet sich überall, wo die Werkbank Vorschläge verschieden sicher kennt.

### DNS-Typen

Der Typ eines Eintrags steht als Marke mit Symbol, Farbe und Kürzel (`modules/network/RecordType.tsx`, Zuordnung in `recordArt.ts`). Die Farbe folgt der Aufgabe: Adressen blau, Verweise violett, Mail pink, Server und Dienste petrol, Sonstige grau. Grün, Gelb und Rot bleiben dem Stand vorbehalten. SPF, DKIM und DMARC heißen so, „TXT“ steht klein daneben. Die Leiste „Art“ über der Liste ist Filter und Legende, am Handy eine Auswahl.

### Zu klären über der Liste

Gibt es in einer Liste Abweichungen oder Hinweise, steht über Suche und Filter der Kasten „N Punkte zu klären“ (`components/TodoPanel.tsx`, `TodoPanel`): je Punkt worum es geht, was nicht stimmt und ein Knopf dorthin, wo man es klärt. Er zeigt drei Punkte (am Handy einen), dann „Alle N zeigen“. Ohne offene Punkte steht dort nichts, auch keine grüne Meldung.

- Soll und Ist stehen mit `TodoCompare` nebeneinander, am Handy untereinander.
- Die betroffene Zeile bekommt `data-klaeren` (Streifen am Rand) und in der Hauptzelle `TodoPill` („N zu klären“). Eine eigene Spalte „Hinweise“ mit „keine“ entfällt.
- Der Filter dazu heißt „Zu klären“. Bewusst so Gelassenes zählt nicht mit.
- Wo sich genauer sagen lässt, was nicht stimmt, ersetzt `title` die Überschrift (z. B. „An 2 Anschlüssen ist der Switch anders eingestellt als eingetragen“).
- Liefert der Server nur die ersten Punkte, nennt der Titel trotzdem alle (`total`).
- Können es viele gleiche Fälle werden (Hardware, Arbeitsplätze, Stellen, Access Points), fasst `TodoGroups` (`components/TodoGroups.tsx`) sie nach Grund in einer Zeile zusammen. „29 zeigen“ filtert die Liste darunter und setzt andere Filter zurück; der Grund steht in der Adresse (`?grund=`), über der Liste nennt ihn `ReasonNote`. Bei nur einem Fall führt „Ansehen“ gleich dorthin. Gezählt wird über den ganzen Bestand, auf dem Server oder, wo die Seite ohnehin alles lädt (Access Points), in der Oberfläche; dort sind die Gründe zugleich Status-Filter (`?ansicht=`).

### Detailseiten im IT-Bestand

- **Kopf der Detailseiten** (`components/HeadCard.tsx`, seit 0.483.0; Netz, übergeordnetes Netz, VLAN, DNS-Zone, Rack-Gerät, feste Leitung, Hardware, Arbeitsplatz, Stelle, Abteilung; seit 0.491.0 auch Software und Partner im IT-Budget): ein Kasten, überall gleich aufgebaut. Ohne Modul-Label, es steht im Menü und im Rücksprung.
  1. Zeichen der Art (beim VLAN seine Nummer), Name, daneben leise Art und Zusatz; rechts die Knöpfe, Löschen und Selteneres hinter „…“.
  2. Kennzahlen (`HeadFigures`), nur wo man etwas nachschlägt (freie Adresse, Seriennummer), Anteile als Balken. Eine feste Leitung ist als Linie in ihrer Kabelfarbe zwischen beiden Enden gezeichnet.
  3. Graues Band mit der Verwaltung (`HeadFacts`), immer in dieser Reihenfolge: Standort als Marke mit Raum und Rack, Zuständig, Bereich, Eigenes der Seite, rechts Geändert mit Datum, Notiz in eigener Zeile. Leeres entfällt. Gehört etwas zu einer Abteilung, ohne dass sie zuständig ist (Stelle, Pool), heißt es „Abteilung“.
  - Farbe tragen dort nur die Marken, keine weiteren Flächen oder Streifen. Neue Detailseiten nehmen diesen Kopf; was er nennt, steht nicht noch einmal auf einem Reiter.
- Darunter „Zu klären“, dann wenige Reiter: „Überblick“ zeigt Zusammengehöriges auf einer Seite in zwei Spalten (`.asset-columns`), am Tablet und Handy untereinander.
- Zusammenhänge (Arbeitsplatz, Stelle, Person) stehen als Kette (`.asset-chain`).
- Was laut Vorlage fehlt, steht als eigene Zeile über den vorhandenen Geräten, mit „Zuordnen“ (`DeviceRows.tsx`). Tickets haben eine Zahl im Kopf („2 offen“), die zum Block springt.
- **Verlauf** nach Tagen mit Uhrzeit und Person, je Änderung vorher und nachher (`components/DayHistory.tsx`), zuerst 20 Einträge. Gleiche Klassen wie bei den Rack-Geräten (`history-day`, `history-who`, `history-values`).

### Details im Blatt

Das Blatt beantwortet von oben nach unten: Was ist das? Stimmt etwas nicht? Womit hängt es zusammen? Wer kümmert sich? Was war?

1. **Kopf als Karte**, dieselbe wie auf Detailseiten: Symbol, Name mit Kopieren, Art; im grauen Band Zugehörigkeit, Standort, Zuständig, Geändert. Was im Kopf steht, steht darunter nicht noch einmal.
2. **Zu klären** direkt darunter, nur wenn etwas offen ist.
3. **Zusammenhänge als Weg**: Stationen mit Symbol und Linie in der wirklichen Richtung. Was fehlt, ist gestrichelt und sagt, warum. Der Weg zeigt nur, was eingetragen oder gelesen ist, nie Geratenes.
4. **Abschnitte** mit Überschrift für das Übrige (Software, Notiz, Dokumentation). Leere Abschnitte entfallen. `dl.facts` nur noch für gleichartige Kennwerte.
5. **Verlauf** zuletzt: die neuesten drei, der Rest auf Knopfdruck; Änderungen als vorher und nachher.
6. **Fester Rahmen:** oben Blättern und Schließen, unten die Hauptaktion zuerst und „Löschen“ oder „Freigeben“ rechts außen (`paging`, `foot`).

- **Umsetzung** über `components/EntrySheet.tsx`: `EntrySheet` (Kopf, „Zu klären“, Rahmen) und `sheetPaging` (Blättern in der Reihenfolge der Liste). Eintragen und Ändern öffnet ein Fenster darüber. Seit 0.489.0 bei Zuständigkeiten, Verträgen, Jahresplanung und Konten, seit 0.490.0 bei NetBird-Peers, Zabbix-Hosts, FortiGate-Objekten und -Policies und Rack-Modellen, seit 0.491.0 bei Access Points, DNS-Einträgen, Verbindungen, Patchkabeln und in der Lizenzverwaltung bei Stellen, Kontingenten und Paketen. Stationen auf einem Weg (Name bis Gerät, Policy von Quelle bis Ziel) über `components/WayStop.tsx`.
- **Farbe** nur mit Bedeutung: Standort, Abteilung, VLAN, Kabelart, Zustand. Grün, Gelb und Rot bleiben dem Zustand vorbehalten; Symbole und Linien sind neutral oder in der Primärfarbe.
- **Am Handy** zeigt ein Kopf, der mehrfach untereinander steht, nur das Wichtigste, der Rest kommt über „Mehr“.
- **Ausgenommen:** Fenster zum Bearbeiten und Entscheiden, Prüfblatt, Tickets, Projekte, Doku.

## 3. Buttons und Aktionen

| Art | Aussehen | Verwendung |
|---|---|---|
| Hauptaktion | gefüllt, Primärfarbe | genau eine pro Bereich |
| Nebenaktion | weiß, Rahmen | weitere Aktionen |
| Gefährliche Aktion | weiß, Rahmen, roter Text | ablehnen, zurückweisen, löschen. Nie als Hauptaktion |
| Leiser Knopf | ohne Rahmen und Unterstrich, blauer Text, Fläche beim Darüberfahren, meist mit Symbol | Ansicht und Auswahl: zurücksetzen, mehr oder weniger zeigen, alle wählen, Excel im Bestätigungsdialog |
| Link | unterstrichen | nur, was woandershin führt: Verweise im Text und Titel einer Listenzeile, die das Detail öffnet |

- **Aktionen sind nie Textlinks.** Was etwas ändert, sendet oder entfernt, ist eine Nebenaktion (bei Folgen „Gefährliche Aktion“), was nur die Ansicht ändert, ein leiser Knopf (`button button-ghost`). Unterstrichen ist nur ein Link (`<a>` bzw. `Link`) oder der Titel einer Listenzeile (`button-link link-title`). Ein Test in `components/IconButton.test.tsx` findet `button-link` ohne `link-title`.
- In Zellen, Hinweisen und dichten Zeilen die Variante `button-dense` (28 px hoch, mit dem Finger 44 px).

- Reihenfolge: Hauptaktion zuerst (links bzw. oben), dann Nebenaktionen, gefährliche Aktionen zuletzt.
- Deaktivierte Buttons zeigen darunter, **warum** sie deaktiviert sind.
- Mindestgröße 44 × 44 px.

### Symbole auf Knöpfen

- **Keine Schriftzeichen als Symbol** auf Knöpfen und Links (× ✕ + − ↑ ↓ ← → ‹ › ▾ ▸ ⋯). Pfeile und Zeichen im Fließtext oder in Daten („A → B“, „Text → Base64“) sind kein Knopf und bleiben.
- **Nur Symbole aus `components/Icon.tsx`** (24 × 24, Linie, Strichstärke 2, Farbe aus dem Text): schliessen, plus, minus, pfeil-hoch, pfeil-runter, zurueck, weiter, pfeil-unten, pfeil-rechts, bearbeiten, loeschen, kopieren, herunterladen, extern, haken, mehr u. a.
- **Knopf nur mit Symbol nur über `components/IconButton.tsx`** mit Pflicht-Beschriftung `label` (wird `aria-label` und Tooltip; abweichender Tooltip über `title`, z. B. „Detail schließen (Esc)“). Varianten: zweitrangig (Vorgabe, weiß mit Rahmen), leise (`ghost`, ohne Rahmen, in Zeilen und Köpfen), Gefahr (`danger`, mit Bestätigung), Hauptaktion (`primary`); `plain` nur für Knöpfe mit eigener Gestaltung (z. B. Suche leeren). Größe 44 px, `small` (32 px) nur in dichten Zeilen am PC; mit dem Finger bleibt jeder Knopf 44 px groß.
- Braucht der Symbolknopf eine Bestätigung (z. B. Entfernen mit Folgen), dann `ConfirmIconButton` aus `components/ConfirmDialog.tsx`: dieselben Angaben wie `IconButton`, dazu `confirm` und `onConfirm`. Die alte Klasse `row-button` gibt es seit 0.307.2 nicht mehr.
- **Nur Symbol** bei allgemein bekannten Aktionen: Schließen, Entfernen in einer Dateikarte, Suche leeren, Nach oben/unten, Spalte hinzufügen am Tabellenrand. **Sonst Symbol und Text**: das Symbol (`<Icon name="…" small />`) vor dem Text, bei „Nächste“, „weiter“ und Verweisen dahinter; das Element bekommt die Klasse `with-icon`. Ein Symbol nur, wo es beim Erkennen hilft, nie zur Zierde an jedem Knopf.
- Auf- und zuklappen: `pfeil-rechts` (zu) bzw. `pfeil-unten` (auf) vor dem Text, `aria-expanded` am Knopf.
- Ein Test (`components/IconButton.test.tsx`) findet Schriftzeichen als Symbol im Code und schlägt fehl.
- Seit 0.296.2 auch die Sortierrichtung in Spaltenköpfen (`SortHeader`: `pfeil-hoch`/`pfeil-runter`) und die An/Aus-Zeichen in Dienstlisten der Lizenzpakete (`haken`/`schliessen`). Der Test in `components/IconButton.test.tsx` findet solche Zeichen auch als Text in Anführungszeichen.

### Bestätigen

Jede Aktion mit Folgen fragt vorher in einem **Bestätigungsdialog** nach (`components/ConfirmDialog.tsx`: `ConfirmButton` für einen Knopf, `useConfirm` z. B. für das Absenden einer Maske). Keine Rückfragen mehr direkt in der Seite („Wirklich löschen?“, „Ja, …“).

- **Wann:** Löschen, Verwerfen, Entfernen von Gespeichertem, Buchen, Abschließen und Wieder öffnen, Freigeben und Zur Freigabe senden, Zusammenlegen, Abbrechen eines Vorgangs, Abmelden anderer Geräte, Trennen von Konten und alles, was andere sehen oder was sich nicht einfach zurücknehmen lässt.
- **Nicht:** Speichern einer Maske, Filter, Ansicht wechseln, Entfernen in einer Maske vor dem Speichern, Dinge nur im eigenen Browser (z. B. Bild in einem IT-Tool), „Alle als gelesen“, Abmelden auf diesem Gerät.
- **Inhalt:** Überschrift als Frage mit dem Gegenstand („Rechnung buchen?“), ein bis zwei Sätze, was genau passiert, und der Knopf mit dem Verb der Aktion („Buchen“, „Löschen“), nie „OK“ oder „Ja“. Lässt sich die Aktion nicht zurücknehmen: `danger` (roter Knopf, Warnsymbol, Hinweis „Das lässt sich nicht rückgängig machen.“); lässt sie sich zurücknehmen, steht im Text wie.
- **Gerät:** PC und Tablet ein Fenster in der Mitte, Handy ein Blatt von unten mit großen Knöpfen untereinander (Aktion oben).
- **Bedienung:** Der Fokus startet auf „Abbrechen“; Esc, Klick daneben und am Handy Wischen nach unten brechen ab. Während die Aktion läuft, bleibt der Dialog offen und gesperrt; Fehler zeigt die Seite danach an.
- **Verlassen mit Ungespeichertem:** Hat eine Seite Änderungen, die noch nicht gespeichert sind, zeigt sie die Marke „nicht gespeichert“ und fragt vor dem Verlassen („Seite verlassen?“, Knopf „Verlassen“): beim Wechsel innerhalb der Werkbank und bei Zurück und Vor im Dialog, beim Schließen oder Neuladen mit der Rückfrage des Browsers. Umsetzung nur über `useLeaveGuard(dirty)` aus `components/LeaveGuard.tsx`, die Seite rendert den zurückgegebenen Dialog.

### Rückmeldungen

Gilt auf PC, Tablet und Handy.

- Jede Rückmeldung nach einer Aktion (gespeichert, gelöscht, gesendet, Fehler) erscheint **immer im sichtbaren Bereich**, unabhängig davon, wie lang die Seite ist und wo gerade gescrollt ist. Eine Meldung nur an der Stelle im Formular reicht nicht, wenn sie außerhalb des Bildschirms liegen kann.
- Ort: fest am Bildschirmrand, nicht über der Kopfzeile und nicht unter der Leiste unten auf dem Handy; sie verdeckt keine Knöpfe dauerhaft. Haftet unten eine Leiste (Antwortleiste der Tickets, Knöpfe einer Maske, Auswahlleiste, Tabellenleiste der Doku), steht die Meldung darüber (seit 0.296.3, `BOTTOM_BARS` in `components/Feedback.tsx`; neue haftende Leisten bekommen `data-leiste-unten`). Sonst stünde die Maus beim Klick auf einen Knopf der Leiste auf der Meldung, die dann pausiert und stehen bleibt.
- Erfolg: `role="status"`, verschwindet nach einigen Sekunden von selbst und lässt sich vorher schließen.
- **„Rückgängig“ in der Meldung** (seit 0.333, `action` an der Meldung): für Handgriffe, die man oft und schnell macht und die sich ganz zurücknehmen lassen, z. B. ein Gerät im Rack ziehen. Ersetzt dort die Rückfrage. Die Meldung bleibt 12 Sekunden; es muss immer einen zweiten Weg geben, und „Rückgängig“ überschreibt nie, was inzwischen jemand anderes geändert hat (Server prüft den bisherigen Stand, 409). Danach geht der Fokus zum Eintrag. Führt die Aktion auf eine andere Seite, kann daneben ein Link zum Eintrag stehen (`link`, seit 0.446); beide stehen dann unter dem Text. Beispiel: „Wieder einbauen“ und „Gerät öffnen“ nach dem Ausbauen aus einem Rack.
- Fehler: `role="alert"`, bleibt stehen, bis man sie schließt oder die Aktion wiederholt; sagt, was passiert ist und was man tun kann.
- Feldfehler bleiben zusätzlich am Feld (mit `aria-describedby`), damit man weiß, was zu korrigieren ist.
- Kontrast, Fokus und Tastaturbedienung wie überall (WCAG 2.2 AA); die Meldung nimmt nicht den Fokus weg.
- Umsetzung: `components/Feedback.tsx` (`<Feedback message={message} onClose={() => setMessage(null)} />`, Meldung als `{ kind: "status" | "alert", text }`). Nicht je Seite nachbauen. Erfolg verschwindet nach 6 Sekunden. Rückmeldungen innerhalb eines offenen Dialogs bleiben im Dialog, weil er ohnehin sichtbar ist.

### Abstände

Bedienelemente (Knöpfe, Links in Knopf-Optik, Felder) berühren sich nie. Der Abstand kommt immer vom Behälter, nie vom einzelnen Element.

- **Stufen:** Abstände nur aus den Variablen in `styles.css`: `--abstand-0` 2 px (fein, z. B. in Badges), `--abstand-1` 4 px, `--abstand-2` 8 px (zwischen Knöpfen), `--abstand-3` 12 px, `--abstand-4` 16 px (zwischen Blöcken), `--abstand-5` 24 px, `--abstand-6` 32 px. Neue Regeln nutzen nur diese Stufen (ausgenommen `0`, `1px` und die Abstände des Seitenmenüs aus dem Konto), für `gap`, `margin` und `padding`. Seit 0.308.1 nutzen alle Lücken (`gap`) in `styles.css` die Stufen; `components/Spacing.test.ts` schlägt bei jedem anderen Wert fehl. Erlaubt sind daneben nur die festen Variablen `--lt-gap`, `--nav-item-gap` und `--nav-group-gap`. Symbol und Text im selben Knopf oder Link stehen mit `--abstand-1` (wie `.with-icon`). Ältere Zwischenwerte bei `margin` und `padding` werden **je Bereich** umgestellt, wenn er ohnehin geändert wird; dafür gibt es keinen Test, dort gilt die Regel beim Review.

- **Knopfgruppen nur in einem Behälter mit `gap`:** `.actions` (8 px, bricht um), in Tabellenzellen `.row-actions` als `div` in der Zelle (nie die Zelle selbst flex machen). Eigene Klassen für Kopf, Liste oder Leiste dürfen Lage und Ausrichtung ändern, den Abstand nehmen sie von `.actions` oder haben selbst `gap`.
- **Nicht:** ein Leerzeichen `{" "}` zwischen Knöpfen, `margin` am Knopf, `.button + .button`. Bricht die Zeile um, fehlt sonst der Abstand nach oben.
- **Mindestabstand 4 px**, Vorgabe 8 px zwischen Knöpfen. Bewusst verbundene Gruppen bekommen am Behälter `data-abstand="verbunden"` (z. B. Ansicht „Kompakt/Ausführlich“, Schwerebalken, Emoji-Raster, Räume im Grundriss, Geräte im Netzplan); Segmentknöpfe (`.segmented`) gelten von selbst als verbunden; in einer Leiste nehmen sie `compact` (ohne Beschriftung darüber, Knöpfe ohne Lücke).
- **Erste Zeile im Blatt:** Das „×“ haftet oben rechts; die erste Zeile eines Blatts hält 52 px frei (`.detail-sheet > .detail-body > :first-child`). Inhalte im Blatt stehen in `div.detail-body` (Modul-Label, Überschrift, Inhalt).
- **Was nicht zählt:** Reiter, Einträge von Menüs, Klapplisten und Bäumen, Zeilen einer Liste untereinander, Elemente ineinander (z. B. „Suche leeren“ im Feld) und alles auf einer anderen Ebene (haftende Leisten, Blätter, Klapplisten über dem Inhalt). Beim Info-Symbol zählt der sichtbare Kreis, nicht die größere Tippfläche.
- **Prüfung:** Der E2E-Helfer `expectNoA11yViolations` (über `expectControlsApart`) meldet auf jeder geprüften Seite Bedienelemente, die sich berühren oder näher als 4 px stehen; `components/Spacing.test.ts` findet Leerzeichen zwischen Knöpfen, Behälter von Aktionen ohne `gap` und Abstände am Knopf.

## 4. Status-Badges

Einheitlich für die ganze App, immer mit Text (nie nur Farbe):

| Bedeutung | Beispiel | Farbe |
|---|---|---|
| Handlung nötig | Offen, Wartet auf mich, zu prüfen, Partner fehlt | Orange |
| Erledigt / positiv | Gewollt, Abgeschlossen, Zustimmung | Grün |
| Negativ / Abweichung | Ungewollt, Abgelehnt, weicht ab | Rot |
| Information / Wartend | Neu, Geplant, Rechnung liegt vor, Neue Funktion | Blau (mit feinem Rahmen, damit es auf einer gewählten, blau hinterlegten Zeile sichtbar bleibt) |
| Neutral | Nicht pflichtig, Idee | Grau |
| KI-Vorschlag | KI-generiert, ungeprüft | Violett |

- **Farbige Marke** (Rolle der Rack-Geräte, seit 0.388.0, `modules/racks/RoleTag.tsx`): Fläche und Rand leicht in einer der acht festen Farben (`frontend/src/palette.ts`), davor ein Punkt, die Schrift bleibt Textfarbe. Sie ordnet zu und sagt nichts über einen Zustand; der Name steht immer dabei. Gewählt wird die Farbe mit `components/ColorChoice.tsx`, vorgeschlagen ist die am seltensten genutzte.

## 5. Wiederkehrende Elemente

Diese Elemente gibt es genau einmal und überall gleich. Gemeinsame Komponenten liegen in `frontend/src/components`, gemeinsame Bausteine der Gestaltung als Klassen in `frontend/src/styles.css` (z. B. `panel`, `rows`, `pill`, `chip`, `hint-box`, `split`):
Kopfzeile, Navigation, Seitentitel, Filter-Chips, Tabelle, Listeneintrag, Detailbereich, Status-Badge, Schrittleiste (Workflow), Protokoll, Kommentarfeld mit Regelhinweis, Vorher/Nachher-Ansicht, Kachel, Hinweisbox (Info/Warnung/Fehler), leerer Zustand, Ladezustand, Fehlerseite.

### Zurück-Links

- **Ein Baustein:** Jeder Rücksprung zur übergeordneten Seite oder Liste entsteht nur über `components/BackLink.tsx`. Ein Test (`BackLink.test.tsx`) hält fest, dass es keine eigenen „Zurück zu …“-Links oder `case-back`-Links mehr gibt.
- **Ort:** ganz oben auf der Seite, über Modul-Label und Überschrift. In Liste und Ansicht nebeneinander steht er oben in der Ansicht, nur schmal sichtbar (Klasse `case-back`).
- **Aussehen:** Pfeil nach links, dahinter nur das Ziel („Einstellungen“, „Alle Geräte“), Linkfarbe, halbfett, ohne Unterstrich. Beim Darüberfahren und mit Fokus eine blaue Fläche, der Pfeil rückt nach links. Klickfläche mindestens 44 px hoch.
- **Kompakter Kopf** (`compact`, seit 0.382.0): Auf Arbeitsseiten, deren Inhalt die Höhe braucht (bisher nur der Raum mit Racks), steht der Rücksprung als Pfeilknopf links neben der Überschrift, ohne Modul-Label. Name für Screenreader und Tooltip bleiben „Zurück: <Ziel>“.
- **Screenreader** hören „Zurück: <Ziel>“. Es bleibt ein echter Link mit Adresse, Strg+Klick öffnet einen neuen Tab. Schließt er nur eine Ansicht auf derselben Seite, übernimmt `onBack` das.
- **Mehrere Wege zur Seite (seit 0.453):** Der Rücksprung führt dorthin, woher man kam, und nennt es: „Zurück: sw-1“. Dafür bekommt der `BackLink` einer Detailseite `toOrigin`; sein `to` bleibt das Ziel, wenn es keine Herkunft gibt (Menü, Suche, neuer Tab). Die Herkunft merkt sich die Werkbank im Speicher des Tabs (`router.ts`, `fromHere`), im Verlauf des Browsers steht nur ein Schlüssel dazu. Ein geteilter Link verrät sie also nicht, und nach dem Neuladen oder Abmelden gilt wieder die Liste. Gesetzt wird sie bei Links und klickbaren Zeilen im Inhalt und in Fenstern, nie im Menü. Der ganze Weg bleibt erhalten, auch über mehrere Seiten.
  - Der Name kommt aus der Überschrift der verlassenen Seite. Passt sie nicht (Zusätze, kurzer Name), trägt das Element mit dem passenden Text `data-herkunft`.
  - Kam man aus der Liste, die `to` nennt, behält der Link deren gewohnten Namen; Filter und Ansicht der Liste sind wieder da.
  - Gleichrangige Seiten (Mitglieder eines Stacks) wechseln mit `<Link beside>`: Die Herkunft bleibt.
  - **Stelle auf der Seite** (`components/usePagePosition.ts`, seit 0.470.1): Eine andere Seite beginnt oben, „Zurück“ (Link und Browser) führt an die alte Stelle. Als dieselbe Seite gilt gleiche Komponente mit gleichem `key` im Layout; dort bleibt die Stelle bei Reitern und Auswahl. Ersetzt der Eintrag am Handy die Liste, beginnt auch er oben. Führt etwas anderes als der `BackLink` zurück zur Liste, bekommt es `<Link returns>` bzw. `asReturn`. Wer gezielt zu etwas springt, tut das nach dem Laden mit `scrollIntoView`.
  - Listen ohne eigenen Rücksprung, die man auch aus einem anderen Bereich öffnet (Verleih aus dem Ticket), zeigen ihn mit `OriginLink` nur dann.
  - `?von=` gibt es nur noch für Rack und Gerät (`modules/racks/rackReturn.ts`, seit 0.446), weil dort auch die Stelle im Rack mitkommt.
- **Suchtext:** Listen merken sich den Suchtext auf demselben Weg mit `useKept("suche")`. Er ist nach „Zurück“ wieder da, steht aber weder in der Adresse noch im Verlauf, weil er Namen enthalten kann.
- **Nicht dafür:** „Zurück“ in Assistenten und Schritt-Abläufen (Knopf neben „Weiter“), Blättern (Vorige, Nächste), das Pfeilsymbol im Ticket-Kopf (`IconButton`-Muster).

### Leere Listen

- **Ein Baustein:** Eine leere Liste entsteht über `components/EmptyList.tsx`, nicht als eigener Satz je Seite.
- **Mit Filter:** „Keine <Dinge> für diese Auswahl.“ und daneben „Filter aufheben“ (dieselbe Funktion wie in der Filterleiste).
- **Ohne Filter:** sagen, dass es noch nichts gibt („Noch keine Geräte im Bestand.“, „Keine offenen Änderungen.“), und, wo es keinen Knopf im Kopf der Seite gibt, den nächsten Schritt als Knopf daneben. Denselben Knopf nicht doppelt zeigen.
- **Nicht eingerichtet** ist kein leerer Zustand: dann ein Hinweis mit Link zur Stelle, an der es eingerichtet wird (z. B. Verwaltung › Verbindungen), und auf Übersichten kein grünes „alles geprüft“.

### Ladeanzeige

- **Ein Baustein:** Was lädt, zeigt überall `components/Loading.tsx`: Einschübe fallen ins Rack wie im Spiel, daneben oder darunter „Wird geladen …“. Keine eigenen Sätze, Balken oder Kreise je Seite; der Test in `components/Loading.test.tsx` hält es fest.
- **Groß (`page`)** in der Mitte für ganze Seiten, Reiter und Hauptlisten. **Klein**, eine Zeile, für Kästen, Fenster, Blätter und Felder.
- **Nur Text** in Knöpfen, Auswahlfeldern, Trefferlisten und Tabellenzellen, mitten im Satz und in Vorschauen, die sich beim Tippen neu rechnen. Bleibt eine Maske beim Warten bedienbar, steht die kleine Fassung in der Knopfleiste (z. B. „Aus NetBox holen“).
- **Text:** „Wird geladen …“, bei einem Teil der Seite mit Namen („Anschlüsse werden geladen …“). Bekannte lange Wartezeiten nennt der Satz.
- **Zeit:** Die Anzeige erscheint nach 0,4 Sekunden, damit kurzes Laden nicht flackert. Groß steht nach acht Sekunden dabei, dass es länger dauert.
- **Ansage und Bewegung:** `role="status"`, das Bild ist nur Schmuck (`aria-hidden`). Laden mehrere Kästen zugleich, meldet sich einer (`silent` an den übrigen). Bei „Bewegung reduzieren“ steht das Bild still.

### Angaben zum Nachlesen (dichte Liste)

- **Wofür:** viele kurze, nur lesende Angaben zu einem Ding, etwa technische Daten, Garantie oder Kenndaten aus einem anderen System. Für wenige, wichtige Angaben bleibt die normale Liste `dl.facts` (Name klein über dem Wert).
- **Aussehen:** `dl.facts.facts-dense`: Name links leise, Wert rechts in normaler Schrift, eine feine Linie je Zeile, Spalten nach Platz (am PC zwei bis drei, am Handy eine). Vergangenes (abgelaufene Garantie) bekommt `is-past` und ein Wort dazu, nicht nur Farbe.
- **Nichts doppelt:** Was schon im Kopf der Seite steht (Seriennummer, Hersteller und Modell, Bezeichnung), wiederholt die Liste nicht.
- **Teile mit eigener Überschrift** im selben Kasten: `tech-part` mit `tech-part-head` (Überschrift links, Links und Knöpfe rechts). Knöpfe und Kennzeichen im Kopf eines Kastens stehen in `panel-head-actions`.
- **Lange oder seltene Angaben** (Produktkennung, alle Merkmale) stehen aufklappbar in `details.inline-details`, die Zusammenfassung ist ein Link-farbiger Text mit 44 px Klickfläche am Handy.

### Aufgaben

- **Was eine Aufgabe ist:** etwas, das eine Person tun kann und das verschwindet, sobald es getan ist. Fehler eines Systems (fehlgeschlagener Abruf, Verbindung weg) sind keine Aufgabe, sondern Glocke und Hinweis auf der Seite.
- **Bereich und Unterbereich:** `module` ist der Name im Menü (`AREAS` in `core/tasks.py`), `area` der Unterbereich (z. B. „Lizenzverwaltung“). Angezeigt wird der Bereich klein, der Unterbereich vor der Unterzeile („Lizenzverwaltung · …“).
- **Titel:** sagt, was zu tun ist, als Verb („Rechnung prüfen und buchen“), in Einzahl oder Mehrzahl nach der Zahl (`counted`). Die Zahl steht daneben, nicht im Titel. Kein Zustand als Titel („… warten auf Freigabe“).
- **Unterzeile:** ein kurzer Satz, warum es dich betrifft oder was genau zu tun ist.
- **Gruppe:** „Mit Frist“ nur bei einem echten Termin, „Für dich“ nur, wenn es dir zugewiesen ist oder nur du es bestätigen kannst, sonst „Zum Abarbeiten“.
- **Ziel:** führt genau zu den betroffenen Einträgen, gefiltert über `?ansicht=<wert>` (Zielseite liest es mit `viewParam` aus `router.ts`) oder einen Sprung (`#…`). Ein Test prüft Bereich, Ziel und Titel aller Quellen.

### Fenster in der Kopfzeile

- Glocke und „Meine Aufgaben“ öffnen ein Fenster rechts oben (am Handy unter der Kopfzeile über die ganze Breite). Esc und ein Klick daneben schließen es, mit Esc geht der Fokus zurück auf den Knopf. Unten steht der Weg zur ganzen Seite („Alle anzeigen“, „Alle Aufgaben auf der Startseite“).
- Umsetzung nur über `components/usePopover.ts` und die Klassen `bell-panel`, `bell-head`, `bell-foot`. Am Handy öffnet „Aufgaben“ in der Leiste unten die Aufgaben als Blatt von unten (`TasksSheet`).

### Bilder in den Neuigkeiten

- Geänderte Bedienung oder eine neue Seite bekommt in `frontend/src/release-notes.ts` am Abschnitt `images`: bei geänderter Bedienung „Vorher“ und „Nachher“, bei Neuem ein Bild. Reine Fehlerbehebungen und unsichtbare Änderungen bleiben ohne Bild.
- Nur Screenshots aus der Testumgebung mit erfundenen Daten (`e2e/scripts/neuigkeiten-bild.mjs`), nie aus einer echten Instanz. Hell, 2-fach, auf den betroffenen Ausschnitt zugeschnitten.
- WebP in `frontend/src/assets/neuigkeiten`, Name `<version>-<thema>-<vorher|nachher>.webp`, höchstens 150 KB, mit Alternativtext (Pflicht) und kurzer Bildunterschrift. Klick zeigt das Bild groß (Esc schließt). Der Test in `NewsPage.test.tsx` prüft Datei, Größe und Alternativtext.

### Leiste über einer Arbeitsfläche

- **Wofür:** Umschalter und Werkzeuge über einer Zeichnung oder einem Plan (Vorbild: Raum mit Racks, `.rack-bar`). Der Kopf darüber hat eine Zeile, damit die Arbeitsfläche früh beginnt.
- **Nichts springt:** Die Leiste ist in jeder Darstellung gleich hoch, feste Umschalter behalten ihren Platz. Wird es eng, klappen Werkzeuge in einen Knopf mit Fläche darunter (`components/DropButton.tsx`), sie brechen nicht in eine weitere Zeile um. Mit wenig Platz hat die Leiste von vornherein zwei Zeilen.
- **Fläche unter einem Knopf** (`DropButton`): bleibt im Inhalt, verdeckt also nie das Menü und ragt nie über den Rand. Lange Listen darin bekommen `sheet` (Überschrift): Am Handy öffnen sie als Blatt von unten. Wechselt man über den Namen der Seite zu einem anderen Eintrag, ist der Knopf mit `heading` zugleich die Überschrift (Vorbild: „Raum wechseln“, `modules/racks/RoomPicker.tsx`).
- **Seltene Aktionen** stehen unter „…“ (`components/MenuButton.tsx`, „Weitere Aktionen“), die Hauptaktion immer als eigener Knopf daneben.
- **Was in sich rollt,** ist mit der Tastatur erreichbar (`tabIndex`, `role="region"` mit Namen), und Stehendes verdeckt den Fokus nicht (`scroll-padding`).

### Breite und Lesemodus

- **Breite:** Unter Konto › Darstellung (und als Schalter im Kontomenü) wählt jede Person „Normal“ oder „Breiter“ (`layoutWidth.ts`, Attribut `data-breite` am Wurzelelement, gilt für diesen Browser). „Breiter“ hebt `.page` auf 1600 px und `.page-wide` auf 1840 px. Fließtext (`.page-sub`, Absätze direkt in Seite, Panel und Detail) behält höchstens 90 Zeichen Zeilenlänge. Neue Seiten bauen auf `.page`/`.page-wide` auf und legen keine eigene feste Höchstbreite für den ganzen Inhalt fest; Tabellen, Matrizen, Raster und Boards nutzen die verfügbare Breite, Text bekommt eine Lesebreite. Die Seite eines Raums mit Racks nutzt in beiden Einstellungen das ganze Fenster, weil sie eine Zeichnung ist und kein Text.
- **Lesemodus:** Seiten, die man vor allem liest (Doku-Seite in der Ansicht, Handbuch-Thema, Neuigkeiten, Ticket, IT-Projekt auf den Reitern Übersicht und Jour Fixe, Prüfblatt), haben im Kopf den Knopf „Lesemodus“ (`components/ReadingMode.tsx`, Attribut `data-lesemodus`). Er blendet Menü, Bereichsleiste, Schnellzugriff am Handy und Werkzeuge aus und stellt den Inhalt mittig in Lesebreite mit etwas größerer Schrift. Esc oder „Lesemodus beenden“ schaltet zurück (im Prüfblatt schließt Esc das Blatt), beim Verlassen der Seite oder des Reiters endet er von selbst; er wird nicht gespeichert. Was im Lesemodus stört (Werkzeugleisten, Bearbeiten, Seitenspalten), bekommt die Klasse `no-read`. Formulare, Listen und Arbeitsseiten bekommen keinen Lesemodus.

## 6. Farben und Schrift

- Schrift: Inter (Text), JetBrains Mono (Pfade, Werte, Befehle). Beide liegen in `frontend/src/fonts/` und werden von der Werkbank selbst ausgeliefert.
- Kopfzeile dunkel (`#14213D`), Akzent Orange (`#F2A33A`), Primärfarbe Blau (`#1F57C3`), Hintergrund `#EDF0F4` (seit 0.296.0, vorher `#F5F6F8`).
- Heller und dunkler Modus: Farben stehen ausschließlich als Variablen in `frontend/src/styles.css` (`:root` und `:root[data-theme="dunkel"]`). Neue Farben immer in beiden Blöcken anlegen, nie direkt in einer Regel.
- Farbthemes (seit 0.265.0): Werkbank (Standard, ohne Attribut), Petrol, Graphit, Aubergine und Hoher Kontrast, je hell und dunkel, in `frontend/src/farbthemes.css` (`:root[data-farben="…"]` und `…[data-theme="dunkel"]`). Ein Theme ändert nur die Grundfarben (Kopf, Primär, Link, Akzent, Flächen, Ränder, Text, Auswahl). Farben mit Bedeutung (Status, Bereichsfarben, Diagramme, Avatare) bleiben in jedem Theme gleich. Neue Grundfarben deshalb auch in jedem Theme anlegen; `src/farbthemes.test.ts` prüft die Kontraste. Die Akzentfarbe aus dem Branding gilt nur im Theme „Werkbank“.
- Kontraste mindestens 4,5:1 für Text, 3:1 für Bedienelemente und große Schrift.
- Hervorhebung in Codeblöcken der Doku (`--code-schluessel`, `--code-text`, `--code-kommentar`, `--code-variable`, `--code-befehl`, `--code-zahl`) steht wie alle Farben in beiden Blöcken.
- Inline-Styles (`style={…}`) nur für Werte, die aus Daten berechnet werden (Höhe einer Säule, Lage einer Markierung, Zahl der Spalten). Feste Maße gehören als Klasse in `styles.css`.
- **Branding:** In der Verwaltung lassen sich Name, Akzentfarbe, Logos (für hellen und dunklen Hintergrund) und Favicon festlegen. Die Kopfzeile ist in beiden Darstellungen dunkel und zeigt deshalb das Logo für dunklen Hintergrund. Aus der Akzentfarbe leitet `frontend/src/branding.ts` Primärfarbe, Links und Auswahl ab und passt sie je Darstellung an, bis die Kontraste oben eingehalten sind. Text in der Kopfzeile nutzt `--farbe-auf-kopf`, Text auf der Primärfarbe `--farbe-auf-primaer`.
- Die Werte stehen als CSS-Variablen am Anfang von `frontend/src/styles.css`.

### Unterscheidbarkeit (seit 0.296.0)

Bausteine müssen sich auf hellen Monitoren, Beamern und bei Farbsehschwäche voneinander abheben, nicht nur über einen Farbton.

- **Knöpfe:** Nebenaktionen (`button-secondary`, `button-danger`) haben einen Rand in `--farbe-rand-kontrast` (mindestens 3:1 gegen die Fläche, WCAG 1.4.11). Leise Knöpfe (`button-ghost`) bleiben ohne Rand.
- **Abschnitte:** Karten und Abschnitte (`--farbe-flaeche`) heben sich vom Seitengrund (`--farbe-grund`) mit mindestens 1,12:1 ab, ihr Rand (`--farbe-rand`) mit mindestens 1,4:1 gegen die Fläche. Keine Schatten.
- **Listen:** Die Zeile unter der Maus (`--farbe-hover`) mit mindestens 1,08:1. Die gewählte Zeile (`--farbe-auswahl`, mindestens 1,2:1) hat zusätzlich einen Balken links (`--farbe-auswahl-balken`, Textfarbe der Auswahl), damit sie nicht nur an der Farbe hängt. Der Zeilenkopf einer Listenzeile (`th` in `.row-link`) hat die Fläche der Zeile, nicht die des Tabellenkopfs. Der Tabellenkopf hat darunter einen kräftigeren Rand.
- **Hinweise (`hint-box`):** Streifen links (`--farbe-info-streifen`, `--farbe-warn-streifen`, `--farbe-bad-streifen`, `--farbe-ok-streifen`, mindestens 3:1) und ein Symbol je Art (Info, Warnung, Fehler, OK). Die Art ist damit auch ohne Farbe erkennbar. Das Symbol ist schmückend, der Text trägt die Aussage. Wer `hint-box` als Karte nutzt (z. B. `tool-result`), blendet Streifen und Symbol aus.
- **Gesperrte Felder:** gestrichelter Rand zusätzlich zur grauen Fläche.
- **Kopfzeile:** Linie unten (`--farbe-kopf-rand`), damit sie sich im dunklen Modus von der Seite abhebt.
- Die Mindestwerte prüfen `src/styles-kontrast.test.ts` (Werkbank, hell und dunkel), `src/farbthemes.test.ts` (Themes, außer „Hoher Kontrast“, das über schwarze bzw. weiße Ränder trennt) und `src/branding.test.ts` (aus der Akzentfarbe abgeleitete Auswahl).

## 7. Texte

- Deutsch. Anrede überall „du“, auch in den Ansichten für Betriebsrat und Geschäftsführung (entschieden).
- Buttons beschreiben die Handlung („Als gewollt markieren“, nicht „OK“).
- Fehlermeldungen sagen, was passiert ist und was man tun kann.

## 8. Masken und Suche

Gilt für jede Suche, jeden Filter und jede Eingabemaske auf PC, Tablet und Handy. Gemeinsame Komponenten: `components/Field.tsx` (`Field`, `Segmented`, `ChoiceCards`, `CheckChips`, `ErrorSummary`, `RequiredNote`, `problemFor`), `components/ListChoice.tsx` (`ListChoice` für Daten: bis vier Karten, ab fünf Suchfeld; `FixedChoice` für feste Werte: bis vier Knopfleiste, ab fünf Suchfeld), `components/ComboField.tsx` (mit `freeText` gilt auch ein frei getippter Text, z. B. ein Name, der nicht in Entra steht; ein Vorschlag ist dann erst nach ↑↓ markiert, Enter übernimmt nie ungefragt den ersten; mit `renderItem` eigene Treffer wie Personen mit Avatar, Name fett und darunter Mail · Abteilung), `components/SearchField.tsx`, `components/FilterBar.tsx`, `components/FormStep.tsx`, `components/MailRecipients.tsx` (Empfänger wie im Mailprogramm: Adressen als Chips mit ×, Vorschläge aus bekannten Kontakten, optional weitere aus einer Suche wie Entra über `search` – ab zwei Zeichen, kurz verzögert; Vorschläge in Gruppen „Beteiligte“ und „Aus Entra“, je Person Kreis mit Anfangsbuchstaben, Name fett und darunter Mailadresse · Abteilung, „Suche in Entra …“ während der Suche, neue Adresse tippen und mit Enter, Komma oder Verlassen übernehmen, Prüfung der Adresse am Feld); `components/FeedbackDialog.tsx` (Rückmeldung geben: Fenster rechts oben über der Seite, am Handy Blatt von unten; Art als `ChoiceCards`, Text als `Field`, Bildschirmfoto mit Vorschau, technische Angaben aufklappbar), `components/SignaturePad.tsx` (Unterschrift mit Finger, Stift oder Maus als PNG; daneben immer eine Alternative für Tastatur, z. B. Namen eintippen); Lage der schwebenden Fenster in `components/floating.ts`. Nie je Seite nachbauen.

### Suche und Filter

1. **Suchfeld zuerst:** sichtbare Beschriftung „Suchen“, Lupe, ein Platzhalter, der sagt, wonach gesucht wird (z. B. „Name, Seriennummer, Inventurnummer“). Ist etwas eingegeben, erscheint „✕“ zum Leeren.
2. **Echtzeit mit schwebendem Fenster:** Gesucht wird beim Tippen, ohne Knopf. Ab dem ersten Zeichen öffnet sich unter dem Feld ein schwebendes Fenster mit höchstens 5 Treffern (Titel, eine Zeile Zusatz, Nummer). Ein Klick öffnet den Eintrag; ↑↓ wählt, Enter öffnet, Esc schließt; unten „Alle n in der Liste“. Die Liste darunter filtert gleichzeitig mit. (`FilterBar` mit `search.hits`; ohne `hits` nur Suchfeld ohne Fenster, z. B. auf Seiten ohne Einträge zum Öffnen.)
3. **Weitere Filter** in derselben Zeile rechts daneben, jeder mit Beschriftung über dem Feld; die erste Option heißt „Alle …“.
4. **Status** als Chips mit Anzahl („Aktiv · 2“). Passen sie nicht in eine Zeile, wird daraus eine Auswahl. Ist ein Filter gesetzt, steht rechts „Filter aufheben“.
5. **Trefferzahl** unter den Filtern (`role="status"`). Ausnahme Raumliste unter dem Grundriss (seit 0.465): Suche und Auswahl stehen dort kompakt in einer Zeile, Beschriftung und ungefilterte Zahl nur für Screenreader, damit der Grundriss höher rückt. Ohne Treffer: „Nichts gefunden für …“ mit „Filter aufheben“.
6. **Handy:** Suche über die ganze Breite (Fenster ebenfalls schwebend, volle Breite, unten „In der Liste zeigen“); darunter Status als Auswahl und „Weitere Filter · n“, die in einem Blatt von unten öffnen, mit „Zurücksetzen“ und „Fertig“.

### Eingabemasken

1. **Beschriftung** immer über dem Feld, nie nur ein Platzhalter. Pflichtfelder mit „*“ (`aria-required`), oben einmal „Felder mit * sind Pflicht.“ (`RequiredNote`).
2. **Gleiches Aussehen:** Eingabe, Auswahl, Datum und Textfeld sehen gleich aus (`field-control`): 44 px hoch, Rahmen in der Kontrastfarbe, Radius 8 px, normale Schrift. Keine Standard-Auswahl des Browsers.
3. **Hinweis und Fehler:** Ein Hinweis steht klein unter dem Feld. Ein Fehler ersetzt ihn: roter Rahmen, Symbol und ein Satz, was zu tun ist (`aria-invalid`, `aria-describedby`).
4. **Beim Absenden:** oben ein Kasten „n Angaben fehlen noch“ mit Links zu den Feldern (`ErrorSummary`), zusätzlich zur Meldung am Feld. Geprüft wird beim Absenden, danach live; nicht schon beim ersten Tippen.
5. **Auswahl nach Anzahl der Möglichkeiten:**
   - 2–4 feste, die nicht mehr werden (Ja/Nein, Netto/Brutto): Knopfleiste (`FixedChoice` bzw. `Segmented`, `aria-pressed`).
   - Mehrfachauswahl aus wenigen festen Werten oder Einträgen (bis etwa acht, z. B. Zuständigkeiten): Chips mit echten Kontrollkästchen, die umbrechen (`CheckChips`), mindestens 44 px hoch; gewählt mit blauem Rahmen, leicht hinterlegt. Für mehr Einträge eine Auswahl mit Suche.
   - Daten, die wachsen können (Konten, Partner, Bereiche, Kategorien), mit 1–4 Einträgen: Auswahlkarten (`ListChoice`, intern `ChoiceCards`, Radio) mit Name und kurzer Erklärung in einem Raster, das umbricht (Karten mindestens 240 px breit, PC höchstens drei Spalten, Handy eine; mit `none` eine Karte „Kein …“). Gewählt: blauer Rahmen, leicht hinterlegt.
   - Ein einzelner fester Wert steht als Text da (`FixedChoice`).
   - Ab 5 Möglichkeiten, feste wie Daten: Feld mit Echtzeitsuche (`ComboField`, über `ListChoice` oder `FixedChoice`). In einem kleinen Fenster an der Schreibmarke immer das Suchfeld (`ListChoice compact`). Schon beim Antippen öffnet ein schwebendes Fenster über dem Inhalt mit der Zahl der Einträge („31 Räume · tippe zum Eingrenzen“); jedes Zeichen grenzt sofort ein („3 Treffer“), höchstens 20 sichtbar, mit Hinweis bei mehr. Je Treffer Name und eine Zeile Zusatz. ↑↓ wählt, Enter übernimmt, Esc schließt. Gewählt steht der Eintrag mit „Ändern“ im Feld. Bei mehr als einigen hundert Einträgen sucht der Server. Fehlt der Eintrag und lässt er sich mit wenigen Angaben anlegen, steht am Ende der Treffer „„X“ … anlegen“ (`create`, seit 0.455.0), nur solange keiner genau so heißt; die Angaben folgen an derselben Stelle im Fenster, nicht in einem zweiten.
   - **Zuletzt verwendet (seit 0.498.0):** Im Suchfeld für Abteilungen stehen ohne Eingabe die drei zuletzt von Hand gewählten oben, neueste zuerst, darunter „Weitere Abteilungen“; jede steht nur einmal da. Beim Tippen gilt die normale Suche, vorausgewählt wird dadurch nichts. Abteilungen wählt jede Maske über `components/DepartmentChoice.tsx`; für andere Listen `recent` an `ListChoice`. Ausgenommen: Filter und die Zeilen im Abgleich mit der Personalliste. Überschriften in der Trefferliste (`heading`) sind Gruppen mit `role="group"`.
   - Texte laufen nie heraus: Der Auswahlpunkt einer Karte hat eine eigene Spalte, lange Wörter werden getrennt (notfalls überall), Knöpfe und Treffer werden höher statt breiter.
6. **Aufbau:** längere Masken in Abschnitten mit Überschrift (`FormStep`, Nummern nur bei echter Reihenfolge); Felder, die von einem anderen abhängen, erscheinen erst mit ihm (z. B. Kündigungsfrist mit dem Laufzeitende), Eingetragenes bleibt sichtbar; am PC zwei Spalten, am Handy eine.
7. **Knöpfe** unten, beim Scrollen am unteren Rand haftend (`form-actions`). Die Hauptaktion zuerst und mit Verb („Gerät anlegen“, nicht „Speichern“ oder „OK“), dann „Abbrechen“. Am Handy beide gleich breit nebeneinander.
8. **Rückmeldung** nach dem Speichern über `Feedback` (siehe „Rückmeldungen“).

### Masken im Dialog

Budgetposten und Rechnungen (seit 0.313.0), Kontingente, Pakete, Stellen und Kontoarten der Lizenzverwaltung (seit 0.320.0), Verträge (seit 0.325.0), Partner und Konten (seit 0.326.0), Geräte, Arbeitsplätze und Stellen im IT-Bestand (seit 0.327.0), DNS-Zonen, DNS-Einträge, IP-Blöcke und Adressen (seit 0.328.0) sowie Einträge im Zeitplan und Rollen der Zuständigkeiten (seit 0.329.0) werden in einem Dialog über der Liste angelegt und bearbeitet (`components/FormDialog.tsx`). Liste, Auswahl und das Blatt mit dem Detail bleiben dahinter stehen. Software und Projekte werden im Dialog nur angelegt (seit 0.329.0), bearbeitet auf ihrer eigenen Seite. Geeignet für Masken, die aus einer Liste heraus gebraucht werden und auf einen Blick passen; die übrigen Masken bleiben, wo sie sind.

1. **Größe:** PC und Tablet ein Fenster in der Mitte, 1000 px breit, mit `wide` 1240 px (z. B. Beleg neben den Feldern), mit `narrow` 600 px für kurze Masken, höchstens so hoch wie der Bildschirm. Handy über den ganzen Bildschirm.
2. **Aufbau:** Kopf mit Überschrift, einer Zeile Zusatz und „Maske schließen“; Felder in Abschnitten mit Überschrift; Knopfleiste. Kopf und Knopfleiste stehen fest, nur die Felder scrollen. Pflichtangaben links, Freiwilliges rechts, wo der Platz reicht, sonst untereinander.
3. **Knopfleiste:** Hauptaktion mit Verb, dann weitere Aktionen, „Abbrechen“ zuletzt (kommt vom Baustein). Ergebnisse in Worten (z. B. die Summe) stehen daneben (`summary`), ein Fehler beim Speichern darüber (`error`), beides also immer im sichtbaren Bereich.
4. **Schließen:** Esc, „Maske schließen“, „Abbrechen“ und Klick daneben. Mit Eingaben fragt der Dialog „Eingaben verwerfen?“, beim Wechsel der Seite „Seite verlassen?“ (`dirty`, am einfachsten über `useDirty`). Esc schließt zuerst eine offene Trefferliste oder Erklärung. Während gespeichert wird, bleibt der Dialog offen.
5. **Fokus:** startet auf der Überschrift, bleibt im Dialog und kehrt danach zum Knopf zurück.
6. **Mehrere nacheinander:** „Anlegen und nächsten eintragen“ lässt den Dialog für den nächsten Eintrag offen; die Rückmeldung steht darin (`CreateActions`, `CreatedNote`). Nur, wo man oft mehrere hintereinander anlegt.
7. **Selteneres** klappt „Weitere Angaben (n)“ auf (`aria-expanded`); steht darin ein Fehler, ist es offen.
8. **PDF daneben:** `components/PdfPreview.tsx` zeigt eine gewählte oder gespeicherte PDF mit Blättern und Vergrößern, gezeichnet im Browser. Am Handy ist die Vorschau anfangs eingeklappt. Die Maske ist auch ohne Vorschau vollständig bedienbar.

9. **Ansehen, Bearbeiten, Entscheiden** (Lizenzverwaltung, seit 0.320.0): Ein Klick in der Liste öffnet das Blatt zum Lesen (`DetailSheet` mit `paging`, Aktionen in `foot`), Anlegen und Bearbeiten den Dialog darüber, entschieden wird im Fenster (`ReviewDialog`, seit 0.322.0). Blatt und Dialog brauchen verschiedene `key`s.
10. **„Wirkt auf: …“** (`.form-effect`) sagt am Ende der Maske, was das Speichern an anderer Stelle ändert. Ändert sich nur der Eintrag selbst, entfällt die Zeile.
11. **Fehler vom Server** als `error` in den Dialog. `Feedback` steht seit 0.322.0 über Fenstern und unter der Rückfrage.

### Schwebende Fenster (Suche und Auswahl)

1. Das Fenster liegt über dem Inhalt und verschiebt nichts (`position: fixed`, damit kein Kasten es abschneidet). Ist unten kein Platz, klappt es nach oben auf; es bleibt unter der Kopfzeile und über der Leiste unten am Handy.
2. Es schließt immer, wenn der Fokus das Feld verlässt (Klick daneben, Tab, Esc), und nach einer Auswahl. Ein Treffer lässt sich mit einem Klick wählen, ohne dass das Fenster vorher zugeht.
3. Technisch: Feld mit `role="combobox"`, `aria-expanded` und `aria-controls`; Treffer als `listbox` mit `option`; Trefferzahl als `role="status"`.
4. Mindestens 44 px je Treffer; nur die Trefferliste scrollt im Fenster, nie das Fenster und die Liste zusammen.
