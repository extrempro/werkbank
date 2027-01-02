import type { Area } from "./types";

const ADMIN = "Werkbank.Admin";
const CONFIG_READER = "Config.Reader";
const CONFIG_REVIEWER = "Config.Reviewer";
const EV_READER = "Evergreen.Reader";
const EV_EDITOR = "Evergreen.Editor";
const TENANT = "Tenant.Reader";
const LICENSE_MANAGER = "Lizenzen.Verwaltung";
const LICENSE_READER = "Lizenzen.Leser";
const BUDGET_READER = "Budget.Reader";
const BUDGET_EDITOR = "Budget.Editor";
const BUDGET_MANAGER = "Budget.Manager";
const TOOLS = "Tools.User";
const MONITORING = "Monitoring.Reader";
const MONITORING_REPORTS = "Monitoring.Berichte";
const MONITORING_ADMIN = "Monitoring.Admin";
const FORTIGATE = "FortiGate.Reader";
const NETBIRD = "NetBird.Reader";
const NETBIRD_ADMIN = "NetBird.Admin";
const PROJECTS_READER = "Projekte.Reader";
const PROJECTS_EDITOR = "Projekte.Editor";
const INVENTORY_READER = "Bestand.Reader";
const INVENTORY_EDITOR = "Bestand.Editor";
const SOFTWARE_READER = "Software.Reader";
const SOFTWARE_MANAGER = "Software.Manager";
const NETZ_READER = "Netz.Reader";
const NETZ_EDITOR = "Netz.Editor";
const NETZ_ADMIN = "Netz.Admin";
const RACKS_READER = "Racks.Reader";
const RACKS_EDITOR = "Racks.Editor";
const RACKS_ADMIN = "Racks.Admin";
const RACKS = [RACKS_READER, RACKS_EDITOR, RACKS_ADMIN];
const LOCATIONS = ["Standorte.Reader", "Standorte.Admin"];
const DEVICES = "Geraete.Zuordnung";
// Tickets: Kennzeichen aus den Rollen je Bereich (siehe navigation.ts)
const TICKETS_MEMBER = "tickets:bereich";
const TICKETS_SETTINGS = "tickets:einstellungen";
const DOKU_USER = "Doku.Nutzer";
const DOKU_ADMIN = "Doku.Admin";

/**
 * Das Handbuch der Werkbank: Bereiche wie in der Bereichsleiste, darin Teile wie im Seitenmenü
 * und je Thema eine Seite. Bei jeder Änderung an der Anwendung prüfen, ob ein Thema angepasst
 * werden muss, und die Info-Symbole mitpflegen (CLAUDE.md). Sprache: einfach, „du“, keine
 * Begriffe aus der Entwicklung.
 */

export const AREAS: readonly Area[] = [
  {
    id: "grundlagen",
    title: "Grundlagen",
    summary: "Anmelden, sich zurechtfinden, Aufgaben, Glocke, Suche und dein Konto.",
    roles: null,
    parts: [
      {
        title: null,
        topics: [
          {
            id: "was-ist-die-werkbank",
            title: "Was ist die Werkbank?",
            blocks: [
              {
                kind: "text",
                text: "Die Werkbank ist die Plattform der IT für wiederkehrende Arbeit rund um Microsoft 365, Freigaben, das IT-Budget und kleine Werkzeuge. Jeder Bereich ist ein eigenes Modul. Was du siehst, hängt von deinen Rollen ab: Wer zum Beispiel nur Evergreen lesen darf, sieht nur die Startseite und unter Microsoft 365 die Neuerungen.",
              },
              {
                kind: "terms",
                items: [
                  ["Werkbank", "Startseite und Suche"],
                  [
                    "Microsoft 365",
                    "Einstellungen des Tenants, Lizenzen, Benutzerzahlen, Zertifikate, Dienststatus, das Zuordnen neuer Geräte und die Neuerungen aus dem Nachrichtencenter (Evergreen): sichten, bewerten, mit Notizen festhalten und abschließen",
                  ],
                  [
                    "IT-Budget",
                    "Konten, Budgetposten, Verträge, Rechnungen und Partner je Geschäftsjahr",
                  ],
                  ["IT-Tools", "Rechner, Generatoren und Konverter für den IT-Alltag"],
                  ["IT-Monitoring", "regelmäßige Prüfungen, z. B. Zabbix, FortiGate und NetBird"],
                  [
                    "Dokumentation",
                    "Seiten in Arbeitsbereichen schreiben, mit Rechten und Versionen",
                  ],
                ],
              },
            ],
          },
          {
            id: "anmelden",
            title: "Anmelden und abmelden",
            blocks: [
              {
                kind: "steps",
                items: [
                  "Öffne die Adresse der Werkbank im Browser.",
                  "Wähle „Mit Microsoft anmelden“ und melde dich mit deinem Firmenkonto an. Je nach Einstellung fragt Microsoft nach einem zweiten Faktor.",
                  "Nach der Anmeldung landest du auf der Startseite.",
                ],
              },
              {
                kind: "text",
                text: "Anmelden kann sich nur, wem die IT eine Rolle für die Werkbank gegeben hat. Fehlt sie, meldet die Anmeldeseite das.",
              },
              {
                kind: "text",
                text: "Die Sitzung endet nach 30 Minuten ohne Aktivität und spätestens nach 8 Stunden. Dann zeigt die Werkbank einen Hinweis und du meldest dich neu an. Mit „Abmelden“ im Kontomenü oben rechts (dein Bild oder deine Initialen) beendest du die Sitzung sofort; die Anmeldeseite bestätigt das mit „Du bist abgemeldet“. Bei Microsoft bleibst du dabei angemeldet. An einem Gerät, das auch andere nutzen, meldest du dich deshalb auch bei Microsoft ab. Unter „Konto“ › „Angemeldete Geräte“ siehst du, wo du sonst noch angemeldet bist, etwa „Safari auf dem iPhone“. Dort meldest du ein anderes Gerät einzeln ab oder mit „Auf allen anderen Geräten abmelden“ alle außer diesem, zum Beispiel wenn du ein Gerät verloren oder weitergegeben hast.",
              },
              {
                kind: "hint",
                text: "Für die Verwaltung und wenn du Rechte vergibst (Rollen in Ticket-Bereichen, Personen in Doku-Arbeitsbereichen, Mitglieder und Rechte in IT-Projekten) verlangt die Werkbank eine frische Anmeldung, wenn deine letzte länger als 15 Minuten zurückliegt. Microsoft fragt dann noch einmal nach deinem Kennwort.",
              },
            ],
          },
          {
            id: "aufbau",
            title: "Aufbau der Oberfläche",
            blocks: [
              {
                kind: "list",
                items: [
                  "Kopfzeile: Name der Werkbank, Suchfeld, Glocke für Benachrichtigungen, „Meine Aufgaben“ (beides öffnet ein kleines Fenster) und rechts dein Kontomenü.",
                  "Bereichsleiste ganz links: ein Symbol je Bereich, zum Beispiel Start, M365, Monitoring, Bestand, Budget, Projekte und Tools. Fährst du mit der Maus darüber, steht der volle Name da. Handbuch und Verwaltung findest du im Kontomenü oben rechts.",
                  "Ein Punkt an einem Symbol zeigt: In diesem Bereich warten Aufgaben auf dich.",
                  "Seitenmenü daneben: oben der Name des Bereichs, darunter seine Seiten in Gruppen. Eine Gruppe klappst du mit einem Klick auf ihre Überschrift auf oder zu; dein Browser merkt sich das. Zähler zeigen, wie viele Aufgaben auf einer Seite warten.",
                  "„Menü einklappen“ unten im Seitenmenü lässt nur die Bereichsleiste stehen. Ein Klick auf einen Bereich öffnet das Menü wieder.",
                  "Am rechten Rand des Seitenmenüs sitzt ein kleiner Anfasser mit Punkten. Zieh ihn, um das Menü schmaler oder breiter zu machen (200 bis 480 Pixel). Mit der Tastatur geht es über die Pfeiltasten, ein Doppelklick setzt die Breite zurück. Dein Browser merkt sich die Breite für alle Bereiche.",
                  "Kontomenü oben rechts: Konto, Release Notes, Handbuch, Verwaltung (nur für Admins), hell, dunkel oder automatisch, „Zuletzt besucht leeren“ und „Abmelden“.",
                  "Auf dem Handy steht unten eine Leiste mit Start, Suche, Aufgaben und Menü. „Menü“ zeigt erst die Seiten des aktuellen Bereichs; über „Alle Bereiche“ kommst du in jeden anderen.",
                  "Bei Aktionen mit Folgen, etwa Löschen, Buchen, Abschließen, Freigeben oder andere Geräte abmelden, fragt die Werkbank in einem eigenen Fenster nach, am Handy als Blatt von unten. Dort steht, was genau passiert. Lässt sich etwas nicht rückgängig machen, ist der Knopf rot und es steht ein Hinweis dabei. „Abbrechen“, Esc, ein Klick daneben oder am Handy Wischen nach unten brechen ab.",
                  "Meldungen nach einer Aktion, zum Beispiel „gespeichert“ oder ein Fehler, erscheinen unten in der Mitte des Bildschirms, am Handy über der Leiste unten. So siehst du sie auch auf langen Seiten. Erfolgsmeldungen verschwinden nach ein paar Sekunden von selbst, solange die Maus nicht darauf steht; Fehler bleiben stehen, bis du sie mit „×“ schließt.",
                  "In Tabellen öffnet ein Klick irgendwo in die Zeile die Einzelheiten, nicht nur der Klick auf den Titel. Knöpfe und Links in der Zeile behalten ihre eigene Aktion. Mit Strg (am Mac Cmd) oder der mittleren Maustaste öffnest du eine Zeile in einem neuen Tab, wenn sie zu einer eigenen Seite führt. Markierst du Text in einer Zeile, zum Beispiel eine IP-Adresse, öffnet sich nichts.",
                  "Über Listen stehen Suche und Filter. Am Computer und Tablet wählst du den Status mit den Knöpfen darunter, „Filter aufheben“ setzt alles zurück. Auf dem Handy wählst du den Status aus einer Liste; die übrigen Filter öffnest du mit „Weitere Filter“, die Zahl daran zeigt, wie viele gesetzt sind. Sortieren und Gruppieren stehen hinter „Ansicht“; darunter siehst du, wie die Liste gerade geordnet ist. Auf dem Handy steht jeder Eintrag als eigene Karte untereinander.",
                  "„Gespeicherte Filter“ gibt es bei Tickets, Hardware, Stellen, Arbeitsplätzen, Rechnungen und IP-Adressen. Stell Suche, Filter, Sortierung und Gruppierung ein und wähle dort „Aktuellen Filter speichern“. Später holst du alles mit einem Klick auf den Namen zurück, auch an einem anderen Gerät. Veränderst du danach etwas, steht „geändert“ am Knopf; du kannst den Filter dann ändern oder einen neuen speichern. Mit Stift und Papierkorb benennst du um und löschst. Nur du siehst deine Filter, und von selbst stellt sich keiner ein.",
                ],
              },
              {
                kind: "hint",
                text: "Siehst du eine Seite nicht oder meldet die Werkbank „Seite nicht gefunden“, fehlt dir meist die passende Rolle. Wende dich dann an die IT.",
              },
            ],
          },
          {
            id: "aufgaben",
            title: "Startseite und „Braucht dich“",
            blocks: [
              {
                kind: "text",
                text: "Unter „Braucht dich“ sammelt die Startseite, was gerade für dich zu tun ist, aus allen Bereichen: zum Beispiel Änderungen bewerten oder bestätigen, dir zugewiesene Tickets, offene Kommentare in der Doku, Rechnungen buchen oder ablaufende Zertifikate. Jede Aufgabe führt mit einem Klick auf die passende Seite.",
              },
              {
                kind: "list",
                items: [
                  "„Mit Frist“: Dinge mit einem Termin, zum Beispiel ablaufende Zertifikate oder ein Vertrag, der bald gekündigt werden muss. Sie stehen immer oben.",
                  "„Für dich“: Dinge, die dir persönlich zugewiesen sind oder bei denen gerade etwas nicht läuft, zum Beispiel ein Ticket, ein Kommentar in der Doku oder ein fehlgeschlagener Abruf.",
                  "„Zum Abarbeiten“: Stapel, die du nach und nach erledigst, zum Beispiel Änderungen bewerten oder Rechnungen buchen.",
                ],
              },
              {
                kind: "text",
                text: "Unter der Begrüßung steht in einem Satz, was ansteht. Vor jeder Zeile zeigt ein Symbol, zu welchem Bereich sie gehört, dasselbe wie links in der Leiste. „Mit Frist“ nennt jede Frist einzeln mit Datum, die früheste zuerst, „Für dich“ alles, was dir zugewiesen ist. Mehr klappst du darunter auf. Angeheftete und zuletzt besuchte Seiten findest du links im Menü unter Start.",
              },
              {
                kind: "text",
                text: "Aufgaben werden nicht abgehakt. Sie verschwinden von selbst, sobald die Sache erledigt ist. Die Zähler laden bei jedem Seitenwechsel, nach jeder Änderung und alle fünf Minuten neu. Oben rechts öffnet „Meine Aufgaben“ ein kleines Fenster mit allen Aufgaben, so wie die Glocke, ohne dass du die Seite verlässt; am Handy öffnet „Aufgaben“ in der Leiste unten dasselbe als Blatt. Jede Aufgabe nennt ihren Bereich, sagt, was zu tun ist, und führt mit einem Klick genau zu den betroffenen Einträgen, schon passend gefiltert. „Mit Frist“ heißt: Ein Termin rückt näher oder ist vorbei. „Für dich“ heißt: Es ist dir zugewiesen oder nur du kannst es bestätigen. Alles andere steht unter „Zum Abarbeiten“. Fehler eines Systems, etwa ein fehlgeschlagener Abruf, sind keine Aufgabe; sie meldet die Glocke.",
              },
              {
                kind: "text",
                text: "„Stand der Systeme“ zeigt, wie es den angebundenen Systemen beim letzten Abruf ging, zum Beispiel Zabbix oder den Diensten von Microsoft 365. Was du dir ansehen solltest, steht oben, alles ohne Befund ist eingeklappt. Du siehst nur Systeme, die du auch öffnen darfst. Bei einer laufenden Störung steht zusätzlich ein roter Hinweis ganz oben.",
              },
              {
                kind: "text",
                text: "„Neu seit …“ nennt die wichtigsten Neuigkeiten seit deinem letzten Besuch: zuerst, was dich braucht, dann, was wichtig ist. Alles andere steht als Zahl darunter. „Alle ansehen“ öffnet die Einzelheiten unter „Was ist passiert?“. Mit „Alles gesehen“ zählt Neues ab jetzt.",
              },
            ],
            links: [{ to: "/", label: "Zur Startseite" }],
          },
          {
            id: "was-ist-passiert",
            title: "Was ist passiert?",
            blocks: [
              {
                kind: "text",
                text: "Die Seite „Was ist passiert?“ fasst zusammen, was sich in deinen Bereichen getan hat, während du weg warst. Grundlage sind deine Benachrichtigungen und Seiten in der Doku, die andere geändert haben. In der Budget-Verwaltung siehst du außerdem neue Budgetposten und Rechnungen, die andere angelegt haben, auch schon gebuchte.",
              },
              {
                kind: "list",
                items: [
                  "„Braucht dich“: Dinge, bei denen du etwas tun sollst, zum Beispiel eine Rechnung prüfen, ein zugewiesenes Ticket, eine Erwähnung oder eine Änderung in NetBird, die du bestätigen sollst.",
                  "„Wichtig“: Dinge, die du kennen solltest, zum Beispiel Störungen, kritische Änderungen, Fristen oder fehlgeschlagene Abrufe.",
                  "„Zur Info“: alles andere, zum Beispiel geänderte Doku-Seiten.",
                  "Mehrere Meldungen derselben Art stehen gebündelt in einer Zeile. Mit einem Klick klappst du sie auf.",
                ],
              },
              {
                kind: "text",
                text: "Du siehst nur, was du auch öffnen darfst; was dir verborgen ist, zählt auch nicht mit. Was du selbst geändert hast, steht nicht dabei. Arten, die du unter Konto › Benachrichtigungen abgeschaltet hast, fehlen auch hier.",
              },
              {
                kind: "list",
                items: [
                  "Zeitraum: „Seit letztem Besuch“, 24 Stunden, 7 Tage oder 30 Tage. Deine Wahl gilt für dein Konto, also auf jedem Gerät.",
                  "Bereich: zeigt nur einen Bereich, zum Beispiel nur Tickets.",
                  "Ein neuer Besuch beginnt, wenn du die Startseite nach mehr als zwei Stunden wieder öffnest. „Alles gesehen“ setzt den Stand sofort auf jetzt.",
                ],
              },
            ],
            links: [{ to: "/was-ist-passiert", label: "Zu „Was ist passiert?“" }],
          },
          {
            id: "anheften",
            title: "Seiten anheften und „Zuletzt besucht“",
            blocks: [
              {
                kind: "text",
                text: "Seiten, die du oft brauchst, heftest du mit dem Stern an. Der Stern steht neben jeder Seite im Seitenmenü (er erscheint, wenn du mit der Maus darüber fährst oder mit der Tastatur hinkommst) und neben der Überschrift der Seite. Ein gefüllter Stern heißt: angeheftet.",
              },
              {
                kind: "list",
                items: [
                  "Angeheftete Seiten stehen im Menü im Bereich Start unter „Angeheftet“, jeweils mit dem Namen ihres Bereichs. Du kannst bis zu 20 Seiten anheften.",
                  "„Zuletzt besucht“ steht im Menü darunter und zeigt die letzten fünf Seiten, die du geöffnet hast. Leeren kannst du die Liste im Kontomenü.",
                  "Beides gilt für dein Konto, also auf jedem Gerät. Fehlt dir später eine Rolle, verschwindet die Seite aus der Liste.",
                  "Am Handy siehst du angeheftete Seiten im Menü an einem kleinen Stern. Anheften geht am Computer oder Tablet.",
                ],
              },
            ],
          },
          {
            id: "benachrichtigungen",
            title: "Benachrichtigungen (Glocke)",
            blocks: [
              {
                kind: "text",
                text: "Die Glocke oben rechts meldet, was sich in deinen Bereichen getan hat, zum Beispiel eine neue Rechnung zur Prüfung, ein Vorgang, der auf dich wartet, eine Störung bei Microsoft 365 oder ein Zertifikat, das bald abläuft. Die Zahl an der Glocke zeigt die ungelesenen.",
              },
              {
                kind: "steps",
                items: [
                  "Wähle die Glocke. Es öffnen sich die neuesten zehn Benachrichtigungen; ungelesene sind fett und links markiert.",
                  "Ein Klick auf eine Benachrichtigung öffnet die passende Seite und markiert sie als gelesen.",
                  "„Alle als gelesen“ setzt alle auf gelesen. Escape oder ein Klick daneben schließt die Liste.",
                  "„Alle anzeigen“ öffnet die Seite „Benachrichtigungen“ mit den letzten 100.",
                ],
              },
              {
                kind: "text",
                text: "„Alle anzeigen“ zeigt die Benachrichtigungen der letzten 90 Tage. Die Werkbank sieht alle fünf Minuten nach Neuem.",
              },
              {
                kind: "steps",
                items: [
                  "Öffne im Kontomenü oben rechts „Benachrichtigungen“ (oder in der Glocke „Einstellungen“).",
                  "Unter „Arten und Wege“ steht je Art, ob du sie in der Glocke, per Mail, in Teams oder als Push bekommst. Am PC sind die Bereiche zugeklappt und zeigen ihren Stand, zum Beispiel „Glocke 3 von 4 · Push 2“; ein Klick auf den Bereich klappt die Arten auf. Am Handy tippst du auf eine Art, dann klappen die Schalter auf.",
                  "Mit „Schnell einstellen“ stellst du alle Arten auf einmal um, etwa auf „Nur Glocke“ oder „Glocke und Push“. Danach kannst du einzelne Arten wieder anpassen.",
                  "Für Push: zuerst „Push auf diesem Gerät einschalten“ und die Mitteilungen erlauben, dann je Art „Push“ einschalten. Auf iPhone und iPad geht das nur in der Werkbank-App vom Home-Bildschirm (Safari › Teilen › „Zum Home-Bildschirm“).",
                  "Hake an, was du möchtest. Jede Änderung gilt sofort.",
                ],
              },
              {
                kind: "text",
                text: "Push kommt nach wenigen Minuten auf alle deine angemeldeten Geräte und nennt nur Bereich und Anzahl, zum Beispiel „IT-Budget: 2 neue Benachrichtigungen“. Ein Tippen öffnet die Benachrichtigungen. Geräte und eine Testnachricht findest du auf derselben Seite. Anfangs ist alles in der Glocke an, Mail, Teams und Push sind aus. Per Mail und in Teams bekommst du höchstens alle 15 Minuten eine Sammelnachricht: wie viele Benachrichtigungen es in welchem Bereich gibt, mit einem Link in die Werkbank. Was genau passiert ist, steht nur in der Werkbank. Mitgeteilt wird nur, was nach dem Einschalten entsteht und was du noch nicht gelesen hast.",
              },
              {
                kind: "text",
                text: "Töne: Unter „Töne“ schaltest du „Töne abspielen“ ein. Dann erklingt ein Ton, sobald eine neue Benachrichtigung in der Glocke ankommt. Den Ton wählst du je Bereich in „Arten und Wege“ neben dem Namen des Bereichs, mit dem Lautsprecher hörst du ihn an; „Kein Ton“ macht einen Bereich still. Kommen mehrere Benachrichtigungen auf einmal, erklingt nur ein Ton.",
              },
              {
                kind: "hint",
                text: "Töne gelten nur für diesen Browser und nur, solange die Werkbank in einem Tab offen ist. Mit „Ruhezeit“ bleibt es von 18 bis 7 Uhr still, mit „Nur, wenn die Werkbank im Hintergrund ist“ klingt es nur, wenn du gerade in einem anderen Fenster arbeitest. Push am Handy spielt den Ton des Geräts.",
              },
              {
                kind: "hint",
                text: "Änderst du in einer Liste 500 oder mehr Einträge auf einmal, läuft das im Hintergrund weiter, auch wenn du die Seite verlässt. Die Glocke meldet dir, wenn es fertig ist, wie viele sich geändert haben und was aus welchem Grund übersprungen wurde.",
              },
              {
                kind: "hint",
                text: "Für die Verwaltung: Ein „Sicherheitshinweis“ kommt, wenn sich in 15 Minuten viele Anmeldungen oder Anfragen gehäuft haben, die die Werkbank abgewiesen hat, wenn sich jemand zum ersten Mal mit Admin-Rechten anmeldet oder Rechte geändert wurden. Er nennt nur Art und Uhrzeit und geht immer auch per Mail und Teams raus, sofern eingerichtet. Was genau war, steht im Audit-Log.",
              },
              {
                kind: "hint",
                text: "Die Glocke kennt nur Arten, die zu deinen Rollen passen. Bekommst du eine neue Rolle, meldet sie ab deiner nächsten Anmeldung auch die neuen Arten. Schaltest du eine Art in der Glocke aus, gibt es dafür auch keine Mail und kein Teams. Mail und Teams lassen sich nur wählen, wenn die Verwaltung sie eingerichtet hat.",
              },
            ],
            links: [
              { to: "/benachrichtigungen", label: "Zu den Benachrichtigungen" },
              { to: "/konto/benachrichtigungen", label: "Zu den Einstellungen" },
            ],
          },
          {
            id: "suche",
            title: "Suche",
            blocks: [
              {
                kind: "text",
                text: "Das Suchfeld in der Kopfzeile öffnet die Schnellsuche, ebenso Strg+K (am Mac ⌘K). Sie findet Seiten der Werkbank nach Name, Gruppe und Bereich, zum Beispiel „Rechnungen“ oder „Budget Statistik“. Darunter stehen nach einer kurzen Tipp-Pause die ersten Treffer aus den Inhalten, zum Beispiel eine Doku-Seite, ein Gerät oder ein Ticket. Ohne Eingabe zeigt sie, was du zuletzt besucht hast. Mit den Pfeiltasten wählst du einen Treffer, Enter öffnet ihn, Escape schließt die Suche. Auf dem Handy öffnest du sie mit „Suche“ in der Leiste unten.",
              },
              {
                kind: "text",
                text: "„Alle Treffer anzeigen“ unten in der Schnellsuche führt zur Seite „Suche“. Beide suchen in den Bereichen, die du sehen darfst: Seiten der Dokumentation, Tickets, IT-Bestand (Hardware, Stellen, Räume, Ausgaben, Rückgaben, Verleihe, Eintritte und Austritte), Zuständigkeiten, Racks, Netz, Software, IT-Projekte mit Aufgaben und Jour fixes, IT-Budget (Posten, Verträge, Rechnungen, Partner und Konten), Microsoft 365 mit Lizenzverwaltung, IT-Monitoring, Evergreen-Einträge, deine Rückmeldungen, IT-Tools und dieses Handbuch. Die Treffer sind nach Art gruppiert, „Weitere anzeigen“ holt den Rest dazu.",
              },
              {
                kind: "list",
                items: [
                  "Mehrere Wörter müssen alle vorkommen, die Reihenfolge ist egal: „X1 ThinkPad“ findet auch „ThinkPad X1“.",
                  "Tickets findest du über Nummer, Betreff, Melder, Kategorie und zuständige Person. Der Text der Nachrichten wird nicht durchsucht.",
                  "Rechnungen findest du über die interne und die externe Nummer, den Rechnungssteller und den Text der Positionen, Ausgaben und Verleihe auch über das Gerät.",
                  "Eine Doku-Seite findest du über Titel, Text und über das, was sie einbindet, zum Beispiel über den Namen eines Geräts in einer Gerätekarte. Das gilt nur für Dinge, die du in ihrem Bereich sehen darfst.",
                  "Mit einer ganzen IP-Adresse findest du auch das Netz, in dem sie liegt.",
                  "Evergreen-Einträge findest du auch über ihre Nummer, z. B. EV-2026-014.",
                  "Einstellungen findest du über Name, Pfad, Beschreibung oder Begründung.",
                  "Budgetposten findest du über ihre Nummer, z. B. BP-2026-012, über Name, Notiz und Tag.",
                ],
              },
              {
                kind: "text",
                text: "Suchfelder über Listen suchen beim Tippen; mit dem Kreuz im Feld leerst du sie. Felder, in denen du aus vielen Einträgen wählst (zum Beispiel Raum, Stelle, Gerät, Partner oder Vertrag), öffnen schon beim Antippen ein Fenster über der Seite: oben steht, wie viele Einträge es gibt, jedes Zeichen grenzt sofort ein. Mit den Pfeiltasten wählst du, Enter übernimmt, Esc oder ein Klick daneben schließt das Fenster. Gewählt steht der Eintrag mit „Ändern“ da. Pflichtfelder sind mit „*“ markiert.",
              },
            ],
            links: [{ to: "/suche", label: "Zur Suche" }],
          },
          {
            id: "info-und-hilfe",
            title: "Info-Symbole und Hilfe",
            blocks: [
              {
                kind: "text",
                text: "Wo du ein kleines „i“ neben einem Begriff siehst, steht eine kurze Erklärung dahinter. Klick oder tipp darauf, dann öffnet sie sich als Blase direkt daneben. „Mehr im Handbuch“ führt zum passenden Thema.",
              },
              {
                kind: "text",
                text: "Mit Esc, einem Klick daneben oder einem zweiten Klick auf das „i“ schließt du die Blase wieder. Mit der Tastatur erreichst du das „i“ wie jede andere Schaltfläche.",
              },
              {
                kind: "text",
                text: "Neben dem Titel jeder Seite steht „Hilfe“. Damit öffnest du das Thema im Handbuch, das zu der Seite passt, auf der du gerade bist.",
              },
              {
                kind: "text",
                text: "Im Handbuch stehen links die Bereiche in derselben Reihenfolge wie in der Bereichsleiste; ein Klick klappt einen Bereich auf. Jedes Thema hat eine eigene Seite. Oben im Menü suchst du in allen Themen. Am Handy öffnest du die Themen über „Alle Themen“.",
              },
              {
                kind: "hint",
                text: "Alle Erklärungen hinter den „i“ findest du gesammelt unter „Fragen und Hilfe“ › „Begriffe A–Z“.",
              },
            ],
            links: [{ to: "/handbuch/hilfe/begriffe", label: "Zu den Begriffen A–Z" }],
          },
          {
            id: "konto",
            title: "Konto, Darstellung und Neuigkeiten",
            blocks: [
              {
                kind: "text",
                text: "Das Kontomenü oben rechts (dein Bild oder deine Initialen) führt zur Seite „Konto“: deine Angaben aus Microsoft, deine Rechte je Bereich mit kurzer Erklärung, die angemeldeten Geräte, die Darstellung (automatisch, hell oder dunkel), die Breite (normal oder breiter: Tabellen und Übersichten bekommen auf großen Bildschirmen mehr Platz, Texte behalten ihre Lesebreite; auch im Kontomenü unter „Breiter“ umschaltbar), die Schriftgröße im Menü (klein, normal, groß, sehr groß) und die Abstände im Menü (kompakt, normal, weiträumig; mit dem Finger bleiben Einträge immer gut antippbar; alles gilt nur für diesen Browser), einen Link zu den Einstellungen der Benachrichtigungen und die Version der Werkbank. Dort führt „Lizenzen“ zu den Lizenztexten der fremden Bausteine, die in der Werkbank stecken.",
              },
              {
                kind: "text",
                text: "Unter „Darstellung“ wählst du außerdem die Farben: Werkbank (Nachtblau und Orange), Petrol, Graphit, Aubergine oder Hoher Kontrast. Jedes gibt es hell und dunkel. Die Wahl gilt für dein Konto, also auf allen Geräten. Farben mit Bedeutung bleiben in jedem Theme gleich, zum Beispiel offen, erledigt, Warnung und Fehler, die Farben der Ticket-Bereiche und die Farben in Diagrammen. „Hoher Kontrast“ hilft, wenn du schlecht siehst oder in einem sehr hellen Raum arbeitest. Den Standard für alle legt die Verwaltung unter Verwaltung › Allgemein beim Branding fest; sie kann die Wahl auch für alle abschalten.",
              },
              {
                kind: "text",
                text: "Wie du Listen sortierst und gruppierst, merkt sich die Werkbank an deinem Konto. Dasselbe gilt für Schalter wie „Fotos“ und „Namen“ bei den Racks, die Schalter im Grundriss und „Kompakt“ oder „Ausführlich“ im Standortbaum. An einem anderen Gerät siehst du alles so, wie du es zuletzt eingestellt hast; ist die Werkbank dort schon offen, lade sie einmal neu. Spaltenbreiten, die Größe der Racks und die Breite des Menüs bleiben in diesem Browser, weil sie zum Bildschirm passen müssen. Suche und Filter stehen in der Adresse der Seite; als Lesezeichen kannst du sie aufheben.",
              },
              {
                kind: "text",
                text: "Auf Seiten, die du vor allem liest (Doku-Seiten, Handbuch, Neuigkeiten, Tickets, in IT-Projekten die Übersicht und der Jour Fixe sowie Prüfblätter), steht oben „Lesemodus“. Im Prüfblatt nimmt das Blatt dann die ganze Breite ein. Er blendet Menü und Werkzeuge aus und zeigt den Inhalt mittig mit etwas größerer Schrift. Mit Esc oder „Lesemodus beenden“ kommst du zurück; wechselst du die Seite, endet er von selbst.",
              },
              {
                kind: "text",
                text: "„Release Notes“ im Kontomenü öffnet die Neuigkeiten: je Version, was sich geändert hat. Zuerst stehen die neuesten zehn Versionen; „Weitere anzeigen“ holt ältere dazu. Mit der Suche findest du über alle Versionen hinweg, wann etwas dazukam, die Treffer sind markiert. Hat sich die Bedienung geändert, zeigen Bilder vorher und nachher; ein Klick zeigt sie groß. Gibt es Neues, das du noch nicht gesehen hast, zeigt das Kontomenü einen Punkt. Nach einem großen Release zeigt die Werkbank nach der Anmeldung einmal „Was ist neu“: ein paar Folien mit Grafik zu den Bereichen, die du nutzt. „Später“ zeigt sie bei der nächsten Anmeldung wieder; in den Neuigkeiten öffnest du sie mit „Highlights ansehen“ im Abschnitt der Version, solange sie die neueste ist auch ganz oben. Gibt es eine neue Version, erscheint unten rechts eine kleine Karte: „Neu laden“ wechselt, „Später“ blendet sie für ein paar Stunden aus. Nach dem Neuladen führt dich „Was ist neu?“ zu den Neuigkeiten. Die Verwaltung kann die Release Notes für einzelne Personen ausschalten. Hell, dunkel oder automatisch stellst du direkt im Kontomenü um.",
              },
              {
                kind: "text",
                text: "Gibt es eine neue Version der Werkbank, zeigt sie „Neue Version verfügbar“. Lade dann neu, sobald du mit deiner Eingabe fertig bist. Hast du mehrere Fenster offen, lädst du jedes für sich neu; von selbst lädt keines. Steht auf einer Seite „Diese Seite ließ sich nicht laden“, hilft dort ebenfalls „Neu laden“.",
              },
              {
                kind: "text",
                text: "Vor dem Namen einer Person steht überall ihr Bild aus Microsoft oder ihre Initialen, zum Beispiel bei Tickets, in der Doku, im IT-Bestand, im IT-Budget und im Audit-Log. Bei älteren Einträgen, die nur den Namen kennen, stehen nur die Initialen, ohne Klick aufs Profil. Ein Klick auf den Namen öffnet ihr Profil: Abteilung, Funktion, E-Mail und Telefon, dazu gemeinsame Ticket-Bereiche mit ihren offenen Tickets und, wenn sie das freigegeben hat, ihre Vitrine. Externe Melder haben ein neutrales Symbol und kein Profil.",
              },
            ],
            links: [
              { to: "/konto", label: "Zum Konto" },
              { to: "/neuigkeiten", label: "Zu den Neuigkeiten" },
            ],
          },
          {
            id: "rueckmeldung",
            title: "Fehler melden und Ideen geben",
            blocks: [
              {
                kind: "text",
                text: "Mit dem Daumen oben rechts gibst du eine Rückmeldung zur Seite, auf der du gerade bist. Am Handy findest du „Rückmeldung geben“ im Kontomenü.",
              },
              {
                kind: "steps",
                items: [
                  "Wähle „Fehler“ oder „Idee“.",
                  "Beschreib, was passiert ist oder was besser werden kann (5 bis 2000 Zeichen). Trag keine Passwörter oder Daten anderer Personen ein.",
                  "Bei einem Fehler kannst du ein Bildschirmfoto mitschicken: ein Bild auf die Fläche ziehen oder auswählen, am Rechner den Bildschirm aufnehmen oder mit Strg + V einfügen. Du siehst es vor dem Senden und kannst es wieder entfernen.",
                  "Tippe auf „Senden“.",
                ],
              },
              {
                kind: "text",
                text: "Bei einem Fehler gehen ein paar technische Angaben mit, damit die IT ihn nachstellen kann: Version, Seite, Fenstergröße, Browser und die letzten Fehlermeldungen des Browsers. Was genau, siehst du unter „Was zusätzlich mitgeht“. Schließt du das Fenster, bleibt dein Text für diese Seite erhalten, bis du die Werkbank neu lädst.",
              },
              {
                kind: "text",
                text: "Unter Kontomenü › „Meine Rückmeldungen“ siehst du, was du gemeldet hast, mit Stand und Antworten der IT. Bei einer Antwort oder einem neuen Stand bekommst du eine Benachrichtigung an der Glocke. Hat die IT eine Rückfrage, schreibst du deine Antwort direkt darunter in „Antworten“, solange die Rückmeldung offen ist. Ist sie abgeschlossen, gibst du bei Bedarf eine neue Rückmeldung und nennst darin die alte Nummer. Deine Rückmeldungen sieht nur die Verwaltung der Werkbank. 30 Tage nachdem eine Rückmeldung abgeschlossen ist, löscht die Werkbank sie mit allen Antworten.",
              },
            ],
            links: [{ to: "/konto/rueckmeldungen", label: "Zu meinen Rückmeldungen" }],
          },
          {
            id: "app",
            title: "Als App auf Handy oder Rechner",
            blocks: [
              {
                kind: "text",
                text: "Die Werkbank lässt sich wie eine App installieren. Auf dem iPhone: in Safari „Teilen“ und „Zum Home-Bildschirm“. Auf Android und am Rechner bietet der Browser „Installieren“ bzw. „App installieren“ an.",
              },
              {
                kind: "text",
                text: "Ohne Verbindung zeigt die Werkbank nur einen Hinweis. Fachliche Daten liegen nie auf dem Gerät.",
              },
            ],
          },
          {
            id: "rollen",
            title: "Rechte im Überblick",
            blocks: [
              {
                kind: "text",
                text: "Ob du dich anmelden darfst, regelt die IT über eine Gruppe in Microsoft Entra. Was du in den Bereichen siehst und tun darfst, legt die IT in der Werkbank fest: je Bereich eine Stufe. Änderungen wirken sofort, ein Neuladen der Seite genügt. Welche Rechte du hast, steht auf der Seite „Konto“.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Tickets",
                    "Nutzen: Tickets in deinen Ticket-Bereichen. Verwalten: Bereiche und Postfächer einrichten",
                  ],
                  [
                    "Dokumentation",
                    "Nutzen: Seiten deiner Arbeitsbereiche. Verwalten: Arbeitsbereiche, Versionen, Papierkorb",
                  ],
                  [
                    "IT-Bestand",
                    "Lesen: Hardware und Stammdaten ansehen. Bearbeiten: erfassen, ausmustern, pflegen",
                  ],
                  [
                    "Standorte",
                    "Lesen: alle Standorte mit Grundriss, Büros nur mit Nummer. Verwalten: Standorte, Etagen, Grundrisse und Räume pflegen",
                  ],
                  [
                    "Software",
                    "Lesen: Software mit Lizenzen, Verträgen und Nutzern. Verwalten: anlegen, ändern und außer Betrieb nehmen",
                  ],
                  [
                    "Netz",
                    "Lesen: DNS, öffentliche IPs und interne Netze. Pflegen: DNS und öffentliche IPs, interne Netze je Bereich. Verwalten: alle Netze und die Pflegebereiche",
                  ],
                  [
                    "Racks & Kabel",
                    "Lesen: Racks, Geräte und Anschlüsse. Pflegen: Racks und Geräte, mit Bereichen nur in deinen. Verwalten: alle, dazu Modelle, Rollen und eigene Felder",
                  ],
                  [
                    "Gerätezuordnung",
                    "Nutzen: neue Windows-Geräte per QR-Code scannen und zur Freigabe senden; freigeben mit einem Admin-Konto",
                  ],
                  [
                    "IT-Projekte",
                    "Lesen: Projekte, in denen du Mitglied bist, und offene. Bearbeiten: dazu Projekte anlegen, in offenen mitarbeiten. Verwalten: alle Projekte",
                  ],
                  [
                    "IT-Budget",
                    "Lesen: alles ansehen. Bearbeiten: Konten, Posten, Verträge und Rechnungen pflegen. Verwalten: dazu buchen und Einstellungen",
                  ],
                  [
                    "IT-Monitoring",
                    "Nutzen: Zabbix in den Monitoring-Bereichen, die für dich freigegeben sind. Verwalten: alle Hosts, dazu die Bereiche pflegen",
                  ],
                  [
                    "FortiGate",
                    "Lesen: Policies, Adressen und Dienste der Firewalls mit ihren Befunden. Bearbeiten: dazu neu abrufen und über Befunde und Regelwerk entscheiden",
                  ],
                  [
                    "NetBird",
                    "Nutzen: Peers, Netze, Dienste und Richtlinien in den Bereichen, die für dich freigegeben sind. Verwalten: alles, dazu Änderungen bestätigen und die Bereiche pflegen",
                  ],
                  [
                    "M365-Einstellungen",
                    "Lesen: Einstellungen mit Verlauf und die Tenant-Übersicht. Prüfen: Änderungen bewerten, Soll-Werte pflegen",
                  ],
                  [
                    "M365-Lizenzen",
                    "Lesen: Lizenzverwaltung und gekaufte Lizenzen. Verwalten: dazu ändern und importieren, im Tenant auch Benutzer, Dienststatus und Nutzung",
                  ],
                  [
                    "M365-Nachrichtencenter (früher Evergreen)",
                    "Lesen: Neuerungen mit Bewertung. Bearbeiten: Neuerungen bewerten, Steckbrief pflegen, abschließen",
                  ],
                  ["IT-Tools", "Nutzen: Rechner, Generatoren und Konverter"],
                  [
                    "Verwaltung",
                    "nur für Mitglieder der Admin-Gruppe in Entra; die Werkbank vergibt sie nicht",
                  ],
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: "m365",
    title: "Microsoft 365",
    summary:
      "Einstellungen des Tenants mit Verlauf und Soll-Werten, Lizenzen, Lizenzverwaltung und Dienststatus sowie die Gerätezuordnung.",
    roles: null,
    parts: [
      {
        title: "Konfiguration",
        roles: [CONFIG_READER, CONFIG_REVIEWER],
        topics: [
          {
            id: "prinzip",
            title: "So funktioniert es",
            blocks: [
              {
                kind: "text",
                text: "Die Werkbank liest einmal am Tag die Einstellungen des Microsoft-365-Tenants, zum Beispiel Richtlinien für den bedingten Zugriff in Entra oder organisationsweite Einstellungen von Exchange. Sie liest nur, sie ändert nichts im Tenant.",
              },
              {
                kind: "text",
                text: "Jeder Abruf wird mit dem letzten Stand verglichen. Was neu ist, sich geändert hat oder weggefallen ist, erscheint als Änderung zur Bewertung. Jede Einstellung hat einen Verlauf: wann sie welchen Wert hatte.",
              },
              {
                kind: "hint",
                text: "Der erste Abruf ist der Ausgangsstand. Er erscheint nicht als Änderung.",
              },
            ],
          },
          {
            id: "uebersicht",
            title: "Übersicht",
            blocks: [
              {
                kind: "text",
                text: "Die Übersicht zeigt Kennzahlen (offene Änderungen, Änderungen der letzten 7 und 30 Tage, überwachte Einstellungen, Abweichungen vom Soll-Wert, letzter Abruf, gelesene Objekte in diesem Monat), die Änderungen pro Tag als Diagramm und die letzten Änderungen.",
              },
            ],
            links: [{ to: "/m365", label: "Zur Übersicht" }],
          },
          {
            id: "einstellungen",
            title: "Einstellungen",
            blocks: [
              {
                kind: "text",
                text: "Die Seite „Einstellungen“ zeigt alle überwachten Einstellungen als Baum: Dienst (Entra, Exchange, Teams, SharePoint, je nachdem, was die Einrichtung abruft), darin die Bereiche (z. B. Bedingter Zugriff), darin die Objekte (z. B. eine Richtlinie). Erst ein aufgeklapptes Objekt zeigt seine Eigenschaften mit kurzem Wert. Neben jedem Knoten stehen offene Änderungen und Abweichungen vom Soll-Wert, so siehst du schon zugeklappt, wo etwas zu tun ist. Bei Suche oder „Nur Abweichungen“ sind Dienste und Bereiche gleich aufgeklappt. Ein Klick auf eine Eigenschaft öffnet die Einzelheiten daneben:",
              },
              {
                kind: "list",
                items: [
                  "aktueller Wert und seit wann er gilt",
                  "Beschreibung, „Warum bei uns so“, Kritikalität (niedrig, mittel, hoch), Soll-Wert, verantwortliche Stelle mit der Person, die sie gerade besetzt, und ein Link zu Microsoft Learn",
                  "zugeordnete Empfehlungen von Microsoft",
                  "Verlauf der Werte und Verlauf der Angaben (wer hat wann was geändert)",
                ],
              },
              {
                kind: "steps",
                items: [
                  "Öffne die Einstellung und wähle „Angaben bearbeiten“.",
                  "Trage Beschreibung, Begründung, Kritikalität, Soll-Wert oder Link ein. Der Link muss mit https:// beginnen.",
                  "Unter „Verantwortliche Stelle“ suchst du nach Nummer, Bezeichnung oder Person. Wechselt später die Person, bleibt die Einstellung bei der Stelle. Steht dort noch ein alter Text, bleibt er, bis du eine Stelle wählst oder ihn entfernst.",
                  "Speichere. Jede Änderung steht mit Person und Zeitpunkt im Verlauf der Angaben.",
                ],
              },
              {
                kind: "text",
                text: "Mehrere auf einmal: Hak in aufgeklappten Objekten Eigenschaften an oder wähle „Angezeigte wählen“, danach auf Wunsch „Alle N Treffer wählen“ für alle Treffer des Filters. In der Leiste unten öffnet „Bearbeiten“ ein Fenster: Wähle Kritikalität oder Verantwortlich, dann den Wert („Eintrag entfernen“ leert Verantwortlich, „leeren“ die Kritikalität). Darunter siehst du gleich, was sich ändert. Mit „Aktuellen Wert als Soll“ schreibst du den heutigen Wert als Soll-Wert fest; vorher zeigt ein Fenster, was sich ändert. Jede Änderung steht im Verlauf der Angaben. „Excel-Export“ lädt alle Treffer, „Auswahl exportieren“ die gewählten.",
              },
            ],
            links: [{ to: "/m365/einstellungen", label: "Zu den Einstellungen" }],
          },
          {
            id: "ki-texte",
            title: "Beschreibungen mit KI",
            roles: [CONFIG_REVIEWER, ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Wenn die Verwaltung KI-Texte eingeschaltet hat, schlägt die Werkbank für Einstellungen ohne eigene Beschreibung einen verständlichen Text vor. Er ist als „KI-generiert, ungeprüft“ gekennzeichnet, bis du ihn übernimmst oder verwirfst. Übergeben werden nur Dienst, Bereich und Name der Eigenschaft, nie Werte oder Namen.",
              },
            ],
          },
          {
            id: "aenderungen",
            title: "Änderungen bewerten",
            roles: [CONFIG_REVIEWER, ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Die Seite „Änderungen“ listet erkannte Änderungen mit Art (neu, geändert, entfernt), Zeitpunkt und, wenn bekannt, wer geändert hat, mit Bild und Link zum Profil; Änderungen durch eine Anwendung stehen als „Anwendung: …“ da. Ein Klick öffnet ein Blatt von rechts mit Vorher und Nachher nebeneinander, der Beschreibung und der Bewertung; die Liste bleibt stehen. Mit ↑↓ blätterst du, Esc oder Zurück im Browser schließt das Blatt. Jede Bewertung bestätigst du kurz, danach springt das Blatt zur nächsten Änderung. Filter: offen, ungewollt, gewollt, alle. Die Liste ist nach Dienst und Bereich gegliedert, der Bereich mit der neuesten Änderung oben. Über „Dienst und Bereich“ zeigst du nur einen Dienst oder einen Bereich. Neben den Filtern sortierst du nach Erkannt, Einstellung, Art oder Bewertung; „nicht gruppieren“ zeigt alle in einer Liste. Über der Liste steht die Zahl der Treffer, „Excel-Export“ lädt alle Treffer, „Auswahl exportieren“ nur die gewählten.",
              },
              {
                kind: "steps",
                items: [
                  "Wähle eine oder mehrere Änderungen aus. „Alle auswählen“ an einem Bereich wählt alle geladenen Änderungen darin, „Angezeigte wählen“ über der Liste alle geladenen und danach „Alle N Treffer wählen“ auch die übrigen.",
                  "In der Leiste unten wählst du unter „Bewertung“ „gewollt“, „ungewollt“ oder „zurücksetzen“, schreibst bei Bedarf einen Kommentar und tippst auf „Bewerten“.",
                  "Ein Fenster zeigt vorher, was passiert. Änderungen mit Kritikalität „hoch“ ohne Kommentar werden bei „gewollt“ übersprungen. Bestätige; alle übrigen bekommen dieselbe Bewertung und denselben Kommentar. Bei 500 und mehr läuft das im Hintergrund, die Glocke meldet das Ergebnis.",
                ],
              },
              {
                kind: "hint",
                text: "Ein Kommentar ist Pflicht bei „ungewollt“ und bei „gewollt“ für Einstellungen mit Kritikalität „hoch“. Er braucht mindestens 10 Zeichen oder eine Ticketnummer wie #123, CHG-123 oder INC-123. Solange er fehlt, bleibt der Knopf gesperrt.",
              },
              {
                kind: "text",
                text: "Eine Bewertung lässt sich zurücksetzen; auch das wird protokolliert. Mit Evergreen „Bearbeiten“ kannst du aus einer Änderung einen Evergreen-Eintrag anlegen.",
              },
            ],
            links: [{ to: "/m365/aenderungen", label: "Zu den Änderungen" }],
          },
          {
            id: "aenderungen-lesen",
            title: "Änderungen ansehen",
            roles: [CONFIG_READER],
            blocks: [
              {
                kind: "text",
                text: "Die Seite „Änderungen“ listet erkannte Änderungen mit Art (neu, geändert, entfernt), Zeitpunkt, wer geändert hat und der Bewertung. Ein Klick öffnet ein Blatt von rechts mit vorher und nachher. Bewerten dürfen Personen mit M365-Einstellungen „Prüfen“.",
              },
            ],
            links: [{ to: "/m365/aenderungen", label: "Zu den Änderungen" }],
          },
          {
            id: "soll-werte",
            title: "Soll-Werte und Abweichungen",
            blocks: [
              {
                kind: "text",
                text: "Ein Soll-Wert legt fest, wie eine Einstellung sein soll, von Hand. Weicht der gelesene Wert ab, ist die Einstellung markiert, die Übersicht zählt sie, und Reviewer bekommen eine Aufgabe und eine Benachrichtigung.",
              },
            ],
          },
          {
            id: "empfehlungen",
            title: "Empfehlungen",
            blocks: [
              {
                kind: "text",
                text: "„Empfehlungen“ zeigt die Empfehlungen aus Microsoft Secure Score mit Stand und Punkten im Tenant: offen, erfüllt oder alle. Die Einzelheiten nennen den Stand, die Umsetzung laut Microsoft und die zugeordneten Einstellungen. Über der Liste sortierst du nach Rang bei Microsoft, Titel, möglichen Punkten, Kategorie oder Dienst und gruppierst nach Kategorie oder Dienst.",
              },
              {
                kind: "text",
                text: "Microsoft verbindet Empfehlungen nicht mit einzelnen Einstellungen. Reviewer ordnen sie deshalb von Hand zu; danach steht die Empfehlung auch bei der Einstellung.",
              },
            ],
            links: [{ to: "/m365/empfehlungen", label: "Zu den Empfehlungen" }],
          },
          {
            id: "snapshots",
            title: "Snapshots",
            blocks: [
              {
                kind: "text",
                text: "Jeder Abruf ist ein Snapshot mit Zeitpunkt, Status und Zahl der Änderungen. Schlägt ein Abruf fehl, bekommt die Verwaltung eine Aufgabe. Fehlt dabei eine Quelle, gelten ihre Einstellungen nicht als entfernt.",
              },
              {
                kind: "text",
                text: "Die Werkbank liest die Einstellungen je Dienst getrennt (zum Beispiel Entra, Exchange, Teams). Klappt ein Dienst nicht, sind nur seine Typen betroffen: Der Abruf heißt dann „Teilweise“, die übrigen Dienste werden normal übernommen, und die Einstellungen des fehlenden Dienstes bleiben unverändert stehen. Erst wenn gar nichts gelesen werden konnte, heißt der Abruf „Fehlgeschlagen“.",
              },
              {
                kind: "text",
                text: "Antwortet Microsoft nur kurz nicht (zum Beispiel weil der Dienst überlastet ist), versucht die Werkbank es bis zu viermal erneut und wartet dazwischen immer länger, insgesamt etwa zweieinhalb Minuten. Waren die Daten bei Microsoft schon fertig, kamen aber nicht an, holt der nächste Abruf sie ab, statt sie neu anzufordern.",
              },
              {
                kind: "text",
                text: "Jeder Fehlertext beginnt mit dem Dienst und dem Schritt, in dem es hakte, zum Beispiel „Exchange · Download: Microsoft Graph antwortet mit 502“. Die Schritte sind: Auftrag anlegen, Status, Zeitüberschreitung, Download und „UTCM meldet Fehler“. Am Ende steht oft eine request-id; die brauchst du, wenn du den Fall bei Microsoft meldest.",
              },
              {
                kind: "text",
                text: "Dienste mit vielen Typen, zum Beispiel Intune, fragt die Werkbank in mehreren Teilen ab, damit die Antworten nicht zu groß werden. Der Fehlertext nennt dann auch den Teil, zum Beispiel „Intune · Teil 2/3 · Download: …“; nur die Typen dieses Teils fehlen in dem Abruf, die übrigen werden übernommen. „Kein freier Platz bei UTCM“ heißt: Microsoft lässt nur zwölf Aufträge gleichzeitig zu, der Teil kommt beim nächsten Abruf dran.",
              },
              {
                kind: "text",
                text: "Die Liste zeigt zuerst die letzten 10 Abrufe; über „Weitere 10 anzeigen“ holst du ältere dazu. Bei den Quellen steht nur, wie viele vollständig gelesen wurden und wie viele einen Fehler hatten. Aufgeklappt siehst du die Fehler, zusammengefasst nach der fehlenden Berechtigung, und welche Typen betroffen sind. Abrufe ohne Änderungen löscht die Werkbank nach einiger Zeit (Vorgabe 90 Tage); Abrufe mit Änderungen und die letzten 10 bleiben immer erhalten.",
              },
              {
                kind: "text",
                text: "Unter „Zwei Abrufe vergleichen“ wählst du einen Abruf für vorher und einen für nachher. Die Liste zeigt jede Einstellung, die neu ist, sich geändert hat oder weggefallen ist, mit dem Wert vorher und nachher. Der ältere Abruf gilt immer als vorher. Fehlgeschlagene Abrufe haben keinen eigenen Stand und stehen nicht zur Auswahl.",
              },
              {
                kind: "text",
                text: "Admins der Werkbank laden über JSON oder Excel in der Spalte Export den Stand eines Abrufs herunter: alle Einstellungen mit dem Wert, der damals galt. Jeder Export steht im Audit-Log. Alle anderen sehen die Spalte nicht.",
              },
            ],
            links: [{ to: "/m365/snapshots", label: "Zu den Snapshots" }],
          },
        ],
      },
      {
        title: "Lizenzverwaltung",
        // IT-Admins nur wegen „Konten ohne Stelle“
        roles: [LICENSE_READER, LICENSE_MANAGER, ADMIN],
        topics: [
          {
            id: "lizenzverwaltung",
            title: "So funktioniert die Lizenzverwaltung",
            blocks: [
              {
                kind: "text",
                text: "In der Lizenzverwaltung planst du, welche Stelle welche Microsoft-365-Lizenz bekommt. Sie ersetzt die Liste, die du bisher in einer Tabelle geführt hast. Die Werkbank plant nur: Sie liest Gruppen und Lizenzen aus Entra und ändert dort nichts. Wer eine Lizenz bekommt, legst du weiter über die Lizenzgruppen in Entra fest.",
              },
              {
                kind: "list",
                items: [
                  "Pakete: Ein Paket ist eine Lizenzgruppe in Entra, zum Beispiel E3 mit allen Diensten oder E3 eingeschränkt. Die Werkbank liest, welche Lizenz die Gruppe vergibt und welche Dienste darin eingeschaltet sind.",
                  "Stellen: Die Stellen teilt sich die Lizenzverwaltung mit dem IT-Bestand (gemeinsamer Stellenplan). Jede Stelle hat eine Nummer, eine Abteilung und eine Gruppe und plant Pakete oder keine Lizenz. Sitzt jemand auf der Stelle, wählst du die Person aus Entra.",
                  "Übersicht: Je Lizenz siehst du, wie viele geplant, gekauft und zugewiesen sind und wie viele nach dem Plan frei bleiben. Der Pfeil davor klappt die Pakete auf. Ein Klick auf die Lizenz zeigt, woraus „Geplant“ besteht (Stellen, davon frei und vorgehalten, Kontingente, Konten ohne Stelle), und den Verlauf je Monat. Gekaufte Lizenzen ohne Paket stehen am Ende. Die Tabelle je Abteilung klappst du darunter auf.",
                  "Zu klären: Alles, was eine Entscheidung braucht, in Reitern: „Abgleich mit Entra“, „Konten ohne Stelle“ und, solange dort etwas offen ist, „Vorgänge“ und „Zusammenführung prüfen“. Die Zahl im Menü ist die Summe.",
                  "Lizenzen einrichten: Pakete, Abgleich mit der Personalliste und Kontoarten brauchst du selten, deshalb stehen sie eingeklappt unten im Menü.",
                ],
              },
              {
                kind: "hint",
                text: "Gezählt wird je Lizenzart, nicht je Paket: E3 mit allen Diensten und E3 eingeschränkt verbrauchen beide eine E3-Lizenz.",
              },
              {
                kind: "text",
                text: "Es gibt zwei Stufen. Lizenz-Leser sehen alles in der Lizenzverwaltung und die gekauften Lizenzen, ändern aber nichts und importieren nichts. Lizenz-Verwalter ändern und importieren und sehen unter Tenant zusätzlich Benutzer, Dienststatus und Nutzung, aber keine Zertifikate und Secrets. Benachrichtigungen zu knappen Lizenzen bekommen beide, zu Störungen nur Lizenz-Verwalter.",
              },
            ],
            links: [{ to: "/m365/lizenzverwaltung", label: "Zur Übersicht" }],
          },
          {
            id: "lizenzpakete",
            title: "Pakete",
            blocks: [
              {
                kind: "steps",
                items: [
                  "Öffne „Pakete“ und wähle „Paket anlegen“.",
                  "Such die Lizenzgruppe in Entra. Gruppen, die eine Lizenz vergeben, stehen oben. Hängt die Gruppe schon an einer Software, warnt die Werkbank: Microsoft-Lizenzen führst du hier, nimm die Gruppe dann dort heraus.",
                  "Gib dem Paket einen kurzen Namen, zum Beispiel „E3 eingeschränkt“.",
                  "Wähle die Art: „Basispaket“ für die Hauptlizenz wie E3 oder F3, „Zusatzpaket“ für Lizenzen, die dazukommen, wie Entra ID P2. Dann wähle „Paket anlegen“.",
                ],
              },
              {
                kind: "hint",
                text: "Eine Stelle plant höchstens ein Basispaket und beliebig viele Zusatzpakete. Ein Zusatzpaket lässt sich nur zum Basispaket machen, wenn keine Stelle damit schon ein anderes Basispaket plant.",
              },
              {
                kind: "text",
                text: "Ein Klick auf ein Paket öffnet rechts ein Blatt: Lizenz, wie viele Personen in der Gruppe sind, woraus sich „Geplant“ zusammensetzt (Stellen, Kontingente, Konten ohne Stelle) und die Dienste. „Paket bearbeiten“ und „Paket löschen“ stehen unten im Blatt. Bei den Diensten siehst du zuerst, wie viele an sind und welche aus; „Alle Dienste“ klappt die ganze Liste nach Gruppen auf (Kommunikation, Office, Sicherheit und Verwaltung, Windows und weitere). Dienste, für die es keinen verständlichen Namen gibt, stehen mit ihrem technischen Namen eingeklappt am Ende. „Aus Entra neu lesen“ holt den aktuellen Stand; das passiert auch stündlich von selbst. Vergibt eine Gruppe keine oder mehrere Lizenzen, steht ein Hinweis am Paket.",
              },
              {
                kind: "text",
                text: "Löschst du ein Paket, fällt es aus der Planung; das steht im Verlauf jeder Stelle. Vorher siehst du, wie viele Stellen es verlieren, wie viele davon andere Pakete behalten, welche Kontingente danach ohne Paket sind und wie viele Konten ohne Stelle eine neue Wahl brauchen. Die Gruppe in Entra bleibt unverändert.",
              },
            ],
            links: [{ to: "/m365/lizenzverwaltung/pakete", label: "Zu den Paketen" }],
          },
          {
            id: "stellenplan",
            title: "Gemeinsamer Stellenplan",
            blocks: [
              {
                kind: "text",
                text: "IT-Bestand und Lizenzverwaltung nutzen dieselben Stellen. Eine Stelle hat eine Nummer aus dem Nummernkreis „Stellen“, eine Bezeichnung, eine Abteilung, die Beschäftigungsgruppe, die Person aus Entra (oder ihren Namen, wenn sie kein Konto hat) und eine Notiz. Das gilt in beiden Bereichen: Änderst du die Abteilung in der Lizenzverwaltung, steht sie auch im IT-Bestand so.",
              },
              {
                kind: "list",
                items: [
                  "Die Lizenzverwaltung plant an der Stelle die Pakete und die Gruppe.",
                  "Der IT-Bestand hängt Geräte und Arbeitsplätze an die Stelle.",
                  "Bezeichnung, Abteilung, Beschäftigungsgruppe, Person und Notiz pflegen beide.",
                  "Eine neue Stelle gibt es sofort in beiden Bereichen, egal wo du sie anlegst.",
                  "Löschen geht nur, wenn die andere Seite nichts mehr an der Stelle hat: keine Geräte, Arbeitsplätze oder Ausgaben im IT-Bestand, keine geplanten Pakete in der Lizenzverwaltung.",
                  "Organisationen gibt es nicht mehr. Filtern und gruppieren kannst du nach Abteilung; Kontingente hängen an einer Abteilung.",
                ],
              },
              {
                kind: "text",
                text: "Beim Update hat die Werkbank die beiden Stellenpläne zusammengelegt. Verbunden hat sie nur, was sicher zusammengehört: eine von Hand verknüpfte Stelle oder dieselbe Person. Alle übrigen Stellen der Lizenzverwaltung sind neue Stellen mit eigener Nummer. Gelöscht wurde nichts.",
              },
              {
                kind: "steps",
                items: [
                  "Öffne „Zusammenführung prüfen“ (in der Lizenzverwaltung unter „Zu klären“, solange etwas offen ist, oder im IT-Bestand unter „Verwaltung“).",
                  "Klick auf einen Vorgang. Ein Fenster zeigt links, was nicht passt, mit den betroffenen Stellen nebeneinander. Rechts wählst du unter „Was soll gelten?“, wie es weitergeht.",
                  "Doppelte Stelle: Dieselbe Person steht vermutlich mehrmals im Stellenplan, mit demselben Konto, einmal mit Konto und einmal nur als Name, als Name mit vertauschtem Vor- und Nachnamen oder mit zwei Konten. Ist ein Name im anderen enthalten (weiterer Vorname oder Doppelname, etwa „Anna Muster“ und „Anna Maria Muster-Beispiel“), schlägt die Werkbank das Paar mit dem Grund „ähnlicher Name“ vor; prüf dann, ob es wirklich dieselbe Person ist. Zusätze in Klammern wie „(Extern)“ zählen beim Vergleich nicht. Führe zusammen; ein Konto in Entra geht dabei vor einem Namen, bei zwei Konten bleibt das der Stelle, die du behältst. Gesucht wird nach jedem Abgleich mit der Personalliste und mit „Doppelte Stellen suchen“.",
                  "Gleiche Person auf mehreren Stellen oder Verknüpfung widerspricht der Person: Wähle die Karte der Stelle, die bleibt, zum Beispiel „ST-011 behalten“, und führe zusammen. Geräte, Arbeitsplätze, Ausgaben, Pakete und Verlauf wandern mit, die andere Stelle wird gelöscht. Plant sie ein anderes Basispaket, entfällt es; das steht im Ergebnis.",
                  "Kostenstelle ohne Abteilung: Wähle die Abteilung. Das gilt für alle offenen Vorgänge mit derselben Kostenstelle; Stellen, die schon eine Abteilung haben, behalten sie. Hängt keine Stelle mehr am Vorgang, ist er erledigt: Die Kostenstelle fragt dann der nächste Abgleich mit der Personalliste ab. Auf Wunsch merkt sich die Werkbank die Kostenstelle für den Abgleich mit der Personalliste. Mehrere Vorgänge wählst du aus und ordnest sie unter „Abteilung zuordnen“ auf einmal zu.",
                  "Kontingente ohne Abteilung: Die Kontingente einer früheren Organisation hängen an einer neuen Abteilung mit deren Namen. Benenn sie um oder gib die Kontingente einer vorhandenen Abteilung.",
                  "Passt alles, wähle „Bewusst so lassen“ mit einem Grund, zum Beispiel wenn jemand wirklich zwei Stellen hat. Mehrere Vorgänge lässt du über die Auswahl auf einmal so.",
                ],
              },
              {
                kind: "text",
                text: "Solange Vorgänge offen sind, steht auf der Startseite eine Aufgabe. Entschiedene findest du unter „Stand: entschieden“; bewusst gelassene kannst du dort wieder öffnen.",
              },
            ],
            links: [
              { to: "/m365/lizenzverwaltung/zusammenfuehrung", label: "Zur Zusammenführung" },
            ],
          },
          {
            id: "lizenz-stellen",
            title: "Stellen",
            blocks: [
              {
                kind: "text",
                text: "Die Liste zeigt alle Stellen des gemeinsamen Stellenplans mit Nummer, Abteilung, Gruppe, Person und geplanten Paketen. Du kannst suchen, nach Abteilung oder Paket filtern (es erscheinen alle Stellen, die das Paket planen, auch neben anderen), sortieren und gruppieren, zum Beispiel nach Abteilung. Ein Klick auf eine Stelle öffnet sie rechts zum Ansehen, mit „Vorige“ und „Nächste“ blätterst du weiter. Weicht Entra ab, führt „Klären“ zum passenden Eintrag im Abgleich. Dazu steht dort, was der IT-Bestand an der Stelle hat, mit einem Link dorthin; der Verlauf zeigt Einträge aus beiden Bereichen.",
              },
              {
                kind: "steps",
                items: [
                  "Wähle „Stelle anlegen“, oder öffne eine Stelle und wähle „Stelle bearbeiten“. Die Maske öffnet sich als Fenster.",
                  "Trag die Stelle ein und wähle die Abteilung, dazu auf Wunsch Beschäftigungsgruppe und Gruppe. Eine neue Stelle bekommt ihre Nummer aus dem Nummernkreis „Stellen“ und gilt auch im IT-Bestand.",
                  "Wähle die Person aus Entra. Steht sie schon auf einer Stelle oder in einem Kontingent, erscheint eine Warnung; speichern kannst du trotzdem. Hat sie kein Konto, kannst du den Namen als Text eintragen; ist die Stelle frei, lässt du beides leer.",
                  "Wähle das Basispaket oder „kein Basispaket“, hak bei Bedarf Zusatzpakete an. Notiz und Personalliste stehen unter „Weitere Angaben“. Unten siehst du, was die Stelle plant; dann speichere.",
                ],
              },
              {
                kind: "text",
                text: "Hak mehrere Stellen in der Liste an, dann erscheint unten eine Leiste: „Bearbeiten“ öffnet ein Fenster und ändert für alle dasselbe Feld: „Paket hinzufügen“ (ein Basispaket ersetzt das bisherige, ein Zusatzpaket kommt dazu), „Paket entfernen“, „Keine Lizenz“ oder ein Feld wie Abteilung, Gruppe oder Beschäftigungsgruppe; „Auswahl exportieren“ lädt sie als Excel-Datei, „Löschen“ entfernt sie aus dem ganzen Stellenplan (Stellen mit Geräten, Arbeitsplätzen oder Ausgaben im IT-Bestand werden übersprungen). Unter den Feldern (beim Löschen in der Rückfrage) steht, was passiert: wie viele sich ändern, wie viele schon so sind, die ersten Einträge mit vorher und nachher und die ganze Liste als Excel. Löschst du 50 oder mehr, tippst du zur Bestätigung die Zahl ein. Sind alle sichtbaren angehakt, wählst du mit „Alle N Treffer wählen“ auch die übrigen Treffer des Filters. „Excel-Export“ über der Liste lädt alle Treffer. Jede Stelle hat einen Verlauf: wer wann was geändert hat. Namen von Personen stehen dort nicht.",
              },
            ],
            links: [{ to: "/m365/lizenzverwaltung/stellen", label: "Zu den Stellen" }],
          },
          {
            id: "lizenz-abgleich",
            title: "Abgleich mit Entra",
            blocks: [
              {
                kind: "text",
                text: "Einmal in der Stunde liest die Werkbank die Mitglieder der Lizenzgruppen und vergleicht sie mit den Stellen. Mit „Jetzt abgleichen“ geht es sofort. Die Werkbank ändert dabei nichts in Entra; was sie findet, setzt du selbst in Entra um oder passt die Planung an. Zu Personen mit offenem Austritt meldet der Abgleich nichts, dort steht alles beisammen.",
              },
              {
                kind: "list",
                items: [
                  "Geplant, aber nicht in der Gruppe: Die Stelle plant ein Paket, die Person ist aber nicht in dessen Gruppe. Bei mehreren Paketen gilt das je Paket.",
                  "In einer anderen Paketgruppe als geplant: zum Beispiel E3 eingeschränkt geplant, aber in E3 mit allen Diensten.",
                  "In einer Paketgruppe, Stelle plant keine Lizenz.",
                  "In einer Paketgruppe, aber kein Konto des Tenants: zum Beispiel ein Gast. Konten des Tenants ohne Stelle stehen nur unter „Konten ohne Stelle“.",
                  "Im Kontingent, Konto ist jetzt Gast: Das Konto gibt es in Entra noch, es ist aber kein Mitglied mehr. Entscheide, ob die Person den Platz behält.",
                  "Kontingent überbucht: mehr Personen zugeordnet als vorgesehen.",
                  "Konto deaktiviert, aber in einer Paketgruppe: Die Lizenz ist belegt, wird aber nicht genutzt.",
                  "In mehreren Basispaketen: zum Beispiel in E3 und F3 zugleich. Basis- und Zusatzpaket zusammen sind in Ordnung.",
                  "In einer Paketgruppe, die für die Person nicht geplant ist: zusätzlich zu dem, was ihre Stellen und Kontingente planen.",
                  "Person auf mehreren Stellen oder Kontingenten: Das ist ein Hinweis, es kann gewollt sein. Eine freie Stelle mit Paket ist keine Abweichung; das Paket bleibt für die Nachfolge vorgehalten.",
                  "Mehr geplant als gekauft: für eine Lizenzart.",
                ],
              },
              {
                kind: "text",
                text: "Was beim ersten Abgleich schon da ist, gilt als Ausgangsstand. Danach meldet die Glocke jede neue Abweichung einmal, und auf der Startseite steht eine Aufgabe, solange es Warnungen gibt. In der Liste der Stellen findest du betroffene Stellen über „Mit Abweichung“; im Detail steht, was nicht passt.",
              },
              {
                kind: "steps",
                items: [
                  "Klick auf eine Abweichung: Es öffnet sich ein Fenster, die Liste bleibt dahinter stehen. Mit den Pfeiltasten ↑↓ oder „Vorige“ und „Nächste“ gehst du die Abweichungen durch, Esc oder Zurück im Browser schließt das Fenster. Die Adresse zeigt auf die geöffnete Abweichung, du kannst sie also weitergeben.",
                  "Links steht, was nicht passt, darunter „Geplant“ und „In Entra“ nebeneinander, mit Person und Stelle.",
                  "Rechts wählst du unter „Was soll gelten?“: Stimmt Entra, passt du den Plan der Stelle an, zum Beispiel auf das Paket, in dem die Person tatsächlich ist. Steht jemand doppelt, nimmst du die Person hier auch direkt aus dem Kontingent. Was danach gilt, steht vor dem Speichern dabei. Danach springt das Fenster zur nächsten Abweichung.",
                  "Stimmt der Plan, ist nichts zu wählen: Klapp links „Der Plan stimmt? So änderst du Entra“ auf. Dort stehen die Gruppen und der Anmeldename zum Kopieren und ein Link ins Entra Admin Center. Die Werkbank selbst ändert nichts in Entra; beim nächsten Abgleich verschwindet die Abweichung.",
                  "Ist eine Abweichung gewollt, wähle „Bewusst so lassen“ mit einem Grund. Sie verschwindet aus den offenen und aus den Aufgaben, bis sich an ihr etwas ändert. Unter „Stufe: Bewusst so gelassen“ findest du sie wieder und kannst sie wieder öffnen.",
                  "Mehrere auf einmal: Hake Abweichungen an oder wähle „Angezeigte wählen“ und dann „Gruppen aus Entra übernehmen“. Das Fenster zeigt je Stelle den Plan heute und danach; was du nicht willst, wählst du ab. Darunter steht, ob die gekauften Lizenzen reichen und was sich nicht übernehmen lässt, zum Beispiel bei deaktivierten Konten, mehreren Basispaketen oder wenn an der Stelle etwas bewusst so gelassen ist. „Excel-Export“ lädt die Liste.",
                ],
              },
            ],
            links: [{ to: "/m365/lizenzverwaltung/abgleich", label: "Zum Abgleich" }],
          },
          {
            id: "lizenz-import",
            roles: [LICENSE_MANAGER],
            title: "Abgleich mit der Personalliste",
            blocks: [
              {
                kind: "text",
                text: "Es gibt einen Abgleich mit der Personalliste für den gemeinsamen Stellenplan. Du findest ihn in der Lizenzverwaltung und im IT-Bestand; er ist derselbe. Die Datei wird nur gelesen und nicht gespeichert. Gelöscht wird nur, was du bei den Stellen außerhalb der Liste ausdrücklich wählst.",
              },
              {
                kind: "steps",
                items: [
                  "Öffne „Abgleich Personalliste“ und zieh die Excel-Datei in die Fläche oder wähle sie aus.",
                  "Prüf, welche Blätter übernommen werden und als was jede Spalte zählt.",
                  "Ordne die Kostenstellen den Abteilungen zu: umbenennen, „Entspricht einer Abteilung“ oder neu anlegen.",
                  "Sieh dir die Vorschau an und entscheide, was offen ist: bei nicht eindeutigen Namen das Konto, bei jedem Wechsel, was passieren soll.",
                  "Wähle „Abgleich übernehmen“.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Personen mit aktivem Konto in Entra besetzen ihre Stelle.",
                  "Personen ohne Konto (nicht gefunden, deaktiviert oder „Keine davon“ gewählt) stehen mit ihrem Namen auf der Stelle. Gibt es schon eine Stelle mit diesem Namen, bleibt sie.",
                  "Steht eine Person mit deaktiviertem Konto schon auf einer Stelle, bleibt die Stelle, wie sie ist.",
                  "Zeilen ohne Namen sind freie Stellen.",
                  "Neue Stellen planen keine Pakete; die planst du danach unter „Stellen“, auch für mehrere auf einmal.",
                  "Gemerkte Zuordnungen von Namen zu Personen gelten für den ganzen Abgleich.",
                  "Stellen, die nicht in der Liste stehen (mit Konto, nur mit Namen oder frei), zeigt die Vorschau vollständig unter „Nicht in der Personalliste“. Ohne Entscheidung bleiben sie. Je Stelle oder für alle angezeigten wählst du „Person entfernen“ (die Stelle wird frei), „Stelle löschen“ (nur ohne Geräte, Arbeitsplätze, Ausgaben, Pakete und Zuständigkeiten) oder „Nicht in der Liste erwartet“, etwa für Funktionskonten und Externe; die erscheinen danach nicht mehr.",
                  "Namen vergleicht der Abgleich ohne Reihenfolge („Muster, Max“ ist „Max Muster“). Findet er für eine Zeile kein Konto, sitzt die Person aber mit Konto auf einer Stelle, nimmt er diese Stelle. Nach dem Übernehmen sucht die Werkbank doppelte Stellen; neue Funde stehen unter „Zusammenführung prüfen“.",
                  "Unter „Stellen“ filterst du mit „Personalliste“ nach Stellen, die in der letzten Liste fehlten oder absichtlich nicht darin stehen; über die Auswahl entfernst du die Person oder markierst sie für mehrere auf einmal.",
                ],
              },
            ],
            links: [{ to: "/m365/lizenzverwaltung/import", label: "Zum Abgleich" }],
          },
          {
            id: "lizenz-vorgaenge",
            roles: [LICENSE_MANAGER],
            title: "Vorgänge aus dem Abgleich",
            blocks: [
              {
                kind: "text",
                text: "Hier stehen offene Vorgänge aus früheren Abgleichen der Lizenzverwaltung. Neue entstehen nicht mehr: Der gemeinsame Abgleich klärt solche Fragen gleich in seiner Vorschau. Unter „Zu klären“ › „Vorgänge“ arbeitest du die alten durch; der Reiter erscheint nur, solange welche offen sind: Klick auf eine Zeile, dann öffnet sich ein Fenster: links, was nicht passt, rechts „Was soll gelten?“. Mit ↑↓ oder „Vorige“ und „Nächste“ blätterst du, nach einer Entscheidung springt das Fenster zum nächsten offenen Vorgang. Mehrere gleiche Vorgänge erledigst du über die Auswahl auf einmal; bei „Person austragen“ stehen Geräte und Vorschau im selben Fenster.",
              },
              {
                kind: "list",
                items: [
                  "Person nicht eindeutig: Der Name passt zu keinem oder zu mehreren Konten. Bei jedem Vorschlag steht, warum er passt (z. B. „über die Mailadresse“). Wähl das richtige Konto, such eine andere Person oder lass den Namen ohne Konto als Text auf der Stelle. Verknüpfen kannst du ihn auch später an der Stelle. Die Wahl merkt sich die Werkbank für den nächsten Abgleich.",
                  "Bezeichnung fehlt: Die Beschäftigungsgruppe war leer. Behalte die Bezeichnung der Kostenstelle oder trag eine eigene ein.",
                  "Nicht in der Personalliste: Auf der Stelle sitzt jemand, der in der Liste fehlt. Trag die Person aus (die Stelle wird frei und behält ihre Pakete) oder lass es unter „Bewusst so lassen“ mit einem Grund so, zum Beispiel in der Elternzeit.",
                ],
              },
              {
                kind: "text",
                text: "Ein Vorgang erledigt sich von selbst, wenn das Problem an der Stelle weg ist, zum Beispiel weil du die Person an der Stelle verknüpft hast. Ein neuer Abgleich legt keinen Vorgang doppelt an; „So lassen“ und „Ohne Konto lassen“ gelten auch beim nächsten Abgleich. Erledigte Vorgänge findest du unter „Stand: erledigt“.",
              },
            ],
            links: [{ to: "/m365/lizenzverwaltung/vorgaenge", label: "Zu den Vorgängen" }],
          },
          {
            id: "lizenz-kontingente",
            title: "Kontingente",
            blocks: [
              {
                kind: "text",
                text: "Ein Kontingent ist eine feste Menge eines Pakets für eine Abteilung, zum Beispiel zehnmal E3 für Aushilfen ohne eigene Stelle. Die Seite zeigt oben, wie viele Plätze vergeben, frei und überbucht sind, darunter die Kontingente nach Abteilung. Du suchst nach Kontingent, Abteilung oder Person und filterst nach „Zu klären“, „Überbucht“ und „Mit freien Plätzen“.",
              },
              {
                kind: "steps",
                items: [
                  "Leg mit „Kontingent anlegen“ Abteilung, Bereich, Paket und Menge fest.",
                  "Klick auf das Kontingent. Rechts öffnet sich ein Blatt mit den Personen; mit „Vorige“ und „Nächste“ blätterst du.",
                  "Ordne unter „Person zuordnen“ die Personen aus Entra zu. Steht jemand schon auf einer Stelle oder in einem anderen Kontingent, erscheint eine Warnung; zuordnen kannst du trotzdem.",
                  "Abteilung, Bereich, Paket und Menge änderst du mit „Kontingent bearbeiten“ in einem Dialog.",
                ],
              },
              {
                kind: "text",
                text: "Je Person siehst du, ob sie in der Gruppe des Pakets ist und ob ihr Konto aktiv ist; Hinweise nennen, wenn sie auch auf einer Stelle oder in einem anderen Kontingent steht. Die Menge zählt in der Übersicht als geplant. Sind mehr Personen zugeordnet als vorgesehen, erscheint das Kontingent im Abgleich als überbucht. Name und Anmeldename zieht die Werkbank stündlich aus Entra nach. Ist ein Konto dort gelöscht, steht das bei der Person mit dem Tag, an dem der Eintrag von selbst wegfällt (nach 30 Tagen). Kommt das Konto vorher zurück, bleibt der Eintrag. Ist aus dem Mitglied ein Gast geworden, steht dort „jetzt Gast“ und der Eintrag bleibt; unter „Zu klären“ nimmst du die Person aus dem Kontingent oder lässt sie bewusst so.",
              },
              {
                kind: "text",
                text: "Mehrere Personen eines Kontingents hakst du an und entfernst sie auf einmal oder verschiebst sie in ein anderes Kontingent. Vorher siehst du, was passiert; wer im Ziel schon steht, wird übersprungen. In Entra ändert sich dabei nichts. „Excel-Export“ lädt die angezeigten Kontingente mit Abteilung, Belegung und den Personen samt Abgleich herunter.",
              },
            ],
            links: [{ to: "/m365/lizenzverwaltung/kontingente", label: "Zu den Kontingenten" }],
          },
          {
            id: "lizenz-konten",
            title: "Konten ohne Stelle",
            blocks: [
              {
                kind: "text",
                text: "Nicht jedes Konto in Entra gehört zu einer Stelle: Testkonten, Admin-Konten der IT, Dienstkonten, Raum- und Gerätepostfächer oder Konten für Partner. „Konten ohne Stelle“ zeigt jedes Konto, das weder auf einer Stelle noch in einem Kontingent steht. Die Werkbank liest die Konten stündlich aus Entra; ein neues Konto meldet sie in der Glocke.",
              },
              {
                kind: "steps",
                items: [
                  "Öffne „Zu klären“ › „Konten ohne Stelle“ und klick auf ein Konto.",
                  "Wähle die Art. Passt der Name zu einem Muster, steht dort schon ein Vorschlag.",
                  "Trag einen Grund ein. Die zuständige Stelle und ein Datum für die erneute Prüfung stehen unter „Weitere Angaben“.",
                  "Soll das Konto eine Lizenz haben, zum Beispiel ein Dienstkonto mit Postfach, wähle unter „Gewollte Lizenz“ das Paket. Es zählt dann in der Übersicht als geplant, wie eine Stelle mit Paket.",
                  "Speichere mit „Einordnen“. Das Fenster springt zum nächsten Konto. Schließt oder blätterst du vorher, fragt es nach, ob deine Eingaben verfallen sollen.",
                ],
              },
              {
                kind: "text",
                text: "Passt die Lizenz in Entra nicht zur Einordnung, steht das Konto auf „Lizenz prüfen“: Es ist in einer Lizenzgruppe, die nicht gewollt ist, fehlt in der gewollten, oder es ist noch kein Paket gewählt. Ein Zusatzpaket neben dem gewollten Paket ist in Ordnung. Wird ein Konto mit gewollter Lizenz in Entra deaktiviert, steht es einmal auf „erneut prüfen“. Ändere die Einordnung oder die Gruppe in Entra; die Werkbank selbst ändert dort nichts. Eine Glocke gibt es dafür nicht, nur die Zahl unter „Zu klären“.",
              },
              {
                kind: "text",
                text: "Ist ein Konto eingeordnet, zeigt das Fenster zuerst das Ergebnis: Art, Grund, zuständige Stelle mit ihrer Person, Prüfdatum und gewollte Lizenz. Wechselt die Person der Stelle, bleibt die Zuständigkeit an der Stelle. Bei älteren Einträgen kann noch eine Person direkt stehen; sie bleibt, bis du eine Stelle wählst oder sie entfernst. „Einordnung ändern“ öffnet die Felder wieder, „Einordnung aufheben“ macht das Konto wieder offen.",
              },
              {
                kind: "text",
                text: "Mehrere Konten hakst du an. „Einordnen“ öffnet ein Fenster, dort ordnest du jedes nach seinem Vorschlag oder alle als dieselbe Art ein, auf Wunsch mit zuständiger Stelle und Prüfdatum. Darunter zeigt die Vorschau gleich, was sich ändert. Hat jemand anders ein Konto inzwischen eingeordnet, bleibt dessen Einordnung stehen: Mehrfach wird es übersprungen, einzeln siehst du den neuen Stand. Ist das Datum für die erneute Prüfung erreicht, steht das Konto wieder in den Aufgaben und in der Glocke. Gehört ein Konto doch einer Person mit Stelle, trag die Person bei der Stelle ein; dann verschwindet es aus der Liste. Wer gerade austritt, steht nicht hier, sondern unter „Austritte“.",
              },
              {
                kind: "text",
                text: "Die Arten und ihre Namensmuster legst du unter „Lizenzen einrichten“ › „Kontoarten“ fest. Ein Muster wie „svc-*“ passt zu jedem Anmeldenamen, der mit „svc-“ beginnt. Lesen dürfen alle mit Zugang zur Lizenzverwaltung, einordnen und die Arten ändern die Lizenzverwaltung und die IT-Admins. IT-Admins ohne Rechte an der Lizenzverwaltung sehen unter „Zu klären“ nur die Konten ohne Stelle.",
              },
            ],
            links: [{ to: "/m365/lizenzverwaltung/konten", label: "Zu den Konten ohne Stelle" }],
          },
          {
            id: "lizenzen",
            title: "Gekaufte Lizenzen",
            blocks: [
              {
                kind: "text",
                text: "„Gekaufte Lizenzen“ öffnest du in der Übersicht über „Alle gekauften Lizenzen“. Die Seite zeigt je Lizenz aus dem Tenant: gekauft, zugewiesen, frei, Einheiten in der Kulanzfrist oder gesperrt, den nächsten Stichtag des Abos und ob es ein Testabo ist. Hinweise markieren Lizenzen, die aufgebraucht oder überbucht sind oder deren Stichtag in höchstens 30 Tagen liegt. Lizenzen ohne Stichtag, etwa kostenlose, zählen oben bei „Gekauft“ und „Zugewiesen“ nicht mit; sie tragen den Hinweis „ohne Stichtag, nicht mitgezählt“.",
              },
              {
                kind: "text",
                text: "Ein Klick öffnet den Verlauf als Diagramm. Jede Linie hat ihr eigenes Feld mit eigener Achse, die eng um ihre Werte liegt; so sind auch kleine Änderungen zu sehen. Achte deshalb auf die Zahlen an der Achse. Wähle den Zeitraum über die Knöpfe darüber; die Werte eines Tages zeigt der Zeiger oder der Regler, alle Werte stehen auch in einer Tabelle. Die Werkbank speichert je Tag einen Stand und bewahrt ihn drei Jahre auf.",
              },
            ],
            links: [{ to: "/m365/lizenzen", label: "Zu den gekauften Lizenzen" }],
          },
        ],
      },
      {
        title: "Tenant",
        roles: [TENANT, LICENSE_MANAGER],
        topics: [
          {
            id: "benutzer",
            title: "Benutzer",
            blocks: [
              {
                kind: "text",
                text: "„Benutzer“ zeigt nur Zahlen mit Verlauf: Konten insgesamt, Mitglieder, Gäste, aktiv, deaktiviert und mit Lizenz. Namen einzelner Personen liest die Werkbank nicht.",
              },
            ],
            links: [{ to: "/m365/benutzer", label: "Zu den Benutzern" }],
          },
          {
            id: "zertifikate",
            roles: [TENANT],
            title: "Zertifikate und Secrets",
            blocks: [
              {
                kind: "text",
                text: "Die Seite zeigt Zertifikate und Secrets der Anwendungen im Tenant mit Ablaufdatum und Restlaufzeit. Den geheimen Wert speichert die Werkbank nie. In der Liste sortierst du nach Ablauf, Anwendung, Art, Bezeichnung oder Stand und gruppierst nach Anwendung oder Art.",
              },
              {
                kind: "terms",
                items: [
                  ["Hinweis", "Ablauf rückt näher, im Blick behalten"],
                  ["Warnung", "läuft bald ab, Erneuerung planen"],
                  ["Dringend", "läuft in Kürze ab, jetzt erneuern"],
                  ["Abgelaufen", "erneuern oder in Entra entfernen, wenn nicht mehr gebraucht"],
                ],
              },
              {
                kind: "text",
                text: "Die Grenzen (Vorgabe 60, 30 und 7 Tage) legt die Verwaltung fest. Die Liste zeigt „Handlungsbedarf“ oder „Alle“. Die Ansicht „Waben“ zeigt alles auf einen Blick; ein Klick auf eine Wabe zeigt die Einzelheiten. Gibt es keinen Handlungsbedarf, öffnet die Seite gleich mit den Waben.",
              },
            ],
            links: [{ to: "/m365/zugangsdaten", label: "Zu den Zertifikaten und Secrets" }],
          },
          {
            id: "dienststatus",
            title: "Dienststatus",
            blocks: [
              {
                kind: "text",
                text: "Der Dienststatus zeigt, ob Exchange Online, Microsoft Teams, SharePoint Online und Microsoft Entra laufen. Jede Kachel sagt „Störung“, „Hinweis“ oder „In Ordnung“, je nachdem, ob gerade eine Störung oder nur ein Hinweis offen ist, und nennt darunter die offenen Meldungen. Ein Klick darauf springt zur Meldung mit den Mitteilungen von Microsoft. Klein steht dabei, was Microsoft selbst als Zustand angibt. Die Werkbank fragt alle 15 Minuten bei Microsoft nach.",
              },
              {
                kind: "list",
                items: [
                  "Offene Störungen und Hinweise stehen oben, darunter die in den letzten 30 Tagen beendeten: zuerst die fünf neuesten, „Alle anzeigen“ zeigt den Rest. Jeder Eintrag nennt Art, Dienst und Stand, darunter den Titel und Kennung, Zeitraum und Dauer. Aufgeklappt zeigt er die Mitteilungen von Microsoft.",
                  "Das kleine Würfel-Symbol in der Kachel eines Dienstes zeigt dessen letzte 90 Tage als Kalender (jede Spalte eine Woche, Montag oben, jedes Feld ein Tag mit Störung, Hinweis oder ohne Meldung): mit der Maus beim Darüberfahren, auf dem Handy durch Antippen.",
                  "Jeder Eintrag lässt sich im Microsoft 365 Admin Center öffnen. Dafür brauchst du dort eine Anmeldung.",
                  "„Meldungen der letzten 90 Tage“ listet alle Meldungen dieses Zeitraums mit Datum und Dauer.",
                  "„Ausfalldauer je Dienst“ zeigt die Stunden mit Störung je Jahr (gleichzeitige Störungen zählen einmal, Fehlalarme gar nicht), „Störungen pro Monat“ die Zahl der Störungen über drei Jahre, wählbar je Dienst.",
                ],
              },
              {
                kind: "hint",
                text: "Störung heißt: Microsoft meldet einen Ausfall oder eine Einschränkung. Hinweise sind Mitteilungen ohne Ausfall. Die Glocke meldet Beginn und Ende von Störungen, nicht Hinweise.",
              },
            ],
            links: [{ to: "/m365/dienststatus", label: "Zum Dienststatus" }],
          },
          {
            id: "nutzung",
            title: "Nutzung",
            blocks: [
              {
                kind: "text",
                text: "Die Seite „Nutzung“ zeigt, wie viele Benutzer Exchange, OneDrive, SharePoint, Teams und Viva Engage im gewählten Zeitraum (7, 30, 90 oder 180 Tage) genutzt haben. Inaktiv heißt: Die Person hat eine Lizenz für den Dienst, war im Zeitraum aber nicht aktiv. Darunter steht der Verlauf der aktiven Benutzer je Tag; über die Schalter wählst du den Dienst, die Werte stehen auch als Tabelle darunter.",
              },
              {
                kind: "hint",
                text: "Die Zahlen stammen aus den Nutzungsberichten von Microsoft und hängen etwa zwei Tage hinterher. Die Werkbank liest nur Summen, nie, wer etwas genutzt hat.",
              },
            ],
            links: [{ to: "/m365/nutzung", label: "Zur Nutzung" }],
          },
        ],
      },
      {
        title: "Geräte",
        roles: [DEVICES],
        topics: [
          {
            id: "worum-es-geht",
            title: "Worum es geht",
            blocks: [
              {
                kind: "text",
                text: "Ein neues Windows-Gerät zeigt in der Einrichtung einen QR-Code. Du scannst ihn mit dem Handy oder am PC, die Werkbank meldet das Gerät bei Microsoft für euren Tenant an und verfolgt es, bis es in Intune registriert ist.",
              },
              {
                kind: "text",
                text: "Du arbeitest mit zwei Konten: Angemeldet bist du mit deinem Office-Konto. Das Zuordnen bei Microsoft läuft mit deinem Admin-Konto, das die Rechte in Intune hat. Dafür meldest du dich auf der Seite zusätzlich mit dem Admin-Konto an. Die Verbindung gilt höchstens eine Stunde und endet mit „Trennen“ oder beim Abmelden.",
              },
              {
                kind: "hint",
                text: "Ohne Admin-Konto kannst du scannen und das Gerät zur Freigabe senden. Freigeben kann dann jemand mit Admin-Konto, auch später am PC.",
              },
            ],
            links: [{ to: "/m365/geraete/zuordnung", label: "Zur Gerätezuordnung" }],
          },
          {
            id: "scannen",
            title: "Gerät scannen",
            blocks: [
              {
                kind: "steps",
                items: [
                  "Drück am neuen Gerät in der Einrichtung (bei der Auswahl der Region) fünfmal die Windows-Taste und wähle „Scan QR code“.",
                  "Wähle in der Werkbank „QR-Code scannen“ und halte den Code ins Feld. Geht die Kamera nicht, nimm „Foto auswählen“ und fotografiere den Code.",
                  "Prüf die Gerätedaten: Hersteller, Modell, Seriennummer. Gibt es das Gerät schon, ist eine zweite Zuordnung gesperrt; „Eintrag öffnen“ zeigt den vorhandenen Eintrag.",
                  "Wähle, falls nötig, eine Richtlinie und bestätige, dass das Gerät in den angezeigten Tenant gehört.",
                  "Wähle „Jetzt freigeben“ (mit Admin-Konto) oder „Zur Freigabe senden“.",
                  "Klick nach „Vorab zugeordnet“ am Gerät auf „Weiter“. Den Rest prüft die Werkbank von selbst.",
                ],
              },
            ],
          },
          {
            id: "freigabe",
            title: "Zur Freigabe senden, freigeben, verwerfen",
            blocks: [
              {
                kind: "text",
                text: "„Zur Freigabe senden“ legt das Gerät unter „Wartet auf Freigabe“ ab. Die Gerätedaten liegen verschlüsselt in der Werkbank und werden nach 24 Stunden gelöscht, wenn niemand freigibt. Das Gerät wartet so lange in der Einrichtung.",
              },
              {
                kind: "list",
                items: [
                  "Freigeben: Öffne den Eintrag und wähle, mit dem Admin-Konto angemeldet, „Jetzt freigeben“. Das kann auch eine andere Person sein.",
                  "Verwerfen: Eintrag öffnen, „Verwerfen“ und bestätigen. Eintrag und Gerätedaten sind dann gelöscht; das Gerät muss neu gescannt werden.",
                  "Wartende Geräte stehen als Aufgabe auf deiner Startseite.",
                ],
              },
            ],
          },
          {
            id: "status",
            title: "Status und Verlauf",
            blocks: [
              {
                kind: "terms",
                items: [
                  ["Wartet auf Freigabe", "gescannt, noch nicht an Microsoft übertragen"],
                  ["Vorab zugeordnet", "Microsoft kennt das Gerät; am Gerät auf „Weiter“ klicken"],
                  ["Zugeordnet", "das Gerät hat die Zuordnung abgeschlossen und richtet sich ein"],
                  ["In Intune registriert", "fertig; Gerätename und Konformität stehen im Eintrag"],
                  [
                    "Nicht abgeschlossen",
                    "7 Tage ohne Fortschritt; die Werkbank prüft nicht mehr von selbst",
                  ],
                ],
              },
              {
                kind: "text",
                text: "Die Werkbank prüft offene Geräte im Hintergrund alle 5 Minuten. „Status aktualisieren“ im Eintrag oder „Alle aktualisieren“ prüft sofort. Die Glocke meldet dir, wenn ein Gerät, das du gescannt oder freigegeben hast, zugeordnet oder in Intune registriert ist.",
              },
            ],
          },
          {
            id: "fehler",
            title: "Wenn etwas nicht klappt",
            blocks: [
              {
                kind: "terms",
                items: [
                  [
                    "Keine Berechtigung",
                    "dem Admin-Konto fehlt die Rolle in Intune; anderes Konto nehmen oder die Rolle anfragen",
                  ],
                  ["Daten nicht akzeptiert", "den QR-Code neu scannen"],
                  ["Zu viele Anfragen", "eine Minute warten und noch einmal versuchen"],
                  [
                    "Microsoft konnte das Gerät nicht zuordnen",
                    "ein neuer Versuch hilft nicht; die Voraussetzungen am Gerät prüfen",
                  ],
                ],
              },
              {
                kind: "list",
                items: [
                  "Voraussetzungen: ein echtes Gerät (keine virtuelle Maschine), Windows 11 24H2 oder 25H2 mit aktuellem Update, TPM 2.0 aktiv, Secure Boot eingeschaltet.",
                  "Bei Fehlern steht die Request-ID dabei. Das Kopier-Symbol dahinter legt sie für den Support von Microsoft in die Zwischenablage.",
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: "evergreen",
    title: "Evergreen",
    summary: "Neuerungen von Software sichten, bewerten, mit Notizen festhalten und abschließen.",
    roles: [EV_READER, EV_EDITOR],
    parts: [
      {
        title: null,
        topics: [
          {
            id: "worum-es-geht",
            title: "Worum es geht",
            blocks: [
              {
                kind: "text",
                text: "Software wie Microsoft 365 ändert sich laufend. In Evergreen hält die IT fest, welche Neuerungen es gibt, was sie für uns bedeuten und was zu tun ist. Jede Neuerung ist ein Eintrag mit einer Nummer wie EV-2026-014.",
              },
              {
                kind: "text",
                text: "Die Neuerungen von Microsoft 365 findest du unter Microsoft 365 › Neuerungen › Nachrichtencenter, gleich neben der Konfiguration. Kommt später weitere Software dazu, bekommt sie einen eigenen Abschnitt. Alte Links auf Evergreen führen automatisch auf die neue Seite.",
              },
              {
                kind: "terms",
                items: [
                  ["Neu", "noch niemand hat sich den Eintrag angesehen"],
                  ["Bearbeitet", "es gibt mindestens eine Notiz oder eine Bewertung"],
                  ["Abgeschlossen", "nichts mehr zu tun; lässt sich wieder öffnen"],
                ],
              },
            ],
          },
          {
            id: "eintraege",
            title: "Woher die Einträge kommen",
            blocks: [
              {
                kind: "list",
                items: [
                  "Jede Meldung aus dem Nachrichtencenter von Microsoft wird automatisch ein Eintrag mit dem Status „Neu“. Ändert Microsoft die Meldung später, übernimmt die Werkbank den neuen Text und vermerkt das im Verlauf. Der Status bleibt. Verschiebt Microsoft dabei den Zeitplan, siehst du den alten Plan schraffiert im Zeitstrahl und den Hinweis „Zeitplan geändert“.",
                  "Bearbeiter legen mit „Neuer Eintrag“ selbst einen an, zum Beispiel für eine Neuerung, die nicht im Nachrichtencenter steht.",
                  "Aus einer erkannten Änderung in der M365-Konfiguration machst du mit „Evergreen-Eintrag anlegen“ einen Eintrag.",
                ],
              },
            ],
            links: [{ to: "/m365/neuerungen", label: "Zu den Neuerungen" }],
          },
          {
            id: "liste",
            title: "Liste und Ansicht",
            blocks: [
              {
                kind: "text",
                text: "Die Liste ordnet die Einträge nach Kategorien, zum Beispiel „Exchange & Outlook“, „Teams“ oder „Copilot & KI“. Jede Kategorie hat eine Farbe und zeigt, wie viele Meldungen sie hat, wie viele davon neu sind oder eine Frist haben und welche Dienste vorkommen. Mit einem Klick auf die Überschrift klappst du eine Kategorie zu oder auf. Innerhalb einer Kategorie stehen zuerst die Einträge mit einer Frist von Microsoft (die früheste oben), dann neue, dann die übrigen. Unter „Sortieren“ wählst du stattdessen Eingetragen, Titel oder Frist, unter „Gruppieren“ auch „nicht gruppieren“. Bearbeiter haken mehrere Einträge an und schließen sie auf einmal ab, öffnen sie wieder, setzen ihre Kategorie, fügen allen dieselbe Notiz an (abgeschlossene erst wieder öffnen) oder markieren neue als gelesen; vorher zeigt ein Fenster, was passiert. „Excel-Export“ lädt alle Treffer.",
              },
              {
                kind: "text",
                text: "„Reine Info-Meldungen ausblenden“ versteckt Meldungen, die Microsoft nur zur Information schickt und die weder Nutzer noch Admins betreffen. Der Schalter ist anfangs an; dein Browser merkt sich, wie du ihn stellst. Sind dadurch Meldungen ausgeblendet, steht über der Liste, wie viele, mit „Anzeigen“. Die Aufgabe „Neuerungen sichten“ und die Glocke zählen reine Info-Meldungen nicht mit.",
              },
              {
                kind: "text",
                text: "Oben suchst du nach Nummer, Titel, Kennung der Meldung (z. B. MC123456), Dienst oder Text, wählst den Status (Offen, Neu, Mit Frist oder Abgeschlossen) und unter „Kategorie“ eine einzelne Kategorie.",
              },
              {
                kind: "text",
                text: "Ein Eintrag öffnet sich als eigene Seite. Oben steht der Pfad, zum Beispiel Microsoft 365 › Neuerungen › Teams › MC123456; mit „Neuerungen“ geht es zurück zur Liste. Unten blätterst du mit „Vorherige“ und „Nächste“ durch die Einträge derselben Kategorie.",
              },
              {
                kind: "text",
                text: "Die Kategorie wählt die Werkbank automatisch aus dem Dienst der Meldung. Passt sie nicht, wählst du mit „Kategorie ändern“ im Steckbrief eine andere; mit „Automatisch“ gilt wieder die Wahl der Werkbank. Eine eigene Wahl bleibt, auch wenn Microsoft die Meldung aktualisiert, und steht im Verlauf.",
              },
            ],
          },
          {
            id: "ansicht",
            title: "Was die Ansicht zeigt",
            blocks: [
              {
                kind: "text",
                text: "Oben steht der Steckbrief: Nummer, Kennung der Meldung, Titel und Kennzeichen wie Dienst, Art (zum Beispiel „Neue Funktion“ oder „Abkündigung“), „Betrifft Nutzer“ und „Handlung nötig“. Darunter vier Kacheln: wer betroffen ist, ob die Funktion nach dem Rollout eingeschaltet ist, ob und womit wir sie steuern können und bis wann zu handeln ist. Orange hinterlegt sind Kacheln, die Handlung verlangen.",
              },
              {
                kind: "text",
                text: "Der Zeitstrahl zeigt die Phasen des Rollouts je Monat und eine Linie für heute. Abgeschlossene Phasen sind gefüllt, kommende umrandet. Dieselben Phasen stehen auch als Liste darunter.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Unsere Bewertung",
                    "Kurzfassung, was sich für Mitarbeitende ändert, Schulung, Mitbestimmung und die verknüpfte Einstellung",
                  ],
                  ["Text von Microsoft", "der Originaltext, nach Abschnitten zum Aufklappen"],
                  ["Notizen und Verlauf", "alle Notizen und Änderungen mit Person und Datum"],
                ],
              },
              { kind: "hint", text: "Die Reiter wechselst du auch mit den Pfeiltasten." },
            ],
          },
          {
            id: "bewerten",
            title: "Einen Eintrag bewerten",
            roles: [EV_EDITOR],
            blocks: [
              {
                kind: "steps",
                items: [
                  "Öffne den Eintrag. Der Reiter „Unsere Bewertung“ ist schon gewählt.",
                  "Schreib eine Kurzfassung in einfachen Worten, was sich für Mitarbeitende ändert und ob es eine Schulung oder Information braucht.",
                  "Wähle bei „Mitbestimmungsrelevant?“ Ja, Nein oder Noch prüfen und begründe kurz.",
                  "Wenn es passt, verknüpfe die Einstellung aus der M365-Konfiguration: Tipp einen Teil des Pfads ein und wähle den Treffer.",
                  "Ergänze den Steckbrief und die Rollout-Phasen und wähle „Bewertung speichern“.",
                ],
              },
              {
                kind: "hint",
                text: "Werte mit „KI-Vorschlag, ungeprüft“ (violett) hat die KI aus dem Text von Microsoft gelesen, Werte mit „Vorschlag, ungeprüft“ (grau) die Werkbank nach festen Regeln, zum Beispiel die Rollout-Phasen aus „When this will happen“ oder „Rollout Schedule“. Prüf sie kurz; mit dem Speichern gelten sie als geprüft, und kein späterer Vorschlag überschreibt sie. Jede Änderung steht mit vorher und nachher im Verlauf. Ein neuer Eintrag ist nach dem Speichern „Bearbeitet“.",
              },
              {
                kind: "text",
                text: "Ist in der Verwaltung „Vorschläge für Evergreen“ eingeschaltet, liest die KI bei jeder neuen Meldung und bei jedem geänderten Zeitplan Rollout, Betroffen, Standard und Steuerbar aus dem Text von Microsoft. Mit „KI-Vorschlag holen“ oben im Eintrag oder „Vorschlag neu anfordern“ unter der Bewertung fragst du sie sofort. Die KI schlägt auch Kurzfassung, Änderung für Mitarbeitende und Schulung vor; der Vorschlag steht im violetten Kasten „Vorschlag der KI“ und gestrichelt unter jedem Feld. Nichts davon landet von selbst in der Bewertung: Übernimm einzelne Texte mit „Übernehmen“ oder „Ersetzen“ oder alle leeren Felder auf einmal, prüf sie und speichere. Zur Mitbestimmung gibt die KI nur einen Hinweis mit Begründung; ob eine Neuerung mitbestimmungsrelevant ist, entscheidest du. „Verwerfen“ entfernt den Vorschlag, deine Texte bleiben.",
              },
            ],
          },
          {
            id: "notizen",
            title: "Notizen anfügen und abschließen",
            roles: [EV_EDITOR],
            blocks: [
              {
                kind: "steps",
                items: [
                  "Öffne den Eintrag.",
                  "Wähle den Reiter „Notizen und Verlauf“, schreib, was du herausgefunden oder erledigt hast, und wähle „Notiz anfügen“. Ein neuer Eintrag ist danach „Bearbeitet“.",
                  "Weitere Notizen können du und andere Bearbeiter jederzeit anfügen.",
                  "Ist nichts mehr zu tun, wähle „Abschließen“. Steht etwas im Feld, wird es die letzte Notiz.",
                ],
              },
              {
                kind: "hint",
                text: "Einen abgeschlossenen Eintrag öffnest du mit „Wieder öffnen“; er ist dann wieder „Bearbeitet“. Neue Einträge zählen als Aufgabe auf deiner Startseite, und du bekommst eine Benachrichtigung, wenn neue dazukommen.",
              },
            ],
          },
          {
            id: "lesen",
            title: "Nur lesen",
            roles: [EV_READER],
            blocks: [
              {
                kind: "text",
                text: "Mit Evergreen „Lesen“ siehst du alle Einträge mit Bewertung und Notizen, kannst aber nichts ändern. Den Link zur verknüpften Einstellung siehst du nur, wenn du auch die M365-Konfiguration ansehen darfst. Aufgaben und Benachrichtigungen aus Evergreen bekommst du nicht.",
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: "it-monitoring",
    title: "IT-Monitoring",
    summary: "Überwachung der IT aus Zabbix, die Regeln der FortiGates und NetBird.",
    roles: [MONITORING, MONITORING_REPORTS, FORTIGATE, NETBIRD, ADMIN],
    parts: [
      {
        title: "Zabbix",
        roles: [MONITORING],
        topics: [
          {
            id: "zabbix-uebersicht",
            title: "Übersicht, Hosts und Wartungen",
            blocks: [
              {
                kind: "text",
                text: "Die Werkbank zeigt, was Zabbix gerade meldet: offene Probleme, nicht erreichbare Hosts und Wartungen. Sie liest nur, quittieren und Wartungen anlegen geht weiter in Zabbix. Probleme von Triggern, Items oder Hosts, die du in Zabbix abgeschaltet hast, zeigt sie nicht, genau wie Zabbix selbst. Probleme fragt sie jede Minute ab, Wartungen alle 15 Minuten, Hosts mit Gruppen und Inventar stündlich. Oben auf jeder Seite steht, wann die Daten zuletzt kamen. Ist Zabbix nicht erreichbar, siehst du den letzten Stand mit Zeit und einen Hinweis.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Katastrophe, Hoch, Durchschnitt, Warnung, Information",
                    "die Schweregrade wie in Zabbix, von dunkel nach hell",
                  ],
                  [
                    "Nicht erreichbar",
                    "keine Schnittstelle des Hosts antwortet; Hosts in Wartung zählen nicht mit",
                  ],
                  ["Lange offen", "Probleme, die seit mehr als 7 Tagen offen sind"],
                  [
                    "In Wartung",
                    "der Host steckt gerade in einer Wartung; Zabbix blendet seine Probleme dann meist aus",
                  ],
                  [
                    "ohne Standort",
                    "der Host ist in keiner Hostgruppe, die einem Standort zugeordnet ist",
                  ],
                ],
              },
              {
                kind: "list",
                items: [
                  "Übersicht: oben eine farbige Karte mit dem Gesamtstand (grün: alles in Ordnung, gelb: Probleme ohne schwere, rot: schwere Probleme), daneben wie viele Hosts erreichbar sind und was zu erledigen ist. Darunter die offenen Probleme als Balken nach Schweregrad und je Standort eine Kachel mit einem Kästchen je Host: Die Farbe zeigt den schlimmsten offenen Zustand, schwarz umrandet heißt nicht erreichbar, grau in Wartung. Ein Klick auf einen Schweregrad oder eine Kachel filtert die Liste „Aktuelle Probleme“; „Filter zurücksetzen“ zeigt wieder alles. Rechts daneben stehen die offenen Probleme der letzten 24 Stunden, die nicht erreichbaren Hosts und die Wartungen, ganz unten „Zu erledigen“.",
                  "Hosts: Tabelle mit Suche nach Name, Gruppe oder Seriennummer und den Filtern Alle, Mit Problemen, Nicht erreichbar, In Wartung, Ohne Bestandseintrag, Seriennummer fehlt, Nicht überwacht und In Zabbix abgeschaltet. Die Spalte IT-Bestand zeigt das verknüpfte Gerät. Ein Klick öffnet den Host rechts: oben Adresse und Zustand, unter „Zu klären“ die offenen Probleme, darunter die Angaben aus Zabbix. Mit „Vorige“ und „Nächste“ blätterst du durch die Liste. „Gerät zuordnen“ öffnet ein Fenster. Unter „Sortieren“ und „Gruppieren“ ordnest du die Hosts nach Standort, Gruppe, Zustand oder Problemen.",
                  "Wartungen: laufend, kommend und in den letzten 30 Tagen abgelaufen, mit Zeitraum und Zahl der Hosts.",
                  "„In Zabbix öffnen“ führt in einem neuen Tab zum Host oder zum Problem in Zabbix. Dort meldest du dich mit deinem eigenen Zabbix-Konto an.",
                ],
              },
              {
                kind: "hint",
                text: "Lässt sich Zabbix mehrmals hintereinander nicht abfragen, läuft das Token bald ab oder erlaubt die Rolle zu viel, meldet die Glocke das den Admins.",
              },
            ],
            links: [
              { to: "/monitoring/zabbix", label: "Zur Übersicht" },
              { to: "/monitoring/zabbix/hosts", label: "Zu den Hosts" },
            ],
          },
          {
            id: "zabbix-bestand",
            title: "Abgleich mit dem IT-Bestand",
            blocks: [
              {
                kind: "text",
                text: "Die Werkbank verknüpft jeden Host mit dem Gerät im IT-Bestand, das dieselbe Seriennummer hat. Leerzeichen und Groß- oder Kleinschreibung zählen nicht. Den Namen oder die Adresse vergleicht sie nicht. Berücksichtigt werden nur aktive Geräte; ausgemusterte zählen nicht.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Nicht überwacht",
                    "ein aktives Gerät einer festgelegten Hardware-Art hat in Zabbix keinen Host mit seiner Seriennummer",
                  ],
                  [
                    "Ohne Bestandseintrag",
                    "der Host hat eine Seriennummer, aber im IT-Bestand gibt es dazu kein aktives Gerät",
                  ],
                  ["Seriennummer fehlt", "im Zabbix-Inventar des Hosts steht keine Seriennummer"],
                ],
              },
              {
                kind: "list",
                items: [
                  "Welche Hardware-Arten in Zabbix einen Host haben sollten, legt ein Admin auf der Seite Verbindung fest. Solange keine Art gewählt ist, bleibt „Nicht überwacht“ leer.",
                  "Soll ein Gerät bewusst nicht überwacht werden, zum Beispiel ein Ersatzgerät im Lager, markierst du es unter Hosts › Nicht überwacht mit einer Begründung. Es steht dann unter „Bewusst nicht überwacht“ und lässt sich dort wieder zurücknehmen.",
                  "Fehlt in Zabbix die Seriennummer, ordnest du den Host in seiner Ansicht von Hand einem Gerät zu. Sobald Zabbix eine Seriennummer liefert, gilt wieder der Abgleich über die Seriennummer.",
                  "Jede dieser Aktionen steht im Verlauf des Geräts.",
                ],
              },
              {
                kind: "hint",
                text: "Markieren und Zuordnen dürfen alle, die das Monitoring sehen und zusätzlich im IT-Bestand „Bearbeiten“ haben.",
              },
            ],
            links: [
              {
                to: "/monitoring/zabbix/hosts?filter=nicht-ueberwacht",
                label: "Nicht überwachte Geräte",
              },
            ],
          },
          {
            id: "zabbix-berichte",
            title: "Berichte zur Verfügbarkeit",
            roles: [MONITORING, MONITORING_REPORTS],
            blocks: [
              {
                kind: "text",
                text: "Die Berichte zeigen, wie verfügbar die überwachten Hosts in einem Geschäftsjahr waren, aufgeteilt nach Standort oder Hostgruppe und je Monat. Beginn und Bezeichnung des Geschäftsjahrs kommen aus den Einstellungen des IT-Budgets. Die Werkbank sammelt die Daten ab dem ersten Abruf von Zabbix, nicht rückwirkend. Die Daten eines Tages kommen am Folgetag dazu.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Ausfall",
                    "Zeit, in der an einem Host ein Problem mit dem Tag scope: availability ab Schweregrad Hoch offen war, zum Beispiel „nicht erreichbar“; überlappende Probleme zählen einmal",
                  ],
                  [
                    "Verfügbarkeit",
                    "überwachte Zeit ohne Ausfall, geteilt durch die überwachte Zeit; Zeiten in einer Wartung zählen weder als Ausfall noch zur überwachten Zeit",
                  ],
                  [
                    "Zielwert",
                    "so hoch soll die Verfügbarkeit mindestens sein (Vorgabe 99,5 %); ein Admin legt ihn auf der Seite Verbindung fest",
                  ],
                ],
              },
              {
                kind: "list",
                items: [
                  "Oben wählst du das Geschäftsjahr und ob nach Standort oder nach Hostgruppe aufgeteilt wird. Ein Host in mehreren Gruppen zählt in jeder.",
                  "„Excel-Export“ lädt die Tabelle mit allen Monaten als Excel-Datei herunter.",
                  "„Drucken oder als PDF“ öffnet den Druckdialog; dort kannst du auch „Als PDF speichern“ wählen. Menüs und Knöpfe erscheinen im Ausdruck nicht.",
                  "Mit „Lesen“ im Bereich findest du darunter die häufigsten Auslöser und die längsten Ausfälle mit Host. Mit „Nur Berichte“ siehst du die Summen ohne Hostnamen. Gezählt werden nur die Hosts deiner Bereiche; der Bereich steht im Titel und im PDF.",
                ],
              },
            ],
            links: [{ to: "/monitoring/zabbix/berichte", label: "Zu den Berichten" }],
          },
          {
            id: "zabbix-bereiche",
            title: "Monitoring-Bereiche",
            roles: [MONITORING, MONITORING_REPORTS, MONITORING_ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Monitoring-Bereiche teilen Zabbix auf, damit jede Abteilung ihre eigenen Hosts sieht: die IT ihre Server und das Netz, eine andere Abteilung zum Beispiel ihre Gebäudetechnik. Ein Bereich fasst Hostgruppen aus Zabbix zusammen. Ein Host gehört zu jedem Bereich, in dem eine seiner Hostgruppen liegt.",
              },
              {
                kind: "list",
                items: [
                  "Übersicht, Hosts, Wartungen und Berichte zeigen nur die Hosts deiner Bereiche. Oben wählst du „Alle meine Bereiche“ oder einen davon; die Wahl merkt sich der Browser.",
                  "„Lesen“ zeigt alles im Bereich, „Nur Berichte“ nur die Berichte ohne Hostnamen. „Pflegen“ zeigt alles wie „Lesen“ und erlaubt dazu, die Hostgruppen und Präfixe des Bereichs selbst zu ändern.",
                  "Mit „Andere Bereiche einsehen“ stehen in der Auswahl auch die Bereiche der anderen Teams, nur lesend. Eine Wartung nennt dann auf Wunsch alle betroffenen Hosts; ohne das Recht nur ihre Zahl.",
                  "Benachrichtigungen: Ist es im Bereich eingeschaltet, meldet die Werkbank neue Warnungen ab einer Mindest-Schwere an alle mit „Lesen“. Die Meldung nennt nur den Bereich. In deinen Einstellungen kannst du sie abschalten.",
                ],
              },
              {
                kind: "steps",
                items: [
                  "Bereiche pflegt die Stufe „Verwalten“ im IT-Monitoring unter Zabbix › Bereiche.",
                  "Lege einen Bereich an, gib ihm einen Namen und wähle die Hostgruppen oder „Alle Hostgruppen“. Statt einzelner Hostgruppen kannst du auch Präfixe eintragen, mehrere und gemischt mit einzelnen Hostgruppen: Dann gehören alle Hostgruppen dazu, deren Name so beginnt, auch künftige. Groß- und Kleinschreibung zählt nicht; unter dem Feld siehst du, welche Hostgruppen das Präfix heute trifft.",
                  "Füge Freigaben für Profile oder Personen hinzu, jeweils „Lesen“, „Nur Berichte“ oder „Pflegen“ und auf Wunsch „Andere Bereiche einsehen“.",
                  "Schalte bei Bedarf die Benachrichtigungen ein und wähle die Mindest-Schwere. Gemeldet wird nur, was danach neu beginnt.",
                ],
              },
              {
                kind: "text",
                text: "Hast du in einem Bereich „Pflegen“, steht in der Übersicht unter der Auswahl „Bereich … pflegen“. Dort ergänzt oder entfernst du Hostgruppen und Präfixe und speicherst nach einer Rückfrage. Neu dazukommen darf nur, was zu keinem anderen Bereich gehört; Hostgruppen anderer Bereiche stehen gar nicht erst zur Wahl, sonst nennt die Werkbank den Grund. Name, Freigaben, Benachrichtigung und Löschen bleiben bei der Stufe „Verwalten“, ebenso Bereiche mit „Alle Hostgruppen“.",
              },
              {
                kind: "hint",
                text: "Hostgruppen ohne Bereich sieht nur, wer im IT-Monitoring „Verwalten“ hat; dort erscheint dazu eine Aufgabe. Beim Update auf diese Version gibt es einen Bereich „Alle Hostgruppen“ mit den bisherigen Rechten, damit niemand etwas verliert.",
              },
            ],
            links: [{ to: "/monitoring/zabbix/bereiche", label: "Zu den Bereichen" }],
          },
          {
            id: "zabbix-einrichten",
            title: "Zabbix einrichten",
            roles: [ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Die Werkbank braucht in Zabbix ein eigenes Dienstkonto mit einer eigenen Benutzerrolle, die nur lesen darf, und ein API-Token mit Ablaufdatum. Nur der Server der Werkbank spricht mit Zabbix; das Token sieht im Browser niemand.",
              },
              {
                kind: "steps",
                items: [
                  "Lege in Zabbix unter Benutzer › Benutzerrollen eine neue Rolle an, Typ „Benutzer“.",
                  "Schalte in der Rolle unter „API“ den Zugriff ein. In Zabbix 8.0 ist er bei neuen Rollen aus.",
                  "Wähle bei „API-Methoden“ die Allow-Liste und trage genau diese Methoden ein: problem.get, trigger.get, host.get, hostgroup.get, maintenance.get, event.get, role.get, token.get. Sollen Switches ihre VLANs melden (Netz › VLANs › Abgleich), dazu item.get. Ab Zabbix 8.0 sperrt eine leere Allow-Liste jeden Zugriff. Keine Platzhalter wie „*“ und keine Ablehn-Liste.",
                  "Lege eine Benutzergruppe an, die nur Leserechte auf die nötigen Hostgruppen hat, und darin ein Dienstkonto mit der neuen Rolle.",
                  "Erzeuge für das Dienstkonto ein API-Token mit Ablaufdatum, zum Beispiel zum Ende des Geschäftsjahrs.",
                  "Öffne in der Werkbank Verwaltung › Verbindungen › Zabbix (IT-Monitoring). Trage die https-Adresse von Zabbix und das Token ein; stammt das Zertifikat aus einer eigenen Zertifizierungsstelle, füge deren CA-Zertifikat im PEM-Format ein.",
                  "Speichere, wähle „Verbindung prüfen“ und schalte die Abfrage ein. Die Prüfung zeigt Version, Rolle, Ablauf des Tokens und ob die Rolle mehr erlaubt als nötig.",
                  "Ordne unter IT-Monitoring › Zabbix › Verbindung die Hostgruppen den Standorten aus dem IT-Bestand zu. Hat ein Host mehrere passende Gruppen, gilt die erste in der Liste.",
                ],
              },
              {
                kind: "hint",
                text: "Nach dem Wechsel von Zabbix 7 auf 8.0 kann eine Rolle den Platzhalter „*“ enthalten. Die Verbindungsseite warnt dann; kürze die Allow-Liste wieder auf die Methoden oben. 30 Tage vor Ablauf des Tokens erinnert die Werkbank dich.",
              },
              {
                kind: "text",
                text: "Den Bereich sieht, wer unter Verwaltung › Berechtigungen für IT-Monitoring „Nutzen“ hat; das gilt auch für die Admin-Gruppe. Die Seite „Zabbix“ in der Verwaltung sieht nur die Admin-Gruppe. Mit „Nur Berichte“ sieht man nur die Berichte. Die Werkbank übernimmt keine Quittierungs-Kommentare und keine Benutzernamen aus Zabbix.",
              },
              {
                kind: "list",
                items: [
                  "Zabbix leitet weiter: Die Werkbank folgt keiner Weiterleitung, damit das Token nur bei Zabbix landet. Die Meldung nennt das Ziel. Ist es die Anmeldeseite eines Reverse Proxys, braucht die Werkbank einen Zugang ohne diese Anmeldung, zum Beispiel einen eigenen Eintrag im Proxy, den nur der Server der Werkbank erreichen darf. Die Knöpfe „In Zabbix öffnen“ führen dann über das Feld „Adresse für ‚In Zabbix öffnen‘“ weiter zur gewohnten Adresse.",
                  "Abgelehnt mit HTTP 401 oder 403: Die Anfrage kommt gar nicht bei Zabbix an, ein Proxy, eine Zugriffsregel oder der Webserver davor lehnt sie ab.",
                  "Zabbix lehnt das Token ab, obwohl es gültig ist: Oft geht der Header „Authorization“ unterwegs verloren, zum Beispiel bei Apache mit PHP-FPM ohne „CGIPassAuth On“. Prüfe außerdem, ob in der Rolle der API-Zugriff eingeschaltet und das Dienstkonto aktiv ist.",
                ],
              },
            ],
            links: [{ to: "/verwaltung/zabbix", label: "Zu Verwaltung › Zabbix" }],
          },
        ],
      },
      {
        title: "FortiGate",
        roles: [FORTIGATE, ADMIN],
        topics: [
          {
            id: "fortigate-uebersicht",
            title: "Übersicht und Abruf",
            roles: [FORTIGATE],
            blocks: [
              {
                kind: "text",
                text: "Die Werkbank liest Policies, Adressen, Dienste und VIPs aller FortiGates der Security Fabric und zeigt sie zusammen an. Sie fragt jedes Gerät direkt ab, nur lesend, und ändert nie etwas an den Firewalls. Wie oft sie abfragt, legt ein Admin fest, meist stündlich. Die Konfiguration speichert sie nur, wenn sich etwas geändert hat. Oben auf jeder Seite steht, von wann die Daten sind; lässt sich ein Gerät nicht abrufen, steht der Fehler dort und du siehst den letzten Stand.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Rolle im Fabric",
                    "Root ist das Gerät an der Spitze der Security Fabric, die anderen sind Mitglieder",
                  ],
                  [
                    "HA",
                    "Aktiv-Passiv oder Aktiv-Aktiv mit der Zahl der Cluster-Mitglieder; „kein HA“ bei einem einzelnen Gerät",
                  ],
                  [
                    "Änderungen",
                    "neue Konfigurationsstände der letzten 24 Stunden über alle Geräte",
                  ],
                ],
              },
              {
                kind: "text",
                text: "Mit „Bearbeiten“ für FortiGate gibt es zusätzlich „Jetzt abrufen“: Dann fragt die Werkbank alle Geräte in den nächsten Minuten ab, ohne auf den nächsten Takt zu warten.",
              },
            ],
            links: [{ to: "/monitoring/fortigate", label: "Zur Übersicht" }],
          },
          {
            id: "fortigate-policies",
            title: "Policies",
            roles: [FORTIGATE],
            blocks: [
              {
                kind: "text",
                text: "Oben wählst du das Gerät; jeder Reiter zeigt die Zahl seiner Policies. Die Liste steht in der Reihenfolge, in der die FortiGate sie prüft: Es greift die erste passende Policy, die späteren nicht mehr. Die Spalte „Pos.“ zeigt den Platz und darunter die ID. Offene Angaben wie „all“, „ALL“ oder „any“ sind farbig markiert. Ein Klick irgendwo in eine Zeile öffnet die Angaben als Blatt von rechts; mit „Vorherige“ und „Nächste“ blätterst du, mit „×“, der Esc-Taste oder einem Klick daneben schließt du es. Lange Listen in Quelle, Ziel und Dienst stehen untereinander: In der Tabelle siehst du die ersten drei Einträge und „+ N weitere“, Treffer deiner Suche stehen vorn und sind hervorgehoben. Im Blatt steht die ganze Liste mit ihrer Zahl, ab zwölf Einträgen klappst du sie mit „Alle … zeigen“ auf. Beim Scrollen bleiben die Spaltennamen und der Kopf der Gruppe oben stehen.",
              },
              {
                kind: "text",
                text: "Die Liste ist wie auf der FortiGate in Gruppen gegliedert („Sequence Grouping“). Der Kopf nennt Zahl, Positionen, Befunde und Treffer; ein Klick darauf klappt die Gruppe zu oder auf, „Alle zuklappen“ macht das für alle. Policies vor der ersten Gruppe stehen unter „Ohne Gruppe“. Kommt ein Name mehrfach vor, bleiben die Abschnitte getrennt, damit die Reihenfolge stimmt. Mit „Ansicht“ wechselst du zu „Nach Interface-Paar“ (Policies je Weg, zum Beispiel lan → wan1) oder „Ohne Gruppen“ (eine durchgehende Liste). Deine Wahl bleibt an deinem Konto gemerkt.",
              },
              {
                kind: "list",
                items: [
                  "„Von“ und „Nach“: oben das Interface, darunter die Adressen. „IPs und Ports zeigen“ blendet ein, was hinter den Namen steckt.",
                  "„Schutz“: welche Sicherheitsprofile den Verkehr prüfen und was protokolliert wird. „keine Profile“ ist hervorgehoben.",
                  "„Alles Übrige“ am Ende: Was keine Policy trifft, sperrt die FortiGate von selbst.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Suche nach einer IP: Treffer sind auch Policies mit Netzen, Bereichen oder Gruppen, in denen die IP liegt. „all“ zählt dabei nicht, sonst würde fast jede Policy passen.",
                  "Suche nach einer Zahl: als Port (auch in Dienstgruppen) und als Policy-ID. „tcp/443“ sucht nur TCP, „#12“ nur die Policy-ID.",
                  "Sonst sucht das Feld in Namen, Gruppen, Kommentaren, Interfaces, Adressen und Diensten.",
                  "„Zeigen“ filtert schnell: mit Befunden, deaktiviert, ohne Treffer oder mit „all“ in Quelle, Ziel oder Dienst. Unter „Weitere Filter“ stehen Aktion und Status. „Excel-Export“ lädt die gefilterte Liste des Geräts als Excel-Datei herunter.",
                  "„Filter einklappen“ neben den Geräten blendet Suche und Filter aus. Die Werkbank merkt sich das an deinem Konto.",
                  "Ein Klick auf eine Policy zeigt rechts ihren Weg von der Quelle über Dienst und NAT zum Ziel, dazu Befunde, Schutz und Treffer. Mit „Vorige“ und „Nächste“ blätterst du durch die Liste.",
                ],
              },
              {
                kind: "terms",
                items: [
                  [
                    "Treffer",
                    "so oft hat die Policy seit dem letzten Zurücksetzen des Zählers gegriffen; nach einem Neustart beginnt der Zähler neu",
                  ],
                  ["Zuletzt genutzt", "wann die Policy zuletzt gegriffen hat, laut FortiGate"],
                  ["Position", "Platz der Policy in der Reihenfolge des Geräts"],
                ],
              },
            ],
            links: [{ to: "/monitoring/fortigate/policies", label: "Zu den Policies" }],
          },
          {
            id: "fortigate-objekte",
            title: "Adressen und Dienste",
            roles: [FORTIGATE],
            blocks: [
              {
                kind: "text",
                text: "Hier stehen Adressen, Adressgruppen, Dienste, Dienstgruppen und VIPs aller Geräte, nach Namen zusammengefasst. Gibt es ein Objekt auf mehreren Geräten mit unterschiedlichem Inhalt, steht „unterschiedlich je Gerät“ da; ein Klick zeigt rechts die Werte je Gerät und bei Gruppen die Mitglieder je Gerät. Mit „Vorige“ und „Nächste“ blätterst du durch die Liste. Mit dem Kreuz oder der Esc-Taste schließt du die Angaben wieder.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Fabric-Objekt",
                    "ein Objekt, das die Security Fabric vom Root an die anderen Geräte verteilt",
                  ],
                  [
                    "Verwendet",
                    "so oft steht das Objekt direkt in Policies und Gruppen; unter „Verwendet in“ stehen auch Policies, die es über eine Gruppe nutzen",
                  ],
                ],
              },
              {
                kind: "text",
                text: "Die Suche nach einer IP findet auch Netze, Bereiche und Gruppen, in denen sie liegt; die nach einer Zahl Dienste und Dienstgruppen mit diesem Port.",
              },
            ],
            links: [{ to: "/monitoring/fortigate/objekte", label: "Zu Adressen & Dienste" }],
          },
          {
            id: "fortigate-unbenutzt",
            title: "Fabric-Sync und unbenutzte Objekte",
            roles: [FORTIGATE],
            blocks: [
              {
                kind: "text",
                text: "Die Leiste „Objekt-Synchronisierung“ zeigt je Gerät, ob es Objekte an die Fabric verteilt (Quelle), sie übernimmt (Sync an) oder nur mit eigenen Objekten arbeitet (nur lokal), und wie viele Objekte synchronisiert, lokal oder abweichend sind.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "synchronisiert",
                    "Fabric-Objekt mit gleichem Inhalt auf allen Geräten, die den Sync übernehmen",
                  ],
                  [
                    "Sync abweichend",
                    "Fabric-Objekt mit anderem Inhalt oder fehlend auf einem Gerät mit Sync",
                  ],
                  ["lokal", "nur auf einem Gerät angelegt"],
                  [
                    "lokal, gleicher Name auf mehreren Geräten",
                    "auf mehreren Geräten einzeln angelegt; wird es auf mindestens zwei Geräten gebraucht, steht „Kandidat für Fabric-Sync“ daneben",
                  ],
                ],
              },
              {
                kind: "text",
                text: "„Unbenutzte Objekte“ listet, was nirgends gebraucht wird. Als genutzt zählt jeder Verweis: Firewall-, Local-in- und DoS-Policies, Gruppen, VIP-Gruppen, IP-Pools in Policies, statische Routen, Policy-Routen, SD-WAN-Regeln und VPN-Selektoren. Fabric-Objekte zählen erst, wenn sie auf keinem Gerät genutzt werden. Standardobjekte von FortiOS (z. B. „all“ oder die mitgelieferten Dienste) sind ausgeblendet, bis du sie einschaltest. Unter „Sortieren“ ordnest du nach Name, Art, Wert, Geräten oder „Unbenutzt seit“.",
              },
              {
                kind: "list",
                items: [
                  "„Nur in deaktivierten Policies zählt als unbenutzt“ und „Nur in unbenutzten Gruppen zählt als unbenutzt“ sind vorab an; schaltest du sie aus, zählen auch diese Verweise als Verwendung.",
                  "„Unbenutzt seit mindestens“ filtert nach dem Datum, seit dem die Werkbank das Objekt als unbenutzt sieht. Das Datum gibt es erst ab Einbau dieser Funktion, nicht rückwirkend, und es bleibt, solange das Objekt besteht und unbenutzt ist.",
                  "Hake Objekte an und wähle „Auswahl als Aufräumliste“: Du bekommst eine Excel-Liste zum Abarbeiten auf den Geräten. Die Werkbank löscht nichts.",
                ],
              },
            ],
            links: [
              { to: "/monitoring/fortigate/unbenutzt", label: "Zu den unbenutzten Objekten" },
            ],
          },
          {
            id: "fortigate-befunde",
            title: "Befunde und Ausnahmen",
            roles: [FORTIGATE],
            blocks: [
              {
                kind: "text",
                text: "„Befunde“ zeigt, was die Prüfregeln in den Policies und Objekten aller Geräte finden. Geprüft werden nur eingeschaltete Policies, die etwas erlauben; „all“ in einer Policy, die etwas verbietet, ist kein Befund. Als Internet-Seite zählen Interfaces mit der Rolle „WAN“ und Zonen mit einem solchen Interface. Ein Klick in eine Zeile zeigt den Befund rechts, am Handy darunter. Mit dem Kreuz („Detail schließen“) oder der Esc-Taste schließt du die Angaben wieder, die Tabelle nutzt dann die ganze Breite. Die Liste sortierst du nach Stufe, Befund, Gerät, Gegenstand oder Seit und gruppierst sie nach Gerät, Befund oder Stufe; am PC sortiert auch ein Klick auf die Spaltenüberschrift.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Hoch",
                    "alles erlaubt (Quelle, Ziel und Dienst offen); aus dem Internet mit Quelle „all“ nach innen; erlaubt ohne Protokoll in einer schützenswerten Zone",
                  ],
                  [
                    "Mittel",
                    "Dienst „ALL“; Ziel „all“, obwohl es nicht nur ins Internet geht; verdeckte Policy, die nie greift; gleicher Objektname mit anderem Inhalt; abweichendes Fabric-Objekt",
                  ],
                  [
                    "Hinweis",
                    "keine Treffer im eingestellten Zeitraum; unbenutzte Objekte; ins Internet ohne Sicherheitsprofile",
                  ],
                ],
              },
              {
                kind: "list",
                items: [
                  "„Keine Treffer“ beruht auf den Zählern der FortiGate. Ein Neustart oder Update setzt sie zurück; prüfe also, bevor du eine Policy entfernst.",
                  "Eine verdeckte Policy steht unter einer anderen, die alle ihre Verbindungen schon abdeckt. Gruppen und Netze werden dabei aufgelöst; Policies mit Benutzern, Internet-Diensten oder Negation vergleicht die Werkbank nicht.",
                  "Ein Klick auf einen Befund öffnet ein Blatt von rechts mit dem, was gefunden wurde, Gerät, Regel und einem Verweis auf die Policy oder das Objekt. Mit ↑↓ blätterst du, Esc oder Zurück im Browser schließt das Blatt.",
                  "Mit dem Recht „FortiGate: Bearbeiten“ lässt du einen Befund unter „Bewusst so lassen“ als Ausnahme stehen: Grund angeben, Frist wählen (6 Monate, 12 Monate oder unbegrenzt). Danach springt das Blatt zum nächsten Befund. Die Ausnahme fällt weg, wenn die Frist abläuft oder sich die Policy oder das Objekt ändert. Unter „Bewusst so gelassene zeigen“ findest du sie wieder und kannst sie mit „Wieder öffnen“ aufheben. Alles steht im Audit.",
                  "Neue Befunde der Stufe hoch oder mittel meldet die Glocke allen mit dem Recht „FortiGate“.",
                ],
              },
            ],
            links: [{ to: "/monitoring/fortigate/befunde", label: "Zu den Befunden" }],
          },
          {
            id: "fortigate-regelwerk",
            title: "Regelwerk und offene Punkte",
            roles: [FORTIGATE],
            blocks: [
              {
                kind: "text",
                text: "„Regelwerk“ prüft nach jedem Abruf, ob die Policies euren eigenen Vorgaben entsprechen: Gruppe und Reihenfolge, Name, Beschreibung, Zonen, Protokoll, Sicherheitsprofile, Befristung und Review. „Befunde“ zeigt dagegen Sicherheitslücken, die überall gelten. Die Werkbank ändert nichts an den Firewalls.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Jetzt zu erledigen",
                    "Die Policy ist neu oder geändert und hält eine Vorgabe nicht ein, oder ihr Review ist fällig.",
                  ],
                  [
                    "Altbestand",
                    "Die Policy ist seit dem Start der Prüfung unverändert. Du räumst sie nach und nach auf; die Glocke meldet sie nicht.",
                  ],
                  ["Bewusst so gelassen", "Die Abweichung ist gewollt, mit Grund und Frist."],
                ],
              },
              {
                kind: "list",
                items: [
                  "Die Übersicht zeigt je Gerät, wie viele Policies passen, und je Vorgabe, wie viele nicht. Jede Zahl führt in die Liste.",
                  "„Offene Punkte“ hat eine Zeile je Policy, auch wenn mehrere Vorgaben verletzt sind. Die Liste filterst du nach Gerät, Vorgabe und Zuständigkeit, sortierst und gruppierst sie, und du kannst sie als Excel-Datei laden.",
                  "Ein Klick auf eine Zeile öffnet ein Fenster mit Ist und Soll. Wo es geht, stehen dort Befehle zum Kopieren. Prüfe sie, bevor du sie am Gerät einfügst; was die Werkbank nicht sicher weiß, steht als „<ergänzen>“ darin.",
                  "Mit dem Recht „FortiGate: Bearbeiten“ legst du unter „Am Gerät beheben“ fest, wer sich bis wann kümmert. Die Person sieht den Eintrag in ihren Aufgaben.",
                  "Unter „Bewusst so lassen“ nennst du einen Grund und wählst 6 Monate, 12 Monate oder unbegrenzt. Ändert sich die Policy oder läuft die Frist ab, ist sie wieder offen. Mit „Wieder öffnen“ hebst du das selbst auf.",
                  "Mehrere Policies änderst du auf einmal: Zeilen ankreuzen und „Bearbeiten“ wählen.",
                  "Ist die Policy am Gerät in Ordnung gebracht, verschwindet der Eintrag nach dem nächsten Abruf von selbst.",
                  "Ausgeschaltete Policies werden nicht geprüft, erst wieder nach dem Einschalten.",
                ],
              },
            ],
            links: [
              { to: "/monitoring/fortigate/regelwerk", label: "Zum Regelwerk" },
              { to: "/monitoring/fortigate/regelwerk/punkte", label: "Zu den offenen Punkten" },
            ],
          },
          {
            id: "fortigate-pfad",
            title: "Pfad-Analyse und Internet-Ausgang",
            roles: [FORTIGATE],
            blocks: [
              {
                kind: "text",
                text: "Die Pfad-Analyse zeigt, welche Firewalls eine Verbindung passiert und welche Policy jeweils zuerst greift. Sie rechnet mit dem letzten Abruf und erzeugt keinen Datenverkehr.",
              },
              {
                kind: "steps",
                items: [
                  "Gib Quelle und Ziel als IP-Adresse an, wähle das Protokoll und bei TCP oder UDP den Port.",
                  "Lass das Startgerät auf „automatisch“: Die Werkbank nimmt das Gerät mit dem Netz der Quelle. Kommt die Verbindung von außen, wähle das Gerät, an dem sie ankommt.",
                  "Wähle „Pfad berechnen“. Je Gerät siehst du Eingang, Route, die greifende Policy mit Begründung, NAT, Profile und Befunde.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Je Gerät gilt: zuerst eine passende VIP (Ziel-NAT), dann die Route (Policy-Routen, dann die Routingtabelle des Geräts mit längstem Präfix), dann die erste passende Policy in der Reihenfolge des Geräts.",
                  "Das nächste Gerät ist das, dem die Gateway-Adresse gehört, oder bei IPsec das Gerät am anderen Ende des Tunnels.",
                  "„Mit Policy-Lookup gegenprüfen“ fragt jedes Gerät auf dem Weg live, welche Policy es nehmen würde. Weicht das ab, steht es am Gerät.",
                  "Bei Eingang und Ausgang steht, warum die Werkbank dieses Interface annimmt, zum Beispiel „verbundenes Netz“ oder „Route 0.0.0.0/0 über wan1 aus der Routingtabelle“.",
                  "Findet die Analyse keine passende Policy, steht unter „Warum keine“ jede Policy des Geräts mit dem, was nicht passt: Eingang oder Ausgang, Quelle, Ziel oder Dienst. Die mit den wenigsten Abweichungen stehen oben. Adressen ohne feste IP (FQDN, Land, dynamisch) sind als „nicht auswertbar“ markiert.",
                  "Unter „Erwartete Policy“ gibst du die ID der Policy an, die greifen sollte. Die Analyse sagt dann je Firewall, ob sie passt, woran es hängt oder welche Policy davor zuerst greift.",
                  "Nennt die Route ein anderes Interface als das, über das die Verbindung wirklich geht (z. B. bei SD-WAN), setze „Ausgang am Startgerät“ von Hand.",
                  "Nicht ausgewertet werden Internet-Dienste, Regeln nach Benutzer oder Gruppe, Zeitpläne und die SD-WAN-Auswahl nach Leitungsqualität.",
                  "„Internet & Topologie“ zeigt oben vier Zahlen: Netze mit und ohne Internet, Geräte und Verbindungen. Darunter steht die Skizze, wie die Geräte verbunden sind (gemeinsame Netze, Gateways, IPsec-Tunnel; gestrichelt ist IPsec), daneben dieselben Verbindungen als Liste. Mehrere Verbindungen zwischen zwei Geräten stehen zusammen auf einem Schild. Ganz unten prüft die Werkbank für jedes interne Netz eine Verbindung ins Internet und zeigt Ausgang, Policies, NAT und Profile, nach Gerät gruppiert. Mit „Zeigen“ siehst du nur Netze mit oder ohne Internet; ein Klick auf ein Gerät in der Skizze oder die Auswahl „Gerät“ zeigt nur dessen Netze.",
                ],
              },
            ],
            links: [
              { to: "/monitoring/fortigate/pfad", label: "Zur Pfad-Analyse" },
              { to: "/monitoring/fortigate/internet", label: "Zu Internet & Topologie" },
            ],
          },
          {
            id: "fortigate-aenderungen",
            title: "Änderungen und Vergleich",
            roles: [FORTIGATE],
            blocks: [
              {
                kind: "text",
                text: "„Änderungen“ listet je Abruf mit neuem Konfigurationsstand, was neu, entfernt oder geändert ist, mit den Feldern vorher und nachher. Bei Policies zählt auch eine neue Position, denn sie ändert, welche Policy zuerst greift.",
              },
              {
                kind: "list",
                items: [
                  "Ist der FortiAnalyzer eingerichtet, steht an jeder Änderung, wer sie gemacht hat und wie (Oberfläche oder Kommandozeile).",
                  "Unter „Zwei Abrufe vergleichen“ wählst du ein Gerät und zwei gespeicherte Stände und siehst alle Unterschiede dazwischen.",
                  "Ältere Stände löscht die Werkbank nach der eingestellten Aufbewahrung.",
                  "Geänderte Konfigurationen meldet die Glocke allen mit dem Recht „FortiGate“.",
                ],
              },
            ],
            links: [{ to: "/monitoring/fortigate/aenderungen", label: "Zu den Änderungen" }],
          },
          {
            id: "fortigate-einrichten",
            title: "FortiGate einrichten",
            roles: [ADMIN],
            blocks: [
              {
                kind: "steps",
                items: [
                  "Lege auf jeder FortiGate einen REST-API-Benutzer mit einem Nur-Lese-Profil an. Für die Access Points braucht es auch das Leserecht für „WiFi & Switch“. Trag unter Trusted Hosts die Adresse des Servers der Werkbank ein und erzeuge ein API-Token.",
                  "Öffne Verwaltung › FortiGate und wähle „Gerät hinzufügen“. Trag Name, die https-Adresse der Verwaltung (bei HA die Adresse des Clusters) und das Token ein.",
                  "Wähle „Verbindung prüfen“. Stammt das Zertifikat aus einer eigenen Zertifizierungsstelle, füge deren CA-Zertifikat unten im PEM-Format ein. Nutzt das Gerät sein eigenes (selbst signiertes) Zertifikat, wähle stattdessen „Zertifikat prüfen“ (siehe unten).",
                  "Leg Abrufabstand und Aufbewahrung fest und speichere. Den Bereich sieht nur, wem du unter Berechtigungen „FortiGate: Lesen“ oder „Bearbeiten“ gibst, auch in der Admin-Gruppe.",
                ],
              },
              {
                kind: "text",
                text: "„Zertifikat prüfen“ zeigt das Zertifikat, das das Gerät gerade vorlegt, mit seinem Fingerabdruck (SHA-256). Vergleiche ihn mit dem auf der FortiGate unter System › Zertifikate und bestätige ihn. Danach vertraut die Werkbank bei diesem Gerät nur noch genau diesem Zertifikat, auch wenn es selbst signiert ist oder der Name nicht zur Adresse passt. Ein Zertifikat einfach zu ignorieren geht bewusst nicht: Sonst könnte jemand dazwischen das Token mitlesen.",
              },
              {
                kind: "list",
                items: [
                  "Zeigt das Gerät später ein anderes Zertifikat, zum Beispiel nach einer Erneuerung, schlägt der Abruf fehl. Prüfe dann den neuen Fingerabdruck und bestätige ihn erneut.",
                  "Ein abgelaufenes Zertifikat lässt sich nicht bestätigen.",
                  "Änderst du die Adresse eines Geräts, fällt die Bestätigung weg.",
                  "„Bestätigung aufheben“ schaltet zurück auf die übliche Prüfung. Jede Bestätigung steht im Audit.",
                  "Beim FortiAnalyzer geht es genauso: Unter „FortiAnalyzer“ steht „Zertifikat prüfen“, sobald eine Adresse gespeichert ist. Geprüft wird die gespeicherte Adresse; änderst du sie, fällt die Bestätigung weg.",
                  "Für den FortiAnalyzer brauchst du einen REST-API-Admin mit „JSON API Access: Read-Write“, weil die Werkbank für die Suche in den Logs eine Suchaufgabe anlegt. Gib ihm ein eigenes Profil mit „Log View/FortiView: Read-Write“ (zum Anlegen der Suche) und „Device Manager: Read-Only“ (für die Geräteliste), alles andere auf „None“, damit der Schlüssel sonst nichts ändern kann. Ist der FortiAnalyzer langsam, wartet der Abruf im Hintergrund bis zu 4 Minuten auf das Ergebnis; die Prüfung wartet kürzer und meldet dann nur, dass die Suche läuft. Nach Änderungen an den Rechten erzeugst du den Schlüssel neu und trägst ihn ein. „FortiAnalyzer prüfen“ zeigt Schritt für Schritt, ob Anmelden, Geräte lesen und die Log-Suche klappen. Die Werkbank findet die FortiGate im FortiAnalyzer selbst über ihre Seriennummer, bei HA über die eines Mitglieds; passt keine, nimmt sie den Hostnamen. Klappt beides nicht, liest du unter „Geräte im FortiAnalyzer“ die Geräte der ADOM und ordnest das passende zu. Die Tabelle zeigt nach dem Lesen auch, welches Gerät die Seriennummer findet. Meldet der FortiAnalyzer, das Gerät sei nicht in der ADOM, stimmt entweder die ADOM nicht oder die Zuordnung fehlt.",
                ],
              },
              {
                kind: "text",
                text: "Die Aufbewahrung gilt für Abrufe und Konfigurationsstände (1 bis 36 Monate, Vorgabe 3). Verkürzt du sie, fragt die Werkbank vorher nach und nennt, wie viel wegfällt; gelöscht wird beim nächsten Abruf. Der jüngste Stand je Gerät bleibt immer. Mit dem FortiAnalyzer (Adresse, ADOM, API-Schlüssel eines Benutzers mit Leserecht auf die Logs) zeigt „Änderungen“, wer etwas geändert hat; „FortiAnalyzer prüfen“ testet den Zugang. Lässt sich ein Gerät dreimal hintereinander nicht abrufen, meldet die Glocke das den Admins.",
              },
              {
                kind: "text",
                text: "Unter „Prüfregeln“ schaltest du einzelne Regeln ab, trägst schützenswerte Zonen ein (Namen von Interfaces oder Zonen, auf allen Geräten gleich) und legst den Zeitraum für „keine Treffer“ und „unbenutzt“ fest (Vorgabe 90 Tage). Jede Änderung steht im Audit.",
              },
            ],
            links: [{ to: "/verwaltung/fortigate", label: "Zur Verwaltung › FortiGate" }],
          },
          {
            id: "fortigate-regelwerk-pflegen",
            title: "FortiGate-Regelwerk pflegen",
            roles: [ADMIN],
            blocks: [
              {
                kind: "steps",
                items: [
                  "Öffne Verwaltung › FortiGate-Regelwerk. Hast du die Vorgaben als Datei, lies sie oben ein; sie füllt alle Felder der Seite. Sonst trägst du unten eine Vorlage mit ihren Gruppen ein.",
                  "Ordne jedem Gerät eine Vorlage zu. Geräte ohne Vorlage werden nicht geprüft.",
                  "Trag Kürzel, Zusätze, den Beginn der Objektnamen und die Pflichtfelder im Kommentar ein. Leere Felder prüft die Werkbank nicht.",
                  "Wähle „Vorgaben speichern“. Die Werkbank nennt vorher, wie viele Policies danach offene Punkte haben.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Die Gruppen heißen genau wie die Sequence Groups in FortiOS und stehen in derselben Reihenfolge wie am Gerät.",
                  "Je Gruppe legst du fest: Regelart, verlangte Profile, ob „all“, Loopback und NAT erlaubt sind und ob dort die Abschlussregel steht. Fehlt ein verlangtes Profil, reicht ein Grund im dafür genannten Feld des Kommentars.",
                  "Unter „Verbotene Wege“ steht je Zeile Zone > Zone, zum Beispiel GAST > SERVER.",
                  "Jede Vorgabe lässt sich abschalten. Abgeschaltete zählen nirgends mehr.",
                  "Ein erstmals zugeordnetes Gerät startet komplett als Altbestand. Nimmst du die Vorlage weg und ordnest sie später wieder zu, sind Zuständigkeiten und Ausnahmen noch da. Mit „Altbestand getrennt führen“ aus zählt jede Abweichung sofort als „Jetzt zu erledigen“.",
                  "„Gespeicherte Vorgaben als Datei sichern“ lädt den gespeicherten Stand. Die Datei enthält Namen eurer Gruppen und Zonen, bewahre sie entsprechend auf.",
                ],
              },
            ],
            links: [
              {
                to: "/verwaltung/fortigate-regelwerk",
                label: "Zur Verwaltung › FortiGate-Regelwerk",
              },
            ],
          },
        ],
      },
      {
        title: "NetBird",
        roles: [NETBIRD, ADMIN],
        topics: [
          {
            id: "netbird-uebersicht",
            title: "Übersicht und Hinweise",
            roles: [NETBIRD],
            blocks: [
              {
                kind: "text",
                text: "Die Werkbank liest NetBird alle fünf Minuten und ändert dort nichts. Die Übersicht zeigt, wie viele Geräte (Peers) verbunden sind, offene Hinweise, Client-Versionen, Betriebssysteme und den Verlauf der verbundenen Peers über 14, 30 oder 90 Tage.",
              },
              {
                kind: "terms",
                items: [
                  ["Kritisch", "etwas funktioniert nicht oder ist gefährlich offen"],
                  [
                    "Warnung",
                    "z. B. Anmeldung eines Geräts läuft in 7 Tagen ab, Client zwei oder mehr Releases zurück, Gerät wartet auf Freigabe (nur wenn NetBird die Freigabe liefert)",
                  ],
                  [
                    "Info",
                    "z. B. Gerät seit über 90 Tagen nicht gesehen, leere Gruppe in einer Richtlinie",
                  ],
                ],
              },
              {
                kind: "text",
                text: "Neue Hinweise meldet die Glocke. Ein Hinweis verschwindet von selbst, sobald er nicht mehr zutrifft; seine Meldung in der Glocke gilt dann als gelesen. Darunter stehen die letzten fünf Ereignisse aus NetBird. „Bericht drucken“ öffnet die Druckansicht des Browsers.",
              },
            ],
            links: [{ to: "/monitoring/netbird", label: "Zur Übersicht" }],
          },
          {
            id: "netbird-peers",
            title: "Peers",
            roles: [NETBIRD],
            blocks: [
              {
                kind: "text",
                text: "„Peers“ listet alle Geräte mit Person, Status, NetBird-IP, System und Version. Filtere nach Status, Gruppe, Betriebssystem oder nur Geräten mit Hinweis; die Suche findet Name, Person und IP. Ein Klick in eine Zeile zeigt alle Angaben rechts, zuerst, was das Gerät erreicht. Mit „Vorige“ und „Nächste“ blätterst du durch die Liste. Mit dem Kreuz oder der Esc-Taste schließt du die Angaben wieder. Neben dem Filter sortierst du nach Name, Person, Status, IP, System oder „Zuletzt gesehen“ und gruppierst nach Status, Betriebssystem oder Person.",
              },
              {
                kind: "list",
                items: [
                  "Rechts siehst du alle Angaben zum gewählten Peer: DNS-Name, Anmeldung bis, Land der Verbindung, ob er ein Routing-Peer ist, Gruppen und an welchen der letzten 7 Tage er verbunden war.",
                  "Mit Zugriff auf den IT-Bestand steht dort ein Gerät mit gleichem Hostnamen. Das ist nur ein Hinweis, keine feste Zuordnung.",
                  "„In NetBird öffnen“ führt zum Gerät in NetBird.",
                  "Die Liste ist personenbezogen. Sie sieht nur, wer unter Berechtigungen „NetBird: Nutzen“ hat; den Excel-Export gibt es nur für Mitglieder der Admin-Gruppe, die in NetBird alle Peers sehen.",
                ],
              },
            ],
            links: [{ to: "/monitoring/netbird/peers", label: "Zu den Peers" }],
          },
          {
            id: "netbird-netze",
            title: "Netze & Dienste",
            roles: [NETBIRD],
            blocks: [
              {
                kind: "text",
                text: "Oben stehen die Server-Komponenten: Management (Antwort der API), Signal und Relay (TCP-Verbindung zu den Adressen aus der Verwaltung) und der Reverse Proxy mit der Zahl seiner Dienste.",
              },
              {
                kind: "list",
                items: [
                  "„Netze“ zeigt je Netz den Bereich, die Routing-Peers mit Status und den Ausfallweg („x von y“ verbunden). Ohne Ping heißt „erreichbar“: Mindestens ein Routing-Peer ist verbunden. Mit eingeschaltetem Ping muss zusätzlich das Testziel (erste einzelne Adresse im Netz) antworten.",
                  "Ist kein Routing-Peer eines Netzes verbunden, gibt es einen kritischen Hinweis; ist es nur einer, eine Warnung („ohne Ausfallweg“).",
                  "„Dienste am Reverse Proxy“ ruft jeden öffentlichen Dienst alle fünf Minuten per HTTPS ab: Antwort, Antwortzeit, Verfügbarkeit über 30 Tage, Ablauf des Zertifikats und Art des Zugriffs (SSO, Passwort, PIN, öffentlich). Weiterleitungen zur Anmeldung zählen als Antwort.",
                  "Antwortet ein Dienst mit einem Fehler ab 500 oder gar nicht, gibt es einen kritischen Hinweis; läuft ein Zertifikat in 30 Tagen ab, eine Warnung. Dienste „nur NetBird“ prüft die Werkbank nicht.",
                  "Die Kachel „CrowdSec“ zeigt die aktiven Sperren der Local API und wie viele davon eigene sind (selbst erkannt oder von Hand gesetzt, nicht aus Listen der Community), dazu die abgewiesenen Anfragen der letzten 24 Stunden.",
                  "Je Dienst siehst du den Modus von CrowdSec (aus, beobachten, sperren) und wie viele Anfragen in 24 Stunden abgewiesen wurden; im Modus „beobachten“ steht dabei, wie viele es gewesen wären. Die Zahlen kommen aus dem Zugriffsprotokoll von NetBird, ohne Adressen oder Personen.",
                  "Ist ein öffentlicher Dienst ohne CrowdSec, obwohl der Reverse Proxy es kann, gibt es eine Warnung, außer der Dienst steht in der Verwaltung unter „Bewusst ohne CrowdSec“.",
                ],
              },
            ],
            links: [{ to: "/monitoring/netbird/netze", label: "Zu Netze & Dienste" }],
          },
          {
            id: "netbird-richtlinien",
            title: "Richtlinien & Ereignisse",
            roles: [NETBIRD],
            blocks: [
              {
                kind: "text",
                text: "Die Seite prüft die Richtlinien von NetBird, zeigt die Setup-Keys mit Ablauf und das Ereignisprotokoll der letzten 90 Tage.",
              },
              {
                kind: "list",
                items: [
                  "Kritisch: eine Richtlinie mit Quelle und Ziel „All“ auf allen Ports. Damit erreicht jedes Gerät jedes andere.",
                  "Warnung: Zugriff auf eine Server-Gruppe ohne Posture Check (nur wenn ein Admin die Server-Gruppen eingetragen hat) und TCP oder UDP mit allen Ports.",
                  "Info: eine leere Gruppe in einer Richtlinie, eine Richtlinie, die seit über 90 Tagen ausgeschaltet ist, und Gruppen aus Entra (SCIM), die in keiner Richtlinie stehen.",
                  "Setup-Keys: Oben stehen nur die gültigen, der nächste Ablauf zuerst. Abgelaufene, widerrufene und aufgebrauchte stehen darunter getrennt, zugeklappt, mit ihrer Zahl. Läuft ein Schlüssel in 30 Tagen ab, gibt es eine Warnung, in 7 Tagen noch einmal. Den Schlüssel selbst speichert die Werkbank nie.",
                  "Richtlinien: „Gruppiert“ ordnet sie nach dem Anfang des Namens, der Ziel-Gruppe, der Quell-Gruppe oder dem Status; jede Gruppe zeigt ihre Zahl und wie viele ohne Posture Check sind und lässt sich zuklappen. Eine Richtlinie mit mehreren Gruppen steht in jeder davon. „Gesamte Liste“ zeigt alle untereinander, sortiert nach Name, letzter Änderung, Status, Ziel oder Zahl der Quell-Gruppen. Die Suche findet Name, Gruppen, Ports und Posture Checks.",
                  "„Geändert“ kommt aus dem Ereignisprotokoll oder aus dem eigenen Abgleich der Werkbank.",
                  "Im Ereignisprotokoll filterst du nach Art (Peers, Richtlinien, Gruppen, Setup-Keys, Benutzer und mehr) und Zeitraum (7, 30 oder 90 Tage). „System“ heißt: NetBird nennt keine Person, z. B. bei Änderungen über Entra.",
                ],
              },
              {
                kind: "text",
                text: "Auf der Übersicht stehen die letzten fünf Ereignisse. Im Detail eines Peers siehst du unter „Erreichbare Ziele“, was das Gerät laut den Richtlinien erreichen darf.",
              },
            ],
            links: [
              { to: "/monitoring/netbird/richtlinien", label: "Zu Richtlinien & Ereignisse" },
            ],
          },
          {
            id: "netbird-gruppen",
            title: "Gruppen & Policies",
            roles: [NETBIRD],
            blocks: [
              {
                kind: "text",
                text: "Die Werkbank vergleicht bei jedem Abruf die überwachten Gruppen und Policies mit dem Stand davor. Überwacht werden die Gruppen der NetBird-Bereiche (einzeln gewählt oder über Präfixe), jede Policy, deren Name mit einem Policy-Präfix eines Bereichs beginnt, und jede Policy, die eine überwachte Gruppe nutzt. Oben auf der Seite zeigt „Überwacht“ je Art eine Kachel mit der Zahl, den Präfixen und unter „Namen zeigen“ die überwachten Namen.",
              },
              {
                kind: "list",
                items: [
                  "Erkannt werden: angelegt, geändert (Quelle, Ziel, Protokoll und Ports, Posture Checks, Richtung), gelöscht, aktiviert oder deaktiviert, umbenannt und Mitglieder hinzu oder weg.",
                  "„Ausgelöst von“ kommt aus dem Ereignisprotokoll: ein Ereignis zur Gruppe oder Policy, bei neuen Geräten in der Gruppe auch „Peer hinzugefügt“ (das Gerät hat die Gruppe über die Auto-Gruppen seines Benutzers oder Setup-Keys bekommen). Ohne Namen im Ereignis steht dort der Setup-Key oder „API-Token / Dienstkonto“. Ohne passendes Ereignis steht dort „Entra (SCIM)“ bei Gruppen aus Entra, sonst „unbekannt (per Abgleich erkannt)“, bei neuen Geräten mit dem Hinweis, wem das Gerät gehört.",
                  "„Ereignisse im Zeitraum“ im Blatt zeigt alles, was NetBird zwischen dem letzten Abruf und der Änderung zu der Gruppe oder Policy und den betroffenen Geräten protokolliert hat.",
                  "„fremde Gruppe“ (kritisch): Eine überwachte Policy nutzt jetzt eine Gruppe außerhalb der Bereiche oder „All“. „von Hand“: Eine überwachte Gruppe kommt nicht über SCIM.",
                  "Status: offen (gemeldet, noch nicht bestätigt), bestätigt, automatisch (nur protokolliert, nicht gemeldet).",
                  "Die Liste ist nach Tagen gruppiert. Filter: Status, Objekt, Art, ausgelöst von, Zeitraum und Suche. Ein Klick auf eine Zeile öffnet ein Blatt von rechts mit Vorher und Nachher, wer und wie es erkannt wurde und wem es gemeldet wurde. Mit ↑↓ blätterst du, nach dem Bestätigen springt das Blatt zur nächsten Änderung; Esc oder Zurück im Browser schließt es.",
                ],
              },
              {
                kind: "text",
                text: "Bestätigen kann nur, wer im Bereich der Änderung „Bestätigen“ hat (ohne Bereiche: die Stufe „Verwalten“), auch eigene Änderungen. Du kannst einen Kommentar dazuschreiben oder mit „Alle offenen bestätigen“ alle auf einmal bestätigen. Person, Zeitpunkt und Kommentar lassen sich danach nicht mehr ändern. Offene Änderungen bleiben als Hinweis auf der Übersicht und in der Glocke, bis sie bestätigt sind.",
              },
            ],
            links: [{ to: "/monitoring/netbird/gruppen", label: "Zu Gruppen & Policies" }],
          },
          {
            id: "netbird-bereiche",
            title: "NetBird-Bereiche",
            roles: [NETBIRD, NETBIRD_ADMIN],
            blocks: [
              {
                kind: "text",
                text: "NetBird-Bereiche teilen NetBird auf, damit jede Abteilung ihre eigenen Geräte sieht. Ein Bereich fasst Gruppen aus NetBird zusammen. Ein Peer gehört zu jedem Bereich, in dem eine seiner Gruppen liegt; die Gruppe „All“ zählt dafür nicht.",
              },
              {
                kind: "list",
                items: [
                  "Übersicht, Peers, Netze & Dienste, Richtlinien und Gruppen & Policies zeigen nur, was zu deinen Bereichen gehört. Oben wählst du „Alle meine Bereiche“ oder einen davon.",
                  "Zu einem Bereich gehören auch die Netze, deren Routing-Peer im Bereich liegt, die Dienste mit einem Ziel im Bereich und die Richtlinien, deren Quelle oder Ziel eine Gruppe des Bereichs ist. Bei solchen Richtlinien siehst du den Namen der Gruppe auf der anderen Seite.",
                  "„Lesen“ zeigt alles im Bereich. „Bestätigen“ erlaubt zusätzlich, Änderungen an Gruppen und Policies des Bereichs zu bestätigen; nur du bekommst dann die Meldungen dazu.",
                  "Mit „Andere Bereiche einsehen“ stehen in der Auswahl auch die Bereiche der anderen Teams, nur lesend. Peers siehst du dort nur mit Namen, ohne Person und Verlauf.",
                  "Server-Komponenten, Setup-Keys, der Verlauf der verbundenen Peers und „Jetzt abrufen“ gehören keinem Bereich. Sie sieht nur, wer in NetBird alles sieht: mit der Stufe „Verwalten“ oder mit einer Freigabe für „Alle Gruppen“, und solange es keine Bereiche gibt, alle mit „Nutzen“. „Jetzt abrufen“ braucht dazu die Admin-Gruppe.",
                ],
              },
              {
                kind: "steps",
                items: [
                  "Bereiche pflegt die Stufe „Verwalten“ unter NetBird › Bereiche.",
                  "Lege einen Bereich an, gib ihm einen Namen und wähle die Gruppen oder „Alle Gruppen“. Statt einzelner Gruppen kannst du auch Präfixe eintragen, mehrere und gemischt mit einzelnen Gruppen: Dann gehören alle Gruppen dazu, deren Name so beginnt, auch künftige. Groß- und Kleinschreibung zählt nicht; unter dem Feld siehst du, welche Gruppen das Präfix heute trifft. Unter „Policies“ trägst du genauso Präfixe für die Namen von Policies ein: Diese Policies gehören zum Bereich und werden überwacht, auch wenn sie keine Gruppe des Bereichs nutzen.",
                  "Füge Freigaben für Profile oder Personen hinzu, jeweils „Lesen“ oder „Bestätigen“ und auf Wunsch „Andere Bereiche einsehen“.",
                ],
              },
              {
                kind: "text",
                text: "Hast du in einem Bereich „Bestätigen“, pflegst du seine Gruppen und Präfixe selbst: Oben auf den Seiten von NetBird steht unter der Auswahl „Bereich … pflegen“. Dort ergänzt oder entfernst du Gruppen, Präfixe für Gruppen und Präfixe für Policies und speicherst nach einer Rückfrage. Neu dazukommen darf nur, was zu keinem anderen Bereich gehört; sonst nennt die Werkbank den Grund. Gruppen anderer Bereiche stehen gar nicht erst zur Wahl. Name, Freigaben und Löschen bleiben bei der Stufe „Verwalten“, ebenso Bereiche mit „Alle Gruppen“.",
              },
              {
                kind: "hint",
                text: "Die Gruppen der Bereiche, einzeln gewählt oder über Präfixe, überwacht die Werkbank zugleich unter Gruppen & Policies auf Änderungen. „Alle Gruppen“ macht nichts zusätzlich überwacht. Gruppen ohne Bereich sieht nur, wer in NetBird „Verwalten“ hat; dort erscheint dazu eine Aufgabe. Die früheren Präfixe für Gruppen aus der Verwaltung stehen nach dem Update im Bereich „Überwachte Gruppen“, den nur die Stufe „Verwalten“ sieht, bis du ihn umbenennst, aufteilst oder Freigaben ergänzt.",
              },
            ],
            links: [{ to: "/monitoring/netbird/bereiche", label: "Zu den Bereichen" }],
          },
          {
            id: "netbird-einrichten",
            title: "NetBird einrichten",
            roles: [ADMIN],
            blocks: [
              {
                kind: "steps",
                items: [
                  "Lege in NetBird ein Dienstkonto mit Leserecht an und erzeuge dafür ein API-Token.",
                  "Öffne Verwaltung › NetBird, trag die Management-URL (nur https, ohne Pfad) und das Token ein und speichere.",
                  "Wähle „Verbindung prüfen“. Die Werkbank meldet, wie viele Peers und Gruppen sie lesen kann.",
                  "Trag für die Kacheln Signal und Relay deren Adressen als Host:Port ein (stehen nicht in der API). Den Ping in die Netze schaltest du nur ein, wenn der Server der Werkbank selbst ein NetBird-Peer ist.",
                  "Trag unter „Server-Gruppen“ die Gruppen ein, in denen Server stehen. Dann prüft die Werkbank, ob Richtlinien ohne Posture Check auf sie zugreifen.",
                  "Unter „Überwachung von Gruppen und Policies“ siehst du, was überwacht wird (Gruppen und Policies kommen aus NetBird › Bereiche), prüfst die Treffer mit „Vorschau der Treffer“ und legst fest, was die Glocke meldet, wie lange Änderungen aufbewahrt werden und wann an offene Änderungen erinnert wird. „Ablauf der Anmeldung von Peers melden“ ist zuerst aus: Der Hinweis steht dann nur bei den Peers und kommt nicht in die Glocke, per Mail oder Push. Wer bestätigen darf, legst du unter NetBird › Bereiche mit „Bestätigen“ fest.",
                  "Für die Kachel CrowdSec legst du einen eigenen Bouncer-Schlüssel an (z. B. „cscli bouncers add werkbank“) und trägst ihn mit der Adresse der Local API unter „CrowdSec“ ein. Dienste, die bewusst ohne CrowdSec laufen, trägst du unter „Bewusst ohne CrowdSec“ ein.",
                  "Gib unter Berechtigungen „NetBird: Nutzen“ an, wer den Bereich sehen soll. Die Admin-Gruppe bekommt das nicht automatisch, weil die Peer-Liste personenbezogen ist.",
                ],
              },
              {
                kind: "text",
                text: "„Jetzt abrufen“ und den Excel-Export gibt es nur für Mitglieder der Admin-Gruppe, die in NetBird alle Peers sehen. Lässt sich NetBird dreimal hintereinander nicht abrufen, meldet die Glocke das den Admins. Neue Hinweise meldet die Glocke allen, die den betroffenen Bereich sehen, solange es keine Bereiche gibt allen mit „NetBird: Nutzen“, den Ablauf der Anmeldung nur, wenn du ihn eingeschaltet hast; trifft ein Hinweis nicht mehr zu, gilt seine Meldung als gelesen.",
              },
            ],
            links: [{ to: "/verwaltung/netbird", label: "Zur Verwaltung › NetBird" }],
          },
        ],
      },
    ],
  },
  {
    id: "tickets",
    title: "Tickets",
    summary:
      "Anliegen aus den Bereichen, z. B. der IT: Liste, Ticketseite mit Verlauf, Status und Zuständigkeit, interne Notizen und die Einstellungen der Bereiche.",
    roles: [TICKETS_MEMBER, TICKETS_SETTINGS],
    parts: [
      {
        title: "Arbeiten mit Tickets",
        topics: [
          {
            id: "uebersicht",
            title: "Bereiche, Rollen und die Liste",
            roles: [TICKETS_MEMBER],
            blocks: [
              {
                kind: "text",
                text: "Jedes Ticket gehört zu einem Bereich, zum Beispiel einer Abteilung. Du siehst nur die Tickets der Bereiche, in denen du Mitglied bist. Ein Ticket aus einem anderen Bereich gibt es für dich nicht, auch nicht über seine Nummer.",
              },
              {
                kind: "text",
                text: "In jedem Bereich hast du eine von zwei Rollen: Mit „Bearbeiten“ legst du Tickets an, schreibst Antworten und interne Notizen, änderst den Status, weist freie Tickets dir oder einer anderen Person des Bereichs zu und übergibst deine eigenen. Die Bereichsverwaltung darf zusätzlich jedes Ticket zuweisen und die Einstellungen des Bereichs pflegen.",
              },
              {
                kind: "text",
                text: "Die „Übersicht“ zeigt oben Kennzahlen: offen, dir zugewiesen, neu und frei, wartet, Erinnerung und gelöst in den letzten 30 Tagen; mit Fristen auch überfällig und wie oft die Frist eingehalten wurde. Ein Klick auf eine Kennzahl öffnet die passende Liste. Darunter stehen deine Tickets, neue freie Tickets, der Eingang der letzten 30 Tage nach Weg, die offenen Tickets nach Kategorie und die gelösten Tickets der letzten 30 Tage nach Lösungsart. Mit mehreren Bereichen wählst du oben einen aus.",
              },
              {
                kind: "text",
                text: "„Alle Tickets“ zeigt zuerst die offenen Tickets, zuletzt geänderte oben. Über die Auswahl wechselst du zu „Mir zugewiesen“, „Nicht zugewiesen“, „Wartet“, „Gelöst und geschlossen“ oder „Alle“. Neben „Offen“, „Mir zugewiesen“ und „Nicht zugewiesen“ steht, wie viele Tickets es dort gerade gibt. Tickets, für die du zuständig bist, sind hervorgehoben: getönte Zeile, fetter Betreff und „Du“ bei der Zuständigkeit. Jeder Bereich hat eine Farbe; sie steht als Streifen am Anfang der Zeile und als Punkt neben dem Namen des Bereichs, oben in der Liste erklärt. Der Name steht immer dabei, die Farbe hilft nur beim schnellen Erkennen. Die Suche findet Nummer, Betreff und Melder. Neben der Suche wählst du unter „Sortieren“ nach Geändert, Eingetragen, Nummer, Betreff, Status, Priorität, Frist, Zuständig oder Melder und unter „Gruppieren“ nach Status, Priorität, Bereich, Zuständig oder Kategorie; der Gruppenkopf nennt die Zahl über alle Treffer, ein Klick klappt die Gruppe zu oder auf. Am PC sortiert auch ein Klick auf eine Spaltenüberschrift. Deine Wahl steht in der Adresse und bleibt an deinem Konto gemerkt; „Filter aufheben“ stellt die Vorgabe wieder her. Ein Ticket von Hand legst du unter „Neues Ticket“ an, zum Beispiel nach einem Anruf. Die Maske folgt dem Gespräch: Zuerst trägst du ein, wer sich meldet. Ab zwei Buchstaben erscheinen Vorschläge aus Entra in einem Fenster über der Maske, gesucht wird nach Name, Anmeldename und Mailadresse. Mit ↑↓ markierst du einen Vorschlag, Enter oder ein Klick übernimmt ihn, Esc schließt das Fenster. Wählst du einen, steht die Person als Karte mit Bild, Abteilung, Mailadresse und Telefon da, mit „Ändern“ wählst du neu. Du kannst Name und Mailadresse auch frei eintragen. Hat die Person schon offene Tickets in deinen Bereichen, zeigt ein Hinweis sie darunter, damit nichts doppelt angelegt wird. Danach kommen Betreff, Anliegen und auf Wunsch Anhänge, zum Beispiel ein Foto der Fehlermeldung. Am PC steht rechts daneben „Einordnen“: Bereich, Kategorie, Priorität, Eingangsweg (Anruf, persönlich oder von Hand) und wer zuständig ist (ich, niemand oder eine Person des Bereichs). Beteiligte in Kopie trägst du über „+ Beteiligte in Kopie“ ein. „Anlegen und nächstes“ legt das Ticket an und leert die Maske für den nächsten Anruf; Bereich und Eingangsweg bleiben stehen.",
              },
              {
                kind: "text",
                text: "Mehrere Tickets auf einmal: Hake sie an oder wähle „Angezeigte wählen“ und danach „Alle Treffer wählen“. Mit „Bearbeiten“ setzt du für alle denselben Status (In Arbeit, Wartet, Gelöst oder Geschlossen), dieselbe Zuständigkeit, Priorität oder Kategorie. Im selben Fenster siehst du vorher, was sich ändert und was nicht geht, zum Beispiel ein Ticket in einem Bereich, in dem du nur liest, oder das Ticket einer anderen Person, das nur die Bereichsverwaltung weitergeben darf. Die Melder bekommen dabei keine Mail. Die Bereichsverwaltung kann die Auswahl außerdem als Excel exportieren.",
              },
            ],
            links: [
              { to: "/tickets/uebersicht", label: "Zur Übersicht" },
              { to: "/tickets", label: "Zu allen Tickets" },
            ],
          },
          {
            id: "ticket",
            title: "Die Ticketseite",
            roles: [TICKETS_MEMBER],
            blocks: [
              {
                kind: "text",
                text: "Ein Ticket öffnet direkt bei der letzten Mitteilung im Verlauf. Oben stehen Nummer, Betreff, Status, Zuständigkeit und der Melder. Status und Zuständigkeit änderst du direkt in den Auswahlfeldern. Gespeichert wird erst mit „Bestätigen“; vorher zeigt die Seite, was sich ändert. „Verwerfen“ nimmt die Änderung zurück. Wechselst du zu einem anderen Ticket, verfällt eine nicht bestätigte Änderung.",
              },
              {
                kind: "text",
                text: "Ein freies Ticket nimmst du dir mit „Mir zuweisen“ oder weist es bei „Zuständig“ gleich einer anderen Person des Bereichs zu. Dein eigenes Ticket kannst du an eine andere Person des Bereichs übergeben und dabei eine Übergabenotiz schreiben. Andere Tickets übergibt nur die Bereichsverwaltung. Gelöste Tickets schließt die Werkbank nach 5 Tagen von selbst.",
              },
              {
                kind: "text",
                text: "Im Verlauf steht die ursprüngliche Meldung immer oben, darunter die letzten vier Einträge. Ältere Einträge klappst du mit „ältere Einträge anzeigen“ auf. Jeder Eintrag ist gekennzeichnet, zum Beispiel „Eingang vom Melder“, „Antwort an den Melder“ oder „Interne Notiz · nur für das Team“, und zeigt darunter, von wem an wen er ging, bei Antworten auch, wer in Kopie (CC) stand. Eingänge stehen links und weiß, Antworten rechts und blau, interne Notizen gelb. Eine Weiterleitung nach außen ist türkis mit gestricheltem Rand und heißt „Weitergeleitet nach außen · der Melder sieht das nicht“; der Empfänger ist mit „(extern)“ markiert. Änderungen an Status und Zuständigkeit stehen als kurze Zeile dazwischen.",
              },
              {
                kind: "text",
                text: "Eine interne Notiz sieht nur, wer im Bereich Mitglied ist. Der Melder sieht sie nicht und bekommt keine Mail. Rechts stehen Bereich, Priorität und Beteiligte; dort nimmst du Beteiligte heraus, neue kommen über „An“ und „Cc“ beim Antworten dazu. Über „Verschieben nach“ gibst du ein Ticket an einen anderen Bereich ab. Im Dialog kannst du eine Übergabenotiz schreiben; sie steht danach als interne Notiz im Ticket. Ist das Ticket im neuen Bereich niemandem zugewiesen, bekommen dort alle mit „Bearbeiten“ eine Benachrichtigung. Bist du dort nicht Mitglied, siehst du das Ticket danach nicht mehr.",
              },
              {
                kind: "text",
                text: "Unten auf der Seite wählst du „Antworten“ (an den Melder), „Antworten an alle“ (Melder und alle Beteiligten in Kopie) oder „Interne Notiz“. Wie im Mailprogramm stehen oben die Felder „An“ und „Cc“: Mit dem × nimmst du jemanden heraus, auch den Melder; beim Klick ins Feld schlägt die Werkbank die Beteiligten vor, ab zwei Buchstaben auch Personen aus Entra (mit Abteilung); eine andere Adresse tippst du einfach ein und bestätigst mit Enter. Neue Adressen werden Beteiligte des Tickets. Bei „An“ muss mindestens eine Adresse stehen. Mit „Status danach“ setzt du beim Senden gleich „Wartet auf Rückmeldung“ oder „Gelöst“. In der Mail steht dein Name über dem Text („… schreibt“) und im Kasten unter „Bearbeitet von“, damit der Melder weiß, wer ihm antwortet. Unter „Anhänge“ ziehst du Dateien hinein oder wählst sie aus; sie gehen mit der Antwort als Anhang raus oder hängen an der Notiz. Erlaubt sind dieselben Dateitypen und Größen wie beim Eingang des Bereichs. Ein Entwurf bleibt erhalten, wenn du das Feld einklappst. Automatische Mails wie die Eingangsbestätigung gehen nur an den Melder.",
              },
              {
                kind: "text",
                text: "Mit „Weiterleiten“ im Kopf schickst du die ursprüngliche Meldung weiter, mit „Weiterleiten“ an einer Nachricht genau diese, zum Beispiel an einen Dienstleister. Du trägst Empfänger und einen Text ein und wählst, ob die Anhänge mitgehen. Die Mail geht aus dem Postfach des Bereichs, der Melder bekommt davon nichts mit, und im Verlauf steht der Eintrag „Weitergeleitet nach außen“. Antwortet der Empfänger, landet das im Ticket als „Antwort von extern“; der Status ändert sich dadurch nicht. Antworten von Beteiligten heißen „Eingang von Beteiligten“.",
              },
              {
                kind: "text",
                text: "Bei Mails steht im Verlauf nur der neue Text. Zitate aus früheren Mails klappst du bei Bedarf auf. Bilder aus dem Zitat, etwa das Logo der Werkbank-Mails, übernimmt die Werkbank nicht als Anhang; sie stecken nur in der Original-Mail. Bilder, die in der Mail stehen, siehst du unter „Bilder in der Nachricht“; im Text steht an ihrer Stelle „Bild 1“, „Bild 2“ und so weiter, ein Klick darauf zeigt das Bild groß. Dort blätterst du mit den Pfeilen durch alle Bilder der Nachricht. Bei den Anhängen öffnet „Ansehen“ Bilder groß, PDF-Dateien in einem neuen Tab und Textdateien als Auszug; Office-Dateien und ZIP lädst du mit „Herunterladen“. Nicht erlaubte Anhänge entfernt die Werkbank und vermerkt das im Ticket. Die ganze Mail gibt es als „Original-Mail (.eml)“.",
              },
            ],
            links: [{ to: "/tickets", label: "Zu allen Tickets" }],
          },
          {
            id: "leiste",
            title: "Favoriten und geöffnete Tickets",
            roles: [TICKETS_MEMBER],
            blocks: [
              {
                kind: "text",
                text: "Unter „Neues Ticket“ stehen zwei Gruppen, die du auf- und zuklappen kannst. „Geöffnet“ zeigt die Tickets, die du zuletzt geöffnet hast, in der Reihenfolge, in der du sie zum ersten Mal geöffnet hast. Ein neues Ticket kommt unten dazu. Ist die Liste voll, fällt das älteste heraus.",
              },
              {
                kind: "text",
                text: "Mit dem Stern hältst du ein Ticket als Favorit fest; es steht dann oben unter „Favoriten“ und zählt nicht mit. Das X nimmt ein Ticket aus der Liste, „Liste leeren“ alle ohne Stern. Die Tickets selbst bleiben dabei unverändert.",
              },
              {
                kind: "text",
                text: "In der kompakten Ansicht zeigt ein Punkt den Status: blau für neu, orange für in Arbeit, ein Ring für wartet und grün für erledigt. Unter der Liste steht, welcher Punkt was bedeutet. Fährst du mit der Maus über ein Ticket, siehst du den Status ausgeschrieben.",
              },
              {
                kind: "text",
                text: "Die Liste gilt für dein Konto und ist auf jedem Gerät gleich, am Handy im Menü. Wie viele Tickets sie höchstens zeigt (5, 10, 15 oder 25) und ob sie kompakt oder normal aussieht, stellst du unter Konto › Tickets ein. Verlierst du die Rechte an einem Bereich, verschwinden dessen Tickets aus der Liste.",
              },
            ],
            links: [{ to: "/konto", label: "Zum Konto" }],
          },
          {
            id: "email",
            title: "E-Mail: Eingang und Mails an den Melder",
            blocks: [
              {
                kind: "text",
                text: "Jeder Bereich hat ein eigenes Postfach. Die Werkbank schaut alle 5 Minuten hinein. Eine neue Mail wird ein neues Ticket; eine Antwort auf ein Ticket landet im selben Ticket. Personen in Kopie werden Beteiligte. Erkannt werden Antworten an der Nummer im Betreff, zum Beispiel [#T-1042], und an den Angaben der Mail selbst.",
              },
              {
                kind: "text",
                text: "Von außen kommt eine Mail nur in ein vorhandenes Ticket, wenn der Absender dazugehört: als Melder, als Beteiligter, weil das Ticket an ihn weitergeleitet wurde oder weil er auf eine Mail aus dem Ticket antwortet. Sonst gilt sie als neue Mail, und im neuen Ticket steht, welche Nummer sie nennt. Bringt eine Antwort neue Adressen von außen in Kopie mit, werden sie nicht von selbst Beteiligte. Das steht dann im Verlauf; bei Bedarf trägst du sie beim Antworten unter „Cc“ ein.",
              },
              {
                kind: "hint",
                text: "Volles Postfach? Unter E-Mail › Eingang steht „Mails ab“. Mails, die vorher eingegangen sind, lässt die Werkbank im Posteingang liegen: kein Ticket, nicht verschoben, nicht gelöscht. Beim Eintragen oder Wechseln eines Postfachs setzt die Werkbank den Zeitpunkt selbst auf jetzt. Willst du ältere Mails nachholen, stell ein früheres Datum ein oder leere das Feld. Für Mails, die älter als 24 Stunden sind, schickt die Werkbank keine Eingangsbestätigung. „Verbindung prüfen“ zeigt dir vorher, wie viele Mails im Posteingang liegen und wie viele davon übernommen würden.",
              },
              {
                kind: "text",
                text: "Abwesenheitsnotizen, Unzustellbarkeitsberichte, Newsletter und gesperrte Absender landen im Ordner „Ignoriert“. Schickt jemand mehr als 10 Mails in einer Stunde, werden weitere ignoriert. Kann die Werkbank eine Mail nicht lesen, kommt sie auch nach „Ignoriert“ und steht unter „Letzte Eingänge“ als Fehler. Die Sperrliste eines Bereichs gilt auch, wenn die Mail an das Postfach eines anderen Bereichs geht. Verarbeitete Mails kommen in den Ordner „Verarbeitet“. Die Werkbank löscht sie dort nach der eingestellten Frist endgültig; das Original bleibt am Ticket.",
              },
              {
                kind: "text",
                text: "Für externe Absender stellt die Bereichsverwaltung ein: annehmen, unbekannte erst prüfen oder ablehnen. Unbekannt heißt: In diesem Bereich gibt es noch kein Ticket von ihnen. Solche Mails stehen unter „Zu prüfen“; dort legst du sie als Ticket an, verwirfst sie oder sperrst den Absender. Kommt eine neue Mail dorthin, bekommt die Bereichsverwaltung eine Benachrichtigung. Entscheidet niemand, verwirft die Werkbank die Mail nach der eingestellten Zahl von Tagen (Vorgabe 30). Was mit jeder Mail passiert ist, zeigt „Letzte Eingänge“. Einträge dort, die zu keinem Ticket gehören, löscht die Werkbank nach der eingestellten Zahl von Tagen (Vorgabe 90); Einträge zu einem Ticket gehen mit dessen Aufbewahrung.",
              },
              {
                kind: "text",
                text: "Antwortet der Melder auf ein geschlossenes Ticket, öffnet die Werkbank es je nach Einstellung wieder oder legt ein neues Ticket mit Verweis an. Auf ein Ticket mit „Wartet auf Rückmeldung“ oder „Gelöst“ geht es mit seiner Antwort wieder auf „In Arbeit“.",
              },
              {
                kind: "text",
                text: "Alle Mails an den Melder kommen aus dem Postfach des Bereichs, nie von deiner eigenen Adresse. Je Bereich lassen sich eine Eingangsbestätigung und kurze automatische Mails bei Statuswechseln einschalten, dazu Absendername, Titel und Signatur. Aussehen, Farbe, Logo, Fußzeile und Datenschutz-Link kommen aus dem Branding der Werkbank (Verwaltung › Allgemein). Jede Mail zeigt unter dem Text einen Kasten mit Ticketnummer, Betreff und Status. Der Melder antwortet einfach per Mail; in die Werkbank meldet er sich nie an.",
              },
            ],
            links: [{ to: "/tickets/einstellungen", label: "Zu den Einstellungen" }],
          },
          {
            id: "erfolge",
            title: "Meine Erfolge",
            roles: [TICKETS_MEMBER],
            blocks: [
              {
                kind: "text",
                text: "Erfolge sind kleine Abzeichen für sorgfältige Ticketarbeit. Sie sind freiwillig und anfangs ausgeschaltet. Du schaltest sie unter Tickets › Meine Erfolge ein. Gezählt wird erst ab dann, nichts rückwirkend. Schaltest du sie wieder aus, löscht die Werkbank alles Gesammelte. Es gibt keine Rangliste, keine Zeitmessung und keine Auswertung für Vorgesetzte.",
              },
              {
                kind: "text",
                text: "Es gibt sechs Erfolge: Chronist (gelöste Tickets mit beschriebener Lösung), Wissensquelle (deine Textbausteine, wenn andere sie nutzen), Staffelläufer (eigene Tickets mit Übergabenotiz weitergegeben), Ordnungshüter (doppelte Tickets zusammengeführt), Langer Atem (gelöste Tickets, die über einen Monat offen waren) und Brückenbauer (Weiterleitungen nach außen, auf die eine Antwort kam). Jeder Anlass zählt nur einmal.",
              },
              {
                kind: "text",
                text: "Jeder Erfolg hat 30 Stufen: sechs Ränge mit je fünf Stufen (I bis V). Mit jedem Rang ändert sich das Abzeichen deutlich, mit jeder Stufe kommt ein Detail dazu. Die ersten Stufen kommen schnell, die letzten sind ein Ziel über Jahre. Dazu kommen zwei Kombi-Erfolge: Der Allrounder hat die Stufe, die du in mindestens drei Erfolgen erreicht hast. Den Meisterkranz eines Rangs bekommst du, sobald alle sechs Erfolge diesen Rang erreicht haben.",
              },
              {
                kind: "text",
                text: "Den Stil der Abzeichen wählst du selbst: Wappen, Neon, Fantasy, Pixel, Flach, Rangabzeichen oder Sammelkarte. Bis zu sechs erreichte Erfolge stellst du mit „In die Vitrine“ aus. Sie stehen in einer Glasvitrine auf zwei Böden, jeder auf einem Sockel mit Schild. Ein Klick auf einen Platz zeigt daneben Stufe und Fortschritt; mit „Nach vorn“ und „Nach hinten“ änderst du die Reihenfolge, „Aus der Vitrine nehmen“ macht den Platz frei. Auf einem freien Platz wählst du direkt einen erreichten Erfolg zum Hineinstellen. Wählst du „Mitglieder meiner Bereiche“, sehen Personen aus deinen Ticket-Bereichen auf deinem Profil (Klick auf deinen Namen) deine Gesamtstufe und deine Vitrine, in ihrem eigenen Stil und ohne Zahlen. Mit „Nur ich“ sieht sie niemand sonst. Auf Wunsch blendet die Werkbank eine neue Stufe kurz unten ein.",
              },
            ],
            links: [{ to: "/tickets/erfolge", label: "Zu meinen Erfolgen" }],
          },
          {
            id: "arbeitshilfen",
            title: "Arbeitshilfen: Kategorie, Frist, Erinnerung, IT-Bestand, Textbausteine",
            blocks: [
              {
                kind: "text",
                text: "Kategorien ordnen ein Ticket ein, zum Beispiel Drucker oder Zugang. Wählst du beim Anlegen eine Kategorie, schlägt sie eine Priorität vor. Die Bereichsverwaltung legt die Kategorien in den Einstellungen an.",
              },
              {
                kind: "text",
                text: "Hat der Bereich Fristen eingeschaltet, steht am Ticket, bis wann es gelöst sein soll. Gezählt wird nur die Arbeitszeit des Bereichs. Solange das Ticket auf eine Rückmeldung wartet, ruht die Frist. Kurz vor Ablauf und bei Überschreitung bekommt die zuständige Person eine Benachrichtigung; in der Liste steht dann „überfällig“. Ohne Fristen erscheint im Bereich nirgends eine Frist.",
              },
              {
                kind: "text",
                text: "Mit dem Status „Erinnerung“ legst du ein Ticket bis zu einem Zeitpunkt beiseite, auf Wunsch mit Stichwort. Zum Zeitpunkt wird es wieder „In Arbeit“ und die zuständige Person bekommt eine Benachrichtigung. Wie jeder Statuswechsel gilt das erst nach „Bestätigen“. Gibst du ein Ticket an jemand anderen, kannst du die Person benachrichtigen lassen.",
              },
              {
                kind: "text",
                text: "Stellst du ein Ticket auf „Gelöst“, im Kopf oder mit „Status danach“ bei einer Antwort, fragt die Werkbank nach der Lösung: Lösungsart (wenn der Bereich welche hat) und was gemacht wurde. Beides ist freiwillig. Mit „In der Mail an den Melder zeigen“ steht die Lösung in der Mail, sonst bleibt sie intern. Die Lösung steht danach rechts bei den Angaben zum Ticket. Die Lösungsarten pflegt die Bereichsverwaltung unter Einstellungen › Arbeit.",
              },
              {
                kind: "text",
                text: "Meldet jemand dasselbe zweimal, führst du die Tickets zusammen. Der Verlauf wandert ins Ziel und ist dort mit „aus T-…“ gekennzeichnet; das alte Ticket wird geschlossen. Spätere Mails dazu landen im Ziel. Das lässt sich nicht rückgängig machen.",
              },
              {
                kind: "text",
                text: "Mit Rechten im IT-Bestand siehst du rechts außerdem „Im IT-Bestand“: die Stelle des Melders mit Abteilung, Arbeitsplatz und Geräten und seine offenen Verleihe. Die Werkbank findet die Stelle über die Mailadresse des Melders. Umgekehrt stehen auf der Seite einer Stelle im IT-Bestand die Tickets der Person; Tickets aus Bereichen, die du nicht siehst, nur als Anzahl. Ohne Rechte im IT-Bestand erscheint davon nichts.",
              },
              {
                kind: "text",
                text: "Textbausteine sind vorgefertigte Antworten und Notizen. Tippe im Antwortfeld einen Schrägstrich und das Kürzel, wähle mit den Pfeiltasten und übernimm mit der Eingabetaste. Platzhalter wie {Vorname} oder {Nr} werden ersetzt. Ein Baustein kann den Status danach vorschlagen.",
              },
            ],
            links: [{ to: "/tickets", label: "Zu den Tickets" }],
          },
        ],
      },
      {
        title: "Verwaltung",
        topics: [
          {
            id: "einstellungen",
            title: "Bereiche und Rollen einstellen",
            roles: [TICKETS_SETTINGS],
            blocks: [
              {
                kind: "text",
                text: "Oben wählst du einmal den Bereich, darunter stehen vier Reiter: „Allgemein“ (Name, Farbe, Zuweisung, Rollen), „E-Mail“ (Eingang, Anhänge, Mails an den Melder, automatische Mails), „Arbeit“ (Kategorien, Lösungsarten, Fristen, Textbausteine) und „Pflege“ (Zu prüfen, Sperrliste, Letzte Eingänge, Aufbewahrung). Jeder Reiter ist in nummerierte Abschnitte mit einem Satz Erklärung gegliedert. Du siehst nur Bereiche, die du einstellen darfst. Unter „Bereiche verwalten“ (bzw. „Alle Bereiche und Rechte“) stehen alle Bereiche, die Vorgabe für die Aufbewahrung, der Überblick über die Rechte und das Protokoll.",
              },
              {
                kind: "text",
                text: "Die Ticket-Verwaltung legt Bereiche an, trägt das Postfach ein und vergibt die Rollen, auch die Bereichsverwaltung. Sie selbst sieht dadurch keine Tickets. Die Bereichsverwaltung vergibt in ihrem Bereich „Bearbeiten“ und legt fest, wie neue Tickets zugewiesen werden. Die Ticket-Verwaltung wählt außerdem je Bereich eine von acht Farben, mit der seine Tickets in der Liste markiert sind. Ein neuer Bereich bekommt die Farbe, die am wenigsten vergeben ist.",
              },
              {
                kind: "steps",
                items: [
                  "Unter „Bereiche verwalten“ startest du mit „Neuen Bereich anlegen“ den Assistenten.",
                  "Bereich: Name und Farbe (vorgeschlagen ist die am wenigsten genutzte).",
                  "Postfach: die Adresse des freigegebenen Postfachs. Die Werkbank sucht es in Entra und sagt dir, ob es fehlt; das Postfach selbst legst du in Exchange an.",
                  "Rollen: wer den Bereich verwaltet und, wenn du willst, wer bearbeitet.",
                  "Befehle: Kopiere das kurze PowerShell-Skript und führe es mit einem Konto aus, das in Exchange Online Gruppen ändern darf. Es nimmt das Postfach in die Gruppe der Ticket-Postfächer auf; nur diese Postfächer darf die Werkbank lesen.",
                  "Anlegen: Danach prüfst du mit „Verbindung prüfen“, ob die Werkbank das Postfach erreicht. Exchange übernimmt neue Mitglieder erst nach einer Weile; dann einfach später noch einmal prüfen.",
                ],
              },
              {
                kind: "hint",
                text: "Den Namen der Gruppe der Ticket-Postfächer trägst du einmal unter „Bereiche verwalten“ bei „Postfächer für Tickets“ ein. Wechselst du später das Postfach eines Bereichs, findest du unter „Allgemein“ mit „Befehle anzeigen“ das Skript, das zusätzlich das alte Postfach aus der Gruppe nimmt.",
              },
              {
                kind: "text",
                text: "Eine Rolle bekommt eine Gruppe aus Entra oder eine einzelne Person. Bei Gruppen zählen auch Mitglieder verschachtelter Gruppen. Wer aus einer Gruppe entfernt wird, verliert den Zugriff nach wenigen Minuten. Jeder Bereich behält mindestens einen Eintrag mit Bereichsverwaltung. Rollen vergeben und entziehen geht nur mit frischer Anmeldung (siehe „Anmelden und abmelden“).",
              },
              {
                kind: "text",
                text: "Bei „Wer zuerst übernimmt“ bleiben neue Tickets frei, bis sich jemand eins nimmt. Bei „Reihum“ bekommt die Person mit „Bearbeiten“, die gerade die wenigsten offenen Tickets hat, das neue Ticket. Die Bereichsverwaltung zählt dabei nicht mit.",
              },
              {
                kind: "text",
                text: "Kategorien und Lösungsarten löschst du unter „Arbeit“ mit „Löschen“. Hängen schon Tickets daran, wählst du im Dialog einen Ersatz aus demselben Bereich; die Tickets bekommen ihn, und im Verlauf steht ein Eintrag dazu. Willst du sie nur nicht mehr anbieten, schalte sie stattdessen ab.",
              },
              {
                kind: "text",
                text: "Einen Bereich ohne Tickets löscht die Ticket-Verwaltung unter „Bereiche verwalten“ mit „Bereich löschen“. Zur Sicherheit tippst du seinen Namen ein, und es braucht eine frische Anmeldung. Mit ihm verschwinden seine Rollen, Kategorien, Lösungsarten, Textbausteine und Einstellungen. Ein Bereich mit Tickets lässt sich nur abschalten.",
              },
            ],
            links: [{ to: "/tickets/einstellungen", label: "Zu den Einstellungen" }],
          },
          {
            id: "betrieb",
            title: "Aufbewahrung, Export und Protokoll",
            roles: [TICKETS_MEMBER, TICKETS_SETTINGS],
            blocks: [
              {
                kind: "text",
                text: "Die Aufbewahrung legt fest, wie lange geschlossene Tickets bleiben. Die Ticket-Verwaltung stellt eine Vorgabe für alle Bereiche ein; ausgeschaltet bleibt alles erhalten. Die Bereichsverwaltung übernimmt die Vorgabe oder stellt für ihren Bereich eine eigene Regel ein: nach so vielen Monaten oder Jahren ab dem Schließen anonymisieren oder vollständig löschen. Wird ein Ticket wieder geöffnet, beginnt die Frist beim nächsten Schließen neu.",
              },
              {
                kind: "text",
                text: "Anonymisieren entfernt Melder, Mailadressen, Betreff, alle Texte, Anhänge und die Namen der Bearbeiter. Nummer, Bereich, Kategorie, Priorität, Zeitpunkte und ob die Frist eingehalten wurde bleiben für die Kennzahlen. Vollständig löschen entfernt das Ticket ganz. Beides passiert einmal am Tag und lässt sich nicht rückgängig machen. In den Einstellungen des Bereichs siehst du vorher, welche Tickets beim nächsten Lauf betroffen sind, und darunter die letzten Läufe.",
              },
              {
                kind: "text",
                text: "Muss ein Ticket länger bleiben, setzt die Bereichsverwaltung auf der Ticketseite eine Ausnahme mit Begründung. Sie gilt ein Jahr. 30 Tage vor dem Ende kommt eine Benachrichtigung; wer die Ausnahme dann nicht bestätigt, lässt sie verfallen, und das Ticket ist beim nächsten Lauf dran.",
              },
              {
                kind: "text",
                text: "Unter „Alle Tickets“ lädt die Bereichsverwaltung die gefilterte Liste mit „Als Excel exportieren“ herunter. Die Datei enthält Nummer, Betreff, Bereich, Status, Kategorie, Priorität, Zuständig, Melder, Eingang und die Zeitpunkte, aber keine Nachrichten. Es kommen nur Tickets aus Bereichen hinein, die du verwaltest.",
              },
              {
                kind: "text",
                text: "Die Rollen des gewählten Bereichs stehen im Reiter „Allgemein“. Unter „Bereiche verwalten“ stehen alle Bereiche im Überblick und das Protokoll: Änderungen an Einstellungen und Rollen, Zuständigkeit, Status, Zusammenführen, Exporte, Ausnahmen und Aufbewahrungsläufe, jeweils mit Person und Zeitpunkt, aber ohne Texte. Die Ticket-Verwaltung sieht alle Bereiche, die Bereichsverwaltung ihre eigenen. Einträge bleiben drei Jahre.",
              },
            ],
            links: [
              { to: "/tickets/einstellungen/pflege", label: "Zur Aufbewahrung" },
              { to: "/tickets/einstellungen/bereiche", label: "Zu Rechten und Protokoll" },
            ],
          },
        ],
      },
    ],
  },
  {
    id: "it-bestand",
    title: "IT-Bestand",
    summary:
      "Vorgänge aus NinjaOne, Hardware mit Inventurnummer und Verlauf, Software mit Lizenzen, Stellen und Arbeitsplätze, Standorte mit Grundrissen, Verleih, Ausmustern und die Stammdaten dazu.",
    roles: [
      INVENTORY_READER,
      INVENTORY_EDITOR,
      SOFTWARE_READER,
      SOFTWARE_MANAGER,
      NETZ_READER,
      NETZ_EDITOR,
      NETZ_ADMIN,
      ...LOCATIONS,
      ...RACKS,
    ],
    parts: [
      {
        title: "Standorte, Netz und Racks",
        roles: [
          ...LOCATIONS,
          NETZ_READER,
          NETZ_EDITOR,
          NETZ_ADMIN,
          ...RACKS,
          INVENTORY_READER,
          INVENTORY_EDITOR,
        ],
        topics: [
          {
            id: "zusammenhang",
            title: "So hängt alles zusammen",
            blocks: [
              {
                kind: "text",
                text: "Die Werkbank beschreibt zwei Dinge: wo ein Gerät steht und wie es im Netz zu erreichen ist. Beides trifft sich am Gerät im Rack.",
              },
              { kind: "figure", figure: "overview" },
              { kind: "heading", text: "Wo etwas steht" },
              {
                kind: "terms",
                items: [
                  [
                    "Standort",
                    "Stadt, Standort, Gebäudeabschnitt und Etage. Alle Bereiche der Werkbank nutzen dieselben Standorte.",
                    ["it-bestand", "standorte"],
                  ],
                  [
                    "Technikraum",
                    "ein Raum auf dem Grundriss, der als Serverraum oder Etagenverteiler gekennzeichnet ist. Nur dort stehen Racks.",
                    ["it-bestand", "raeume-einzeichnen"],
                  ],
                  [
                    "Rack",
                    "steht in einem Technikraum und hat Höheneinheiten, gezählt von unten.",
                    ["it-bestand", "racks"],
                  ],
                  [
                    "Infrastruktur-Gerät",
                    "Server, Switch, Patchfeld, Fachboden und so weiter, aktiv oder passiv. Größe und Anschlüsse bringt das Modell mit. Kleine Switches und Ähnliches dürfen auch ohne Rack in einem Raum sein.",
                    ["it-bestand", "rack-geraete"],
                  ],
                  [
                    "Patchkabel",
                    "steckt zwischen zwei Anschlüssen derselben Art im selben Raum, bei Geräten ohne Rack auch zwischen zwei Räumen.",
                    ["it-bestand", "rack-kabel"],
                  ],
                  [
                    "Feste Leitung",
                    "verlegt zwischen zwei Patchfeldern, meist in verschiedenen Räumen.",
                    ["it-bestand", "rack-kabel"],
                  ],
                ],
              },
              { kind: "heading", text: "Wie es im Netz zu erreichen ist" },
              {
                kind: "terms",
                items: [
                  [
                    "VLAN",
                    "trennt mehrere Netze auf denselben Kabeln. Es hat eine Nummer und gilt an einem Standort oder überall. Freiwillig.",
                    ["it-bestand", "vlans"],
                  ],
                  [
                    "Netz",
                    "ein Adressbereich wie 10.10.20.0/24. Zu einem Netz gehört höchstens ein VLAN. Netze überschneiden sich nie.",
                    ["it-bestand", "ip-adressen"],
                  ],
                  [
                    "IP-Adresse",
                    "liegt immer in einem Netz und gehört zu höchstens einem Gerät.",
                    ["it-bestand", "ip-adressen"],
                  ],
                  [
                    "Übergeordnetes Netz",
                    "fasst Netze zusammen, etwa alle eines Standorts. Es gliedert nur und nimmt keine Adressen auf. Freiwillig.",
                    ["it-bestand", "netze-gliedern"],
                  ],
                ],
              },
              { kind: "heading", text: "Drei Dinge, die man wissen sollte" },
              {
                kind: "list",
                items: [
                  "Der Bereich regelt, wer pflegt. Lesen dürfen alle mit dem passenden Recht, ändern nur, wem der Bereich freigegeben ist.",
                  "Die zuständige Abteilung ist nur eine Angabe: Sie sagt, wen man fragt, und gibt keine Rechte. Du erkennst sie überall an ihrer Farbe und ihrem Kürzel, in Listen gleich hinter dem Namen, und filterst dort unter „Weitere Filter“ nach ihr. Alles zu einer Abteilung zusammen zeigt „Abteilungen“.",
                  "Die Werkbank beschreibt, sie steuert nicht. An Switches, Firewalls und DNS-Servern ändert sie nichts.",
                ],
              },
            ],
            topics: [["it-bestand", "schritte"]],
          },
          {
            id: "schritte",
            title: "Vom leeren System zum fertigen Rack",
            blocks: [
              {
                kind: "text",
                text: "In dieser Reihenfolge musst du nichts doppelt anfassen. Nicht jeder Schritt ist deiner: Bei jedem steht, welches Recht er braucht.",
              },
              { kind: "figure", figure: "flow" },
              {
                kind: "hint",
                text: "Sobald es Pflegebereiche gibt, zählt bei „Pflegen“ die Freigabe für den Bereich. Dann genügt das Recht „Lesen“ zusammen mit der Freigabe. „Verwalten“ darf immer alles.",
              },
              {
                kind: "path",
                steps: [
                  {
                    title: "Standort und Technikräume",
                    right: "Standorte: Verwalten",
                    text: "Leg Stadt, Standort, Gebäudeabschnitt und Etage an, lade den Grundriss hoch und zeichne die Räume ein. Räume mit Racks bekommen die Art „Serverraum“ oder „Etagenverteiler“.",
                    required: "je Ebene ein Name; am Raum die Nummer",
                    note: "Ohne Technikraum lässt sich kein Rack anlegen.",
                    topic: ["it-bestand", "raeume-einzeichnen"],
                  },
                  {
                    title: "Abteilungen und Namen für Racks",
                    right: "IT-Bestand: Bearbeiten",
                    optional: true,
                    text: "Trag unter „Stammdaten“ die Abteilungen ein, die zuständig sein können. Unter „Nummernkreise“ steht das Präfix für neue Racknamen, eins für Serverräume und eins für Etagenverteiler.",
                    required: "nichts, die Werkbank bringt ein Präfix mit",
                    note: "Ein neues Präfix gilt nur für neue Racks.",
                    topic: ["it-bestand", "stammdaten"],
                  },
                  {
                    title: "Pflegebereiche",
                    right: "Netz: Verwalten",
                    optional: true,
                    text: "Nur nötig, wenn mehrere Abteilungen je ihre eigenen Netze und Racks pflegen. Leg je Abteilung einen Bereich an und gib ihn Personen oder Profilen frei.",
                    required: "Name",
                    note: "Mach das vor den Netzen und Racks. Mit dem ersten Bereich wird er überall Pflicht, und ältere Einträge ohne Bereich musst du nachtragen.",
                    topic: ["it-bestand", "netz-bereiche"],
                  },
                  {
                    title: "VLANs",
                    right: "Netz: Pflegen",
                    optional: true,
                    text: "Leg die VLANs an, einzeln oder „Aus der Firewall“. Wähl einen Standort, wenn das VLAN nur dort gilt.",
                    required: "Nummer und Name",
                    note: "Vor den Netzen, dann wählst du sie dort nur noch aus.",
                    topic: ["it-bestand", "vlans"],
                  },
                  {
                    title: "Netze",
                    right: "Netz: Pflegen",
                    text: "Leg die Netze an, einzeln, als Liste aus Excel oder „Aus der Firewall“. Standort, VLAN und DHCP-Bereich trägst du gleich mit ein.",
                    required: "Netz mit Präfix, Name",
                    note: "Eine IP-Adresse lässt sich nur in einem eingetragenen Netz vergeben.",
                    topic: ["it-bestand", "ip-adressen"],
                  },
                  {
                    title: "Racks",
                    right: "Racks & Kabel: Pflegen",
                    text: "Wähl den Raum. Den Namen schlägt die Werkbank vor.",
                    required: "Raum, Name, Höheneinheiten",
                    topic: ["it-bestand", "racks"],
                  },
                  {
                    title: "Geräte",
                    right: "Racks & Kabel: Pflegen",
                    text: "Leg zuerst die Patchfelder an, dann Switches, Server und Steckdosenleisten. Fehlt ein Modell, legst du es dabei an und stellst die Anschlüsse gleich dort ein.",
                    required: "Modell und Name",
                    note: "Was am Modell stimmt, stimmt an jedem neuen Gerät. Änderst du die Anschlüsse am Modell später, wählst du, welche Geräte sie übernehmen.",
                    topic: ["it-bestand", "rack-geraete"],
                  },
                  {
                    title: "Feste Leitungen und Patchkabel",
                    right: "Racks & Kabel: Pflegen",
                    text: "Trag zuerst die festen Leitungen zwischen den Patchfeldern ein, danach die Patchkabel in jedem Raum.",
                    required:
                      "Feste Leitung: Name, beide Patchfelder, Anzahl; Patchkabel: beide Anschlüsse",
                    note: "Beide Enden müssen eingebaut sein. Es genügt, wenn du eins der beiden Geräte pflegst.",
                    topic: ["it-bestand", "rack-kabel"],
                  },
                  {
                    title: "IP-Adressen",
                    right: "Netz: Pflegen, dazu Racks & Kabel: Lesen",
                    text: "Was schon genutzt wird, übernimmst du gesammelt mit „Ansehen und übernehmen“. Sonst öffne das Netz und wähl „Adresse vergeben“. Unter „Infrastruktur-Gerät“ ordnest du sie gleich dem Gerät zu. Die Verwaltungsadresse kennzeichnest du am Gerät; das darf, wer das Gerät pflegt.",
                    required: "Adresse und Name",
                    topic: ["it-bestand", "ip-adressen"],
                  },
                  {
                    title: "VLANs an den Switches",
                    right: "Racks & Kabel: Pflegen, dazu Netz: Lesen",
                    optional: true,
                    text: "Öffne den Switch und trag je Anschluss ein, welches VLAN untagged und welche tagged anliegen. Switches, die einen Stack bilden, fasst du unter „Stack“ zusammen.",
                    required: "nichts",
                    topic: ["it-bestand", "vlans"],
                  },
                ],
              },
              { kind: "heading", text: "Wenn du NetBox hast" },
              {
                kind: "text",
                text: "Mach die Schritte 1 bis 3 von Hand, denn Räume und Bereiche legt die Werkbank beim Holen nicht an. Netze, VLANs, Racks, Geräte, Anschlüsse, Kabel, IP-Adressen und DNS-Zonen holst du danach unter „Import und Export“ und prüfst sie in der Vorschau.",
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Warum fehlt „Rack anlegen“?",
                    "Entweder ist noch kein Raum als Serverraum oder Etagenverteiler gekennzeichnet, oder du darfst Racks nur lesen und dir ist kein Bereich freigegeben.",
                  ],
                  [
                    "Kann ich mit den Geräten anfangen, ohne Netze einzutragen?",
                    "Ja. Die Schritte 6 bis 8 gehen ganz ohne Netze. Die Adressen ordnest du später zu.",
                  ],
                  [
                    "Kann ich nur die Netze pflegen?",
                    "Ja. Netze und VLANs brauchen weder Racks noch Räume, auch der Standort ist dort freiwillig.",
                  ],
                ],
              },
            ],
            topics: [
              ["it-bestand", "import-netbox"],
              ["it-bestand", "beispiel"],
            ],
          },
          {
            id: "beispiel",
            title: "Ein Beispiel von Anfang bis Ende",
            blocks: [
              {
                kind: "text",
                text: "Ein kleiner Standort mit zwei Technikräumen: Im Erdgeschoss steht der zentrale Switch, im 1. Obergeschoss ein zweiter für die Arbeitsplätze dort. Beide sind über Patchfelder verbunden. Alle Namen und Adressen sind erfunden.",
              },
              { kind: "heading", text: "1. Räume" },
              {
                kind: "text",
                text: "Unter „Standorte“ entstehen die Stadt „Musterstadt“, darin der Standort „Werk Nord“, der Abschnitt „Haus A“ und zwei Etagen. Auf dem Grundriss werden zwei Räume eingezeichnet:",
              },
              {
                kind: "table",
                caption: "Räume im Beispiel",
                head: ["Raum", "Etage", "Art des Raums"],
                rows: [
                  ["0.01", "Erdgeschoss", "Serverraum"],
                  ["1.08", "1. Obergeschoss", "Etagenverteiler"],
                ],
              },
              { kind: "heading", text: "2. VLANs und Netze" },
              {
                kind: "text",
                text: "Pflegebereiche braucht es hier nicht, weil nur die IT pflegt. Beide VLANs gelten nur am Standort „Werk Nord“.",
              },
              {
                kind: "table",
                caption: "VLANs und Netze im Beispiel",
                head: ["VLAN", "Name", "Netz", "Gateway"],
                rows: [
                  ["10", "Verwaltung", "10.10.10.0/24", "10.10.10.1"],
                  ["20", "Arbeitsplätze", "10.10.20.0/24", "10.10.20.1"],
                ],
              },
              {
                kind: "text",
                text: "Das Gateway wird in jedem Netz als erste Adresse vergeben, mit der Art „Gateway“. Das übergeordnete Netz 10.10.0.0/16 „Werk Nord“ fasst beide zusammen; sie ordnen sich von selbst ein.",
              },
              { kind: "heading", text: "3. Racks und Geräte" },
              {
                kind: "text",
                text: "Je Raum entsteht ein Rack mit 42 Höheneinheiten, die Namen kommen vom Vorschlag. Dann die Geräte, die Patchfelder zuerst:",
              },
              {
                kind: "table",
                caption: "Geräte im Beispiel",
                head: ["Gerät", "Modell", "Rack", "Platz"],
                rows: [
                  ["pf-01", "Patchfeld, 24 Kupfer", "rack-001", "HE 42"],
                  ["sw-01", "Switch, 48 Ports", "rack-001", "HE 40"],
                  ["pf-02", "Patchfeld, 24 Kupfer", "rack-002", "HE 42"],
                  ["sw-02", "Switch, 24 Ports", "rack-002", "HE 40"],
                ],
              },
              { kind: "heading", text: "4. Feste Leitung und Patchkabel" },
              {
                kind: "steps",
                items: [
                  "Unter „Kabel“, Reiter „Feste Leitungen“, die Leitung „S1“ anlegen: von pf-01 ab Anschluss 1 nach pf-02 ab Anschluss 1, Anzahl 12.",
                  "Im Serverraum sw-01, Anschluss 48, mit pf-01, Anschluss 1, verbinden.",
                  "Im Etagenverteiler sw-02, Anschluss 24, mit pf-02, Anschluss 1, verbinden.",
                ],
              },
              {
                kind: "text",
                text: "Klickst du jetzt an sw-02 auf Anschluss 24 und dann auf „Ganzer Weg“, siehst du:",
              },
              {
                kind: "way",
                stops: [
                  { name: "sw-02", port: "Anschluss 24", next: "Kabel" },
                  { name: "pf-02", port: "Anschluss 1", next: "Feste Leitung S1" },
                  { name: "pf-01", port: "Anschluss 1", next: "Kabel" },
                  { name: "sw-01", port: "Anschluss 48" },
                ],
              },
              { kind: "heading", text: "5. Adressen und VLANs an den Anschlüssen" },
              {
                kind: "text",
                text: "Im Netz „Verwaltung“ werden zwei Adressen vergeben und unter „Infrastruktur-Gerät“ zugeordnet. An den Switches werden sie als Verwaltungsadresse gekennzeichnet.",
              },
              {
                kind: "table",
                caption: "Verwaltungsadressen und VLANs der Switches im Beispiel",
                head: ["Switch", "Verwaltungsadresse", "Anschlüsse", "VLANs"],
                rows: [
                  ["sw-01", "10.10.10.11", "48", "tagged: alle"],
                  ["sw-02", "10.10.10.12", "1 bis 20", "untagged: 20"],
                  ["sw-02", "10.10.10.12", "24", "tagged: alle"],
                ],
              },
              { kind: "heading", text: "Woran du siehst, dass alles stimmt" },
              {
                kind: "list",
                items: [
                  "Der Weg von sw-02 endet an sw-01 und nicht an einem Patchfeld.",
                  "Beide Switches zeigen unter „IP-Adressen“ ihre Verwaltungsadresse.",
                  "Das VLAN 20 nennt auf seiner Seite sw-02 mit den Anschlüssen 1 bis 20.",
                  "Unter „Standorte“ stehen an beiden Räumen die Racks.",
                ],
              },
            ],
            topics: [["it-bestand", "schritte"]],
          },
        ],
      },
      {
        title: "Eintritte",
        roles: [
          INVENTORY_READER,
          INVENTORY_EDITOR,
          LICENSE_READER,
          LICENSE_MANAGER,
          SOFTWARE_READER,
          SOFTWARE_MANAGER,
        ],
        topics: [
          {
            id: "eintritte",
            title: "Eintritte",
            blocks: [
              {
                kind: "text",
                text: "Fängt jemand neu an, legst du einen Eintritt an. Er sammelt, was die IT bis zum ersten Tag zu tun hat, und verteilt es auf Lizenzverwaltung, IT-Bestand und Software. Jeder Bereich hakt seine Aufgaben ab. Sind alle erledigt, schließt sich der Eintritt von selbst. Es geht nur um die Aufgaben der IT, nicht um das Onboarding des Unternehmens.",
              },
              {
                kind: "steps",
                items: [
                  "Klick auf „Eintritt anlegen“ und trag Name und ersten Tag ein. Anlegen dürfen Bearbeiter im IT-Bestand und in der Lizenzverwaltung.",
                  "Wähl eine freie Stelle oder leg eine neue an. Bis das Konto da ist, steht an der Stelle nur der Name. Ist die Stelle noch besetzt, wähl „Besetzte Stelle übernehmen“ und trag den letzten Tag der bisherigen Person ein.",
                  "Wähl eine Vorlage. Darunter siehst du, welche Aufgaben entstehen und bis wann. Was hier nicht nötig ist, hakst du ab.",
                  "Leg das Konto in Entra an. Klick danach im Eintritt auf „Konto suchen“ und bestätige, dass es die richtige Person ist. Das macht die Lizenzverwaltung. Gibt es ein Konto mit diesem Namen, schlägt die Werkbank es vor.",
                  "Jetzt lassen sich auch die Aufgaben erledigen, die auf das Konto gewartet haben. Hak sie mit „Erledigt“ ab.",
                ],
              },
              {
                kind: "text",
                text: "Einen Teil hakt die Werkbank selbst ab: die Lizenz, sobald die Person in Entra in allen Gruppen der geplanten Pakete ist, Software, sobald sie auf der Nutzerliste steht, und die Geräte, sobald alle Ausgaben an sie übergeben sind. Lizenz und Software prüft sie bei jedem Abgleich mit Entra. Ist für die Stelle kein Paket geplant, hakst du die Lizenz von Hand ab. Öffnest du eine Aufgabe wieder, bleibt sie offen, bis du sie selbst abhakst.",
              },
              {
                kind: "text",
                text: "Von der Aufgabe kommst du direkt weiter: „Arbeitsplatz anlegen“ öffnet die Maske mit der Stelle, danach ist die Aufgabe erledigt und nennt Nummer und Raum. Hat die Stelle schon einen Arbeitsplatz, steht er dort gleich. „Ausgabe anlegen“ öffnet die Ausgabe mit der Person, „Auf die Nutzerliste setzen“ trägt sie bei der Software ein. Folgt die Nutzerliste einer Gruppe in Entra, steht ihr Name dabei. Fehlen Lizenzen, steht das an der Lizenz. Wird eine Ausgabe vor dem ersten Tag bereit, geht keine Nachricht an die Person, weil ihr Postfach noch niemand liest.",
              },
              {
                kind: "text",
                text: "Kommt der Bescheid als Ticket, leg den Eintritt dort über „Eintritt anlegen“ an. Das Ticket zeigt Nummer, ersten Tag und Stand, aber keinen Namen aus dem Eintritt. Steht ein neuer Name in der Personalliste, für den es noch keinen Eintritt gibt, erscheint er oben auf der Seite. Mit „Nicht nötig“ blendest du ihn aus.",
              },
              {
                kind: "text",
                text: "Bei einer Nachfolge gibt es oft eine Übergabezeit zu zweit. Bis dahin steht an der Stelle weiter die bisherige Person, sie bleibt auch zuständig. Die neue bekommt eigene Geräte und eine eigene Lizenz, die Lizenzverwaltung zählt die Stelle in dieser Zeit doppelt. Auf der Seite der Stelle siehst du beide.",
              },
              {
                kind: "text",
                text: "Den Wechsel machst immer du: Klick im Eintritt auf „Stelle übergeben“ und entscheide je Gerät der bisherigen Person, ob es zurückgeht oder an der Stelle bleibt. Was die neue Person schon bekommen hat, bleibt bei ihr. Das dürfen Bearbeiter im IT-Bestand. Den letzten Tag änderst du über „Angaben ändern“. Verlässt die bisherige Person das Unternehmen, räumt danach der Austritt ihr Konto und ihre Lizenz auf.",
              },
              {
                kind: "hint",
                text: "War es das falsche Konto, klick auf „Falsches Konto“: An der Stelle steht dann wieder nur der Name, und die Aufgaben, die am Konto hängen, sind wieder offen. Lizenz und Zugänge nimmst du dem falschen Konto in Entra selbst weg. Steht es noch auf der Nutzerliste einer Software, nennt der Verlauf sie. Hängen an der Stelle schon Geräte der Person, änderst du zuerst die Person auf der Seite der Stelle; eine laufende Ausgabe brichst du vorher ab.",
              },
              {
                kind: "text",
                text: "„Für dich offen“ zeigt, wo dein Bereich jetzt etwas tun kann. Aufgaben, die noch auf das Konto warten, zählen dort nicht mit. Über „Angaben ändern“ verschiebst du den ersten Tag, die Fristen rücken mit. Name und Stelle stehen fest, sobald das Konto bestätigt ist. „Aufgabe ergänzen“ und „Entfällt“ gelten nur für diese Person.",
              },
              {
                kind: "text",
                text: "Kommt jemand doch nicht, sagst du den Eintritt ab. Gibt es noch kein Konto, ist die Stelle damit wieder frei. Bei einer Nachfolge bleibt die bisherige Person an der Stelle. Ist das Konto schon bestätigt, bleibt die Person an der Stelle, bis du das Konto in Entra deaktivierst: Dann entsteht ein Austritt. Die Glocke meldet neue Eintritte, einen bevorstehenden ersten Tag, überfällige Aufgaben und ein fehlendes Konto, immer ohne Namen. Geschlossene Eintritte löscht die Werkbank nach 12 Monaten.",
              },
            ],
            links: [{ to: "/bestand/eintritte", label: "Zu den Eintritten" }],
          },
          {
            id: "eintrittsvorlagen",
            title: "Vorlagen für Eintritte",
            roles: [INVENTORY_EDITOR],
            blocks: [
              {
                kind: "text",
                text: "Eine Vorlage legt fest, welche Aufgaben ein neuer Eintritt bekommt, welcher Bereich sie erledigt und wie viele Arbeitstage vor dem ersten Tag sie fällig sind. Drei Vorlagen sind schon da. Du findest sie unter IT-Bestand, Verwaltung, „Vorlagen für Eintritte“.",
              },
              {
                kind: "steps",
                items: [
                  "Klick auf eine Vorlage, um sie zu ändern, oder auf „Neue Vorlage“. „Kopieren“ übernimmt alle Aufgaben in eine neue.",
                  "Mit „Eigene Aufgabe“ ergänzt du, was bei euch dazugehört. Wähl den Bereich und die Frist.",
                  "Hak „Geht erst, wenn es das Konto gibt“ an, wenn die Aufgabe das Konto in Entra braucht. Sie darf dann nicht vor dem Konto fällig sein.",
                  "Unter „Software aufnehmen“ wählst du Software, die eine Nutzerliste hat. Titel und Bereich stehen dann fest.",
                  "Mit den Pfeilen änderst du die Reihenfolge.",
                ],
              },
              {
                kind: "hint",
                text: "Änderungen gelten für neue Eintritte, laufende behalten ihre Aufgaben. „Konto in Entra anlegen“ und „Konto mit der Stelle verbinden“ gehören in jede Vorlage. Arbeitstage sind Montag bis Freitag, Feiertage berücksichtigt die Werkbank nicht.",
              },
            ],
            links: [{ to: "/bestand/eintrittsvorlagen", label: "Zu den Vorlagen" }],
          },
          {
            id: "eintrittsmails",
            title: "Mails für Eintritte",
            roles: [INVENTORY_EDITOR],
            blocks: [
              {
                kind: "text",
                text: "Am ersten Tag ab 7 Uhr schickt die Werkbank der neuen Person eine Mail an ihr Firmenpostfach, zum Beispiel mit Anleitungen zu VPN und Drucker. Vorher geht nichts hinaus, und ohne bestätigtes Konto wartet die Mail. Die Texte stehen in der Dokumentation, du pflegst sie also nur an einer Stelle.",
              },
              {
                kind: "steps",
                items: [
                  "Wähl unter IT-Bestand, Verwaltung, „Mails für Eintritte“ den Arbeitsbereich der Dokumentation, aus dem die Texte kommen, und den Ticket-Bereich, der als Absender dient.",
                  "Schreib die Anleitungen als Seiten in diesem Arbeitsbereich. Platzhalter wie {Vorname} füllt die Werkbank aus.",
                  "Klick auf der Seite auf „Für Mails freigeben“. Das Fenster zeigt die Mail und was sich seit der letzten Freigabe geändert hat. Freigeben darf, wer die Seite und die Vorlagen für Eintritte bearbeiten darf.",
                  "Klick in „Vorlagen für Eintritte“ auf „Mail einrichten“ und nimm die Seiten auf. Je Seite wählst du „Im Text“ oder „Als PDF im Anhang“. Hängt sie an einer Aufgabe, bekommen sie nur Personen mit dieser Aufgabe.",
                ],
              },
              {
                kind: "text",
                text: "Reihenfolge und Auswahl gelten für neue Eintritte. Eine neu freigegebene Seite gilt sofort auch für laufende. Ändert jemand die Seite, zeigen Mails weiter den freigegebenen Stand. Verschickte Mails bleiben, wie sie sind.",
              },
              {
                kind: "text",
                text: "Im Eintritt siehst du unter „Mails“ den Stand und die Vorschau, nach dem Verschicken den Text. Klappt es nicht, meldet das die Glocke, und die Werkbank versucht es noch einige Male. Danach oder zwischendurch hilft „Jetzt verschicken“. Bricht der Versand mittendrin ab oder ist eine Seite nicht mehr freigegeben, entscheidest immer du, ob die Mail hinausgeht. Sind Konto, Lizenz und Geräte bereit, kannst du dort auch der Führungskraft eine kurze Info schicken. Von selbst geht sie nie.",
              },
              {
                kind: "text",
                text: "Mit einem Ticket-Bereich als Absender kommen Name, Postfach und Signatur von dort, und eine Antwort wird dort ein Ticket. Ohne Bereich schickt der allgemeine Mailserver der Werkbank die Mail, Antworten ergeben dann kein Ticket. Logo, Farbe und Fußzeile kommen aus „Verwaltung › Allgemein“.",
              },
              {
                kind: "hint",
                text: "Zugangsdaten gehören in keine Mail, gib sie persönlich weiter. Findet die Werkbank auf einer Seite etwas, das danach aussieht, lässt sie sich nicht freigeben. Verlass dich nicht darauf: Sie erkennt nicht alles.",
              },
            ],
            links: [{ to: "/bestand/eintrittsmails", label: "Zu den Einstellungen" }],
          },
        ],
      },
      {
        title: "Austritte",
        roles: [
          INVENTORY_READER,
          INVENTORY_EDITOR,
          LICENSE_READER,
          LICENSE_MANAGER,
          SOFTWARE_READER,
          SOFTWARE_MANAGER,
        ],
        topics: [
          {
            id: "austritte",
            title: "Austritte",
            blocks: [
              {
                kind: "text",
                text: "Deaktiviert oder löscht Entra ein Konto, legt die Werkbank einen Austritt für die Person an. Darin steht alles, was noch an ihr hängt: Stelle, Geräte, Lizenz, Kontingent und Software. Jeder Bereich erledigt seinen Teil. Sind alle Teile erledigt, schließt sich der Austritt von selbst.",
              },
              {
                kind: "steps",
                items: [
                  "Öffne „Austritte“ und klick auf die Person. „Für dich offen“ zeigt nur, wo dein Bereich noch etwas zu tun hat.",
                  "Stelle: „Stelle frei machen“ oder „Vorerst so lassen“. Ein geplantes Lizenzpaket bleibt für die Nachfolge an der Stelle.",
                  "Geräte: Wähle je Gerät „Zurück“ oder „Fehlt“ und schließ dann die Rückgabe ab. Zustand, Raum und Zubehör trägst du in der Rückgabe selbst ein.",
                  "Lizenz: Nimm die Person in Entra aus der Lizenzgruppe. Der stündliche Abgleich hakt es ab.",
                  "Kontingent und Software: Nimm die Person mit einem Klick aus allen Kontingenten oder Nutzerlisten. Folgt eine Nutzerliste der Gruppe, ändert sie sich nur über Entra.",
                ],
              },
              {
                kind: "hint",
                text: "Ist es kein Austritt, zum Beispiel eine längere Abwesenheit? Klapp unten „Kein Austritt“ auf und trag kurz den Grund ein, ohne Angaben zu Gesundheit oder Familie. Eine noch nicht begonnene Rückgabe entfällt, außer die Stelle ist schon frei. Wird das Konto wieder aktiv, schließt sich der Austritt von selbst. Wird es gelöscht, öffnet er sich wieder.",
              },
              {
                kind: "text",
                text: "Du kannst auch wie gewohnt in deinem Bereich arbeiten, etwa die Stelle neu besetzen: Der Austritt merkt es. Ein fehlendes Gerät bleibt als „nicht zurückgegeben“ vermerkt. Solange der Austritt offen ist, gibt es zur Person keine einzelnen Meldungen im Abgleich der Lizenzverwaltung und bei „Konten ohne Stelle“. Einzelheiten siehst du nur zu deinem Bereich. Wer nur eine Lizenz hat, aber weder Stelle, Geräte, Kontingent noch Software, bekommt keinen Austritt, sondern bleibt im Abgleich. Geschlossene Austritte löscht die Werkbank nach 12 Monaten.",
              },
            ],
            links: [{ to: "/bestand/austritte", label: "Zu den Austritten" }],
          },
        ],
      },
      {
        title: "Vorgänge",
        roles: [INVENTORY_READER, INVENTORY_EDITOR],
        topics: [
          {
            id: "vorgaenge",
            title: "Vorgänge und NinjaOne",
            blocks: [
              {
                kind: "text",
                text: "PCs und Notebooks gleicht die Werkbank alle 30 Minuten mit NinjaOne ab. Ein Gerät erkennt sie an seiner Kennung in NinjaOne, sonst an der Seriennummer. Welche Organisationen und Geräterollen dabei berücksichtigt werden, legt ein Admin in der Verwaltung fest. Hostname und technische Daten (unter anderem Prozessor, Arbeitsspeicher und Laufwerke) kommen aus NinjaOne; du siehst sie beim Gerät im Reiter „Technik“ als kurze Liste. Seriennummer, Hersteller und Modell stehen dort nicht noch einmal, sie stehen oben auf der Seite.",
              },
              {
                kind: "text",
                text: "Für Lenovo-Geräte holt die Werkbank einmal am Tag die technischen Daten von Lenovo (PSREF), wenn ein Admin das in der Verwaltung bei NinjaOne eingeschaltet hat. Im Reiter „Technik“ stehen sie unter den Werten aus NinjaOne im Teil „Lenovo PSREF“ mit dem Namen des Modells: Eckdaten, die NinjaOne nicht kennt (etwa Grafik, Kamera, WLAN, Garantie ab Werk und Support-Ende bei Lenovo), alle Merkmale zum Aufklappen und ein Link zur Lenovo-Seite. Mit „Bei PSREF abrufen“ holst du die Daten sofort neu, je Modell einmal pro Minute. Als Modell muss der Maschinentyp stehen, zum Beispiel 10T700BTGE; bei Rechnern liefert NinjaOne ihn von selbst. Monitore meldet NinjaOne ohne Maschinentyp; ist der Abruf der Garantie eingeschaltet, liefert Lenovo den Maschinentyp zur Seriennummer, und die Werkbank holt die Daten dann auch für Monitore. Fehlt er noch, fragt der Knopf für PSREF zuerst bei Lenovo nach; klappt das nicht, steht der Grund im Abschnitt „Garantie“. Klappt ein Abruf nicht, steht darunter der Grund.",
              },
              {
                kind: "text",
                text: "Die Garantie von Lenovo-Geräten fragt die Werkbank einmal pro Woche bei Lenovo ab, wenn ein Admin das in der Verwaltung unter „Lenovo“ eingeschaltet hat. Gesendet wird nur die Seriennummer. Im Reiter „Technik“ steht der Abschnitt „Garantie“: oben, bis wann sie läuft, darunter die einzelnen Garantien mit Art, Beginn und Ende (abgelaufene in grau), Liefer- und Kaufdatum laut Lenovo. Unter „Details zur Abfrage“ steht, was Lenovo zum Produkt meldet. Mit „Jetzt bei Lenovo abfragen“ oben rechts holst du die Daten sofort. Fehlt im Bestand das Kaufdatum, trägt die Werkbank das von Lenovo ein und vermerkt das im Verlauf; ein vorhandenes Kaufdatum bleibt. In der Hardware-Liste zeigt die Spalte „Garantie bis“ das Ende; unter „Weitere Filter“ findest du „Garantie“ mit „endet in 90 Tagen“, „läuft“, „abgelaufen“ und „keine Daten bei Lenovo“, und unter „Sortieren“ lässt sich nach „Garantie bis“ sortieren.",
              },
              {
                kind: "text",
                text: "Unter „Vorgänge“ landet, was eine Entscheidung braucht: ein neues Gerät in NinjaOne, ein Gerät, das dort nicht mehr auftaucht, eine Rückgabe aus dem Verleih oder ein überfälliger Verleih. Neben der Überschrift siehst du, wann zuletzt abgeglichen wurde. In der Zeile darunter suchst du nach Nummer, Titel, Gerät oder Seriennummer und wählst den Status und die Art, zum Beispiel nur Rückgaben. Die Vorgänge stehen in einer Tabelle mit Nummer, Titel, Art, Eingang, Bearbeiter und Status. Ein Klick auf eine Zeile öffnet den Vorgang in einem Fenster, die Liste bleibt dahinter stehen: links steht, worum es geht, mit Angaben und Verlauf, rechts die Entscheidung. Mit ↑↓ oder „Vorige“ und „Nächste“ blätterst du, Esc oder Zurück im Browser schließt das Fenster. Die Adresse zeigt auf den geöffneten Vorgang, du kannst ihn also weitergeben. Nach einer Entscheidung springt das Fenster zum nächsten Vorgang. Jede Möglichkeit steht auf einer Karte, die sagt, was sie bewirkt. Es werden zuerst 50 Vorgänge gezeigt, mit „Weitere 50 anzeigen“ kommen weitere dazu. Neben der Suche wählst du unter „Sortieren“ und „Gruppieren“ die Reihenfolge und Gruppen nach Art, Status oder Bearbeiter; am PC sortiert auch ein Klick auf eine Spaltenüberschrift. Mit den Kästchen oder „Angezeigte wählen“ markierst du mehrere Vorgänge und übernimmst sie auf einmal oder setzt ihren Status auf „neu“ oder „in Bearbeitung“; abgeschlossene werden übersprungen. Entscheiden geht weiter nur einzeln. „Excel-Export“ lädt alle Treffer, „Auswahl exportieren“ nur die angehakten. Auf dem Handy steht je Vorgang eine kurze Zeile, das Fenster füllt dann den Bildschirm. Beim Verleih stehen Liste und Ansicht nebeneinander, schmal erst die Liste und gewählt die Ansicht mit „Zur Liste“. Wenn du den Bestand pflegst, stehen offene Vorgänge als Aufgabe auf deiner Startseite, und das Symbol „Bestand“ in der Bereichsleiste bekommt einen Punkt.",
              },
              {
                kind: "steps",
                items: [
                  "Wähle unter „Vorgänge“ einen Vorgang.",
                  "Wähle bei einem neuen Gerät: einer Stelle zuordnen, einem Arbeitsplatz zuordnen, ins Lager, „Ist dasselbe Gerät“ oder nicht in den Bestand aufnehmen. Such je nach Wahl Stelle, Arbeitsplatz, Raum oder das vorhandene Gerät: Tippe ein paar Buchstaben oder Ziffern (Nummer, Name der Person, Raum, Hostname oder Seriennummer) und wähle den Treffer. Mit „Ändern“ wählst du neu.",
                  "Tippe unten auf den Knopf, zum Beispiel „Zuordnen“. Die Werkbank legt das Gerät an oder verknüpft es, danach geht es mit dem nächsten Vorgang weiter. Nachgefragt wird nur, was sich nicht einfach zurücknehmen lässt, zum Beispiel „Nicht aufnehmen“.",
                ],
              },
              {
                kind: "hint",
                text: "Steht oben „Möglicherweise dasselbe Gerät“, gehört der Hostname schon zu einem Gerät im Bestand. Das passiert zum Beispiel nach einem Mainboardtausch. Dann ist „Ist dasselbe Gerät“ meist richtig.",
              },
              {
                kind: "text",
                text: "Neue Monitore liest die Werkbank aus NinjaOne mit. Hängt ein neuer Monitor an einem PC mit Arbeitsplatz, kommt er direkt an diesen Arbeitsplatz. Hängt er an einem Notebook, entsteht ein Vorgang „Neuer Monitor“: Der Arbeitsplatz ist schon vorgeschlagen, du bestätigst ihn, ordnest den Monitor der Stelle zu oder übernimmst ihn nicht. Wechselt ein bekannter Monitor den Rechner, steht das nur im Verlauf. Fehlt ein Gerät in NinjaOne, wählst du: ausmustern (Grund, Verbleib und Datum trägst du gleich im Fenster ein), verloren oder gestohlen, oder prüfen. Taucht das Gerät wieder auf, schließt die Werkbank den Vorgang selbst. Entscheiden dürfen nur Bearbeiterinnen und Bearbeiter des IT-Bestands.",
              },
            ],
            links: [{ to: "/bestand/vorgaenge", label: "Zu den Vorgängen" }],
          },
          {
            id: "statistik",
            title: "Statistik",
            blocks: [
              {
                kind: "text",
                text: "„Statistik“ zeigt den ganzen IT-Bestand auf einen Blick. Je Thema gibt es eine Karte: Geräte, Stellen & Arbeitsplätze, laufende Vorgänge, Software, Netz, Racks, Anschlüsse & Kabel und Access Points. Du siehst die Karten, deren Listen du öffnen darfst. Darunter steht dasselbe je Standort.",
              },
              {
                kind: "steps",
                items: [
                  "Klick auf eine Zahl: Sie öffnet die passende Liste, schon gefiltert.",
                  "Wähl oben einen Standort oder einen Pflegebereich. „Meine Bereiche“ zeigt alles, was dir freigegeben ist. Themen ohne Pflegebereich, zum Beispiel Geräte und Software, sind dann ausgeblendet.",
                  "Unter „Planung“ siehst du, welches Netz voll läuft, in welchem Raum noch Platz und Anschlüsse frei sind und was ausfällt, wenn eine USV oder ein Switch ausfällt.",
                  "Unter „Geräte im Detail“ wertest du die Geräte nach Art, Standort, Alter, Betriebssystem, Verleih und Ausmusterung aus. Ein Klick auf einen Balken bei Art oder Standort filtert, ein zweiter hebt das wieder auf.",
                  "„Drucken oder als PDF“ druckt den gewählten Bereich ohne Menüs.",
                ],
              },
              {
                kind: "terms",
                items: [
                  [
                    "Freie Anschlüsse",
                    "Anschlüsse an Switches, an denen kein Kabel eingetragen ist. Ein Switch ganz ohne eingetragene Kabel zählt nicht als frei, sondern steht für sich.",
                  ],
                  [
                    "Voll in etwa",
                    "So lange reichen die freien Adressen, wenn es weitergeht wie im letzten halben Jahr. Die Werkbank braucht dafür drei Monate Verlauf.",
                  ],
                  [
                    "Erneuerung fällig",
                    "Geräte, die älter sind als die Nutzungsdauer ihrer Art. Die Nutzungsdauer trägst du in den Stammdaten bei den Hardware-Arten ein; ohne sie ist nichts fällig.",
                  ],
                ],
              },
              {
                kind: "hint",
                text: "Das Alter rechnet die Werkbank aus dem Anschaffungsdatum am Gerät. Fehlt es, nimmt sie bei Monitoren das Baujahr aus NinjaOne, sonst zählt das Gerät als „unbekannt“. Das Anschaffungsdatum trägst du beim Gerät unter „Bearbeiten“ ein.",
              },
            ],
            links: [{ to: "/bestand/statistik", label: "Zur Statistik" }],
          },
        ],
      },
      {
        title: "Bestand",
        roles: [INVENTORY_READER, INVENTORY_EDITOR],
        topics: [
          {
            id: "hardware",
            title: "Hardware im Überblick",
            blocks: [
              {
                kind: "text",
                text: "Unter „Hardware“ steht zu jedem Gerät, bei wem es ist, wo es steht und bis wann die Garantie läuft. PCs und Notebooks heißen nach ihrem Hostnamen, das Modell steht darunter. Ist kein Hostname eingetragen, steht dort die Bezeichnung, wie bei allen anderen Geräten. Ein Symbol zeigt die Art. Die Suche findet Geräte über Bezeichnung, Person, Stelle, Arbeitsplatz, Raum, Seriennummer, Inventurnummer, Hostname, Art und Modell. Neben der Suche filterst du nach Abteilung, Garantie, Art und Standort. Es werden zuerst 50 Geräte gezeigt, darunter kommst du mit „Weitere anzeigen“ zu den nächsten; die Suche durchsucht immer den ganzen Bestand.",
              },
              {
                kind: "text",
                text: "Über der Liste wählst du, welche Geräte du siehst, mit der Anzahl daneben: „Im Bestand“, „In Benutzung“, „Frei“, „Verliehen“, „Ausgemustert“ oder „Alle“. „Frei“ sind nur Geräte, die du wirklich vergeben kannst: niemandem zugeordnet, nicht verliehen, nicht für eine Ausgabe reserviert, in keinem Rack und ohne offenen Punkt.",
              },
              {
                kind: "text",
                text: "Gleich hinter dem Gerät steht die Abteilung, die es nutzt. Du trägst sie nicht am Gerät ein: Sie kommt von der Stelle oder vom Arbeitsplatz, bei verliehenen Geräten von der Stelle der Person und bei Geräten im Rack von der zuständigen Abteilung. Teilen sich mehrere Abteilungen einen Arbeitsplatz, stehen alle da. Freie Geräte zeigen einen Strich. „Ohne Abteilung“ heißt: Das Gerät ist vergeben, aber an der Stelle, am Pool-Arbeitsplatz oder im Rack fehlt die Abteilung. Geräte, die nur einen Raum haben, etwa ein Drucker im Flur, haben keine Abteilung.",
              },
              {
                kind: "text",
                text: "Ist etwas offen, steht es ganz oben unter „zu klären“: Rückgaben, die überfällig sind, Geräte, die NinjaOne nicht mehr meldet, und Rückgaben, die noch zu prüfen sind. Gleiche Fälle stehen in einer Zeile. Mit „29 zeigen“ siehst du in der Liste nur diese Geräte, mit „Filter aufheben“ wieder alle. Geklärt wird ein Punkt wie bisher im Verleih oder im Vorgang; auf der Seite des Geräts führt ein Knopf dorthin.",
              },
              {
                kind: "text",
                text: "Die Seite eines Geräts beginnt mit dem Wichtigsten: Stand, Nummern zum Kopieren und Standort. Im Reiter „Überblick“ siehst du, bei wem es ist (Arbeitsplatz, Stelle, Person), was daran angeschlossen ist, die Garantie und den Raum auf dem Grundriss. Der Reiter „Technik“ zeigt die Daten aus NinjaOne und von Lenovo. Im „Verlauf“ steht nach Tagen, wer wann was geändert hat, mit dem Wert vorher und nachher.",
              },
              {
                kind: "text",
                text: "Mehrere Geräte auf einmal: Hake sie in der Liste an oder wähle „Angezeigte wählen“ und danach „Alle Treffer wählen“. Mit „Bearbeiten“ setzt du für alle denselben Raum, dieselbe Art, dasselbe Modell oder dasselbe Anschaffungsdatum, mit „Ausmustern“ musterst du sie zusammen aus. Im selben Fenster siehst du vorher, was sich ändert und was nicht geht, zum Beispiel ein verliehenes Gerät; die übrigen werden trotzdem bearbeitet. Jedes Gerät bekommt den Eintrag in seinem Verlauf.",
              },
              {
                kind: "text",
                text: "„Excel-Export“ im Menü „…“ über der Liste lädt alle Geräte, die zu Suche und Filter passen, in der Reihenfolge der Liste; „Auswahl exportieren“ nur die angehakten. Unter „Sortieren“ und „Gruppieren“ neben der Suche ordnest du die Liste, zum Beispiel nach Abteilung, Art oder Standort gruppiert. Am PC sortiert auch ein Klick auf eine Spaltenüberschrift, und die Spaltenbreiten ziehst du am Rand der Überschrift. Deine Wahl steht in der Adresse und bleibt an deinem Konto gemerkt.",
              },
              {
                kind: "hint",
                text: "Auf schmalen Bildschirmen wird die Liste zu Karten: oben das Gerät, darunter die Angaben mit ihrer Bezeichnung.",
              },
            ],
            links: [{ to: "/bestand/hardware", label: "Zur Hardware" }],
          },
          {
            id: "erfassen",
            title: "Gerät erfassen und ändern",
            roles: [INVENTORY_EDITOR],
            blocks: [
              {
                kind: "steps",
                items: [
                  "Tippe unter „Hardware“ auf „Gerät erfassen“. Die Maske öffnet sich als Fenster.",
                  "Trag Bezeichnung und Art ein, auf Wunsch Hersteller und Modell, Seriennummer, Hostname und eine Notiz. Ein PC oder Notebook heißt danach in allen Listen nach seinem Hostnamen.",
                  "Hat das Gerät schon einen Aufkleber mit Inventurnummer, trag sie gleich mit ein.",
                  "Den Raum und bei „Zugeordnet zu“ eine Stelle oder einen Arbeitsplatz wählst du über die Suche: Tippe Nummer, Name, Person oder Raum und wähle aus der Liste. Beides ist freiwillig.",
                  "Vergleiche die Inventurnummer mit dem Aufkleber und tippe auf „Gerät anlegen“. Hast du mehrere, nimm „Anlegen und nächstes erfassen“; das Fenster bleibt dann offen. Später lässt sich die Nummer nur mit einer Rückfrage ändern.",
                ],
              },
              {
                kind: "text",
                text: "Eine Seriennummer und eine Inventurnummer gehören immer zu genau einem Gerät. Ist eine Nummer schon vergeben, nennt die Werkbank das Gerät, bei dem sie steht.",
              },
              {
                kind: "text",
                text: "Auf der Seite eines Geräts änderst du mit „Bearbeiten“ die Angaben. Wem es gehört, änderst du schneller mit „Zuordnen“ oder „Zuordnung ändern“ unter „Bei wem“: Wähle Stelle, Arbeitsplatz oder „Niemandem“. Ist das Gerät verliehen oder für eine Ausgabe reserviert, geht das erst danach. „Inventurnummer ändern“ steht im Menü „…“ neben „Bearbeiten“: Die Werkbank fragt nach, bevor sie die Nummer setzt, ändert oder – bei leerem Feld – entfernt.",
              },
            ],
          },
          {
            id: "ausmustern",
            title: "Gerät ausmustern",
            roles: [INVENTORY_EDITOR],
            blocks: [
              {
                kind: "text",
                text: "Geräte werden nicht gelöscht, sondern ausgemustert. So bleiben Inventurnummer, Seriennummer und Verlauf für Inventur und Nachweise erhalten.",
              },
              {
                kind: "steps",
                items: [
                  "Öffne im Gerät das Menü „…“ neben „Bearbeiten“ und wähle „Ausmustern“.",
                  "Wähle Grund, Verbleib und Datum. Verbleib ist entsorgt, verkauft oder abgegeben, an Leasing zurück oder beim Hersteller.",
                  "Bestätige bei Geräten mit Datenträger (zum Beispiel Notebook und PC), dass er gelöscht oder vernichtet ist. Ohne diesen Haken geht es nicht weiter.",
                  "Trag auf Wunsch eine Notiz ein, etwa die Nummer des Entsorgungsnachweises.",
                  "Tippe auf „Gerät ausmustern“ und bestätige.",
                ],
              },
              {
                kind: "hint",
                text: "Versehentlich ausgemustert? Im Gerät „Wieder in Betrieb nehmen“ tippen. Auch das steht im Verlauf.",
              },
            ],
          },
          {
            id: "stellen",
            title: "Stellen",
            blocks: [
              {
                kind: "text",
                text: "Einmal in der Stunde prüft die Werkbank alle Personen an Stellen und in offenen Verleihen gegen Entra. Ändert sich dort der Name oder der Anmeldename, übernimmt sie das und schreibt es in den Verlauf. Ist ein Konto deaktiviert oder gelöscht, entsteht ein Austritt mit allem, was an der Person hängt. Mehr dazu unter „Austritte“.",
              },
              {
                kind: "text",
                text: "Unter „Stellen“ siehst du je Stelle die Person, ihren Arbeitsplatz mit Raum und die Arten ihrer Geräte. Geräte an geteilten Arbeitsplätzen zählen in der Liste nicht mit. Mit den Filtern „Besetzt“, „Unbesetzt“ und „Wechsel steht an“ grenzt du die Liste ein, unter „Weitere Filter“ auch nach Abteilung. Hardware und Arbeitsplätze hängen an der Stelle, nicht an der Person. Die Stellen teilt sich der IT-Bestand mit der Lizenzverwaltung (gemeinsamer Stellenplan); Bezeichnung, Abteilung, Beschäftigungsgruppe, Person und Notiz gelten in beiden Bereichen.",
              },
              {
                kind: "text",
                text: "Wechselst oder entfernst du die Person einer Stelle, erscheinen in der Maske ihre Geräte. Je Gerät wählst du „zurückgeben“, „bleibt hier“ (die neue Person übernimmt es, oder es bleibt an der freien Stelle) oder „geht mit“ zu einer anderen Stelle der Person. Nichts ist vorausgewählt, und ohne Wahl lässt sich nicht speichern. „Zurückgeben“ legt sofort eine Rückgabe für die bisherige Person an, auch wenn ihr Konto noch aktiv ist; läuft für sie schon eine, kommt das Gerät dort dazu. Arbeitsplätze und das geplante Lizenzpaket bleiben an der Stelle. Hat die bisherige Person Software-Zugänge, nennt ein Hinweis sie mit einem Link zur Nutzerliste. Die Werkbank ändert sie nicht, denn vielleicht braucht die Person sie weiter; prüfe sie dort. Läuft für die Person ein Austritt, klärt der die Zugänge, und der Hinweis entfällt. Bei einem Namen ohne Konto fragt die Werkbank nicht nach.",
              },
              {
                kind: "text",
                text: "Stellen ohne Konto in Entra, an denen weder ein Arbeitsplatz noch Hardware hängt, sind für den IT-Bestand leer und deshalb ausgeblendet, zum Beispiel freie Stellen oder Stellen von Personen ohne Konto. Mit „Ausgeblendete zeigen“ in der Filterleiste (am Handy unter „Weitere Filter“) siehst du sie. Der Filter „Unbesetzt“ und eine Suche ohne Treffer weisen dich darauf hin; die Zahl dahinter sagt, wie viele es sind.",
              },
              {
                kind: "text",
                text: "Oben steht, was zu klären ist: Das Konto der Person ist deaktiviert oder gelöscht, die Person steht nicht in der letzten Personalliste, oder in höchstens 14 Tagen beginnt jemand, und die Stelle hat weder Arbeitsplatz noch Gerät und auch keine laufende Ausgabe. Neue und gerade erst besetzte Stellen vergleicht erst der nächste Abgleich mit der Personalliste. Gleiche Fälle sind zusammengefasst; „12 zeigen“ filtert die Liste darauf. Auf der Seite der Stelle führt der Knopf dorthin, wo du es klärst, etwa zum Austritt oder Eintritt.",
              },
              {
                kind: "text",
                text: "Die Liste sortierst und gruppierst du neben der Suche, zum Beispiel nach Abteilung oder danach, ob eine Stelle besetzt ist. Mehrere Stellen hakst du an: „Bearbeiten“ setzt für alle dieselbe Abteilung, „Löschen“ entfernt sie. Stellen, an denen noch Hardware hängt, werden dabei übersprungen. Vorher zeigt ein Fenster, was passiert. „Excel-Export“ lädt alle Treffer, „Auswahl exportieren“ nur die angehakten.",
              },
              {
                kind: "text",
                text: "Die Seite einer Stelle zeigt im „Überblick“ alles zusammen. Unter „Geräte“ stehen zwei Teile: „Gehört zur Stelle“ sind Geräte, die der Stelle selbst zugeordnet sind. „Steht am Arbeitsplatz“ sind Geräte an ihren Arbeitsplätzen, bei geteilten mit dem Hinweis, mit wie vielen weiteren Stellen. Mit „Gerät zuordnen“ gibst du ein freies Gerät der Stelle oder einem ihrer Arbeitsplätze; das sehen nur Bearbeiterinnen und Bearbeiter des IT-Bestands. „Zuständig für“ nennt Software, Laufwerke, Teams, Konten ohne Stelle und M365-Einstellungen, für die die Stelle eingetragen ist, soweit du sie sehen darfst. Darunter stehen die Software der Person und Geräte, die sie ausgeliehen oder vorgemerkt hat; beides gehört der Person, nicht der Stelle. Welche Software es ist, siehst du nur mit Leserecht für Software. Hast du Zugang zu den Tickets, siehst du auch die Tickets der Person, offene zuerst.",
              },
              {
                kind: "text",
                text: "Im „Überblick“ einer Stelle steht auch der Block „Lizenz“: welches Microsoft-365-Paket für die Stelle geplant ist, in welcher Lizenzgruppe die Person in Entra ist, welche Dienste das Paket hat und ob Planung und Entra zusammenpassen. Es ist dieselbe Stelle wie in der Lizenzverwaltung; plant sie nichts und steht die Person in einem Kontingent, zeigt der Block das Kontingent. Den Block siehst du, wenn du den IT-Bestand lesen darfst; den Verweis in die Lizenzverwaltung nur als Lizenz-Verwalter.",
              },
              {
                kind: "steps",
                items: [
                  "Tippe unter „Stellen“ auf „Stelle anlegen“. Die Maske öffnet sich als Fenster.",
                  "Trag die Bezeichnung ein und wähle auf Wunsch die Abteilung.",
                  "Tippe unter „Wer besetzt die Stelle?“ mindestens zwei Buchstaben des Namens oder Anmeldenamens und wähle die Person aus der Liste. Ist die Stelle frei, lass das Feld leer.",
                  "Tippe auf „Stelle anlegen“. Die Nummer vergibt die Werkbank.",
                ],
              },
              {
                kind: "text",
                text: "Anlegen und ändern dürfen nur Bearbeiterinnen und Bearbeiter des IT-Bestands. Die Personen kommen aus Entra; eine neue Besetzung steht im Verlauf der Stelle. Hat die Person kein Konto, trägst du ihren Namen unter „Name ohne Konto in Entra“ ein. Eine Stelle lässt sich nur löschen, wenn nichts mehr an ihr hängt: keine Hardware, kein Arbeitsplatz, keine Ausgabe, kein Lizenzpaket und keine Zuständigkeit. Dieselbe Regel gilt in der Lizenzverwaltung und beim Abgleich mit der Personalliste. Der Verlauf nennt auch, was die Lizenzverwaltung an der Stelle geändert hat, bei der Besetzung mit alter und neuer Person.",
              },
            ],
            links: [{ to: "/bestand/stellen", label: "Zu den Stellen" }],
          },
          {
            id: "stellenplan-pruefen",
            roles: [INVENTORY_EDITOR],
            title: "Zusammenführung prüfen",
            blocks: [
              {
                kind: "text",
                text: "IT-Bestand und Lizenzverwaltung haben einen gemeinsamen Stellenplan. Beim Update hat die Werkbank nur sicher Zusammengehöriges verbunden; was eine Entscheidung braucht, steht unter „Verwaltung“ › „Zusammenführung prüfen“. Gelöscht wurde nichts.",
              },
              {
                kind: "list",
                items: [
                  "Doppelte Stelle: Dieselbe Person steht vermutlich mehrmals im Stellenplan, mit demselben Konto, einmal mit Konto und einmal nur als Name, als Name mit vertauschtem Vor- und Nachnamen oder mit zwei Konten. Ist ein Name im anderen enthalten (weiterer Vorname oder Doppelname, etwa „Anna Muster“ und „Anna Maria Muster-Beispiel“), schlägt die Werkbank das Paar mit dem Grund „ähnlicher Name“ vor; prüf dann, ob es wirklich dieselbe Person ist. Zusätze in Klammern wie „(Extern)“ zählen beim Vergleich nicht. Führe zusammen; ein Konto in Entra geht dabei vor einem Namen, bei zwei Konten bleibt das der Stelle, die du behältst. Gesucht wird nach jedem Abgleich mit der Personalliste und mit „Doppelte Stellen suchen“.",
                  "Gleiche Person auf mehreren Stellen oder Verknüpfung widerspricht der Person: Wähle die Karte der Stelle, die bleibt, zum Beispiel „ST-011 behalten“, und führe zusammen. Geräte, Arbeitsplätze, Ausgaben, Pakete und Verlauf wandern mit.",
                  "Kostenstelle ohne Abteilung: Wähle die Abteilung (gilt für alle Vorgänge mit derselben Kostenstelle), auf Wunsch merkt sich die Werkbank die Kostenstelle. Mehrere auf einmal über die Auswahl und „Abteilung zuordnen“. Wird eine Stelle gelöscht, verschwindet sie aus den Vorgängen; ein Vorgang ohne Stelle ist dann erledigt.",
                  "Kontingente ohne Abteilung: Benenn die neu angelegte Abteilung um oder gib die Kontingente einer vorhandenen.",
                  "Passt alles, wähle „Bewusst so lassen“ mit einem Grund.",
                ],
              },
            ],
            links: [{ to: "/bestand/stellen/zusammenfuehrung", label: "Zur Zusammenführung" }],
          },
          {
            id: "personalliste",
            roles: [INVENTORY_EDITOR],
            title: "Abgleich mit der Personalliste",
            blocks: [
              {
                kind: "text",
                text: "Mit der Personalliste hältst du den gemeinsamen Stellenplan von IT-Bestand und Lizenzverwaltung aktuell; den Abgleich gibt es in beiden Bereichen, er ist derselbe. Personen ohne Konto in Entra stehen mit ihrem Namen auf der Stelle, Zeilen ohne Namen werden freie Stellen; nur doppelte Namen lässt die Werkbank weg. Die Datei wird nur gelesen und nicht gespeichert. Gelöscht wird nur, was du bei den Stellen außerhalb der Liste ausdrücklich wählst.",
              },
              {
                kind: "steps",
                items: [
                  "Öffne unter „Verwaltung“ den „Abgleich Personalliste“ und zieh die Excel-Datei in die Fläche oder wähle sie aus.",
                  "Prüf, welche Blätter übernommen werden und als was jede Spalte zählt.",
                  "Ordne die Kostenstellen den Abteilungen zu. Hat sich nur der Name einer Abteilung geändert (zum Beispiel „EDV“ heißt jetzt „IT“), schlägt die Werkbank vor, sie umzubenennen. „Entspricht einer Abteilung“ merkt sich, dass die Kostenstelle zu einer Abteilung mit anderem Namen gehört. Sonst legt die Werkbank eine neue Abteilung an. Namen mit mehr als 80 Zeichen kürzt sie und hängt bei gleichem Anfang eine Zahl an, zum Beispiel „(2)“; umbenennen kannst du die Abteilung danach in den Stammdaten.",
                  "Sieh dir die Vorschau an und entscheide, was offen ist: bei nicht eindeutigen Namen das richtige Konto, bei jedem Wechsel, was passieren soll.",
                  "Wähle „Abgleich übernehmen“.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Hat eine Person noch keine Stelle, besetzt sie eine freie Stelle mit gleicher Abteilung und Bezeichnung; gibt es keine, legt die Werkbank eine neue an. Die Bezeichnung ist die Beschäftigungsgruppe, sonst die Kostenstelle.",
                  "Bezeichnungen vorhandener Stellen überschreibt der Abgleich nie. Weicht die Liste ab, steht nur ein Hinweis in der Vorschau.",
                  "Wechsel: Die Person sitzt auf einer Stelle einer anderen Abteilung. Nichts ist vorausgewählt; du wählst „anpassen“ (die Stelle bekommt die neue Abteilung, die Geräte bleiben bei der Person), „auf freie Stelle umsetzen“, „neue Stelle anlegen“ oder „So lassen“. Beim Umsetzen wählst du je Gerät: zurückgeben, an der alten Stelle lassen oder zur neuen Stelle mitgeben. Vorher lässt sich der Abgleich nicht übernehmen; das gilt auch bei „Person entfernen“.",
                  "Wählst du bei einem nicht eindeutigen Namen ein Konto, merkt sich die Werkbank das für den nächsten Abgleich. Die gemerkten Zuordnungen gelten auch in der Lizenzverwaltung.",
                  "Stellen, die nicht in der Liste stehen (mit Konto, nur mit Namen oder frei), zeigt die Vorschau vollständig unter „Nicht in der Personalliste“. Ohne Entscheidung bleiben sie. Je Stelle oder für alle angezeigten wählst du „Person entfernen“ (die Stelle wird frei), „Stelle löschen“ (nur ohne Geräte, Arbeitsplätze, Ausgaben, Pakete und Zuständigkeiten) oder „Nicht in der Liste erwartet“, etwa für Funktionskonten und Externe; die erscheinen danach nicht mehr.",
                  "Namen vergleicht der Abgleich ohne Reihenfolge („Muster, Max“ ist „Max Muster“). Findet er für eine Zeile kein Konto, sitzt die Person aber mit Konto auf einer Stelle, nimmt er diese Stelle. Nach dem Übernehmen sucht die Werkbank doppelte Stellen; neue Funde stehen unter „Zusammenführung prüfen“.",
                  "Ohne Konto: Gibt es schon eine Stelle mit demselben Namen, bleibt sie; sonst wird eine freie Stelle mit passender Abteilung und Bezeichnung genutzt oder eine neue angelegt. Hat eine Person später ein Konto, besetzt sie beim nächsten Abgleich ihre Stelle.",
                ],
              },
            ],
            links: [{ to: "/bestand/personalliste", label: "Zum Abgleich" }],
          },
          {
            id: "abteilungen",
            title: "Abteilungen",
            blocks: [
              {
                kind: "text",
                text: "Unter „Abteilungen“ siehst du je Abteilung, was sie nutzt und wofür sie zuständig ist: Stellen, Arbeitsplätze und die Arten ihrer Geräte, dazu Netze, VLANs, DNS-Zonen, öffentliche IP-Blöcke, Racks, Infrastruktur, Software, Laufwerke, Teams, Konten ohne Stelle und M365-Einstellungen, soweit du sie sehen darfst. Unter der Liste steht, was keiner Abteilung zugeordnet ist; ein Klick darauf öffnet die passende Liste.",
              },
              {
                kind: "text",
                text: "Ein Klick auf eine Abteilung öffnet ihre Seite. Der „Überblick“ zeigt je Thema eine Zeile mit der Zahl, ein Klick darauf öffnet den passenden Reiter. Oben steht, was zu klären ist. „In … öffnen“ führt in die ganze Liste, schon auf die Abteilung gefiltert.",
              },
              {
                kind: "text",
                text: "Eintragen musst du hier nichts. Die Abteilung steht an der Stelle, am Pool-Arbeitsplatz, am Netz, an der DNS-Zone, am öffentlichen IP-Block, am Rack oder am Infrastruktur-Gerät; die Seite stellt das nur zusammen. Nutzen zwei Abteilungen einen Arbeitsplatz gemeinsam, zählen er und seine Geräte bei beiden. Software, Laufwerke und Teams stehen dort, wenn unter „Zuständigkeiten“ eine Stelle der Abteilung eingetragen ist, Konten ohne Stelle und M365-Einstellungen, wenn dort eine ihrer Stellen gewählt ist. Ist nur eine Person direkt eingetragen, gehört sie zu keiner Abteilung und der Eintrag fehlt.",
              },
              {
                kind: "text",
                text: "Die Kosten der Software sind rein rechnerisch: Preis je Lizenz mal Personen der Abteilung. Rechnungen sind keiner Abteilung zugeordnet.",
              },
              {
                kind: "text",
                text: "Was du sonst nicht sehen darfst, fehlt auch hier, zum Beispiel Netze, Racks, Softwarekosten oder Kontingente. Hast du Zugang zu den Tickets, stehen hier die offenen Tickets der Personen auf den Stellen. Aus Bereichen, die du nicht siehst, nennt die Werkbank nur die Zahl. Verweist eine Seite der Dokumentation auf die Abteilung („/“, dann „Verweis“), steht sie im selben Reiter.",
              },
              {
                kind: "hint",
                text: "„Bearbeiten“ ändert Name, Kürzel und Farbe. Neue Abteilungen legst du unter „Stammdaten“ an, dort löschst du sie auch.",
              },
            ],
            links: [{ to: "/bestand/abteilungen", label: "Zu den Abteilungen" }],
          },
          {
            id: "arbeitsplaetze",
            title: "Arbeitsplätze und Ausstattung",
            blocks: [
              {
                kind: "text",
                text: "Ein Arbeitsplatz steht in einem Raum. Ein Einzelarbeitsplatz gehört zu genau einer Stelle, ein geteilter Arbeitsplatz zu mehreren. Ein Pool-Arbeitsplatz gehört absichtlich keiner Stelle, etwa beim Desk-Sharing, für Gäste oder Schulungen: Er hat einen Zweck aus den Stammdaten und auf Wunsch eine verantwortliche Abteilung, und er zählt nie als „frei“. Die Liste zeigt, wer dort sitzt, welche Arten von Geräten dort stehen und was laut Vorlage fehlt. Mit einer Vorlage zählen auch passende Geräte der Stelle mit, ohne Vorlage nur die Geräte, die dem Arbeitsplatz selbst zugeordnet sind. Du suchst nach Nummer, Raum, Person, Stelle oder Zweck; mit den Filtern findest du zum Beispiel Pool-Arbeitsplätze, freie Plätze, Plätze einer Abteilung oder Plätze, an denen Ausstattung fehlt. Hat ein Pool-Arbeitsplatz eine Abteilung, steht er bei jeder Stelle dieser Abteilung als „Pool der Abteilung“ und im Standort als möglicher Platz (Ring im Grundriss); in der Stellenliste steht „Pool der Abteilung“, wenn die Stelle keinen festen Arbeitsplatz hat. Der Pool-Arbeitsplatz selbst zeigt unter „Wer ihn nutzen kann“ die Stellen seiner Abteilung. Fest zugeordnet wird dabei nichts, und Geräte an Pool-Arbeitsplätzen zählen nicht zur Hardware der Stelle.",
              },
              {
                kind: "text",
                text: "Oben steht unter „zu klären“, an welchen besetzten Arbeitsplätzen etwas fehlt, zusammengefasst nach dem, was fehlt. „12 zeigen“ filtert die Liste darauf. Freie Plätze und Pool-Arbeitsplätze zählen dort nicht mit; du findest sie mit dem Filter „Ausstattung fehlt“.",
              },
              {
                kind: "text",
                text: "Neben der Suche sortierst du die Liste und gruppierst sie nach Typ, Standort, Raum oder Vorlage. Mehrere Arbeitsplätze hakst du an: „Bearbeiten“ setzt für alle denselben Raum (der Platz im Grundriss entfällt dabei) oder dieselbe Vorlage, „Löschen“ entfernt sie. Plätze, an denen noch Hardware hängt, werden übersprungen. „Excel-Export“ lädt alle Treffer, „Auswahl exportieren“ nur die angehakten.",
              },
              {
                kind: "steps",
                items: [
                  "Tippe unter „Arbeitsplätze“ auf „Arbeitsplatz anlegen“. Die Maske öffnet sich als Fenster.",
                  "Such den Raum und wähle ihn; er ist Pflicht. Hat die Etage einen Grundriss, erscheint er gleich darunter: Ein Klick in den Raum setzt den Platz des Arbeitsplatzes. Das ist freiwillig und geht auch später.",
                  "Wähle den Typ: Einzelarbeitsplatz, geteilter Arbeitsplatz oder Pool-Arbeitsplatz. Beim Pool-Arbeitsplatz wählst du den Zweck und auf Wunsch die verantwortliche Abteilung; Stellen gibt es dort nicht. Einen Namen braucht der Arbeitsplatz nicht; er heißt nach seiner Nummer.",
                  "Wähle auf Wunsch eine Vorlage für die Ausstattung.",
                  "Such unter „Stelle hinzufügen“ nach Nummer, Stelle, Person oder Abteilung und wähle den Treffer; bei einem geteilten Arbeitsplatz auch mehrere. Bei einem Pool-Arbeitsplatz entfällt dieser Schritt.",
                  "Tippe auf „Arbeitsplatz anlegen“. Für mehrere hintereinander gibt es „Anlegen und nächsten eintragen“.",
                ],
              },
              {
                kind: "text",
                text: "Die Seite eines Arbeitsplatzes zeigt im „Überblick“ alles zusammen: Geräte, Stellen und Standort. Unter „Geräte und Ausstattung“ vergleicht die Werkbank die Vorlage mit der Hardware am Arbeitsplatz und an seinen Stellen; jedes Gerät zählt nur einmal. Was fehlt, steht oben mit „Zuordnen“: Dort wählst du ein freies Gerät. „Gerät zuordnen“ geht auch ohne Vorlage. Beides sehen nur Bearbeiterinnen und Bearbeiter des IT-Bestands. Umgekehrt ordnest du auf der Geräteseite mit „Zuordnen“ oder „Zuordnung ändern“ zu.",
              },
              {
                kind: "text",
                text: "Hast du Zugang zu den Tickets, stehen im „Überblick“ auch die Tickets der Personen, die dort sitzen: offene zuerst, erledigte eingeklappt. Aus Bereichen, die du nicht sehen darfst, nennt die Werkbank nur die Zahl.",
              },
              {
                kind: "text",
                text: "Oben auf der Seite von Stelle, Arbeitsplatz und Gerät steht, wo sie sich befinden. Im „Überblick“ siehst du den Grundriss: Der Raum ist hervorgehoben, der Platz des Arbeitsplatzes als Punkt markiert. Bei einer Stelle sind es die Räume ihrer Arbeitsplätze; liegen sie auf mehreren Etagen, wählst du die Etage oben. Hat ein Gerät keinen eigenen Raum, zeigt die Werkbank den Ort über seinen Arbeitsplatz oder seine Stelle.",
              },
              {
                kind: "steps",
                items: [
                  "Öffne den Arbeitsplatz. Der Grundriss steht im „Überblick“ unter „Standort“.",
                  "Tippe auf „Platz im Grundriss setzen“ und klick im hervorgehobenen Raum auf die Stelle, an der der Arbeitsplatz steht.",
                  "Ohne Maus: Öffne „Platz mit Zahlen eingeben“ und trag ein, wie weit von links und von oben im Raum der Platz liegt (in Prozent).",
                ],
              },
              {
                kind: "hint",
                text: "Fährst du mit der Maus über einen Platz, siehst du Stellen, Personen und Hardware des Arbeitsplatzes; ein Klick öffnet ihn. Auf Tablet und Handy öffnet das Antippen ein Info-Fenster; mit „Arbeitsplatz öffnen“ kommst du zum Arbeitsplatz. Die Plätze siehst du auch unter „Standorte“. Wechselt der Arbeitsplatz den Raum, entfällt der Platz und du setzt ihn neu. Den Platz setzen dürfen nur Bearbeiterinnen und Bearbeiter des IT-Bestands.",
              },
            ],
            links: [{ to: "/bestand/arbeitsplaetze", label: "Zu den Arbeitsplätzen" }],
          },
          {
            id: "standorte",
            title: "Standorte und Räume ansehen",
            roles: [INVENTORY_READER, INVENTORY_EDITOR, ...LOCATIONS],
            blocks: [
              {
                kind: "text",
                text: "„Standorte“ zeigt, wo etwas steht: Stadt, Standort, Gebäudeabschnitt und Etage, auf der Etage den Grundriss mit seinen Räumen.",
              },
              { kind: "heading", text: "Im Baum finden" },
              {
                kind: "list",
                items: [
                  "Der Pfeil klappt eine Ebene auf oder zu, ein Klick auf den Namen öffnet sie. Das Suchfeld findet Räume, Etagen und Standorte direkt.",
                  "Beim nächsten Mal landest du dort, wo du zuletzt warst.",
                  "„Kompakt“ zeigt je Eintrag eine Zeile, rechts die Zahl der Einträge darunter. „Ausführlich“ zeigt den ganzen Namen und Kennzahlen wie freie Plätze.",
                  "„Alles einklappen“ klappt den Baum zu. Der Knopf oben im Baum blendet ihn ganz aus, „Standortbaum einblenden“ holt ihn zurück. Auf schmalen Bildschirmen öffnest du ihn mit „Standort wechseln“.",
                ],
              },
              { kind: "heading", text: "Auf dem Grundriss" },
              {
                kind: "list",
                items: [
                  "Serverräume und Etagenverteiler sind grün schraffiert und tragen ein Rack-Symbol, Flure sind gelbbraun und gestrichelt, Büros und übrige Räume sind blau. Mit „Räume zeigen“ siehst du nur eine der beiden Arten.",
                  "Ist ein Serverraum oder Etagenverteiler zu klein für seine Nummer, steht sie auf einem Fähnchen daneben. Wählst du einen kleinen Raum, fährt der Grundriss heran; „Alle Räume“ zeigt wieder den ganzen Plan.",
                  "Am Raum steht nur die Nummer. Zeigst du mit der Maus darauf, siehst du Name, Nutzung und Arbeitsplätze.",
                  "Ein Punkt ist ein belegter Arbeitsplatz oder ein Pool-Arbeitsplatz, ein Ring ein freier. Unter „Anzeigen“ blendest du Raumnummern, Arbeitsplätze und Access Points aus und wieder ein; „1 aus“ am Knopf erinnert dich daran.",
                ],
              },
              { kind: "heading", text: "In der Liste der Räume" },
              {
                kind: "list",
                items: [
                  "Die Liste steht unter dem Grundriss: oben die Technikräume, darunter Büros und übrige Räume mit Nutzung, Personen und Plätzen. Ein Punkt ist ein belegter Platz, ein Ring ein freier. Ab 13 Büros sind sie nach Raumnummer gruppiert.",
                  "Zeigst du mit der Maus auf eine Zeile, hebt der Grundriss den Raum hervor.",
                  "„Raum suchen“ findet Name, Beschreibung und Person. Die Auswahl daneben beschränkt auf Räume mit freien Plätzen, mit Geräten oder ohne Geräte. Bei „Mit Geräten“ steht rechts ihre Zahl.",
                  "Ein Klick auf einen Raum zeigt rechts seine Angaben und Arbeitsplätze, auf schmalen Bildschirmen an Stelle der Liste, bei Technikräumen auch die Racks, wenn du „Racks & Kabel“ hast. „Alle Räume“ führt zurück.",
                ],
              },
              { kind: "heading", text: "Wer was sieht" },
              {
                kind: "terms",
                items: [
                  [
                    "Standorte: Lesen",
                    "alle Standorte mit Grundriss, Büros nur mit Nummer. Dasselbe sehen alle mit „Racks & Kabel“.",
                  ],
                  [
                    "Standorte: Verwalten",
                    "dazu Name und Nutzung aller Räume, und du darfst alles ändern",
                  ],
                  ["IT-Bestand: Lesen", "Räume mit Arbeitsplätzen, Personen und Geräten"],
                ],
              },
            ],
            links: [{ to: "/bestand/standorte", label: "Zu den Standorten" }],
            topics: [["it-bestand", "raeume-einzeichnen"]],
          },
          {
            id: "raeume-einzeichnen",
            title: "Standorte anlegen und Räume einzeichnen",
            roles: [INVENTORY_READER, INVENTORY_EDITOR, ...LOCATIONS],
            blocks: [
              {
                kind: "text",
                text: "Standorte und Räume legst du einmal an. Danach stehen sie überall zur Wahl: bei Geräten, Arbeitsplätzen, Netzen und Racks.",
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "list",
                items: [
                  "Das Recht „Standorte: Verwalten“. „IT-Bestand: Bearbeiten“ allein genügt nicht.",
                  "Ein Bild des Grundrisses als PNG, JPEG oder WebP.",
                ],
              },
              {
                kind: "hint",
                text: "Den Grundriss sehen alle ganz, mit allem, was darin steht. Lade keinen hoch, auf dem Namen von Personen stehen.",
              },
              { kind: "heading", text: "Standort und Etage anlegen" },
              {
                kind: "steps",
                items: [
                  "Leg die Stadt unten im Baum unter „Neue Stadt“ an.",
                  "Öffne sie und leg rechts den Standort an, darin den Gebäudeabschnitt und darin die Etage, jeweils unter „Neuer …“.",
                  "Tippe neben dem Namen der Etage auf den Stift („Etage bearbeiten“) und zieh das Bild auf „Grundriss hochladen“. Liegt es quer oder auf dem Kopf, drehst du es unter „Ausrichtung des Grundrisses“.",
                ],
              },
              { kind: "heading", text: "Räume einzeichnen" },
              {
                kind: "steps",
                items: [
                  "Tippe auf „Räume bearbeiten“. Mit zwei Fingern, dem Trackpad oder „+“ und „−“ zoomst du heran.",
                  "Gerader Raum: „Rechteck“ wählen und zwei gegenüberliegende Ecken antippen. Schräger oder verwinkelter Raum: „Ecken“ wählen, sie der Reihe nach antippen, dann „Raum schließen“. Solange „Rechtwinklig“ an ist, bleiben alle Seiten gerade; für schräge Wände schaltest du es aus.",
                  "Prüf die vorgeschlagene Nummer und wähl die „Art des Raums“: „Serverraum“ oder „Etagenverteiler“, wenn dort Racks stehen sollen, „Flur“ für Gänge, sonst „Raum“. Der Raum bekommt gleich die passende Farbe; der orange Rand zeigt nur, welchen du gerade bearbeitest.",
                  "Trag auf Wunsch die Nutzung ein und tippe auf „Raum anlegen“. Sind alle Räume da, tippe auf „Fertig“.",
                ],
              },
              { kind: "heading", text: "Ändern und löschen" },
              {
                kind: "list",
                items: [
                  "Unter „Auswählen“ wählst du einen Raum und ziehst ihn oder seine Punkte. Genauer geht es mit den Feinschritten oder Pfeiltasten.",
                  "„Ecken einzeln ändern“ macht aus einem Rechteck einen Raum mit freien Ecken. Ein kleiner Punkt in der Mitte einer Seite wird zur neuen Ecke, wenn du ihn antippst oder ziehst. Ist „Rechtwinklig“ an, verschiebt er stattdessen die ganze Wand.",
                  "Bei einem kleinen Raum fährt der Grundriss von selbst heran, damit du seine Punkte gut greifen kannst. Ziehst du mit dem Finger, zeigt eine Lupe die Stelle darunter.",
                  "Räume rasten an ihren Nachbarn ein; „Einrasten“ schaltet das aus. Jede Änderung ist sofort gespeichert, „Rückgängig“ nimmt sie zurück, solange du die Räume bearbeitest.",
                  "Verschiebst du einen Raum, wandern seine Arbeitsplätze mit. Änderst du nur die Größe, bleiben sie stehen, und ein Hinweis sagt dir, wenn einer danach außerhalb liegt.",
                  "Nutzung und Art änderst du am Raum neben dem Grundriss, Name und Reihenfolge der Etage unter „Etage bearbeiten“. Stadt, Standort und Abschnitt benennst du dort um, wo du sie geöffnet hast.",
                  "Jeder Standort hat eine Farbe. An ihr erkennst du ihn im Baum der Standorte, bei Hardware, Arbeitsplätzen, Racks, Infrastruktur, Access Points, IP-Adressen, VLANs und Öffentlichen IPs. Die Werkbank sucht sie aus; ändern kannst du sie am Standort unter „Name und Farbe ändern“.",
                  "Löschen lässt sich nur, was leer ist: ein Raum ohne Geräte, eine Etage ohne Räume und so weiter.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Warum lässt sich die Art eines Raums nicht auf „Raum“ stellen?",
                    "Darin steht noch ein Rack. Solange bleibt er Serverraum oder Etagenverteiler.",
                  ],
                  [
                    "Im Namen steht noch die Nutzung, etwa „2.14 - Lager“. Was tun?",
                    "Die Etage zeigt dann einen Hinweis. „Aufteilung ansehen“ zeigt für alle Räume, was sich ändert; nach dem Bestätigen heißt der Raum „2.14“, und „Lager“ steht als Beschreibung daran. Was nicht eindeutig ist, bleibt, wie es ist.",
                  ],
                  [
                    "Wie kommt ein Gerät in einen Raum?",
                    "Wähl den Raum beim Erfassen oder unter „Bearbeiten“ am Gerät. Der „Überblick“ zeigt ihn dort auf dem Grundriss.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/standorte", label: "Zu den Standorten" }],
            topics: [["it-bestand", "racks"]],
          },
          {
            id: "geraete-im-grundriss",
            title: "Geräte frei im Raum platzieren",
            roles: [INVENTORY_READER, INVENTORY_EDITOR, ...RACKS],
            blocks: [
              {
                kind: "text",
                text: "Drucker, Displays, Fernseher oder ein kleiner Switch im Büro: Was direkt in einem Raum oder Flur steht, zeichnest du unter „Standorte“ an seiner Stelle auf dem Grundriss ein.",
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "list",
                items: [
                  "Die Etage hat einen Grundriss, und am Gerät ist ein Raum dieser Etage eingetragen.",
                  "Geräte aus dem IT-Bestand setzt, wer „IT-Bestand“ bearbeiten darf. Infrastruktur-Geräte ohne Rack setzt, wer ihren Bereich unter „Racks & Kabel“ pflegt.",
                ],
              },
              { kind: "heading", text: "Einzeichnen" },
              {
                kind: "steps",
                items: [
                  "Öffne die Etage und tippe auf „Geräte setzen“. Die Zahl im Knopf sagt, wie viele noch fehlen.",
                  "Wähl ein Gerät aus der Liste.",
                  "Tippe auf seine Stelle im Grundriss. Ohne Maus geht es mit „In den Raum setzen“, danach rückst du es mit „Verschieben“ und den Pfeilen zurecht.",
                  "Mach mit dem nächsten weiter oder tippe auf „Fertig“. „Rückgängig“ in der Meldung stellt den alten Stand wieder her.",
                ],
              },
              { kind: "heading", text: "Verschieben und wegnehmen" },
              {
                kind: "list",
                items: [
                  "Tippe auf das eckige Symbol und dann auf „Verschieben“. Ein anderer Raum wird auch am Gerät eingetragen.",
                  "Reichen Kabel eines Infrastruktur-Geräts nicht bis in den neuen Raum, fragt die Werkbank nach, bevor sie sie löst.",
                  "„Vom Grundriss nehmen“ entfernt nur das Symbol. Das Gerät bleibt in seinem Raum.",
                  "Trägst du am Gerät selbst einen anderen Raum ein, ordnest du es jemandem zu oder baust du es in ein Rack ein, verschwindet das Symbol.",
                ],
              },
              {
                kind: "hint",
                text: "PC und Monitor an einem Arbeitsplatz gehören zum Punkt des Arbeitsplatzes, Access Points haben ihren eigenen Platz. Verliehene Geräte stehen nicht im Grundriss. Unter „Anzeigen“ blendest du die Geräte aus.",
              },
            ],
            links: [{ to: "/bestand/standorte", label: "Zu den Standorten" }],
            topics: [["it-bestand", "raeume-einzeichnen"]],
          },
        ],
      },
      {
        title: "Verleih",
        roles: [INVENTORY_READER, INVENTORY_EDITOR],
        topics: [
          {
            id: "verleih",
            title: "Verleih",
            blocks: [
              {
                kind: "text",
                text: "Unter „Verleih“ siehst du, welche Geräte gerade ausgeliehen sind, welche überfällig sind und was zurück ist. Ein Verleih hat eine eigene Nummer (z. B. L-001) und kann mehrere Geräte umfassen. Über der Liste stehen die Zahl der Treffer und „Excel-Export“; unter „Sortieren“ wählst du zum Beispiel „Fällig“ oder „Person“. So geht es auch bei Ausgaben und Rückgaben.",
              },
              {
                kind: "steps",
                items: [
                  "Tippe unter „Verleih“ auf „Neuer Verleih“.",
                  "Tippe unter „Wer leiht aus?“ mindestens zwei Buchstaben des Namens und wähle die Person aus der Liste.",
                  "Bei „Ab“ steht heute. Soll der Verleih erst später beginnen, wähle ein Datum in der Zukunft. Wähle dann das Rückgabedatum und kreuz die Geräte an. Verleihen kannst du Geräte, die keiner Stelle und keinem Arbeitsplatz zugeordnet und nicht schon verliehen sind.",
                  "Tippe auf „Verleihen“. Die Nummer vergibt die Werkbank.",
                ],
              },
              {
                kind: "text",
                text: "Ein Verleih mit Startdatum in der Zukunft ist „Geplant“: Die Geräte sind ab sofort reserviert und lassen sich nicht anders verleihen. Brauchst du sie doch nicht, wählst du beim Verleih die Geräte und „Reservierung aufheben“; dann entsteht kein Vorgang und die Person bekommt keine Nachricht. Am Startdatum wird aus „Geplant“ ein normaler Verleih.",
              },
              {
                kind: "text",
                text: "Die Person bekommt per Mail und Teams eine Nachricht: bei der Ausgabe (bei einem geplanten Verleih am Startdatum), zwei Tage vor dem Rückgabedatum, wenn der Verleih überfällig ist (am Tag danach und dann jede Woche) und wenn alles zurück ist. Darin stehen nur die Verleihnummer und das Datum, keine Gerätedaten. Welche Nachrichten verschickt wurden, steht beim Verleih.",
              },
              {
                kind: "steps",
                items: [
                  "Öffne den Verleih.",
                  "Kreuz die Geräte an, die zurück sind. Einzelne Geräte gehen auch.",
                  "Tippe auf „Rückgabe eintragen“. Für jede Rückgabe entsteht ein Vorgang „Rückgabe prüfen“.",
                  "Wähle im Vorgang „Geprüft, zurück ins Lager“ oder „Defekt oder unvollständig“.",
                ],
              },
              {
                kind: "hint",
                text: "Ist ein Verleih überfällig, entsteht der Vorgang „Verleih überfällig“. Dort verlängerst du die Rückgabe oder schließt ihn als geklärt. Sind alle Geräte zurück, schließt er sich selbst. Das Rückgabedatum kannst du auch direkt beim Verleih ändern.",
              },
              {
                kind: "text",
                text: "Ein verliehenes Gerät kannst du nicht einer Stelle oder einem Arbeitsplatz zuordnen und nicht ausmustern, bis die Rückgabe eingetragen ist. Verleihen und Rückgaben eintragen dürfen nur Bearbeiterinnen und Bearbeiter des IT-Bestands.",
              },
            ],
            links: [{ to: "/bestand/verleih", label: "Zum Verleih" }],
          },
          {
            id: "ausgabe",
            title: "Ausgabe",
            blocks: [
              {
                kind: "text",
                text: "Mit einer Ausgabe bekommt eine Person Geräte dauerhaft für ihre Arbeit, zum Beispiel beim Start an einer neuen Stelle. Für Geräte auf Zeit nimmst du den Verleih. Eine Ausgabe läuft in drei Stufen: Vorbereitung, Bereit zur Abholung, Übergeben.",
              },
              {
                kind: "steps",
                items: [
                  "Öffne „Ausgabe“ und tippe auf „Neue Ausgabe“.",
                  "Wähle die Person aus Entra und ihre Stelle. Die Person muss im IT-Bestand an einer Stelle eingetragen sein.",
                  "Wähle den Anlass und die Geräte. Bei jedem Gerät kreuzt du das Zubehör an, das dazugehört.",
                  "Trag den Zustand ein und wähle, wie die Person bestätigt: mit Unterschrift bei der IT oder über einen Link in der Mail. Auf Wunsch kommt die Nachricht zusätzlich per Teams.",
                  "Tippe auf „Anlegen und Vorbereitung starten“. Die Geräte sind ab jetzt reserviert.",
                ],
              },
              {
                kind: "text",
                text: "In der Vorbereitung stehen die Punkte aus den Vorlagen der Stammdaten: für den Anlass und für jede Geräteart. Hake sie ab, sobald sie erledigt sind, und ergänze bei Bedarf eigene Punkte. Trag ein, wo und ab wann die Person die Geräte abholen kann.",
              },
              {
                kind: "text",
                text: "Erst wenn alles abgehakt ist, kannst du „Vorbereitung abschließen und benachrichtigen“ tippen. Dann bekommt die Person eine Mail, dass ihre Geräte bereit sind, mit Abholort und Zeitpunkt. Gerätedaten stehen nicht darin.",
              },
              {
                kind: "steps",
                items: [
                  "Bei „Unterschrift bei der IT“: Öffne die Ausgabe bei der Übergabe auf dem Tablet oder Handy, lass die Person unterschreiben und tippe auf „Übergeben“. Kann sie nicht unterschreiben, tippt sie stattdessen ihren Namen ein.",
                  "Bei „Per Link“: Die Person öffnet den Link aus der Mail, sieht ihre Geräte und die Nutzungsregeln und bestätigt mit einem Klick. Der Link gilt 14 Tage und nur einmal; mit „Neuen Link senden“ verschickst du einen neuen.",
                ],
              },
              {
                kind: "text",
                text: "Mit der Bestätigung hängen die Geräte an der Stelle. Bei der Ausgabe steht dann das Übergabeprotokoll mit Unterschrift und den bestätigten Nutzungsregeln; mit „Protokoll drucken“ druckst du es oder speicherst es als PDF.",
              },
              {
                kind: "hint",
                text: "Brauchst du die Geräte doch nicht, tippe auf „Ausgabe abbrechen“. Die Geräte sind dann wieder frei, und ein verschickter Link gilt nicht mehr.",
              },
            ],
            links: [{ to: "/bestand/ausgaben", label: "Zur Ausgabe" }],
          },
          {
            id: "rueckgabe",
            title: "Rückgabe",
            blocks: [
              {
                kind: "text",
                text: "Eine Rückgabe sammelt alle Geräte einer Person: an ihren Stellen und aus offenen Verleihen. Wird das Konto der Person in Entra deaktiviert, legt die Werkbank die Rückgabe selbst an und zeigt sie auch im Austritt. Bei einem Personenwechsel kommen nur die Geräte hinein, die du dort wählst. Du kannst sie auch von Hand starten; läuft schon eine, kommen die übrigen Geräte der Person dazu.",
              },
              {
                kind: "steps",
                items: [
                  "Öffne „Rückgabe“, wähle bei „Rückgabe starten“ die Stelle der Person und tippe auf „Rückgabe starten“.",
                  "Wähle bei jedem Gerät „Zurück“, „Noch offen“ oder „Fehlt“.",
                  "Bei zurückgegebenen Geräten trägst du den Zustand ein, wohin das Gerät kommt und ob Zubehör vollständig und die Daten gelöscht sind. Alles wird sofort gespeichert.",
                  "Sind alle Geräte zurück oder als fehlend markiert, tippe auf „Rückgabe abschließen“.",
                ],
              },
              {
                kind: "text",
                text: "Beim Abschließen werden zurückgegebene Geräte von der Stelle gelöst und, wenn du einen Raum gewählt hast, dort eingetragen. Geräte aus einem Verleih werden dort zurückgetragen. Was fehlt, bleibt an der Stelle und steht im Verlauf des Geräts; ist die Stelle inzwischen frei oder neu besetzt, hängt das Gerät an keiner Stelle mehr. In einem Raum steht es danach nicht mehr, der letzte bleibt im Verlauf. Meldet es sich nach mindestens 7 Tagen Stille wieder in NinjaOne, legt die Werkbank eine neue Rückgabe an, solange das Konto inaktiv ist und niemand anders das Gerät hat. Ein Gerät, das sich nicht in NinjaOne meldet (z. B. ein Monitor), trägst du von Hand ein, wenn es wieder da ist. War es doch kein Austritt, steht eine noch nicht begonnene Rückgabe unter „Abgeschlossen“ als „Entfallen“.",
              },
            ],
            links: [{ to: "/bestand/rueckgaben", label: "Zur Rückgabe" }],
          },
          {
            id: "tickets-am-vorgang",
            title: "Tickets an Verleih, Ausgabe und Rückgabe",
            blocks: [
              {
                kind: "text",
                text: "Kommt eine Bitte als Ticket herein, verknüpfst du sie mit dem Verleih, der Ausgabe oder der Rückgabe. So sieht man im IT-Bestand, woher der Vorgang kommt, und im Ticket, wie weit er ist.",
              },
              {
                kind: "steps",
                items: [
                  "Im Ticket steht im Kasten „Im IT-Bestand“, welche Vorgänge verknüpft sind, mit ihrem Stand. Mit „Verleih anlegen“, „Ausgabe anlegen“ oder „Rückgabe anlegen“ öffnest du die Maske, Ticket und Person sind schon eingetragen. „Eintritt anlegen“ öffnet ein Fenster über dem Ticket und übernimmt nur das Ticket, denn wer es meldet, ist selten die neue Person. Das darf auch die Lizenzverwaltung.",
                  "Beim Anlegen im IT-Bestand wählst du im Feld „Ticket“ ein Ticket aus. Ohne Eingabe stehen die offenen Tickets der Person oben, sonst suchst du nach Nummer oder Betreff.",
                  "Im Detail eines Vorgangs verknüpfst du unter „Tickets“ weitere Tickets oder löst eine Verknüpfung.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Im Ticket schreibt die Werkbank interne Notizen: beim Verknüpfen, beim Lösen und wenn der Vorgang fertig ist, also zurück, übergeben, abgeschlossen oder abgebrochen. Diese Notizen gehen nicht an den Melder.",
                  "Ist der Vorgang fertig und das Ticket noch offen, bietet die Werkbank an, das Ticket als gelöst zu markieren. Es schließt sich nie von selbst.",
                  "Die Nachrichten an die Person nennen das Ticket nicht.",
                  "Alle, die das Ticket sehen, sehen Art, Nummer und Stand der Vorgänge. Den Inhalt sieht nur, wer im IT-Bestand lesen darf. Ein Ticket aus einem Bereich, den du nicht siehst, erscheint am Vorgang nur mit seiner Nummer.",
                  "In den Listen steht die Ticketnummer an jedem Vorgang. Du kannst nach „T-123“ suchen und nach „mit Ticket“ oder „ohne Ticket“ filtern.",
                ],
              },
            ],
            links: [{ to: "/bestand/verleih", label: "Zum Verleih" }],
          },
        ],
      },
      {
        title: "Verwaltung",
        roles: [INVENTORY_READER, INVENTORY_EDITOR],
        topics: [
          {
            id: "stammdaten",
            title: "Stammdaten",
            blocks: [
              {
                kind: "list",
                items: [
                  "Hardware-Arten: zum Beispiel Notebook, PC, Monitor. Bei jeder Art legst du fest, ob sie einen Datenträger hat und wie lange sie genutzt wird (Nutzungsdauer in Jahren, für den Erneuerungsbedarf in der Statistik).",
                  "Hersteller und Modelle: je Hersteller beliebig viele Modelle.",
                  "Gründe fürs Ausmustern: zum Beispiel defekt, veraltet, verloren oder gestohlen, Garantietausch.",
                  "Abteilungen: Auswahl bei der Stelle, als verantwortliche Abteilung beim Pool-Arbeitsplatz und als zuständige Abteilung bei Netzen, VLANs, DNS-Zonen, öffentlichen IP-Blöcken, Racks und Infrastruktur. Jede hat eine Farbe und ein Kürzel aus höchstens drei Zeichen; daran erkennst du sie in allen Listen. Die Werkbank schlägt beides vor, mit „Bearbeiten“ änderst du es. Ein Kürzel gibt es nur einmal.",
                  "Zwecke für Pool-Arbeitsplätze: Auswahl beim Pool-Arbeitsplatz, zum Beispiel Desk-Sharing, Gast oder Schulung.",
                  "Rollen für Infrastruktur: welche Aufgabe ein Gerät im Betrieb hat, zum Beispiel Core-Switch, Access-Switch oder Backup-Server. Jede hat eine Farbe, die du mit „Bearbeiten“ änderst. Du wählst die Rolle am Gerät unter „Infrastruktur“. Bereiche legen unter „Rack-Modelle“ selbst Rollen an.",
                  "Ausstattung Arbeitsplatz: Vorlagen mit Zeilen, zum Beispiel „1 Rechner (Notebook oder PC)“ und „2 Monitore“.",
                  "Nummernkreise: Präfix für die Nummern von Stellen, Arbeitsplätzen, Vorgängen, Verleihen, Ausgaben und Rückgaben und für vorgeschlagene Racknamen. Ein neues Präfix gilt für neue Einträge, die Zahl läuft weiter. Bei Stellen und Arbeitsplätzen fragt die Werkbank beim Speichern, ob auch die vorhandenen es bekommen sollen.",
                  "Ausgabe: Zubehör je Hardware-Art (zum Ankreuzen bei der Ausgabe), Vorlagen der Checkliste je Anlass und je Hardware-Art sowie der Text der Nutzungsregeln.",
                ],
              },
              {
                kind: "text",
                text: "Einträge, die noch von Geräten verwendet werden, lassen sich umbenennen, aber nicht löschen. Pflegen dürfen sie nur Bearbeiterinnen und Bearbeiter des IT-Bestands.",
              },
              {
                kind: "text",
                text: "Vorhandene Nummern umstellen: Wähl beim Speichern des Präfixes „Auch für vorhandene“. Die Vorschau zeigt alte und neue Nummern, die ganze Liste gibt es als Excel, zum Beispiel für neue Schilder. Nur das Präfix wechselt: Aus AP-017 wird PLATZ-017. Gibt es eine der neuen Nummern schon, ändert sich nichts. Die alte Nummer steht danach im Verlauf, und die Suche findet den Eintrag auch darüber. Hast du das Präfix schon früher geändert, holst du es mit „Vorhandene umstellen“ nach. Vorgänge, Verleihe, Ausgaben und Rückgaben behalten ihre Nummern, weil sie schon in Mails und Belegen stehen können.",
              },
            ],
            links: [{ to: "/bestand/stammdaten", label: "Zu den Stammdaten" }],
          },
        ],
      },
      {
        title: "Software",
        roles: [SOFTWARE_READER, SOFTWARE_MANAGER],
        topics: [
          {
            id: "software",
            title: "Software und Pakete",
            blocks: [
              {
                kind: "text",
                text: "Unter „Software“ stehen die Programme und Dienste, die die IT betreut: mit Lizenzen, Verknüpfung zum IT-Budget, Ansprechpartnern und Entra-Gruppen. Für die Software gibt es eigene Rechte, unabhängig von der Hardware: „Software lesen“ zeigt alles, „Software verwalten“ erlaubt zusätzlich Anlegen und Ändern. Mit „Lesen“ siehst du im IT-Bestand nur die Software, wenn du keine Rechte für die Hardware hast.",
              },
              {
                kind: "text",
                text: "Die Liste zeigt je Software das Lizenzmodell und wie viele Lizenzen vergeben sind, die Verknüpfung zum IT-Budget, die Entra-Gruppen, den Abgleich und wer zuständig ist. Unter „Anzeigen“ wählst du zum Beispiel nur Software, deren Kündigungsfrist in den nächsten 90 Tagen endet, bei der Lizenzen fast voll sind (ab 95 %) oder die noch nicht mit dem IT-Budget verknüpft ist. Neben der Suche wählst du Sortierung und Gruppen; ein Klick auf eine Zeile öffnet die Software. Oben auf ihrer Seite stehen vergebene Lizenzen, woraus sie bezahlt wird, wer zuständig ist, Version, Kundennummer und Notiz; ändern kannst du das darunter.",
              },
              {
                kind: "steps",
                items: [
                  "Tippe auf „Software hinzufügen“ und wähle „Einzelne Software“ oder „Paket“.",
                  "Trag den Namen ein, wähle Hersteller, Art und Status und tippe auf „Anlegen“.",
                  "Trag in der Übersicht unter „Lizenz“ bzw. „Kontingente“ Modell, Bezugsart, Menge und, wenn bekannt, den Preis je Lizenz ein.",
                  "Verknüpfe unter „IT-Budget“ den Vertrag, sonst einen Budgetposten oder „Keine Kosten“.",
                  "Trag unter „Ansprechpartner“ intern Personen aus Entra und extern Kontakte aus der Partnerliste des IT-Budgets ein, jede mit einer Rolle aus den Zuständigkeiten. Neue Partner und Kontakte landen im IT-Budget automatisch.",
                ],
              },
              {
                kind: "text",
                text: "Ein Paket fasst mehrere Programme mit gemeinsamem Vertrag zusammen, etwa eine Suite. Es hat mehrere Kontingente, zum Beispiel „Alle Apps“ und ein einzelnes Programm, jedes mit eigenem Modell, eigener Menge und eigenem Preis. Die einzelnen Programme trägst du als Bestandteile ein, mit eigenen Stichwörtern und den Kontingenten, in denen sie enthalten sind. Ein Bestandteil, den ihr nicht mehr nutzt, wird nicht mehr vorgeschlagen und ist nicht mehr wählbar; seine Tickets bleiben.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "In Planung, In Einführung, in Betrieb",
                    "Den Status setzt du von Hand unter „Angaben“.",
                  ],
                  [
                    "Stichwörter für Tickets",
                    "Der Name und die Stichwörter, an denen die Werkbank Tickets zur Software erkennt.",
                  ],
                  [
                    "Preis je Lizenz",
                    "Netto je Jahr. Ohne eigenen Preis rechnet die Werkbank bei einer einzelnen Software mit Vertrag die Jahreskosten durch die Menge.",
                  ],
                  [
                    "Lizenzschlüssel",
                    "Die Werkbank speichert keinen Schlüssel, nur die Adresse des Eintrags im Passwort-Tresor.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/software", label: "Zur Software" }],
          },
          {
            id: "software-nutzer",
            title: "Nutzer, Entra-Gruppen und Kosten",
            blocks: [
              {
                kind: "text",
                text: "Im Reiter „Nutzer & Lizenzen“ siehst du je Kontingent, wer eine Lizenz hat und ob das zur Lizenzgruppe in Entra passt. Bei Paketen wählst du oben das Kontingent. Darunter steht, wie viele Lizenzen vergeben und frei sind, wie viele Personen zu klären sind und von wann der Abgleich ist.",
              },
              {
                kind: "text",
                text: "Unter „Personen“ steht jede Person einmal, was zu klären ist, zuerst. „Person hinzufügen“ nimmt eine oder mehrere Personen aus Entra auf. Wer nur in der Gruppe ist, zählt erst als vergeben, wenn du die Person in die Liste aufnimmst. In Entra ändert die Werkbank nichts.",
              },
              {
                kind: "steps",
                items: [
                  "Wähle „Zu klären“ und öffne eine Person. Sie öffnet sich als Blatt von rechts.",
                  "Ist sie nur in der Gruppe, nimm sie in die Liste auf oder entferne sie in Entra aus der Gruppe.",
                  "Fehlt sie in der Gruppe, nimm sie in Entra dort auf oder hier aus der Liste. Ist ihr Konto deaktiviert, nimm sie aus der Liste.",
                  "Ist es so gewollt, etwa für eine Vertretung, wähle „Bewusst so lassen“ und gib einen Grund an. Unter „Bewusst so gelassen“ öffnest du sie wieder.",
                ],
              },
              {
                kind: "text",
                text: "Im Blatt änderst du auch „Seit“ und die Notiz oder verschiebst die Person in ein anderes Kontingent. Für mehrere auf einmal setzt du links die Haken: Die Leiste unten nimmt sie auf, nimmt sie aus der Liste, verschiebt sie, lässt sie bewusst so oder exportiert sie. Vorher siehst du, was sich ändert und wie viele Lizenzen danach vergeben sind.",
              },
              {
                kind: "text",
                text: "Unter „Einrichtung“ ganz unten trägst du die Entra-Gruppen ein: Lizenzgruppen gehören zu einem Kontingent, SSO-Gruppen zeigen, wer sich anmelden darf. Die Werkbank liest sie stündlich; „Jetzt abgleichen“ liest sie sofort. Ist eine Lizenzgruppe schon ein Paket in der M365-Lizenzverwaltung, steht das dabei: Microsoft-Lizenzen führst du dort. Lässt sich eine Lizenzgruppe nicht lesen, steht oben „nicht abgeglichen“, und niemand gilt als fehlend.",
              },
              {
                kind: "text",
                text: "Je Kontingent legst du unter „Einrichtung“ fest, wer die Liste führt. „Von Hand“: Du pflegst sie hier, die Werkbank zeigt Abweichungen. „Folgt der Gruppe“: Wer in Entra in die Lizenzgruppe kommt oder herausfällt, steht nach dem nächsten Abgleich auch hier in der Liste oder nicht mehr. Ändern lässt sich die Liste dann nur noch in Entra.",
              },
              {
                kind: "steps",
                items: [
                  "Öffne „Einrichtung“ und wähle „Der Gruppe folgen“. Die Vorschau zeigt, wer dazukommt und wer wegfällt. Dieser Stand ist der Ausgangspunkt.",
                  "Ändert sich später etwas, meldet es die Glocke einmal je Abgleich, zum Beispiel „2 dazu, 1 weg“.",
                  "Die Personen stehen unter „Zu klären“ als „neu in der Gruppe“ oder „nicht mehr in der Gruppe“. Bestätige sie einzeln oder über die Haken links für mehrere.",
                  "War es ein Versehen, ändere es in Entra. Kommt jemand zurück, bevor du bestätigt hast, gelten „Seit“ und Notiz wieder.",
                ],
              },
              {
                kind: "text",
                text: "Ist die Gruppe plötzlich leer oder nicht lesbar, bleibt die Liste stehen und du bekommst einen Hinweis. Stimmt es, wählst du „Gruppe ist wirklich leer“. Wer die Gruppe in Entra geändert hat, weiß die Werkbank nicht.",
              },
              {
                kind: "text",
                text: "Unter „Verlauf“ stehen Zu- und Abgänge, Verschiebungen und Entscheidungen der letzten 12 Monate, auch bei Listen von Hand. Den Verlauf einer Person siehst du in ihrem Blatt.",
              },
              {
                kind: "text",
                text: "Lizenzen, die nicht an Personen hängen, etwa „Pro Gerät“, „Gleichzeitige Nutzer“ oder „Pro Server“, haben keine Personenliste. Dort trägst du mit „Zahl eintragen“ ein, wie viele in Benutzung sind, und in der Notiz, woher die Zahl kommt. Stehen aus früherer Zeit schon Personen oder eine Lizenzgruppe dort, bleibt es bei der Liste, bis du beides entfernst.",
              },
              {
                kind: "text",
                text: "Konten, die in Entra gelöscht sind, stehen noch 30 Tage als „in Entra gelöscht“ in der Liste und fallen danach von selbst heraus. Deaktivierte Konten bleiben, bis du sie entfernst. Ist ein Konto in Entra jetzt Gast, bleibt die Person und steht unter „Zu klären“: Nimm sie aus der Liste oder lass sie bewusst so. Folgt das Kontingent der Gruppe, siehst du nur den Hinweis „Konto ist Gast“.",
              },
              {
                kind: "text",
                text: "„Kosten je Abteilung“ in der Übersicht rechnet den Preis je Lizenz mal die Personen jeder Abteilung, nach den Stellen im IT-Bestand. Personen ohne Stelle, Lizenzen, die nicht je Person zählen, und freie Lizenzen stehen in eigenen Zeilen. Ohne eigenen Preis nimmt die Werkbank bei einer einzelnen Software die Vertragskosten geteilt durch die Menge. Mit „Excel-Export“ lädst du die Tabelle herunter, ebenso die ganze Liste der Software.",
              },
            ],
            links: [{ to: "/bestand/software", label: "Zur Software" }],
          },
          {
            id: "software-tickets",
            title: "Tickets, Doku und Projekte",
            blocks: [
              {
                kind: "text",
                text: "Im Ticket schlägt die Werkbank im Abschnitt „Software“ passende Software vor. Vorschläge kommen nur aus dem Namen und den Stichwörtern einer Software, die du im Reiter „Übersicht“ pflegst. „Verknüpfen“ übernimmt einen Vorschlag, „Passt nicht“ blendet ihn für dieses Ticket aus. Bei Paketen verknüpfst du das ganze Paket oder einen Bestandteil.",
              },
              {
                kind: "text",
                text: "Den Namen einer verknüpften Software sieht jede Person mit Zugriff auf das Ticket. Hersteller, Vertrag und Ansprechpartner zeigt die Werkbank nur mit dem Recht „Software lesen“. Der Reiter „Tickets“ an der Software listet die Tickets der Bereiche, die du sehen darfst; die übrigen stehen nur als Anzahl da.",
              },
              {
                kind: "text",
                text: "In der Doku fügst du eine Software oder einen Bestandteil über „/“ und „Verweis“ ein. An der Software steht unter „In der Doku erwähnt“, welche Seiten auf sie verweisen.",
              },
              {
                kind: "steps",
                items: [
                  "Schalte im Projekt unter „Einstellungen“ das Modul „Software“ ein.",
                  "Wähle im Reiter „Software“ „Software verknüpfen“, die Software und die Art: Einführung, Ablösung oder Änderung. Bei einer Ablösung kannst du angeben, wodurch sie abgelöst wird.",
                  "Ist das Projekt abgeschlossen, stehen im Reiter Vorschläge: eingeführte Software in Betrieb nehmen, abgelöste außer Betrieb. Personen mit „Software verwalten“ haken an, was stimmt, und wählen „Übernehmen“. Sie sehen die Vorschläge auch als Aufgabe auf der Startseite.",
                ],
              },
              {
                kind: "text",
                text: "Den Status „In Einführung“ setzt du selbst an der Software. Die Werkbank kündigt nichts und ändert nichts in Entra.",
              },
            ],
            links: [{ to: "/bestand/software", label: "Zur Software" }],
          },
          {
            id: "software-lebenszyklus",
            title: "Nachweise, Zertifikate, außer Betrieb und löschen",
            blocks: [
              {
                kind: "text",
                text: "Im Reiter „Nachweise“ legst du Lizenznachweise, den AV-Vertrag, Angebote, wichtige Mails oder die Kündigungsbestätigung ab: PDF, Mails (.eml, .msg), PNG oder JPG bis 20 MB. PDF und Bilder siehst du in der Vorschau, Mails als Text. Rechnungen und der Vertrag selbst liegen im IT-Budget. Sehen dürfen alle mit „Software lesen“, hochladen und löschen nur „Software verwalten“.",
              },
              {
                kind: "text",
                text: "Trägst du unter „Angaben“ die App-ID der Unternehmens-App in Entra ein, zeigt der Reiter „Nutzer & Lizenzen“ ihre Zertifikate und Secrets aus der Tenant-Überwachung. Die Glocke meldet Personen mit „Software verwalten“ ablaufende Zertifikate, die Kündigungsfrist des Vertrags 90, 30 und 7 Tage vorher und neue Abweichungen mit Entra.",
              },
              {
                kind: "steps",
                items: [
                  "Wähle oben an der Software „Außer Betrieb nehmen“. Die Werkbank zeigt, was noch offen ist: laufender Vertrag, Personen in den Nutzerlisten, offene Tickets.",
                  "Gib an, wodurch die Software abgelöst wird, und häng bei Bedarf einen Nachweis an, etwa die Kündigungsbestätigung.",
                  "Bestätige mit „Außer Betrieb nehmen“. Verknüpfungen bleiben; die Software wird nicht mehr vorgeschlagen und nicht mehr abgeglichen.",
                ],
              },
              {
                kind: "text",
                text: "Die Nutzerlisten bleiben 12 Monate erhalten und werden dann von selbst geleert; die Zahl bleibt stehen. Bis dahin kannst du die Software wieder in Betrieb nehmen. „Software löschen“ steht oben hinter „…“ und geht nur bei Software ohne Tickets, Doku-Verweise, Projekte und Verknüpfung mit dem IT-Budget, zum Beispiel nach einem Fehleintrag.",
              },
            ],
            links: [{ to: "/bestand/software", label: "Zur Software" }],
          },
        ],
      },
      {
        title: "Netz",
        roles: [NETZ_READER, NETZ_EDITOR, NETZ_ADMIN, ADMIN],
        topics: [
          {
            id: "dns-zonen",
            title: "DNS-Zonen",
            roles: [NETZ_READER, NETZ_EDITOR, NETZ_ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Unter Netz › DNS-Zonen steht, wie deine Zonen aussehen sollen: je Zone die Einträge mit Name, Typ, Wert und TTL. Die Werkbank ändert nichts beim DNS-Anbieter; sie dokumentiert und vergleicht.",
              },
              {
                kind: "terms",
                items: [
                  ["öffentlich", "die Zone ist im Internet sichtbar"],
                  [
                    "intern",
                    "die Zone gibt es nur im eigenen Netz; ihre Namen gehen nie an einen öffentlichen Resolver",
                  ],
                  [
                    "Prüfung",
                    "„öffentlicher Resolver“ (öffentliche Zonen): der DNS-Abgleich fragt das öffentliche DNS; „interne DNS-Server“ (interne Zonen): er fragt die DNS-Server aus der Verwaltung, z. B. die Domänencontroller; „ohne Prüfung“: die Zone ist nur dokumentiert",
                  ],
                  ["TTL", "wie lange andere eine Antwort zwischenspeichern dürfen, in Sekunden"],
                  ["@", "steht für die Zone selbst, z. B. example.com"],
                ],
              },
              {
                kind: "list",
                items: [
                  "Oben steht unter „Punkte zu klären“, wo das DNS anders antwortet, als es die Zone vorsieht. „Klären“ öffnet die Abweichung im Abgleich ihrer Zone.",
                  "Die Zonen stehen nach öffentlich, intern und Reverse getrennt. Der Balken zeigt, wie viele Einträge stimmen, abweichen oder nicht geprüft werden. Ein Klick auf eine Zeile öffnet die Zone.",
                  "Der Reiter „Abgleich“ zeigt alle Abweichungen über alle Zonen, die Zahl daran, wie viele offen sind. Jede Zone mit Prüfung hat dieselben Reiter: „Einträge“ und „Abgleich“, dort nur mit ihren eigenen Abweichungen.",
                  "Hinter dem Namen steht die zuständige Abteilung, also wen man zu der Zone fragt. Sie gilt für die ganze Zone und ist Pflicht, sobald in den Stammdaten Abteilungen stehen. Ältere Zonen ohne findest du mit „Ohne Abteilung“: ankreuzen, „Bearbeiten“, Abteilung wählen.",
                  "Das Suchfeld findet Zonen und einzelne Einträge, auch nach ihrem Wert, z. B. einer IP-Adresse.",
                  "Über den Einträgen wählst du die Art: Adressen, Verweise, Mail, Server und Dienste oder Sonstige. Jede hat ihre Farbe und ihr Symbol. SPF, DKIM und DMARC stehen unter ihrem Namen da, daneben klein „TXT“.",
                  "Die Spalte „Gerät“ zeigt, welches Gerät hinter einem Eintrag steht. Die Werkbank findet es über die Adresse, auch bei CNAME, MX und PTR oder über eine öffentliche IP mit „Ziel intern“. Im Blatt siehst du den ganzen Weg. Steht dort kein Gerät, ist an der Adresse keins verknüpft.",
                  "Unter „Anzeigen“ filterst du nach „Mit Gerät“, „Ohne Gerät“, „Mit Abweichung“, „Ohne Prüfung“ und „Nicht aktiv“. Sortieren und gruppieren geht nach Typ oder Stand, gruppieren auch nach Gerät. „Filter einklappen“ schafft mehr Platz für die Liste. Ein Klick auf einen Eintrag öffnet ihn als Blatt von rechts. Oben steht, was er bewirkt, z. B. bei MX alle Mailserver in ihrer Reihenfolge. Mit „Vorige“ und „Nächste“ blätterst du, mit „Bearbeiten“ änderst du ihn in einem Fenster. Weicht er ab, kommst du mit „Vergleichen und entscheiden“ direkt zur Entscheidung.",
                  "SPF, DMARC und DKIM regeln, wer im Namen einer Domain Mails senden darf. Das Blatt zerlegt solche Einträge in ihre Teile, erklärt jeden und warnt bei Fehlern. Bei SPF siehst du, welche Server ein eingebundener Dienst freigibt und wie viele der 10 erlaubten DNS-Abfragen verbraucht sind. Steht „mindestens“ davor, ließ sich nicht jeder Dienst abrufen.",
                  "Mehrere Einträge hintereinander: „Anlegen und nächsten eintragen“ lässt das Fenster offen. Alles, was du hier änderst, gilt nur in der Werkbank und für den Abgleich, im DNS selbst ändert sich nichts.",
                  "Hinter „…“ oben rechts stehen „Zone bearbeiten“ und die beiden Wege für Zonendateien. „Zonendatei einlesen“ liest eine Datei im BIND-Format, wie sie DNS-Anbieter zum Herunterladen anbieten. Du siehst vorher, was neu dazukommt und was wegfällt. „Ergänzen“ behält vorhandene Einträge, „Ersetzen“ macht die Zone gleich der Datei. Zeilen, die sich nicht lesen lassen, werden übersprungen und genannt.",
                  "„Zonendatei herunterladen“ gibt dir die Zone im selben Format, etwa als Sicherung oder zum Vergleich beim Anbieter.",
                  "Über die Kästchen wählst du mehrere Einträge und änderst TTL, „Im Abgleich prüfen“ oder „Aktiv“ auf einmal, exportierst sie nach Excel oder löschst sie.",
                  "Einen Vertrag aus dem IT-Budget verknüpfst oder löst du nur, wenn du im IT-Budget lesen darfst. Wer das nicht darf, sieht nur, dass ein Vertrag verknüpft ist.",
                  "Werte müssen so geschrieben sein, wie sie in einer Zonendatei stehen: Text bei TXT in Anführungszeichen, „;“ und Klammern nur darin, bei MX Vorrang und Server (z. B. „10 mail“).",
                ],
              },
              {
                kind: "text",
                text: "Lesen darf, wer für Netz „Lesen“ hat; Zonen und Einträge pflegen, wer „Pflegen“ hat.",
              },
            ],
            links: [{ to: "/bestand/netz/dns", label: "Zu den DNS-Zonen" }],
          },
          {
            id: "dns-abgleich",
            title: "DNS-Abgleich",
            roles: [NETZ_READER, NETZ_EDITOR, NETZ_ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Der Abgleich ist ein Reiter unter Netz › DNS-Zonen, für alle Zonen und in jeder Zone für sich. Alle 4 Stunden prüft die Werkbank, ob jeder aktive, zu prüfende Eintrag einer Zone mit Prüfung genau so im DNS steht: öffentliche Zonen im öffentlichen DNS, interne Zonen auf den internen DNS-Servern. Gesucht wird nichts Neues: Was im DNS steht, aber nicht in der Zone, fällt nur auf, wenn es denselben Namen und Typ betrifft.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Nur TTL",
                    "die Werte stimmen, aber die TTL in der Zone ist zu hoch oder zu niedrig",
                  ],
                  ["Andere Werte", "im DNS steht etwas anderes oder zusätzlich etwas"],
                  ["Fehlt im DNS", "den Eintrag gibt es nur in der Zone"],
                  [
                    "Nicht zu übernehmen",
                    "die Abfrage ging nicht, oder nur der zweite interne DNS-Server antwortet anders; im Fenster steht, warum",
                  ],
                  ["In Ordnung", "im DNS steht genau, was in der Zone steht"],
                  [
                    "wird geprüft",
                    "der Stand aus dem DNS steht schon in der Zone, der nächste Abgleich fehlt noch",
                  ],
                ],
              },
              {
                kind: "text",
                text: "Über alle Zonen ist die Liste nach Zonen gegliedert. Je Eintrag steht nebeneinander, was in der Zone und was im DNS steht; rot markiert ist, was es nur in der Zone gibt, grün, was es nur im DNS gibt. Lange Werte wie SPF oder DKIM stehen untereinander, markiert ist nur die Stelle, die abweicht. „Ganz zeigen“ öffnet gekürzte Werte.",
              },
              {
                kind: "steps",
                items: [
                  "Klick auf einen Eintrag. Ein Fenster zeigt links den Vergleich: Was steht in der Zone, was im DNS, und was gilt nach dem Übernehmen?",
                  "Wähl rechts, was gelten soll: „Der öffentliche Stand gilt“ (intern: „Der Stand der DNS-Server gilt“) oder „Bewusst so lassen“ mit einem Grund. Dafür brauchst du „Pflegen“.",
                  "Mit „In die Zone übernehmen“ stehen die Werte in der Zone. Das Fenster bleibt offen und zeigt, ob der neue Abgleich den Eintrag bestätigt. Du musst nicht warten.",
                  "Mit „Weiter zu …“ kommst du zum nächsten offenen Eintrag.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Mehrere auf einmal: Kreuz die Einträge an oder nimm „Alle wählen“ an einer Zone, dann „Stand aus dem DNS übernehmen“ oder „Bewusst so lassen“. Ein Fenster zeigt vorher, was sich ändert; dort wählst du auch einzelne wieder ab. Einträge für den Empfang von Mails (MX) und für die ganze Zone (NS) stehen oben und sind gekennzeichnet.",
                  "Was entschieden ist, steht 24 Stunden lang über der Liste, mit dem Ergebnis der Prüfung: „geprüft, stimmt“, „wird geprüft“ oder „weicht wieder ab“.",
                  "Ist das DNS falsch und die Zone richtig, änderst du den Eintrag beim Anbieter. Die Angaben zum Kopieren stehen im Fenster unter „Die Zone stimmt, das DNS ist falsch?“.",
                  "Die TTL liest die Werkbank direkt beim zuständigen Nameserver der Zone. Dann ist sie genau, und auch eine zu hohe TTL in der Zone fällt auf. Antwortet dort niemand, steht „geschätzt“ dabei: Der Wert kann die Restzeit aus einem Zwischenspeicher sein. Dann gibst du die neue TTL selbst an und vergleichst sie mit dem Anbieter.",
                  "Fehlt ein Eintrag im DNS, setzt das Übernehmen ihn auf „nicht aktiv“. Steht dort stattdessen ein CNAME, kommt er dafür in die Zone. War „Im Abgleich prüfen“ bei einem passenden Wert ausgeschaltet, schaltet das Übernehmen es wieder ein; andere nicht geprüfte Einträge bleiben, wie sie sind.",
                  "Hat jemand den Eintrag seit dem letzten Abgleich in der Zone geändert, geht das Übernehmen erst nach „Jetzt prüfen“.",
                  "„Jetzt prüfen“ prüft immer alle Zonen. In einer Zone heißt der Knopf deshalb „Alle Zonen jetzt prüfen“.",
                  "„Bewusst so lassen“ lässt eine gewollte Abweichung stehen. Sie zählt dann nicht mehr und meldet sich nicht in der Glocke, bis sich Stand oder Werte ändern. „Wieder öffnen“ hebt das auf.",
                  "Interne Zonen mit zwei DNS-Servern: Antworten die beiden unterschiedlich, steht die Antwort des zweiten Servers dabei. Oft ist dann nur die Replikation noch nicht durch. Antwortet ein Server nicht, vergleicht die Werkbank mit dem anderen und sagt das im Hinweis.",
                  "„Excel-Export“ speichert alle Treffer oder deine Auswahl.",
                  "Nicht geprüft werden Zonen ohne Prüfung, Reverse-Zonen privater Adressen über den öffentlichen Resolver (intern schon), Einträge mit ausgeschaltetem „Im Abgleich prüfen“ und Typen, die der Abgleich nicht kennt.",
                ],
              },
              {
                kind: "hint",
                text: "Kommen beim Abgleich neue Probleme dazu oder schlägt er fehl, meldet die Glocke das. Ob du das auch per Mail oder in Teams bekommst, stellst du im Konto ein.",
              },
            ],
            links: [{ to: "/bestand/netz/abgleich", label: "Zum DNS-Abgleich" }],
          },
          {
            id: "ip-adressen",
            title: "IP-Adressen",
            roles: [NETZ_READER, NETZ_EDITOR, NETZ_ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Unter Netz › IP-Adressen stehen alle internen Netze mit ihren vergebenen Adressen, dazu die öffentlichen Blöcke. Ein Klick auf ein Netz öffnet es; ein öffentlicher Block führt zu „Öffentliche IPs“.",
              },
              {
                kind: "terms",
                items: [
                  ["vergeben", "ein Gerät oder Dienst nutzt die Adresse"],
                  ["Gateway", "die Adresse, über die es aus dem Netz hinausgeht"],
                  ["reserviert", "die Adresse ist freigehalten, aber noch nicht in Gebrauch"],
                  [
                    "DHCP-Bereich",
                    "diese Adressen verteilt der DHCP-Server; sie werden nicht als nächste freie vorgeschlagen",
                  ],
                  [
                    "zu klären",
                    "etwas passt nicht zusammen, z. B. steht eine Adresse im DNS, in Zabbix oder auf der FortiGate, ist aber nicht eingetragen",
                  ],
                  [
                    "fast voll",
                    "weniger als ein Zehntel der Adressen, die ihr selbst vergebt, ist noch frei",
                  ],
                ],
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "list",
                items: [
                  "Das Recht „Netz: Pflegen“ oder ein Bereich, der dir freigegeben ist.",
                  "Für eine Adresse das Netz, in dem sie liegt. VLAN und Standort sind freiwillig.",
                ],
              },
              { kind: "heading", text: "Netz anlegen" },
              {
                kind: "list",
                items: [
                  "Einzeln: „Netz anlegen“, Netz mit Präfix (z. B. 10.0.0.0/24), Name und zuständige Abteilung genügen. Fehlt das VLAN in der Auswahl, legst du es mit „Neues VLAN anlegen“ gleich dort an.",
                  "Die beiden anderen Wege stehen im Menü neben „Netz anlegen“. „Liste einfügen“ nimmt Zeilen aus Excel mit Netz, Name, VLAN und Notiz. Übernommen wird erst, wenn alle Zeilen stimmen. Fehlende VLANs werden mit angelegt; vorher siehst du, welche.",
                  "„Aus der Firewall übernehmen“ bietet die Netze aus dem letzten FortiGate-Abruf an. Prüf Name und VLAN, beides ist nur aus dem Interface abgeleitet. Den Eintrag siehst du, wenn du auch „FortiGate: Lesen“ hast.",
                ],
              },
              { kind: "heading", text: "Adresse vergeben" },
              {
                kind: "steps",
                items: [
                  "In der Liste steht an jedem Netz die nächste freie Adresse, daneben „Vergeben“. Oder du öffnest das Netz und wählst „Adresse vergeben“. In kleinen Netzen (bis 256 Adressen) tippst du auch direkt auf eine freie Kachel.",
                  "Trag den Namen ein und auf Wunsch den Zweck, z. B. „Verwaltung“ oder „Backup“.",
                  "Unter „Infrastruktur-Gerät“ ordnest du sie einem Gerät aus „Infrastruktur“ zu, auf Wunsch mit Anschluss. Dafür brauchst du „Racks & Kabel“. Ein Gerät aus der Hardware verknüpfst du, wenn du den IT-Bestand lesen darfst.",
                  "„Vergeben und nächste eintragen“ lässt das Fenster offen. Viele auf einmal nimmt „Liste einfügen“ (hinter „…“) mit Adresse, Name und Notiz.",
                ],
              },
              { kind: "heading", text: "Genutzte Adressen übernehmen" },
              {
                kind: "text",
                text: "Viele Adressen kennt die Werkbank schon aus Zabbix, von den FortiGates und aus dem DNS. Du musst sie nicht abtippen: Der Kasten „… genutzt, aber nicht eingetragen“ steht an jedem Netz und über allen Netzen.",
              },
              {
                kind: "steps",
                items: [
                  "Wähl „Ansehen und übernehmen“. Zu jeder Adresse steht ein Name, das Gerät und der Grund dafür.",
                  "Adressen, die sich ein Cluster oder Stack teilt, stehen unter seinem Namen mit „gemeinsame Adresse“. Die eigene Adresse eines Knotens bleibt an ihm, sein Name steht dabei.",
                  "Unter „Gerät sicher erkannt“ ist alles schon ausgewählt: Seriennummer, Zuordnung im IT-Monitoring oder FortiGate passen.",
                  "Bei „Gerät vermutet“ gibt es nur einen Hinweis, zum Beispiel den gleichen Namen. Prüf es und hak es selbst an. Kommen mehrere Geräte infrage, wählst du das richtige.",
                  "Ohne Gerät bleibt der Name, zum Beispiel bei virtuellen Servern. Du kannst jeden Namen ändern.",
                  "„… Adressen übernehmen“ trägt alles auf einmal ein. Ist eine Adresse schon eingetragen und nur ihr Gerät fehlt, kommt nur das Gerät dazu.",
                ],
              },
              {
                kind: "hint",
                text: "Namen und Geräte siehst du nur, soweit du IT-Monitoring, FortiGate, „Racks & Kabel“ oder den IT-Bestand lesen darfst. Adressen aus dem DHCP-Bereich bietet die Werkbank nie an.",
              },
              { kind: "heading", text: "Suchen, ändern und freigeben" },
              {
                kind: "list",
                items: [
                  "Was sonst nicht zusammenpasst, steht oben unter „Punkte zu klären“, mit einem Knopf direkt zur Adresse.",
                  "Das Suchfeld findet Netze und einzelne Adressen, auch nach dem Namen im DNS. Dazu filterst du nach „Zu klären“ und „Fast voll“.",
                  "Über der Liste stehen die Standorte mit der Zahl ihrer Netze. Ein Klick zeigt nur diesen Standort, ein zweiter wieder alle. Auf dem Handy und bei vielen Standorten ist es eine Auswahl.",
                  "Über die Kästchen änderst du Bereich, Standort, VLAN oder Abteilung mehrerer Netze oder Art und Zweck mehrerer Adressen. „Excel-Export“ enthält Netze und Adressen.",
                  "Zu jeder Adresse stehen die Namen aus den DNS-Zonen. Wer DNS pflegt, legt beim Vergeben gleich einen Eintrag in einer internen Zone an. Auf dem DNS-Server ändert sich nichts.",
                  "Im Netz zeigt die Spalte „Gerät“, was an der Adresse hängt, mit Art und Ort. Heißt genau ein Gerät wie die Adresse, ohne verknüpft zu sein, schlägt die Werkbank es vor. „Verknüpfen“ trägt es ein, „Alle … verknüpfen“ mehrere auf einmal nach einer Vorschau. Von selbst verknüpft sie nichts.",
                  "Ein Klick auf eine Adresse öffnet sie als Blatt von rechts: oben Netz, VLAN, Standort und Zuständige, darunter der Weg vom Namen im DNS bis zum Gerät und der Verlauf. Mit „Vorige“ und „Nächste“ oder den Pfeiltasten blätterst du durch die Liste.",
                  "„Adresse freigeben“ entfernt nur den Eintrag in der Werkbank. Einträge im DNS bleiben stehen, der Verlauf bleibt, bis das Netz gelöscht wird.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Warum lässt sich mein Netz nicht anlegen?",
                    "Netze dürfen sich nicht überschneiden, auch nicht mit einem öffentlichen Block. Zum Zusammenfassen legst du ein übergeordnetes Netz an.",
                  ],
                  [
                    "Wer darf ein Netz ändern?",
                    "Das regelt sein Bereich. Gibt es noch keinen, pflegt jede Person mit „Pflegen“ alle Netze. Die zuständige Abteilung ist nur eine Angabe.",
                  ],
                  [
                    "Warum erkennt die Werkbank mein Gerät nicht sicher?",
                    "Meist fehlt die Seriennummer, in Zabbix oder am Gerät in der Werkbank. Trag sie nach, dann ist die Zuordnung beim nächsten Abruf sicher.",
                  ],
                  [
                    "Warum steht an einem älteren Netz eine Stelle statt einer Abteilung?",
                    "Die Stelle hatte keine Abteilung. Sie bleibt, bis du eine Abteilung wählst.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/netz/netze", label: "Zu den IP-Adressen" }],
            topics: [
              ["it-bestand", "netze-gliedern"],
              ["it-bestand", "vlans"],
            ],
          },
          {
            id: "netze-gliedern",
            title: "Netze gliedern: übergeordnete Netze",
            roles: [NETZ_READER, NETZ_EDITOR, NETZ_ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Ein übergeordnetes Netz fasst Netze zusammen, die zueinander gehören, zum Beispiel alle eines Gebäudes. Du siehst, welche darin liegen und was dazwischen frei ist. Es ist freiwillig und nimmt selbst keine Adressen auf.",
              },
              { kind: "heading", text: "Anlegen" },
              {
                kind: "steps",
                items: [
                  "Unter Netz › IP-Adressen im Menü neben „Netz anlegen“ „Übergeordnetes Netz anlegen“: Netz mit Präfix (z. B. 10.0.0.0/16), Name und zuständige Abteilung genügen.",
                  "Netze, die darin liegen, ordnen sich nach ihren Adressen von selbst ein.",
                  "Ein neues Netz an einer freien Stelle: übergeordnetes Netz öffnen und beim freien Bereich „Netz hier anlegen“. Du wählst die Größe, Standort, Bereich und Abteilung sind schon ausgefüllt.",
                ],
              },
              { kind: "heading", text: "In der Liste" },
              {
                kind: "list",
                items: [
                  "Die Netze stehen eingerückt darunter. Der Pfeil klappt sie zu, „Alle zuklappen“ alle auf einmal. Die Suche zeigt jeden Treffer mit allem, worin er liegt.",
                  "Nur die Netze siehst du, wenn du bei „Gruppieren“ „nicht gruppieren“ wählst.",
                  "„31 % verplant“ heißt: So viel davon liegt schon in Netzen.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Kann ein übergeordnetes Netz weitere enthalten?",
                    "Ja, zum Beispiel ein Gebäude seine Etagen. In einem normalen Netz kann keins liegen.",
                  ],
                  [
                    "Wer darf die Netze darin ändern?",
                    "Für sie zählt weiter ihr eigener Bereich. Der Bereich des übergeordneten Netzes gilt nur für es selbst.",
                  ],
                  [
                    "Was passiert beim Löschen?",
                    "Nur die Gliederung verschwindet. Die Netze darin bleiben mit allen Adressen.",
                  ],
                  [
                    "Kommen sie aus NetBox mit?",
                    "Ja, wenn du Netze holst. Dort heißen sie meist „Container“.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/netz/netze", label: "Zu den IP-Adressen" }],
          },
          {
            id: "vlans",
            title: "VLANs",
            roles: [NETZ_READER, NETZ_EDITOR, NETZ_ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Ein VLAN trennt mehrere Netze auf denselben Kabeln und Switches. Unter Netz › VLANs steht jedes mit Nummer, Name, Standort und den Netzen und Anschlüssen, die dazugehören. Alles ist freiwillig.",
              },
              {
                kind: "text",
                text: "Darüber steht unter „Punkte zu klären“, wo ein Switch anders eingestellt ist als eingetragen und welche VLANs an Switches gelten, für deren Standort hier aber fehlen. Steht auf einer Seite „alle VLANs“, ist keine einzelne Zeile markiert. „Klären“ öffnet den Anschluss im Abgleich, „Anlegen“ trägt das VLAN ein. Dafür brauchst du auch das Recht „Racks & Kabel“.",
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "list",
                items: [
                  "Für VLANs das Recht „Netz: Pflegen“ oder ein Bereich, der dir freigegeben ist.",
                  "Für die Anschlüsse eines Switches „Racks & Kabel: Pflegen“ in seinem Bereich und das Recht „Netz“.",
                ],
              },
              { kind: "heading", text: "Anlegen und Netzen zuordnen" },
              {
                kind: "steps",
                items: [
                  "„VLAN anlegen“: Nummer, Name und zuständige Abteilung genügen. Wähl einen Standort, wenn es nur dort gilt; ohne Standort gilt es überall. Die Farbe sucht die Werkbank aus, wenn du keine wählst.",
                  "Über der Liste wählst du einen Standort. Was überall gilt, steht an jedem Standort mit dabei; an seinen Netzen siehst du, wo sie liegen.",
                  "„Aus der Firewall übernehmen“ im Menü daneben bietet die VLANs aus dem letzten FortiGate-Abruf an, auch solche ohne eigenes Netz. Wähl zuerst den Standort, hak an und prüf die Namen. Den Eintrag siehst du, wenn du auch „FortiGate: Lesen“ hast.",
                  "Das Netz dazu trägst du am Netz ein: „Netz bearbeiten“, „VLAN“. Für mehrere: unter IP-Adressen ankreuzen, „Bearbeiten“, „VLAN“.",
                ],
              },
              { kind: "heading", text: "An den Anschlüssen eines Switches" },
              {
                kind: "terms",
                items: [
                  [
                    "Untagged",
                    "das eine VLAN, in dem ein Gerät ohne eigene VLAN-Einstellung landet, z. B. ein Computer. Höchstens eins je Anschluss.",
                  ],
                  [
                    "Tagged",
                    "weitere VLANs, die der Anschluss mit ihrer Nummer gekennzeichnet weitergibt, einzeln gewählt oder „alle“. „Alle“ passt für Verbindungen zwischen Switches.",
                  ],
                ],
              },
              {
                kind: "steps",
                items: [
                  "Öffne den Switch unter Racks & Kabel › Infrastruktur. Andere Geräte haben diese Angabe nicht.",
                  "Klick auf einen Anschluss und wähl „VLANs eintragen“. Für mehrere zuerst „Mehrere wählen“, dann alle anklicken, die dasselbe bekommen sollen.",
                  "Untagged und Tagged wählen und speichern. Zur Wahl steht, was am Standort des Switches oder überall gilt.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Unter der Nummer des Anschlusses steht sein VLAN untagged in der Farbe des VLANs. „+3“ heißt: drei weitere tagged. Ein VLAN hat an jedem Switch dieselbe Farbe; ändern kannst du sie am VLAN mit „Bearbeiten“.",
                  "Klick über den Anschlüssen auf ein VLAN, dann siehst du nur, wo es ankommt: „U“ steht für untagged, „T“ für tagged. Ein zweiter Klick zeigt wieder alles. Die Seite des VLANs nennt alle Switches mit ihren Anschlüssen.",
                  "„VLANs an diesem Switch“ zeigt dasselbe als Liste mit Suche: je Anschluss samt dem, was dort steckt, je VLAN oder gleiche Anschlüsse zusammen.",
                  "Ist der Switch anders eingestellt als eingetragen, steht das ganz oben auf seiner Seite. „Klären“ öffnet die Entscheidung gleich dort.",
                  "Auf Wunsch stehen gelesene VLANs von selbst am Anschluss, und Änderungen findest du nur noch im Verlauf. Wie das geht, steht unter „VLANs vom Switch übernehmen“.",
                  "Viele auf einmal: In der CSV-Liste „Anschlüsse“ gibt es die Spalten „VLAN untagged“ und „VLANs tagged“, z. B. „20“ und „30, 40-42“, „alle“ oder „keine“.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Warum geht die Nummer nicht noch einmal?",
                    "Jede Nummer gibt es je Standort nur einmal, an einem anderen Standort darf sie wieder vorkommen. Gilt ein VLAN überall, gibt es seine Nummer an keinem Standort noch einmal.",
                  ],
                  [
                    "Was passiert beim Löschen?",
                    "Netze und Anschlüsse bleiben, dort ist es danach nicht mehr eingetragen. Vorher siehst du, wie viele es betrifft.",
                  ],
                  [
                    "Der Switch steht jetzt an einem anderen Standort. Und seine VLANs?",
                    "Sie bleiben stehen, und ein Hinweis sagt dir, welche nicht mehr passen.",
                  ],
                  [
                    "Stellt die Werkbank den Switch um?",
                    "Nein. Ob beides übereinstimmt, zeigt der Abgleich mit den Switches.",
                  ],
                ],
              },
            ],
            links: [
              { to: "/bestand/netz/vlans", label: "Zu den VLANs" },
              { to: "/bestand/racks/geraete", label: "Zur Infrastruktur" },
            ],
            topics: [
              ["it-bestand", "vlan-abgleich"],
              ["it-bestand", "vlans-automatisch"],
            ],
          },
          {
            id: "vlan-abgleich",
            title: "VLANs mit den Switches abgleichen",
            roles: [NETZ_READER, NETZ_EDITOR, NETZ_ADMIN],
            blocks: [
              {
                kind: "text",
                text: "„Abgleich mit den Switches“ unter Netz › VLANs vergleicht, was eingetragen ist, mit dem, was der Switch meldet. Von selbst übernommen wird nur an Switches, die du darauf umgestellt hast. Am Switch ändert die Werkbank nie etwas.",
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "list",
                items: [
                  "Die Rechte „Netz“ und „Racks & Kabel“. Entscheiden kannst du für Switches, die du pflegst.",
                  "Zum Verknüpfen Zugriff auf Zabbix oder FortiGate.",
                ],
              },
              {
                kind: "terms",
                items: [
                  [
                    "Über Zabbix",
                    "Der Host braucht eine Vorlage, die den Wert „werkbank.vlans“ füllt, und die Rolle des Dienstkontos muss item.get erlauben.",
                  ],
                  [
                    "Über FortiGate",
                    "Gilt für FortiSwitches, die eine FortiGate verwaltet. Der API-Benutzer braucht dasselbe Leserecht wie für Access Points.",
                  ],
                ],
              },
              { kind: "heading", text: "Abgleichen" },
              {
                kind: "steps",
                items: [
                  "Verknüpfen: Bei gleicher Seriennummer geschieht das von selbst. Passt nur Adresse oder Name, steht unter „Switches“ ein Vorschlag, den du mit „Passt“ bestätigst. Sonst wählst du mit „Quelle wählen“ den Zabbix-Host oder FortiSwitch.",
                  "Wo noch kein VLAN eingetragen ist, steht das Gelesene gestrichelt auf dem Anschluss. „Ansehen und übernehmen“, oben auf der Seite des Switches oder hier im Abgleich, öffnet ein Fenster mit allen Anschlüssen, bei einem Stack für alle Mitglieder. Für einen einzelnen klickst du auf den Anschluss und wählst „Übernehmen“.",
                  "Klick auf eine Abweichung, hier oder oben auf der Seite des Switches, und wähl, was gelten soll: das Gelesene, das Eingetragene oder „Bewusst so lassen“ mit einem Grund. Mehrere hakst du an.",
                  "Gibt es ein gelesenes VLAN noch nicht, legt das Fenster es mit an; du trägst nur den Namen ein. Bei einer Abweichung legst du es mit „VLAN anlegen“ an und machst an derselben Stelle weiter.",
                ],
              },
              { kind: "heading", text: "Gut zu wissen" },
              {
                kind: "list",
                items: [
                  "Gelesen wird alle paar Stunden. Neue Abweichungen meldet die Glocke einmal je Switch, offene stehen in deinen Aufgaben. Beides nur für Switches, die du pflegst.",
                  "„Bewusst so lassen“ gilt, bis sich das Eingetragene oder das Gelesene ändert. Über den Filter findest du diese Fälle und öffnest sie wieder.",
                  "Bei einem Stack gilt eine Quelle für alle Mitglieder. Die Nummer im Stack führt zum richtigen Switch, sie muss in der Werkbank stimmen.",
                  "Steht am Switch „Sieht nach einem Stack aus“, meldet er mehrere Mitglieder, ist hier aber nur ein Gerät. Leg die übrigen als eigene Geräte an und wähl „Stack zuordnen“. Pflegst du alle Mitglieder und darfst die Quelle sehen, gilt sie danach von selbst für alle. Löst du den Stack auf, bleibt eine von Hand gewählte Quelle an einem der Switches, meist am Master.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Warum zeigt ein Switch keine Abweichungen, sondern einen Grund?",
                    "Es wurde nur ein Teil gelesen, oder der Stand ist älter als einen Tag.",
                  ],
                  [
                    "Was heißt „nicht zugeordnet“?",
                    "Nummer und Beschriftung des Anschlusses waren nicht eindeutig. Ordne ihn auf der Seite des Switches bei den „Geräteinfos“ unter „VLANs lesen aus“ einmal von Hand zu. Anschlüsse in einem Einschub, etwa „3/4“ oder „A1“, erkennt die Werkbank nur, wenn sie hier genauso heißen.",
                  ],
                  [
                    "Ändert „Übernehmen“ etwas, das schon eingetragen ist?",
                    "Nein, es füllt nur leere Anschlüsse. Wo schon etwas anderes steht, ist es eine Abweichung, und du entscheidest einzeln. Soll das Gelesene immer von selbst gelten, stell den Switch um.",
                  ],
                  ["Wie nehme ich einen Switch ganz aus?", "Wähl als Quelle „Nichts lesen“."],
                ],
              },
            ],
            links: [
              { to: "/bestand/netz/vlans/abgleich", label: "Zum VLAN-Abgleich" },
              { to: "/bestand/racks/geraete", label: "Zur Infrastruktur" },
            ],
            topics: [["it-bestand", "vlans-automatisch"]],
          },
          {
            id: "vlans-automatisch",
            title: "VLANs vom Switch übernehmen",
            roles: [NETZ_READER, NETZ_EDITOR, NETZ_ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Du kannst jeden Switch darauf umstellen, dass gelesene VLANs von selbst am Anschluss stehen. Danach gibt es dort nichts mehr zu übernehmen, Änderungen findest du im Verlauf. Am Switch ändert die Werkbank nie etwas.",
              },
              { kind: "heading", text: "Umstellen" },
              {
                kind: "steps",
                items: [
                  "Klick auf der Seite des Switches neben „VLANs am Switch gelesen“ auf „Von selbst übernehmen“, oder im VLAN-Abgleich auf „Vorschau ansehen“. Bis du unten umstellst, ändert sich nichts.",
                  "Wähl die Switches. Wo etwas anderes eingetragen ist als am Switch, entscheidest du je Anschluss: „Vom Switch nehmen“ oder „Festhalten“. Was bisher „bewusst so gelassen“ war, ist zum Festhalten vorgewählt.",
                  "Verbindungen zu Switches und Firewalls sind ebenfalls zum Festhalten vorgewählt.",
                  "Trag ein, an welchen Anschlüssen RADIUS das VLAN vergibt, z. B. „1-24, 30“, und stell um.",
                ],
              },
              { kind: "heading", text: "Woher ein Anschluss seine VLANs hat" },
              {
                kind: "terms",
                items: [
                  [
                    "Vom Switch",
                    "Was gelesen ist, steht da. Ändert es sich, steht im Verlauf „vom Switch gelesen“ mit der Zeit, in der die Änderung geschehen ist. Wer sie gemacht hat, ist nicht bekannt.",
                  ],
                  [
                    "Festgehalten (Schloss)",
                    "Die VLANs bleiben, wie sie sind. Ist der Switch anders eingestellt, steht das oben auf der Seite, in deinen Aufgaben und in der Glocke. Mit „Klären“ sagst du, was stimmt. Selbst ändern kannst du die VLANs nur an solchen Anschlüssen.",
                  ],
                  [
                    "Vergibt RADIUS (R)",
                    "Das VLAN wechselt dort mit dem Gerät. Du siehst das zuletzt gelesene, im Verlauf stehen die Wechsel nicht.",
                  ],
                  [
                    "Von Hand",
                    "Der Switch meldet diesen Anschluss nicht. Du trägst die VLANs selbst ein.",
                  ],
                ],
              },
              {
                kind: "text",
                text: "Klick auf einen Anschluss, um das zu ändern, oder nutz „Mehrere wählen“. Wechselt ein Anschluss in 7 Tagen dreimal das VLAN, fragt die Werkbank, ob dort RADIUS das VLAN vergibt.",
              },
              { kind: "heading", text: "Der Switch meldet überall VLAN 1" },
              {
                kind: "text",
                text: "Manche Switches führen alles in VLAN 1, und erst der Switch darüber steckt es in das richtige VLAN. Ein Anschluss zeigt dann zum Beispiel „VLAN 1, über Uplink 20 Clients“ und einen kleinen Pfeil. Beim VLAN 20 zählt er mit.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "VLAN am Switch noch nicht eingestellt",
                    "Der Hinweis steht oben auf der Seite des Switches und nennt den Uplink und die betroffenen Anschlüsse. Unter „Infrastruktur“ findest du alle solchen Switches mit dem Filter „VLAN noch nicht eingestellt“. Stellst du am Switch das richtige VLAN ein, verschwindet alles beim nächsten Lesen.",
                  ],
                  [
                    "Uplink unklar",
                    "Es fehlt das Kabel zum Switch darüber, oder zwei Wege führen in verschiedene VLANs. Trag das Kabel ein oder prüf die Wege. Oder der Switch darüber wird gerade nicht gelesen. Der Hinweis nennt den Grund. So lange bleiben die eingetragenen VLANs, wie sie sind, und ein noch nicht umgestellter Switch lässt sich nicht umstellen.",
                  ],
                ],
              },
              { kind: "heading", text: "Den Switch auf das richtige VLAN umstellen" },
              {
                kind: "text",
                text: "Pflegst du einen Switch von Aruba, zeigt dir der Hinweis mit „Befehle anzeigen“ die passenden Befehle für AOS-CX oder AOS-S. Du führst sie selbst am Switch aus, die Werkbank schickt nichts dorthin. Probier sie zuerst an einem Switch aus, der wenig stört.",
              },
              {
                kind: "steps",
                items: [
                  "Prüf, ob der genannte Uplink wirklich der Weg nach oben ist. Fehlt ein Kabel in der Werkbank, kann sie das nicht wissen.",
                  "Prüf, ob dein Management-VLAN am Uplink getaggt ist. Läuft es über VLAN 1, sperrst du dich aus. Setz den Haken, dann erscheinen die weiteren Schritte.",
                  "Starte die automatische Rücknahme. Klappt etwas nicht, kommt der alte Stand nach der gewählten Zeit zurück. In einem Stack mit AOS-S geht das nicht, halte dort die Konsole bereit.",
                  "Stell um. Der Uplink kommt zuletzt, bis dahin sind die Geräte kurz ohne Netz.",
                  "Teste an einem PC, einem Telefon und einem Access Point. Dann schaltest du die Rücknahme ab und speicherst.",
                ],
              },
              {
                kind: "text",
                text: "Steht statt des Knopfs „Noch keine Befehle zum Umstellen“ da, nennt die Werkbank den Grund, zum Beispiel ein fehlendes Modell am Gerät oder mehrere Kabel nach oben ohne gemeinsames Bündel. Hat auch der Switch darüber noch VLAN 1, stell den zuerst um.",
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Warum steht eine Nummer gestrichelt da?",
                    "Dieses VLAN gibt es in der Werkbank noch nicht. Leg es mit „Anlegen“ oben auf der Seite an, dann steht es ohne weiteren Schritt mit Namen am Anschluss.",
                  ],
                  [
                    "Was ist, wenn der Switch nicht erreichbar ist?",
                    "Dann ändert sich nichts. Übernommen wird nur, was vollständig gelesen und höchstens einen Tag alt ist.",
                  ],
                  [
                    "Wie komme ich zurück zur Pflege von Hand?",
                    "Wähl bei den „Geräteinfos“ unter „VLANs lesen aus“ eine andere Quelle oder „Nichts lesen“. Was an den Anschlüssen steht, bleibt. Findet die Werkbank über eine neue Seriennummer von selbst eine andere Quelle, gilt dasselbe: Stell den Switch dann neu um.",
                  ],
                  [
                    "Und die Liste „Anschlüsse“ als CSV?",
                    "Dort lassen sich VLANs nur an festgehaltenen Anschlüssen ändern und an solchen, die von Hand gepflegt werden.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/netz/vlans/umstellen", label: "Zur Vorschau" }],
          },
          {
            id: "netz-bereiche",
            title: "Pflegebereiche: wer was pflegt",
            roles: [NETZ_READER, NETZ_EDITOR, NETZ_ADMIN, ...RACKS],
            blocks: [
              {
                kind: "text",
                text: "Damit mehrere Abteilungen dieselben Listen nutzen können, gehören interne Netze, übergeordnete Netze, VLANs, Racks und Geräte zu einem Bereich. Lesen dürfen alle mit dem passenden Recht alles; ändern darf einen Eintrag nur, wem sein Bereich freigegeben ist.",
              },
              {
                kind: "terms",
                items: [
                  ["Lesen", "sieht alles; pflegt, was in freigegebenen Bereichen liegt"],
                  [
                    "Pflegen",
                    "pflegt DNS-Zonen und öffentliche IPs; interne Netze, VLANs, Racks und Geräte nur in freigegebenen Bereichen, sobald es Bereiche gibt",
                  ],
                  [
                    "Verwalten",
                    "pflegt alles, auch Einträge ohne Bereich; mit „Netz: Verwalten“ legst du die Bereiche fest",
                  ],
                ],
              },
              {
                kind: "hint",
                text: "Mit dem ersten Bereich ändert sich das Recht „Pflegen“: Es gilt dann nicht mehr für alle internen Netze, VLANs, Racks und Geräte. Einträge ohne Bereich pflegt nur noch, wer „Verwalten“ hat.",
              },
              { kind: "heading", text: "Bereich anlegen" },
              {
                kind: "steps",
                items: [
                  "Öffne IT-Bestand › Verwaltung › Pflegebereiche und wähl „Bereich anlegen“. Die Seite siehst du nur mit „Netz: Verwalten“; vorher bestätigst du deine Anmeldung.",
                  "Gib dem Bereich einen Namen, meist den der Abteilung, und füg Personen oder Profile hinzu.",
                  "Wähl auf Wunsch die zuständige Abteilung. Sie ist dann bei allem, was in diesem Bereich neu dazukommt, schon ausgewählt.",
                  "Ordne zu, was schon da ist: unter IP-Adressen, VLANs, Racks und Infrastruktur ankreuzen, „Bearbeiten“, „Bereich“. Wie viele Einträge noch keinen haben, steht auf der Seite der Bereiche; ein Klick auf die Zahl zeigt sie.",
                ],
              },
              { kind: "heading", text: "Im Alltag" },
              {
                kind: "list",
                items: [
                  "Sobald es einen Bereich gibt, ist er Pflicht, auch wenn du ältere Einträge bearbeitest. DNS-Zonen und öffentliche IPs haben keinen Bereich, aber eine zuständige Abteilung.",
                  "Bist du in genau einem Bereich Mitglied, ist er schon gewählt, auch beim Import. Bei mehreren stehen deine oben. Bei einem neuen Gerät ist der Bereich seines Racks vorgeschlagen.",
                  "Die zuständige Abteilung folgt dem Bereich, bis du sie selbst wählst. Änderst du sie am Bereich, bleibt sie bei vorhandenen Einträgen, wie sie ist.",
                  "Die zuständige Abteilung ist bei Netzen, VLANs, DNS-Zonen, öffentlichen IP-Blöcken, Racks und Infrastruktur Pflicht, sobald in den Stammdaten welche stehen. Trag sie am Bereich ein, dann ist sie bei jedem neuen Eintrag darin schon gewählt.",
                  "Gemeinsam genutzte Geräte, zum Beispiel Blenden, haben weder Bereich noch Abteilung. Ändern darf sie, wer irgendeinen Bereich pflegt.",
                  "Ältere Einträge ohne Abteilung bleiben, bis jemand ihre Angaben bearbeitet. Du findest sie in den Listen mit dem Filter „Ohne Abteilung“.",
                  "Aus einem Bereich herausnehmen kannst du nichts, nur in einen anderen verschieben. Löschen lässt er sich erst, wenn nichts mehr dazugehört.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Was heißt „wirkt nicht“ bei einer Freigabe?",
                    "Der Person fehlt das Recht „Netz“ oder „Racks & Kabel“ in der Rechteverwaltung. „Lesen“ genügt.",
                  ],
                  [
                    "Wie bekommen vorhandene Einträge die Abteilung?",
                    "In der Liste „Ohne Abteilung“ filtern, die Einträge ankreuzen, „Bearbeiten“, „Zuständige Abteilung“. Übergeordnete Netze änderst du einzeln. Für öffentliche IPs steht hinter „…“ oben rechts „Abteilung für mehrere Blöcke“.",
                  ],
                ],
              },
            ],
            links: [
              {
                to: "/bestand/netz/bereiche",
                label: "Zu den Pflegebereichen",
                roles: [NETZ_ADMIN],
              },
            ],
          },
          {
            id: "oeffentliche-ips",
            title: "Öffentliche IPs",
            roles: [NETZ_READER, NETZ_EDITOR, NETZ_ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Unter Netz › Öffentliche IPs stehen die Adressblöcke deiner Provider und je Adresse, wofür sie genutzt wird. Was im DNS auf eine Adresse zeigt, liest die Werkbank aus den DNS-Zonen dazu; dort pflegst du es auch.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Block",
                    "ein Netz vom Provider, z. B. 203.0.113.8/29, mit Bezeichnung, Provider, Standort, zuständiger Abteilung und Vertrag",
                  ],
                  ["vergeben", "die Adresse ist mit Zweck eingetragen"],
                  ["frei", "die Adresse ist nicht eingetragen"],
                  [
                    "Netz und Broadcast",
                    "die erste und letzte Adresse eines IPv4-Blocks; sie lassen sich nicht vergeben",
                  ],
                  [
                    "zu klären",
                    "etwas passt nicht zusammen, z. B. eine freie Adresse, auf die ein Name zeigt, oder ein fehlender Reverse-Eintrag",
                  ],
                ],
              },
              {
                kind: "list",
                items: [
                  "Oben steht unter „Punkte zu klären“, was nicht zusammenpasst, mit einem Knopf direkt zur Adresse.",
                  "Jeder Block hat seine eigene Tabelle. Ein Klick auf eine Adresse öffnet sie als Blatt von rechts. Kleine IPv4-Blöcke (bis 256 Adressen) zeigen auch die freien Bereiche; „Eintragen“ beginnt mit der ersten freien Adresse.",
                  "Den Standort eines Blocks wählst du mit „Standort wählen“ oder unter „Block bearbeiten“. Er ist freiwillig. Über den Blöcken zeigst du mit einem Klick nur einen Standort.",
                  "Die zuständige Abteilung steht oben am Block und gilt für alle seine Adressen. Sie ist Pflicht, sobald in den Stammdaten Abteilungen stehen. Fehlt sie an einem älteren Block, führt „Abteilung wählen“ dorthin; mehrere auf einmal änderst du über „…“ oben rechts.",
                  "Mehrere Adressen hintereinander: „Adresse eintragen“ und dann „Eintragen und nächste erfassen“.",
                  "Das Blatt zeigt den Weg einer Adresse: welche Namen hierher zeigen, auch über CNAME, was der Reverse-Eintrag (PTR) sagt, wo die Firewall sie nutzt und welches Gerät am Ziel steht. Was fehlt, ist gestrichelt. Mit „Vorige“ und „Nächste“ oder den Pfeiltasten blätterst du, „Bearbeiten“ und „Adresse freigeben“ stehen immer unten. Den PTR liest die Werkbank nur, wenn du die passende Reverse-Zone unter DNS-Zonen pflegst.",
                  "„Gerät und Ziel intern“ nennt das Gerät am Ziel, wenn unter „Ziel intern“ genau eine Adresse aus deinen Netzen steht und dort ein Gerät verknüpft ist. Sonst steht dort das Gerät, das an der öffentlichen Adresse selbst eingetragen ist.",
                  "Mit Suche oder anderer Sortierung stehen nur die eingetragenen und die genutzten Adressen da. Über die Kästchen änderst du den Zweck mehrerer Adressen, exportierst sie nach Excel oder gibst sie frei.",
                  "Der Reiter „Fremde Adressen“ zeigt Namen deiner öffentlichen Zonen, die auf fremde Adressen zeigen, etwa beim Hoster. Öffne einen Eintrag und bestätige ihn mit Grund; ändern sich Name oder Adresse, ist er wieder offen.",
                  "Unter „Firewall“ steht, wo die FortiGates die Adresse nutzen: als VIP mit dem Ziel im eigenen Netz, im IP-Pool für ausgehende Verbindungen oder als eigene Adresse eines Interfaces. Das kommt aus dem jüngsten FortiGate-Abruf und ist nur zur Anzeige. Einzelheiten siehst du, wenn du „FortiGate lesen“ hast; sonst nur, dass die Firewall die Adresse nutzt.",
                  "Ist eine Adresse als frei eingetragen, wird aber im DNS oder auf der Firewall genutzt, steht sie mit „frei, aber genutzt“ in einer eigenen Zeile und oben unter „Punkte zu klären“.",
                  "Wählst du bei einer Adresse eine Software, steht im Blatt unter „Software“, wer laut den Zuständigkeiten dieser Software zuständig ist. Die Personen siehst du, wenn du den IT-Bestand oder die Software lesen darfst; sonst nur den Namen der Software.",
                  "Unter „Verlauf“ steht, wer eine Adresse wann eingetragen, geändert oder freigegeben hat, mit den geänderten Angaben. Die neuesten drei Einträge stehen gleich da. Der Verlauf bleibt nach dem Freigeben erhalten und gehört zur Adresse, bis du ihren Block löschst.",
                  "„Adresse freigeben“ entfernt nur den Eintrag in der Werkbank. Im DNS und auf der Firewall ändert sich nichts.",
                  "In der Dokumentation verweist du mit „Verweis“ auf eine Adresse, eine Zone oder einen DNS-Eintrag; der Live-Baustein „DNS-Zone“ zeigt die Einträge einer Zone mit Stand. Im Blatt einer Adresse, bei der Zone und beim Eintrag siehst du unter „In der Dokumentation“, welche Seiten darauf verweisen.",
                ],
              },
              {
                kind: "text",
                text: "Lesen darf, wer für Netz „Lesen“ hat; Blöcke und Adressen pflegen und fremde Adressen bestätigen, wer „Pflegen“ hat.",
              },
            ],
            links: [{ to: "/bestand/netz/ips", label: "Zu den öffentlichen IPs" }],
          },
          {
            id: "netz-einrichten",
            title: "DNS-Abgleich einrichten und NetBox ablösen",
            roles: [ADMIN],
            blocks: [
              {
                kind: "steps",
                items: [
                  "Öffne Verwaltung › Verbindungen › DNS-Abgleich. Wähle den öffentlichen Resolver, lege fest, ob die TTL verglichen wird, hake „DNS-Abgleich einschalten“ an und speichere.",
                  "Gib vom Server der Werkbank ausgehendes DNS (Port 53, UDP und TCP) ins Internet frei. Damit liest der Abgleich die TTL öffentlicher Zonen direkt bei deren Nameservern. Ohne die Freigabe läuft er weiter, die TTLs sind dann nur geschätzt.",
                  "Für interne Zonen trag bis zu zwei interne DNS-Server als IP-Adresse ein, z. B. die Domänencontroller. Die Werkbank muss sie auf Port 53 (UDP und TCP) erreichen; gib dafür nur diesen Port frei. Leg die Zone als „intern“ mit Prüfung „interne DNS-Server“ an und wähle „DNS-Server prüfen“.",
                  "Lege die Zonen unter IT-Bestand › Netz › DNS-Zonen an und lies je Zone die Zonendatei deines Anbieters ein.",
                  "Hast du bisher NetBox genutzt: Trag die Verbindung unter Verwaltung › Verbindungen › NetBox ein. „Verbindung prüfen“ sagt dir, ob dem Token Leserechte fehlen. Unter „View“ legst du auf Wunsch fest, aus welcher View die DNS-Zonen kommen.",
                  "DNS-Zonen, Netze, Racks und Geräte holt danach unter „Import und Export“, wer sie pflegt.",
                  "Prüfe danach die Zonen, den DNS-Abgleich und die Racks. Passt alles, entfernst du die Verbindung zu NetBox mit „Verbindung entfernen“; der Token wird dabei gelöscht.",
                ],
              },
            ],
          },
        ],
      },
      {
        title: "Racks",
        roles: [...RACKS, ADMIN],
        topics: [
          {
            id: "racks",
            title: "Racks",
            roles: RACKS,
            blocks: [
              {
                kind: "text",
                text: "Unter „Racks“ stehen alle Serverräume und Etagenverteiler nach Standort, jeder mit seinen Racks als kleine Zeichnung. Ein Klick auf ein Rack öffnet es in seinem Raum. „Tabelle“ zeigt dieselben Racks als Liste je Standort, zum Sortieren, Ändern und Exportieren.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Höheneinheit (HE)",
                    "so wird die Höhe im Rack gezählt; HE 1 ist ganz unten. Halbe gehen auch: 12,5 heißt ab der oberen Hälfte von HE 12",
                  ],
                  [
                    "ganze Tiefe",
                    "das Gerät belegt Vorder- und Rückseite, von der anderen Seite steht „Rückseite“ dabei",
                  ],
                  [
                    "halbe Tiefe",
                    "auf der anderen Seite passt noch ein Gerät halber Tiefe, z. B. zwei Patchfelder hintereinander",
                  ],
                  [
                    "senkrechte Steckdosenleiste",
                    "sitzt seitlich neben den Geräten und belegt keine Höheneinheit",
                  ],
                ],
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "list",
                items: [
                  "Ein Raum, der unter „Standorte“ als Serverraum oder Etagenverteiler gekennzeichnet ist. Das macht, wer „Standorte“ verwalten darf.",
                  "Das Recht „Racks & Kabel: Pflegen“ oder ein Bereich, der dir freigegeben ist.",
                ],
              },
              { kind: "heading", text: "Anlegen und füllen" },
              {
                kind: "steps",
                items: [
                  "„Rack anlegen“: Raum, Name, Zahl der Höheneinheiten und zuständige Abteilung genügen. In einem Raum, der schon Racks hat, steht der Knopf unter „…“.",
                  "Den Namen schlägt die Werkbank vor: ein Präfix je Art des Raums und die nächste Nummer über alle Standorte. Du kannst ihn ändern.",
                  "Tipp im Rack auf einen freien Platz und such, was dort hinkommt: ein vorhandenes Gerät oder ein Modell für ein neues.",
                ],
              },
              { kind: "heading", text: "Ändern und löschen" },
              {
                kind: "list",
                items: [
                  "Zum Umsetzen ziehst du ein Gerät an einen anderen Platz, auch in ein anderes Rack im selben Raum. Mit dem Finger ziehst du am Griff links. „Rückgängig“ in der Meldung setzt es zurück.",
                  "„Racks ordnen“ unter „…“ legt fest, wie die Racks von links nach rechts stehen: ziehen oder die Pfeile nehmen, dann speichern. Das gilt für alle. Du siehst es ab zwei Racks und nur, wenn du alle im Raum pflegst.",
                  "In der Ansicht „Tabelle“ änderst du über die Kästchen Bereich oder Abteilung mehrerer Racks. „Excel-Export“ gibt es für alle oder die Auswahl.",
                  "Löschen lässt sich ein Rack erst, wenn es leer ist. Niedriger wird es nur, wenn oben nichts mehr sitzt.",
                ],
              },
              { kind: "heading", text: "Platz finden" },
              {
                kind: "list",
                items: [
                  "„Platz für“ zeigt, wo ein Gerät noch hinpasst: Wähl, wie viele Höheneinheiten es braucht. Passende Lücken sind grün, zu volle Racks im selben Raum bleiben blass daneben.",
                  "Gezählt wird nur, was am Stück und vorn wie hinten frei ist. Ein Gerät halber Tiefe passt oft auch dort, wo eine Seite schon belegt ist.",
                ],
              },
              { kind: "heading", text: "Raum oder Gerät finden und wechseln" },
              {
                kind: "list",
                items: [
                  "Such auf der Seite „Racks“ nach Raum, Haus, Etage oder Standort, z. B. „haus b 1.09“. Auch Geräte im Rack findest du so, der Treffer ist in der Zeichnung hervorgehoben. „Ohne Rack“ zeigt Räume, in denen noch keins steht.",
                  "Bist du schon in einem Raum, klick auf seinen Namen. Ganz oben stehen die Räume, zu denen eine feste Leitung führt, darunter alle nach Standort. „Racks“, „Kabel“ oder „3D“ bleibt beim Wechsel eingestellt.",
                ],
              },
              { kind: "heading", text: "Ansicht im Raum" },
              {
                kind: "list",
                items: [
                  "„Größe“: „Automatisch“ füllt die Höhe des Fensters, „Groß“ die Breite, „Kompakt“ bleibt klein. Passen nicht alle Racks nebeneinander, scrollst du zur Seite.",
                  "„Vollbild“ zeigt nur die Racks, mit Esc kommst du zurück. „Raum im Grundriss“ zeigt die Technikräume der Etage.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Woher kommt das Präfix im Namen?",
                    "Aus den Stammdaten des IT-Bestands unter „Nummernkreise“, eins für Serverräume und eins für Etagenverteiler. Vorhandene Racks behalten ihren Namen.",
                  ],
                  [
                    "Darf die zuständige Abteilung das Rack ändern?",
                    "Nicht dadurch, sie ist nur eine Angabe. Ändern darf, wer den Bereich pflegt.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/racks", label: "Zu den Racks" }],
            topics: [["it-bestand", "rack-geraete"]],
          },
          {
            id: "rack-standorte",
            title: "Technikräume auf dem Grundriss",
            roles: RACKS,
            blocks: [
              {
                kind: "text",
                text: "Unter „Standorte“ siehst du alle Gebäude und Etagen mit Grundriss. Technikräume sind grün schraffiert und tragen ein Rack-Symbol. Sehr kleine haben ein Fähnchen mit ihrer Nummer, das du anklicken kannst.",
              },
              { kind: "heading", text: "Vom Grundriss zum Rack" },
              {
                kind: "steps",
                items: [
                  "Wähl links im Baum die Etage oder such oben nach einem Raum oder Rack.",
                  "Tipp im Grundriss oder in der Liste auf einen Technikraum. Daneben stehen seine Racks mit Belegung und Bereich.",
                  "Ein Klick auf ein Rack öffnet den Raum. „Standorte“ ganz oben führt zurück zum Grundriss.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Warum steht an Büros nur eine Nummer?",
                    "Die Nutzung sieht nur, wer „Standorte“ verwaltet oder den IT-Bestand lesen darf, Arbeitsplätze, Personen und Geräte nur, wer den IT-Bestand lesen darf. Hat ein Raum keine Nummer, steht dort „Raum ohne Nummer“.",
                  ],
                  [
                    "Ein Technikraum fehlt. Wer trägt ihn ein?",
                    "Wer „Standorte: Verwalten“ hat. Gib der IT Bescheid.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/standorte", label: "Zu den Standorten" }],
          },
          {
            id: "access-points",
            title: "Access Points auf dem Grundriss",
            blocks: [
              {
                kind: "text",
                text: "Access Points zeichnest du unter „Standorte“ frei auf dem Grundriss ein, auch auf dem Flur. Ein Platz ist die Stelle mit Name, Bereich und Anschluss. Das Gerät darauf erkennt die Werkbank an der Seriennummer. Es kann wechseln, der Platz bleibt.",
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "list",
                items: [
                  "Du darfst „Racks & Kabel“ bearbeiten und pflegst den Bereich. Alle anderen sehen die Access Points nur.",
                  "Die Etage gibt es schon. Hat sie keinen Grundriss, trägst du ihn mit „Hier eintragen“ ohne Stelle ein und zeichnest ihn später mit „Einzeichnen“ nach.",
                ],
              },
              { kind: "heading", text: "Einzeichnen" },
              {
                kind: "steps",
                items: [
                  "Öffne die Etage und tippe auf „Access Points einzeichnen“. Aus der Liste „Access Points“ führt „Platz wählen“ dorthin.",
                  "Pflegst du mehrere Bereiche, wähl einmal, zu welchem sie gehören.",
                  "Wähl den Access Point. Du siehst zuerst nur die, deren Firewall zu diesem Standort gehört. „Alle anzeigen“ holt die übrigen dazu.",
                  "Tippe auf die Stelle im Grundriss. Damit ist er gespeichert, und sein Ort ist diese Etage. Mit „+“, zwei Fingern oder Strg und Mausrad vergrößerst du den Grundriss vorher.",
                  "Mach mit dem nächsten weiter oder tippe auf „Fertig“. „Rückgängig“ in der Meldung nimmt den letzten zurück.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Der Name kommt aus der FortiGate. Name, Bereich und Anschluss änderst du danach am Access Point.",
                  "„Vermutlich Ersatz“: Ein neues Gerät heißt wie ein Platz, dessen Gerät weg oder offline ist. „Bei … tauschen“ setzt es dort ein.",
                  "„Ohne FortiGate eintragen“ legt ein anderes Modell oder einen leeren Platz an. Gibt es kein neues Gerät, heißt der Knopf „Access Point setzen“.",
                ],
              },
              { kind: "heading", text: "Standorte der Firewalls" },
              {
                kind: "text",
                text: "Eine FortiGate meldet nicht, wo ihre Access Points hängen. Die Werkbank schließt es aus dem Standort der Firewall.",
              },
              {
                kind: "list",
                items: [
                  "Von selbst erkannt: Die Firewall steht in einem Rack an diesem Standort, oder dort ist schon ein Access Point von ihr eingezeichnet.",
                  "Sonst öffnest du unter „Access Points“ den Knopf „Standorte der Firewalls“ und kreuzt die Standorte an. Dafür brauchst du auch das Recht „FortiGate“ und einen eigenen Bereich.",
                  "Was du ankreuzt, gilt statt des Erkannten. Nimmst du alle Kreuze weg, gilt wieder, was die Werkbank erkennt.",
                  "Versorgt eine Firewall mehrere Standorte, stehen ihre Access Points an jedem davon zur Wahl, bis sie eingezeichnet sind.",
                ],
              },
              { kind: "heading", text: "Ändern und löschen" },
              {
                kind: "list",
                items: [
                  "„Verschieben“: Symbol ziehen, neue Stelle antippen oder die Pfeile nutzen, dann „Hier lassen“.",
                  "„Gerät tauschen“ setzt ein neues Gerät ein oder wechselt die Geräte zweier Plätze. Name, Lage, Anschluss und Verlauf bleiben am Platz.",
                  "„Gerät herausnehmen“ lässt den Platz leer. „Platz löschen“ entfernt ihn samt Verlauf und gibt den Anschluss am Patchfeld frei.",
                ],
              },
              { kind: "heading", text: "Stand am Symbol" },
              {
                kind: "text",
                text: "Laut FortiGate: grüner Punkt online, „!“ offline, „?“ fehlt in der FortiGate, „–“ Status unbekannt. Von Hand eingetragene haben kein Zeichen. Von selbst verschwindet kein Platz.",
              },
              { kind: "heading", text: "Liste über alle Standorte" },
              {
                kind: "text",
                text: "Unter „Racks & Kabel“ zeigt „Access Points“ alle mit Stand, Ort, Gerät samt Firmware, Firewall und Switch-Anschluss. Vor jedem Namen steht dasselbe Zeichen wie auf dem Grundriss. Dafür brauchst du das Recht „Racks & Kabel“.",
              },
              {
                kind: "list",
                items: [
                  "Sie ist nach Firewall gruppiert, ohne das Recht „FortiGate“ nach Standort; dann fehlt auch die Firewall. Der Kopf jeder Gruppe zeigt mit Balken und Zahlen, wie viele online sind.",
                  "„Zu klären“ über der Liste nennt, was offline ist, wo ein VLAN oder der Anschluss fehlt und was noch einzuzeichnen ist. Der Knopf daneben zeigt nur diese Access Points.",
                  "Dort steht auch je Standort, wie viele noch einzuzeichnen sind. Der Filter „Standort“ zeigt nur diese und die schon eingezeichneten dort.",
                  "Ein Klick auf eine Zeile öffnet rechts ein Blatt mit Ort, Gerät, Weg zum Switch und Verlauf, mit dem Recht „FortiGate“ auch mit den SSIDs. „Vorige“ und „Nächste“ blättern durch die Liste, auch die Pfeiltasten.",
                  "Im Blatt kannst du bearbeiten und das Gerät tauschen, wenn du den Bereich pflegst. Verschieben und löschen geht am Grundriss.",
                  "Zum Grundriss kommst du über das Symbol beim Ort oder „Im Grundriss zeigen“. „Access Points“ oben führt von dort zurück ins Blatt.",
                  "„Platz wählen“ steht bei allen, die noch keinen haben. „Excel-Export“ lädt alle Treffer.",
                  "Nach Status und Firmware sortierst du über „Sortieren“.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Der Weg zum Switch fehlt. Was tun?",
                    "Tippe dort auf „Anschluss wählen“. Zur Wahl stehen eingebaute Patchfelder und nur Anschlüsse ohne feste Leitung dahinter. Steht in der Liste „kein Switch“, fehlt noch das Kabel vom Patchfeld zum Switch; das steckst du am Patchfeld mit „Verbinden“.",
                  ],
                  [
                    "Warum fehlt „Access Points einzeichnen“?",
                    "Entweder haben schon alle einen Platz, oder du pflegst keinen Bereich. Neue Geräte aus der FortiGate und die Notiz am Platz sieht nur die IT. Fehlen sie auch dort, darf der API-Benutzer der FortiGate vielleicht noch kein WLAN lesen.",
                  ],
                  ["Woher kommt das Kürzel im Namen?", "Aus den Stammdaten unter „Nummernkreise“."],
                ],
              },
            ],
            links: [{ to: "/bestand/standorte", label: "Zu den Standorten" }],
          },
          {
            id: "access-points-wlan",
            title: "SSIDs und VLANs der Access Points",
            blocks: [
              {
                kind: "text",
                text: "Im Blatt eines Access Points siehst du, welche WLANs er laut FortiGate ausstrahlt und ob an seinem Switch-Anschluss die VLANs anliegen, die er dafür braucht. Die Werkbank liest nur, sie ändert weder FortiGate noch Switch noch RADIUS-Server.",
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "list",
                items: [
                  "Rechte: „Racks & Kabel“ und „FortiGate“ für die SSIDs, dazu „Netz“ für den Abgleich der VLANs.",
                  "Der API-Benutzer der FortiGate darf WLAN lesen.",
                  "Der Access Point hat einen Platz und einen Weg bis zum Switch, und die VLANs dieses Switches werden gelesen.",
                ],
              },
              { kind: "heading", text: "Ansehen" },
              {
                kind: "steps",
                items: [
                  "Öffne „Racks & Kabel“ › „Access Points“ und tippe auf eine Zeile.",
                  "„WLANs (SSIDs)“ zeigt je SSID die Funkbänder und den Weg ins Netz.",
                  "„VLANs am Anschluss“ zeigt jedes nötige VLAN mit „liegt an“ oder „fehlt“ und wofür es gebraucht wird.",
                  "Fehlt eins, führt „VLANs am Switch ansehen“ zum Anschluss. Umstellen musst du es am Switch selbst.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Bridge: Die Geräte gehen direkt am Switch-Anschluss ins Netz, ihr VLAN muss dort tagged anliegen.",
                  "Tunnel: Die Geräte laufen über die FortiGate, dafür braucht der Anschluss kein eigenes VLAN.",
                  "Untagged liegt das Netz an, über das der Access Point selbst verwaltet wird, wenn in der FortiGate kein anderes eingestellt ist.",
                  "„Liegt zusätzlich an“ ist nur ein Hinweis. Mehr VLANs als nötig sind kein Fehler.",
                  "In der Liste steht unter dem Switch-Anschluss „VLAN 30 fehlt“. Der Filter „VLAN fehlt“ zeigt alle, bei denen etwas fehlt; der Excel-Export hat dafür eine Spalte.",
                ],
              },
              { kind: "heading", text: "VLANs, die RADIUS vergibt" },
              {
                kind: "text",
                text: "Vergibt ein RADIUS-Server die VLANs bei der Anmeldung, kann die Werkbank sie nicht lesen. Bis du sie hinterlegst, steht dort „teilweise nicht prüfbar“.",
              },
              {
                kind: "steps",
                items: [
                  "Tippe bei der SSID auf „RADIUS-VLANs hinterlegen“. Dafür musst du in „Racks & Kabel“ einen Bereich pflegen.",
                  "Wähl die VLANs aus, die RADIUS vergeben kann, oder „keine“.",
                  "Speichere. Das gilt für alle Access Points dieser FortiGate, die die SSID ausstrahlen.",
                ],
              },
              { kind: "heading", text: "Betrieb" },
              {
                kind: "text",
                text: "Hier steht, seit wann er angemeldet ist, wann er zuletzt neu gestartet hat, wie schnell die Leitung ist und wie stark die Funkkanäle belegt sind. „Meldet sich an“ nennt den Switch, den der Access Point selbst sieht. „weicht ab“ heißt: Er steckt woanders als eingetragen.",
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Warum steht dort „nicht prüfbar“?",
                    "Der Grund steht dabei: Es fehlt der Weg zum Switch, die VLANs des Switches sind älter als ein Tag oder unvollständig, oder der Access Point steckt an einem anderen Anschluss.",
                  ],
                  [
                    "Alles liegt an, trotzdem geht das WLAN nicht. Warum?",
                    "Geprüft wird nur der Anschluss des Access Points. Ob das VLAN auch zwischen den Switches und bis zur Firewall durchgeht, musst du dort nachsehen.",
                  ],
                  [
                    "Wie viele Geräte sind im WLAN angemeldet?",
                    "Das liest die Werkbank bewusst nicht.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/racks/access-points", label: "Zu den Access Points" }],
          },
          {
            id: "topologie",
            title: "Topologie: wie Switches und Firewalls zusammenhängen",
            roles: RACKS,
            blocks: [
              {
                kind: "text",
                text: "„Topologie“ unter „Racks & Kabel“ zeigt alle Switches, Router und Firewalls mit ihren Leitungen, als Netzplan, in 3D oder als Liste. Du siehst, woran ein Gerät hängt und was ohne Netz ist, wenn es ausfällt.",
              },
              { kind: "heading", text: "Woher die Verbindungen kommen" },
              {
                kind: "list",
                items: [
                  "„eingetragen“: aus den Kabeln, die in der Werkbank stehen, auch über Patchfelder und feste Leitungen.",
                  "„gelesen“: Der Switch meldet selbst, welches Gerät an welchem Anschluss hängt. Das holt die Werkbank aus Zabbix oder von der FortiGate.",
                  "„nicht bestätigt“ (gestrichelt): Ein Kabel ist eingetragen, der Switch meldet dort aber niemanden.",
                  "„anders als eingetragen“ (orange): Der Switch meldet dort ein anderes Gerät als das eingetragene.",
                ],
              },
              {
                kind: "text",
                text: "Gelesenes ändert deine Einträge nie von selbst. Es gilt 24 Stunden, danach zeigt der Plan wieder nur die Kabel.",
              },
              { kind: "heading", text: "Im Netzplan" },
              {
                kind: "list",
                items: [
                  "Jedes Gebäude hat einen Rahmen mit seinem Namen, darin liegen seine Abschnitte. Hat es keine, stehen die Räume direkt im Gebäude.",
                  "Core-Switches und Firewalls stehen in der Mitte ihres Gebäudes, zusammen mit allen anderen Geräten ihres Raums in einem Kasten. Er liegt meist im Feld seines Abschnitts, sonst steht der Abschnitt unter dem Namen des Raums. Die übrigen Switches stehen nach Abschnitt und Raum darum herum. In Gebäuden ohne Core-Switch stehen die Firewalls oben in ihrem Raum. Den Raum nimmt der Plan vom Rack: Steht „Ohne Raum“ da, gib dem Gerät ein Rack oder einen Raum. Ein gestrichelter Rahmen heißt: Dort ist kein Technikraum, das Gerät ist ohne Rack im Raum.",
                  "Klick auf ein Gerät: Sein Weg zur Firewall ist hervorgehoben, was bei einem Ausfall ohne Netz ist, wird rot. In der Karte stehen oben Name, Raum und IP-Adresse, darunter die Reiter: „Überblick“ zeigt, was ohne das Gerät kein Netz hat und woran es hängt, „Leitungen“ alle Verbindungen nach Raum, „VPN“ die Tunnel einer Firewall, „Gerät“ Modell, Platz und belegte Anschlüsse.",
                  "Klick in der Karte auf ein anderes Gerät springt dorthin. Der Reiter bleibt dabei stehen.",
                  "„Gerät oder Raum suchen“ springt zum Gerät. Mit „VLAN“ siehst du nur, wo ein VLAN ankommt; dafür brauchst du das Recht „Netz“.",
                  "Zoomen: Plan anklicken und das Mausrad nutzen, am Handy zwei Finger, oder „+“ und „−“. „Alles zeigen“ holt den ganzen Plan zurück, „Vollbild“ macht ihn groß.",
                  "Leitungen: Sie laufen mit Abstand nebeneinander. Was am selben Core-Switch hängt, läuft gebündelt. Zeig mit der Maus auf eine Leitung: Sie wird kräftig, die übrigen treten zurück, und beide Enden werden genannt.",
                  "Verschieben: Die Geräte sind gesperrt, bis du unten auf „Anordnung ändern“ klickst. Danach ziehst du ein Gerät mit der Maus oder wählst in der Karte „Verschieben“ und klickst auf die neue Stelle. Die Anordnung gilt sofort für alle. Verschieben kannst du nur Geräte, die du pflegst. „Automatisch anordnen“ stellt sie zurück, „Fertig“ sperrt wieder.",
                  "Tastatur: Pfeiltasten gehen von Gerät zu Gerät, Enter öffnet die Karte. Nach „Anordnung ändern“ verschieben Umschalt und Pfeiltaste das Gerät.",
                ],
              },
              { kind: "heading", text: "Zwei Firewalls im HA-Verbund" },
              {
                kind: "text",
                text: "Ersetzen sich zwei FortiGates gegenseitig, erkennt die Werkbank das aus dem IT-Monitoring. Beide müssen mit ihrer Seriennummer unter „Infrastruktur“ angelegt sein, mehr ist nicht einzutragen.",
              },
              {
                kind: "list",
                items: [
                  "Stehen beide im selben Raum, sind sie im Plan ein Gerät. In den Racks bleiben es zwei.",
                  "Stehen sie in verschiedenen Räumen oder gehören sie zu verschiedenen Bereichen, siehst du beide, verbunden mit einer doppelten Linie „HA“. Die Linie ist kein Kabel.",
                  "Der gefüllte Punkt oder „aktiv“ zeigt, welche beim letzten Abruf gearbeitet hat. Dafür brauchst du das Recht, die FortiGates anzusehen.",
                  "Die Karte zeigt getrennt, was passiert, wenn nur eine ausfällt und wenn beide ausfallen. Geräte, die nur an einer hängen, siehst du dort mit Namen: Eine zweite Leitung fehlt.",
                  "Hängen die beiden an verschiedenen Switches, rechnet die Werkbank damit, dass der Verbund umschaltet, sobald die aktive keinen Weg mehr hat. Ob das bei euch so eingestellt ist, weiß sie nicht; in der Karte steht das unter „So ist gerechnet“.",
                  "Antwortet die FortiGate länger als einen Tag nicht, steht in der Karte, von wann die Angaben sind.",
                  "VPN-Tunnel gelten für beide zusammen.",
                ],
              },
              { kind: "heading", text: "Wenn ein ganzer Raum ausfällt" },
              {
                kind: "text",
                text: "Klick im Netzplan oder in 3D auf einen Raum, such ihn unter „Gerät oder Raum suchen“ oder wähl in der Karte eines Geräts den Knopf „Ausfall von … zeigen“ mit dem Namen des Raums. Blau ist, was im Raum steht, rot, was dadurch in anderen Räumen ohne Netz ist. Gerechnet ist, dass alle Switches und Firewalls darin zugleich ausfallen. Feste Leitungen, die nur durch den Raum führen, zählen weiter. Steht nur ein Teil eines Stacks im Raum, zählt der ganze Stack als ausgefallen. Für Geräte ohne bekannte Leitung lässt sich nichts sagen; das steht dann dabei.",
              },
              { kind: "heading", text: "Punkte klären" },
              {
                kind: "text",
                text: "„Punkte zu klären“ listet auf, wo ein Kabel nicht zu dem passt, was der Switch meldet. Klick auf einen Punkt öffnet ein Fenster: links, was eingetragen und was gelesen ist, rechts deine Möglichkeiten. Entscheiden kann, wer den Switch pflegt.",
              },
              {
                kind: "list",
                items: [
                  "„Das Gelesene“ trägt das gemeldete Kabel ein. Muss dafür ein anderes weg, steht das vorher da.",
                  "„Das Eingetragene“: Die Werkbank stimmt, du steckst das Kabel um. Nach dem nächsten Lesen ist der Punkt weg.",
                  "Meldet sich ein Switch von einem anderen Standort, zeichnet der Plan noch keine Leitung: Über manche Strecken sehen sich Switches, die kein Kabel verbindet. „Geht über die Firewall“ trägt das Kabel zum gewählten Anschluss der Firewall ein. „Direkte Leitung“ nimmst du, wenn es sie wirklich gibt, zum Beispiel über eigene Glasfaser. Ist dort ein anderes Kabel eingetragen, änderst du zuerst das Kabel. Geht es über ein Gerät des Anbieters, nimm „Bewusst so lassen“.",
                  "Steht die Firewall in einem anderen Raum als der Switch, trag den Weg über die Patchfelder am Anschluss ein. Der Punkt verschwindet dann von selbst.",
                  "„Gerät anlegen“ öffnet die Maske für ein neues Gerät mit dem gemeldeten Namen.",
                  "„Art am Gerät ändern“ steht dort, wenn es ein Gerät mit diesem Namen schon gibt, zum Beispiel als Server. Der Plan zeigt nur Switches, Router und Firewalls: Öffne das Gerät, stell unter „Bearbeiten“ die Art um, und der Punkt ist erledigt.",
                  "„Bewusst so lassen“ mit Grund, zum Beispiel beim Gerät eines Anbieters. Der Punkt steht dann unter „Bewusst so gelassen“ und lässt sich dort wieder öffnen. Ändert sich dort etwas, ist er wieder offen.",
                ],
              },
              { kind: "heading", text: "Gefundene Verbindungen als Kabel übernehmen" },
              {
                kind: "list",
                items: [
                  "„Als Kabel übernehmen“ zeigt alle gemeldeten Verbindungen, für die noch kein Kabel eingetragen ist. Du siehst den Knopf, wenn du Geräte pflegst.",
                  "Im selben Raum ist alles schon angekreuzt. Liegt doch ein Patchfeld dazwischen, wähl die Verbindung ab.",
                  "Zwischen zwei Räumen legt die Werkbank kein Kabel an, weil dort Patchfelder dazwischen liegen. Öffne den Anschluss und trag den Weg dort ein.",
                ],
              },
              { kind: "heading", text: "Internet" },
              {
                kind: "text",
                text: "Die Werkbank liest aus der FortiGate, ob eine Firewall selbst ins Internet geht. Dafür musst du die FortiGates im IT-Monitoring ansehen dürfen, sonst bleibt es bei „angenommen“.",
              },
              {
                kind: "list",
                items: [
                  "Durchgezogene Linie: Eine Standardroute führt über eine WAN-Schnittstelle ins Internet. Jede Leitung hat im Netzplan ihre eigene Linie, in 3D bleibt es eine je Firewall.",
                  "Keine Linie: Die Firewall hat keinen eigenen Ausgang, zum Beispiel weil alles über den Tunnel zu einem anderen Standort geht.",
                  "Gepunktete Linie, „Internet (angenommen)“: Die Angaben fehlen oder sind nicht eindeutig. In 3D ist sie gestrichelt.",
                  "Klick auf die Firewall nennt ihre Leitungen mit dem Alias der Schnittstelle, zum Beispiel „DSL (wan1)“. Auch Liste und Excel nennen sie.",
                  "Als WAN zählt eine Schnittstelle mit der Rolle „WAN“ oder mit einer öffentlichen Adresse, auch als Mitglied in SD-WAN. Fehlt eine Leitung, prüf an der FortiGate die Rolle und die Standardroute.",
                  "Ob eine Leitung gerade steht, zeigt der Plan nicht. Auch beim Ausfall zählen die Leitungen ins Internet nicht mit.",
                ],
              },
              { kind: "heading", text: "VPN zwischen Standorten" },
              {
                kind: "text",
                text: "Gestrichelte Linien zwischen zwei Firewalls sind IPsec-Tunnel. Sie laufen neben der Linie „Internet“ her und um andere Standorte herum, in 3D am Boden. Du siehst sie, wenn du die FortiGates im IT-Monitoring ansehen darfst.",
              },
              {
                kind: "list",
                items: [
                  "Zwei Wege: Führen zwischen zwei Firewalls Tunnel über das Internet und über eine eigene Leitung, siehst du im Netzplan zwei Linien. Farbe und Strich stehen unter dem Plan. In 3D bleibt es eine Linie.",
                  "Den Weg erkennt die Werkbank an der Adresse der Gegenstelle: Eine öffentliche heißt Internet, eine private eigene Leitung. Der Name der Leitung ist der Alias der Schnittstelle an der FortiGate. Stimmt der Weg nicht, wähl in der Karte unter „VPN“ den Knopf „Tunnel und Gegenseiten“ und dort bei „läuft über“ den richtigen. Das gilt für beide Enden. Liegen zwischen zwei Firewalls mehrere Tunnel auf demselben Weg und ihre Gegenseite hat jemand zugeordnet, leg den Weg an beiden fest.",
                  "Die Tunnel stammen aus der Konfiguration der FortiGates. Ob ein Tunnel gerade steht oder welcher Weg genutzt wird, zeigt der Plan nicht.",
                  "Klick auf eine Firewall und dann auf den Reiter „VPN“ nennt ihre Tunnel und die andere Seite. „Tunnel und Gegenseiten“ zeigt alle, auch die zu fremden Firmen. Fehlt eine Firewall im Plan, leg sie zuerst unter „Gefundene Geräte“ an.",
                  "„VPN zuordnen“ erscheint, wenn die Werkbank eine Gegenseite nicht erkennt, zum Beispiel bei Einwahl oder wechselnder Adresse. Wähl dort die Firewall oder „Gehört nicht zu uns“. Das musst du je Tunnel nur einmal tun.",
                  "Ein Tunnel zählt nicht als Kabel und nicht beim Ausfall.",
                ],
              },
              { kind: "heading", text: "In 3D" },
              {
                kind: "list",
                items: [
                  "Die Etagen liegen übereinander, darauf stehen die Räume mit ihren Geräten. So siehst du, welche Leitung durch welche Etage läuft.",
                  "Klick auf einen Raum geht heran und zeigt, was mit ihm ausfällt. Klick auf ein Gerät darin zeigt seinen Weg, was mit ihm ausfällt und die Karte wie im Netzplan.",
                  "Jedes Gebäude steht auf einer eigenen Platte, darunter steht sein Name. Seine Abschnitte sind Blöcke mit eigenem Umriss und einer Lücke dazwischen.",
                  "Klick auf eine Platte, einen Block oder einen Namen hebt das Gebäude oder den Abschnitt hervor. Der Rest bleibt blass stehen. Dasselbe geht über die Auswahl „Ort“.",
                  "Die Namen der Räume siehst du, wenn du auf einen Raum zeigst oder einen Abschnitt, ein Gebäude ohne Abschnitte oder eine Etage auswählst. Bei einem gewählten Gerät stehen sie an seinem Weg und an allem, was mit ihm ausfällt, bei einem gewählten Raum an allen Räumen, die mit ihm ausfallen.",
                  "Zeig auf die Platte oder den Namen eines Gebäudes, um zu sehen, wie viele Abschnitte und Geräte es hat. Ist ein Raum orange umrandet, gibt es dort Punkte zu klären.",
                  "Vor den Gebäuden liegt am Boden die Linie „Internet“. Daran hängen alle Firewalls, bei denen es ins Internet geht.",
                  "„Etage“ zeigt nur eine Ebene. „Alles zeigen“ holt den Rest zurück.",
                  "Ziehen dreht, mit der rechten Maustaste verschiebst du. Mit der Tastatur: Pfeiltasten drehen, „+“ und „−“ zoomen, „0“ stellt zurück.",
                  "Wo ein Raum auf seiner Etage steht, ist nur angedeutet. Den genauen Platz siehst du unter „Standorte“.",
                ],
              },
              { kind: "heading", text: "In der Liste" },
              {
                kind: "list",
                items: [
                  "Je Gerät steht dort, woran es hängt, ob es eine zweite Leitung hat, was direkt daran hängt und was mit ihm ausfällt.",
                  "Filter: „Nur eine Leitung“ zeigt Switches ohne zweiten Weg, „In Reihe“ solche, die hinter einem anderen Switch hängen.",
                  "Ein Klick auf die Zeile öffnet die Einzelheiten, von dort führt „Im Netzplan zeigen“ in den Plan. „Excel-Export“ lädt alle Treffer.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Ein Switch fehlt im Plan. Warum?",
                    "Meist steht am Gerät eine andere Art, zum Beispiel „Server“. Öffne es unter „Infrastruktur“ und stell unter „Bearbeiten“ die Art auf „Switch“. Steht auch am Modell die falsche Art, lass sie dort ändern, sonst gilt sie wieder für das nächste Gerät.",
                  ],
                  [
                    "Ein Switch steht ohne Verbindung da. Warum?",
                    "Es ist kein Kabel eingetragen, und es ist nichts gelesen. Trag das Kabel ein oder verknüpfe den Switch auf seiner Seite bei „VLANs lesen aus“ mit seinem Eintrag in Zabbix oder der FortiGate. Ist beides da, kann es einige Stunden dauern, bis der Switch seine Nachbarn meldet.",
                  ],
                  [
                    "Was heißt „Internet (angenommen)“?",
                    "Die Werkbank erkennt bei dieser Firewall nicht, ob sie selbst ins Internet geht, zum Beispiel weil sie nicht im IT-Monitoring ist. Sie nimmt es dann bei jeder Firewall an, die ganz oben im Plan steht.",
                  ],
                  [
                    "Wie verlässlich ist die Angabe zum Ausfall?",
                    "Sie ist aus den bekannten Leitungen berechnet. Fehlt eine im Plan, sieht ein Ausfall schlimmer aus, als er ist. Hängen mehrere Firewalls im selben Netz, rechnet die Werkbank mit jeder als Weg ins Internet und nennt sie. Führt eine davon nicht dorthin, trifft ein Ausfall mehr Geräte als angegeben.",
                  ],
                  [
                    "Meine Firewalls laufen im HA-Verbund, stehen aber einzeln im Plan. Warum?",
                    "Prüf, ob beide mit ihrer Seriennummer unter „Infrastruktur“ angelegt sind und ob keine Nummer doppelt vorkommt. Die Werkbank braucht außerdem einen Abruf der FortiGate, bei dem beide Mitglieder erreichbar waren.",
                  ],
                  [
                    "Eine Firewall des Verbunds hat keine Leitungen. Stimmt das?",
                    "Meist fehlt nur der Eintrag. Trag ihre Kabel ein, sonst sieht der Ausfall der anderen schlimmer aus, als er ist.",
                  ],
                  [
                    "Was mache ich mit „Punkte zu klären“?",
                    "Dort passt ein Kabel nicht zu dem, was der Switch meldet, oder es meldet sich ein Gerät, das nicht eingetragen ist. Es kann auch sein, dass nur eine Seite die Verbindung meldet; dann prüf, was dort wirklich steckt. Öffne den Punkt und entscheide, was gelten soll.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/racks/topologie", label: "Zur Topologie" }],
          },
          {
            id: "gefundene-geraete",
            title: "Switches und FortiGates gesammelt anlegen",
            roles: RACKS,
            blocks: [
              {
                kind: "text",
                text: "FortiGates und die Switches, die an ihnen hängen, kennt die Werkbank schon aus dem IT-Monitoring. Du musst sie deshalb nicht einzeln abtippen: „Gefundene Geräte“ zeigt alle, die noch nicht unter „Infrastruktur“ stehen.",
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "list",
                items: [
                  "Das Recht „Racks & Kabel: Pflegen“ oder ein Bereich, der dir freigegeben ist, dazu das Recht „FortiGate“. Ohne beide siehst du den Knopf nicht.",
                  "Die FortiGate ist im IT-Monitoring eingerichtet und wurde schon abgerufen.",
                ],
              },
              { kind: "heading", text: "Anlegen" },
              {
                kind: "steps",
                items: [
                  "Öffne „Infrastruktur“ und wähl oben bei den gefundenen Geräten „Ansehen“. Auch die Topologie weist darauf hin, wenn etwas fehlt.",
                  "Kreuz an, was zusammen angelegt werden soll, am besten alles aus einem Rack. Dann „Anlegen“.",
                  "Wähl je Typ ein Modell. Die FortiGate nennt bei Switches nur die Seriennummer; ihre ersten sechs Zeichen sind je Modell gleich. Deshalb wählst du es einmal, beim nächsten Mal ist es vorgewählt.",
                  "Gibt es das Modell noch nicht, nimm „neues Modell“. Die Anschlüsse sind schon ausgefüllt, prüf Höhe und Zahl der LWL-Anschlüsse.",
                  "Wähl bei „Platz“ „Im Rack“ und das Rack. Die freien Höheneinheiten sind vorgeschlagen, du kannst jede ändern. Sind die Geräte im Büro, nimm „Im Raum, ohne Rack“ und den Raum.",
                ],
              },
              { kind: "heading", text: "Wenn Raum oder Rack noch fehlt" },
              {
                kind: "text",
                text: "Wähl bei „Platz“ „Noch offen“. Die Geräte sind dann „nicht eingebaut“, stehen aber schon in der Topologie. Einbauen kannst du sie später auf ihrer Seite oder mit einem Tipp auf einen freien Platz im Rack, sobald es Raum und Rack gibt.",
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Was heißt „Vermutlich schon …“?",
                    "Ein Gerät mit demselben Namen, aber ohne Seriennummer gibt es bereits. Trag sie dort ein, dann verschwindet der Eintrag hier. Einen Switch kannst du dort auch unter „VLANs lesen aus“ wählen.",
                  ],
                  [
                    "Warum steht eine FortiGate zweimal da?",
                    "Arbeiten zwei FortiGates als Verbund, ist jede ein eigenes Gerät.",
                  ],
                  [
                    "Warum fehlt ein Switch?",
                    "Gezeigt werden nur Switches, die eine FortiGate verwaltet. Andere legst du mit „Gerät anlegen“ an.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/racks/geraete/gefunden", label: "Zu den gefundenen Geräten" }],
            topics: [
              ["it-bestand", "rack-geraete"],
              ["it-bestand", "topologie"],
              ["it-monitoring", "fortigate-uebersicht"],
            ],
          },
          {
            id: "rack-geraete",
            title: "Infrastruktur-Gerät anlegen und einbauen",
            roles: RACKS,
            blocks: [
              {
                kind: "text",
                text: "Unter „Infrastruktur“ stehen alle Geräte, die den Betrieb tragen, im Rack oder frei im Raum: Server, Switches, Speicher, Patchfelder, Steckdosenleisten, auch Kabelführungen, Fachböden und Blenden. Was Menschen nutzen, zum Beispiel Notebooks, steht unter „Hardware“. Früher hieß die Seite „Rack-Geräte“.",
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "list",
                items: [
                  "Ein Rack, wenn du das Gerät gleich einbauen willst. Hat es keins, weil es zum Beispiel im Büro ist, lies „Gerät ohne Rack im Raum“.",
                  "Das Recht „Racks & Kabel: Pflegen“ oder ein Bereich, der dir freigegeben ist.",
                ],
              },
              { kind: "heading", text: "Über einen freien Platz im Rack" },
              {
                kind: "steps",
                items: [
                  "Tipp im Rack auf den freien Platz. Rack, Höheneinheit und Seite stehen damit schon fest.",
                  "Such unter „Was kommt hier rein?“ nach Name, Modell, Art oder Seriennummer. Enter nimmt den ersten Treffer, sobald die Suche fertig ist.",
                  "Blauer Kasten „Vorhandenes Gerät einbauen“: Geräte, die noch nirgends eingebaut sind und die du bearbeiten darfst. Ab zwei Zeichen findest du dort auch Geräte aus dem IT-Bestand.",
                  "Türkiser Kasten „Neues Gerät anlegen“: Wähl das Modell, die häufigsten stehen oben. Fehlt es, leg es mit „Neues Modell“ gleich mit an.",
                  "Prüf bei einem neuen Gerät den Namen. Gibt es schon ähnliche Geräte, zählt der Vorschlag deren Namen weiter.",
                  "Prüf den Platz im Rack daneben, am Handy darunter, und klick bei Bedarf auf einen anderen. Ist es am angetippten Platz zu eng, ist der nächste passende gewählt.",
                  "„Einbauen“ schließt das Fenster. „Einbauen, noch eins davon“ behält das Modell und geht zum nächsten freien Platz, gut für mehrere gleiche Geräte. Bei einem vorhandenen Gerät oder neuen Modell heißt der Knopf „Einbauen, dann nächstes“ und führt zurück zur Suche.",
                ],
              },
              {
                kind: "text",
                text: "Seriennummer, Rolle, Bereich und zuständige Abteilung stehen unter „Weitere Angaben“. Die Abteilung ist Pflicht: Steht am Bereich eine, ist sie schon gewählt, sonst ist „Weitere Angaben“ gleich offen. Bei gemeinsam genutzten Geräten entfallen Bereich und Abteilung. Dort legst du das Gerät auf Wunsch auch in der Hardware-Liste an. Was nicht mehr ins Rack passt, ist gesperrt und gekennzeichnet.",
              },
              { kind: "heading", text: "Über die Liste „Infrastruktur“" },
              {
                kind: "steps",
                items: [
                  "Wähl unter „Infrastruktur“ „Gerät anlegen“. So legst du auch Geräte an, die noch in kein Rack kommen.",
                  "Entscheide, ob das Gerät nur hier geführt wird, schon im IT-Bestand steht oder dort auch angelegt werden soll. Für Patchfelder, Steckdosenleisten, Fachböden und Blenden genügt „nur hier“.",
                  "Wähl ein Modell oder leg ein neues an. Von ihm kommen Art, Größe und Anschlüsse. Achte bei einem neuen auf die Art: Nur Switches, Router und Firewalls stehen in der Topologie.",
                  "Gib dem Gerät einen Namen, meist den Hostnamen.",
                  "Wähl bei „Platz“ „Im Rack“ und das Rack. Es erscheint daneben, am Handy darunter. Grün umrandet ist, wo das Gerät passt; klick auf einen Platz oder trag die Höheneinheit ein. Steht der Platz noch nicht fest, nimm „Noch offen“.",
                ],
              },
              {
                kind: "text",
                text: "Ein vorhandenes Gerät baust du auch auf seiner eigenen Seite ein: öffne es und wähl „Einbauen“.",
              },
              { kind: "heading", text: "Aktiv oder passiv" },
              {
                kind: "terms",
                items: [
                  [
                    "aktiv",
                    "hat eigene Technik, z. B. Server, Switch, Firewall, Speicher und USV. Dort stehen Firmware, Wartung und IP-Adressen",
                  ],
                  [
                    "passiv",
                    "Patchfeld, Kabelführung, Fachboden und Blende. Diese Angaben fehlen dort, und im Rack treten sie farblich zurück",
                  ],
                  [
                    "Steckdosenleiste",
                    "passiv, bis sie einen Netzwerkanschluss (Kupfer oder LWL) hat, z. B. für die Fernsteuerung",
                  ],
                  ["Sonstiges", "hier wählst du selbst. Das Modell schlägt es für neue Geräte vor"],
                ],
              },
              { kind: "heading", text: "Gemeinsam genutzte Geräte" },
              {
                kind: "text",
                text: "Für Blenden, Kabelführungen oder Patchfelder ist oft niemand eigens zuständig. Wähl beim Anlegen unter „Wer pflegt das Gerät?“ „gemeinsam genutzt“. Bei Blenden, Kabelführungen und Fachböden ist das schon gewählt.",
              },
              {
                kind: "list",
                items: [
                  "Jeder, der einen Bereich pflegt, darf ein gemeinsames Gerät einbauen, umsetzen, beschriften und ausbauen. Statt der Abteilung steht dort „Gemeinsam“.",
                  "Steckt noch ein Kabel oder liegt eine feste Leitung auf, baut es nur aus, wer „Racks & Kabel: Verwalten“ hat. So trennt niemand aus Versehen die Kabel anderer.",
                  "Ein Kabel an einem gemeinsamen Patchfeld steckst und löst du, wenn du das Gerät am anderen Ende pflegst.",
                  "Vorhandene Geräte stellst du beim Bearbeiten um, mehrere auf einmal in der Liste: ankreuzen, „Bearbeiten“, „Gemeinsam nutzen“. Zurück in einen Bereich holt sie nur, wer „Verwalten“ hat.",
                  "Aktive Geräte und Steckdosenleisten haben immer eine zuständige Abteilung.",
                ],
              },
              { kind: "heading", text: "Senkrechte Steckdosenleisten" },
              {
                kind: "text",
                text: "Wähl bei „Platz im Rack“ „senkrecht links“ oder „senkrecht rechts“, dazu vorn oder hinten. Links und rechts gelten so, wie du vor dieser Seite stehst. Je Seite passen links und rechts bis zu vier. Das Modell braucht die Art „Steckdosenleiste“.",
              },
              { kind: "heading", text: "Platz ändern, ausbauen und löschen" },
              {
                kind: "list",
                items: [
                  "Im Rack ziehst du ein Gerät an einen anderen Platz. Es rastet auf ganzen Höheneinheiten ein.",
                  "„Platz ändern“ am Gerät geht ohne Ziehen, das Rack siehst du dabei neben den Feldern: auch in einen anderen Raum, auf halbe Höheneinheiten und für senkrechte Leisten.",
                  "Kommt das Gerät in einen anderen Raum, wird es ausgebaut oder gelöscht, trennt die Werkbank seine Kabel. Das steht im Verlauf beider Geräte.",
                  "Zum Ausbauen wählst du unter „Platz ändern“ „Noch offen“ und dann „Ausbauen“. Hängen noch Kabel oder ein Access Point am Gerät, fragt die Werkbank vorher nach.",
                  "Danach bist du wieder beim Rack, und der frei gewordene Platz ist kurz hervorgehoben (bei senkrechten Leisten nennt ihn nur die Meldung). „Wieder einbauen“ in der Meldung setzt das Gerät zurück an seinen Platz, getrennte Kabel verbindest du neu.",
                  "Hast du ein Gerät aus dem Rack geöffnet, führt der Pfeil ganz oben auch dorthin zurück, sonst zur Liste.",
                  "Beim Löschen bleiben der Eintrag im IT-Bestand und die IP-Adressen erhalten.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Warum finde ich mein Gerät aus dem IT-Bestand nicht?",
                    "Zur Wahl stehen nur aktive Geräte, die niemandem zugeordnet sind und noch nicht unter „Infrastruktur“ stehen. Steht es dort schon, such es im Rack über einen freien Platz.",
                  ],
                  [
                    "Was heißt „Raum weicht vom Rack ab“?",
                    "Im IT-Bestand steht ein anderer Raum. Den passt dort an, wer den IT-Bestand bearbeiten darf. Hast du dieses Recht, setzt die Werkbank den Raum beim Einbauen selbst.",
                  ],
                  [
                    "Meine Fachböden stehen noch als „Sonstiges“ da. Wie ändere ich das?",
                    "Hake sie in der Liste an und wähl „Bearbeiten“ und „Art“. Vor dem Speichern siehst du, was sich ändert. Von selbst stellt die Werkbank nichts um.",
                  ],
                  [
                    "Darf mein Gerät in ein fremdes Rack?",
                    "Ja, auch wenn das Rack jemand anderes pflegt.",
                  ],
                  [
                    "Warum lässt sich ein Patchfeld nicht ausbauen oder löschen?",
                    "Daran liegt noch eine feste Leitung. Lösch sie zuerst.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/racks/geraete", label: "Zur Infrastruktur" }],
            topics: [
              ["it-bestand", "rack-geraet-pflegen"],
              ["it-bestand", "rack-modelle"],
            ],
          },
          {
            id: "rack-ohne-rack",
            title: "Gerät ohne Rack im Raum",
            roles: RACKS,
            blocks: [
              {
                kind: "text",
                text: "Kleine Switches im Büro, ein Drucker-Server auf dem Regal, ein Router im Außenbüro: Solche Geräte brauchen kein Rack. Du gibst ihnen einen Raum, dann haben sie einen Standort, lassen sich verbinden und stehen im Netzplan am richtigen Ort.",
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "list",
                items: [
                  "Der Raum ist unter „Standorte“ eingetragen. Es muss kein Technikraum sein, und er bleibt ein Büro.",
                  "Das Recht „Racks & Kabel: Pflegen“ oder ein Bereich, der dir freigegeben ist.",
                ],
              },
              { kind: "heading", text: "Gerät in einen Raum stellen" },
              {
                kind: "steps",
                items: [
                  "Neues Gerät: unter „Infrastruktur“ „Gerät anlegen“. Vorhandenes Gerät: öffnen und „Einbauen“ oder „Platz ändern“.",
                  "Wähl bei „Platz“ „Im Raum, ohne Rack“ und dann den Raum. Büros erscheinen nur mit ihrer Nummer.",
                  "Schreib bei „Wo im Raum“ dazu, wo man es findet, z. B. „Regal links neben der Tür“. Bitte keine Namen von Personen.",
                  "Der Uplink ist freiwillig: Vorgewählt ist „Später eintragen“, und wenn schon etwas steckt, „Bleibt, wie es ist“. Weißt du schon, womit es am Netz hängt, wähl den Weg. „Über ein Patchfeld“: Die Leitung aus dem Raum endet hinten am Patchfeld im Technikraum, wähl dort den Anschluss. „Direkt an ein Gerät“: Das Kabel geht ohne Patchfeld dorthin.",
                  "Unter „Danach“ steht, was sich ändert. Dann „Speichern“ oder „Gerät anlegen“.",
                ],
              },
              { kind: "heading", text: "Wenn der Uplink fehlt" },
              {
                kind: "terms",
                items: [
                  [
                    "Uplink fehlt",
                    "steht an einem Switch, der an keinem anderen Switch, keinem Router und keiner Firewall hängt. Im Netzplan hängt er dann in der Luft. „Uplink eintragen“ öffnet „Platz ändern“ gleich mit „Über ein Patchfeld“",
                  ],
                  [
                    "Uplink endet am Patchfeld",
                    "die Leitung ist eingetragen, aber vorn am Patchfeld steckt noch kein Kabel zum Switch. „Patchkabel eintragen“ holt das nach",
                  ],
                ],
              },
              {
                kind: "text",
                text: "In der Liste „Infrastruktur“ findest du beides mit dem Filter „Uplink fehlt“, alle Geräte in Räumen mit „Im Raum, ohne Rack“.",
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Welche Geräte gehen ohne Rack?",
                    "Alle außer Blenden, Kabelführungen, Fachböden und Kassettenrahmen. Access Points trägst du auf ihrer eigenen Seite ein.",
                  ],
                  [
                    "Brauche ich im Büro ein Patchfeld?",
                    "Nein. Die Leitung trägst du direkt vom Gerät zum Patchfeld im Technikraum ein.",
                  ],
                  [
                    "Wie weit darf ein Kabel gehen?",
                    "In jeden Raum am selben Standort, wenn mindestens ein Gerät ohne Rack ist. Strom und Stacking gehen nur im selben Raum.",
                  ],
                  [
                    "Was passiert beim Umzug in einen anderen Raum?",
                    "Kabel und Leitungen, die am neuen Ort nicht mehr passen, trennt die Werkbank. Das steht im Verlauf beider Geräte.",
                  ],
                  [
                    "Ich habe mir bisher mit einem Rack beholfen, das es gar nicht gibt. Und jetzt?",
                    "Öffne jedes Gerät daraus, wähl „Platz ändern“ und den echten Raum. Ist das Rack leer, kannst du es löschen.",
                  ],
                  [
                    "Warum lässt sich ein Raum nicht löschen?",
                    "Darin ist noch ein Gerät ohne Rack. Gib ihm zuerst einen anderen Platz.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/racks/geraete", label: "Zur Infrastruktur" }],
            topics: [
              ["it-bestand", "rack-kabel"],
              ["it-bestand", "topologie"],
            ],
          },
          {
            id: "rack-geraet-pflegen",
            title: "Infrastruktur-Gerät pflegen",
            roles: RACKS,
            blocks: [
              {
                kind: "text",
                text: "Ein Klick in der Liste öffnet das Gerät. „Im Rack zeigen“ springt zu seinem Platz. Oben steht das Wichtigste, bei Stacks auch die Nummern der Mitglieder; ein Klick wechselt zu diesem Switch. Darunter teilen drei Reiter die Seite: „Anschlüsse“, „Geräteinfos“ und „Verlauf“.",
              },
              { kind: "heading", text: "Anschlüsse und PoE" },
              {
                kind: "list",
                items: [
                  "Tipp auf einen Anschluss: Daneben steht, was dort steckt, am Handy unten. Dort kannst du ihn verbinden, trennen, seinen ganzen Weg ansehen oder ihn beschriften, z. B. mit „Uplink“.",
                  "„Anschlüsse ändern“ fügt welche hinzu oder nimmt sie weg, auch mit eigener Art.",
                  "Dort änderst du auch die Reihenfolge: Zieh eine Zeile am Griff oder nimm die Pfeile. Vorn und hinten zählen für sich. Kabel, Beschriftungen und VLANs bleiben an ihren Anschlüssen.",
                  "Falsches Modell? Wähl unter „Bearbeiten“ das richtige. Art, Höhe, Tiefe und Anschlüsse kommen mit, und du siehst vorher, welche Kabel getrennt würden. „Nur den Namen“ lässt alles andere, wie es ist.",
                  "PoE ist Strom über das Netzwerkkabel. Unter „Anschlüsse ändern“ wählst du je Gruppe „liefert“ oder „braucht“, bei „Nur Nummern“ auch für einzelne, z. B. „1-24, 40“. Ein gefüllter Blitz heißt „liefert“, ein leerer „braucht“.",
                  "Der Standard ist freiwillig: PoE (af) gibt bis 15 Watt, PoE+ (at) bis 30 und PoE++ (bt) bis 90.",
                  "Hat das Modell Fotos, stehen sie über den Anschlüssen und im Rack. Der Knopf „Fotos“ im Raum blendet sie aus.",
                  "Am Patchfeld steht im Rack „Kupfer“ oder „LWL“, bei beidem stehen beide Schilder da. LWL ist dazu petrol gefärbt. Das kommt aus den eingetragenen Anschlüssen; sind keine eingetragen, fehlt das Schild.",
                  "Lange Namen kürzt die Werkbank im Rack in der Mitte, das Ende bleibt lesbar. Den ganzen Namen siehst du, wenn du mit der Maus darauf zeigst, sonst mit einem Klick am Gerät.",
                  "Der Knopf „Namen“ blendet die Gerätenamen aus, bei „Racks“, „Kabel“ und „3D“ zugleich. Im Rack erscheint ein Name wieder, sobald du auf das Gerät zeigst. Deine Wahl bleibt an deinem Konto gemerkt.",
                  "Ist am Modell festgelegt, welcher Anschluss wo sitzt, klickst du ihn am PC und Tablet auch direkt auf dem Foto an. Fährst du unten über einen Anschluss, leuchtet er oben auf, und umgekehrt.",
                  "Hat das Gerät andere Anschlüsse als sein Modell, geht das nur bei denen, die noch passen. Unter dem Foto steht, welche fehlen und warum.",
                ],
              },
              { kind: "heading", text: "Angaben und Rolle" },
              {
                kind: "list",
                items: [
                  "Passive Geräte haben weder Firmware und Wartung noch IP-Adressen. Wird ein Gerät passiv, sind Firmware und Wartung nur ausgeblendet und kommen zurück, wenn es wieder aktiv ist. IP-Adressen löst du vorher.",
                  "Unter „Geräteinfos“ stehen Firmware, Wartung, Notiz und die eigenen Felder, dazu IP-Adressen, Stack und Stromversorgung. Bei USV und Steckdosenleiste steht der Strom gleich bei den Anschlüssen.",
                  "Modell, Seriennummer, Garantie und Betriebssystem kommen bei verknüpften Geräten aus dem IT-Bestand.",
                  "Die Rolle sagt, welche Aufgabe das Gerät hat, z. B. „Core-Switch“. Sie ist freiwillig und ändert keine Rechte. Fehlt eine, wählst du beim Bearbeiten „neue Rolle“.",
                ],
              },
              {
                kind: "hint",
                text: "Trag keine Kennwörter oder andere Zugangsdaten ein. Alle mit dem Recht „Racks & Kabel“ können die Angaben lesen.",
              },
              { kind: "heading", text: "Verlauf" },
              {
                kind: "list",
                items: [
                  "Der Verlauf steht nach Tagen, das Neueste zuerst: wer wann was geändert hat. Durchgestrichen ist der alte Wert, daneben der neue.",
                  "Was jemand kurz nacheinander ändert, steht zusammen. Bei VLANs siehst du nur die Anschlüsse, an denen sich etwas geändert hat.",
                  "Mit „VLANs“, „Kabel und Anschlüsse“ oder „Gerät und Platz“ grenzt du ihn ein. VLANs und Adressen siehst du nur mit dem Recht „Netz“.",
                ],
              },
              { kind: "heading", text: "IP-Adressen" },
              {
                kind: "list",
                items: [
                  "„Adresse zuordnen“ vergibt gleich eine neue, wenn du ein Netz pflegst: Wähl das Netz, die nächste freie Adresse ist eingetragen. Sie heißt dann wie das Gerät.",
                  "Mit „Schon eingetragene“ nimmst du eine Adresse, die unter „IP-Adressen“ oder „Öffentliche IPs“ steht. Beides geht auf Wunsch mit Anschluss.",
                  "Eine interne Adresse kannst du als Verwaltungsadresse kennzeichnen.",
                  "„Lösen“ nimmt sie nur vom Gerät. Eingetragen bleibt sie.",
                ],
              },
              { kind: "heading", text: "Stack" },
              {
                kind: "list",
                items: [
                  "Bilden mehrere Switches einen Stack, ordnest du sie unter „Stack“ zu: Name, die am Switch eingestellte Nummer und wer der Master ist. Sie dürfen in verschiedenen Racks und Räumen stehen.",
                  "Jeder Switch im Stack ist hier ein eigenes Gerät. Hat er am Switch keinen eigenen Namen, wählst du einen, zum Beispiel den gemeinsamen Namen mit „-2“.",
                  "Eine gemeinsame Adresse trägst du am Master ein. Wechselt der Master von selbst, änderst du das hier von Hand.",
                  "Gehören Switches zu anderen Bereichen, änderst du nur deine eigenen. Umbenennen und auflösen kann den Stack, wer alle pflegt.",
                ],
              },
              { kind: "heading", text: "HA-Cluster" },
              {
                kind: "list",
                items: [
                  "FortiGates, die sich gegenseitig ersetzen, erkennt die Werkbank von selbst. Dafür muss bei jedem Knoten die Seriennummer eingetragen sein, und die FortiGate muss im IT-Monitoring stehen.",
                  "Fehlt ein Knoten, oder fehlt seine Seriennummer, bleiben es einzelne Geräte. Firewalls anderer Hersteller stehen immer einzeln da.",
                  "Oben am Gerät stehen alle Knoten, ein Klick wechselt zum anderen. Gemeinsame Adressen hängen immer am ersten Knoten, auch wenn gerade ein anderer arbeitet.",
                ],
              },
              { kind: "heading", text: "In der Liste" },
              {
                kind: "list",
                items: [
                  "Du filterst und gruppierst nach Rolle, PoE, Stack oder Cluster und nach aktiv oder passiv. Mehrere Geräte hakst du an und änderst sie mit „Bearbeiten“ zusammen, auch ihre Art.",
                  "Switches eines Stacks und die Firewalls eines Clusters stehen als Block zusammen. „Stacks und Cluster zusammen zeigen“ schaltet das aus, „Ganzen Stack zeigen“ oder „Ganzen Cluster zeigen“ holt Mitglieder dazu, die die Suche nicht getroffen hat.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Warum sehe ich keine IP-Adressen?",
                    "Dafür brauchst du das Recht „Netz: Lesen“. Passive Geräte haben keine.",
                  ],
                  [
                    "Warum fehlt eine Adresse beim Zuordnen?",
                    "Sie ist noch nicht eingetragen. Vergib sie zuerst unter „IP-Adressen“. Gehört sie schon zu einem anderen Gerät, lös sie dort.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/racks/geraete", label: "Zur Infrastruktur" }],
            topics: [
              ["it-bestand", "rack-kabel"],
              ["it-bestand", "vlans"],
            ],
          },
          {
            id: "rack-kabel",
            title: "Kabel und feste Leitungen",
            roles: RACKS,
            blocks: [
              {
                kind: "text",
                text: "Tipp auf einen Anschluss eines Geräts: Gleich daneben steht, was dort steckt. „Ganzer Weg“ zeigt jede Station, auch durch Patchfelder und in andere Räume. Gefüllte Anschlüsse sind belegt.",
              },
              {
                kind: "terms",
                items: [
                  ["Patchkabel", "steckt zwischen zwei Anschlüssen derselben Art im selben Raum"],
                  [
                    "Leitung in den Raum",
                    "führt vom Patchfeld zu einem Gerät ohne Rack, z. B. einem kleinen Switch im Büro",
                  ],
                  [
                    "Feste Leitung",
                    "ist verlegt, bleibt liegen und verbindet zwei Patchfelder, meist in verschiedenen Räumen",
                  ],
                ],
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "list",
                items: [
                  "Beide Geräte haben einen Platz, im Rack oder in einem Raum.",
                  "Du pflegst mindestens eins davon. Den Weg sehen alle mit dem Recht „Racks & Kabel“.",
                ],
              },
              { kind: "heading", text: "Eintragen" },
              {
                kind: "steps",
                items: [
                  "Feste Leitung: unter „Kabel“, Reiter „Feste Leitungen“, auf „Feste Leitung anlegen“, beide Patchfelder wählen, dazu den ersten Anschluss auf jeder Seite und die Anzahl.",
                  "Patchkabel: am Gerät den Anschluss antippen, „Verbinden“ und das Gerät am anderen Ende wählen. Du siehst es dann mit allen Anschlüssen: Freie klickst du an, belegte sind grau, gestrichelte passen nicht zum Kabel. Der nächste freie ist vorgeschlagen.",
                  "Mehrere hintereinander: „Verbinden und nächstes“ lässt das Fenster offen. Gerät und nächster freier Anschluss sind auf beiden Seiten schon gewählt.",
                  "Hat ein freier Anschluss an einem Switch einen blauen Punkt, sieht der Switch dort schon ein Gerät. Tipp darauf und nimm „Kabel eintragen“, dann steht das Kabel ohne weitere Auswahl.",
                  "Endet der Weg an einem Patchfeld, steckst du unter „Ganzer Weg“ mit „Hier weiter verbinden“ auch die andere Seite.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Strom trägst du genauso ein: Ausgang der USV zum Eingang der Steckdosenleiste, Steckdose zum Netzteil.",
                  "Braucht ein Ende PoE und das andere liefert keins oder zu wenig, steht ein Hinweis am Weg. Verbinden kannst du trotzdem, etwa mit einem Injektor.",
                  "Hängt hinter einer Dose z. B. eine Kamera oder ein Access Point, stell am Anschluss des Patchfelds „Gerät dahinter braucht PoE“ ein.",
                ],
              },
              { kind: "heading", text: "Kabelnummern" },
              {
                kind: "text",
                text: "Neue Kabel bekommen beim Verbinden von selbst die nächste Nummer, z. B. CU-0001 für Kupfer und LWL-0001 für LWL. Die Nummer steht nach dem Verbinden in der Meldung, dann kannst du sie auf das Kabel kleben.",
              },
              {
                kind: "list",
                items: [
                  "Steht auf dem Kabel schon etwas anderes, trägst du es im Fenster unter „Ändern“ ein. Lässt du das Feld leer, bleibt das Kabel ohne Nummer.",
                  "Trennst du ein Kabel, wird seine Nummer nicht neu vergeben. Kommt es aus einer Kassette, bleibt die Nummer an der Kassette.",
                  "Kabel von früher, aus einer Datei oder aus dem Netzplan behalten, was bei ihnen steht.",
                  "Wie die Nummern aussehen, legt fest, wer Racks verwaltet: unter „Rack-Modelle“ bei „Kabelnummern“.",
                ],
              },
              { kind: "heading", text: "Ein Kabel finden" },
              {
                kind: "text",
                text: "„Kabel“ hat drei Reiter. Die Suche gilt für alle; die Zahl am Reiter sagt, wie viele Einträge dort passen.",
              },
              {
                kind: "list",
                items: [
                  "„Verbindungen“: je Zeile ein ganzer Weg, vom Anschluss bis zum Ziel, mit allen Patchfeldern dazwischen. Dünn gezeichnet ist ein Patchkabel, dick eine feste Leitung. Ein Klick zeigt alle Stationen.",
                  "„Ziel offen“ zeigt Wege, die an einem Patchfeld enden, hinter dem nichts eingetragen ist.",
                  "„Feste Leitungen“: je Leitung beide Räume und jede Nummer. Gefüllte sind belegt, ein Klick darauf zeigt die Verbindung. Darunter steht, wann die Leitung zuletzt geprüft wurde.",
                  "„Kabelliste“: jedes Patchkabel für sich. Hier findest du ein Kabel nach dem, was darauf steht, und änderst nach einem Klick die Bezeichnung und bei LWL den Fasertyp. Getrennt und umgesteckt wird am Gerät.",
                ],
              },
              {
                kind: "list",
                items: [
                  "In allen drei Reitern stehen die Stecker an den Enden, zum Beispiel RJ45 oder LC. Bei LWL und Strom kommen sie von der Steckerform, die am Gerät bei den Anschlüssen eingetragen ist.",
                  "Such nach Gerät, Anschluss, Raum oder dem, was auf dem Kabel steht. Eine Bezeichnung findet auch die Suche ganz oben.",
                  "„Filter einklappen“ rechts neben den Reitern blendet Suche und Filter aus und macht mehr Platz für die Liste. Die Werkbank merkt sich das an deinem Konto.",
                  "„Excel-Export“ lädt alles oder nur die Treffer herunter.",
                ],
              },
              { kind: "heading", text: "Singlemode oder Multimode" },
              {
                kind: "text",
                text: "An festen LWL-Leitungen und LWL-Patchkabeln kannst du den Fasertyp angeben, zum Beispiel Singlemode OS2 oder Multimode OM4. Er steht meist auf dem Mantel.",
              },
              {
                kind: "list",
                items: [
                  "Treffen sich auf einem Weg Singlemode und Multimode, warnt dich die Werkbank, auch schon beim Verbinden. Speichern kannst du trotzdem.",
                  "Viele Leitungen auf einmal: im Reiter „Feste Leitungen“ auswählen, dann „Bearbeiten“.",
                  "Kommt das Kabel aus einer Kassette, gilt der Typ der Kassette.",
                  "Der Filter „Fasertyp“ zeigt auch, wo noch nichts angegeben ist oder etwas nicht zusammenpasst.",
                  "Die Suche ganz oben findet Kabel und feste Leitungen auch nach dem Fasertyp, zum Beispiel mit „OM4“.",
                  "Holst du Kabel aus NetBox, kommt der Typ mit, wenn er dort eingetragen ist.",
                ],
              },
              { kind: "heading", text: "Farben der Kabel" },
              {
                kind: "text",
                text: "Die Farben sind auf der Seite „Kabel“, in der Kabelansicht eines Raums und in 3D gleich. Was für ein Kabel es ist, steht immer auch als Text da.",
              },
              {
                kind: "list",
                items: [
                  "Kupfer: blau, durchgehender Strich.",
                  "Singlemode: gelb, doppelter Strich.",
                  "Multimode: türkis, doppelter Strich.",
                  "LWL ohne Angabe: blasses Türkis, doppelter Strich. Auch ein Weg, auf dem sich beide treffen, hat am Anfang diese Farbe.",
                  "Strom: anthrazit oder grau, gestrichelt. Eigene Arten sind violett.",
                  "In der Zeichnung eines Raums heißt gestrichelt etwas anderes: Der Anschluss sitzt auf der anderen Seite des Racks.",
                ],
              },
              { kind: "heading", text: "Prüfprotokoll hochladen" },
              {
                kind: "steps",
                items: [
                  "Unter „Kabel“, Reiter „Feste Leitungen“, auf den Namen der Leitung klicken.",
                  "„Prüfprotokoll hochladen“ wählen und die Datei hineinziehen: PDF, PNG oder JPG, bis 20 MB.",
                  "Aus vielen PDFs liest die Werkbank Datum, Messfirma und Messwerte selbst und füllt die Maske aus. Prüf die Angaben, gespeichert wird erst mit „Hochladen“.",
                  "Unter „Zuordnung“ steht, welche Fasern zu welchen Nummern gehören. Vorgabe: zwei Fasern je Nummer, ab Nummer 1. Fehlt eine Faser, bleibt ihr Platz frei.",
                  "Lässt sich die Datei nicht lesen, gibst du Datum und Ergebnis selbst an, dazu, ob es für die ganze Leitung oder nur für einzelne Nummern gilt.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Hochladen kann, wer mindestens eins der beiden Patchfelder pflegt. Ansehen können alle mit dem Recht „Racks & Kabel“.",
                  "Messwerte liest die Werkbank aus PDFs von EXFO, Fluke und AFL. Bei Yokogawa und HP übernimmt sie nur das Datum, aus Bildern nichts.",
                  "Über „bestanden“ entscheidet das Messgerät. Lässt es sich bei einer Faser nicht eindeutig lesen, fragt dich die Werkbank danach.",
                  "„Auffällig“ heißt: Die Faser dämpft viel stärker oder hat eine andere Länge als die übrigen im selben Protokoll. Das ist ein Hinweis zum Nachsehen, kein Mangel.",
                  "„Messwerte je Faser“ am Protokoll zeigt zuerst nur, was auffällt oder durchgefallen ist, mit „Alle“ jede Faser.",
                  "Passen die gelesenen Werte nicht, wähl „Ohne Messwerte hochladen“. War nur die Zuordnung falsch, lösch das Protokoll und lade es noch einmal hoch.",
                  "Ältere Protokolle bleiben stehen. Je Nummer zählt die jüngste Messung.",
                  "„Nicht ganz geprüft“ zeigt Leitungen, bei denen für mindestens eine Nummer ein Protokoll fehlt, „Mit Mängeln“ die mit offenen Fehlern.",
                  "Löschst du die Leitung, gehen ihre Protokolle mit.",
                ],
              },
              { kind: "heading", text: "Was eine LWL-Leitung schafft" },
              {
                kind: "text",
                text: "Auf der Seite einer festen LWL-Leitung steht, welche Geschwindigkeit voraussichtlich möglich ist. Die Werkbank schätzt das aus Länge und Dämpfung im Prüfprotokoll und aus dem Fasertyp, immer für ein Faserpaar.",
              },
              {
                kind: "terms",
                items: [
                  ["Voraussichtlich", "Länge und Dämpfung liegen unter dem Grenzwert"],
                  [
                    "Unsicher",
                    "mit Steckern könnte es zu viel Dämpfung sein, oder die Messung nennt Mängel",
                  ],
                  ["Nicht vorgesehen", "zu lang oder zu viel Dämpfung für diese Faser"],
                  [
                    "Nur mit anderen Modulen",
                    "über ein Faserpaar geht es nur mit besonderen Modulen",
                  ],
                  ["Nicht beurteilbar", "Fasertyp oder Messwerte fehlen"],
                ],
              },
              {
                kind: "list",
                items: [
                  "Das Modul muss zur Faser passen: SR-Module gehören an Multimode (OM), LR-Module an Singlemode (OS). SR an Singlemode funktioniert nicht.",
                  "Für 40 und 100 Gbit/s brauchen die üblichen SR4-Module 8 Fasern statt eines Paars. Darum zählt an Multimode „bis 25 Gbit/s“ als höchster Wert.",
                  "Welche Module in deinen Geräten stecken, weiß die Werkbank nicht. Schau am Switch nach.",
                  "Unter den Geschwindigkeiten steht, welche Nummern noch frei sind, was repariert werden muss und ob nur ein anderes Kabel hilft.",
                  "Klickst du unter „Kabel“ auf eine Verbindung, gilt die Einschätzung für den ganzen Weg. Dort zählt der schwächste Fasertyp.",
                  "„Schafft voraussichtlich“ im Reiter „Feste Leitungen“ zeigt nur Leitungen ab einer Geschwindigkeit.",
                  "Es bleibt eine Schätzung und ersetzt keine Abnahme. „So ist das gerechnet“ zeigt Grenzwerte und Quellen.",
                  "Bei Kupfer hängt es an der Kategorie, und die steht nicht in der Werkbank.",
                ],
              },
              { kind: "heading", text: "Alle Kabel eines Raums ansehen" },
              {
                kind: "text",
                text: "„Kabel“ unter „Darstellung“ zeigt die Racks nebeneinander, dazwischen die Kabel. Klick auf einen Anschluss oder ein Kabel, und nur dieser Weg leuchtet. Daneben, am Handy darunter, steht er als Liste; dort verbindest und trennst du auch.",
              },
              {
                kind: "list",
                items: [
                  "„Auswahl aufheben“ oder Esc zeigt wieder alles. Liegen mehrere Kabel übereinander, fragt die Werkbank, welches du meinst.",
                  "Ein Klick auf ein Gerät listet alle belegten Anschlüsse mit ihrem Ziel.",
                  "Verschieben: mit gedrückter Maustaste, am Handy mit zwei Fingern. Zoomen: Mausrad nach einem Klick in die Zeichnung, zwei Finger, Plus und Minus. Auf der Tastatur gehen Pfeile, Plus, Minus und 0 für alles. „Alles zeigen“ holt den ganzen Raum zurück.",
                  "Gestrichelte Kabel stecken auf der anderen Seite des Racks, „Hinten“ dreht um. Hinter einer gestrichelten Linie steht das Rack in einem anderen Raum. Ein Schild nennt Raum und Haus am anderen Ende, ein Klick darauf öffnet ihn.",
                  "Mit den Knöpfen je Kabelart blendest du eine Art aus, bei wenig Platz stehen sie unter „Arten“. „Räume“ stellt weitere Räume daneben, verbundene stehen oben. „Alle dazu“ nimmt sie alle, höchstens 20 Räume passen.",
                  "„3D“ zeigt dieselben Racks als Raum, höchstens 20 auf einmal: Ziehen dreht, die rechte Maustaste oder zwei Finger verschieben, „Zum Gerät“ geht nah heran.",
                ],
              },
              { kind: "heading", text: "Trennen und löschen" },
              {
                kind: "list",
                items: [
                  "Baust du ein Gerät aus, löschst es oder setzt es in einen anderen Raum, werden seine Kabel getrennt. Das steht im Verlauf beider Geräte.",
                  "Ein Patchfeld mit einer festen Leitung lässt sich erst ausbauen oder löschen, wenn die Leitung gelöscht ist.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Liegen die Kabel wirklich so?",
                    "Das weiß die Werkbank nicht. Verlässlich sind die beiden Enden, der Verlauf ist nur gezeichnet.",
                  ],
                  [
                    "Wie trage ich eine Netzwerkdose ein?",
                    "Beschrifte den Anschluss am Patchfeld, z. B. mit „Dose 1.02-2“. Hängt dort ein Switch ohne Rack, trag lieber ihn ein, siehe „Gerät ohne Rack im Raum“. Das steht dann auch im Weg. Dosen und Arbeitsplatzgeräte stehen nicht in der Liste der Geräte.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/racks/kabel", label: "Zu den Kabeln" }],
            topics: [
              ["it-bestand", "rack-kassetten"],
              ["it-bestand", "rack-strom"],
            ],
          },
          {
            id: "rack-kassetten",
            title: "Kassettenrahmen",
            roles: RACKS,
            blocks: [
              {
                kind: "text",
                text: "Manche Racks haben einen Rahmen mit Patchkabeln, die sich in Kassetten aufrollen. Du ziehst beide Enden heraus und steckst sie, beim Trennen rollen sie sich wieder ein. In der Werkbank ist jede Kassette ein Patchkabel mit fester Nummer.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Kassettenrahmen",
                    "sitzt im Rack, 1 HE, mit 24 Plätzen und ohne eigene Anschlüsse",
                  ],
                  ["Kassette", "ein Patchkabel darin: Kabel, Länge, Farbe und Nummer"],
                  ["Loses Patchkabel", "jedes andere Kabel, das in keiner Kassette sitzt"],
                ],
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "list",
                items: [
                  "Den Rahmen und seine Kassetten ändert, wer das Gerät pflegt. Ansehen können ihn alle mit dem Recht „Racks & Kabel“.",
                  "Zum Verbinden muss der Rahmen in einem Rack stehen, im selben Raum wie beide Geräte.",
                ],
              },
              { kind: "heading", text: "Einrichten" },
              {
                kind: "steps",
                items: [
                  "Tipp im Rack auf den freien Platz und nimm das Modell „Kassettenrahmen, 24 Plätze“.",
                  "Öffne den Rahmen und wähl „Kassetten einsetzen“: Plätze, z. B. „1-6, 9“, dazu Kabel, Länge und Farbe. Ein Klick auf einen leeren Platz füllt nur diesen.",
                  "Die Nummern zählt die Werkbank weiter. Klebt auf einer Kassette schon eine, setz sie einzeln ein und wähl „Eigene Nummer eintragen“.",
                  "Sind die Kabel schon eingetragen, wähl „Vorhandene Kabel zuordnen“ und zu jedem Kabel seine Kassette. Die Verbindung bleibt, das Kabel heißt danach wie die Kassette.",
                ],
              },
              { kind: "heading", text: "Verbinden" },
              {
                kind: "list",
                items: [
                  "Am Gerät: Anschluss antippen, „Verbinden“ und das andere Ende wählen. Sitzt im selben Rack eine freie Kassette, die reicht, ist sie vorgeschlagen. Du kannst eine andere anklicken oder „Loses Patchkabel nehmen“.",
                  "Am Rahmen: freie Kassette antippen, „Verbinden“ und beide Enden wählen.",
                  "Reicht die Kassette laut Hersteller nicht so weit, steht ein Hinweis da. Verbinden kannst du trotzdem.",
                ],
              },
              { kind: "heading", text: "Tauschen, melden, trennen" },
              {
                kind: "list",
                items: [
                  "„Kabel trennen“: Die Kassette ist danach frei und behält ihre Nummer.",
                  "„Kassette tauschen“: Für eine neue Kassette am selben Platz. Sie bekommt die nächste Nummer, die Verbindung bleibt eingetragen.",
                  "„Als defekt melden“: Die Kassette steht beim Verbinden nicht mehr zur Wahl, bis du „Doch in Ordnung“ wählst.",
                  "„Ändern“ berichtigt Nummer, Kabel, Länge und Farbe. „Herausnehmen“ leert den Platz.",
                  "Baust du den Rahmen aus, löschst ihn oder setzt ihn in einen anderen Raum, werden die Kabel aus seinen Kassetten getrennt.",
                ],
              },
              { kind: "heading", text: "Im Rack und in den Listen" },
              {
                kind: "list",
                items: [
                  "In den Darstellungen „Kabel“ und „3D“ läuft jedes Kabel durch seine Kassette. Ein Klick auf die Kassette zeigt ihren Weg.",
                  "Im Weg eines Anschlusses und unter „Kabel“ steht die Kassette dabei, z. B. „kr-1, Kassette 5“. Eine Nummer findet auch die Suche ganz oben, auch bei freien Kassetten.",
                  "„Excel-Export“ am Rahmen lädt alle Kassetten mit beiden Enden herunter.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Kann ich Kassetten aus einer Datei oder aus NetBox holen?",
                    "Nein, den Rahmen und seine Kassetten legst du hier an. Liest du danach ein Kabel ein, das heißt wie eine freie Kassette im selben Raum, gehört es gleich zu ihr.",
                  ],
                  [
                    "Warum steht der Rahmen nicht als Station im Weg?",
                    "Das Kabel geht ohne Unterbrechung hindurch. Darum steht er am Kabel und nicht dazwischen.",
                  ],
                  [
                    "Warum lässt sich die Art des Geräts nicht ändern?",
                    "Im Rahmen sitzen noch Kassetten. Nimm sie zuerst heraus.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/racks/geraete", label: "Zur Infrastruktur" }],
            topics: [
              ["it-bestand", "rack-kabel"],
              ["it-bestand", "rack-geraete"],
            ],
          },
          {
            id: "rack-strom",
            title: "Stromweg bis zur USV",
            roles: RACKS,
            blocks: [
              {
                kind: "text",
                text: "Klickst du auf den Stromanschluss eines Servers, zeigt die Werkbank den ganzen Weg: vom Netzteil zur Steckdosenleiste und weiter bis zur USV. Unter „Kabel“ und „3D“ leuchten alle Kabel dieses Wegs.",
              },
              {
                kind: "steps",
                items: [
                  "Trag die Stromkabel ein: Netzteil zur Steckdose, Eingang der Leiste zum Ausgang der USV.",
                  "Öffne die Steckdosenleiste, wähl „Anschlüsse ändern“ und stell die Steckerform ein, bei anderen Formen die „Stromrichtung“, damit der Eingang erkennbar ist. Am besten machst du das gleich am Modell, dann bringt jedes neue Gerät es mit.",
                  "Bei Servern, Switches und anderen Geräten musst du nichts einstellen, dort zählt jeder Stromanschluss als Eingang.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Auf der Seite einer USV steht unter „Stromversorgung“, welche Geräte an ihr hängen, auch über Leisten. „nur an dieser USV“ heißt: Schaltest du sie ab, hat das Gerät keinen Strom. Diese Geräte stehen oben, danach alle, bei denen es unklar ist.",
                  "Auf der Seite eines Servers siehst du unter „Geräteinfos“, an welchen USVs er hängt. Hängt er nur an einer, steht dort ein Hinweis, auch wenn beide Netzteile stecken.",
                  "Hat eine Leiste zwei Eingänge an zwei USVs, versorgt oft jeder Eingang nur einen Teil der Dosen. Welche das sind, weiß die Werkbank nicht. Ein Gerät mit nur einem Netzteil daran gilt darum als unklar, nicht als doppelt versorgt.",
                  "Endet der Weg vorher, steht dabei, was fehlt: ein Kabel am Eingang oder die Angabe, was der Eingang ist. Geraten wird nichts.",
                  "Hängt eine USV an einer anderen USV, endet der Weg an der ersten.",
                  "Geräte aus NetBox bringen Eingang und Ausgang mit. Bei schon geholten Leisten holst du sie noch einmal und übernimmst die Änderung an den Anschlüssen.",
                  "Verlass dich nur so weit darauf, wie die Kabel eingetragen sind: Fehlt ein Kabel, fehlt auch das Gerät in der Liste.",
                ],
              },
            ],
            links: [{ to: "/bestand/racks/geraete", label: "Zur Infrastruktur" }],
          },
          {
            id: "rack-modelle",
            title: "Modelle, Rollen und eigene Felder",
            roles: RACKS,
            blocks: [
              {
                kind: "text",
                text: "Ein Modell ist die Vorlage für neue Geräte: Art, Höhe, Tiefe und Anschlüsse. Einige allgemeine sind schon da. Du findest alles unter IT-Bestand › Verwaltung › Rack-Modelle. Ein Klick auf ein Modell zeigt rechts Größe, Anschlüsse und wie viele Geräte es nutzen; „Bearbeiten“ öffnet das Fenster zum Ändern.",
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "terms",
                items: [
                  ["Modell anlegen", "wer Geräte pflegt"],
                  ["Rolle anlegen", "wer einen Bereich pflegt"],
                  [
                    "Modell ändern, zusammenlegen oder löschen, Fotos, eigene Felder",
                    "„Racks & Kabel: Verwalten“",
                  ],
                  [
                    "Rolle umbenennen",
                    "„Racks & Kabel: Verwalten“ oder „IT-Bestand: Bearbeiten“, weil es für alle Bereiche gilt",
                  ],
                ],
              },
              { kind: "heading", text: "Modelle" },
              {
                kind: "list",
                items: [
                  "Jede Gruppe von Anschlüssen hat Art, Anzahl, Bezeichnung und Seite. Mit der Bezeichnung „SFP“ heißen sie „SFP 1“, „SFP 2“ und so weiter.",
                  "In der Reihenfolge der Gruppen stehen die Anschlüsse später am Gerät. Du änderst sie mit dem Griff oder den Pfeilen.",
                  "Anschlüsse für Stack-Kabel bekommen die Art „Stacking“. Kabel verbinden sie nur untereinander.",
                  "Für PoE legst du je Gruppe fest, welche Anschlüsse Strom liefern oder brauchen.",
                  "Bei Strom wählst du die Steckerform an der Zeichnung: „Strom rein“ hat Stifte (Kaltgeräte-Eingang C14 und C20), „Strom raus“ hat Schlitze oder Löcher (C13, C19, Schuko). Für andere wählst du die Richtung selbst.",
                  "Bei LWL ist die Steckerform freiwillig. An Switches ist es meist ein Schacht für Module (SFP, breiter: QSFP), am Patchfeld eine feste Buchse: LC (zwei kleine nebeneinander), SC (größer, eckig), ST (rund), E2000 (mit Klappe) oder MPO (viele Fasern in einem Stecker).",
                  "Auf Fotos rät die Werkbank die LWL-Form nicht. Du wählst sie beim Einzeichnen mit „Andere Art“ oder später in der Zeile. Ob ein Kabel dazu passt, prüft sie nicht.",
                  "Änderst du die Anschlüsse eines Modells, fragt die Werkbank nach dem Speichern, welche Geräte sie übernehmen. Kabel, Beschriftungen und VLANs bleiben, solange es den Anschluss weiter gibt. Ginge etwas verloren, steht es dabei, und das Gerät ist nicht vorgewählt.",
                  "Mit „Später“ bleibt alles, wie es ist. Am Gerät steht dann „Das Modell hat inzwischen andere Anschlüsse“, mit „Anschlüsse anpassen“ und „So lassen“. Nach „So lassen“ fragt die Werkbank bei diesem Gerät nicht mehr.",
                  "Gefragt wird nur bei Geräten, die vorher genau die Anschlüsse des Modells hatten. Die Größe holst du am Gerät unter „Bearbeiten“.",
                  "Aus der Art ergibt sich, ob Geräte aktiv oder passiv sind. Nur bei „Sonstiges“ wählst du es; das gilt als Vorschlag für neue Geräte.",
                  "Verknüpfst du es mit einem Modell im IT-Bestand, wird es beim Eintragen eines solchen Geräts vorgeschlagen.",
                ],
              },
              { kind: "heading", text: "Gleiche Modelle zusammenlegen" },
              {
                kind: "steps",
                items: [
                  "Nimm im Hinweis über der Liste „Vergleichen“ oder wähl mindestens zwei Modelle in der Liste und dann „Zusammenlegen“. Den Hinweis gibt es bei passiven Arten wie Patchfeldern mit gleicher Höhe und gleichen Anschlüssen.",
                  "Wähl, welches Modell bleibt, und prüf den Namen. Andere Art oder Höhe geht nicht. Bei anderen Anschlüssen steht „weicht ab“, dort entscheidest du selbst.",
                  "Haben mehrere Modelle Fotos, bestimmst du, von welchem sie kommen. Ersetzt du die des bleibenden Modells, sind sie weg.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Die Geräte bekommen den neuen Modellnamen, auch in anderen Bereichen. Platz, Anschlüsse und Kabel bleiben, wie sie sind.",
                  "Die alten Namen bleiben gemerkt: Suche, CSV-Dateien und „Aus NetBox holen“ finden darüber das neue Modell.",
                  "Zum Rückgängigmachen öffne das Modell und nimm unter „Zusammengelegt aus“ den Knopf „Wieder trennen“. Geräte, die inzwischen ein anderes Modell haben, bleiben dabei.",
                  "Löschst du das Modell, lassen sich auch die alten nicht mehr zurückholen.",
                ],
              },
              { kind: "heading", text: "Fotos" },
              {
                kind: "text",
                text: "Je Modell gibt es ein Foto von vorn und eins von hinten. Alle Geräte, die den Namen dieses Modells tragen, zeigen sie. „Foto hinzufügen“ öffnet ein eigenes Fenster.",
              },
              {
                kind: "steps",
                items: [
                  "Foto: Wähl ein Bild, am besten ein Produktbild des Herstellers, gerade von vorn. Die Werkbank sucht das Gerät darin, auch ein schmales wie einen kleinen Switch, schneidet es zu und zieht es gerade. Ist sie sich sicher, geht es gleich zu den Anschlüssen.",
                  "Zuschnitt: Zieh die vier Ecken auf die Ecken der Front, ohne die Oberseite, oder nimm die Pfeiltasten. „Ganzes Bild nehmen“ lässt das Bild, wie es ist.",
                  "Anschlüsse: Prüf, was die Werkbank gefunden hat. Unten steht, was am Modell eingetragen wird.",
                  "„Übernehmen“ trägt die Anschlüsse in die Zeilen unter „Anschlüsse“ ein. Gespeichert ist alles erst mit dem Modell.",
                ],
              },
              {
                kind: "list",
                items: [
                  "„Gezeichnet“ macht aus dem Foto eine Zeichnung, bei Switches oft besser zu lesen. Lämpchen und Kontakte darauf sind nur Zierde.",
                  "Auf Aufnahmen aus dem Serverraum sind oft Schilder, Adressen oder Namen zu lesen, und die Fotos sieht jeder, der „Racks & Kabel“ lesen darf.",
                ],
              },
              { kind: "heading", text: "Anschlüsse auf dem Foto" },
              {
                kind: "list",
                items: [
                  "Netzwerkanschlüsse sucht die Werkbank bei Switches, Routern, Firewalls und Patchfeldern, Kaltgeräte-Eingänge (C14) auf jeder Rückseite. Alles andere zeichnest du ein.",
                  "Hinten sind Kupfer, LWL und Stacking am Bild kaum zu unterscheiden. Dort steht „Bitte prüfen“, bis du die Art gewählt hast.",
                  "„Weitere Anschlüsse einzeichnen“: Wähl die Art an der Zeichnung und klick im Bild auf jeden Anschluss. Sind es viele nebeneinander, zieh einen Rahmen um alle und stell danach die Anzahl ein. Ohne Maus geht es mit „Rahmen mit Pfeiltasten setzen“.",
                  "Klick auf eine Karte unter dem Bild, um Art oder Zählweise zu ändern. Einen einzelnen Anschluss klickst du im Bild an und gibst ihm seine Nummer oder nimmst ihn vom Bild.",
                  "Sitzen zwei Module mit einer Lücke nebeneinander, z. B. „A“ und „B“, dann teil sie an der Karte mit „Teilen in 4 + 4“. Hat das Modell dafür schon zwei Zeilen, macht die Werkbank das selbst.",
                  "Nach einem neuen Foto oder Zuschnitt sucht die Werkbank die Anschlüsse neu.",
                ],
              },
              { kind: "heading", text: "Rollen" },
              {
                kind: "list",
                items: [
                  "Rollen wie „Core-Switch“ stehen in einer Liste für alle Bereiche. Pflegst du mehrere Bereiche, wählst du beim Anlegen, zu welchem die Rolle gehört.",
                  "Jede Rolle hat eine Farbe, die in der Liste „Infrastruktur“ zu sehen ist. Du änderst sie bei Rollen, die dein Bereich angelegt hat; sie gilt dann für alle.",
                  "Löschen kannst du Rollen, die dein Bereich angelegt hat und die kein Gerät mehr hat.",
                ],
              },
              { kind: "heading", text: "Eigene Felder" },
              {
                kind: "text",
                text: "Ein eigenes Feld ist Text oder Datum und gilt je Geräteart, z. B. eine Support-Nummer.",
              },
              { kind: "heading", text: "Kabelnummern" },
              {
                kind: "list",
                items: [
                  "Für Kupfer, LWL und Strom stellst du getrennt ein, ob neue Kabel eine Nummer bekommen, mit welchem Präfix, wie vielen Stellen und ab welcher Zahl. Strom hat am Anfang keine.",
                  "Jede Art braucht ein eigenes Präfix. Reichen die Stellen nicht mehr, wird die Nummer länger: Nach 9999 kommt 10000.",
                  "Eine Änderung gilt nur für neue Kabel. Nummern, die schon vergeben sind, lässt die Werkbank aus.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Warum fehlt nach dem Umbenennen eines Modells das Foto?",
                    "An vorhandenen Geräten bleibt der alte Name stehen. Das Foto erscheint nur, wo der Name passt.",
                  ],
                  [
                    "Warum kommen Geräte aus NetBox plötzlich ohne Rolle?",
                    "Die Rolle heißt dort anders. Benenn sie in NetBox genauso.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/racks/modelle", label: "Zu den Modellen" }],
          },
        ],
      },
      {
        title: "Import und Export",
        roles: [NETZ_READER, NETZ_EDITOR, NETZ_ADMIN, ...RACKS, ADMIN],
        topics: [
          {
            id: "import-export",
            title: "Listen als CSV herunterladen und einlesen",
            roles: [NETZ_READER, NETZ_EDITOR, NETZ_ADMIN, ...RACKS],
            blocks: [
              {
                kind: "text",
                text: "Unter IT-Bestand › Verwaltung › Import und Export lädst du die Listen aus Netz und Racks als CSV-Dateien herunter und liest sie wieder ein. Gelöscht wird dabei nie.",
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "list",
                items: [
                  "Exportieren darfst du alles, was du sehen darfst, einlesen nur, was du auch auf den Seiten ändern darfst.",
                  "Räume müssen unter „Standorte“ schon da sein.",
                ],
              },
              { kind: "heading", text: "Bearbeiten und einlesen" },
              {
                kind: "steps",
                items: [
                  "Listen wählen und „Exportieren“, oder mit „Leere Vorlagen“ neu anfangen. Mehrere Listen kommen als ZIP.",
                  "Datei bearbeiten. Unter „Spalten der Dateien“ steht, was in jede Spalte gehört. Spalten, die du nicht brauchst, darfst du löschen.",
                  "Unter „Importieren“ die Dateien hineinziehen, auch mehrere oder das ganze ZIP.",
                  "Vorschau ansehen: Bei jeder Zeile steht, ob sie neu ist, etwas ändert oder nicht geht. Zeilen, die du nicht willst, wählst du ab.",
                  "„Übernehmen“. Zeilen mit Fehlern lädst du als CSV herunter, berichtigst sie und liest sie noch einmal ein.",
                ],
              },
              { kind: "heading", text: "Regeln für die Dateien" },
              {
                kind: "list",
                items: [
                  "Lass die Spalte „Kennung“ stehen. Daran erkennt die Werkbank vorhandene Einträge, auch wenn du sie umbenennst. Ohne Kennung zählt der Name.",
                  "Eine leere Zelle leert den Wert, eine fehlende Spalte lässt ihn, wie er ist. Bei Pflichtangaben und Auswahlfeldern bleibt der alte Wert.",
                  "„Bereich für neue Einträge“ gilt für alles Neue, bei dem in der Datei keiner steht. Fehlt er, kommt die Vorschau erst, wenn du gewählt hast.",
                  "„Zuständige Abteilung für neue Einträge“ gilt für alle neuen Netze, VLANs, Racks und Geräte. Vorhandene behalten ihre. Vorausgewählt ist die des Bereichs. Sind mehrere Abteilungen zuständig, lies nacheinander ein, was zu welcher gehört.",
                  "Kabel und feste Leitungen werden angelegt und umbenannt, aber nicht umgesteckt. Ältere Dateien mit der Spalte „Strecke“ gehen weiter.",
                  "Einen Stack trägst du bei den Geräten ein: Name, Nummer und beim Master „ja“. Ein leerer Stack nimmt den Switch heraus. Nummern tauschst du nur am Switch selbst.",
                  "Nicht in den Dateien stehen: zuständige Abteilung, Vertrag, Verknüpfung mit der Hardware, eigene Felder und Software. Sie bleiben unverändert.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Warum steht in Excel statt „1-24“ ein Datum?",
                    "Das macht Excel beim Doppelklick. Öffne die Datei über „Daten › Aus Text/CSV“ und stell die Spalten auf Text. Sieht ein Wert nach einem Datum aus, warnt dich die Vorschau und wählt die Zeile ab.",
                  ],
                  [
                    "Warum bricht das Einlesen ab?",
                    "Nach 45 Sekunden hört die Werkbank auf, weil andere so lange nichts speichern können. Teil die Dateien auf.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/import-export", label: "Zu Import und Export" }],
            topics: [["it-bestand", "import-netbox"]],
          },
          {
            id: "import-netbox",
            title: "Listen aus NetBox übernehmen",
            roles: [NETZ_EDITOR, NETZ_ADMIN, RACKS_EDITOR, RACKS_ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Am einfachsten holst du alles direkt mit „Aus NetBox holen“. NetBox wird dabei nur gelesen, und in der Werkbank wird nichts gelöscht. Ohne Verbindung geht es auch mit Dateien.",
              },
              { kind: "heading", text: "Vorher nötig" },
              {
                kind: "list",
                items: [
                  "Ein Admin hat unter Verwaltung › Verbindungen die Verbindung zu NetBox eingerichtet, und du pflegst Racks und Geräte, Netze oder DNS-Zonen. Fehlt eins davon, steht statt des Knopfs, woran es liegt.",
                  "Die Räume mit Racks sind unter „Standorte“ als Serverraum oder Etagenverteiler gekennzeichnet. Räume legt die Werkbank nicht an.",
                  "Was du schon von Hand angelegt hast, heißt vor dem ersten Holen genauso wie in NetBox, Racks stehen im selben Raum. Danach kannst du es umbenennen.",
                ],
              },
              { kind: "heading", text: "Direkt holen" },
              {
                kind: "steps",
                items: [
                  "Unter „Importieren“ „Aus NetBox holen“ wählen, dann Geräte, Racks oder Standorte, oder Netze, VLANs, IP-Adressen und DNS-Zonen. Modelle, Anschlüsse und Kabel kommen von selbst mit.",
                  "Den Bereich und die zuständige Abteilung für alles Neue prüfen oder wählen: Dein Bereich und seine Abteilung sind vorausgewählt, wenn du nur in einem Mitglied bist. Sollen Einträge zu verschiedenen gehören, hol sie nacheinander. DNS-Zonen bekommen nur die Abteilung, einen Bereich haben sie nicht.",
                  "Mit „Nur bestimmte Tenants“ holst du auf Wunsch nur, was ihnen gehört. Der Tenant selbst wird nicht übernommen.",
                  "Unter „Orte aus NetBox“ je Ort den Raum wählen, die Vorschau prüfen und übernehmen.",
                ],
              },
              { kind: "heading", text: "Was mitkommt" },
              {
                kind: "terms",
                items: [
                  [
                    "Netze",
                    "Bei „Alle Netze, VLANs, IP-Adressen und DNS-Zonen“ wählst du, was davon kommt. Netze, in denen andere liegen, werden zu übergeordneten Netzen, außer bei öffentlichen Adressen. Steht so ein Netz hier schon als normales, bleibt es eins.",
                  ],
                  [
                    "VLANs",
                    "mit Nummer, Name und Standort. Kennt die Werkbank den Standort nicht, gilt das VLAN überall. An den Anschlüssen von Switches kommen sie mit, wenn du Netze pflegst; in einem Bündel gelten die des Bündels.",
                  ],
                  [
                    "IP-Adressen",
                    "die der Geräte, wenn du „Netz“ lesen darfst, die primäre als Verwaltungsadresse. Fehlt das Netz dazu hier, kommt es mit. Adressen ohne Gerät holst du über die Netze; allein kommen sie nur, wenn ihr Netz schon hier steht. Der DNS-Name aus NetBox wird der Name der Adresse, ein DNS-Eintrag entsteht nicht.",
                  ],
                  [
                    "Kabel",
                    "wenn beide Geräte da sind. Sonst nennt die Vorschau das fehlende; holst du es später, kommt das Kabel mit.",
                  ],
                  [
                    "Rollen",
                    "wenn es hier eine mit demselben Namen gibt. Sonst kommt das Gerät ohne, und du holst es nach dem Anlegen der Rolle noch einmal.",
                  ],
                  [
                    "Stacks",
                    "mit Nummer und Master. Fehlen Mitglieder in deiner Wahl, bietet das Fenster sie an. Steht nicht fest, welcher Stack gemeint ist, trägst du ihn am Gerät ein.",
                  ],
                  [
                    "DNS-Zonen",
                    "einzeln oder alle, mit ihren Einträgen und voller Länge. In Zonen, die es hier schon gibt, kommt dazu, was fehlt. Steht hier ein anderer Wert, siehst du beide; gewählt ist die Zeile nicht. Zonen, die in NetBox nicht aktiv sind, prüft der DNS-Abgleich nicht.",
                  ],
                ],
              },
              { kind: "heading", text: "Noch einmal holen" },
              {
                kind: "list",
                items: [
                  "Racks und Geräte erkennt die Werkbank an ihrer Nummer aus NetBox wieder, auch nach dem Umbenennen. Name und Raum aus der Werkbank bleiben.",
                  "Suchst du einzelne Geräte, fehlen die schon übernommenen in der Liste; wie viele, steht darüber. „Schon übernommene Geräte anzeigen“ blendet sie ein, zum Beispiel um neue Anschlüsse nachzuholen. Geräte, die hier noch in keinem Rack stehen, siehst du immer, ebenso selbst angelegte mit demselben Namen: Holst du sie, merkt sich die Werkbank die Verbindung zu NetBox.",
                  "Bei Racks und Standorten bleibt alles in der Liste, denn darin können neue Geräte stecken. „Nur, was noch nicht übernommen ist“ lässt weg, was es hier gibt. IP-Adressen, die diesen Geräten noch fehlen, kommen trotzdem mit, ebenso der Platz im Rack, wenn sie hier noch in keinem stehen.",
                  "Steht ein Gerät hier in keinem Rack, in NetBox aber schon, ist sein Platz vorausgewählt. Hast du es bewusst ausgebaut, nimm die Zeile heraus. Weicht sonst noch etwas ab, siehst du das, wenn du es danach noch einmal ohne „Nur, was noch nicht übernommen ist“ holst.",
                  "Steht hier etwas anderes als in NetBox, ist die Zeile nicht vorausgewählt. Nur wenn du sie wählst, gilt wieder der Stand aus NetBox.",
                ],
              },
              { kind: "heading", text: "Mit Dateien" },
              {
                kind: "steps",
                items: [
                  "In NetBox jede Liste öffnen, die du brauchst, und „Exportieren › Alle Daten“ wählen: VLANs, Prefixe, IP-Adressen, Racks, Gerätetypen, Geräte, Schnittstellen, Front- und Rückanschlüsse, Strom- und Konsolenanschlüsse, Steckdosen, Kabel, Zonen und Einträge.",
                  "Die Dateinamen so lassen. Ab NetBox 4.5 unterscheiden sich Front- und Rückanschlüsse nur daran.",
                  "Alle Dateien zusammen unter „Importieren“ hineinziehen. Kabel brauchen die Anschlüsse, Racks die Orte.",
                  "Unter „Orte aus NetBox“ je Ort den Raum wählen, in der Vorschau die Art neuer Modelle prüfen und übernehmen.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Leere Angaben aus NetBox leeren in der Werkbank nichts.",
                  "Lies bei einem Gerät immer alle Anschlüsse zusammen ein. Fängt es bei Anschluss 0 an oder fehlen Nummern, zählt die Werkbank neu ab 1; der Name aus NetBox steht dann als Beschriftung am Anschluss.",
                  "Kabel, die zwei Patchfelder hinten verbinden, werden zu festen Leitungen. Kabel mit mehreren Geräten an einem Ende gehen nicht.",
                  "Bei sehr vielen Geräten geh in Teilen vor: erst Netze und DNS, dann Racks und Geräte, dann Anschlüsse und Kabel. Die Dateien der Racks, Geräte und Anschlüsse nimmst du bei den Kabeln noch einmal mit.",
                ],
              },
              { kind: "heading", text: "Häufige Fragen" },
              {
                kind: "faq",
                items: [
                  [
                    "Es dauert zu lange oder ist zu viel auf einmal. Was tun?",
                    "Hol die Standorte oder Racks nacheinander. Bei Netzen, IP-Adressen und DNS-Einträgen kommen höchstens 3000 neue Einträge auf einmal; den Rest holst du danach mit „Nur, was noch nicht übernommen ist“.",
                  ],
                  [
                    "Warum hat ein Modell keine Anschlüsse?",
                    "Sie kommen aus den Vorlagen in NetBox, meist fehlt dort ein Leserecht. Hol danach seine Geräte noch einmal, ohne „Nur, was noch nicht übernommen ist“. Ergänzen kann sie, wer „Racks & Kabel“ verwaltet.",
                  ],
                  [
                    "Warum fehlt einem Gerät der Platz im Rack?",
                    "In NetBox fehlt dann meist die „Position“, also die Höheneinheit. Trag sie dort ein und hol das Gerät noch einmal, oder bau es hier selbst ein.",
                  ],
                  [
                    "Warum fehlen IP-Adressen eines Geräts?",
                    "In NetBox müssen sie einer Schnittstelle des Geräts zugewiesen sein. Bei einem Stack hängen sie oft nur am Master.",
                  ],
                  [
                    "Warum kommen Anschlüsse doppelt?",
                    "Sie heißen an deinem Gerät anders als in NetBox. Die Vorschau weist vorher darauf hin.",
                  ],
                  [
                    "Ein Gerätename kommt in NetBox mehrmals vor. Geht das?",
                    "Nicht mit Dateien. Gib dort vorher jedem Gerät einen eigenen Namen.",
                  ],
                  [
                    "Warum sind lange DNS-Einträge abgeschnitten?",
                    "NetBox kürzt sie in der Datei, zum Beispiel DKIM. Lies für solche Zonen die Zonendatei ein oder hol sie mit „Aus NetBox holen“, dort kommen sie ganz.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/import-export?reiter=import", label: "Zum Importieren" }],
          },
        ],
      },
      {
        title: "Zuständigkeiten",
        roles: [INVENTORY_READER, INVENTORY_EDITOR, SOFTWARE_READER, SOFTWARE_MANAGER],
        topics: [
          {
            id: "zustaendigkeiten",
            title: "Wer ist zuständig?",
            blocks: [
              {
                kind: "text",
                text: "Unter „Zuständigkeiten“ steht, wer für eine Software, ein Laufwerk oder ein Team zuständig ist und in welcher Rolle, zum Beispiel „verantwortlich“, „gibt Zugriffe frei“ oder „Vertretung“. Jede Software steht von selbst in der Liste; Laufwerke und Freigaben, etwa auf einer NAS, trägst du von Hand ein, Teams wählst du aus Microsoft Teams. Die Liste sieht nur die IT: wer den IT-Bestand oder die Software lesen darf. Eingetragene Personen werden nicht benachrichtigt.",
              },
              {
                kind: "text",
                text: "Zuständig ist in der Regel eine Stelle aus dem Stellenplan, nicht eine Person. Angezeigt wird, wer die Stelle gerade besetzt. Wechselt jemand die Stelle oder kommt jemand neu, stimmt die Zuständigkeit von selbst. Eine Person trägst du nur direkt ein, wenn es keine passende Stelle gibt, etwa bei einem Funktionskonto. Wer nur Software lesen darf, sieht Stelle und Person, aber keinen Link in den Stellenplan.",
              },
              {
                kind: "text",
                text: "Pflegen darf je Art, wer dort ändern darf: bei Software „Software verwalten“, bei Laufwerken und Teams „IT-Bestand bearbeiten“. Die Ansprechpartner auf der Seite einer Software sind dieselben Einträge; was du dort einträgst, steht auch hier und umgekehrt.",
              },
              {
                kind: "steps",
                items: [
                  "Tippe auf eine Zeile. Rechts öffnet sich der Eintrag mit allen Zuständigen, nach Rolle sortiert. Vorgesehene Rollen ohne Person stehen gestrichelt da. Mit „Vorige“ und „Nächste“ blätterst du durch die Liste.",
                  "Wähle unten „Zuständige eintragen“, im Fenster eine Stelle (Suche nach Nummer, Bezeichnung oder Person) und die Rolle und tippe auf „Eintragen“. Nur wenn es keine passende Stelle gibt, wählst du „Person direkt“. Wo die Rolle es erlaubt, nimmst du auch einen Ansprechpartner von außen aus den Partnern im IT-Budget.",
                  "Hinter „…“ neben einer Person stehen „Rolle ändern“ und „Austragen“.",
                  "Ein neues Laufwerk legst du mit „Laufwerk eintragen“ an: Name und, wenn du willst, Pfad und Notiz.",
                  "Ein Team trägst du hinter „…“ oben rechts mit „Team eintragen“ ein: Such es nach seinem Namen in Microsoft Teams und wähl es aus.",
                ],
              },
              {
                kind: "text",
                text: "Bei Teams stehen die Besitzer aus Entra mit dabei. Die Werkbank gleicht sie jeden Tag ab, mit „Jetzt abgleichen“ sofort. Ändern kannst du sie nur in Teams oder Entra; weitere Rollen wie „verantwortlich“ trägst du in der Werkbank ein. Hat ein Team keinen aktiven Besitzer mehr, etwa weil das Konto deaktiviert ist, oder gibt es das Team in Entra nicht mehr, steht ein Hinweis in der Liste. „Team austragen“ nimmt es nur aus der Werkbank; in Teams ändert sich nichts.",
              },
              {
                kind: "text",
                text: "Fehlt bei einem Eintrag eine Pflichtrolle, steht in der Spalte „Hinweis“ zum Beispiel „fehlt: verantwortlich“. Ist eine eingetragene Stelle unbesetzt, steht dort „Stelle unbesetzt“; sie zählt dann auch nicht für eine Pflichtrolle. „Stelle zuordnen“ steht bei Personen, die beim Umstieg auf Stellen keiner Stelle eindeutig zuzuordnen waren: Wähl im Eintrag mit „Stelle wählen“ die passende Stelle, oder lass sie mit „Als Person lassen“ bewusst so. Mit „Mit Hinweis“ siehst du nur diese Einträge. Wählst du mehrere Einträge aus, trägst du unter „Bearbeiten“ eine Stelle oder Person mit Rolle überall ein, trägst sie aus oder ersetzt sie, auch eine Person durch eine Stelle. Die Rollen bleiben dabei gleich. Eine Stelle, die in den Zuständigkeiten steht, lässt sich im Stellenplan nicht löschen; beim Zusammenführen zweier Stellen wandern die Zuständigkeiten mit.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Pflichtrolle",
                    "Eine Rolle, die bei jeder Software, jedem Laufwerk oder jedem Team besetzt sein soll. Fehlt sie, zeigt die Liste einen Hinweis.",
                  ],
                  [
                    "Stelle",
                    "Eine Stelle aus dem Stellenplan im IT-Bestand. Zuständig ist, wer sie gerade besetzt; ist sie unbesetzt, zeigt die Liste einen Hinweis.",
                  ],
                  [
                    "Ansprechpartner von außen",
                    "Ein Kontakt eines Partners aus dem IT-Budget, etwa der Support eines Herstellers. Nur Rollen, die es erlauben, nehmen ihn auf.",
                  ],
                ],
              },
            ],
            links: [{ to: "/bestand/zustaendigkeiten", label: "Zu den Zuständigkeiten" }],
          },
          {
            id: "zustaendigkeiten-rollen",
            title: "Rollen pflegen",
            roles: [INVENTORY_EDITOR, SOFTWARE_MANAGER],
            blocks: [
              {
                kind: "text",
                text: "Welche Rollen es gibt, legst du unter „Zuständigkeiten“ hinter „…“ › „Rollen“ fest. Je Rolle wählst du, ob sie für Software, Laufwerke, Teams oder mehrere davon gilt, ob sie dort Pflicht ist und ob auch Ansprechpartner von außen sie bekommen können. Beim Bearbeiten steht im Fenster, wie viele Einträge die Rolle haben; für alle gilt die Änderung. Die Reihenfolge mit den Pfeilen ist auch die Reihenfolge beim Eintragen und im Eintrag.",
              },
              {
                kind: "text",
                text: "Eine Rolle, die noch vergeben ist, kannst du nicht löschen. Stell sie stattdessen auf „nicht angeboten“: Sie bleibt an den bisherigen Einträgen stehen, ist aber nicht mehr wählbar. Oder leg sie mit „Zusammenlegen“ mit einer anderen Rolle zusammen; wer beide hatte, steht danach nur einmal da.",
              },
            ],
            links: [{ to: "/bestand/zustaendigkeiten/rollen", label: "Zu den Rollen" }],
          },
          {
            id: "zustaendigkeiten-tickets",
            title: "Zuständige am Ticket",
            blocks: [
              {
                kind: "text",
                text: "Im Ticket steht für die IT der Abschnitt „Laufwerke und Teams“. Nennt jemand im Betreff oder in der ersten Nachricht den Namen oder den Pfad eines eingetragenen Laufwerks oder den Namen eines Teams, schlägt die Werkbank es vor. Mit „Verknüpfen“ steht es am Ticket, mit „Passt nicht“ kommt der Vorschlag für dieses Ticket nicht wieder. Unter „Von Hand verknüpfen“ wählst du selbst ein Laufwerk oder Team.",
              },
              {
                kind: "text",
                text: "Am verknüpften Laufwerk oder Team siehst du gleich, wer zuständig ist, bei Teams auch die Besitzer aus Entra. So weißt du, wen du etwa für eine Freigabe fragen musst. Benachrichtigt wird niemand. Software verknüpfst du weiter im Abschnitt „Software“ des Tickets. Verknüpfen darf, wer das Ticket bearbeiten darf; im Eintrag eines Laufwerks oder Teams stehen die verknüpften Tickets.",
              },
              {
                kind: "text",
                text: "In der Dokumentation verweist du mit „Verweis“ auf ein Laufwerk oder Team; mit dem Live-Baustein „Ansprechpartner“ steht auf einer Seite immer aktuell, wer für eine Software, ein Laufwerk oder ein Team zuständig ist und wie du die Personen erreichst. Im Eintrag siehst du unter „In der Dokumentation“, welche Seiten darauf verweisen.",
              },
            ],
            links: [{ to: "/bestand/zustaendigkeiten", label: "Zu den Zuständigkeiten" }],
          },
        ],
      },
    ],
  },
  {
    id: "doku",
    title: "Dokumentation",
    summary:
      "Seiten in Arbeitsbereichen schreiben und gliedern, Rechte je Seite, Sperren, Versionen und die Verwaltung der Arbeitsbereiche.",
    roles: [DOKU_USER, DOKU_ADMIN],
    parts: [
      {
        title: "Seiten",
        topics: [
          {
            id: "seiten",
            title: "Seiten schreiben und gliedern",
            blocks: [
              {
                kind: "text",
                text: "Die Dokumentation besteht aus Arbeitsbereichen, zum Beispiel einem je Abteilung. Darin stehen Seiten, die wiederum Unterseiten haben können. Links im Menü siehst du alle Arbeitsbereiche, in denen du Mitglied bist, mit ihren Seiten als Baum. Der Pfeil klappt Unterseiten auf und zu, ein Klick auf den Titel öffnet die Seite. Die zwei Knöpfe neben „Seitenbaum“ klappen alles auf oder alles zu; der Weg zur geöffneten Seite bleibt dabei sichtbar. Mit „Seiten durchsuchen“ findest du Seiten über Titel und Text.",
              },
              {
                kind: "text",
                text: "Die Übersicht der Dokumentation zeigt oben eine Suche über alle Arbeitsbereiche. „Für dich“ nennt, wo dich jemand in einem Kommentar erwähnt hat (30 Tage), offene Kommentare, in denen du mitschreibst, und offene Aufgaben auf Seiten, die du angelegt oder zuletzt geändert hast. „Zuletzt geändert“ zeigt die jüngsten Änderungen, wahlweise alle, nur deine oder nur die anderer. Darunter stehen die Arbeitsbereiche mit Zahl der Seiten, letzter Änderung und deiner Rolle; archivierte zeigst du bei Bedarf dazu. Du siehst immer nur Seiten, die du lesen darfst.",
              },
              {
                kind: "steps",
                items: [
                  "Fahr im Menü über einen Arbeitsbereich oder eine Seite und klick auf das kleine Plus rechts. Am Arbeitsbereich entsteht eine neue Seite, an einer Seite eine Unterseite. Am Tablet und Handy steht das Plus immer da.",
                  "Tipp den Titel direkt im Baum ein und drück Enter. Die Seite wird angelegt und geöffnet. Mit Esc brichst du ab. Alternativ geht es weiter über „Neue Seite“ oben im Menü.",
                  "Schreib einfach los. Jede Änderung wird nach einem kurzen Moment automatisch gespeichert; oben rechts steht „Live · wird automatisch gespeichert“.",
                ],
              },
              {
                kind: "text",
                text: "Vor jeden Titel kannst du ein Emoji setzen, zum Beispiel 🖥️ für Server oder 🔒 für Zugänge. Klick dazu beim Anlegen auf den Knopf links vom Titel oder auf einer offenen Seite auf das Feld vor dem Titel. Such ein Emoji oder wähl eins aus der Liste; „Emoji entfernen“ nimmt es wieder weg. Das Emoji steht dann auch im Baum, in der Suche und im Pfad. Ein Emoji für einen ganzen Arbeitsbereich setzt die Doku-Verwaltung.",
              },
              {
                kind: "text",
                text: "Bausteine fügst du mit „+ Baustein“ in der Leiste ein oder tippst in einer leeren Zeile „/“: Text, Überschriften, Listen, Aufgaben zum Abhaken, Hinweis- und Warnkästen, Tabellen, Code, Zitate, Trennlinien, Bilder, Datum, Verweise und Live-Bausteine. Die Leiste formatiert markierten Text: fett, kursiv, unterstrichen, durchgestrichen, Code und Links. Links gehen nur mit https://, mailto: oder auf Seiten der Werkbank. Im Text haben Links eine feine Linie, die beim Darüberfahren kräftiger wird; Links nach außen tragen einen kleinen Pfeil, Mail-Adressen einen Umschlag. In den Listen der Übersicht stehen Titel halbfett in Linkfarbe, die Linie erscheint erst beim Darüberfahren.",
              },
              {
                kind: "text",
                text: "Ein Bild fügst du mit dem Bildsymbol in der Leiste oder über „+ Baustein“ ein. Schneller geht es, wenn du die Datei auf die Seite ziehst oder ein Bildschirmfoto mit Strg+V einfügst. Schreib in die Beschreibung, was zu sehen ist: Screenreader lesen sie vor, und die Suche findet sie. Klickst du ein Bild beim Bearbeiten an, erscheint darüber eine Leiste: Dort wählst du „Klein“, „Mittel“ oder „Volle Breite“, änderst Beschreibung und Bildunterschrift oder entfernst das Bild. An den Punkten rechts ziehst du es größer und kleiner. Mit der Tastatur gehst du mit den Pfeiltasten auf das Bild, mit Tab in die Leiste und mit Esc zurück in den Text; am Punkt unten rechts ändern die Pfeiltasten die Breite. Das Bild behält dabei seine Form und wird nie breiter als der Text. Große Bilder werden vor dem Hochladen verkleinert, dabei fallen Angaben wie der Aufnahmeort weg. Beim Lesen öffnet ein Klick das Bild größer.",
              },
              {
                kind: "hint",
                text: "Ein Bild sieht nur, wer die Seite lesen darf. Kopierst du es auf eine andere Seite, bekommt diese ein eigenes Bild, und dort gelten deren Rechte. Achte bei Bildschirmfotos darauf, dass keine Passwörter oder Namen zu sehen sind, die nicht auf die Seite gehören.",
              },
              {
                kind: "text",
                text: "Ein Datum fügst du mit dem Kalendersymbol in der Leiste ein, auch mitten im Satz. Wähl den Tag im Kalender oder nimm „Heute“, „Morgen“ oder „In einer Woche“. Klickst du beim Bearbeiten auf ein Datum im Text, kannst du es ändern oder entfernen. Die Suche findet es so, wie es dasteht, zum Beispiel „24.12.2026“.",
              },
              {
                kind: "text",
                text: "Mit dem Baustein „Bitwarden-Einträge“ verweist du auf Zugänge im Passwort-Tresor. Öffne den Eintrag in Bitwarden im Web, kopier die Adresse aus dem Browser und füg sie mit Anzeigename und einem kurzen Hinweis ein, wofür der Zugang ist. Ein Klick auf „Öffnen“ bringt dich zum Eintrag; anmelden musst du dich dort wie gewohnt. In die Werkbank gehören nie Passwörter oder Benutzernamen. Den Baustein gibt es erst, wenn die Doku-Verwaltung die Adresse des Tresors eingetragen hat.",
              },
              {
                kind: "text",
                text: "Bei einem Codeblock wählst du oben am Block die Sprache, zum Beispiel PowerShell, Batch, PHP, YAML oder SQL. Dann färbt die Werkbank Befehle, Texte und Kommentare ein. Ohne Auswahl bleibt es „Text“ in einer Farbe, ebenso sehr lange Blöcke (über 20.000 Zeichen). Beim Lesen steht die Sprache oben am Block, mit „Kopieren“ landet der ganze Code in der Zwischenablage.",
              },
              {
                kind: "text",
                text: "Diagramme: Über „/“ und „Diagramm“ entsteht ein Block mit einem kleinen Beispiel. Du beschreibst das Diagramm als Text in der Schreibweise von Mermaid, die Werkbank zeichnet es darunter, während du tippst. So entstehen Abläufe, Ablaufdiagramme zwischen Beteiligten, Zeitpläne, Zustände, Mindmaps, Kreis- und Klassendiagramme und mehr. Die Schreibweise findest du in der Anleitung von Mermaid. Stimmt etwas nicht, steht unter dem Code, in welcher Zeile der Fehler ist. Mit „accTitle: …“ gibst du dem Diagramm einen Titel, den auch Screenreader vorlesen. Sonst siehst du nur das Diagramm: Beim Bearbeiten erscheint der Code, solange die Schreibmarke darin steht, und „Code anzeigen“ blendet ihn je Diagramm ein und aus, nur für dich; gedruckt wird nur das Diagramm. Hell oder dunkel passt sich an.",
              },
              {
                kind: "text",
                text: "Tabellen: Beim Einfügen wählst du die Größe im Raster (bis 6 × 6) und ob die erste Zeile eine Kopfzeile ist. Steht die Schreibmarke in einer Tabelle, erscheint unter den Werkzeugen die Leiste „Tabelle“: „Zeile“ und „Spalte“ öffnen je ein Menü zum Einfügen und Löschen, „Tabelle“ schaltet die Kopfzeile an oder aus und löscht die ganze Tabelle (mit Rückfrage, Strg+Z holt sie zurück). Auf langen Seiten bleiben die Werkzeuge am PC und Tablet oben stehen, ebenso die Kopfzeile, wenn die Tabelle ganz in die Breite passt. Der Knopf mit den drei Punkten links an der Zeile, in der du schreibst, fügt Zeilen ein oder löscht sie. Die Zelle mit der Schreibmarke ist umrandet, ihre Zeile und Spalte leicht hinterlegt; die Leiste zeigt, wo du bist. „Zeile hinzufügen“ unter der Tabelle und das Plus rechts daneben hängen am Ende an. Mit Tab springst du zur nächsten Zelle, in der letzten Zelle entsteht eine neue Zeile. Am Handy stehen „Zeile +“, „Spalte +“, „Kopfzeile“ und „Mehr …“ unten am Bildschirm; „Mehr …“ öffnet alle übrigen Aktionen. Breite Tabellen schiebst du seitlich.",
              },
              {
                kind: "text",
                text: "Spaltenbreite: Zieh beim Bearbeiten am rechten Rand einer Spalte oder nimm dort die Pfeiltasten. Schmaler als das längste Wort wird eine Spalte nicht, damit nichts mitten im Wort umbricht. Ein Doppelklick auf den Rand oder „Breite an Inhalt anpassen“ im Menü der Spalte stellt die passende Breite ein, „Alle Spalten gleich breit“ setzt alles zurück. Die Breiten gelten für alle, die die Seite öffnen.",
              },
              {
                kind: "text",
                text: "Tabelle sortieren: Beim Bearbeiten öffnet das Symbol im Spaltenkopf (oder „Spalte“ in der Leiste, am Handy „Mehr …“) „Aufsteigend sortieren“ und „Absteigend sortieren“. Das ordnet die Zeilen für alle um; Strg+Z nimmt es zurück. Beim Lesen sortiert ein Klick auf den Spaltenkopf nur deine Ansicht: erst aufsteigend, dann absteigend, dann wieder wie auf der Seite. Zahlen, Beträge und Daten werden nach ihrem Wert sortiert, leere Zellen stehen am Ende. Beim Lesen braucht die Tabelle dafür eine Kopfzeile. Mit verbundenen Zellen geht Sortieren nicht.",
              },
              {
                kind: "hint",
                text: "Sortierst du beim Bearbeiten eine Tabelle mit Kommentaren, kann die Markierung im Text wegfallen. Der Kommentar selbst bleibt rechts in der Liste.",
              },
              {
                kind: "hint",
                text: "Hast du etwas versehentlich gelöscht, nimmst du es mit „Rückgängig“ in der Leiste oder mit Strg+Z zurück.",
              },
              {
                kind: "text",
                text: "„Verschieben“ rechts unter „Seite und Versionen“ legt die Seite an einen anderen Platz im selben Arbeitsbereich: ganz oben oder unter eine andere Seite, und dort an eine bestimmte Stelle. Unterseiten wandern mit. „In den Papierkorb“ entfernt die Seite mit allen Unterseiten. Die Doku-Verwaltung kann sie 30 Tage lang wiederherstellen.",
              },
              {
                kind: "steps",
                items: [
                  "Mehrere Seiten sortierst du schneller im Menü: Klick über dem Seitenbaum auf „Seiten ordnen“.",
                  "Zieh eine Seite an ihren neuen Platz, mit der Maus an der ganzen Zeile, am Tablet und Handy am Griff rechts. Eine Linie zeigt, wo sie landet. Lässt du sie mitten auf einer Seite los, wird sie deren Unterseite. Am Ende einer Reihe ziehst du nach links oder rechts, um die Ebene zu wählen.",
                  "Ohne Ziehen: Klick auf den Griff und wähl den Platz aus. Mit „Fertig“ oder Esc beendest du das Ordnen.",
                ],
              },
              {
                kind: "text",
                text: "Verschieben gilt sofort für alle; „Rückgängig“ in der Meldung nimmt es zurück. Gelten am neuen Platz andere Rechte, fragt die Werkbank vorher nach und nennt die Personen, die die Seite dann neu sehen, nicht mehr sehen oder anders nutzen dürfen. Mit „Bisherige Rechte behalten“ bekommt die Seite eigene Rechte, und für niemanden ändert sich etwas. Gesperrte Seiten und Seiten, die du nur lesen darfst, haben keinen Griff. In einen anderen Arbeitsbereich lässt sich eine Seite nicht verschieben.",
              },
              {
                kind: "text",
                text: "Mehrere Personen können gleichzeitig auf derselben Seite schreiben, auch im selben Absatz. Was die anderen tippen, erscheint sofort; ihr Cursor steht mit Namen im Text. Oben rechts siehst du, wer gerade auf der Seite ist, und den Zustand der Verbindung: „Live · wird automatisch gespeichert“. „Rückgängig“ nimmt nur deine eigenen Änderungen zurück.",
              },
              {
                kind: "hint",
                text: "Steht dort „Verbindung unterbrochen“, schreib ruhig weiter: Sobald die Verbindung wieder da ist, werden deine Änderungen nachgereicht. Wird eine Seite gesperrt oder ändern sich ihre Rechte, lädt sie sich bei allen kurz neu.",
              },
            ],
          },
          {
            id: "doku-inhalt",
            title: "Inhalt der Seite und Inhaltsverzeichnis",
            blocks: [
              {
                kind: "text",
                text: "Rechts neben dem Text steht immer „Auf dieser Seite“: alle Überschriften der Seite als Liste. Ein Klick springt zur Überschrift; der Abschnitt, in dem du gerade liest, ist hervorgehoben. Darunter stehen die Kommentare, ganz unten klappst du „Seite und Versionen“ auf. Ein Klick auf „Auf dieser Seite“ oder „Kommentare“ klappt den Kasten zu oder auf. Die Leiste hat keinen eigenen Scrollbalken: Sie läuft mit der Seite mit und bleibt stehen, sobald ihr Ende sichtbar ist. Ist sie dir zu lang, klappst du einen Kasten zu. Bei einem Diagramm blendet „Code ausblenden“ den Code auch dann aus, wenn du gerade darin schreibst. Mit dem Pfeil oben blendest du die Leiste aus, „Inhalt und Kommentare“ zeigt sie wieder.",
              },
              {
                kind: "text",
                text: "Am Tablet und Handy öffnet „Inhalt und Kommentare“ oben ein Blatt mit beidem.",
              },
              {
                kind: "steps",
                items: [
                  "Tippe in einer leeren Zeile „/“ und dann „inh“.",
                  "Wähle „Inhaltsverzeichnis“. Es zeigt die Überschriften bis Ebene 2.",
                  "Unter „Einstellungen“ am Baustein wählst du die Ebenen und ob das Verzeichnis nummeriert ist.",
                ],
              },
              {
                kind: "text",
                text: "Das Verzeichnis im Text aktualisiert sich selbst, wenn Überschriften dazukommen oder sich ändern, und erscheint auch im Druck.",
              },
            ],
          },
          {
            id: "kommentare",
            title: "Kommentare und Erwähnungen",
            blocks: [
              {
                kind: "steps",
                items: [
                  "Markiere auf der Seite den Text, um den es geht.",
                  "Tippe in „Kommentare“ auf „Kommentieren“ (am Tablet und Handy zuerst oben auf „Inhalt und Kommentare“).",
                  "Schreib deinen Kommentar und tippe auf „Kommentar speichern“. Die Stelle ist danach gelb markiert.",
                ],
              },
              {
                kind: "text",
                text: "Ein Klick auf eine markierte Stelle öffnet den Kommentar, ein Klick auf das Zitat im Kommentar springt zur Stelle. Dort kannst du antworten, den Kommentar erledigen und ihn wieder öffnen. Deine eigenen Beiträge kannst du löschen. Fällt der kommentierte Text weg, bleibt der Kommentar mit dem Zitat stehen.",
              },
              {
                kind: "text",
                text: "Mit @ und dem Anfang eines Namens erwähnst du jemanden. Vorgeschlagen werden nur Personen, die die Seite lesen dürfen. Wer erwähnt wird, und wer schon an einem Kommentar beteiligt ist, bekommt bei einer Antwort eine Benachrichtigung, je nach den eigenen Einstellungen auch per Mail oder Push. Der Inhalt steht nicht darin, nur der Link zur Seite.",
              },
              {
                kind: "hint",
                text: "Kommentieren darf jede Person, die die Seite lesen darf, auch auf gesperrten Seiten. In archivierten Arbeitsbereichen geht es nicht.",
              },
            ],
          },
          {
            id: "verweise",
            title: "Verweise und Live-Bausteine",
            blocks: [
              {
                kind: "text",
                text: "Über „+ Baustein“ oder „/“ fügst du einen Verweis auf ein Ticket, ein Gerät, eine Stelle, einen Arbeitsplatz, eine Abteilung, einen Raum, ein IT-Projekt, einen Vertrag, eine Software, ein Laufwerk, ein Team, eine DNS-Zone, einen DNS-Eintrag oder eine öffentliche IP-Adresse ein. Er erscheint als Kästchen mit dem aktuellen Stand, zum Beispiel „T-1042 · In Arbeit“; ein Klick öffnet das Objekt. Die Leiste hat dafür auch den Knopf „#“.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Ticketliste",
                    "Tickets eines oder aller deiner Bereiche, offen oder alle, optional mit Stichwort im Betreff",
                  ],
                  [
                    "Geräteliste",
                    "Geräte in Betrieb auf einer Etage oder in einem Raum, optional nur einer Art",
                  ],
                  [
                    "Projektstand",
                    "Status, erledigte Aufgaben, nächster Jour Fixe und offene Aufgaben eines Projekts",
                  ],
                  ["Vertragsfristen", "Kündigungstermine der nächsten 3, 6 oder 12 Monate"],
                  [
                    "Ansprechpartner",
                    "Wer für eine Software, ein Laufwerk oder ein Team zuständig ist: intern mit Rolle, Mail und Telefon (bei Teams auch die Besitzer aus Entra), extern die Kontakte des Partners, die am Eintrag stehen, auch mit den Zeiten, zu denen sie erreichbar sind; sehen kann das nur die IT",
                  ],
                  [
                    "DNS-Zone",
                    "Einträge einer Zone mit dem Stand aus dem DNS-Abgleich, optional nur ein Typ (z. B. TXT) oder Namen mit einem Stichwort; sehen kann das nur, wer für Netz „Lesen“ hat",
                  ],
                  [
                    "Gerätekarte",
                    "Ein Gerät aus den Racks mit Standort, Platz, Stack, Modell, Firmware, Wartung und zuständiger Abteilung; die Verwaltungsadresse steht nur dabei, wenn du für Netz „Lesen“ hast",
                  ],
                  [
                    "Rackansicht",
                    "Ein Rack von vorn oder hinten, umschaltbar im Baustein. Freie Bereiche von mehr als zwei Höheneinheiten sind zu einer Zeile zusammengeschoben, senkrechte Steckdosenleisten stehen am Rand",
                  ],
                  [
                    "Netz",
                    "Freie und vergebene Adressen eines internen Netzes, optional nur ein Zweck (z. B. Verwaltung)",
                  ],
                  [
                    "Softwarekarte",
                    "Eine Software oder ein Paket mit Hersteller, Version, Zuständigen, Vertrag und Kündigungsfrist, vergebenen und freien Lizenzen und den verknüpften Entra-Gruppen; was nicht eingetragen ist, fehlt. Ein Klick auf eine Gruppe öffnet sie in Entra, dafür brauchst du dort eigene Rechte",
                  ],
                ],
              },
              {
                kind: "text",
                text: "Gerätekarte und Rackansicht sehen nur Personen mit „Lesen“ für Racks & Kabel, den Baustein „Netz“ nur mit „Lesen“ für Netz und die Softwarekarte nur mit „Lesen“ für Software. Wer eine Lizenz hat und was sie kostet, steht nicht auf der Karte.",
              },
              {
                kind: "text",
                text: "Beim Einfügen zeigt eine Vorschau unter den Feldern gleich, was der Baustein anzeigen wird; sie passt sich an, während du Bereich, Status oder Stichwort änderst. Beim Bearbeiten sitzen im Kopf jedes Bausteins zwei Symbole: Mit dem ersten stellst du ein, was er zeigt, mit dem zweiten entfernst du ihn.",
              },
              {
                kind: "text",
                text: "Live-Bausteine aktualisieren sich jede Minute. Unten steht, von wann der Stand ist; mit dem Symbol daneben holst du ihn sofort neu. Lange Listen zeigen zuerst nur einige Zeilen, „weitere zeigen“ klappt den Rest auf. Gibt es noch mehr Treffer, steht dort zum Beispiel „15 von 42“; alle findest du über den Link rechts unten. Ist die Verbindung weg, bleibt der letzte Stand mit einem Hinweis stehen.",
              },
              {
                kind: "hint",
                text: "Jede Person sieht in Verweisen und Live-Bausteinen nur, was sie im jeweiligen Bereich sehen darf. Ohne Rechte steht dort „Kein Zugriff“, ohne Titel und Stand.",
              },
              {
                kind: "text",
                text: "Umgekehrt zeigen Tickets, Geräte, Stellen, Arbeitsplätze, Abteilungen, Projekte, Verträge, Software, Laufwerke und Teams in den Zuständigkeiten sowie DNS-Zonen, DNS-Einträge und öffentliche IP-Adressen unter „In der Dokumentation“, welche Seiten auf sie verweisen, auch über die Live-Bausteine „Ansprechpartner“, „DNS-Zone“ und „Softwarekarte“. Dort stehen nur Seiten, die du lesen darfst.",
              },
            ],
          },
          {
            id: "rechte",
            title: "Rechte, Teilen und Sperren",
            blocks: [
              {
                kind: "text",
                text: "Wer eine Seite sehen oder ändern darf, kommt zuerst aus dem Arbeitsbereich: Jede Person darin hat Lesen, Bearbeiten oder Verwalten. Verwalten heißt Bearbeiten und zusätzlich die Personen des Arbeitsbereichs ändern. Personen hinzufügen, entfernen oder ihre Rolle ändern geht nur mit frischer Anmeldung (siehe „Anmelden und abmelden“).",
              },
              {
                kind: "text",
                text: "Unter „Rechte und Teilen“ gibst du einer Seite eigene Rechte. Sie gelten für die Seite und ihre Unterseiten; im Seitenbaum steht dann ein Schloss. Für jede Person wählst du Lesen, Bearbeiten oder Kein Zugriff, und du kannst Personen hinzufügen, die nicht im Arbeitsbereich sind. Sie sehen dann nur diese Seiten. Rechte ändern darf jede Person, die die Seite bearbeiten darf.",
              },
              {
                kind: "terms",
                items: [
                  ["Lesen", "Seite und Versionen ansehen"],
                  ["Bearbeiten", "schreiben, Seiten anlegen, Rechte ändern, sperren und löschen"],
                  ["Kein Zugriff", "die Seite und ihre Unterseiten sind für die Person nicht da"],
                ],
              },
              {
                kind: "text",
                text: "„Sperren“ friert eine Seite ein, zum Beispiel eine freigegebene Anleitung. Niemand kann den Inhalt ändern, bis jemand mit Bearbeiten „Entsperren“ wählt. Oben auf der Seite steht, wer gesperrt hat und wann.",
              },
            ],
          },
          {
            id: "export",
            title: "Als PDF oder Word exportieren",
            blocks: [
              {
                kind: "text",
                text: "Mit „Exportieren“ oben auf der Seite machst du aus einer Anleitung eine Datei, zum Beispiel zum Drucken oder Weitergeben. Das darf jede Person, die die Seite lesen darf.",
              },
              {
                kind: "steps",
                items: [
                  "Wähl PDF oder Word. Word nimmst du, wenn du die Datei weiter bearbeiten willst.",
                  "Wähl den Umfang: nur diese Seite, mit allen Unterseiten oder den ganzen Arbeitsbereich. Dabei sind nur Seiten, die du selbst lesen darfst.",
                  "Füll die Platzhalter aus, wenn die Seite welche hat. Was leer bleibt, wird eine Linie zum Ausfüllen von Hand.",
                  "Schau dir die Vorschau an und klick auf „Herunterladen“.",
                ],
              },
              {
                kind: "text",
                text: "Platzhalter schreibst du in geschweiften Klammern in den Text: {Vorname}, {Nachname}, {Mailadresse}, {Erster Tag} und {Führungskraft}. Was du beim Exportieren einträgst, steht nur in der Datei und wird nicht gespeichert.",
              },
              {
                kind: "text",
                text: "Unter „Bleibt draußen“ steht, was nicht in die Datei kommt. Bitwarden-Einträge sind nie dabei. Von Links in die Werkbank bleibt nur der Text. Live-Bausteine kommen auf Wunsch als Tabelle mit dem heutigen Stand mit, danach ändern sie sich in der Datei nicht mehr.",
              },
              {
                kind: "hint",
                text: "Wer die Datei bekommt, kann alles darin lesen, auch ohne Rechte in der Dokumentation. Die Werkbank hält fest, wer welche Seiten exportiert hat.",
              },
              {
                kind: "text",
                text: "Ist etwas zu groß für eine Datei, sagt dir das Fenster den Grund. Nimm dann weniger Seiten. Bei sehr vielen Bildern hilft auch Word.",
              },
            ],
          },
          {
            id: "versionen",
            title: "Versionen",
            blocks: [
              {
                kind: "text",
                text: "Während du schreibst, legt die Werkbank nach einer Weile Bearbeitung von selbst eine Version an (die Doku-Verwaltung stellt ein, nach wie vielen Minuten). Mit „Aktuellen Stand benennen“ hältst du einen wichtigen Stand fest, zum Beispiel „Freigegeben“. Benannte Versionen bleiben immer erhalten.",
              },
              {
                kind: "steps",
                items: [
                  "Klapp rechts „Seite und Versionen“ auf und klick unter „Versionen“ auf einen Eintrag. Die Seite zeigt diesen Stand nur zum Lesen.",
                  "Mit „Wiederherstellen“ bekommt die Seite diesen Stand zurück. Einen Grund kannst du dazuschreiben.",
                  "„Zur aktuellen Fassung“ bringt dich zurück, ohne etwas zu ändern.",
                ],
              },
              {
                kind: "hint",
                text: "Beim Wiederherstellen geht nichts verloren: Der Stand davor bleibt als eigene Version erhalten.",
              },
            ],
          },
        ],
      },
      {
        title: "Verwaltung",
        roles: [DOKU_ADMIN],
        topics: [
          {
            id: "verwaltung",
            title: "Arbeitsbereiche, Versionen, Papierkorb",
            blocks: [
              {
                kind: "text",
                text: "Die Verwaltung siehst du mit Dokumentation „Verwalten“ im Menü unter „Arbeitsbereiche“. Dort legst du Arbeitsbereiche an, ordnest Personen aus Entra mit Lesen, Bearbeiten oder Verwalten zu und archivierst Arbeitsbereiche, die nicht mehr gebraucht werden. Archivierte Arbeitsbereiche sind nur noch lesbar. Löschen lässt sich ein Arbeitsbereich nur, wenn er keine Seiten mehr hat.",
              },
              {
                kind: "hint",
                text: "Die Doku-Verwaltung sieht Inhalte nur in den Arbeitsbereichen, in denen sie selbst Mitglied ist. In der Verwaltung stehen nur Titel.",
              },
              {
                kind: "list",
                items: [
                  "„Seiten mit eigenen Rechten“ listet alle Seiten mit Schloss und was dort anders ist. „Auf Arbeitsbereich zurücksetzen“ entfernt die eigenen Rechte.",
                  "„Versionen“: nach wie vielen Minuten Bearbeitung eine Version entsteht (5, 10 oder 30) und ob automatische Versionen ein Jahr oder immer bleiben. Nach einem Jahr bleibt je Tag die jüngste; benannte bleiben immer.",
                  "„Papierkorb“: gelöschte Seiten mit Unterseiten. Nach 30 Tagen werden sie endgültig gelöscht; vorher kannst du sie wiederherstellen oder sofort endgültig löschen. Liegt die Seite darüber selbst im Papierkorb, kommt eine wiederhergestellte Seite nach ganz oben und behält ihre bisherigen Rechte als eigene Rechte.",
                  "Arbeitsbereiche, Seiten mit eigenen Rechten und Papierkorb lassen sich durchsuchen und über die Spaltenköpfe sortieren; die Seiten mit eigenen Rechten und den Papierkorb gruppierst du nach Arbeitsbereich.",
                ],
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: "it-budget",
    title: "IT-Budget",
    summary:
      "Konten, Budgetposten, Verträge, Rechnungen und Partner; Plan und Ist je Geschäftsjahr.",
    roles: [BUDGET_READER, BUDGET_EDITOR, BUDGET_MANAGER],
    parts: [
      {
        title: "Überblick",
        topics: [
          {
            id: "begriffe",
            title: "Begriffe",
            blocks: [
              {
                kind: "terms",
                items: [
                  [
                    "Geschäftsjahr",
                    "zwölf Monate ab dem in den Einstellungen festgelegten Monat, angezeigt z. B. als „2026“ oder „2026/27“",
                  ],
                  ["Konto", "Sachkonto mit Nummer, laufende Kosten oder Investition"],
                  [
                    "Budgetposten",
                    "ein Vorhaben unter einem Konto, z. B. eine Software, mit Betrag je Geschäftsjahr und Laufzeit",
                  ],
                  [
                    "Nummer",
                    "jeder Budgetposten hat eine feste Nummer wie BP-2026-012: das Geschäftsjahr, in dem er angelegt wurde, und eine laufende Nummer. Sie ändert sich nie.",
                  ],
                  [
                    "Vertrag",
                    "Vertrag mit einem Partner; kann zu einem oder mehreren Budgetposten gehören",
                  ],
                  [
                    "Partner",
                    "Firma als Vertragspartner, Rechnungssteller oder Partner eines Budgetpostens",
                  ],
                  [
                    "Rechnung",
                    "Kopf mit Rechnungssteller, Nummer und Datum und eine oder mehrere Positionen, jede auf einem Budgetposten",
                  ],
                  [
                    "Plan",
                    "was für einen Budgetposten mit Planart Fixkosten oder geplant zusätzlich vorgesehen ist: bei Fixkosten mit Vertrag aus dessen Zahlungen im Geschäftsjahr, sonst der Betrag am Posten, oder was in der Jahresplanung abweichend geplant ist; ungeplante Posten haben keinen Plan. Der Plan rechnet sich bei jeder Änderung neu.",
                  ],
                  [
                    "Planart",
                    "ordnet jeden Budgetposten ein: Fixkosten (läuft jedes Jahr wieder, z. B. aus einem Vertrag), geplant zusätzlich (im Voraus für das Jahr eingeplant) oder ungeplant (im laufenden Jahr dazugekommen)",
                  ],
                  [
                    "Rahmen",
                    "die Gesamtsumme, die das IT-Budget in einem Geschäftsjahr ausgeben darf; der Budgetverwalter trägt ihn ein",
                  ],
                  ["Ist", "Summe der gebuchten Rechnungspositionen (brutto) im Geschäftsjahr"],
                  [
                    "Hochrechnung",
                    "Ist plus Rechnungen „zu prüfen“ plus Zahlungen laufender Verträge, die bis zum Jahresende noch fällig werden; die Zahlungen eines Vertrags verteilen sich nach seinen Anteilen auf die Konten seiner Posten",
                  ],
                  [
                    "Erwartet",
                    "womit du bis zum Jahresende rechnest: je Posten das Höhere aus Plan und dem Sicheren (gebucht, zu prüfen, fällige Vertragszahlungen), bei abgeschlossenen Posten nur das Sichere",
                  ],
                  [
                    "Puffer",
                    "Rahmen minus Fixkosten und geplant zusätzlich: was für Ungeplantes bleibt",
                  ],
                  ["Spielraum", "Rahmen minus Erwartet"],
                  ["Ausschöpfung", "Ist geteilt durch Plan, in Prozent"],
                  [
                    "Noch frei",
                    "am Budgetposten: Plan minus alle Rechnungen des Jahres, gebuchte und solche „zu prüfen“; reichen sie über den Plan, steht dort „über dem Plan“",
                  ],
                ],
              },
              {
                kind: "text",
                text: "Gezählt wird im Budget immer brutto. Beträge trägst du am Budgetposten, am Vertrag und an der Rechnungsposition wahlweise netto oder brutto ein, dazu den Steuersatz (Vorgabe 19 %, jeder andere lässt sich eintragen); den anderen Wert rechnet die Werkbank und zeigt ihn gleich darunter. Das auf einer Seite gewählte Geschäftsjahr gilt auch auf den anderen Seiten.",
              },
            ],
          },
          {
            id: "uebersicht",
            title: "Übersicht",
            blocks: [
              {
                kind: "text",
                text: "Oben steht, was zu erledigen ist, zum Beispiel zu prüfende Rechnungen, Posten ohne Partner, anstehende Kündigungstermine oder Verträge ohne AVV; ein Klick führt in die passende Liste. Darunter steht „Planung und Ist“: der Rahmen des Geschäftsjahrs, Geplant (Fixkosten und geplant zusätzlich), Erwartet bis Jahresende und der Spielraum (Rahmen minus Erwartet, rot, wenn er negativ ist). Mit Rahmen zeigt ein Balken, wie er sich auf Fixkosten, geplant zusätzlich, ungeplant Erwartetes und den noch freien Puffer verteilt. Die Tabelle nennt je Planart Plan, Ist, Erwartet und die Abweichung; die Zeile „Puffer für Ungeplantes“ zeigt, was der Rahmen nach dem Geplanten übrig lässt, und bei „Ungeplant“ steht, wie viel davon schon verbraucht ist. Ein Klick auf „N Posten“ öffnet die Budgetposten dieser Planart. Darunter stehen die zuletzt ungeplant dazugekommenen Posten. Ist noch kein Rahmen eingetragen, fehlen Balken, Puffer und Spielraum; der Budgetverwalter findet dort „Rahmen eintragen“. „Budget nach Konten“ zeigt je Konto Geplant, Ist, Hochrechnung und Ausschöpfung, getrennt nach laufenden Kosten und Investitionen und mit der höchsten Ausschöpfung oben; Konten ohne Beträge blendest du unter der Tabelle ein. Verträge ohne Budgetposten stehen als eigene Zeile in der Summe. Rechts stehen die Kündigungstermine der nächsten 60 Tage und die zuletzt gebuchten Rechnungen. Ein Konto gilt als „über dem Plan“, wenn seine Hochrechnung über dem Geplanten liegt. Ungeplante Posten zählen dort nicht zum Geplanten, wohl aber zum Ist.",
              },
            ],
            links: [{ to: "/budget", label: "Zur Übersicht" }],
          },
          {
            id: "jahresplanung",
            title: "Jahresplanung",
            blocks: [
              {
                kind: "text",
                text: "In der Jahresplanung bereitest du ein Geschäftsjahr vor, meist das nächste. Oben wählst du das Jahr. Die Werkbank rechnet den Plan jedes Budgetpostens mit Planart Fixkosten oder geplant zusätzlich: Fixkosten mit Vertrag aus den Zahlungen des Vertrags im Geschäftsjahr (bei mehreren Posten nach ihrem Anteil am Vertrag); sonst aus dem Betrag am Posten. Ungeplante Posten stehen nicht in der Planung.",
              },
              {
                kind: "text",
                text: "Oben stehen der Rahmen, die Summe der Fixkosten, geplant zusätzlich und der Puffer für Ungeplantes (Rahmen minus beides, rot, wenn er nicht reicht). Kann ein Posten nicht berechnet werden, zum Beispiel weil der Vertrag keinen Betrag hat, steht er unter „Zu klären“ mit Link zum Ergänzen. Die Tabelle zeigt je Posten, wie gerechnet wird, den Plan des Vorjahrs, den berechneten Betrag und den Plan; du kannst suchen, filtern, sortieren und nach Planart oder Konto gruppieren.",
              },
              {
                kind: "text",
                text: "Ein Klick auf eine Zeile öffnet den Posten rechts; dort siehst du Schritt für Schritt, wie sich der Plan ergibt. Als Budgetverwalter wählst du unten „Abweichend planen“, trägst Betrag und Grund ein und wählst „Übernehmen“. Der abweichende Plan gilt dann auch in Übersicht und Statistik; „Berechnung übernehmen“ nimmt ihn zurück. Die Excel-Datei (oben hinter „…“) enthält ein Blatt je Konto und eines je Posten, mit Vorjahr, Berechnung, Plan und Grund.",
              },
              {
                kind: "text",
                text: "Der Rahmen ist ein fester Betrag; es gibt nichts zu beantragen oder zu bewilligen. Der Plan rechnet sich bei jeder Änderung an Verträgen und Posten neu, festgeschrieben wird nichts. Planst du mehr, als der Rahmen hergibt, steht beim Puffer, um wie viel. Planen lässt sich das laufende und die drei nächsten Geschäftsjahre.",
              },
            ],
            links: [{ to: "/budget/jahresplanung", label: "Zur Jahresplanung" }],
          },
          {
            id: "auswertung",
            title: "Mehrjahresübersicht, Statistik und Excel",
            blocks: [
              {
                kind: "text",
                text: "Die Mehrjahresübersicht zeigt Plan, Ist und Status aller Posten über fünf Geschäftsjahre, als Ausblick ab dem laufenden oder als Rückblick bis zum laufenden. Sie lässt sich als Excel-Datei herunterladen, mit einem Blatt für die Posten und einem für alle Rechnungspositionen.",
              },
              {
                kind: "text",
                text: "Die Statistik hat drei Reiter. Oben wählst du das Jahr, um das es geht, und ein früheres Jahr zum Vergleich (Vorgabe: das Vorjahr). Alle Beträge sind brutto; Ist sind gebuchte Rechnungen nach Rechnungsdatum.",
              },
              {
                kind: "text",
                text: "„Jahr“ beginnt mit „Planung und Ist“ wie in der Übersicht (Rahmen, Geplant, Erwartet, Spielraum und die Tabelle je Planart). Danach kommt der Weg zum Jahresende: Geplant, Gebucht, Noch zu buchen (Rechnungen „zu prüfen“), Verträge bis Jahresende und daraus die Hochrechnung mit der Abweichung zum Plan; dazu die Veränderung zum Vergleichsjahr im selben Zeitraum. Darunter stehen der Verlauf (Ist aufsummiert je Monat mit dem Vergleichsjahr, Plan und Hochrechnung als Linien), die Ausgaben je Monat, die Konten mit Geplant, Ist, Hochrechnung und Ausschöpfung (höchste Ausschöpfung oben, über dem Plan rot, Konten ohne Beträge zum Einblenden) und die größten Rechnungssteller. Tippst du einen Monat an, stehen seine Werte darüber; „Als Tabelle“ zeigt dieselben Zahlen.",
              },
              {
                kind: "text",
                text: "„Jahresvergleich“ zeigt je Konto (oder unter „Nach Art“ für laufende Kosten und Investitionen) eine Säule für jedes gewählte Jahr. Du wählst das oben gewählte Jahr und bis zu vier davor; jedes behält seine Farbe. Im laufenden Jahr vergleicht „Bis heute“ jedes Jahr bis zum selben Tag, „Ganzes Jahr“ nimmt für laufende und künftige Jahre die erwarteten Kosten (gestrichelt). Tippst du ein Konto an, siehst du seine Werte und rechts den Verlauf über fünf Jahre.",
              },
              {
                kind: "text",
                text: "„Nach Tags“ wertet Posten mit gewählten Tags aus: Du suchst die Tags im Feld „Tags“ und wählst sie aus; je Tag gibt es eine Gruppe mit denselben Jahren wie im Jahresvergleich. Müssen alle gewählten Tags am Posten stehen, gibt es eine gemeinsame Gruppe. Darunter stehen die passenden Posten; eine Auswahl lässt sich unter einem Namen speichern. Gespeicherte Statistiken stehen oben als Liste: ein Klick öffnet sie, das Papierkorb-Symbol löscht sie nach einer Rückfrage. Für einen Ausblick wählst du oben ein künftiges Jahr.",
              },
            ],
            links: [
              { to: "/budget/planung", label: "Zur Mehrjahresübersicht" },
              { to: "/budget/statistik", label: "Zur Statistik" },
            ],
          },
          {
            id: "nur-lesen",
            title: "Nur lesen",
            roles: [BUDGET_READER],
            blocks: [
              {
                kind: "text",
                text: "Mit IT-Budget „Lesen“ siehst du alle Seiten des Budgets, kannst Belege herunterladen und Excel exportieren, aber nichts ändern. Die Seiten weisen darauf hin.",
              },
            ],
          },
        ],
      },
      {
        title: "Ausgaben",
        topics: [
          {
            id: "posten",
            title: "Budgetposten",
            blocks: [
              {
                kind: "text",
                text: "Je Geschäftsjahr hat ein Posten einen Status: „offen“, „Rechnung liegt vor“ oder „abgeschlossen“. Abgeschlossen ist er, sobald du ihn mit „Abschließen“ abhakst (gilt für das oben gewählte Geschäftsjahr) oder eine gebuchte Rechnungsposition mit „schließt den Posten ab“ auf ihm liegt. „Wieder öffnen“ nimmt das Abhaken zurück; schließt eine Rechnung den Posten ab, entfernst du dafür den Haken an der Rechnungsposition. Die Tabelle zeigt je Posten Nummer, Konto, Partner, Geplant, Ist, Status und Vorjahr. Unter dem Namen steht die Planart des Postens. Neben der Suche wählst du unter „Gruppieren“ nach Konto, Planart, Partner, Status, IT-Projekt, Monat des Anlegens oder ohne Gruppen und unter „Sortieren“ nach Nummer, Name, Angelegt, Konto, Partner, Geplant oder Ist. Am PC sortiert auch ein Klick auf eine Spaltenüberschrift, ein zweiter dreht die Richtung. Ein Klick auf einen Gruppenkopf klappt die Gruppe zu oder auf. Deine Wahl steht in der Adresse und bleibt an deinem Konto gemerkt; „Filter aufheben“ stellt die Vorgabe wieder her. Der Status hängt nur daran, ob eine Rechnung angelegt ist, nicht an einem PDF. Gibt es zu einer Rechnung ein PDF, steht in der Zeile ein rotes Symbol, das es direkt öffnet. Mit den Kästchen oder „Angezeigte wählen“ markierst du mehrere Posten; in der Leiste darunter erfasst du je Posten eine eigene Rechnung („Rechnungen erfassen“) oder eine gemeinsame Rechnung („Sammelrechnung“, nur bei demselben Partner), änderst für alle Konto, Partner, IT-Projekt, Planart, Tags oder aktiv/stillgelegt, schließt sie für das gezeigte Geschäftsjahr ab, exportierst sie als Excel oder löschst sie. Vorher zeigt ein Fenster, was passiert und was nicht geht, etwa Posten mit Rechnung beim Löschen; die übrigen werden trotzdem bearbeitet. „Excel-Export“ über der Liste lädt alle Treffer. Ein Klick auf einen Posten öffnet ihn als Blatt von rechts. Oben steht groß, was noch frei ist, darunter ein Balken mit Gebucht und Zu prüfen, dann die Rechnungen und die Angaben. Mit „Vorige“ und „Nächste“ oder den Pfeiltasten blätterst du durch die Liste. Unten stehen immer sichtbar „Rechnung erfassen“, „Abschließen“, „Bearbeiten“ und „Löschen“; ist schon eine Rechnung da, findest du „Rechnung erfassen“ bei den Rechnungen. Ältere Posten ohne Partner tragen den Hinweis „Partner fehlt“; beim nächsten Bearbeiten wählst du ihn. Suche (auch nach Nummer und Partner), Status und unter „Weitere Filter“ Planart, Tag und IT-Projekt helfen beim Finden.",
              },
              {
                kind: "steps",
                items: [
                  "Wähle „Posten hinzufügen“. Es öffnet sich ein Fenster über der Liste.",
                  "Abschnitt 1: Trag Bezeichnung, Konto und Partner (die Firma) ein; alle drei sind Pflicht.",
                  "Abschnitt 2: Wähle „Netto“ oder „Brutto“, trag den Betrag und den Steuersatz ein und wähle die Laufzeit: einmalig in einem Geschäftsjahr, mehrere Jahre bis zu einem Geschäftsjahr oder bis auf Weiteres. Darunter stehen der andere Wert und der Plan in Worten.",
                  "Abschnitt 3 (freiwillig): Planart, Vertrag, IT-Projekt, Tags und Notiz. Zur Planart: Die Werkbank schlägt sie vor (mit Vertrag oder über mehrere Jahre „Fixkosten“, einmalig in einem künftigen Jahr „geplant zusätzlich“, einmalig im laufenden Jahr „ungeplant“). Wählst du selbst eine, bleibt sie so. Tags legt der Budgetverwalter unter Einstellungen › Tags an.",
                  "Wähle „Posten anlegen“. Die Nummer bekommt der Posten beim Speichern. Willst du gleich weitere eintragen, wähle „Anlegen und nächsten eintragen“; das Fenster bleibt dann offen. Schließt du es mit Eingaben, fragt die Werkbank vorher nach.",
                ],
              },
              {
                kind: "text",
                text: "Die Planart zeigt, ob ein Posten zu den festen Kosten gehört, zusätzlich eingeplant war oder ungeplant dazukam. Beim Bearbeiten bleibt sie, wie sie ist, auch wenn du die Laufzeit änderst. Läuft ein Posten über sein erstes Geschäftsjahr hinaus, zählt er ab dem zweiten Jahr zu den Fixkosten; Liste und Filter zeigen die Planart im gewählten Jahr. Bei der Einführung wurden bestehende Posten mit Vertrag oder über mehrere Jahre zu Fixkosten, alle anderen zu „geplant zusätzlich“. Was davon ungeplant war, stellst du über die Auswahl und „Bearbeiten“ › Planart für mehrere Posten auf einmal um.",
              },
              {
                kind: "text",
                text: "Nicht mehr gebrauchte Posten legst du still. Löschen geht nur, solange kein Vertrag zugeordnet ist und keine Rechnungsposition auf dem Posten liegt.",
              },
              {
                kind: "text",
                text: "Gehört ein Posten zu einem IT-Projekt, wähle das Projekt im Feld „IT-Projekt“. Seine erwarteten Kosten und Rechnungen zählen dann im Projekt unter Budget mit. Ein Posten gehört höchstens zu einem Projekt; abgeschlossene Projekte stehen nicht mehr zur Wahl. Über den Filter „IT-Projekt“ siehst du alle Posten eines Projekts.",
              },
            ],
            links: [{ to: "/budget/posten", label: "Zu den Budgetposten" }],
          },
          {
            id: "rechnungen",
            title: "Rechnungen erfassen",
            roles: [BUDGET_EDITOR, BUDGET_MANAGER],
            blocks: [
              {
                kind: "steps",
                items: [
                  "Wähle auf der Seite „Rechnungen“ „Rechnung erfassen“. Es öffnet sich ein Fenster über der Liste.",
                  "Hast du den Beleg als PDF (höchstens 15 MB), wähle ihn gleich aus. Er steht dann als Vorschau neben den Feldern, du kannst blättern und vergrößern. Am Handy klappst du die „Vorschau“ auf. Den Beleg kannst du auch später an der Rechnung anhängen.",
                  "Wähle zuerst den Rechnungssteller. Seine Budgetposten stehen danach oben in der Auswahl. Fehlt die Firma, tipp ihren Namen ein und wähl darunter „als Rechnungssteller anlegen“. Das Fenster bleibt offen, Kundennummer und Notiz ergänzt du später am Partner.",
                  "Trage die interne Rechnungsnummer von der Buchhaltung ein; sie ist Pflicht. Schon beim Tippen siehst du, ob sie richtig aufgebaut und noch frei ist. Bei einem Tippfehler bietet dir die Werkbank die passende Schreibweise zum Übernehmen an.",
                  "Trage die externe Rechnungsnummer vom Beleg ein, wenn es eine gibt, und das Rechnungsdatum. Das Datum bestimmt das Geschäftsjahr. Dieselbe externe Nummer geht beim selben Rechnungssteller nur einmal. Ohne externe Nummer warnt dich die Maske, wenn es schon eine Rechnung mit demselben Rechnungssteller, Datum und Betrag gibt.",
                  "Lege für jeden Budgetposten eine Position an: Wähle den Budgetposten aus der Liste, dann „Netto“ oder „Brutto“, und trag Betrag und Steuersatz ein. Den anderen Wert rechnet die Werkbank. Weicht das Brutto auf der Rechnung um ein paar Cent ab, trag bei „Netto“ unter „Weitere Angaben“ zusätzlich das Brutto laut Rechnung ein. Dort stehen auch Bezeichnung, „Gehört zu einem Projekt“ und „Kommt jährlich wieder“.",
                  "Prüfe das Kennzeichen „schließt den Posten ab“; bei Posten mit Vertrag ist es anfangs aus.",
                  "Optional: Trag den Rechnungsbetrag laut Beleg ein; er muss zur Summe passen. Die Summe siehst du unten neben den Knöpfen.",
                  "Tippe auf „Rechnung erfassen“.",
                ],
              },
              {
                kind: "text",
                text: "Erfasst eine Person mit IT-Budget „Bearbeiten“, steht die Rechnung auf „zu prüfen“. Erst gebuchte Rechnungen zählen zum Ist.",
              },
              {
                kind: "text",
                text: "Schneller geht es vom Budgetposten aus: Öffne den Posten und tippe auf „Rechnung erfassen“. Das Fenster öffnet sich über der Liste und ist schon ausgefüllt: der Partner des Postens als Rechnungssteller, der Posten als Position, als Betrag der noch offene Rest im Geschäftsjahr (erwartet minus schon erfasste Rechnungen, auch die noch zu prüfenden) und der Name des Postens als Bezeichnung. Die Rechnungsnummern und das Datum trägst du selbst ein, die Beträge gleichst du mit dem Beleg ab. Liegt das Rechnungsdatum in einem anderen Geschäftsjahr, weist die Maske darauf hin.",
              },
              {
                kind: "text",
                text: "Für eine Sammelrechnung wählst du in der Liste der Budgetposten mehrere Posten desselben Partners aus und tippst in der Leiste auf „Sammelrechnung“. Jeder Posten wird eine Position mit seinem offenen Rest. Haben die Posten verschiedene Partner, geht das nicht; nimm dann „Rechnungen erfassen“. Eine Rechnung hat höchstens 50 Positionen.",
              },
              {
                kind: "text",
                text: "Hast du mehrere Belege liegen, die jeweils zu einem Budgetposten gehören, wählst du diese Posten aus und tippst auf „Rechnungen erfassen“. Für jeden Posten entsteht eine eigene Rechnung. Rechnungssteller ist der Partner des Postens, der Steuersatz kommt aus dem Posten, und der offene Betrag ist schon eingetragen. Du trägst je Beleg die interne Rechnungsnummer, wenn vorhanden die externe, das Datum und, wenn er abweicht, den Betrag ein. „Für alle übernehmen“ setzt dasselbe Datum in jede Zeile. Vor dem Speichern zeigt ein Fenster, wie viele Rechnungen erfasst werden und welche nicht, zum Beispiel weil es eine der Nummern schon gibt. Diese Zeilen bleiben mit dem Grund stehen, die übrigen werden erfasst. Den Beleg als PDF hängst du danach an der Rechnung an. Auf einmal gehen höchstens 50 Belege.",
              },
            ],
            links: [{ to: "/budget/rechnungen", label: "Zu den Rechnungen" }],
          },
          {
            id: "buchen",
            title: "Rechnungen prüfen und buchen",
            roles: [BUDGET_MANAGER],
            blocks: [
              {
                kind: "text",
                text: "Offene Rechnungen stehen auf deiner Startseite und in der Glocke, auf der Seite „Rechnungen“ unter dem Filter „Zu prüfen“. Ein Klick auf eine Rechnung öffnet sie als Blatt von rechts: am PC links der Beleg, rechts Betrag und Budgetposten, am Handy der Beleg darunter. Bei jedem Budgetposten steht, was danach noch frei ist oder wie weit er über dem Plan liegt. Stimmt alles, wähle „Buchen und weiter“: Nach der Rückfrage ist die Rechnung gebucht, und die nächste zu prüfende steht schon da. Bei der letzten heißt der Knopf „Buchen“. Rechnungen, die du selbst erfasst, sind sofort gebucht. Fehlt einer älteren Rechnung die interne Nummer, trägst du sie erst unter „Bearbeiten“ ein, vorher lässt sie sich nicht buchen. Der Filter „Ohne interne Nummer“ zeigt diese Rechnungen. Gebuchte Rechnungen ändern und löschen nur Personen mit IT-Budget „Verwalten“.",
              },
              {
                kind: "text",
                text: "Neben der Suche wählst du unter „Sortieren“ nach Rechnungsdatum, Eingetragen (wann die Rechnung in der Werkbank erfasst wurde), Betrag, Rechnungssteller oder interner Nummer und unter „Gruppieren“ nach Eingang (diese Woche, letzte Woche, früher), Monat des Rechnungsdatums, Rechnungssteller, Konto, Status oder ohne Gruppen. Die Spalte „Eingetragen“ zeigt Zeitpunkt und wer erfasst hat. Gruppenköpfe zeigen Zahl, Summe und wie viele noch zu prüfen sind; ein Klick klappt sie zu oder auf. Deine Wahl steht in der Adresse und bleibt an deinem Konto gemerkt.",
              },
              {
                kind: "text",
                text: "Mehrere auf einmal: Hake Rechnungen an oder wähle „Angezeigte wählen“, zum Beispiel nach dem Filter „Zu prüfen“. Unten erscheint eine Leiste mit „Buchen“, „Auswahl exportieren“ und „Löschen“. Vorher zeigt ein Fenster, was passiert; schon gebuchte bleiben, wie sie sind. Die Personen mit IT-Budget „Bearbeiten“ sehen „Buchen“ nicht und können nur Rechnungen löschen, die noch zu prüfen sind. „Excel-Export“ über der Liste lädt alle Rechnungen des Geschäftsjahrs oder die Treffer deines Filters, mit einem Blatt für die Rechnungen und einem für die Positionen.",
              },
            ],
          },
          {
            id: "verknuepft",
            title: "Links und Verknüpfungen",
            blocks: [
              {
                kind: "text",
                text: "Jeder Budgetposten, jede Rechnung und jeder Vertrag hat eine eigene Adresse. „Link kopieren“ oben in der Ansicht kopiert sie; den Link kannst du jemandem schicken. Wer ihn öffnet, landet direkt in dieser Ansicht und im passenden Geschäftsjahr, braucht aber eine Rolle im IT-Budget.",
              },
              {
                kind: "list",
                items: [
                  "Budgetposten: „Rechnungen“ führt zu den Rechnungen auf dem Posten, „Angaben“ zum Vertrag und zum IT-Projekt.",
                  "Rechnung: Der Name des Budgetpostens führt zum Posten, „Angaben“ zum Vertrag.",
                  "Vertrag: „Verknüpft“ führt zu den zugeordneten Budgetposten und deren Rechnungen.",
                  "Am Vertrag kopiert das Link-Symbol neben einem Eintrag dessen Link. Das rote Symbol öffnet überall das PDF der Rechnung.",
                ],
              },
            ],
          },
          {
            id: "vertraege",
            title: "Verträge",
            blocks: [
              {
                kind: "text",
                text: "Ein Vertrag hat Partner, Turnus, Betrag je Zahlung (netto oder brutto mit Steuersatz), Beginn, Laufzeit, Verlängerung, Kündigungsfrist und den Stand des Auftragsverarbeitungsvertrags (AVV). „Vertrag anlegen“ und „Bearbeiten“ öffnen ein Fenster über der Liste. Dort wählst du den Turnus; das Betragsfeld heißt dann passend, zum Beispiel „Monatsbetrag“ oder „Jahresbetrag“, und darunter steht das Soll in Worten. Verlängerung und Kündigungsfrist erscheinen, sobald ein Ende der Laufzeit eingetragen ist. Die Zuordnung zu Budgetposten pflegst du am Vertrag oder am Posten. In der Maske stehen die schon zugeordneten Posten und die freien Posten des Vertragspartners zur Wahl; alle anderen findest du über „Budgetposten suchen“. Es stehen höchstens 20 auf einmal da; passen mehr, grenzt du die Suche ein. Posten, die schon zu einem anderen Vertrag gehören, stehen nicht zur Wahl; ein Hinweis nennt, wie viele es sind. Hat ein Vertrag zwei oder mehr Posten, legst du unter „Aufteilung der Kosten“ fest, wie sich seine Kosten verteilen: „Nach den Beträgen der Posten“ (im Verhältnis ihrer erwarteten Kosten, die Prozente stehen daneben) oder „Eigene Anteile“ in Prozent, die zusammen 100 % ergeben müssen. Die Aufteilung zählt in der Hochrechnung je Konto, und zwar je Geschäftsjahr nur für die Posten, die darin laufen; so zeigt sie auch die Vertragsansicht. Kommt ein Posten nicht über die Vertragsmaske dazu oder geht er weg, etwa über „Monatsposten anlegen“ oder am Posten selbst, gilt wieder die Aufteilung nach den Beträgen. Über der Tabelle stehen die Filter Laufend, Kündigung bald, Gekündigt, AVV fehlt und Alle, daneben Soll und Ist aller laufenden Verträge. Ein Klick öffnet den Vertrag rechts: oben Kosten, Partner und Notiz, darunter die Laufzeit als Linie mit dem letzten Tag zum Kündigen. Mit „Vorige“ und „Nächste“ blätterst du durch die Liste.",
              },
              {
                kind: "list",
                items: [
                  "Der Kündigungstermin ergibt sich aus Laufzeitende minus Kündigungsfrist. Ist er verstrichen, gilt der Termin der nächsten Laufzeit.",
                  "Ab 60 Tagen vor dem Termin steht der Vertrag als Aufgabe auf der Startseite; die Glocke erinnert 60, 30 und 7 Tage vorher.",
                  "Kosten kommen nur über Rechnungen ins Budget. Am Vertrag siehst du je Geschäftsjahr (Auswahl oben) das Soll und das Ist.",
                  "Soll: die Zahlungen, die im Geschäftsjahr fällig werden. Bei einem jährlichen Vertrag ist das der Jahresbetrag. Bei einem monatlichen Vertrag trägst du den Monatsbetrag ein; die Liste zeigt dazu die Summe eines vollen Jahres.",
                  "Ist: die gebuchten Rechnungen der zugeordneten Budgetposten im Geschäftsjahr, wie überall im IT-Budget. Daneben steht, wie viele der Posten schon abgeschlossen sind. Bei monatlichen Verträgen legst du je Monat einen Posten an.",
                  "Monatsposten: Bei einem laufenden monatlichen Vertrag wählst du in der Ansicht das Konto und „Monatsposten anlegen“. Für das gewählte Geschäftsjahr entsteht je fälliger Zahlung ein Posten mit Partner und Monatsbetrag, z. B. „Mobilfunk Oktober 2026“, und wird dem Vertrag zugeordnet. Gibt es einen Monat schon, wird er übersprungen. In der Liste der Budgetposten blendest du Monatsposten unter „Weitere Filter“ › „Monatsposten“ aus.",
                  "Gekündigt: Das Soll zählt nur die Zahlungen bis zum Kündigungstag, im folgenden Geschäftsjahr nichts mehr.",
                ],
              },
              {
                kind: "text",
                text: "Mehrere Verträge auf einmal: Hake sie an oder wähle „Angezeigte wählen“. Mit „Bearbeiten“ setzt du für alle denselben Vertragspartner, Rechnungssteller oder AVV-Stand; „Löschen“ entfernt die Verträge, ihre Budgetposten bleiben. Wechselt der Vertragspartner, entfällt ein eigener Ansprechpartner des Vertrags. „Excel-Export“ über der Liste lädt alle Treffer mit Soll und Ist im gewählten Geschäftsjahr. Neben der Suche sortierst du nach Kündigung, Vertrag, Partner, Kosten, Soll, Ist oder AVV und gruppierst nach Vertragspartner, Zahlweise oder AVV; der Gruppenkopf nennt die Zahl und das Soll. Am PC sortiert auch ein Klick auf die Spaltenüberschrift. Bei mehr als 200 Verträgen zeigt „Weitere anzeigen“ den Rest.",
              },
            ],
            links: [{ to: "/budget/vertraege", label: "Zu den Verträgen" }],
          },
        ],
      },
      {
        title: "Stammdaten",
        topics: [
          {
            id: "partner",
            title: "Partner",
            blocks: [
              {
                kind: "text",
                text: "Partner sind Firmen, keine Personen. Ein Klick auf eine Zeile öffnet die Firma mit Verträgen, Budgetposten und Rechnungen aus allen Jahren; oben stehen die laufenden Kosten im Jahr, Rolle, Kundennummer und Notiz. „Partner anlegen“ öffnet ein Fenster; in der Firma änderst du sie ebenso unter „Bearbeiten“ und legst nicht mehr gebrauchte Partner still. „Partner löschen“ steht hinter „…“ und geht nur, solange die Firma keine Verträge, Budgetposten, Rechnungen oder Projekte hat.",
              },
              {
                kind: "text",
                text: "Mehrere Partner auf einmal: Hake sie an oder wähle „Angezeigte wählen“. Mit „Bearbeiten“ legst du sie still oder aktivierst sie, oder du setzt „Vertragspartner“ bzw. „Rechnungssteller“. Ein Partner bleibt immer mindestens eines von beiden. „Löschen“ geht nur bei Partnern ohne Verträge, Rechnungen und Budgetposten; die anderen stehen in der Vorschau unter „geht nicht“. „Excel-Export“ lädt alle Partner mit der Zahl ihrer Verträge, Rechnungen und Budgetposten, bei gesetzter Suche oder Filter nur die Treffer. Über der Liste suchst du nach Name, Kundennummer oder Ansprechpartner, wählst den Stand (aktiv, stillgelegt, alle) und sortierst oder gruppierst nach Rolle oder Stand.",
              },
              {
                kind: "text",
                text: "Unter „Ansprechpartner“ trägst du ein, wen du bei der Firma wofür erreichst: eine Person oder ein Team (zum Beispiel den Support) mit Funktion, Zuständigkeit, E-Mail, Telefon, Mobil, Zeiten unter „Erreichbar“ (zum Beispiel „Mo bis Fr 8 bis 17 Uhr“), Web und Notiz. E-Mail und Telefon kannst du direkt anklicken. Einer ist der Hauptkontakt; er steht in der Partnerliste und bei allen Verträgen, denen du keinen eigenen Ansprechpartner zuordnest. Ist jemand ausgeschieden, markierst du ihn als „früher“; er bleibt eingeklappt stehen. „Löschen“ entfernt die Angaben endgültig. Die Suche oben findet Ansprechpartner nach Name, E-Mail und Funktion. Steht ein Kündigungstermin an, nennt die Erinnerung in der Glocke den Ansprechpartner des Vertrags (sonst den Hauptkontakt) mit E-Mail oder Telefon, und beim Vertrag steht ein Hinweis, an wen du dich wendest.",
              },
              {
                kind: "hint",
                text: "Ansprechpartner sehen nur Personen mit IT-Budget „Bearbeiten“ oder „Verwalten“, nicht mit „Lesen“.",
              },
              {
                kind: "hint",
                text: "Doppelte Partner legt eine Person mit IT-Budget „Verwalten“ zusammen: Verträge und Rechnungen wandern zum Ziel, der andere Partner wird gelöscht. Das lässt sich nicht rückgängig machen.",
              },
            ],
            links: [{ to: "/budget/partner", label: "Zu den Partnern" }],
          },
          {
            id: "konten",
            title: "Konten",
            blocks: [
              {
                kind: "text",
                text: "Konten haben eine eindeutige Nummer, eine Bezeichnung und eine Art: laufende Kosten oder Investition. Konten werden nicht gelöscht, sondern stillgelegt. Die Liste zeigt je Konto für das oben gewählte Geschäftsjahr Geplant, Ist, Hochrechnung und Ausschöpfung. Du suchst nach Nummer, Bezeichnung oder Notiz, filterst nach Stand, sortierst und gruppierst nach Art. Ein Klick auf ein Konto öffnet es rechts mit Plan, Ist und Hochrechnung als Balken, „Budgetposten zeigen“ und „Bearbeiten“. „Konto anlegen“ öffnet ein Fenster; mit „Anlegen und nächstes eintragen“ trägst du mehrere nacheinander ein.",
              },
            ],
            links: [{ to: "/budget/konten", label: "Zu den Konten" }],
          },
        ],
      },
      {
        title: "Verwaltung",
        topics: [
          {
            id: "import",
            title: "Import aus Excel",
            roles: [BUDGET_MANAGER],
            blocks: [
              {
                kind: "text",
                text: "Unter „Import“ übernimmst du die bisherigen Budgetdateien aus Excel. Jede Datei wird ein Vorgang, und jede Zeile prüfst du einzeln. Du kannst einen Vorgang jederzeit unterbrechen; offene Vorgänge stehen als Aufgabe auf deiner Startseite.",
              },
              {
                kind: "steps",
                items: [
                  "Wähle die Excel-Datei aus. Gelesen wird das erste Blatt; die Datei selbst wird nicht gespeichert.",
                  "Prüfe, was erkannt wurde: Geschäftsjahr und die Konten (die Beträge in der Datei sind brutto). Für neue Konten wählst du, ob es laufende Kosten oder eine Investition sind.",
                  "Wähle „Vorgang anlegen und Zeilen abarbeiten“. Fehlende Konten werden angelegt. Budgetposten entstehen erst beim Übernehmen der Zeilen; das Budget je Konto aus der Datei wird nicht übernommen.",
                  "Die Zeilen stehen als Liste mit Rechnungssteller, Bezeichnung, Betrag, Datum und Status. „Offene Zeilen prüfen“ oder ein Klick auf eine Zeile öffnet sie als Blatt von rechts; mit ↑↓ blätterst du, Esc schließt es. Prüfe dort den Partner (vorhandener, ähnlicher oder neuer), Bezeichnung, Konto und Betrag. Rechnungsnummer und Datum aus der Datei stehen nur zur Information dabei.",
                  "Wähle „Übernehmen und weiter“ oder „Überspringen“; das Blatt springt danach zur nächsten offenen Zeile. Jede übernommene Zeile wird ein eigener Budgetposten mit dem gewählten Partner (Name aus der Bezeichnung, der Betrag als erwartete Kosten). Eine Rechnung legt der Import nicht an; Rechnungsnummer und Datum aus der Datei stehen in der Notiz des Postens. Gibt es den Namen im Konto schon, bekommt der neue Posten eine Nummer, z. B. „Mobilfunk (2)“. Übersprungene Zeilen kannst du mit „Zurück auf offen“ wieder öffnen.",
                  "Brauchst du eine Zeile nicht, lösche sie mit „Löschen“ (offen oder übersprungen). Willst du den Rest der Datei nicht mehr übernehmen, wähle oben „Import abbrechen“: Alle offenen und übersprungenen Zeilen werden gelöscht, die übernommenen und ihre Budgetposten bleiben, und der Vorgang steht als „abgebrochen“ in der Liste.",
                ],
              },
              {
                kind: "list",
                items: [
                  "Was du bei einer Firma als Partner wählst, schlägt die Werkbank für alle weiteren Zeilen dieser Firma vor.",
                  "Hinweise an einer Zeile zeigen zum Beispiel ein Datum außerhalb des Geschäftsjahrs, eine fehlende Firma oder ein fehlendes Konto. Der Filter „Mit Hinweis“ zeigt nur diese Zeilen.",
                  "Zeilen mit „Jährlich“ stehen nach dem Übernehmen unter „Vorschläge für die Planung“. Wählst du sie aus, läuft ihr Budgetposten im folgenden Geschäftsjahr weiter, bis auf Weiteres oder nur für dieses Jahr, mit den eingetragenen Kosten je Jahr.",
                  "Die Spalten Kostenstelle und Projekte werden nicht übernommen.",
                ],
              },
              {
                kind: "hint",
                text: "Einen Vorgang zu löschen entfernt nur den Vorgang. Neue Konten, Partner und Budgetposten bleiben.",
              },
            ],
            links: [{ to: "/budget/import", label: "Zum Import" }],
          },
          {
            id: "einstellungen",
            title: "Einstellungen des Budgets",
            roles: [BUDGET_MANAGER],
            blocks: [
              {
                kind: "text",
                text: "Unter „Einstellungen“ legst du den Beginn des Geschäftsjahrs, seine Bezeichnung in der Oberfläche und die Kostenstelle fest, trägst den Rahmen je Geschäftsjahr ein und pflegst die Liste der Tags. Unter „Interne Rechnungsnummer“ legst du fest, wie die Nummern der Buchhaltung aufgebaut sind: Vorsatz, Trennzeichen, Jahr und Zahl der Stellen. Das Beispiel zeigt gleich, wie eine Nummer aussieht und wie viele vorhandene passen. Ältere Nummern bleiben gültig. Ohne Schema prüft die Werkbank nur, dass eine Nummer da ist und nicht doppelt vorkommt. Den Rahmen, also den festen Betrag für ein Jahr, trägst du unter „Rahmen je Geschäftsjahr“ einmal mit „Eintragen“ ein. Er gilt weiter, bis du für ein späteres Jahr einen anderen einträgst; dort steht dann „wie …“ mit dem Jahr, aus dem er kommt. Ändern kannst du ihn jederzeit, das kommt selten vor: Danach steht dabei, wann und von wem er geändert wurde und welcher Betrag vorher galt. Ein umbenannter Tag ändert sich an allen Posten und Statistiken; ein gelöschter verschwindet dort.",
              },
            ],
            links: [{ to: "/budget/einstellungen", label: "Zu den Einstellungen" }],
          },
        ],
      },
    ],
  },
  {
    id: "it-projekte",
    title: "IT-Projekte",
    summary:
      "Projekte mit Budget, Zeitplan, Ansprechpartnern, Links, Jour-Fixe-Protokollen, Aufgaben und Nachweisen.",
    roles: [PROJECTS_READER, PROJECTS_EDITOR],
    parts: [
      {
        title: null,
        topics: [
          {
            id: "ueberblick",
            title: "Projekte im Überblick",
            blocks: [
              {
                kind: "text",
                text: "Im Menü stehen unter IT-Projekte die „Übersicht“ und darunter deine Projekte: laufende, geplante und pausierte unter „Laufend“, abgeschlossene zugeklappt unter „Abgeschlossen“. Du siehst nur Projekte, in denen du Mitglied bist oder die für alle mit Recht auf IT-Projekte offen sind. Jedes Projekt kannst du mit dem Stern anheften.",
              },
              {
                kind: "text",
                text: "In der „Übersicht“ stehen deine IT-Projekte mit Status, veranschlagtem Budget, geplanten und tatsächlichen Kosten, offenen Punkten und dem letzten Jour Fixe. Vorgabe ist die Ansicht „Laufend und geplant“; abgeschlossene Projekte findest du unter „Abgeschlossen“ oder „Alle“. Mit „Sortieren“ oder einem Klick auf einen Spaltenkopf ordnest du die Liste zum Beispiel nach offenen Punkten oder Kosten, „Gruppieren“ fasst die Projekte nach Status zusammen.",
              },
              {
                kind: "text",
                text: "Ein Projekt hat die Reiter Übersicht, Budget, Zeitplan, Jour Fixe, Aufgaben, Nachweise und Einstellungen. Welche davon du siehst, hängt davon ab, welche Module im Projekt eingeschaltet sind und welche Rechte du darin hast. Die Übersicht zeigt das Budget, die Ansprechpartner, die offenen Punkte, die wichtigen Links und den letzten Jour Fixe. Neben dem Status steht deine Rolle im Projekt.",
              },
            ],
            links: [{ to: "/projekte", label: "Zu den Projekten" }],
          },
          {
            id: "budget",
            title: "Budget eines Projekts",
            blocks: [
              {
                kind: "terms",
                items: [
                  [
                    "Veranschlagt",
                    "der Rahmen, den du in den Einstellungen des Projekts einträgst",
                  ],
                  [
                    "Geplant",
                    "erwartete Kosten der zugeordneten Budgetposten, für die noch keine gebuchte Rechnung da ist; Rechnungen „zu prüfen“ zählen noch als geplant",
                  ],
                  ["Ist", "die gebuchten Rechnungen auf diesen Budgetposten"],
                  ["Verbleibend", "veranschlagt minus geplant minus Ist"],
                ],
              },
              {
                kind: "text",
                text: "Die Kosten kommen aus dem IT-Budget: Dort wählst du beim Budgetposten das Projekt aus. Läuft ein Posten über mehrere Geschäftsjahre, zählt jedes Jahr der Laufzeit mit, bei „bis auf Weiteres“ bis zum laufenden Geschäftsjahr. Der Reiter Budget listet die Posten und die Summen je Geschäftsjahr. Alle Beträge sind brutto.",
              },
              {
                kind: "hint",
                text: "Liegen geplant und Ist zusammen über dem veranschlagten Budget, weist der Reiter Budget darauf hin.",
              },
            ],
          },
          {
            id: "zeitplan",
            title: "Zeitplan",
            blocks: [
              {
                kind: "text",
                text: "Der Zeitplan zeigt das Projekt auf einer Zeitachse: Phasen fassen Vorgänge zusammen, Vorgänge haben Beginn und Ende, Meilensteine einen Tag. Oben stehen der Fortschritt, der nächste Meilenstein, wie viele Einträge überfällig sind und das voraussichtliche Ende. Mit „Wochen“, „Monate“ und „Quartale“ änderst du den Maßstab, „Heute“ springt zum heutigen Tag. Jour-Fixe-Termine, Abhängigkeiten und den ursprünglichen Plan kannst du ein- und ausblenden. Am Handy steht der Zeitplan als Liste.",
              },
              {
                kind: "terms",
                items: [
                  ["Fortschritt", "Mittel der Vorgänge in Prozent, längere Vorgänge zählen mehr"],
                  [
                    "Überfällig",
                    "ein Vorgang oder Meilenstein, der noch offen ist, obwohl sein Ende vorbei ist",
                  ],
                  [
                    "Beginnt nach",
                    "ein Vorgang soll erst nach einem anderen beginnen; beginnt er früher, warnt die Werkbank, verschiebt aber nichts von selbst",
                  ],
                  [
                    "Ursprünglicher Plan",
                    "Beginn und Ende aller Einträge zu einem Zeitpunkt; danach siehst du, um wie viele Tage sich etwas verschoben hat",
                  ],
                ],
              },
            ],
          },
          {
            id: "zeitplan-bearbeiten",
            title: "Zeitplan bearbeiten und exportieren",
            roles: [PROJECTS_EDITOR],
            blocks: [
              {
                kind: "steps",
                items: [
                  "Wähle „Eintrag hinzufügen“ und dann Vorgang, Meilenstein oder Phase.",
                  "Trag Titel, Beginn und Ende ein, bei einem Meilenstein das Datum.",
                  "Wähle auf Wunsch die Phase, den Fortschritt, wer zuständig ist und nach welchem Eintrag er beginnt.",
                  "Speichere mit „Eintragen“, oder wähle „Eintragen und nächsten erfassen“, wenn gleich noch einer kommt. Zum Ändern klickst du auf den Eintrag in der Zeitachse, er öffnet sich in einem Fenster.",
                ],
              },
              {
                kind: "text",
                text: "Mit „Auch unter ‚Aufgaben‘ führen“ steht ein Vorgang oder Meilenstein zusätzlich in der Aufgabenliste, mit dem Ende als Datum. Hakst du die Aufgabe ab, zählt der Vorgang als erledigt. Beginnt ein Eintrag vor dem Ende des Eintrags, nach dem er beginnen soll, bietet die Werkbank an, ihn zu verschieben; du kannst es auch so lassen.",
              },
              {
                kind: "text",
                text: "„Ursprünglichen Plan festhalten …“ speichert Beginn und Ende aller Einträge, zum Beispiel beim Projektstart. Hältst du ihn erneut fest, ersetzt das den alten Plan. Unter „Exportieren“ gibt es den Zeitplan als Excel-Datei, als PDF zum Drucken (A4 oder A3 quer, mit Zeitraum und auf Wunsch einer Liste als zweite Seite) und als Kalenderdatei (.ics) mit den Meilensteinen oder allen Vorgängen zum Import in deinen Kalender. Die Kalenderdatei ist ein einmaliger Stand und aktualisiert sich nicht.",
              },
            ],
          },
          {
            id: "jour-fixe",
            title: "Jour Fixe",
            blocks: [
              {
                kind: "text",
                text: "Jeder Jour Fixe ist ein Eintrag mit Datum, Titel und Protokoll. Links stehen die Einträge, der neueste oben; rechts das gewählte Protokoll mit seinen Anhängen.",
              },
            ],
          },
          {
            id: "jour-fixe-schreiben",
            title: "Jour Fixe eintragen",
            roles: [PROJECTS_EDITOR],
            blocks: [
              {
                kind: "steps",
                items: [
                  "Wähle „Neuer Eintrag“.",
                  "Trage Datum und Titel ein und schreibe das Protokoll.",
                  "Mit „Vorschau“ siehst du, wie es aussieht; mit „Bearbeiten“ schreibst du weiter.",
                  "Speichere. Danach kannst du über „Bearbeiten“ PDF-Dateien anhängen.",
                ],
              },
              {
                kind: "terms",
                items: [
                  ["# Überschrift", "eine Überschrift; ## und ### für kleinere"],
                  ["- Punkt", "eine Liste; 1. für eine nummerierte"],
                  ["- [ ] Punkt", "ein Punkt zum Abhaken; - [x] für erledigt"],
                  ["**fett** und *kursiv*", "hervorgehobener Text"],
                  ["[Text](Adresse)", "ein Link; nur Adressen mit https"],
                ],
              },
              {
                kind: "text",
                text: "Die Leiste über dem Textfeld setzt diese Zeichen für dich um den markierten Text. Je Eintrag gehen bis zu 10 PDF-Dateien mit je bis zu 20 MB. Anhänge lädt man herunter, sie öffnen sich nicht im Browser.",
              },
            ],
          },
          {
            id: "ansprechpartner",
            title: "Ansprechpartner",
            blocks: [
              {
                kind: "text",
                text: "Interne Ansprechpartner sind Personen aus der Werkbank; ihr Name führt zu ihrem Profil. Externe Ansprechpartner kommen aus der Partnerliste des IT-Budgets und stehen nach Firma sortiert, mit Funktion, Zuständigkeiten, Mail und Telefon. Ändert jemand die Angaben im IT-Budget, siehst du sie auch im Projekt.",
              },
              {
                kind: "steps",
                items: [
                  "Wähle in der Übersicht bei „Ansprechpartner“ „Hinzufügen“ (nur die Projektleitung).",
                  "Intern: Suche die Person nach Name oder Anmeldename.",
                  "Extern: Wähle den Partner und hake die Ansprechpartner an. Fehlt jemand, legst du ihn gleich dort an, auch bei einem neuen Partner.",
                  "Trag auf Wunsch die Rolle im Projekt ein und füge hinzu.",
                ],
              },
              {
                kind: "hint",
                text: "Neue Partner und Ansprechpartner stehen danach auch im IT-Budget. Solange ein Projekt sie nutzt, lassen sie sich dort nicht löschen; im IT-Budget steht beim Partner, in welchen Projekten er verwendet wird.",
              },
            ],
          },
          {
            id: "nachweise",
            title: "Nachweise",
            blocks: [
              {
                kind: "text",
                text: "Unter „Nachweise“ legst du wichtige Unterlagen zum Projekt ab, zum Beispiel Angebote, Beauftragungen, wichtige Mails, Verträge, Abnahmen oder Rechnungen. Jeder Nachweis hat eine Art, einen Titel, ein Datum und auf Wunsch einen Partner und eine Notiz. Die Liste kannst du durchsuchen, nach Art filtern, sortieren, nach Art oder Partner gruppieren und als Excel exportieren.",
              },
              {
                kind: "terms",
                items: [
                  ["PDF", "„Ansehen“ öffnet die Datei im Browser in einem neuen Tab"],
                  ["Bilder (PNG, JPG)", "erscheinen direkt in der Ansicht des Nachweises"],
                  [
                    "Mails (.eml)",
                    "zeigen Absender, Empfänger, Datum, Betreff, Text und die Namen der Anhänge",
                  ],
                  ["Outlook-Mails (.msg)", "nur zum Herunterladen, zum Beispiel für Outlook"],
                ],
              },
              {
                kind: "text",
                text: "Zum Hochladen ziehst du die Datei in die Fläche oder wählst sie aus, bis 20 MB. Bei Mails (.eml) füllt die Werkbank Titel und Datum aus Betreff und Sendedatum vor. Hochladen, Bearbeiten und Löschen darf, wer für Nachweise das Recht „Bearbeiten“ hat.",
              },
            ],
          },
          {
            id: "rechte",
            title: "Mitglieder, Rechte und Module",
            blocks: [
              {
                kind: "terms",
                items: [
                  [
                    "Projektleitung",
                    "darf alles, auch Einstellungen, Module, Mitglieder und Ansprechpartner",
                  ],
                  [
                    "Mitarbeit",
                    "je Modul Lesen oder Bearbeiten; Vorgabe: Bearbeiten, Budget nur Lesen",
                  ],
                  ["Lesen", "je Modul Lesen oder kein Zugriff; Vorgabe: Budget kein Zugriff"],
                ],
              },
              {
                kind: "text",
                text: "Neue Projekte sehen nur ihre Mitglieder; wer ein Projekt anlegt, leitet es. Ein Projekt kann auch für alle mit Recht auf IT-Projekte offen sein, wie alle Projekte von vorher: Dann darf, wer IT-Projekte bearbeiten darf, darin alles, und wer IT-Projekte lesen darf, liest alles. Die Projekte-Verwaltung sieht und verwaltet alle Projekte.",
              },
              {
                kind: "text",
                text: "In den Einstellungen schaltet die Projektleitung Budget, Zeitplan, Jour Fixe, Aufgaben, Nachweise und Links je Projekt ein oder aus. Ein ausgeschaltetes Modul verschwindet als Reiter; seine Daten bleiben erhalten und sind wieder da, wenn du es einschaltest.",
              },
            ],
          },
          {
            id: "aufgaben",
            title: "Aufgaben",
            blocks: [
              {
                kind: "text",
                text: "Die Aufgabenliste dient nur der groben Orientierung; die eigentlichen Aufgaben laufen meist in anderen Werkzeugen. Eine Aufgabe hat einen Text und auf Wunsch eine zuständige Person und ein Datum. Offene stehen oben, die mit dem frühesten Datum zuerst. Mit dem Haken markierst du eine Aufgabe als erledigt; „Alle“ zeigt auch die erledigten.",
              },
            ],
          },
          {
            id: "einstellungen",
            title: "Einstellungen eines Projekts",
            blocks: [
              {
                kind: "list",
                items: [
                  "Allgemein: Name, Kurzbeschreibung, Status (geplant, aktiv, pausiert, abgeschlossen) und Laufzeit.",
                  "Veranschlagtes Budget: Betrag brutto, wann es freigegeben wurde und eine Notiz.",
                  "Module: Budget, Zeitplan, Jour Fixe, Aufgaben, Nachweise und Links ein- oder ausschalten.",
                  "Mitglieder und Rechte: wer das Projekt sieht, Personen mit Rolle im Projekt und ihre Rechte je Modul.",
                  "Links: beliebig viele wichtige Seiten, zum Beispiel die Projektablage. Erlaubt sind nur Adressen mit https. Mit „Nach oben“ legst du die Reihenfolge fest.",
                ],
              },
              {
                kind: "text",
                text: "Die Einstellungen sieht nur die Projektleitung. Ein neues Projekt legst du in der „Übersicht“ mit „Neues Projekt“ an (mit Recht zum Bearbeiten von IT-Projekten); danach öffnen sich seine Einstellungen. Beendete Projekte setzt du auf „abgeschlossen“: Sie bleiben lesbar, im IT-Budget lassen sich ihnen keine Posten mehr zuordnen. „Projekt löschen“ entfernt das Projekt mit Zeitplan, Jour Fixe, Anhängen, Aufgaben und Nachweisen; die Budgetposten bleiben im IT-Budget und verlieren nur die Zuordnung, die Partner und Ansprechpartner bleiben dort auch.",
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: "it-tools",
    title: "IT-Tools",
    summary: "Rechner, Generatoren, Konverter und Abfragen für den IT-Alltag.",
    roles: [TOOLS],
    parts: [
      {
        title: null,
        topics: [
          {
            id: "ueberblick",
            title: "Überblick",
            blocks: [
              {
                kind: "text",
                text: "„Alle Tools“ zeigt alle Werkzeuge mit Suchfeld; in der Navigation stehen die Kategorien, zum Beispiel Netzwerk, AD und M365, Rechner, Zertifikate und Kennwörter oder Generatoren. Jedes Tool hat eine eigene Seite.",
              },
              {
                kind: "text",
                text: "Mit dem Knopf „zu den Favoriten“ an einem Tool merkst du es dir; Favoriten stehen oben in der Übersicht, darüber „Zuletzt genutzt“ mit den letzten sechs Tools. Beides gilt für dein Konto, also auf jedem Gerät.",
              },
            ],
            links: [{ to: "/it-tools", label: "Zu den IT-Tools" }],
          },
          {
            id: "acl-simulator",
            title: "ACL-Simulator",
            blocks: [
              {
                kind: "text",
                text: "Im ACL-Simulator baust du Ordner, Dateien, Personen, Gruppen und Rechte nach und siehst, wer wo was darf und welcher Eintrag greift. Er rechnet nur in deinem Browser und verbindet sich nie mit echten Servern oder Freigaben. Oben wählst du die Ansicht Windows (NTFS und Freigabe) oder Linux (POSIX-ACL); das Umschalten ändert dein Szenario nicht.",
              },
              {
                kind: "steps",
                items: [
                  "Öffne das Beispiel „Ablage mit Schreibschutz“ oder lege mit „Neues Szenario“ ein leeres an. Das Beispiel kannst du nur als Kopie bearbeiten.",
                  "Links baust du den Baum mit „Ordner“ und „Datei“ und legst Personen und Gruppen mit ihren Mitgliedschaften an.",
                  "In der Mitte stehen die Einträge des gewählten Ordners. Mit „Eintrag“ legst du einen neuen an, mit „Bearbeiten“ änderst du einen expliziten; geerbte stehen grau darunter. „Vererbung …“ schaltet die Vererbung an oder aus.",
                  "Rechts prüfst du: Ordner oder Datei, Aktion und Person wählen. Du siehst das Ergebnis, die Schritte bis zur Entscheidung und das Ergebnis auf der anderen Plattform.",
                ],
              },
              {
                kind: "text",
                text: "Im Fenster eines Eintrags siehst du rechts für den ganzen Baum, wo der Eintrag ankommt: gilt, reicht nur weiter, kommt nicht an, Vererbung aus oder nicht betroffen; unter Linux „nur neu Angelegtes“ für die Default-ACL. Darunter steht der passende Befehl (icacls oder setfacl) zum Kopieren; die Pfade darin sind Beispiele.",
              },
              {
                kind: "text",
                text: "Mit „Exportieren“ speicherst du das Szenario als JSON-Datei, mit „Importieren“ lädst du eine solche Datei wieder; Fehler in der Datei stehen als Liste darunter.",
              },
              {
                kind: "text",
                text: "Der Reiter „Matrix“ zeigt für jede Person und jeden Ordner das wirksame Recht, von „Kein Zugriff“ bis „Vollzugriff“. Ein Klick auf ein Feld füllt die Prüfung und zeigt, warum es so ist. Mit „Excel-Export“ lädst du die Matrix als Excel-Datei herunter.",
              },
              {
                kind: "text",
                text: "Der Reiter „Hinweise“ listet Stellen, die oft überraschen: ein Verweigern für alle, Rechte direkt an Personen, unterbrochene Vererbung, Ordner ohne Admin-Gruppe, unter Linux eine Maske, die Rechte abschneidet, oder eine fehlende Default-ACL. „Zur Stelle“ springt zum Ordner.",
              },
              {
                kind: "steps",
                items: [
                  "„Vorlage anwenden“ an einem Ordner ergänzt fertige Einträge: Oberordner nur durchgehen und Unterordner bearbeiten, Schreibschutz am Stichtag oder ein neuer Abteilungsordner nach AGDLP mit drei Gruppen.",
                  "„Auf Untergeordnete übertragen“ zeigt vorher und nachher für jedes Objekt darunter. Unter Windows entfallen dort die eigenen Einträge und die Vererbung wird eingeschaltet; unter Linux werden die benannten Einträge überall gesetzt, wahlweise auch in der Default-ACL.",
                ],
              },
              {
                kind: "text",
                text: "Mit „Speichern“ legst du dein Szenario auf dem Server ab, „Speichern unter“ legt eine Kopie mit neuem Namen an. Unter „Szenarien“ findest du deine gespeicherten Szenarien und die Beispiele; dort öffnest und löschst du sie. Solange etwas „nicht gespeichert“ ist, fragt die Werkbank, bevor du die Seite verlässt.",
              },
              {
                kind: "text",
                text: "„Verlauf“ zeigt die letzten 20 Stände eines gespeicherten Szenarios; „Zurückholen“ speichert einen alten Stand als neuen. Gespeicherte Szenarien siehst nur du. Nimm erfundene Namen statt echter Personen, Server und Pfade. Wird dein Konto gelöscht, verschwinden deine Szenarien sofort, ist es 30 Tage deaktiviert, ebenfalls.",
              },
            ],
            links: [{ to: "/it-tools/acl-simulator", label: "Zum ACL-Simulator" }],
          },
          {
            id: "verlauf",
            title: "Verlauf",
            blocks: [
              {
                kind: "text",
                text: "Ändern sich die Einstellungen eines Tools und bleiben zwei Sekunden so, merkt sich die Werkbank sie in deinem Verlauf. Gespeichert wird nur, was ohnehin in der Adresszeile steht, nie Kennwörter, Schlüssel oder eingegebene Texte. Den Verlauf siehst nur du; er reicht 90 Tage zurück.",
              },
              {
                kind: "list",
                items: [
                  "Auf der Seite eines Tools öffnet „Zuletzt verwendete Einstellungen“ die letzten fünf; ein Klick stellt sie wieder ein.",
                  "Die Seite „Verlauf“ zeigt alles nach Tagen, mit Löschen je Eintrag und „Ganzen Verlauf löschen“.",
                  "Unter „Einstellungen“ auf derselben Seite schaltest du den Verlauf aus. Favoriten und zuletzt genutzte Tools bleiben trotzdem.",
                ],
              },
            ],
            links: [{ to: "/it-tools/verlauf", label: "Zum Verlauf" }],
          },
          {
            id: "daten",
            title: "Deine Eingaben",
            blocks: [
              {
                kind: "text",
                text: "Die Tools rechnen in deinem Browser. Was du eingibst, geht nicht an den Server und wird nicht gespeichert. Dateien wie Zertifikate oder Bilder bleiben auf deinem Rechner.",
              },
              {
                kind: "text",
                text: "Ausnahme ist der ACL-Simulator: Szenarien, die du dort mit „Speichern“ ablegst, liegen auf dem Server und nur du siehst sie. Für den Excel-Export der Matrix schickt dein Browser die Matrix an den Server, der daraus die Datei baut und nichts davon behält.",
              },
              {
                kind: "text",
                text: "Viele Tools schreiben ihre Einstellungen in die Adresse, damit du einen Link teilen kannst. Kennwörter, Schlüssel, eingegebene Texte und abgefragte Namen stehen dort nie.",
              },
              {
                kind: "text",
                text: "Der HTML-Editor zeigt dein HTML in einem abgeschotteten Rahmen: nur HTML und CSS, keine Skripte, Formulare oder eingebetteten Seiten, kein Zugriff auf dein Konto. Bilder aus dem Internet lädt dein Browser dort direkt von der angegebenen Adresse, solange die Verwaltung Abfragen ins Internet erlaubt.",
              },
            ],
          },
          {
            id: "internet",
            title: "Abfragen ins Internet",
            blocks: [
              {
                kind: "text",
                text: "DNS Lookup, DNS-/Mail-Check, RDAP und „Passwort prüfen“ brauchen Dienste im Internet. Diese Abfragen stellt der Werkbank-Server für dich, nur bei festen öffentlichen Diensten und nur über https. Angefragte Namen speichert er nicht.",
              },
              {
                kind: "list",
                items: [
                  "DNS über Cloudflare, Google oder Quad9",
                  "RDAP bei der zuständigen Registry, Subdomains über crt.sh",
                  "„Passwort prüfen“ schickt nur die ersten fünf Zeichen des Hashs an Have I Been Pwned, nie das Kennwort",
                ],
              },
              {
                kind: "hint",
                text: "Die Verwaltung kann diese Abfragen ausschalten. Die Tools zeigen dann einen Hinweis.",
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: "verwaltung",
    title: "Verwaltung und Audit-Log",
    summary: "Einstellungen der Werkbank, Berechtigungen und das Protokoll aller Aktionen.",
    roles: [ADMIN],
    parts: [
      {
        title: null,
        topics: [
          {
            id: "audit",
            title: "Audit-Log",
            blocks: [
              {
                kind: "text",
                text: "Das Audit-Log hält fest, wer wann was getan hat: Anmeldungen, Bewertungen, Workflow-Aktionen, Änderungen an Angaben, Budget und Einstellungen. Filtere nach Modul, Aktion und Zeitraum (von, bis); die Liste passt sich sofort an. Lange Details klappst du mit einem Klick auf. Unter „Sortieren“ ordnest du nach Zeitpunkt, Person, Modul, Aktion oder Ergebnis, unter „Gruppieren“ fasst du nach Modul, Person oder Ergebnis zusammen; am PC sortiert auch ein Klick auf eine Spaltenüberschrift. Einträge lassen sich nicht ändern oder löschen.",
              },
              {
                kind: "text",
                text: "Nach der Aufbewahrungsfrist (Vorgabe 90 Tage) löscht die Werkbank alte Einträge von selbst und vermerkt das im Log. Einträge unter 30 Tagen werden nie gelöscht.",
              },
            ],
            links: [{ to: "/audit", label: "Zum Audit-Log" }],
          },
          {
            id: "einstellungen",
            title: "Einstellungen der Werkbank",
            roles: [ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Die Verwaltung öffnest du über das Kontomenü oben rechts, nur für Admins; ihre Seiten stehen dann links im Menü. Sie verlangt eine frische Anmeldung (siehe „Anmelden und abmelden“). Die Einstellungen verteilen sich auf diese Seiten:",
              },
              {
                kind: "text",
                text: "Oben auf den langen Seiten (Allgemein, Mail & Teams, Verbindungen, Datensicherung) steht „Auf dieser Seite“: ein Klick springt zum Kasten, daneben steht sein Stand, etwa „eingerichtet“. Jeder Kasten speichert für sich. Hast du in einem Kasten etwas geändert und noch nicht gespeichert, steht dort „nicht gespeichert“, und die Werkbank fragt nach, bevor du die Seite verlässt.",
              },
              {
                kind: "terms",
                items: [
                  [
                    "Allgemein",
                    "Branding (Name, Farbe, Logos, Favicon; für alle Mails ein PNG-Logo, Fußzeile und Datenschutz-Link; Farbthemes: Standard für alle und ob jede Person selbst wählen darf), Aufbewahrung des Audit-Logs (30 bis 3650 Tage), ab wie vielen Tagen Zertifikate und Secrets als Hinweis, Warnung und dringend gelten",
                  ],
                  [
                    "Berechtigungen",
                    "wer welche Bereiche sehen und bearbeiten darf (siehe „Berechtigungen“)",
                  ],
                  [
                    "Mail & Teams",
                    "SMTP-Server und Absender mit Testmail an dich selbst; Benachrichtigungen in Teams über einen Workflow aus Power Automate mit Testnachricht; Push aufs Handy ein- und ausschalten",
                  ],
                  [
                    "Verbindungen",
                    "„Berechtigungen für den Abruf“ prüft, ob die Collector-App und der Dienstprinzipal von UTCM die Rechte für die eingetragenen Typen und eingeschalteten Funktionen haben, und nennt je fehlendem Recht die betroffenen Typen; Entra-Rollen wie „Globaler Leser“ prüft sie nicht. KI-Texte (Art der Schnittstelle: OpenAI-kompatibel oder Anthropic, Adresse, Modell, Schlüssel, Höchstzahl je Stunde; je ein Schalter für die Beschreibungen in M365 und die Vorschläge in Evergreen, Vorgabe: aus; „Verbindung testen“ zeigt bei Fehlern die Meldung des Anbieters), den DNS-Abgleich (Resolver, TTL-Vergleich, Ein/Aus), NetBox nur noch zur Übernahme der Zonen, Abfragen der IT-Tools ins Internet (Vorgabe: erlaubt), NinjaOne für den IT-Bestand und die Lenovo Support-API für die Garantie (Client-ID von Lenovo, wird verschlüsselt gespeichert und nie angezeigt; „Verbindung prüfen“; darunter der Stand der Abrufe)",
                  ],
                  [
                    "Datensicherung",
                    "tägliche, verschlüsselte Sicherung von Datenbank und Dateien mit Uhrzeit und Aufbewahrung, „Jetzt sichern“ (siehe „Datensicherung“)",
                  ],
                  ["Audit-Log", "das Protokoll aller Aktionen (siehe oben)"],
                ],
              },
              { kind: "hint", text: "Jede Änderung in der Verwaltung steht im Audit-Log." },
            ],
            links: [{ to: "/verwaltung", label: "Zur Verwaltung" }],
          },
          {
            id: "berechtigungen",
            title: "Berechtigungen",
            roles: [ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Zwei Gruppen in Microsoft Entra regeln den Einlass: Wer in der Zugangs-Gruppe ist, darf sich anmelden. Wer in der Admin-Gruppe ist, darf sich anmelden und in die Verwaltung, bekommt dadurch aber keine Rechte in den Bereichen. Geprüft wird bei jeder Anmeldung.",
              },
              {
                kind: "text",
                text: "Unter Verwaltung › Berechtigungen legst du fest, was jemand in den Bereichen darf. Dafür gibt es Profile: Ein Profil wie „IT-Team“ legt für jeden Bereich eine Stufe fest, etwa Lesen, Bearbeiten oder Verwalten. Eine Person kann mehrere Profile haben, dann gilt je Bereich die höchste Stufe. Wo eine Person etwas anderes braucht, stellst du bei ihr eine Abweichung ein, gern mit Begründung. Die Abweichung geht dem Profil vor, auch wenn sie niedriger ist. Alles wirkt sofort, auch in offenen Sitzungen.",
              },
              {
                kind: "list",
                items: [
                  "„Personen“: Wähle eine Person, füge Profile hinzu oder entferne sie. Darunter steht je Bereich die Stufe mit ihrer Herkunft: das Profil in seiner Farbe oder ein Punkt für eine Abweichung. „Zurück auf …“ stellt wieder die Stufe aus dem Profil ein. Tippe danach auf „Rechte speichern“.",
                  "„Profile“: Alle Profile mit ihren Stufen auf einen Blick. Ein Klick auf ein Profil öffnet es. Bevor eine Änderung gespeichert wird, siehst du, wer welche Stufe gewinnt oder verliert.",
                  "„Vorschau“ im Profil oder bei einer Person zeigt das Menü, wie es mit den gewählten Stufen aussieht, auch vor dem Speichern. Wähle links einen Bereich: Rechts steht, was man dort darf, was erst mit der nächsten Stufe geht und ob noch eine Freigabe fehlt. Ein Klick auf eine Seite nennt das Recht, das sie sichtbar macht. Inhalte zeigt die Vorschau nicht, von Projekten und Arbeitsbereichen der Dokumentation nennt sie nur die Zahl.",
                  "Löschst du ein Profil, behalten seine Personen ihre Stufen als Abweichung. Niemand verliert dadurch plötzlich etwas.",
                  "„Wer darf was?“ zeigt je Bereich alle Personen mit Stufe und Herkunft. Der Excel-Export enthält alles für alle Bereiche.",
                  "Kommt ein neuer Bereich dazu, erscheint bei dir eine Aufgabe, ihn in den Profilen einzustellen.",
                  "Mit dem Schalter „Release Notes“ blendest du für eine Person die Neuigkeiten, den Hinweis auf neue Versionen im Konto und das Fenster „Was ist neu“ aus. „Alle Rechte entziehen“ entfernt Profile und Abweichungen; es bleibt nur die Startseite.",
                  "In der Liste stehen alle, die sich schon einmal angemeldet haben. Wer noch nie da war, nimmst du mit „Person hinzufügen“ aus Entra auf und gibst ihm vorab Profile.",
                  "Die alten App-Rollen aus Entra übernimmt die Werkbank einmal, bei der ersten Anmeldung nach der Umstellung, als Abweichungen ohne Profil. Hast du vorher schon Rechte gespeichert, gilt dein Stand.",
                ],
              },
              {
                kind: "text",
                text: "Neben jeder Auswahl steht, was die gewählte Stufe darf. Gilt sie nur für einen Teil, nennt ein Hinweis das, zum Beispiel „Sieht nur freigegebene Bereiche“, mit dem Weg zur Freigabe; „Stufen im Überblick“ zeigt alle Stufen des Bereichs. Höhere Stufen schließen die niedrigeren ein. Die Stufen im Einzelnen:",
              },
              {
                kind: "list",
                items: [
                  "Tickets – Nutzen: Öffnet den Bereich. Welche Tickets du siehst und bearbeitest, regelt deine Rolle je Ticket-Bereich (Bearbeiten oder Bereichsverwaltung); ohne sie siehst du keine Tickets. Umgekehrt reicht die Rolle allein nicht: Bei „Kein Zugriff“ sind Tickets gesperrt. Gehört ein Ticket jemandem ohne Zugriff, geht die Meldung an den Bereich, und wer dort bearbeitet, darf es übernehmen. Wer sich noch nie angemeldet hat, steht nicht zur Auswahl. Verwalten: Zusätzlich legst du Ticket-Bereiche an, änderst Name und Postfach und vergibst die Bereichsverwaltung. Tickets siehst du dadurch nicht automatisch.",
                  "Dokumentation – Nutzen: Öffnet die Dokumentation. Welche Seiten du siehst und änderst, regeln deine Arbeitsbereiche und die Rechte einzelner Seiten. Verwalten: Zusätzlich legst du Arbeitsbereiche an, ordnest Personen zu, archivierst und leerst den Papierkorb. Inhalte siehst du nur, wo du Mitglied bist.",
                  "IT-Bestand – Lesen: Du siehst Hardware mit Verlauf, Standorte, Stammdaten und Vorgänge, änderst aber nichts. Bearbeiten: Zusätzlich erfasst und änderst du Hardware, setzt Inventurnummern, musterst aus und pflegst Stammdaten und Vorgänge. Räume und Grundrisse ändert, wer „Standorte“ verwalten darf.",
                  "Standorte – Lesen: Du siehst alle Standorte mit Grundriss. Bei Büros steht nur die Raumnummer; Nutzung, Arbeitsplätze, Personen und Geräte siehst du nicht. Verwalten: Zusätzlich legst du Städte, Standorte, Etagen, Grundrisse und Räume an, änderst und löschst sie, an allen Standorten. Namen und Nutzung siehst du dafür bei allen Räumen.",
                  "Software – Lesen: Du siehst Software mit Lizenzen, Verträgen, Nutzern und Abgleich, änderst aber nichts. Verwalten: Zusätzlich legst du Software an, änderst sie, pflegst Nutzerlisten und nimmst Software außer Betrieb.",
                  "Netz – Lesen: Du siehst DNS-Zonen, den DNS-Abgleich, öffentliche IPs und alle internen Netze. Interne Netze änderst du nur in Bereichen, die für dich freigegeben sind. Pflegen: Zusätzlich pflegst du Zonen, Einträge und öffentliche IPs, liest Zonendateien ein und entscheidest Abweichungen des Abgleichs. Interne Netze pflegst du ganz, solange es keine Bereiche gibt, danach nur in deinen. Verwalten: Zusätzlich pflegst du alle internen Netze, legst ihre Bereiche an und gibst sie Personen oder Profilen frei.",
                  "Racks & Kabel – Lesen: Du siehst Racks, Geräte und Anschlüsse, dazu alle Standorte mit Grundriss, ohne Arbeitsplätze und Personen. Ändern kannst du nur, was zu Bereichen gehört, die für dich freigegeben sind (gemeinsam mit „Netz“). Pflegen: Zusätzlich legst du Racks und Geräte an und baust um, solange es keine Bereiche gibt, danach nur in deinen. Verwalten: Zusätzlich pflegst du alle Racks und Geräte, änderst Modelle und legst eigene Felder für Geräte an.",
                  "Gerätezuordnung – Nutzen: Du scannst neue Windows-Geräte per QR-Code, schickst sie zur Freigabe oder verwirfst sie. Freigeben kannst du mit einem verbundenen Admin-Konto.",
                  "IT-Projekte – Lesen: Du siehst Projekte, in denen du Mitglied bist, und offene Projekte. Was du darin tun darfst, regeln die Rechte im Projekt. Bearbeiten: Zusätzlich legst du neue Projekte an und leitest sie. In offenen Projekten arbeitest du mit. Verwalten: Du siehst und verwaltest alle Projekte, auch die nur für Mitglieder.",
                  "IT-Budget – Lesen: Du siehst Budget, Posten, Verträge und Rechnungen, änderst aber nichts, zum Beispiel für Geschäftsführung oder Controlling. Bearbeiten: Zusätzlich pflegst du Konten, Budgetposten, Verträge, Partner und Rechnungen. Buchen darfst du nicht. Verwalten: Zusätzlich buchst du Rechnungen, legst Partner zusammen und legst die Einstellungen des Budgets fest.",
                  "IT-Monitoring – Nutzen: Du siehst in Zabbix nur die Monitoring-Bereiche, die unter Zabbix › Bereiche für dich freigegeben sind. Solange es keine Bereiche gibt, siehst du alles. Verwalten: Du siehst alle Hosts, pflegst die Monitoring-Bereiche und ordnest Geräte dem IT-Bestand zu.",
                  "FortiGate – Lesen: Du siehst Policies, Adressen und Dienste der Firewalls mit ihren Befunden. Bearbeiten: Zusätzlich rufst du die Firewalls neu ab, begründest Ausnahmen und verteilst die offenen Punkte im Regelwerk.",
                  "NetBird – Nutzen: Du siehst Peers, Netze, Dienste und Richtlinien nur in den NetBird-Bereichen, die für dich freigegeben sind; dort bestätigst du Änderungen, wenn der Bereich es erlaubt. Solange es keine Bereiche gibt, siehst du alles. Verwalten: Du siehst alles in NetBird, bestätigst alle Änderungen und pflegst die NetBird-Bereiche.",
                  "M365-Einstellungen – Lesen: Du siehst die M365-Einstellungen mit Verlauf und Änderungen sowie die Tenant-Übersicht, bewertest aber nichts. Prüfen: Zusätzlich bewertest du Änderungen, pflegst Beschreibungen und Begründungen und setzt Soll-Werte.",
                  "M365-Lizenzen – Lesen: Du siehst die Lizenzverwaltung und gekaufte Lizenzen, änderst aber nichts. Verwalten: Du änderst und importierst die Lizenzverwaltung und siehst im Tenant Benutzer, Dienststatus und Nutzung, ohne Zertifikate und Secrets.",
                  "M365-Nachrichtencenter – Lesen: Du siehst Neuerungen aus dem Nachrichtencenter mit Bewertung und Notizen, ohne Aufgaben und Benachrichtigungen. Bearbeiten: Zusätzlich bewertest du Neuerungen, pflegst Steckbrief und Rollout und schließt sie ab. Neue Einträge erscheinen bei dir als Aufgabe.",
                  "IT-Tools – Nutzen: Du nutzt Rechner, Generatoren und Konverter. Alles rechnet im Browser; gespeichert werden nur deine Favoriten und dein Verlauf.",
                ],
              },
              { kind: "hint", text: "Jede Änderung steht mit vorher und nachher im Audit-Log." },
            ],
            links: [{ to: "/verwaltung/berechtigungen", label: "Zu den Berechtigungen" }],
          },
          {
            id: "datensicherung",
            title: "Datensicherung",
            roles: [ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Unter Verwaltung › Datensicherung schaltest du die tägliche Sicherung ein, wählst die Uhrzeit und wie viele Sicherungen aufbewahrt werden (Vorgabe 14). Gesichert werden die Datenbank und alle Dateien wie Belege, Ticket-Anhänge und Projektdokumente. „Jetzt sichern“ startet eine Sicherung sofort, etwa vor einem Update.",
              },
              {
                kind: "text",
                text: "Jede Sicherung ist ein eigener Ordner im Zielordner auf dem Server, zum Beispiel „werkbank-2026-11-25-020000“. Die Dateien darin sind verschlüsselt. Öffnen lassen sie sich nur mit dem Schlüssel „backup_key“, der als Secret auf dem Server liegt und nicht in der Werkbank.",
              },
              {
                kind: "list",
                items: [
                  "Oben siehst du, ob der Schlüssel da ist und der Zielordner beschreibbar ist. Fehlt etwas, richtet es die IT auf dem Server ein.",
                  "„Letzte Läufe“ zeigt jede Sicherung mit Ergebnis. Schlägt eine fehl, bekommst du eine Benachrichtigung; der Grund steht in der Liste.",
                  "Geplant sichert die Werkbank einmal am Tag. Schlägt die Sicherung fehl, versucht sie es erst am nächsten Tag wieder; mit „Jetzt sichern“ geht es sofort.",
                ],
              },
              {
                kind: "hint",
                text: "Bewahre den Schlüssel „backup_key“ getrennt von den Sicherungen auf, zum Beispiel im Passwortmanager. Ohne ihn lässt sich keine Sicherung zurückspielen.",
              },
              {
                kind: "text",
                text: "Zurückspielen geht nicht in der Werkbank, weil es alle Daten ersetzt. Die IT spielt eine Sicherung auf dem Server mit einem Befehl zurück. Die Anleitung dazu steht unten auf der Seite Datensicherung, ebenso wie das Einrichten und das Öffnen einer Sicherung im Notfall ohne Werkbank.",
              },
            ],
            links: [{ to: "/verwaltung/datensicherung", label: "Zur Datensicherung" }],
          },
          {
            id: "rueckmeldungen",
            title: "Rückmeldungen bearbeiten",
            roles: [ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Unter Verwaltung › Rückmeldungen stehen die Fehler und Ideen, die Personen über den Daumen oben rechts geschickt haben. Oben wählst du, was angezeigt wird: offene, nur Fehler, nur Ideen, abgeschlossene oder alle. Darunter sortierst du nach Eingang, Nummer, Titel, Art, Status oder Person und gruppierst nach Art, Status oder Person.",
              },
              {
                kind: "text",
                text: "Solange Rückmeldungen den Stand „Neu“ haben, steht unter „Meine Aufgaben“ und auf der Startseite „Neue Rückmeldungen sichten“ mit ihrer Zahl. Sobald du den Stand änderst, zählt die Rückmeldung nicht mehr mit. Antwortet die Person auf eine offene Rückmeldung, steht in der Liste „neue Antwort“ und unter „Meine Aufgaben“ „Antwort auf eine Rückmeldung lesen“, bis du selbst antwortest; der Stand bleibt dabei, wie er ist. Lässt du nach einer Rückfrage den Stand auf „In Arbeit“, kann die Person antworten; abgeschlossene Rückmeldungen nehmen keine Antworten mehr an. Zusätzlich meldet die Glocke jede neue Rückmeldung und jede Antwort der Person; per Mail, Teams oder Push schaltest du das in deinen Benachrichtigungen ein.",
              },
              {
                kind: "text",
                text: "Bei einem Fehler siehst du zusätzlich die Version, die Fenstergröße, den Browser, die letzten Fehlermeldungen des Browsers und, falls mitgeschickt, das Bildschirmfoto. Die Seite, auf der die Meldung entstand, öffnest du mit einem Klick.",
              },
              {
                kind: "steps",
                items: [
                  "Setz den Stand: Neu, In Arbeit, Erledigt oder Nicht umgesetzt.",
                  "Schreib bei Bedarf eine Antwort und tippe auf „Antwort senden“.",
                  "Die Person bekommt bei jeder Antwort und jedem neuen Stand eine Benachrichtigung an der Glocke, ohne Inhalt, und liest alles unter „Meine Rückmeldungen“.",
                ],
              },
              {
                kind: "hint",
                text: "30 Tage nach „Erledigt“ oder „Nicht umgesetzt“ löscht die Werkbank die Rückmeldung ganz, mit Antworten und Bildschirmfoto. Offene Rückmeldungen bleiben. Ideen sieht nur die Person selbst und die Verwaltung.",
              },
            ],
            links: [{ to: "/verwaltung/rueckmeldungen", label: "Zu den Rückmeldungen" }],
          },
          {
            id: "auftraege",
            title: "Hintergrundaufträge",
            roles: [ADMIN],
            blocks: [
              {
                kind: "text",
                text: "Abrufe aus dem Tenant, das Nachrichtencenter, KI-Texte und KI-Vorschläge für Evergreen, Benachrichtigungen und das Aufräumen laufen im Hintergrund. Schlägt ein Auftrag fehl, bekommst du eine Benachrichtigung, und der Fehler steht im Audit-Log; ein fehlgeschlagener Abruf der Einstellungen erscheint zusätzlich als Aufgabe.",
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: "hilfe",
    title: "Fragen und Hilfe",
    summary: "Häufige Fragen und alle Begriffe hinter den Info-Symbolen von A bis Z.",
    roles: null,
    parts: [
      {
        title: null,
        topics: [
          {
            id: "faq",
            title: "Häufige Fragen",
            blocks: [
              {
                kind: "terms",
                items: [
                  [
                    "Ich sehe einen Bereich nicht.",
                    "Dir fehlen die Rechte dafür. Die IT vergibt sie in der Werkbank; sie wirken sofort, lade die Seite neu.",
                  ],
                  [
                    "„Deine Sitzung ist abgelaufen“",
                    "Nach 30 Minuten ohne Aktivität oder 8 Stunden endet die Sitzung. Melde dich neu an.",
                  ],
                  [
                    "Ein Zähler stimmt nicht.",
                    "Die Zähler laden alle fünf Minuten, bei jedem Seitenwechsel und beim Zurückkehren in die Werkbank neu. Ein Wechsel der Seite hilft sofort. Am Handy: Schließ die App und öffne sie neu.",
                  ],
                  [
                    "Die Glocke bleibt leer.",
                    "Die Werkbank meldet nur Neues ab dem Zeitpunkt, an dem sie die Art zum ersten Mal beobachtet. Prüfe außerdem im Konto, ob die Art eingeschaltet ist.",
                  ],
                  [
                    "Push kommt nicht an.",
                    "Prüfe im Konto, ob Push auf dem Gerät eingeschaltet ist und die Art die Spalte „Push“ hat, und schicke eine Testnachricht. Auf dem Handy muss die Werkbank Mitteilungen senden dürfen (Einstellungen des Geräts); auf dem iPhone geht Push nur in der App vom Home-Bildschirm.",
                  ],
                  [
                    "Ich bekomme keine Mail oder keine Teams-Nachricht.",
                    "Prüfe im Konto, ob die Art per Mail bzw. Teams eingeschaltet ist. Mitgeteilt wird nur, was nach dem Einschalten entsteht, gesammelt höchstens alle 15 Minuten, und nur, solange du es nicht schon in der Werkbank gelesen hast.",
                  ],
                  [
                    "Eine Aktion wurde abgewiesen.",
                    "Meist hat jemand den Vorgang inzwischen bearbeitet. Lade die Seite neu.",
                  ],
                  [
                    "Werden meine Daten an Dritte gegeben?",
                    "Nein. Die Werkbank nutzt keine Tracking- oder Analysedienste. Was an Microsoft oder an Dienste der IT-Tools geht, steht in den jeweiligen Themen.",
                  ],
                ],
              },
              { kind: "text", text: "Bei Fragen, Fehlern oder Wünschen wende dich an die IT." },
            ],
          },
          {
            id: "begriffe",
            title: "Begriffe A–Z",
            glossary: true,
            blocks: [
              {
                kind: "text",
                text: "Hier stehen alle Erklärungen, die du in der Werkbank hinter einem „i“ findest. Jeder Begriff führt zum passenden Thema im Handbuch.",
              },
            ],
          },
        ],
      },
    ],
  },
];
