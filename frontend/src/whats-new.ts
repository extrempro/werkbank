/**
 * „Was ist neu“: Folien zum letzten großen Release, als Fenster nach der Anmeldung.
 *
 * Nur bei großen Releases eintragen. Jede Folie: Bereich, Überschrift, zwei bis drei Sätze,
 * eine gezeichnete Grafik (components/WhatsNewArt.tsx, nur Platzhalter-Daten) und optional ein
 * Link. `roles` schränkt die Folie auf Personen mit einer dieser Rollen ein (Anfang des Namens
 * genügt, z. B. „Software.“); ohne `roles` sieht sie jede Person.
 */

import { TICKETS_MEMBER } from "./navigation";

export type WhatsNewArt = "bestand" | "abgleich" | "ticket" | "projekt" | "inhalt" | "hinweis";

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
  slides: readonly WhatsNewSlide[];
}

export const WHATS_NEW: WhatsNewRelease = {
  version: "0.244.0",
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

/** Folien, die diese Person sehen darf. */
export function slidesFor(release: WhatsNewRelease, roles: readonly string[]): WhatsNewSlide[] {
  return release.slides.filter(
    (slide) =>
      !slide.roles || slide.roles.some((want) => roles.some((role) => role.startsWith(want))),
  );
}
