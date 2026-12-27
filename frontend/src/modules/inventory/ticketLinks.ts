import { deleteJson, getJson, patchJson, postJson } from "../../api";
import {
  ENTRIES_PATH,
  INVENTORY_ISSUES_PATH,
  INVENTORY_LOANS_PATH,
  INVENTORY_RETURNS_PATH,
} from "../../navigation";

/* Tickets an Verleih, Ausgabe, Rückgabe und Eintritt (spec.md, IT-Bestand „Tickets an Vorgängen“). */

const BASE = "/api/inventory";

export type ProcessKind = "verleih" | "ausgabe" | "rueckgabe" | "eintritt";

export const PROCESS_LABELS: Record<ProcessKind, string> = {
  verleih: "Verleih",
  ausgabe: "Ausgabe",
  rueckgabe: "Rückgabe",
  eintritt: "Eintritt",
};

export interface LinkedTicket {
  number: number;
  label: string;
  /** leer, wenn du das Ticket nicht sehen darfst */
  subject: string | null;
  status: string | null;
  status_label: string | null;
  open: boolean;
  readable: boolean;
  can_edit: boolean;
  expected_status: string | null;
  expected_assignee_oid: string | null;
  linked_by: string;
  linked_by_oid: string | null;
  linked_at: string;
}

export interface ProcessTickets {
  tickets: LinkedTicket[];
  /** Vorgang fertig (zurück, übergeben, abgeschlossen, abgebrochen) */
  done: boolean;
}

export interface TicketSuggestion {
  number: number;
  label: string;
  subject: string;
  status_label: string;
  area: string;
  created_at: string;
  reporter_match: boolean;
}

export interface LinkedProcess {
  kind: ProcessKind;
  kind_label: string;
  id: number;
  number: string;
  state_label: string;
  done: boolean;
  detail: string;
}

export interface TicketProcesses {
  processes: LinkedProcess[];
  can_create: boolean;
  /** Eintritte legt auch die Lizenzverwaltung an */
  can_create_entry: boolean;
  reporter_mail: string;
}

export function processPath(kind: ProcessKind, id: number | "neu"): string {
  // Eintritte öffnen im Blatt über der Liste, nicht auf einer eigenen Seite
  if (kind === "eintritt") {
    return `${ENTRIES_PATH}?${id === "neu" ? "neu=1" : `auswahl=${id}`}`;
  }
  const base =
    kind === "verleih"
      ? INVENTORY_LOANS_PATH
      : kind === "ausgabe"
        ? INVENTORY_ISSUES_PATH
        : INVENTORY_RETURNS_PATH;
  return `${base}/${id}`;
}

/** Adresse zum Anlegen aus einem Ticket: Ticket und Melder (Mailadresse) vorbelegt. */
export function newFromTicketPath(kind: ProcessKind, ticket: number, mail: string): string {
  const params = new URLSearchParams({ ticket: String(ticket) });
  // Wer einen Eintritt meldet, ist nicht die neue Person: nur das Ticket mitgeben
  if (kind === "eintritt") {
    return `${processPath(kind, "neu")}&${params.toString()}`;
  }
  if (mail) {
    params.set("melder", mail);
  }
  // Eine Rückgabe startet in der Liste (über die Stelle der Person)
  const base = kind === "rueckgabe" ? INVENTORY_RETURNS_PATH : processPath(kind, "neu");
  return `${base}?${params.toString()}`;
}

/** Ticket und Melder aus der Adresse (beim Anlegen aus einem Ticket). */
export function ticketFromAddress(search: string = window.location.search): {
  ticket: number | null;
  mail: string;
} {
  const params = new URLSearchParams(search);
  const raw = Number(params.get("ticket"));
  return {
    ticket: Number.isInteger(raw) && raw > 0 ? raw : null,
    mail: (params.get("melder") ?? "").slice(0, 320),
  };
}

export function fetchProcessTickets(kind: ProcessKind, id: number): Promise<ProcessTickets> {
  return getJson(`${BASE}/${kind}/${id}/tickets`);
}

export function linkTicket(kind: ProcessKind, id: number, number: number): Promise<ProcessTickets> {
  return postJson(`${BASE}/${kind}/${id}/tickets`, { number }, { quiet: true });
}

export function unlinkTicket(
  kind: ProcessKind,
  id: number,
  number: number,
): Promise<ProcessTickets> {
  return deleteJson(`${BASE}/${kind}/${id}/tickets/${number}`, { quiet: true });
}

export function fetchTicketSuggestions(mail: string, query: string): Promise<TicketSuggestion[]> {
  const params = new URLSearchParams();
  if (mail) {
    params.set("mail", mail);
  }
  if (query.trim()) {
    params.set("q", query.trim().slice(0, 100));
  }
  return getJson(`${BASE}/ticket-suggestions?${params.toString()}`);
}

export function fetchTicketProcesses(ticket: number): Promise<TicketProcesses> {
  return getJson(`${BASE}/tickets/${ticket}/processes`);
}

/** Ticket auf „Gelöst“ setzen (wie im Ticket selbst; Mail an den Melder je Bereich). */
export function solveTicket(ticket: LinkedTicket): Promise<unknown> {
  return patchJson(`/api/tickets/${ticket.number}`, {
    expected_status: ticket.expected_status,
    expected_assignee_oid: ticket.expected_assignee_oid,
    status: "solved",
  });
}
