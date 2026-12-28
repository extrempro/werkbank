/**
 * Aufbau des Handbuchs: Bereiche (wie in der Bereichsleiste), darin Teile (wie die Gruppen im
 * Seitenmenü) und je Thema eine Seite. Die Inhalte stehen als Daten in `content.ts` und werden
 * als Text dargestellt, nie als HTML.
 */

/** Verweis auf ein Thema im Handbuch: Bereich und Thema. */
export type TopicTarget = readonly [area: string, topic: string];

/** Ein Schritt einer Anleitung, bei der jeder Schritt ein anderes Recht brauchen kann. */
export interface PathStep {
  title: string;
  /** Muss nicht sein; in der Ablaufgrafik gestrichelt. */
  optional?: boolean;
  /** Welches Recht der Schritt braucht, z. B. „Netz: Pflegen“ */
  right: string;
  text: string;
  /** Pflichtangaben in der Werkbank */
  required: string;
  /** Gut zu wissen */
  note?: string;
  topic?: TopicTarget;
}

/** Station eines Kabelwegs; `next` benennt die Verbindung zur nächsten Station. */
export interface WayStop {
  name: string;
  port: string;
  next?: string;
}

/**
 * Bausteine einer Seite. `figure` sind gezeichnete Grafiken (pages/handbook/figures): Die
 * Übersicht zeigt, wie Standorte, Netz und Racks zusammenhängen, der Ablauf die Schritte des
 * Bausteins `path` auf derselben Seite. Ihr Inhalt steht immer auch als Text auf der Seite.
 */
export type Block =
  | { kind: "text"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "list"; items: readonly string[] }
  | { kind: "steps"; items: readonly string[] }
  | { kind: "hint"; text: string }
  | {
      kind: "terms";
      items: readonly (readonly [term: string, meaning: string, topic?: TopicTarget])[];
    }
  | { kind: "faq"; items: readonly (readonly [question: string, answer: string])[] }
  | {
      kind: "table";
      caption: string;
      head: readonly string[];
      rows: readonly (readonly string[])[];
    }
  | { kind: "way"; stops: readonly WayStop[] }
  | { kind: "path"; steps: readonly PathStep[] }
  | { kind: "figure"; figure: "overview" | "flow" };

/** Verweis auf eine Seite der Werkbank. */
export interface PageLink {
  to: string;
  label: string;
  /** Nur für diese Rollen, wenn die Seite weniger Personen sehen als das Thema */
  roles?: readonly string[];
}

/** Ein Thema: eine Seite im Handbuch. */
export interface Topic {
  id: string;
  title: string;
  /** Nur für diese Rollen; ohne Angabe gelten die Rollen des Teils bzw. Bereichs. */
  roles?: readonly string[];
  blocks: readonly Block[];
  links?: readonly PageLink[];
  /** Passende Themen am Ende der Seite; nur sichtbare werden gezeigt. */
  topics?: readonly TopicTarget[];
  /** Zeigt zusätzlich alle Erklärungen der Info-Symbole (Begriffe A–Z). */
  glossary?: boolean;
}

/** Teil eines Bereichs mit Überschrift im Menü (z. B. „Ausgaben“ im IT-Budget). */
export interface Part {
  title: string | null;
  /** Nur für diese Rollen; ohne Angabe gelten die Rollen des Bereichs. */
  roles?: readonly string[];
  topics: readonly Topic[];
}

export interface Area {
  id: string;
  title: string;
  /** Ein Satz für die Übersicht. */
  summary: string;
  /** Wer den Bereich sieht; `null`: alle (oder wie bei Teilen und Themen angegeben). */
  roles: readonly string[] | null;
  parts: readonly Part[];
}
