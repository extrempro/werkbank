import { getJson, postJson, putJson } from "../../api";

/** Mails zu Eintritten: Texte aus der Dokumentation, je Seite freigegeben (docs/spec.md). */
const BASE = "/api/inventory/entry-mails";
const QUIET = { quiet: true };

/** Leere, abgeschottete Seite, in der die Vorschau einer Mail erscheint. */
export const MAIL_FRAME_URL = `${BASE}/rahmen`;

export type PageState = "offen" | "frei" | "geaendert";
export type MailForm = "text" | "pdf";

export const PAGE_STATES: Record<PageState, { label: string; pill: string }> = {
  offen: { label: "nicht freigegeben", pill: "pill-neutral" },
  frei: { label: "freigegeben", pill: "pill-ok" },
  geaendert: { label: "seit der Freigabe geändert", pill: "pill-todo" },
};

/** Fertige Mail zum Ansehen, dazu alles, was vor dem Verschicken auffällt. */
export interface MailPreview {
  subject: string;
  sender: string;
  html: string;
  files: string[];
  words: number;
  long: boolean;
  left_out: string[];
  missing: number;
  problem: string;
}

export interface MailPage {
  id: string;
  title: string;
  state: PageState;
  approved_at: string | null;
  approved_by: string;
  templates: string[];
  readable: boolean;
}

export interface MailSettings {
  space_id: number | null;
  space: string;
  area_id: number | null;
  sender: string;
  signature: string;
  problem: string;
  lead_subject: string;
  lead_body: string;
  spaces: { id: number; name: string }[];
  areas: { id: number; name: string; sender: string; mailbox: string; signature: string }[];
  pages: MailPage[];
  placeholders: string[];
}

export type MailSettingsInput = Pick<
  MailSettings,
  "space_id" | "area_id" | "lead_subject" | "lead_body"
>;

/** Ein Teil der Mail: eine Doku-Seite oder freier Text. */
export interface MailPart {
  page_id: string | null;
  text: string;
  form: MailForm;
  /** Kennung der Aufgabe, ohne die der Teil wegfällt; leer: kommt immer mit */
  step: string;
}

export interface MailPlan {
  subject: string;
  parts: MailPart[];
}

export interface TemplateMail {
  template: string;
  steps: { id: string; title: string }[];
  mail: MailPlan | null;
  space: string;
  pages: MailPage[];
  placeholders: string[];
}

export interface PageApproval {
  in_mails: boolean;
  state: PageState;
  approved_at: string | null;
  approved_by: string;
  templates: string[];
  can_approve: boolean;
}

export interface ApprovalPreview {
  revision: number;
  preview: MailPreview;
  changes: { kind: "weg" | "neu"; text: string }[];
  more_changes: boolean;
  /** Wohin die Links der Seite führen */
  links: { text: string; url: string }[];
  more_links: boolean;
  unknown: string[];
  secret: boolean;
}

export const fetchMailSettings = (): Promise<MailSettings> => getJson(`${BASE}/settings`);
export const saveMailSettings = (body: MailSettingsInput): Promise<MailSettings> =>
  putJson(`${BASE}/settings`, body, QUIET);
export const previewLeadText = (subject: string, body: string): Promise<MailPreview> =>
  postJson(`${BASE}/lead-preview`, { subject, body }, QUIET);

export const fetchTemplateMail = (id: number): Promise<TemplateMail> =>
  getJson(`${BASE}/templates/${id}`);
export const saveTemplateMail = (id: number, mail: MailPlan | null): Promise<TemplateMail> =>
  putJson(`${BASE}/templates/${id}`, { mail }, QUIET);
export const previewMail = (mail: MailPlan, steps: string[]): Promise<MailPreview> =>
  postJson(`${BASE}/preview`, { mail, steps }, QUIET);

export const fetchPageApproval = (pageId: string): Promise<PageApproval> =>
  getJson(`${BASE}/pages/${pageId}`);
export const fetchApprovalPreview = (pageId: string): Promise<ApprovalPreview> =>
  getJson(`${BASE}/pages/${pageId}/preview`);
export const approvePage = (pageId: string, revision: number): Promise<PageApproval> =>
  postJson(`${BASE}/pages/${pageId}/approve`, { revision }, QUIET);
export const withdrawPage = (pageId: string): Promise<PageApproval> =>
  postJson(`${BASE}/pages/${pageId}/withdraw`);

/** Vorschau, oder der verschickte Text, wenn die Mail schon weg ist. */
export const fetchEntryMail = (
  entryId: number,
): Promise<{ sent_text: string; preview: MailPreview | null }> =>
  getJson(`${BASE}/entries/${entryId}`);
export const fetchLeadMail = (entryId: number): Promise<MailPreview> =>
  getJson(`${BASE}/entries/${entryId}/lead`);
export const sendEntryMail = (entryId: number, incomplete: boolean): Promise<unknown> =>
  postJson(`${BASE}/entries/${entryId}/send`, { incomplete });
export const sendLeadMail = (entryId: number): Promise<unknown> =>
  postJson(`${BASE}/entries/${entryId}/lead`);
