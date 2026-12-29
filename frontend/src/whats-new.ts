/**
 * „Was ist neu“: Folien zu großen Releases. Die Folien des neuesten großen Releases
 * (`WHATS_NEW`) erscheinen als Fenster nach der Anmeldung; in den Neuigkeiten hat jedes große
 * Release seinen Knopf „Highlights ansehen“ in seinem eigenen Abschnitt.
 *
 * Nur bei großen Releases eintragen (Regel in CLAUDE.md, „Highlights“): neues Modul oder neuer
 * Bereich, oder eine Änderung, die die Arbeit mehrerer Rollen spürbar ändert. Neueste zuerst. Jede Folie: Bereich, Überschrift, zwei bis drei Sätze,
 * eine gezeichnete Grafik (components/WhatsNewArt.tsx, nur Platzhalter-Daten) und optional ein
 * Link. `roles` schränkt die Folie auf Personen mit einer dieser Rollen ein (Anfang des Namens
 * genügt, z. B. „Software.“); ohne `roles` sieht sie jede Person.
 */

import { TICKETS_MEMBER } from "./navigation";

export type WhatsNewArt =
  "bestand" | "abgleich" | "ticket" | "projekt" | "inhalt" | "hinweis" | "netzplan";

export interface WhatsNewSlide {
  area: string;
  title: string;
  text: string;
  art: WhatsNewArt;
  link?: { to: string; label: string };
  roles?: readonly string[];
}

export interface WhatsNewRelease {
  version: string;
  /** Datum der Version wie in release-notes.ts (JJJJ-MM-TT) */
  date: string;
  slides: readonly WhatsNewSlide[];
}

const TOPOLOGIE: WhatsNewRelease = {
  version: "0.410.0",
  date: "2026-12-29",
  slides: [
    {
      area: "IT-Bestand",
      title: "Das Netz auf einen Blick",
      text: "Die neue Seite „Topologie“ zeigt, wie Switches und Firewalls zusammenhängen. Klick auf ein Gerät: Du siehst seinen Weg zur Firewall und was ohne Netz ist, wenn es ausfällt.",
      art: "netzplan",
      link: { to: "/bestand/racks/topologie", label: "Zur Topologie" },
      roles: ["Racks."],
    },
  ],
};

const EINTRITTE: WhatsNewRelease = {
  version: "0.369.0",
  date: "2026-12-27",
  slides: [
    {
      area: "IT-Bestand",
      title: "Neue Personen: alles auf einer Seite",
      text: "Unter „Eintritte“ steht für jede neue Person, was die IT bis zum ersten Tag erledigt. Geräte, Software und Konto hakt die Werkbank selbst ab, sobald sie da sind.",
      art: "bestand",
      link: { to: "/bestand/eintritte", label: "Zu den Eintritten" },
      roles: ["Bestand.", "Lizenzen."],
    },
    {
      area: "IT-Bestand",
      title: "Am ersten Tag kommt eine Mail",
      text: "Die Werkbank schickt der neuen Person eine Mail mit Anleitungen aus der Dokumentation. Text und Seiten stellst du je Vorlage zusammen, Antworten werden auf Wunsch ein Ticket.",
      art: "inhalt",
      link: { to: "/bestand/eintrittsmails", label: "Mails einrichten" },
      roles: ["Bestand.Editor"],
    },
  ],
};

const KABEL: WhatsNewRelease = {
  version: "0.332.0",
  date: "2026-12-26",
  slides: [
    {
      area: "IT-Bestand",
      title: "Sieh, wohin ein Anschluss führt",
      text: "Klick an einem Rack-Gerät einen Anschluss an. Du siehst den ganzen Weg mit allen Geräten, Kabeln und Räumen und verbindest dort auch.",
      art: "abgleich",
      link: { to: "/bestand/racks/geraete", label: "Zu den Rack-Geräten" },
      roles: ["Racks."],
    },
    {
      area: "IT-Bestand",
      title: "Strecken zwischen den Räumen",
      text: "Fest verlegte Leitungen zwischen zwei Patchfeldern trägst du einmal ein. Danach steckst du nur noch vorn, und der Weg führt in den anderen Raum.",
      art: "inhalt",
      link: { to: "/bestand/racks/kabel?reiter=fest", label: "Zu den festen Leitungen" },
      roles: ["Racks."],
    },
  ],
};

const RACKS: WhatsNewRelease = {
  version: "0.331.0",
  date: "2026-12-26",
  slides: [
    {
      area: "IT-Bestand",
      title: "Racks von vorn und hinten",
      text: "Serverräume und Etagenverteiler zeigen ihre Racks mit allen Geräten. Tipp auf einen freien Platz, um dort etwas einzutragen.",
      art: "bestand",
      link: { to: "/bestand/racks", label: "Zu den Racks" },
      roles: ["Racks."],
    },
    {
      area: "IT-Bestand",
      title: "Jedes Gerät mit seinen Anschlüssen",
      text: "Server, Switches und Patchfelder haben nummerierte Anschlüsse, die du beschriften kannst. Firmware, Wartung und eigene Felder stehen daneben.",
      art: "inhalt",
      link: { to: "/bestand/racks/geraete", label: "Zu den Rack-Geräten" },
      roles: ["Racks."],
    },
    {
      area: "IT-Bestand",
      title: "Räume für Racks kennzeichnen",
      text: "Wähl in Standorte einen Raum und stell ihn auf Serverraum oder Etagenverteiler. Danach lassen sich dort Racks anlegen.",
      art: "hinweis",
      link: { to: "/bestand/standorte", label: "Zu den Standorten" },
      roles: ["Standorte.Admin"],
    },
  ],
};

const INTERNE_NETZE: WhatsNewRelease = {
  version: "0.330.0",
  date: "2026-12-25",
  slides: [
    {
      area: "IT-Bestand",
      title: "Alle IP-Adressen an einem Ort",
      text: "Interne Netze, ihre Adressen und die öffentlichen Blöcke stehen in einer Liste. Die Suche findet jede Adresse, auch nach ihrem Namen im DNS.",
      art: "bestand",
      link: { to: "/bestand/netz/netze", label: "Zu den IP-Adressen" },
      roles: ["Netz."],
    },
    {
      area: "IT-Bestand",
      title: "Schnell eingetragen",
      text: "Netze und Adressen legst du einzeln an oder fügst sie als Liste aus Excel ein. Die nächste freie Adresse schlägt die Werkbank vor.",
      art: "abgleich",
      roles: ["Netz."],
    },
    {
      area: "IT-Bestand",
      title: "Jede Abteilung pflegt ihre Netze",
      text: "Lesen dürfen alle mit dem Recht „Netz“ alles. Wer was ändern darf, legen Bereiche fest; anlegen kann sie, wer die Stufe „Verwalten“ hat.",
      art: "hinweis",
      roles: ["Netz."],
    },
  ],
};

const AUSTRITTE: WhatsNewRelease = {
  version: "0.318.0",
  date: "2026-12-23",
  slides: [
    {
      area: "IT-Bestand",
      title: "Ein Austritt je Person",
      text: "Ist ein Konto in Entra deaktiviert oder gelöscht, steht alles Offene zu der Person an einem Ort: Stelle, Geräte, Lizenz, Kontingent und Software.",
      art: "bestand",
      link: { to: "/bestand/austritte", label: "Zu den Austritten" },
      roles: ["Bestand.", "Lizenzen.", "Software."],
    },
    {
      area: "IT-Bestand",
      title: "Jeder erledigt seinen Teil",
      text: "„Für dich offen“ zeigt, wo dein Bereich noch etwas zu tun hat. Sind alle Teile erledigt, schließt sich der Austritt von selbst.",
      art: "abgleich",
      roles: ["Bestand.", "Lizenzen.", "Software."],
    },
    {
      area: "IT-Bestand",
      title: "Kein Austritt? Grund eintragen",
      text: "Bei einer längeren Abwesenheit trägst du einen Grund ein und schließt den Austritt. Wird das Konto gelöscht, öffnet er sich wieder.",
      art: "hinweis",
      roles: ["Bestand.Editor", "Lizenzen.Verwaltung", "Software.Manager"],
    },
  ],
};

const NETZ: WhatsNewRelease = {
  version: "0.302.0",
  date: "2026-12-22",
  slides: [
    {
      area: "IT-Bestand",
      title: "DNS-Zonen in der Werkbank",
      text: "Unter Netz › DNS-Zonen pflegst du, wie deine Zonen aussehen sollen. Eine Zonendatei deines Anbieters liest du mit Vorschau ein; nichts ändert sich beim Anbieter.",
      art: "bestand",
      link: { to: "/bestand/netz/dns", label: "Zu den DNS-Zonen" },
      roles: ["Netz."],
    },
    {
      area: "IT-Bestand",
      title: "Der DNS-Abgleich zieht um",
      text: "Der DNS-Abgleich vergleicht jetzt die Zonen der Werkbank mit dem öffentlichen DNS und steht unter Netz. Ist die Zone veraltet, übernimmst du den öffentlichen Stand mit einem Klick.",
      art: "abgleich",
      link: { to: "/bestand/netz/abgleich", label: "Zum DNS-Abgleich" },
      roles: ["Netz."],
    },
    {
      area: "Verwaltung",
      title: "Ohne NetBox",
      text: "Die Zonen holst du einmal unter „Import und Export“ aus NetBox und entfernst danach die Verbindung unter Verwaltung › Verbindungen. Der Abgleich hat dort einen eigenen Abschnitt.",
      art: "hinweis",
      roles: ["Werkbank.Admin"],
    },
  ],
};

const ZUSTAENDIGKEITEN: WhatsNewRelease = {
  version: "0.297.0",
  date: "2026-12-19",
  slides: [
    {
      area: "IT-Bestand",
      title: "Wer ist zuständig?",
      text: "Unter „Zuständigkeiten“ siehst du für jede Software und jedes Laufwerk, wer zuständig ist und in welcher Rolle. Fehlt eine Pflichtrolle, zeigt die Liste einen Hinweis.",
      art: "bestand",
      link: { to: "/bestand/zustaendigkeiten", label: "Zu den Zuständigkeiten" },
      roles: ["Bestand.", "Software."],
    },
    {
      area: "IT-Bestand",
      title: "Eigene Rollen, eine Stelle",
      text: "Die Rollen legt ihr selbst fest, etwa „verantwortlich“ oder „gibt Zugriffe frei“. Die Ansprechpartner einer Software sind dieselben Einträge wie in den Zuständigkeiten.",
      art: "inhalt",
      roles: ["Bestand.", "Software."],
    },
    {
      area: "IT-Bestand",
      title: "Wenn jemand wechselt",
      text: "Wähl mehrere Einträge und ersetze eine Person in einem Schritt durch eine andere. Die Rollen bleiben dabei gleich.",
      art: "abgleich",
      roles: ["Bestand.", "Software."],
    },
  ],
};

const JAHRESPLANUNG: WhatsNewRelease = {
  version: "0.287.0",
  date: "2026-12-16",
  slides: [
    {
      area: "IT-Budget",
      title: "Die Jahresplanung rechnet mit",
      text: "Unter „Jahresplanung“ rechnet die Werkbank die Fixkosten aus deinen Verträgen: Zahlungen im Jahr, aufgeteilt nach Anteilen. Ohne Vertrag zählt der Betrag am Budgetposten.",
      art: "inhalt",
      link: { to: "/budget/jahresplanung", label: "Zur Jahresplanung" },
      roles: ["Budget."],
    },
    {
      area: "IT-Budget",
      title: "Abweichend planen, mit Grund",
      text: "Weißt du es besser, planst du einen Posten abweichend und nennst den Grund. Oben siehst du sofort, wie viel Puffer der Rahmen für Ungeplantes lässt.",
      art: "abgleich",
      roles: ["Budget."],
    },
    {
      area: "IT-Budget",
      title: "Ein fester Rahmen",
      text: "Der Rahmen ist ein fester Betrag und gilt weiter, bis du ihn änderst. Planst du mehr, siehst du beim Puffer, um wie viel.",
      art: "hinweis",
      roles: ["Budget."],
    },
  ],
};

const AUFGABEN: WhatsNewRelease = {
  version: "0.279.0",
  date: "2026-12-15",
  slides: [
    {
      area: "Werkbank",
      title: "Deine Aufgaben auf einen Blick",
      text: "Oben rechts öffnet „Meine Aufgaben“ jetzt ein Fenster wie die Glocke. Du siehst alles, was dich gerade braucht, ohne die Seite zu verlassen. Am Handy findest du es unten unter „Aufgaben“.",
      art: "hinweis",
    },
    {
      area: "Werkbank",
      title: "Klar, was zu tun ist",
      text: "Jede Aufgabe sagt in einem Satz, was zu tun ist, zum Beispiel „Rechnung prüfen und buchen“, und nennt ihren Bereich wie im Menü. Oben steht, was eine Frist hat, dann, was nur dich betrifft.",
      art: "inhalt",
    },
    {
      area: "Werkbank",
      title: "Ein Klick, die richtigen Einträge",
      text: "Ein Klick auf eine Aufgabe öffnet die Liste schon passend gefiltert: nur die Rechnungen zum Prüfen, nur die Verträge mit naher Kündigung, nur die Rückmeldungen mit neuer Antwort.",
      art: "abgleich",
      link: { to: "/", label: "Zur Startseite" },
    },
  ],
};

const STELLENPLAN: WhatsNewRelease = {
  version: "0.262.0",
  date: "2026-12-09",
  slides: [
    {
      area: "IT-Bestand und Lizenzverwaltung",
      title: "Ein Stellenplan für beide",
      text: "IT-Bestand und Lizenzverwaltung nutzen jetzt dieselben Stellen. Abteilung, Person und Bezeichnung gelten in beiden Bereichen; Geräte pflegt der IT-Bestand, Pakete die Lizenzverwaltung.",
      art: "bestand",
      roles: ["Bestand.", "Lizenzen."],
    },
    {
      area: "Stellenplan",
      title: "Zusammenführung prüfen",
      text: "Beim Update hat die Werkbank nur sicher Zusammengehöriges verbunden. Was du entscheiden musst, steht unter „Zusammenführung prüfen“ in der Lizenzverwaltung und im IT-Bestand. Gelöscht wurde nichts.",
      art: "abgleich",
      roles: ["Bestand.Editor", "Lizenzen.Verwaltung"],
    },
    {
      area: "Stellenplan",
      title: "Ein Abgleich mit der Personalliste",
      text: "Es gibt nur noch einen Abgleich, in beiden Bereichen derselbe. Personen ohne Konto in Entra stehen jetzt mit ihrem Namen auf der Stelle, Zeilen ohne Namen werden freie Stellen.",
      art: "abgleich",
      roles: ["Bestand.Editor", "Lizenzen.Verwaltung"],
    },
    {
      area: "Lizenzverwaltung",
      title: "Kontingente je Abteilung",
      text: "Organisationen gibt es nicht mehr. Kontingente hängen an einer Abteilung, und in der Liste der Stellen filterst und gruppierst du nach Abteilung.",
      art: "hinweis",
      link: { to: "/m365/lizenzverwaltung/kontingente", label: "Zu den Kontingenten" },
      roles: ["Lizenzen."],
    },
  ],
};

const SOFTWARE: WhatsNewRelease = {
  version: "0.244.0",
  date: "2026-12-06",
  slides: [
    {
      area: "IT-Bestand",
      title: "Software an einem Ort",
      text: "Programme, Dienste und Pakete mit Lizenzen, Vertrag aus dem IT-Budget und Ansprechpartnern. Die Liste zeigt, wo Lizenzen knapp werden oder eine Kündigung ansteht.",
      art: "bestand",
      link: { to: "/bestand/software", label: "Zur Software" },
      roles: ["Software."],
    },
    {
      area: "IT-Bestand",
      title: "Wer hat welche Lizenz?",
      text: "Je Kontingent pflegst du die Nutzerliste. Die Werkbank gleicht sie stündlich mit den Entra-Gruppen ab und zeigt Abweichungen. In Entra ändert sie nichts.",
      art: "abgleich",
      link: { to: "/bestand/software", label: "Zur Software" },
      roles: ["Software."],
    },
    {
      area: "Tickets",
      title: "Software am Ticket",
      text: "Im Ticket schlägt die Werkbank passende Software vor, nur aus Name und Stichwörtern. Mit dem Recht „Software lesen“ siehst du gleich Lizenzen und Ansprechpartner beim Hersteller.",
      art: "ticket",
      link: { to: "/tickets", label: "Zu den Tickets" },
      roles: [TICKETS_MEMBER],
    },
    {
      area: "IT-Projekte",
      title: "Einführen und ablösen",
      text: "Im neuen Modul „Software“ verknüpfst du, was ein Projekt einführt oder ablöst. Beim Abschluss schlägt die Werkbank vor, die Software in oder außer Betrieb zu nehmen.",
      art: "projekt",
      link: { to: "/projekte", label: "Zu den Projekten" },
      roles: ["Projekte."],
    },
    {
      area: "Dokumentation",
      title: "Den Überblick behalten",
      text: "Rechts neben dem Text steht immer „Auf dieser Seite“ mit allen Überschriften, darunter die Kommentare. Mit „/inh“ fügst du ein Inhaltsverzeichnis ein; Diagramme zeigen nur die Grafik, bis du den Code brauchst.",
      art: "inhalt",
      link: { to: "/doku", label: "Zur Dokumentation" },
      roles: ["Doku."],
    },
    {
      area: "Werkbank",
      title: "Neue Version? Ein Hinweis unten rechts",
      text: "Gibt es eine neue Version, erscheint unten rechts eine kleine Karte statt eines Bands über der Seite. Neu geladen wird erst, wenn du es willst.",
      art: "hinweis",
    },
  ],
};

/** Alle großen Releases mit Folien, neueste zuerst. */
export const HIGHLIGHTS: readonly WhatsNewRelease[] = [
  TOPOLOGIE,
  EINTRITTE,
  KABEL,
  RACKS,
  INTERNE_NETZE,
  AUSTRITTE,
  NETZ,
  ZUSTAENDIGKEITEN,
  JAHRESPLANUNG,
  AUFGABEN,
  STELLENPLAN,
  SOFTWARE,
];

/** Das neueste große Release: seine Folien erscheinen nach der Anmeldung. */
export const WHATS_NEW: WhatsNewRelease = TOPOLOGIE;

/** Folien eines Releases, falls es ein großes Release ist. */
export function highlightsFor(version: string): WhatsNewRelease | null {
  return HIGHLIGHTS.find((entry) => entry.version === version) ?? null;
}

/** Folien, die diese Person sehen darf. */
export function slidesFor(release: WhatsNewRelease, roles: readonly string[]): WhatsNewSlide[] {
  return release.slides.filter(
    (slide) =>
      !slide.roles || slide.roles.some((want) => roles.some((role) => role.startsWith(want))),
  );
}
