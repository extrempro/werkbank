/**
 * Erklärungen hinter den Info-Symbolen („i“) und die Hilfe je Seite. Jede Erklärung führt zu
 * einem Thema im Handbuch und steht dort unter „Begriffe A–Z“. Bei jeder Änderung an der
 * Anwendung prüfen, ob Erklärungen dazukommen, sich ändern oder wegfallen (CLAUDE.md).
 *
 * Regeln: höchstens zwei Sätze, einfache Sprache, „du“, nur Text (kein HTML).
 */

/** Thema im Handbuch: Bereich und Thema. */
export type TopicRef = readonly [area: string, topic: string];

export interface HelpTerm {
  /** Der Begriff, wie er in der Oberfläche steht. */
  term: string;
  text: string;
  topic: TopicRef;
}

export const HELP = {
  // Microsoft 365: Konfiguration
  "m365.ueberwacht": {
    term: "Überwachte Einstellungen",
    text: "So viele Einstellungen liest die Werkbank regelmäßig aus dem Tenant und vergleicht sie mit dem letzten Stand.",
    topic: ["m365", "uebersicht"],
  },
  "m365.objekte": {
    term: "Gelesene Objekte",
    text: "Microsoft erlaubt je Monat nur eine bestimmte Zahl gelesener Objekte. Die Zahl zeigt, wie viel davon in diesem Monat schon verbraucht ist.",
    topic: ["m365", "uebersicht"],
  },
  "m365.kritikalitaet": {
    term: "Kritikalität",
    text: "Wie wichtig eine Einstellung für uns ist: niedrig, mittel oder hoch. Bei „hoch“ braucht auch die Bewertung „gewollt“ einen Kommentar.",
    topic: ["m365", "einstellungen"],
  },
  "m365.soll-wert": {
    term: "Soll-Wert",
    text: "Der Wert, den eine Einstellung bei uns haben soll. Weicht der aktuelle Wert davon ab, zeigt die Werkbank eine Abweichung.",
    topic: ["m365", "soll-werte"],
  },
  "m365.abweichung": {
    term: "Abweichung vom Soll-Wert",
    text: "Eine Einstellung, deren aktueller Wert nicht dem eingetragenen Soll-Wert entspricht.",
    topic: ["m365", "soll-werte"],
  },
  "m365.punkte": {
    term: "Punkte (Secure Score)",
    text: "Punkte, die diese Empfehlung in Microsoft Secure Score bringt: erreicht von höchstens möglich.",
    topic: ["m365", "empfehlungen"],
  },
  "m365.auswirkung": {
    term: "Auswirkung auf Nutzer",
    text: "Wie stark Mitarbeitende die Umsetzung der Empfehlung laut Microsoft bemerken.",
    topic: ["m365", "empfehlungen"],
  },
  "m365.abruf-ergebnis": {
    term: "Ergebnis eines Abrufs",
    text: "„Teilweise“ heißt: Ein Teil der Typen konnte nicht gelesen werden. Deren Einstellungen bleiben unverändert stehen und gelten nicht als entfernt.",
    topic: ["m365", "snapshots"],
  },
  // Microsoft 365: Lizenzverwaltung
  "lizenzen.paket": {
    term: "Lizenzpaket",
    text: "Ein Paket ist eine Lizenzgruppe in Entra, zum Beispiel E3 mit allen Diensten oder E3 eingeschränkt. Wer in der Gruppe ist, bekommt die Lizenz mit genau diesen Diensten.",
    topic: ["m365", "lizenzpakete"],
  },
  "lizenzen.paket-art": {
    term: "Basis- und Zusatzpaket",
    text: "Ein Basispaket wie E3 oder F3 ist die Hauptlizenz; jede Stelle plant höchstens eines. Zusatzpakete wie Entra ID P2 kommen dazu, davon darf eine Stelle mehrere planen.",
    topic: ["m365", "lizenzpakete"],
  },
  "lizenzen.dienste": {
    term: "Dienste eines Pakets",
    text: "Oben steht, wie viele Dienste der Lizenz in der Gruppe an sind und welche aus; unter „Alle Dienste“ die ganze Liste nach Gruppen. Die Werkbank liest das aus Entra und ändert dort nichts.",
    topic: ["m365", "lizenzpakete"],
  },
  "lizenzen.geplant": {
    term: "Geplante Lizenzen",
    text: "Alle Stellen mit einem Paket dieser Lizenz (auch freie), die volle Menge der Kontingente und Konten ohne Stelle mit gewollter Lizenz. Ein Klick auf die Lizenz zeigt die Aufteilung.",
    topic: ["m365", "lizenzverwaltung"],
  },
  "lizenzen.frei-nach-plan": {
    term: "Frei nach Plan",
    text: "Gekaufte Lizenzen minus geplante. Ist die Zahl negativ, planst du mehr Lizenzen, als gekauft sind.",
    topic: ["m365", "lizenzverwaltung"],
  },
  "lizenzen.abgleich": {
    term: "Abgleich mit Entra",
    text: "Die Werkbank vergleicht stündlich die geplanten Pakete der Stellen mit den Mitgliedern der Lizenzgruppen in Entra. Abweichungen zeigen, wo Planung und Wirklichkeit auseinanderlaufen.",
    topic: ["m365", "lizenz-abgleich"],
  },
  "lizenzen.import-abgleich": {
    term: "Personen im Abgleich mit der Personalliste",
    text: "Direkt verknüpft wird nur ein gleicher Name oder eine gemerkte Zuordnung. Passt nur etwas anderes, etwa Kurzform, Doppelname oder Mailadresse, wird das ein Vorschlag mit Grund im Vorgang.",
    topic: ["m365", "lizenz-import"],
  },
  "lizenzen.gemerkte-zuordnung": {
    term: "Gemerkte Zuordnung",
    text: "Ein Name aus der Personalliste, für den du in einem Vorgang die Person in Entra gewählt hast; beim nächsten Abgleich ist er eindeutig. Vergisst du die Zuordnung, sucht die Werkbank wieder über den Namen.",
    topic: ["m365", "lizenz-import"],
  },
  "konto.farbthemes": {
    term: "Farbthemes",
    text: "Fünf feste Farbschemata, je hell und dunkel. Farben mit Bedeutung wie offen, erledigt oder Fehler bleiben in jedem gleich.",
    topic: ["grundlagen", "konto"],
  },
  "lizenzen.konten-ohne-stelle": {
    term: "Konten ohne Stelle",
    text: "Konten in Entra, die weder auf einer Stelle noch in einem Kontingent stehen, zum Beispiel Testkonten oder Raumpostfächer. Du ordnest sie ein, damit klar ist, warum es sie gibt.",
    topic: ["m365", "lizenz-konten"],
  },
  "lizenzen.kontoart": {
    term: "Art eines Kontos",
    text: "Was ein Konto ohne Stelle ist, etwa Testkonto oder Dienstkonto. Passt der Name zu einem Muster der Art, schlägt die Werkbank sie vor.",
    topic: ["m365", "lizenz-konten"],
  },
  "lizenzen.lizenz-gewollt": {
    term: "Gewollte Lizenz",
    text: "Das Paket, das dieses Konto auch ohne Stelle haben soll; es zählt als geplant. Ist das Konto in einer anderen Lizenzgruppe oder fehlt es in dieser, steht es auf „Lizenz prüfen“.",
    topic: ["m365", "lizenz-konten"],
  },
  "lizenzen.kontingent": {
    term: "Kontingent",
    text: "Eine feste Menge eines Pakets für eine Abteilung, zum Beispiel für Aushilfen. Die Menge zählt als geplant; sind mehr Personen zugeordnet, gilt das Kontingent als überbucht.",
    topic: ["m365", "lizenz-kontingente"],
  },
  "lizenzen.bestand": {
    term: "Lizenz einer Stelle",
    text: "Was die Lizenzverwaltung für diese Stelle plant und in welcher Lizenzgruppe die Person in Entra ist. Verknüpft wird über die Person, freie Stellen von Hand.",
    topic: ["it-bestand", "stellen"],
  },
  "lizenzen.import-paket": {
    term: "Paket für neue Stellen",
    text: "Dieses Paket bekommen Stellen, die der Abgleich neu anlegt. Bestehende Stellen behalten ihre Pakete.",
    topic: ["m365", "lizenz-import"],
  },
  "lizenzen.vorgang-person": {
    term: "Person nicht eindeutig",
    text: "Der Name aus der Personalliste passt zu keinem oder zu mehreren Konten in Entra. Wähl das richtige Konto oder lass den Namen als Text auf der Stelle.",
    topic: ["m365", "lizenz-vorgaenge"],
  },
  "lizenzen.vorgang-bezeichnung": {
    term: "Bezeichnung fehlt",
    text: "In der Personalliste ist die Beschäftigungsgruppe leer. Vorläufig heißt die Stelle wie die Kostenstelle; behalte das oder trag eine Bezeichnung ein.",
    topic: ["m365", "lizenz-vorgaenge"],
  },
  "lizenzen.vorgang-nicht-in-liste": {
    term: "Nicht in der Personalliste",
    text: "Auf der Stelle sitzt eine Person, die in der Personalliste fehlt. Trag sie aus, dann ist die Stelle frei, oder lass es so.",
    topic: ["m365", "lizenz-vorgaenge"],
  },
  "stellenplan.gemeinsam": {
    term: "Gemeinsamer Stellenplan",
    text: "IT-Bestand und Lizenzverwaltung nutzen dieselben Stellen. Bezeichnung, Abteilung und Person gelten in beiden Bereichen; Geräte pflegt der IT-Bestand, Pakete die Lizenzverwaltung.",
    topic: ["m365", "stellenplan"],
  },
  "stellenplan.nicht_in_liste": {
    term: "Stellen nicht in der Personalliste",
    text: "Stellen, die in der Liste nicht vorkommen: mit Konto, nur mit Namen oder frei. Du kannst sie lassen, die Person entfernen, sie löschen oder als „nicht in der Liste erwartet“ markieren, etwa Funktionskonten.",
    topic: ["m365", "stellenplan"],
  },
  "stellenplan.personenwechsel": {
    term: "Geräte beim Personenwechsel",
    text: "Geräte hängen an der Stelle. Wechselt oder geht die Person, wählst du je Gerät: zurückgeben (legt sofort eine Rückgabe an), hier lassen oder zu einer anderen Stelle der Person mitgeben.",
    topic: ["it-bestand", "stellen"],
  },
  "stellenplan.wechsel-software": {
    term: "Software-Zugänge beim Wechsel",
    text: "Software-Zugänge gehören der Person, nicht der Stelle. Prüfe auf der Seite der Software, was die bisherige Person noch braucht.",
    topic: ["it-bestand", "stellen"],
  },
  "stellenplan.zusammenfuehrung": {
    term: "Zusammenführung prüfen",
    text: "Hier stehen doppelte Stellen und andere Fragen zum Stellenplan. Beim Zusammenführen wandern Geräte, Arbeitsplätze und Pakete mit; gelöscht wird nur die Stelle, die in der anderen aufgeht.",
    topic: ["m365", "stellenplan"],
  },
  "stellenplan.ausgeblendet": {
    term: "Ausgeblendete Stellen",
    text: "Stellen ohne Konto in Entra und ohne Arbeitsplatz und Hardware sind für den IT-Bestand leer. Die Liste blendet sie aus, im Stellenplan bleiben sie.",
    topic: ["it-bestand", "stellen"],
  },
  // Microsoft 365: Tenant und Geräte
  "tenant.gekauft": {
    term: "Gekauft (Summe)",
    text: "Summe aller Lizenzen mit Stichtag. Lizenzen ohne Stichtag, etwa kostenlose, zählen nicht mit.",
    topic: ["m365", "lizenzen"],
  },
  "tenant.frei": {
    term: "Freie Lizenzen",
    text: "Gekaufte Lizenzen minus zugewiesene. Ist die Zahl negativ, sind mehr Lizenzen vergeben als gekauft.",
    topic: ["m365", "lizenzen"],
  },
  "tenant.handlungsbedarf": {
    term: "Handlungsbedarf (Zertifikate und Secrets)",
    text: "Zertifikate und Secrets, die abgelaufen sind oder innerhalb der eingestellten Fristen ablaufen.",
    topic: ["m365", "zertifikate"],
  },
  "geraete.ziel-tenant": {
    term: "Ziel-Tenant",
    text: "Der Microsoft-365-Tenant, dem das gescannte Gerät zugeordnet wird.",
    topic: ["m365", "scannen"],
  },
  "geraete.konformitaet": {
    term: "Konformität",
    text: "Ob das Gerät die Richtlinien in Intune erfüllt. Den Wert liefert Intune, sobald das Gerät registriert ist.",
    topic: ["m365", "status"],
  },
  // Evergreen
  "evergreen.info-meldungen": {
    term: "Reine Info-Meldungen",
    text: "Meldungen, die Microsoft nur zur Information schickt und die weder Nutzer noch Admins betreffen. Aufgabe und Glocke zählen sie nicht mit.",
    topic: ["evergreen", "liste"],
  },
  "evergreen.kategorie": {
    term: "Kategorie (Neuerungen)",
    text: "Ordnet die Meldung einem Thema wie „Teams“ zu, automatisch aus dem Dienst. Passt sie nicht, wählst du eine andere; deine Wahl bleibt auch bei neuen Texten von Microsoft.",
    topic: ["evergreen", "liste"],
  },
  "evergreen.betroffen": {
    term: "Betroffen",
    text: "Wer die Änderung bemerkt, zum Beispiel alle Nutzer mit einer bestimmten Lizenz.",
    topic: ["evergreen", "ansicht"],
  },
  "evergreen.standard": {
    term: "Standard (Evergreen)",
    text: "Ob die Funktion nach dem Rollout eingeschaltet ist, wenn wir nichts tun. Orange heißt: Die Funktion ist dann von selbst an.",
    topic: ["evergreen", "ansicht"],
  },
  "evergreen.steuerbar": {
    term: "Steuerbar",
    text: "Ob und womit wir die Funktion abschalten oder einschränken können, zum Beispiel über eine Richtlinie.",
    topic: ["evergreen", "ansicht"],
  },
  "evergreen.handeln-bis": {
    term: "Handeln bis",
    text: "Frist, die Microsoft für eine Handlung nennt. Ohne Frist steht hier ein Strich.",
    topic: ["evergreen", "ansicht"],
  },
  "evergreen.rollout": {
    term: "Rollout",
    text: "Zeitplan von Microsoft je Phase. Abgeschlossene Phasen sind gefüllt, kommende umrandet, ein früherer Plan ist schraffiert.",
    topic: ["evergreen", "ansicht"],
  },
  "evergreen.vorschlag": {
    term: "Vorschlag, ungeprüft",
    text: "Diesen Wert hat die Werkbank aus der Meldung gelesen. Mit dem Speichern der Bewertung gilt er als geprüft.",
    topic: ["evergreen", "bewerten"],
  },
  "evergreen.ki-bewertung": {
    term: "Vorschlag der KI für die Bewertung",
    text: "Die KI liest nur den Text von Microsoft und schlägt Texte für die Bewertung vor, dazu einen Hinweis zur Mitbestimmung. Nichts landet von selbst in der Bewertung: Du übernimmst, prüfst und speicherst.",
    topic: ["evergreen", "bewerten"],
  },
  "evergreen.ki-vorschlag": {
    term: "KI-Vorschlag, ungeprüft",
    text: "Diesen Wert hat die KI aus dem Text von Microsoft gelesen. Prüf ihn; mit dem Speichern der Bewertung gilt er als geprüft.",
    topic: ["evergreen", "bewerten"],
  },
  "evergreen.mitbestimmung": {
    term: "Mitbestimmungsrelevant",
    text: "Eine Funktion ist mitbestimmungsrelevant, wenn sie sich zur Leistungs- oder Verhaltenskontrolle eignet oder neue personenbezogene Daten verarbeitet. Dann ist der Betriebsrat zu beteiligen.",
    topic: ["evergreen", "bewerten"],
  },
  // IT-Monitoring
  "monitoring.bereich": {
    term: "Monitoring-Bereich",
    text: "Ein Bereich fasst Hostgruppen aus Zabbix zusammen, zum Beispiel für die IT oder eine andere Abteilung. Du siehst nur die Bereiche, die für dich freigegeben sind.",
    topic: ["it-monitoring", "zabbix-bereiche"],
  },
  "monitoring.bereich_praefix": {
    term: "Präfix für Hostgruppen",
    text: "Alle Hostgruppen, deren Name so beginnt, gehören zum Bereich, auch neue. Du kannst mehrere Präfixe und einzelne Hostgruppen kombinieren.",
    topic: ["it-monitoring", "zabbix-bereiche"],
  },
  "zabbix.nicht-erreichbar": {
    term: "Nicht erreichbar",
    text: "Keine Schnittstelle des Hosts antwortet Zabbix. Hosts in Wartung zählen hier nicht mit.",
    topic: ["it-monitoring", "zabbix-uebersicht"],
  },
  "zabbix.gesamtstand": {
    term: "Gesamtstand",
    text: "Rot, sobald ein Problem mit Hoch oder Katastrophe offen ist, gelb bei anderen Problemen oder nicht erreichbaren Hosts, sonst grün. Unterdrückte Probleme zählen nicht mit.",
    topic: ["it-monitoring", "zabbix-uebersicht"],
  },
  "zabbix.verlauf": {
    term: "Letzte 24 Stunden",
    text: "Wie viele Probleme je Stunde offen waren, gemessen beim letzten Abruf der Stunde. Die Werkbank sammelt das selbst, erst ab dem Update.",
    topic: ["it-monitoring", "zabbix-uebersicht"],
  },
  "zabbix.lange-offen": {
    term: "Lange offen",
    text: "Probleme, die seit mehr als 7 Tagen offen sind. Hier hilft meist eine Entscheidung mehr als Warten.",
    topic: ["it-monitoring", "zabbix-uebersicht"],
  },
  "zabbix.nicht-ueberwacht": {
    term: "Nicht überwacht",
    text: "Aktive Geräte der festgelegten Hardware-Arten aus dem IT-Bestand, zu deren Seriennummer es in Zabbix keinen Host gibt. Geräte, die bewusst nicht überwacht werden, zählen nicht mit.",
    topic: ["it-monitoring", "zabbix-bestand"],
  },
  "zabbix.ohne-bestand": {
    term: "Ohne Bestandseintrag",
    text: "Hosts in Zabbix mit Seriennummer, zu der es im IT-Bestand kein aktives Gerät gibt.",
    topic: ["it-monitoring", "zabbix-bestand"],
  },
  "zabbix.seriennummer-fehlt": {
    term: "Seriennummer fehlt",
    text: "Hosts, in deren Zabbix-Inventar keine Seriennummer steht. In der Host-Ansicht lässt sich so ein Host von Hand einem Gerät zuordnen.",
    topic: ["it-monitoring", "zabbix-bestand"],
  },
  "zabbix.verfuegbarkeit": {
    term: "Verfügbarkeit",
    text: "Anteil der überwachten Zeit, in der kein Ausfall offen war. Geplante Wartungen zählen nicht mit.",
    topic: ["it-monitoring", "zabbix-berichte"],
  },
  "zabbix.zielwert": {
    term: "Zielwert",
    text: "So hoch soll die Verfügbarkeit mindestens sein. Ein Admin legt ihn auf der Seite Verbindung fest.",
    topic: ["it-monitoring", "zabbix-berichte"],
  },
  "zabbix.ausfall": {
    term: "Ausfall",
    text: "Zeit, in der ein Problem mit dem Tag scope: availability ab Schweregrad Hoch offen war, zum Beispiel „nicht erreichbar“. Überlappende Probleme zählen einmal.",
    topic: ["it-monitoring", "zabbix-berichte"],
  },
  "zabbix.wartung": {
    term: "In Wartung",
    text: "Der Host steckt gerade in einer Wartung aus Zabbix. Seine Probleme blendet Zabbix dann meist aus.",
    topic: ["it-monitoring", "zabbix-uebersicht"],
  },
  // IT-Monitoring: FortiGate
  "fortigate.zertifikat": {
    term: "Zertifikat",
    text: "„bestätigt“: Die Werkbank vertraut hier nur dem Zertifikat mit diesem Fingerabdruck. Sonst gilt die übliche Prüfung über Zertifizierungsstellen.",
    topic: ["it-monitoring", "fortigate-einrichten"],
  },
  "fortigate.aenderungen": {
    term: "Änderungen",
    text: "So viele neue Konfigurationsstände gab es in den letzten 24 Stunden über alle Geräte. Ein Stand entsteht nur, wenn sich an einem Gerät etwas geändert hat.",
    topic: ["it-monitoring", "fortigate-uebersicht"],
  },
  "fortigate.position": {
    term: "Position",
    text: "Platz der Policy in der Reihenfolge des Geräts. Die FortiGate prüft von oben nach unten, die erste passende Policy greift.",
    topic: ["it-monitoring", "fortigate-policies"],
  },
  "fortigate.gruppe": {
    term: "Gruppe",
    text: "So sind die Policies auf der FortiGate gegliedert („Sequence Grouping“). Eine Gruppe reicht bis zur nächsten; auf die Prüfung hat sie keinen Einfluss, dort zählt nur die Position.",
    topic: ["it-monitoring", "fortigate-policies"],
  },
  "fortigate.schutz": {
    term: "Schutz",
    text: "Welche Sicherheitsprofile den erlaubten Verkehr prüfen, zum Beispiel IPS oder Web-Filter. „keine Profile“ heißt: Die Policy lässt ihn ungeprüft durch.",
    topic: ["it-monitoring", "fortigate-policies"],
  },
  "fortigate.treffer": {
    term: "Treffer",
    text: "So oft hat die Policy gegriffen, seit der Zähler zuletzt zurückgesetzt wurde. Nach einem Neustart des Geräts beginnt er neu.",
    topic: ["it-monitoring", "fortigate-policies"],
  },
  "fortigate.fabric-objekt": {
    term: "Fabric-Objekt",
    text: "Ein Objekt, das die Security Fabric vom Root an die anderen Geräte verteilt. „ja (2/3)“ heißt: auf zwei von drei Geräten als Fabric-Objekt vorhanden.",
    topic: ["it-monitoring", "fortigate-objekte"],
  },
  "fortigate.fabric-sync": {
    term: "Fabric-Sync",
    text: "Ob die Security Fabric ein Objekt an alle Geräte verteilt (synchronisiert) oder ob es nur auf einem Gerät angelegt ist (lokal). „Sync abweichend“ heißt: Inhalt oder Vorhandensein passt nicht über alle Geräte.",
    topic: ["it-monitoring", "fortigate-objekte"],
  },
  "fortigate.unbenutzt-seit": {
    term: "Unbenutzt seit",
    text: "Seit wann die Werkbank das Objekt als unbenutzt sieht. Gezählt wird erst ab dem Einbau dieser Funktion, nicht rückwirkend.",
    topic: ["it-monitoring", "fortigate-unbenutzt"],
  },
  "fortigate.befund-stufe": {
    term: "Stufe eines Befunds",
    text: "Hoch heißt: Die Policy öffnet viel mehr als nötig. Mittel und Hinweis zeigen Dinge, die du prüfen und aufräumen solltest.",
    topic: ["it-monitoring", "fortigate-befunde"],
  },
  "fortigate.ausnahme": {
    term: "Ausnahme",
    text: "Ein Befund, den du bewusst hinnimmst, mit Begründung und Frist. Ändert sich die Policy oder das Objekt, gilt die Ausnahme nicht mehr.",
    topic: ["it-monitoring", "fortigate-befunde"],
  },
  "fortigate.regelwerk": {
    term: "Regelwerk",
    text: "Eure eigenen Vorgaben: wie Policies heißen, gruppiert, beschrieben und geprüft werden. Befunde zeigen Sicherheitslücken, das Regelwerk zeigt, was nicht nach Vorgabe gepflegt ist.",
    topic: ["it-monitoring", "fortigate-regelwerk"],
  },
  "fortigate.altbestand": {
    term: "Altbestand",
    text: "Policies, die seit dem Start der Prüfung weder neu noch geändert sind. Ändert jemand so eine Policy oder ist ihr Review fällig, steht sie unter „Jetzt zu erledigen“.",
    topic: ["it-monitoring", "fortigate-regelwerk"],
  },
  "fortigate.regelart": {
    term: "Regelart",
    text: "Feinregeln erlauben genau das Nötige, Durchleitungen reichen nur weiter, weil woanders fein geprüft wird. Danach richten sich Zusatz im Namen und Protokoll.",
    topic: ["it-monitoring", "fortigate-regelwerk-pflegen"],
  },
  "fortigate.schuetzenswert": {
    term: "Schützenswerte Zone",
    text: "Interfaces oder Zonen, in denen jede erlaubte Verbindung protokolliert werden soll. Fehlt das Protokoll, gibt es einen Befund der Stufe hoch.",
    topic: ["it-monitoring", "fortigate-einrichten"],
  },
  "fortigate.policy-lookup": {
    term: "Policy-Lookup",
    text: "Fragt jedes Gerät auf dem Weg live, welche Policy es für diese Verbindung wählen würde. Nur lesend; weicht das Ergebnis ab, steht es am Gerät.",
    topic: ["it-monitoring", "fortigate-pfad"],
  },
  "fortigate.erwartete-policy": {
    term: "Erwartete Policy",
    text: "Die Policy, die du für diese Verbindung erwartest. Die Analyse sagt je Firewall, ob sie passt, woran es hängt oder welche Policy davor zuerst greift.",
    topic: ["it-monitoring", "fortigate-pfad"],
  },
  "fortigate.warum-keine-policy": {
    term: "Warum keine Policy",
    text: "Alle Policies des Geräts mit dem, was nicht zur Verbindung passt, die mit den wenigsten Abweichungen zuerst. Steht dort meist „Eingang“ oder „Ausgang“, stimmt oft die angenommene Route nicht.",
    topic: ["it-monitoring", "fortigate-pfad"],
  },
  "fortigate.internet-ausgang": {
    term: "Internet-Ausgang",
    text: "Über welche Firewall, welche Policies und mit welchem NAT ein internes Netz ins Internet kommt. Berechnet wie die Pfad-Analyse.",
    topic: ["it-monitoring", "fortigate-pfad"],
  },
  "fortigate.abruf-vergleich": {
    term: "Abrufe vergleichen",
    text: "Zeigt alle Unterschiede zwischen zwei gespeicherten Konfigurationsständen eines Geräts. Ältere Stände fallen nach der Aufbewahrung weg.",
    topic: ["it-monitoring", "fortigate-aenderungen"],
  },
  "netbird.verbunden": {
    term: "Peers verbunden",
    text: "So viele Geräte sind gerade mit dem NetBird-Management verbunden. Routing-Peers verbinden ganze Netze; ist einer offline, fehlt womöglich der Weg in ein Netz.",
    topic: ["it-monitoring", "netbird-uebersicht"],
  },
  "netbird.hinweis": {
    term: "Hinweise",
    text: "Kritisch heißt: Etwas funktioniert nicht oder ist gefährlich offen. Warnungen und Infos zeigen, was du bald prüfen solltest; erledigte Hinweise verschwinden von selbst.",
    topic: ["it-monitoring", "netbird-uebersicht"],
  },
  "netbird.version": {
    term: "Client-Versionen",
    text: "Vergleich mit dem neuesten Release, das der NetBird-Server meldet. Ab zwei Releases Rückstand gibt es eine Warnung.",
    topic: ["it-monitoring", "netbird-uebersicht"],
  },
  "netbird.verlauf": {
    term: "Verbundene Peers",
    text: "Höchstzahl gleichzeitig verbundener Geräte je Tag, aus den Abrufen alle fünf Minuten. Die Werkbank hebt die Werte 90 Tage auf.",
    topic: ["it-monitoring", "netbird-uebersicht"],
  },
  "netbird.komponenten": {
    term: "Server-Komponenten",
    text: "Management prüft die Werkbank über die API, Signal und Relay per TCP-Verbindung zu den Adressen aus der Verwaltung. Der Reverse Proxy zeigt die Zahl der Dienste.",
    topic: ["it-monitoring", "netbird-netze"],
  },
  "netbird.bereich": {
    term: "NetBird-Bereich",
    text: "Ein Bereich fasst Gruppen aus NetBird zusammen, zum Beispiel für die IT oder eine andere Abteilung. Du siehst nur die Bereiche, die für dich freigegeben sind.",
    topic: ["it-monitoring", "netbird-bereiche"],
  },
  "monitoring.bereich_pflegen": {
    term: "Monitoring-Bereich pflegen",
    text: "Mit der Stufe „Pflegen“ änderst du Hostgruppen und Präfixe deines Bereichs. Was du ergänzt, darf zu keinem anderen Bereich gehören; Name und Freigaben ändert, wer im IT-Monitoring „Verwalten“ hat.",
    topic: ["it-monitoring", "zabbix-bereiche"],
  },
  "netbird.bereich_pflegen": {
    term: "Bereich pflegen",
    text: "Wer im Bereich bestätigt, pflegt dessen Gruppen und Präfixe. Was du ergänzt, darf zu keinem anderen Bereich gehören; Name und Rechte ändert die NetBird-Verwaltung.",
    topic: ["it-monitoring", "netbird-bereiche"],
  },
  "netbird.bereich_praefix": {
    term: "Präfix für Gruppen",
    text: "Alle Gruppen, deren Name so beginnt, gehören zum Bereich, auch neue. Diese Gruppen überwacht die Werkbank zugleich auf Änderungen.",
    topic: ["it-monitoring", "netbird-bereiche"],
  },
  "netbird.bereich_policy_praefix": {
    term: "Präfix für Policies",
    text: "Alle Policies, deren Name so beginnt, gehören zum Bereich, auch neue. Die Werkbank überwacht Änderungen an diesen Policies und meldet sie dem Bereich.",
    topic: ["it-monitoring", "netbird-bereiche"],
  },
  "netbird.erreichbar": {
    term: "Erreichbar",
    text: "Ohne Ping heißt erreichbar: Mindestens ein Routing-Peer des Netzes ist verbunden. Mit Ping muss zusätzlich das Testziel im Netz antworten.",
    topic: ["it-monitoring", "netbird-netze"],
  },
  "netz.pruefung": {
    term: "Prüfung",
    text: "Öffentliche Zonen vergleicht der DNS-Abgleich mit dem öffentlichen DNS, interne Zonen mit den internen DNS-Servern aus der Verwaltung. „Ohne Prüfung“ dokumentiert die Zone nur.",
    topic: ["it-bestand", "dns-zonen"],
  },
  "netz.stand": {
    term: "Stand im Abgleich",
    text: "Was der letzte DNS-Abgleich zu diesem Eintrag gefunden hat. „Noch nicht geprüft“ heißt, dass seit dem Anlegen kein Lauf war.",
    topic: ["it-bestand", "dns-abgleich"],
  },
  "netz.zweck": {
    term: "Zweck einer Adresse",
    text: "Wofür eine öffentliche Adresse genutzt wird, etwa NAT auf einen internen Dienst oder VPN. Nicht eingetragene Adressen eines Blocks gelten als frei.",
    topic: ["it-bestand", "oeffentliche-ips"],
  },
  "netz.ptr": {
    term: "Reverse-Eintrag (PTR)",
    text: "Sagt, welcher Name zu einer Adresse gehört; wichtig etwa für Mailserver. Die Werkbank liest ihn aus einer Reverse-Zone, wenn du sie unter DNS-Zonen pflegst.",
    topic: ["it-bestand", "oeffentliche-ips"],
  },
  "netz.firewall": {
    term: "Firewall",
    text: "Wo die FortiGates die Adresse nutzen: als VIP, im IP-Pool für ausgehende Verbindungen oder als eigene Adresse. Die Werkbank liest das nur aus dem jüngsten Abruf und ändert nichts.",
    topic: ["it-bestand", "oeffentliche-ips"],
  },
  "netz.zustaendig": {
    term: "Software und Zuständige",
    text: "Wer für die Software an dieser Adresse zuständig ist, kommt aus den Zuständigkeiten der gewählten Software. Die Personen siehst du, wenn du den IT-Bestand oder die Software lesen darfst.",
    topic: ["it-bestand", "oeffentliche-ips"],
  },
  "netz.fremde_adressen": {
    term: "Außerhalb eurer Blöcke",
    text: "Namen eurer öffentlichen Zonen, die auf Adressen zeigen, die nicht euch gehören. Bestätige sie einmal, dann sind sie erledigt, bis sich Name oder Adresse ändern.",
    topic: ["it-bestand", "oeffentliche-ips"],
  },
  "netz.bereich": {
    term: "Pflegebereich",
    text: "Der Bereich legt fest, wer Netze, VLANs, Racks und Geräte pflegen darf, und ist Pflicht, sobald es einen gibt. Lesen dürfen sie alle mit dem Recht „Netz“ oder „Racks & Kabel“.",
    topic: ["it-bestand", "netz-bereiche"],
  },
  "netz.uebergeordnet": {
    term: "Übergeordnetes Netz",
    text: "Es fasst mehrere Netze zusammen und zeigt, was dazwischen frei ist. Adressen trägst du nur in den Netzen darin ein.",
    topic: ["it-bestand", "netze-gliedern"],
  },
  "netz.vlan": {
    term: "VLAN",
    text: "Ein VLAN trennt mehrere Netze auf denselben Kabeln und Switches, erkannt an einer Nummer von 1 bis 4094. „Überall“ heißt: Es ist an allen Standorten dasselbe.",
    topic: ["it-bestand", "vlans"],
  },
  "racks.he": {
    term: "Höheneinheit (HE)",
    text: "So wird die Höhe im Rack gezählt, 1 HE sind rund 4,5 cm, unten ist HE 1. Halbe gehen auch: 12,5 heißt ab der oberen Hälfte von HE 12.",
    topic: ["it-bestand", "racks"],
  },
  "racks.platz": {
    term: "Platz am Stück",
    text: "Die größte Lücke im Rack, in der vorn und hinten nichts sitzt. Einzelne freie Höheneinheiten dazwischen zählen nicht zusammen.",
    topic: ["it-bestand", "racks"],
  },
  "racks.raumansicht": {
    term: "Ansicht der Racks",
    text: "Zum Umsetzen ein Gerät ziehen, auch in ein anderes Rack hier im Raum. HE heißt Höheneinheit: 1 HE sind rund 4,5 cm, unten ist HE 1.",
    topic: ["it-bestand", "racks"],
  },
  "racks.name": {
    term: "Name des Racks",
    text: "Die Werkbank schlägt das Präfix für die Art des Raums und die nächste Nummer über alle Standorte vor. Das Präfix änderst du in den Stammdaten des IT-Bestands unter „Nummernkreise“.",
    topic: ["it-bestand", "racks"],
  },
  "racks.aktiv": {
    term: "Aktiv oder passiv",
    text: "Aktive Geräte haben eigene Technik mit Firmware, Wartung und IP-Adressen, passive nicht. Es ergibt sich aus der Art, bei Steckdosenleisten aus dem Netzwerkanschluss; nur bei „Sonstiges“ wählst du es selbst.",
    topic: ["it-bestand", "rack-geraet-pflegen"],
  },
  "racks.rolle": {
    term: "Rolle eines Infrastruktur-Geräts",
    text: "Welche Aufgabe das Gerät hat, zum Beispiel Core-Switch oder Backup-Server; mit Zugriffsrechten hat das nichts zu tun. Neue Rollen legst du unter „Rack-Modelle“ oder gleich am Gerät an.",
    topic: ["it-bestand", "rack-geraet-pflegen"],
  },
  "racks.zusammengelegt": {
    term: "Zusammengelegte Modelle",
    text: "Unter diesen Namen finden „Aus NetBox holen“ und CSV-Dateien weiter dieses Modell. Trennen bringt das alte Modell samt seinen früheren Geräten zurück.",
    topic: ["it-bestand", "rack-modelle"],
  },
  "racks.bereich": {
    term: "Bereich bei Racks",
    text: "Der Bereich legt fest, wer das Rack oder Gerät pflegen darf, und ist Pflicht, sobald es Bereiche gibt. Es sind dieselben wie bei den Netzen; lesen dürfen alle mit dem Recht „Racks & Kabel“.",
    topic: ["it-bestand", "netz-bereiche"],
  },
  "racks.gemeinsam": {
    term: "Gemeinsam genutzt",
    text: "Für passive Geräte wie Blenden oder Patchfelder, für die niemand eigens zuständig ist: Ändern darf sie, wer irgendeinen Bereich pflegt. Solange etwas darin steckt, baut sie nur aus, wer „Racks & Kabel“ verwaltet.",
    topic: ["it-bestand", "netz-bereiche"],
  },
  "racks.raumart": {
    term: "Art des Raums",
    text: "Nur in einem Serverraum oder Etagenverteiler lassen sich Racks anlegen, und solange eins dort steht, bleibt es dabei. Name und Nutzung solcher Räume sehen alle, die „Standorte“ lesen dürfen, von Fluren und Büros nur die Nummer.",
    topic: ["it-bestand", "raeume-einzeichnen"],
  },
  "racks.ohneRack": {
    term: "Ohne Rack im Raum",
    text: "Für Geräte, die im Büro oder an der Wand sind statt in einem Rack. Vom Raum kommen Standort und VLANs, und ein Kabel darf auch in einen anderen Raum am selben Standort führen.",
    topic: ["it-bestand", "rack-ohne-rack"],
  },
  "racks.weg": {
    term: "Weg",
    text: "Alle Stationen vom einen Ende bis zum anderen, auch durch Patchfelder und feste Leitungen in andere Räume. An einem Switch oder Server endet der Weg.",
    topic: ["it-bestand", "rack-kabel"],
  },
  "racks.kabelnummer": {
    term: "Kabelnummer",
    text: "Neue Kabel bekommen beim Verbinden die nächste Nummer, Kupfer und LWL zählen getrennt. Klebst du sie auf das Kabel, findest du es hier wieder.",
    topic: ["it-bestand", "rack-kabel"],
  },
  "racks.kassette": {
    term: "Kassette",
    text: "Eine Kassette ist ein Patchkabel, das sich im Rahmen aufrollt. Die Nummer bleibt gleich, auch wenn du sie trennst oder umsteckst.",
    topic: ["it-bestand", "rack-kassetten"],
  },
  "racks.stromweg": {
    term: "Stromversorgung",
    text: "Welche Geräte an einer USV hängen, auch über Steckdosenleisten. Die Werkbank liest das aus den eingetragenen Stromkabeln.",
    topic: ["it-bestand", "rack-strom"],
  },
  "racks.stromrichtung": {
    term: "Stromrichtung",
    text: "Über den Eingang bekommt eine Steckdosenleiste oder USV Strom, über den Ausgang gibt sie ihn weiter. Damit findet die Werkbank den Weg bis zur USV.",
    topic: ["it-bestand", "rack-strom"],
  },
  "racks.kabelverlauf": {
    term: "Kabel in der Zeichnung",
    text: "Wie die Kabel im Rack wirklich liegen, weiß die Werkbank nicht, der Verlauf ist nur schematisch. Verlässlich sind die beiden Enden.",
    topic: ["it-bestand", "rack-kabel"],
  },
  "racks.verbindung": {
    term: "Verbindung",
    text: "Der ganze Weg von einem Gerät zum anderen, auch wenn mehrere Patchkabel und feste Leitungen dazwischenliegen. Nach Gerät oder Raum gruppiert steht sie an beiden Enden.",
    topic: ["it-bestand", "rack-kabel"],
  },
  "racks.teil-der-verbindung": {
    term: "Teil der Verbindung",
    text: "Was das Kabel über Patchfelder und feste Leitungen hinweg verbindet: vom ersten bis zum letzten Gerät, auch bis zur Dose oder zum Access Point.",
    topic: ["it-bestand", "rack-kabel"],
  },
  "racks.auffaellig": {
    term: "Auffällig",
    text: "Die Faser dämpft viel stärker oder ist deutlich kürzer oder länger als die übrigen im selben Protokoll. Das ist nur ein Hinweis zum Nachsehen, über „bestanden“ entscheidet das Messgerät.",
    topic: ["it-bestand", "rack-kabel"],
  },
  "racks.fasertyp": {
    term: "Fasertyp",
    text: "Singlemode (OS) und Multimode (OM) passen nicht zusammen: Auf einem Weg muss alles vom selben Typ sein, auch die Module in den Geräten. Die Werkbank warnt, wenn sich beide treffen.",
    topic: ["it-bestand", "rack-kabel"],
  },
  "racks.reichweite": {
    term: "Was die Leitung schafft",
    text: "Aus Länge, Dämpfung und Fasertyp geschätzt, immer für ein Faserpaar. Es ersetzt keine Abnahme, und ob deine Module zur Faser passen, prüfst du am Gerät.",
    topic: ["it-bestand", "rack-kabel"],
  },
  "racks.pruefprotokoll": {
    term: "Prüfprotokoll",
    text: "Der Messbericht zur verlegten Leitung, als PDF oder Bild. Aus PDFs vieler Messgeräte liest die Werkbank Datum und Messwerte; je Nummer zählt der jüngste Bericht.",
    topic: ["it-bestand", "rack-kabel"],
  },
  "racks.strecke": {
    term: "Feste Leitung",
    text: "Verlegt zwischen zwei Patchfeldern, meist in verschiedenen Räumen. Du trägst sie einmal ein, danach steckst du nur noch vorn am Patchfeld.",
    topic: ["it-bestand", "rack-kabel"],
  },
  "racks.steckerform": {
    term: "Steckerform",
    text: "Strom: Stifte heißen Eingang, Schlitze oder Löcher Ausgang; bei anderen Formen wählst du die Richtung selbst. LWL: In einen Schacht (SFP, QSFP) kommt erst ein Modul, in eine Buchse (LC, SC, ST, E2000, MPO) direkt das Kabel.",
    topic: ["it-bestand", "rack-geraet-pflegen"],
  },
  "racks.poe": {
    term: "PoE",
    text: "Strom über das Netzwerkkabel. Am Switch wählst du „liefert“, an Geräten wie Access Points „braucht“; passt es beim Verbinden nicht zusammen, sagt dir die Werkbank Bescheid.",
    topic: ["it-bestand", "rack-geraet-pflegen"],
  },
  "racks.port-vlan": {
    term: "Untagged und tagged",
    text: "Untagged ist das eine VLAN, in dem Geräte ohne eigene Einstellung landen. Tagged VLANs gibt der Anschluss mit ihrer Nummer gekennzeichnet weiter, meist zu anderen Switches.",
    topic: ["it-bestand", "vlans"],
  },
  "racks.vlan-abgleich": {
    term: "Eingetragen und gelesen",
    text: "Eingetragen ist, was in der Werkbank steht, gelesen, was der Switch meldet; gestrichelt ist gelesen, aber noch nicht eingetragen. Von selbst übernommen wird nur an Switches, die du darauf umgestellt hast.",
    topic: ["it-bestand", "vlan-abgleich"],
  },
  "racks.vlan-herkunft": {
    term: "Vom Switch, festgehalten, RADIUS",
    text: "Nach dem Umstellen steht Gelesenes von selbst am Anschluss, Änderungen findest du im Verlauf. Festgehaltene Anschlüsse bleiben, wie sie sind, und melden sich, wenn der Switch abweicht.",
    topic: ["it-bestand", "vlans-automatisch"],
  },
  "racks.vlan-uplink": {
    term: "VLAN 1 über den Uplink",
    text: "Der Switch führt alles in VLAN 1, erst der Switch darüber steckt es in das richtige VLAN. Die Werkbank findet es über das eingetragene Kabel und zeigt es dir am Anschluss.",
    topic: ["it-bestand", "vlans-automatisch"],
  },
  "racks.vlan-quelle": {
    term: "VLANs lesen aus",
    text: "Der Zabbix-Host oder FortiSwitch, der die VLANs dieses Switches meldet. Bei gleicher Seriennummer verknüpft ihn die Werkbank selbst, sonst wählst du.",
    topic: ["it-bestand", "vlan-abgleich"],
  },
  "racks.ap-platz": {
    term: "Platz eines Access Points",
    text: "Die Stelle, an der ein Access Point hängt, mit Name, Bereich und Anschluss. Der Platz bleibt, auch wenn das Gerät dort getauscht wird.",
    topic: ["it-bestand", "access-points"],
  },
  "racks.ap-geraet": {
    term: "Gerät an einem Platz",
    text: "Der Access Point selbst, erkannt an seiner Seriennummer. Tauschst du ihn, bleiben Name, Lage, Anschluss und Verlauf des Platzes.",
    topic: ["it-bestand", "access-points"],
  },
  "racks.ap-neu": {
    term: "Access Points ohne Platz",
    text: "Access Points, die eine FortiGate meldet und die noch auf keinem Grundriss stehen. Der Ort ist die Etage, auf der du sie einzeichnest.",
    topic: ["it-bestand", "access-points"],
  },
  "racks.ap-standort": {
    term: "Standort einer Firewall",
    text: "Sagt, an welchen Standorten die Access Points einer Firewall hängen: nach ihrem Rack, nach schon eingezeichneten Access Points oder von dir gewählt. Einzeichnen kannst du trotzdem überall.",
    topic: ["it-bestand", "access-points"],
  },
  "racks.ap-switch": {
    term: "Switch-Anschluss",
    text: "Kommt aus den eingetragenen Kabeln und festen Leitungen, nicht aus der FortiGate. „kein Switch“ heißt: Ab dem Patchfeld fehlt noch ein Kabel.",
    topic: ["it-bestand", "access-points"],
  },
  "racks.ap-ssid": {
    term: "SSID, Bridge und Tunnel",
    text: "Eine SSID ist der Name eines WLANs. Bei „Bridge“ gehen die Geräte direkt am Switch-Anschluss ins Netz, dort muss das VLAN anliegen; bei „Tunnel“ laufen sie über die FortiGate.",
    topic: ["it-bestand", "access-points-wlan"],
  },
  "racks.ap-vlans": {
    term: "VLANs am Anschluss",
    text: "Vergleicht, welche VLANs der Access Point braucht, mit dem, was zuletzt am Switch gelesen wurde. Geprüft wird nur dieser Anschluss, nicht der Weg dahinter.",
    topic: ["it-bestand", "access-points-wlan"],
  },
  "racks.ap-radius": {
    term: "VLANs über RADIUS",
    text: "Bei der Anmeldung kann der RADIUS-Server jedem Gerät ein eigenes VLAN zuweisen. Was er vergibt, kann die Werkbank nicht lesen, deshalb hinterlegst du es hier.",
    topic: ["it-bestand", "access-points-wlan"],
  },
  "racks.gefunden": {
    term: "Gefundene Geräte",
    text: "FortiGates und Switches, die das IT-Monitoring kennt, die aber noch nicht unter „Infrastruktur“ stehen. Erkannt werden sie an der Seriennummer.",
    topic: ["it-bestand", "gefundene-geraete"],
  },
  "racks.netzplan": {
    term: "Topologie",
    text: "Eine Verbindung ist eingetragen (als Kabel), gelesen (der Switch meldet seinen Nachbarn) oder beides. Gelesenes ändert deine Einträge nie von selbst.",
    topic: ["it-bestand", "topologie"],
  },
  "racks.netzplan-internet": {
    term: "Internet im Netzplan",
    text: "Gelesen aus den Standardrouten der FortiGate: Führt eine über eine WAN-Schnittstelle, ist das ein eigener Ausgang. Ob die Leitung gerade steht, zeigt der Plan nicht.",
    topic: ["it-bestand", "topologie"],
  },
  "racks.netzplan-ausfall": {
    term: "Fällt es aus",
    text: "Berechnet aus den bekannten Verbindungen: wer keinen Weg mehr zur Firewall hat. Die Angabe ist nur so gut wie die Leitungen im Plan.",
    topic: ["it-bestand", "topologie"],
  },
  "racks.netzplan-ha": {
    term: "HA-Verbund",
    text: "Mehrere FortiGates, die sich ersetzen. Fällt eine aus, übernimmt die andere, wenn alles auch an ihr hängt.",
    topic: ["it-bestand", "topologie"],
  },
  "racks.netzplan-raum": {
    term: "Ausfall eines Raums",
    text: "Gerechnet ist, dass alle Switches und Firewalls darin zugleich ausfallen, zum Beispiel ohne Strom. Feste Leitungen, die nur hindurchführen, zählen als heil.",
    topic: ["it-bestand", "topologie"],
  },
  "racks.cluster": {
    term: "HA-Cluster",
    text: "Mehrere FortiGates, die zusammen wie eine arbeiten und sich dieselben Adressen teilen. Erkannt wird er von selbst, wenn bei jedem Knoten die Seriennummer eingetragen ist.",
    topic: ["it-bestand", "rack-geraet-pflegen"],
  },
  "racks.stack": {
    term: "Stack",
    text: "Mehrere Switches, die zusammen wie einer arbeiten und über eine Adresse erreichbar sind. Der Master steuert die anderen; die Nummer ist die, die am Switch eingestellt ist.",
    topic: ["it-bestand", "rack-geraet-pflegen"],
  },
  "racks.adressen": {
    term: "Adressen eines Geräts",
    text: "Die Namen kommen aus den DNS-Zonen und ändern sich mit ihnen, du trägst sie hier nicht ein. Die Verwaltungsadresse ist die, über die du das Gerät einrichtest.",
    topic: ["it-bestand", "rack-geraet-pflegen"],
  },
  "racks.eigene-felder": {
    term: "Eigene Felder",
    text: "Zusätzliche Angaben zu euren Geräten, etwa eine Support-Nummer. Lesen können sie alle mit dem Recht „Racks & Kabel“, darum keine Zugangsdaten.",
    topic: ["it-bestand", "rack-modelle"],
  },
  "austausch.kennung": {
    term: "Kennung",
    text: "Die feste Nummer eines Eintrags wie „R-12“. Lass sie in der Datei stehen, dann erkennt die Werkbank ihn beim Import wieder, auch wenn du ihn umbenennst.",
    topic: ["it-bestand", "import-export"],
  },
  "netz.dhcp": {
    term: "DHCP-Bereich",
    text: "Adressen, die der DHCP-Server von selbst verteilt. Die Werkbank schlägt sie nicht als frei vor.",
    topic: ["it-bestand", "ip-adressen"],
  },
  "netz.hinweis": {
    term: "Nicht eingetragen, aber genutzt",
    text: "Das DNS, Zabbix oder eine FortiGate nennt die Adresse, sie ist aber nicht vergeben oder noch ohne Gerät. Übernimm sie oder räum den alten Eintrag dort auf.",
    topic: ["it-bestand", "ip-adressen"],
  },
  "netz.spf_abfragen": {
    term: "DNS-Abfragen im SPF",
    text: "So viele Namen muss ein Empfänger nachschlagen, um den SPF-Eintrag zu prüfen. Bei mehr als 10 gilt der ganze Eintrag als fehlerhaft.",
    topic: ["it-bestand", "dns-zonen"],
  },
  "netz.ttl": {
    term: "TTL",
    text: "Wie lange andere eine Antwort zwischenspeichern dürfen, in Sekunden. Einträge ohne eigene TTL nutzen die der Zone.",
    topic: ["it-bestand", "dns-zonen"],
  },
  "netz.ttl_geschaetzt": {
    term: "Geschätzte TTL",
    text: "Der zuständige Nameserver hat die TTL nicht genannt. Der Wert kommt aus einem Zwischenspeicher und kann nur die Restzeit sein, die echte TTL ist dann höher.",
    topic: ["it-bestand", "dns-abgleich"],
  },
  "netbird.pruefung": {
    term: "Prüfung der Richtlinien",
    text: "Die Werkbank sucht in den Richtlinien nach zu weiten Freigaben, leeren Gruppen und lange ausgeschalteten Regeln. Kritisch ist „All“ zu „All“ auf allen Ports.",
    topic: ["it-monitoring", "netbird-richtlinien"],
  },
  "netbird.setupkey": {
    term: "Setup-Key",
    text: "Schlüssel, mit dem sich ein Gerät ohne Benutzer bei NetBird anmeldet. Läuft er ab, lassen sich damit keine neuen Geräte mehr anmelden.",
    topic: ["it-monitoring", "netbird-richtlinien"],
  },
  "netbird.posture": {
    term: "Posture Check",
    text: "Bedingung, die ein Gerät erfüllen muss, bevor eine Richtlinie greift. Beispiel: eine Mindestversion des Clients.",
    topic: ["it-monitoring", "netbird-richtlinien"],
  },
  "netbird.geaendert": {
    term: "Geändert",
    text: "Letzte Änderung laut Ereignisprotokoll oder, falls dort nichts steht, laut Abgleich der Werkbank. Ältere Änderungen kennt die Werkbank nicht.",
    topic: ["it-monitoring", "netbird-richtlinien"],
  },
  "netbird.ereignisse": {
    term: "Ereignisprotokoll",
    text: "Was in NetBird geändert wurde, wann und von wem. Die Werkbank behält die Einträge 90 Tage; „System“ heißt, NetBird nennt keine Person.",
    topic: ["it-monitoring", "netbird-richtlinien"],
  },
  "netbird.ziele": {
    term: "Erreichbare Ziele",
    text: "Gruppen, Netze und Peers, die dieses Gerät laut den eingeschalteten Richtlinien erreichen darf, mit Protokoll und Ports.",
    topic: ["it-monitoring", "netbird-peers"],
  },
  "netbird.servergruppen": {
    term: "Server-Gruppen",
    text: "Gruppen in NetBird, in denen Server stehen. Greift eine Richtlinie ohne Posture Check auf sie zu, zeigt die Prüfung eine Warnung.",
    topic: ["it-monitoring", "netbird-einrichten"],
  },
  "netbird.crowdsec": {
    term: "CrowdSec",
    text: "Weist Anfragen von bekannten Angreifern am Reverse Proxy ab. „Beobachten“ lässt sie durch und vermerkt nur, dass sie abgewiesen worden wären.",
    topic: ["it-monitoring", "netbird-netze"],
  },
  "netbird.abgewiesen": {
    term: "Abgewiesen 24 h",
    text: "Anfragen der letzten 24 Stunden, die CrowdSec bei diesem Dienst abgewiesen hat, laut Zugriffsprotokoll von NetBird. „wären“ zählt die im Modus „beobachten“.",
    topic: ["it-monitoring", "netbird-netze"],
  },
  "netbird.ohne_crowdsec": {
    term: "Bewusst ohne CrowdSec",
    text: "Öffentliche Dienste ohne CrowdSec bekommen eine Warnung. Trag hier die ein, bei denen das gewollt ist, etwa die Anmeldeseite.",
    topic: ["it-monitoring", "netbird-einrichten"],
  },
  "netbird.ueberwacht": {
    term: "Überwacht",
    text: "Die Gruppen der NetBird-Bereiche und Policies mit Präfix eines Bereichs oder einer dieser Gruppen. Nur ihre Änderungen erkennt, meldet und protokolliert die Werkbank.",
    topic: ["it-monitoring", "netbird-gruppen"],
  },
  "netbird.fremde_gruppe": {
    term: "Fremde Gruppe",
    text: "Eine überwachte Policy nutzt eine Gruppe ohne Präfix oder „All“. Das kann Zugriff für Geräte öffnen, die nicht dazugehören.",
    topic: ["it-monitoring", "netbird-gruppen"],
  },
  "netbird.ereignisse_zeitraum": {
    term: "Ereignisse im Zeitraum",
    text: "Alles, was NetBird zwischen dem letzten Abruf und dieser Änderung zu der Gruppe oder Policy und den betroffenen Geräten protokolliert hat, auch wenn die Werkbank daraus keinen Auslöser ableiten konnte.",
    topic: ["it-monitoring", "netbird-gruppen"],
  },
  "netbird.von_hand": {
    term: "Von Hand",
    text: "Die Gruppe hat das Präfix, kommt aber nicht über SCIM aus Entra. Mitglieder pflegt hier jemand direkt in NetBird.",
    topic: ["it-monitoring", "netbird-gruppen"],
  },
  "netbird.ausfallweg": {
    term: "Ausfallweg",
    text: "Wie viele Routing-Peers des Netzes verbunden sind. Ist es nur einer, fehlt der Ausfallweg.",
    topic: ["it-monitoring", "netbird-netze"],
  },
  "netbird.http": {
    term: "HTTP-Antwort",
    text: "Antwort auf den HTTPS-Abruf der Werkbank. Weiterleitungen zur Anmeldung zählen als Antwort, Fehler ab 500 oder keine Antwort nicht.",
    topic: ["it-monitoring", "netbird-netze"],
  },
  "netbird.verfuegbarkeit": {
    term: "Verfügbarkeit der Dienste",
    text: "Anteil der HTTPS-Abrufe der letzten 30 Tage mit Antwort. Gezählt wird erst ab Einrichtung der Prüfung.",
    topic: ["it-monitoring", "netbird-netze"],
  },
  "netbird.ablauf_melden": {
    term: "Ablauf der Anmeldung melden",
    text: "Läuft die Anmeldung eines Geräts in sieben Tagen ab, gibt es einen Hinweis. Ist das aus, siehst du ihn nur bei den Peers, ohne Glocke, Mail oder Push.",
    topic: ["it-monitoring", "netbird-einrichten"],
  },
  "netbird.anmeldung": {
    term: "Anmeldung bis",
    text: "Geräte mit Benutzerkonto müssen sich nach der eingestellten Zeit neu anmelden. Sieben Tage vorher gibt es einen Hinweis, in der Glocke nur, wenn das in der Verwaltung eingeschaltet ist.",
    topic: ["it-monitoring", "netbird-peers"],
  },
  "netbird.bestand": {
    term: "IT-Bestand",
    text: "Gerät im IT-Bestand mit gleichem Hostnamen. Das ist nur ein Hinweis, keine feste Zuordnung.",
    topic: ["it-monitoring", "netbird-peers"],
  },
  "netbird.token": {
    term: "API-Token",
    text: "Token eines Dienstkontos in NetBird mit Leserecht. Die Werkbank speichert es verschlüsselt und zeigt es nie wieder an.",
    topic: ["it-monitoring", "netbird-einrichten"],
  },
  "netbird.ping": {
    term: "Ping in die Netze",
    text: "Prüft echte Erreichbarkeit der Netze über ein Testziel. Dafür braucht der Server der Werkbank selbst einen NetBird-Peer.",
    topic: ["it-monitoring", "netbird-einrichten"],
  },
  "fortigate.verwendet": {
    term: "Verwendet",
    text: "So oft steht das Objekt direkt in Policies und Gruppen, über alle Geräte. Policies, die es über eine Gruppe nutzen, stehen in der Detailansicht.",
    topic: ["it-monitoring", "fortigate-objekte"],
  },
  "fortigate.aufbewahrung": {
    term: "Aufbewahrung der FortiGate-Daten",
    text: "So lange bleiben Abrufe und Konfigurationsstände gespeichert, danach löscht die Werkbank sie. Der jüngste Stand je Gerät bleibt immer.",
    topic: ["it-monitoring", "fortigate-einrichten"],
  },
  // IT-Budget
  "budget.ansprechpartner": {
    term: "Ansprechpartner",
    text: "Personen oder Teams beim Partner und wofür sie zuständig sind. Der Hauptkontakt gilt für alle Verträge ohne eigenen Ansprechpartner.",
    topic: ["it-budget", "partner"],
  },
  "budget.geplant": {
    term: "Geplant",
    text: "Was für das gewählte Jahr eingeplant ist, als Bruttobetrag: Fixkosten und geplant zusätzlich. Ungeplante Posten haben keinen Plan.",
    topic: ["it-budget", "begriffe"],
  },
  "bestand.raeume_zeigen": {
    term: "Technik und Büro",
    text: "„Technik“ sind Serverräume und Etagenverteiler, alles andere ist „Büro & übrige“, auch die Flure. Die Auswahl gilt für Grundriss, Liste und die Zahlen im Baum.",
    topic: ["it-bestand", "standorte"],
  },
  "bestand.grundriss_ausrichtung": {
    term: "Ausrichtung des Grundrisses",
    text: "Dreht den Grundriss beim Anzeigen in Vierteldrehungen, etwa wenn er hochkant eingescannt ist. Räume und Plätze drehen mit, das Bild bleibt unverändert.",
    topic: ["it-bestand", "raeume-einzeichnen"],
  },
  "bestand.einrasten": {
    term: "Einrasten",
    text: "Ecken und Seiten eines Raums springen an die Räume daneben, wenn sie nah genug sind. Schalte es aus, wenn du etwas ganz frei setzen willst.",
    topic: ["it-bestand", "raeume-einzeichnen"],
  },
  "bestand.geraet-platz": {
    term: "Gerät im Raum",
    text: "Geräte, die direkt in einem Raum oder Flur stehen, zum Beispiel Drucker oder Displays. Setzt du eins in einen anderen Raum, ändert sich der Raum auch am Gerät.",
    topic: ["it-bestand", "geraete-im-grundriss"],
  },
  "bestand.rechtwinklig": {
    term: "Rechtwinklig",
    text: "Alle Seiten bleiben waagerecht oder senkrecht, und der kleine Punkt auf einer Wand verschiebt die ganze Wand. Schalte es aus, wenn du schräge Wände brauchst.",
    topic: ["it-bestand", "raeume-einzeichnen"],
  },
  "bestand.vorgang-ticket": {
    term: "Tickets am Vorgang",
    text: "Verknüpfte Tickets zeigen, woher ein Verleih, eine Ausgabe, eine Rückgabe oder ein Eintritt kommt. Im Ticket stehen dazu interne Notizen, zum Beispiel wenn alles zurück ist.",
    topic: ["it-bestand", "tickets-am-vorgang"],
  },
  "tickets.bestand-vorgaenge": {
    term: "Vorgänge im IT-Bestand",
    text: "Verleihe, Ausgaben, Rückgaben und Eintritte, die mit diesem Ticket verknüpft sind, mit ihrem Stand. Mit Rechten im IT-Bestand legst du sie hier direkt an.",
    topic: ["it-bestand", "tickets-am-vorgang"],
  },
  "bestand.pool": {
    term: "Pool-Arbeitsplatz",
    text: "Ein Arbeitsplatz, der absichtlich keiner Stelle gehört, etwa beim Desk-Sharing oder für Gäste. Er hat einen Zweck aus den Stammdaten und zählt nicht als frei.",
    topic: ["it-bestand", "arbeitsplaetze"],
  },
  "budget.interne-nummer": {
    term: "Interne Rechnungsnummer",
    text: "Die Nummer, unter der die Buchhaltung die Rechnung führt. Es gibt sie nur einmal; ihren Aufbau legt der Budgetverwalter in den Einstellungen fest.",
    topic: ["it-budget", "rechnungen"],
  },
  "budget.betrag": {
    term: "Netto oder Brutto",
    text: "Trag den Betrag so ein, wie er dir vorliegt; den anderen Wert rechnet die Werkbank aus dem Steuersatz. Fürs Budget zählt immer das Brutto.",
    topic: ["it-budget", "begriffe"],
  },
  "budget.ist": {
    term: "Ist",
    text: "Summe der gebuchten Rechnungen.",
    topic: ["it-budget", "begriffe"],
  },
  "budget.offener-rest": {
    term: "Offener Betrag",
    text: "Was für den Posten im Geschäftsjahr erwartet ist, minus die schon erfassten Rechnungen, auch die noch zu prüfenden. Gleich ihn mit dem Beleg ab.",
    topic: ["it-budget", "rechnungen"],
  },
  "budget.noch-frei": {
    term: "Noch frei",
    text: "Geplant minus alle Rechnungen des Jahres, gebuchte und solche „zu prüfen“. Reicht der Plan nicht, steht dort, wie viel darüber liegt.",
    topic: ["it-budget", "begriffe"],
  },
  "budget.hochrechnung": {
    term: "Hochrechnung",
    text: "Womit du bis zum Jahresende sicher rechnen musst: gebuchte Rechnungen, Rechnungen „zu prüfen“ und die Zahlungen laufender Verträge, die nach heute noch fällig werden. Liegt sie über dem Plan, wird sie rot.",
    topic: ["it-budget", "begriffe"],
  },
  "budget.anteil": {
    term: "Anteil am Vertrag",
    text: "Wie sich die Kosten eines Vertrags auf seine Budgetposten verteilen. Ohne eigene Anteile im Verhältnis der erwarteten Kosten der Posten.",
    topic: ["it-budget", "begriffe"],
  },
  "budget.erwartet": {
    term: "Erwartet",
    text: "Womit du bis zum Jahresende rechnest: je Posten das Höhere aus Plan und Sicherem (gebucht, zu prüfen, fällige Vertragszahlungen). Anders als die Hochrechnung zählt so auch der offene Rest geplanter Posten.",
    topic: ["it-budget", "begriffe"],
  },
  "budget.puffer": {
    term: "Puffer",
    text: "Was vom Rahmen für Ungeplantes bleibt: Rahmen minus Fixkosten und geplant zusätzlich. Ungeplante Posten zehren ihn auf.",
    topic: ["it-budget", "begriffe"],
  },
  "budget.spielraum": {
    term: "Spielraum",
    text: "Rahmen minus Erwartet. Ist er negativ, liegst du voraussichtlich um diesen Betrag über dem Rahmen.",
    topic: ["it-budget", "begriffe"],
  },
  "budget.planart": {
    term: "Planart",
    text: "Ob ein Budgetposten zu den Fixkosten gehört, zusätzlich eingeplant war oder ungeplant im laufenden Jahr dazukam. Die Werkbank schlägt sie beim Anlegen vor, du kannst sie ändern.",
    topic: ["it-budget", "begriffe"],
  },
  "budget.berechnet": {
    term: "Berechnet",
    text: "Plan, den die Werkbank rechnet: bei Fixkosten mit Vertrag aus dessen Zahlungen im Jahr (nach Anteil), sonst aus dem Betrag am Budgetposten. Weißt du es besser, planst du abweichend und nennst den Grund.",
    topic: ["it-budget", "jahresplanung"],
  },
  "budget.rahmen": {
    term: "Rahmen",
    text: "Der feste Betrag, den das IT-Budget in einem Geschäftsjahr ausgeben darf. Er gilt weiter, bis der Budgetverwalter für ein späteres Jahr einen anderen einträgt.",
    topic: ["it-budget", "begriffe"],
  },
  "budget.ausschoepfung": {
    term: "Ausschöpfung",
    text: "Wie viel vom Geplanten schon ausgegeben ist: Ist geteilt durch Geplant. Vergleich sie mit den vergangenen Monaten des Jahres.",
    topic: ["it-budget", "auswertung"],
  },
  "budget.vergleich": {
    term: "Vergleich mit einem früheren Jahr",
    text: "Ist dieses Jahres gegen das Ist des Vergleichsjahres im selben Zeitraum, also bis zum selben Tag. So zählen nur gleich lange Abschnitte.",
    topic: ["it-budget", "auswertung"],
  },
  "budget.jahresvergleich": {
    term: "Jahresvergleich",
    text: "Je Konto oder Art ein Wert pro gewähltem Jahr. Vergangene Jahre zeigen das Ist, laufende und künftige die erwarteten Kosten, außer du wählst „Bis heute“.",
    topic: ["it-budget", "auswertung"],
  },
  "budget.avv": {
    term: "AVV (Auftragsverarbeitungsvertrag)",
    text: "Vertrag, den wir brauchen, wenn ein Partner für uns personenbezogene Daten verarbeitet. „AVV fehlt“ zählt laufende Verträge, bei denen er noch nicht vorliegt.",
    topic: ["it-budget", "vertraege"],
  },
  "budget.kuendigungstermin": {
    term: "Kündigungstermin",
    text: "Spätester Tag zum Kündigen: Laufzeitende minus Kündigungsfrist. Ist er vorbei, gilt der Termin der nächsten Laufzeit.",
    topic: ["it-budget", "vertraege"],
  },
  "budget.verlaengerung": {
    term: "Wenn nicht gekündigt",
    text: "Was passiert, wenn niemand rechtzeitig kündigt: Der Vertrag verlängert sich um die eingetragene Verlängerung.",
    topic: ["it-budget", "vertraege"],
  },
  // IT-Projekte
  "projekte.veranschlagt": {
    term: "Veranschlagt",
    text: "Das Budget, das für das Projekt freigegeben ist, als Bruttobetrag.",
    topic: ["it-projekte", "budget"],
  },
  "projekte.ist": {
    term: "Ist (Projekt)",
    text: "Summe der gebuchten Rechnungen auf den Budgetposten des Projekts.",
    topic: ["it-projekte", "budget"],
  },
  "projekte.module": {
    term: "Module (Projekt)",
    text: "Was dieses Projekt braucht, zum Beispiel Budget oder Nachweise. Ein ausgeschaltetes Modul verschwindet als Reiter, seine Daten bleiben erhalten.",
    topic: ["it-projekte", "rechte"],
  },
  "projekte.mitglieder": {
    term: "Mitglieder und Rechte",
    text: "Die Projektleitung darf alles, Mitarbeit und Lesen haben je Modul ein eigenes Recht. Nur Mitglieder sehen ein Projekt, außer es ist für alle mit Recht auf IT-Projekte offen.",
    topic: ["it-projekte", "rechte"],
  },
  "projekte.zeitplan": {
    term: "Zeitplan",
    text: "Phasen, Vorgänge und Meilensteine des Projekts auf einer Zeitachse. Klick auf einen Eintrag öffnet ihn.",
    topic: ["it-projekte", "zeitplan"],
  },
  "projekte.fortschritt": {
    term: "Fortschritt",
    text: "Mittel aller Vorgänge in Prozent; längere Vorgänge zählen mehr als kurze.",
    topic: ["it-projekte", "zeitplan"],
  },
  "projekte.plan": {
    term: "Ursprünglicher Plan",
    text: "Beginn und Ende aller Einträge, wie du sie einmal festgehalten hast. Daran siehst du, wie weit sich das Ende verschoben hat.",
    topic: ["it-projekte", "zeitplan"],
  },
  "projekte.abhaengigkeit": {
    term: "Beginnt nach",
    text: "Der Eintrag soll erst nach dem Ende eines anderen beginnen. Beginnt er früher, siehst du eine Warnung; verschoben wird nichts von selbst.",
    topic: ["it-projekte", "zeitplan-bearbeiten"],
  },
  "projekte.nachweise": {
    term: "Nachweise",
    text: "Wichtige Unterlagen zum Projekt wie Angebote, Beauftragungen oder Mails. PDF, Bilder und Mails kannst du direkt ansehen.",
    topic: ["it-projekte", "nachweise"],
  },
  // IT-Bestand
  "bestand.inventurnummer": {
    term: "Inventurnummer",
    text: "Die Nummer des Geräts aus der Inventur. Setzen, ändern und entfernen geht nur mit Rückfrage.",
    topic: ["it-bestand", "hardware"],
  },
  "bestand.ausstattung": {
    term: "Ausstattung",
    text: "Die Vorlage sagt, welche Geräte an den Arbeitsplatz gehören. Gezählt werden Geräte am Arbeitsplatz und Geräte der Stellen, die hier sitzen, jedes nur einmal.",
    topic: ["it-bestand", "arbeitsplaetze"],
  },
  "bestand.geraet-stand": {
    term: "Stand",
    text: "„Frei“ heißt, du kannst das Gerät vergeben. Verliehene, reservierte und eingebaute Geräte sind es nicht, auch wenn sie niemandem zugeordnet sind.",
    topic: ["it-bestand", "hardware"],
  },
  "bestand.garantie": {
    term: "Garantie",
    text: "Die Garantie holt die Werkbank einmal pro Woche bei Lenovo, nur über die Seriennummer. „Endet bald“ heißt: in den nächsten 90 Tagen.",
    topic: ["it-bestand", "vorgaenge"],
  },
  "bestand.herkunft": {
    term: "Herkunft",
    text: "Woher das Gerät in der Werkbank kommt: von Hand erfasst oder aus NinjaOne übernommen.",
    topic: ["it-bestand", "hardware"],
  },
  "bestand.datentraeger": {
    term: "Datenträger",
    text: "Ob das Gerät einen Datenträger hat; das legt die Art in den Stammdaten fest. Beim Ausmustern bestätigst du dann, dass er gelöscht oder vernichtet ist.",
    topic: ["it-bestand", "ausmustern"],
  },
  "bestand.hardware-direkt": {
    term: "Gehört zur Stelle",
    text: "Geräte, die genau dieser Stelle zugeordnet sind, zum Beispiel ein Notebook. Beim Wechsel des Arbeitsplatzes bleiben sie bei der Stelle.",
    topic: ["it-bestand", "stellen"],
  },
  "bestand.stelle-zustaendig": {
    term: "Zuständig für",
    text: "Alles, wofür diese Stelle eingetragen ist, zum Beispiel Software, Laufwerke, Konten ohne Stelle oder M365-Einstellungen. Wechselt die Person, bleibt die Zuständigkeit an der Stelle.",
    topic: ["it-bestand", "stellen"],
  },
  "bestand.stelle-software": {
    term: "Software der Person",
    text: "Software, auf deren Nutzerliste die Person steht. Der Zugang gehört der Person und geht beim Wechsel nicht auf die nächste über.",
    topic: ["it-bestand", "stellen"],
  },
  "bestand.pool-stelle": {
    term: "Pool der Abteilung",
    text: "Pool-Arbeitsplätze mit derselben Abteilung wie die Stelle. Die Stelle kann sie nutzen, fest zugeordnet ist sie keinem; das ergibt sich allein aus der Abteilung.",
    topic: ["it-bestand", "arbeitsplaetze"],
  },
  "bestand.verleih-start": {
    term: "Ab (Startdatum)",
    text: "Liegt das Datum in der Zukunft, ist der Verleih vorab geplant: Die Geräte sind ab sofort reserviert, die Nachricht an die Person geht am Startdatum raus.",
    topic: ["it-bestand", "verleih"],
  },
  // Verwaltung
  "verwaltung.rechtepruefung": {
    term: "Berechtigungen für den Abruf",
    text: "Vergleicht die vergebenen Rechte mit dem, was die eingetragenen Typen laut Microsoft brauchen. So siehst du vor dem nächsten Abruf, was fehlt.",
    topic: ["verwaltung", "einstellungen"],
  },
  "verwaltung.sicherung": {
    term: "Datensicherung",
    text: "Die Werkbank sichert Datenbank und Dateien verschlüsselt in einen Ordner auf dem Server. Ohne den Schlüssel „backup_key“ lässt sich keine Sicherung öffnen, bewahre ihn getrennt davon auf.",
    topic: ["verwaltung", "datensicherung"],
  },
  "verwaltung.sicherung_aufbewahren": {
    term: "Aufbewahren",
    text: "So viele Sicherungen bleiben liegen, die ältesten löscht die Werkbank nach jeder neuen Sicherung. Bei täglicher Sicherung heißt 14: zwei Wochen zurück.",
    topic: ["verwaltung", "datensicherung"],
  },
  "verwaltung.berechtigungen": {
    term: "Berechtigungen",
    text: "Je Bereich gilt eine Stufe, etwa Lesen oder Bearbeiten; sie kommt aus Profilen oder einer Abweichung. Anmelden darf sich nur, wer in der Zugangs-Gruppe ist; in die Verwaltung kommt nur die Admin-Gruppe.",
    topic: ["verwaltung", "berechtigungen"],
  },
  "verwaltung.profil": {
    term: "Profil",
    text: "Ein Profil legt für jeden Bereich eine Stufe fest, zum Beispiel für das IT-Team. Hat jemand mehrere Profile, gilt je Bereich die höchste Stufe.",
    topic: ["verwaltung", "berechtigungen"],
  },
  "verwaltung.abweichung": {
    term: "Abweichung",
    text: "Eine Stufe nur für diese Person, die ihren Profilen vorgeht, auch wenn sie niedriger ist. Gleicht sie später dem Profil, fällt sie von selbst weg.",
    topic: ["verwaltung", "berechtigungen"],
  },
  // Dokumentation
  "start.braucht_dich": {
    term: "Braucht dich",
    text: "Was gerade für dich zu tun ist, aus allen Bereichen: zuerst alles mit Frist, dann was dir zugewiesen ist, dann die Stapel zum Abarbeiten. Erledigtes verschwindet von selbst.",
    topic: ["grundlagen", "aufgaben"],
  },
  "start.systeme": {
    term: "Stand der Systeme",
    text: "Wie es den angebundenen Systemen beim letzten Abruf ging. Du siehst nur Systeme und Bereiche, die du auch öffnen darfst.",
    topic: ["grundlagen", "aufgaben"],
  },
  "start.was_ist_passiert": {
    term: "Was ist passiert?",
    text: "Neuigkeiten aus deinen Bereichen seit deinem letzten Besuch, sortiert nach „Braucht dich“, „Wichtig“ und „Zur Info“. Du siehst nur, was du auch öffnen darfst.",
    topic: ["grundlagen", "was-ist-passiert"],
  },
  "doku.fuer_dich": {
    term: "Für dich",
    text: "Erwähnungen der letzten 30 Tage, offene Kommentare, in denen du mitschreibst, und offene Aufgaben auf Seiten, die du angelegt oder zuletzt geändert hast.",
    topic: ["doku", "seiten"],
  },
  "doku.eigene-rechte": {
    term: "Eigene Rechte",
    text: "Gelten für diese Seite und ihre Unterseiten statt der Rechte des Arbeitsbereichs. Im Seitenbaum steht dann ein Schloss.",
    topic: ["doku", "rechte"],
  },
  "doku.sperren": {
    term: "Gesperrte Seite",
    text: "Niemand kann den Inhalt ändern, bis jemand mit Bearbeiten die Seite entsperrt.",
    topic: ["doku", "rechte"],
  },
  "doku.export-live": {
    term: "Live-Bausteine in einer Datei",
    text: "Live-Bausteine stehen in der Datei als Tabelle mit dem heutigen Stand und ändern sich dort nicht mehr. Du nimmst nur mit, was du selbst sehen darfst.",
    topic: ["doku", "export"],
  },
  "doku.version": {
    term: "Version",
    text: "Ein gespeicherter Stand der Seite. Er entsteht nach einer Weile Bearbeitung von selbst oder wenn du ihn benennst.",
    topic: ["doku", "versionen"],
  },
  "doku.live": {
    term: "Live-Bearbeitung",
    text: "Alle, die die Seite offen haben, sehen Änderungen sofort und können gleichzeitig schreiben. Gespeichert wird automatisch.",
    topic: ["doku", "seiten"],
  },
  "doku.diagramm": {
    term: "Diagramm (Mermaid)",
    text: "Aus dem Text im Block zeichnet die Werkbank ein Diagramm, etwa einen Ablauf oder einen Zeitplan. Mit „accTitle: …“ gibst du ihm einen Titel, den auch Screenreader vorlesen.",
    topic: ["doku", "seiten"],
  },
  "doku.inhalt": {
    term: "Auf dieser Seite",
    text: "Die Überschriften der Seite. Ein Klick springt dorthin; hervorgehoben ist der Abschnitt, in dem du gerade liest.",
    topic: ["doku", "doku-inhalt"],
  },
  "doku.kommentare": {
    term: "Kommentare",
    text: "Markiere Text und kommentiere ihn; mit @ erwähnst du jemanden, der die Seite lesen darf. Kommentieren darf jede Person, die die Seite lesen darf.",
    topic: ["doku", "kommentare"],
  },
  "doku.verweise": {
    term: "Verweise und Live-Bausteine",
    text: "Verweise und Live-Bausteine zeigen Tickets, Geräte, Racks, Netze, Software, Projekte, Verträge oder Ansprechpartner mit ihrem aktuellen Stand. Jede Person sieht nur, was sie im jeweiligen Bereich sehen darf.",
    topic: ["doku", "verweise"],
  },
  "doku.arbeitsbereich": {
    term: "Arbeitsbereich",
    text: "Sammlung von Seiten, etwa für eine Abteilung. Wer darin Mitglied ist, bekommt Lesen, Bearbeiten oder Verwalten.",
    topic: ["doku", "rechte"],
  },
  // Tickets
  "tickets.bereich": {
    term: "Bereich",
    text: "Eine Abteilung mit eigenem Postfach, zum Beispiel die IT. Du siehst nur Tickets der Bereiche, in denen du Mitglied bist.",
    topic: ["tickets", "uebersicht"],
  },
  "tickets.bereichsfarbe": {
    term: "Farbe des Bereichs",
    text: "Markiert die Tickets eines Bereichs in der Liste mit einem Punkt und einem Streifen. Der Name des Bereichs steht immer daneben.",
    topic: ["tickets", "einstellungen"],
  },
  "tickets.mails_ab": {
    term: "Mails ab",
    text: "Mails, die vorher im Postfach eingegangen sind, lässt die Werkbank liegen. Beim Eintragen eines Postfachs steht hier der Zeitpunkt, damit alte Mails keine Tickets werden.",
    topic: ["tickets", "email"],
  },
  "tickets.postfach_freigabe": {
    term: "Postfach freigeben",
    text: "Die Werkbank darf nur Postfächer lesen, die in der Gruppe der Ticket-Postfächer in Exchange stehen. Der Assistent zeigt dir die Befehle, mit denen du ein Postfach dort aufnimmst.",
    topic: ["tickets", "einstellungen"],
  },
  "tickets.erfolge": {
    term: "Erfolge",
    text: "Freiwillige Abzeichen für sorgfältige Ticketarbeit, zum Beispiel beschriebene Lösungen oder Übergaben mit Notiz. Gezählt wird erst ab dem Einschalten; es gibt keine Rangliste und keine Zeitmessung.",
    topic: ["tickets", "erfolge"],
  },
  "tickets.erfolge-sichtbar": {
    term: "Sichtbarkeit der Erfolge",
    text: "Mit „Mitglieder meiner Bereiche“ sehen Personen aus deinen Ticket-Bereichen deine Gesamtstufe und deine Vitrine, aber keine Zahlen. Mit „Nur ich“ sieht sie niemand sonst.",
    topic: ["tickets", "erfolge"],
  },
  "tickets.meisterkranz": {
    term: "Meisterkranz",
    text: "Je Rang ein Abzeichen. Es wird frei, sobald alle sechs Kategorien diesen Rang erreicht haben.",
    topic: ["tickets", "erfolge"],
  },
  "tickets.leiste": {
    term: "Favoriten und Geöffnet",
    text: "Unter „Neues Ticket“ stehen deine Favoriten und die zuletzt geöffneten Tickets. Hier stellst du ein, wie viele es höchstens sind und wie sie aussehen.",
    topic: ["tickets", "leiste"],
  },
  "tickets.notiz": {
    term: "Interne Notiz",
    text: "Nur für Mitglieder des Bereichs. Der Melder sieht sie nicht und bekommt keine Mail.",
    topic: ["tickets", "ticket"],
  },
  "tickets.beteiligte": {
    term: "Beteiligte",
    text: "Personen, die Antworten an alle in Kopie bekommen. Neue kommen über „An“ und „Cc“ beim Antworten dazu.",
    topic: ["tickets", "ticket"],
  },
  "tickets.zuweisung": {
    term: "Zuweisung neuer Tickets",
    text: "„Wer zuerst übernimmt“ lässt neue Tickets frei. „Reihum“ gibt sie der Person mit „Bearbeiten“, die die wenigsten offenen Tickets hat.",
    topic: ["tickets", "einstellungen"],
  },
  "tickets.extern": {
    term: "Externe Absender",
    text: "Absender, deren Maildomäne nicht zu den eigenen gehört. „Unbekannt“ heißt: In diesem Bereich gibt es noch kein Ticket von ihnen.",
    topic: ["tickets", "email"],
  },
  "tickets.automails": {
    term: "Automatische Mails",
    text: "Der Melder bekommt eine kurze Mail, wenn ein Ticket diesen Status bekommt. Antwortest du selbst mit „Status danach“, geht keine zusätzliche Mail raus.",
    topic: ["tickets", "email"],
  },
  "tickets.rollen": {
    term: "Rollen im Bereich",
    text: "„Bearbeiten“ legt Tickets an, antwortet und ändert Status und Zuständigkeit. Die Bereichsverwaltung darf jedes Ticket zuweisen und den Bereich einstellen; beides gilt nur mit der Stufe „Nutzen“ in den Berechtigungen.",
    topic: ["tickets", "einstellungen"],
  },
  "tickets.kategorie": {
    term: "Kategorie",
    text: "Ordnet das Ticket ein, zum Beispiel Drucker oder Zugang. Eine Kategorie kann eine Priorität vorschlagen; du kannst sie danach ändern.",
    topic: ["tickets", "arbeitshilfen"],
  },
  "tickets.loesung": {
    term: "Lösung",
    text: "Beim Wechsel auf „Gelöst“ kannst du eine Lösungsart wählen und kurz beschreiben, was gemacht wurde. Ist es freigegeben, steht beides in der Mail an den Melder, sonst nur intern.",
    topic: ["tickets", "arbeitshilfen"],
  },
  "tickets.frist": {
    term: "Frist",
    text: "Bis wann das Ticket gelöst sein soll, gezählt in Arbeitszeit des Bereichs. Solange das Ticket auf eine Rückmeldung wartet, ruht die Frist.",
    topic: ["tickets", "arbeitshilfen"],
  },
  "tickets.erinnerung": {
    term: "Erinnerung",
    text: "Das Ticket ruht bis zum gewählten Zeitpunkt. Dann wird es wieder „In Arbeit“ und die zuständige Person bekommt eine Benachrichtigung.",
    topic: ["tickets", "arbeitshilfen"],
  },
  "tickets.zusammenfuehren": {
    term: "Zusammenführen",
    text: "Verschiebt den Verlauf in ein anderes Ticket und schließt dieses; spätere Mails landen im Ziel. Das lässt sich nicht rückgängig machen.",
    topic: ["tickets", "arbeitshilfen"],
  },
  "tickets.textbausteine": {
    term: "Textbausteine",
    text: "Vorgefertigte Antworten und Notizen, die du im Antwortfeld mit Schrägstrich und Kürzel einfügst, zum Beispiel /drucker. Platzhalter wie {Vorname} werden ersetzt.",
    topic: ["tickets", "arbeitshilfen"],
  },
  "tickets.aufbewahrung": {
    term: "Aufbewahrung",
    text: "Wie lange geschlossene Tickets bleiben, bevor ein täglicher Lauf sie anonymisiert oder löscht. Ausgeschaltet bleibt alles erhalten.",
    topic: ["tickets", "betrieb"],
  },
  "tickets.melder-bestand": {
    term: "Melder im IT-Bestand",
    text: "Stellen, Arbeitsplätze, Geräte und offene Verleihe der Person, gefunden über ihre Mailadresse. Das siehst du nur mit Rechten im IT-Bestand.",
    topic: ["tickets", "arbeitshilfen"],
  },
  "tickets.export": {
    term: "Export",
    text: "Lädt die gefilterte Liste als Excel-Datei herunter, ohne Nachrichten. Exportieren darf nur die Bereichsverwaltung, und jeder Export steht im Protokoll.",
    topic: ["tickets", "betrieb"],
  },
  "tickets.protokoll": {
    term: "Protokoll",
    text: "Wer wann was an Einstellungen, Rollen, Zuständigkeit oder Status geändert hat, ohne Texte. Einträge bleiben drei Jahre.",
    topic: ["tickets", "betrieb"],
  },
  "bestand.abteilungen": {
    term: "Abteilungen",
    text: "Alles hier steht an den Stellen, Geräten, Netzen und Racks selbst und wird nur zusammengestellt. Was du mit deinen Rechten nicht sehen darfst, fehlt ganz, auch die Anzahl.",
    topic: ["it-bestand", "abteilungen"],
  },
  "bestand.geraet-abteilung": {
    term: "Abteilung eines Geräts",
    text: "Ergibt sich aus der Stelle, dem Arbeitsplatz oder der Person, die es ausleiht. Bei Geräten im Rack ist es die zuständige Abteilung.",
    topic: ["it-bestand", "hardware"],
  },
  "bestand.erneuerung": {
    term: "Erneuerung fällig",
    text: "Geräte, die älter sind als die Nutzungsdauer ihrer Art. Die Nutzungsdauer legst du in den Stammdaten bei den Hardware-Arten fest.",
    topic: ["it-bestand", "statistik"],
  },
  "bestand.nutzungsdauer": {
    term: "Nutzungsdauer",
    text: "Nach so vielen Jahren gilt ein Gerät dieser Art in der Statistik als „Erneuerung fällig“. Leer lassen, wenn es für die Art keine gibt.",
    topic: ["it-bestand", "statistik"],
  },
  "bestand.ueberfaellig": {
    term: "Überfälliger Verleih",
    text: "Ein Verleih, dessen Rückgabedatum vorbei ist, obwohl noch nicht alles zurück ist.",
    topic: ["it-bestand", "verleih"],
  },
  "bestand.ausgabe-vorbereitung": {
    term: "Vorbereitung",
    text: "Die Punkte, die vor der Übergabe erledigt sein müssen. Erst wenn alles abgehakt ist, bekommt die Person die Nachricht, dass ihre Geräte bereit sind.",
    topic: ["it-bestand", "ausgabe"],
  },
  "bestand.nutzungsregeln": {
    term: "Nutzungsregeln",
    text: "Der Text aus den Stammdaten, den die Person mit der Übernahme bestätigt. Er steht danach im Übergabeprotokoll.",
    topic: ["it-bestand", "ausgabe"],
  },
  "bestand.kostenstelle": {
    term: "Kostenstelle und Abteilung",
    text: "Jede Kostenstelle der Personalliste gehört zu einer Abteilung im IT-Bestand. Heißt eine Abteilung inzwischen anders, benennst du sie um; sonst sähe es aus, als hätten alle ihre Leute gewechselt.",
    topic: ["it-bestand", "personalliste"],
  },
  "bestand.wechsel": {
    term: "Wechsel",
    text: "Die Person sitzt im IT-Bestand auf einer Stelle in einer anderen Abteilung, als die Liste sagt. Du entscheidest jeden Wechsel selbst, weil die Geräte an der Stelle hängen.",
    topic: ["it-bestand", "personalliste"],
  },
  "bestand.eintritt": {
    term: "Eintritt",
    text: "Alles, was die IT für eine neue Person zu erledigen hat, in einem Vorgang. Jeder Bereich hakt seine Aufgaben ab; Lizenz, Software und Geräte erkennt die Werkbank selbst.",
    topic: ["it-bestand", "eintritte"],
  },
  "bestand.eintritt-konto": {
    term: "Konto bestätigen",
    text: "Erst danach stehen Person und Konto an der Stelle, und die Aufgaben, die das Konto brauchen, lassen sich erledigen. War es das falsche, löst du es im Eintritt wieder.",
    topic: ["it-bestand", "eintritte"],
  },
  "bestand.nachfolge": {
    term: "Nachfolge",
    text: "In der Übergabezeit gehören zwei Personen zur Stelle, jede mit eigenen Geräten und eigener Lizenz. Zuständig bleibt die bisherige, bis jemand im Eintritt „Stelle übergeben“ wählt.",
    topic: ["it-bestand", "eintritte"],
  },
  "bestand.eintritt-personalliste": {
    term: "Neu in der Personalliste",
    text: "Namen aus dem letzten Abgleich der Personalliste, die noch kein Konto und keinen Eintritt haben. Den ersten Tag kennt die Liste nicht, den trägst du beim Anlegen ein.",
    topic: ["it-bestand", "eintritte"],
  },
  "bestand.eintritt-frist": {
    term: "Frist einer Aufgabe",
    text: "So viele Arbeitstage vor dem ersten Tag soll die Aufgabe erledigt sein. Kommt der Bescheid später, ist sie sofort fällig.",
    topic: ["it-bestand", "eintrittsvorlagen"],
  },
  "bestand.mail-erster-tag": {
    term: "Mails eines Eintritts",
    text: "Am ersten Tag ab 7 Uhr bekommt die neue Person eine Mail mit den Anleitungen der Vorlage, vorher nichts. Die Führungskraft bekommt eine kurze Info nur, wenn du sie verschickst.",
    topic: ["it-bestand", "eintrittsmails"],
  },
  "bestand.mail-freigabe": {
    term: "Freigabe für Mails",
    text: "In Mails steht immer der freigegebene Stand einer Seite. Wer danach weiterschreibt, ändert keine Mail, bis jemand die Seite neu freigibt.",
    topic: ["it-bestand", "eintrittsmails"],
  },
  "bestand.mail-inhalt": {
    term: "Inhalt der Mail",
    text: "Seiten der Dokumentation und eigene Texte in der Reihenfolge, wie sie in der Mail stehen. Ein Teil, der an einer Aufgabe hängt, fehlt bei Personen ohne diese Aufgabe.",
    topic: ["it-bestand", "eintrittsmails"],
  },
  "bestand.mail-fuehrungskraft": {
    term: "Info an die Führungskraft",
    text: "Die kurze Mail sagt, dass Konto, Lizenz und Geräte bereit sind. Das passiert nie von selbst, du verschickst sie im Eintritt.",
    topic: ["it-bestand", "eintrittsmails"],
  },
  "bestand.austritt": {
    term: "Austritt",
    text: "Alles, was an einer Person mit deaktiviertem oder gelöschtem Konto hängt, in einem Vorgang. Jeder Bereich erledigt seinen Teil, danach schließt er sich von selbst.",
    topic: ["it-bestand", "austritte"],
  },
  "bestand.rueckgabe-daten": {
    term: "Daten gelöscht",
    text: "Hake das an, wenn das Gerät zurückgesetzt ist, zum Beispiel über Intune, und keine Daten der Person mehr darauf sind.",
    topic: ["it-bestand", "rueckgabe"],
  },
  // IT-Tools › ACL-Simulator
  "acl.gilt-fuer": {
    term: "Gilt für",
    text: "Wohin ein Eintrag vererbt wird: auf den Ordner selbst, Unterordner, Dateien oder Kombinationen. Das Kürzel dahinter (OI, CI, IO) ist dasselbe wie bei icacls.",
    topic: ["it-tools", "acl-simulator"],
  },
  "acl.np": {
    term: "Eine Ebene (NP)",
    text: "Der Eintrag wird nur an die direkten Unterordner und Dateien vererbt, nicht tiefer.",
    topic: ["it-tools", "acl-simulator"],
  },
  "acl.maske": {
    term: "Maske",
    text: "Obergrenze für benannte Benutzer und alle Gruppen. Was die Maske nicht erlaubt, gilt nicht, auch wenn es im Eintrag steht; nur der Besitzer ist ausgenommen.",
    topic: ["it-tools", "acl-simulator"],
  },
  "acl.default-acl": {
    term: "Default-ACL",
    text: "Vorlage für neue Dateien und Ordner in diesem Ordner. Die Default-ACL wirkt nur beim Anlegen, nie auf Bestehendes.",
    topic: ["it-tools", "acl-simulator"],
  },
  "acl.verweigern": {
    term: "Verweigern",
    text: "Ein Verweigern schlägt Erlauben auf derselben Ebene. Ein explizites Erlauben an einem Ordner schlägt aber ein geerbtes Verweigern von weiter oben.",
    topic: ["it-tools", "acl-simulator"],
  },
  "acl.vererbung": {
    term: "Vererbung",
    text: "Einträge eines Ordners gelten je nach „Gilt für“ auch darunter. Ist die Vererbung aus, kommt von oben nichts mehr an; beim Ausschalten übernimmst du die geerbten Einträge oder entfernst sie.",
    topic: ["it-tools", "acl-simulator"],
  },
  "acl.freigabe": {
    term: "Freigabe",
    text: "Rechte der Windows-Freigabe (Lesen, Ändern, Vollzugriff). Über das Netz zählt nur, was Freigabe und NTFS beide erlauben.",
    topic: ["it-tools", "acl-simulator"],
  },
  "acl.matrix": {
    term: "Matrix",
    text: "Das wirksame Recht jeder Person je Ordner, berechnet aus allen Einträgen. Ein Klick auf ein Feld zeigt die Prüfung dazu.",
    topic: ["it-tools", "acl-simulator"],
  },
  "acl.hinweise": {
    term: "Hinweise zu Rechten",
    text: "Stellen, die oft zu Überraschungen führen, etwa ein Verweigern für alle oder eine Maske, die Rechte abschneidet. Nicht jeder Hinweis ist ein Fehler.",
    topic: ["it-tools", "acl-simulator"],
  },
  "acl.vorlage": {
    term: "Vorlage",
    text: "Fertige Einträge für häufige Fälle. Die Vorlage ergänzt Einträge für Windows und Linux, du kannst sie danach anpassen.",
    topic: ["it-tools", "acl-simulator"],
  },
  "acl.uebertragen": {
    term: "Auf Untergeordnete übertragen",
    text: "Unter Windows entfallen darunter alle eigenen Einträge, und es gilt nur noch Geerbtes. Unter Linux werden die benannten Einträge darunter überall gesetzt.",
    topic: ["it-tools", "acl-simulator"],
  },
  "acl.szenarien": {
    term: "Gespeicherte Szenarien",
    text: "Szenarien, die du auf dem Server gespeichert hast; nur du siehst sie. Nimm erfundene Namen statt echter Personen und Server.",
    topic: ["it-tools", "acl-simulator"],
  },
  "acl.verlauf": {
    term: "Verlauf eines Szenarios",
    text: "Jedes Speichern legt einen Stand an, die letzten 20 bleiben. Zurückholen speichert einen alten Stand als neuen.",
    topic: ["it-tools", "acl-simulator"],
  },
  "software.status": {
    term: "Status der Software",
    text: "In Planung, In Einführung oder in Betrieb setzt du von Hand. Außer Betrieb nimmst du eine Software über den eigenen Knopf, damit die Folgen klar sind.",
    topic: ["it-bestand", "software"],
  },
  "software.stichwoerter": {
    term: "Stichwörter für Tickets",
    text: "Taucht der Name oder eines dieser Wörter in Betreff oder Text eines Tickets auf, schlägt die Werkbank die Software am Ticket vor.",
    topic: ["it-bestand", "software"],
  },
  "software.app-id": {
    term: "App-ID der Unternehmens-App",
    text: "Die Anwendungs-ID der App in Entra. Darüber zeigt die Werkbank bei der Software, wann ihre SSO-Zertifikate und Secrets ablaufen.",
    topic: ["it-bestand", "software"],
  },
  "software.lizenzmodell": {
    term: "Lizenzmodell",
    text: "Wie die Lizenzen gezählt werden: pro Person, pro Gerät, als gleichzeitige Nutzung und so weiter. Pro Person gleicht die Werkbank mit der Nutzerliste und Entra ab.",
    topic: ["it-bestand", "software"],
  },
  "software.preis": {
    term: "Preis je Lizenz und Jahr",
    text: "Netto, für die Kosten je Abteilung. Ohne eigenen Preis rechnet die Werkbank bei einer einzelnen Software die Vertragskosten durch die Menge.",
    topic: ["it-bestand", "software"],
  },
  "software.kontingent": {
    term: "Kontingent einer Software",
    text: "Lizenzen, die gemeinsam bezogen werden, etwa „Alle Apps“ eines Pakets. Jedes Kontingent hat ein eigenes Modell, eine eigene Menge, Nutzerliste und Entra-Gruppe.",
    topic: ["it-bestand", "software"],
  },
  "software.bestandteil": {
    term: "Bestandteil",
    text: "Ein einzelnes Programm in einem Paket. Es ist in Tickets und Doku wählbar, hat aber keinen eigenen Vertrag und keine eigenen Lizenzen.",
    topic: ["it-bestand", "software"],
  },
  "software.kuendigung": {
    term: "Kündigung bis",
    text: "Der letzte Tag, an dem der Vertrag zum Ende der Laufzeit gekündigt sein muss. Er kommt aus dem Vertrag im IT-Budget.",
    topic: ["it-bestand", "software"],
  },
  "software.gruppe": {
    term: "Entra-Gruppen der Software",
    text: "Lizenzgruppen gleicht die Werkbank mit der Nutzerliste ihres Kontingents ab, SSO-Gruppen zeigen, wer sich anmelden darf. In Entra ändert die Werkbank nichts.",
    topic: ["it-bestand", "software-nutzer"],
  },
  "software.abgleich": {
    term: "Abgleich der Nutzerliste",
    text: "Personen, bei denen Liste und Lizenzgruppe nicht zusammenpassen, das Konto deaktiviert oder jetzt Gast ist. Ausnahmen lässt du bewusst so.",
    topic: ["it-bestand", "software-nutzer"],
  },
  "software.fuehrung": {
    term: "Wer die Liste führt",
    text: "Von Hand: Du pflegst die Liste, die Werkbank zeigt Abweichungen zur Gruppe. Folgt der Gruppe: Zu- und Abgänge in Entra gelten von selbst, du bestätigst sie nur.",
    topic: ["it-bestand", "software-nutzer"],
  },
  "software.in_benutzung": {
    term: "In Benutzung",
    text: "Bei Lizenzen, die nicht an Personen hängen, trägst du ein, wie viele gerade genutzt werden. Daraus rechnet die Werkbank, was frei ist.",
    topic: ["it-bestand", "software-nutzer"],
  },
  "software.nutzerliste": {
    term: "Nutzerliste",
    text: "Wer eine Lizenz des Kontingents hat, dazu wer nur in der Lizenzgruppe ist. Nur wer in der Liste steht, zählt als vergeben.",
    topic: ["it-bestand", "software-nutzer"],
  },
  "software.kosten": {
    term: "Kosten je Abteilung",
    text: "Preis je Lizenz mal Personen der Abteilung, nach den Stellen im IT-Bestand. Rein rechnerisch, nichts wird verbucht.",
    topic: ["it-bestand", "software-nutzer"],
  },
  "software.ticket": {
    term: "Software am Ticket",
    text: "Vorschläge kommen nur aus dem Namen und den Stichwörtern der Software. Verknüpfen zählt das Ticket bei der Software mit.",
    topic: ["it-bestand", "software-tickets"],
  },
  "software.vorschlaege": {
    term: "Vorschläge zum Projektabschluss",
    text: "Nach dem Abschluss schlägt die Werkbank vor, eingeführte Software in Betrieb und abgelöste außer Betrieb zu nehmen. Übernehmen darf nur „Software verwalten“.",
    topic: ["it-bestand", "software-tickets"],
  },
  "software.nachweise": {
    term: "Nachweise zur Software",
    text: "Lizenznachweise, AV-Vertrag, Angebote, wichtige Mails oder die Kündigungsbestätigung. Rechnungen und der Vertrag selbst liegen im IT-Budget.",
    topic: ["it-bestand", "software-lebenszyklus"],
  },
  "software.ausser-betrieb": {
    term: "Außer Betrieb",
    text: "Die Software wird nicht mehr vorgeschlagen und nicht abgeglichen; Verknüpfungen bleiben. Die Nutzerlisten werden nach 12 Monaten geleert, die Zahl bleibt.",
    topic: ["it-bestand", "software-lebenszyklus"],
  },
  "software.zertifikate": {
    term: "Zertifikate der Unternehmens-App",
    text: "Zertifikate und Secrets aus der Tenant-Überwachung, zugeordnet über die App-ID der Software. Abläufe meldet die Glocke an „Software verwalten“.",
    topic: ["it-bestand", "software-lebenszyklus"],
  },
  // IT-Bestand: Zuständigkeiten
  "zustaendigkeiten.hinweis": {
    term: "Hinweis bei Zuständigkeiten",
    text: "Bei diesem Eintrag fehlt etwas, zum Beispiel eine Pflichtrolle oder bei einem Team ein aktiver Besitzer. Welche Rollen Pflicht sind, legst du unter „Rollen“ fest.",
    topic: ["it-bestand", "zustaendigkeiten"],
  },
  "zustaendigkeiten.besitzer": {
    term: "Besitzer aus Entra",
    text: "Die Besitzer eines Teams liest die Werkbank aus Entra und gleicht sie jeden Tag ab. Ändern kannst du sie nur in Teams oder Entra.",
    topic: ["it-bestand", "zustaendigkeiten"],
  },
  "zustaendigkeiten.ticket": {
    term: "Laufwerke und Teams am Ticket",
    text: "Vorschläge kommen nur aus dem Namen und dem Pfad eingetragener Laufwerke und Teams im Betreff und in der ersten Nachricht. Verknüpft wird erst, wenn du es bestätigst.",
    topic: ["it-bestand", "zustaendigkeiten-tickets"],
  },
  "zustaendigkeiten.stelle": {
    term: "Stelle oder Person",
    text: "Trag eine Stelle ein: Zuständig ist dann, wer die Stelle gerade besetzt, und bei einem Wechsel stimmt alles von selbst. Eine Person direkt nur, wenn es keine passende Stelle gibt.",
    topic: ["it-bestand", "zustaendigkeiten"],
  },
  "zustaendigkeiten.pflichtrolle": {
    term: "Pflichtrolle",
    text: "Eine Rolle, die bei jeder Software, jedem Laufwerk oder jedem Team besetzt sein soll. Fehlt sie, zeigt die Liste einen Hinweis.",
    topic: ["it-bestand", "zustaendigkeiten-rollen"],
  },
} as const satisfies Record<string, HelpTerm>;

export type HelpKey = keyof typeof HELP;

/**
 * Hilfe je Seite: Pfad (oder Anfang eines Pfads) → Themen in absteigender Wahl. Gezeigt wird
 * das erste Thema, das die Person sehen darf.
 */
export const PAGE_HELP: Readonly<Record<string, readonly TopicRef[]>> = {
  "/": [["grundlagen", "aufgaben"]],
  "/suche": [["grundlagen", "suche"]],
  "/konto": [["grundlagen", "konto"]],
  "/konto/rueckmeldungen": [["grundlagen", "rueckmeldung"]],
  "/neuigkeiten": [["grundlagen", "konto"]],
  "/was-ist-passiert": [["grundlagen", "was-ist-passiert"]],
  "/benachrichtigungen": [["grundlagen", "benachrichtigungen"]],
  "/konto/benachrichtigungen": [["grundlagen", "benachrichtigungen"]],
  "/m365": [["m365", "uebersicht"]],
  "/m365/aenderungen": [
    ["m365", "aenderungen"],
    ["m365", "aenderungen-lesen"],
  ],
  "/m365/einstellungen": [["m365", "einstellungen"]],
  "/m365/empfehlungen": [["m365", "empfehlungen"]],
  "/m365/snapshots": [["m365", "snapshots"]],
  "/m365/lizenzen": [["m365", "lizenzen"]],
  "/m365/benutzer": [["m365", "benutzer"]],
  "/m365/zugangsdaten": [["m365", "zertifikate"]],
  "/m365/dienststatus": [["m365", "dienststatus"]],
  "/m365/nutzung": [["m365", "nutzung"]],
  "/m365/lizenzverwaltung": [["m365", "lizenzverwaltung"]],
  "/m365/lizenzverwaltung/stellen": [["m365", "lizenz-stellen"]],
  "/m365/lizenzverwaltung/pakete": [["m365", "lizenzpakete"]],
  "/m365/lizenzverwaltung/abgleich": [["m365", "lizenz-abgleich"]],
  "/m365/lizenzverwaltung/import": [["m365", "lizenz-import"]],
  "/m365/lizenzverwaltung/vorgaenge": [["m365", "lizenz-vorgaenge"]],
  "/m365/lizenzverwaltung/kontingente": [["m365", "lizenz-kontingente"]],
  "/m365/lizenzverwaltung/konten": [["m365", "lizenz-konten"]],
  "/m365/lizenzverwaltung/einstellungen": [["m365", "lizenz-konten"]],
  "/m365/geraete/zuordnung": [["m365", "worum-es-geht"]],
  "/m365/neuerungen": [["evergreen", "liste"]],
  "/bestand/netz/dns": [["it-bestand", "dns-zonen"]],
  "/bestand/netz/abgleich": [["it-bestand", "dns-abgleich"]],
  "/bestand/netz/ips": [["it-bestand", "oeffentliche-ips"]],
  "/bestand/netz/netze": [
    ["it-bestand", "ip-adressen"],
    ["it-bestand", "netze-gliedern"],
  ],
  "/bestand/netz/vlans": [["it-bestand", "vlans"]],
  "/bestand/netz/vlans/abgleich": [
    ["it-bestand", "vlan-abgleich"],
    ["it-bestand", "vlans-automatisch"],
  ],
  "/bestand/netz/vlans/umstellen": [["it-bestand", "vlans-automatisch"]],
  "/bestand/netz/bereiche": [["it-bestand", "netz-bereiche"]],
  "/bestand/racks": [["it-bestand", "racks"]],
  "/bestand/racks/geraete": [
    ["it-bestand", "rack-geraete"],
    ["it-bestand", "gefundene-geraete"],
    ["it-bestand", "rack-geraet-pflegen"],
    ["it-bestand", "rack-kabel"],
    ["it-bestand", "rack-kassetten"],
  ],
  "/bestand/racks/geraete/gefunden": [["it-bestand", "gefundene-geraete"]],
  "/bestand/racks/kabel": [["it-bestand", "rack-kabel"]],
  "/bestand/racks/access-points": [["it-bestand", "access-points"]],
  "/bestand/racks/topologie": [["it-bestand", "topologie"]],
  "/bestand/racks/modelle": [["it-bestand", "rack-modelle"]],
  "/bestand/import-export": [["it-bestand", "import-export"]],
  "/verwaltung/zabbix": [
    ["it-monitoring", "zabbix-einrichten"],
    ["it-monitoring", "zabbix-uebersicht"],
  ],
  "/monitoring/zabbix/berichte": [["it-monitoring", "zabbix-berichte"]],
  "/monitoring/zabbix/hosts": [
    ["it-monitoring", "zabbix-uebersicht"],
    ["it-monitoring", "zabbix-bestand"],
  ],
  "/monitoring/zabbix": [["it-monitoring", "zabbix-uebersicht"]],
  "/monitoring/fortigate": [["it-monitoring", "fortigate-uebersicht"]],
  "/monitoring/fortigate/policies": [["it-monitoring", "fortigate-policies"]],
  "/monitoring/fortigate/objekte": [["it-monitoring", "fortigate-objekte"]],
  "/monitoring/fortigate/unbenutzt": [["it-monitoring", "fortigate-unbenutzt"]],
  "/monitoring/fortigate/befunde": [["it-monitoring", "fortigate-befunde"]],
  "/monitoring/fortigate/regelwerk": [["it-monitoring", "fortigate-regelwerk"]],
  "/monitoring/fortigate/regelwerk/punkte": [["it-monitoring", "fortigate-regelwerk"]],
  "/verwaltung/fortigate-regelwerk": [["it-monitoring", "fortigate-regelwerk-pflegen"]],
  "/monitoring/fortigate/pfad": [["it-monitoring", "fortigate-pfad"]],
  "/monitoring/fortigate/internet": [["it-monitoring", "fortigate-pfad"]],
  "/monitoring/fortigate/aenderungen": [["it-monitoring", "fortigate-aenderungen"]],
  "/verwaltung/fortigate": [["it-monitoring", "fortigate-einrichten"]],
  "/monitoring/netbird": [["it-monitoring", "netbird-uebersicht"]],
  "/monitoring/netbird/peers": [["it-monitoring", "netbird-peers"]],
  "/monitoring/netbird/netze": [["it-monitoring", "netbird-netze"]],
  "/monitoring/netbird/richtlinien": [["it-monitoring", "netbird-richtlinien"]],
  "/monitoring/netbird/gruppen": [["it-monitoring", "netbird-gruppen"]],
  "/verwaltung/netbird": [["it-monitoring", "netbird-einrichten"]],
  "/doku": [["doku", "seiten"]],
  "/doku/verwaltung": [["doku", "verwaltung"]],
  "/tickets": [["tickets", "uebersicht"]],
  "/tickets/erfolge": [["tickets", "erfolge"]],
  "/tickets/neu": [["tickets", "uebersicht"]],
  "/tickets/einstellungen": [["tickets", "einstellungen"]],
  "/tickets/uebersicht": [["tickets", "uebersicht"]],
  "/tickets/einstellungen/pflege": [
    ["tickets", "email"],
    ["tickets", "betrieb"],
  ],
  "/tickets/einstellungen/bereiche": [
    ["tickets", "einstellungen"],
    ["tickets", "betrieb"],
  ],
  "/tickets/einstellungen/email": [["tickets", "email"]],
  "/tickets/einstellungen/arbeit": [["tickets", "arbeitshilfen"]],
  "/bestand/eintritte": [
    ["it-bestand", "eintritte"],
    ["it-bestand", "eintrittsvorlagen"],
  ],
  "/bestand/eintrittsvorlagen": [
    ["it-bestand", "eintrittsvorlagen"],
    ["it-bestand", "eintrittsmails"],
  ],
  "/bestand/eintrittsmails": [["it-bestand", "eintrittsmails"]],
  "/bestand/austritte": [["it-bestand", "austritte"]],
  "/bestand/vorgaenge": [["it-bestand", "vorgaenge"]],
  "/bestand/statistik": [["it-bestand", "statistik"]],
  "/bestand/hardware": [["it-bestand", "hardware"]],
  "/bestand/software": [["it-bestand", "software"]],
  "/bestand/zustaendigkeiten": [["it-bestand", "zustaendigkeiten"]],
  "/bestand/zustaendigkeiten/rollen": [
    ["it-bestand", "zustaendigkeiten-rollen"],
    ["it-bestand", "zustaendigkeiten"],
  ],
  "/bestand/stellen": [["it-bestand", "stellen"]],
  "/bestand/personalliste": [["it-bestand", "personalliste"]],
  "/bestand/arbeitsplaetze": [["it-bestand", "arbeitsplaetze"]],
  "/bestand/standorte": [
    ["it-bestand", "standorte"],
    ["it-bestand", "raeume-einzeichnen"],
    ["it-bestand", "rack-standorte"],
  ],
  "/bestand/verleih": [["it-bestand", "verleih"]],
  "/bestand/ausgaben": [["it-bestand", "ausgabe"]],
  "/bestand/rueckgaben": [["it-bestand", "rueckgabe"]],
  "/bestand/stammdaten": [["it-bestand", "stammdaten"]],
  "/budget": [["it-budget", "uebersicht"]],
  "/budget/jahresplanung": [["it-budget", "jahresplanung"]],
  "/budget/planung": [["it-budget", "auswertung"]],
  "/budget/statistik": [["it-budget", "auswertung"]],
  "/budget/posten": [
    ["it-budget", "posten"],
    ["it-budget", "verknuepft"],
  ],
  "/budget/rechnungen": [
    ["it-budget", "buchen"],
    ["it-budget", "rechnungen"],
    ["it-budget", "verknuepft"],
    ["it-budget", "begriffe"],
  ],
  "/budget/vertraege": [
    ["it-budget", "vertraege"],
    ["it-budget", "verknuepft"],
  ],
  "/budget/partner": [["it-budget", "partner"]],
  "/budget/konten": [["it-budget", "konten"]],
  "/budget/import": [["it-budget", "import"]],
  "/budget/einstellungen": [["it-budget", "einstellungen"]],
  "/projekte": [["it-projekte", "ueberblick"]],
  "/it-tools/verlauf": [["it-tools", "verlauf"]],
  "/it-tools/acl-simulator": [["it-tools", "acl-simulator"]],
  "/it-tools": [["it-tools", "ueberblick"]],
  "/verwaltung": [["verwaltung", "einstellungen"]],
  "/verwaltung/berechtigungen": [["verwaltung", "berechtigungen"]],
  "/verwaltung/datensicherung": [["verwaltung", "datensicherung"]],
  "/verwaltung/rueckmeldungen": [["verwaltung", "rueckmeldungen"]],
  "/audit": [["verwaltung", "audit"]],
};

/** Themen zur Seite: der längste passende Eintrag (genau oder als Anfang mit „/“). */
export function pageTopics(path: string): readonly TopicRef[] {
  let best: string | null = null;
  for (const key of Object.keys(PAGE_HELP)) {
    const matches = key === path || (key !== "/" && path.startsWith(`${key}/`));
    if (matches && (best === null || key.length > best.length)) {
      best = key;
    }
  }
  return best === null ? [] : (PAGE_HELP[best] ?? []);
}
