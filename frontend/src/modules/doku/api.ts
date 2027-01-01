import type { DepartmentRef } from "../inventory/api";
import { ApiError, deleteJson, getJson, postJson, putJson } from "../../api";
import { DOKU_ADMIN_PATH, DOKU_PATH } from "../../navigation";
import type { GroupPurpose, LicenseModel, SoftwareKind, SoftwareStatus } from "../software/api";

export { DOKU_ADMIN_PATH, DOKU_PATH };

const BASE = "/api/doku";
const QUIET = { quiet: true };

export type SpaceRole = "read" | "edit" | "manage" | "none";
export type PageRole = "read" | "edit" | "none";

export const SPACE_ROLE_LABELS: Record<Exclude<SpaceRole, "none">, string> = {
  read: "Lesen",
  edit: "Bearbeiten",
  manage: "Verwalten",
};
export const PAGE_ROLE_LABELS: Record<PageRole, string> = {
  read: "Lesen",
  edit: "Bearbeiten",
  none: "Kein Zugriff",
};

/** Inhalt des Editors (ProseMirror-JSON). */
export type DocJson = Record<string, unknown>;

export interface SpaceRef {
  id: number;
  name: string;
  /** Emoji vor dem Namen, leer: keins */
  icon: string;
  description: string;
  /** „none“: nicht Mitglied, nur einzelne Seiten mit eigenen Rechten */
  role: SpaceRole;
  archived: boolean;
}

export interface DokuMe {
  is_admin: boolean;
  spaces: SpaceRef[];
  /** Adresse des Passwort-Tresors für „Bitwarden-Einträge“, leer: keiner eingestellt */
  vault_url: string;
}

export interface TreePage {
  id: string;
  parent_id: string | null;
  title: string;
  icon: string;
  position: number;
  own_rights: boolean;
  locked: boolean;
  can_edit: boolean;
}

export interface TreeSpace extends SpaceRef {
  pages: TreePage[];
}

export interface Crumb {
  id: string;
  title: string;
  icon?: string;
}

export interface DokuPageData {
  id: string;
  space_id: number;
  space: string;
  parent_id: string | null;
  path: Crumb[];
  title: string;
  icon: string;
  space_icon: string;
  content: DocJson;
  revision: number;
  role: "read" | "edit";
  can_manage_space: boolean;
  archived: boolean;
  locked: boolean;
  locked_by_name: string;
  locked_by_oid?: string | null;
  locked_at: string | null;
  own_rights: boolean;
  rights_from: Crumb | null;
  created_by_name: string;
  created_by_oid?: string | null;
  created_at: string;
  updated_by_name: string;
  updated_by_oid?: string | null;
  updated_at: string;
  versions: number;
}

export interface SearchHit {
  id: string;
  title: string;
  icon: string;
  space: string;
  snippet: string;
}

export interface Version {
  id: number;
  created_at: string;
  name: string;
  authors: string;
  note: string;
}

export interface VersionDetail extends Version {
  title: string;
  content: DocJson;
}

export interface PersonRight {
  oid: string;
  name: string;
  role: string;
}

export interface Rights {
  own_rights: boolean;
  inherited_from: Crumb | null;
  entries: PersonRight[];
  space_members: PersonRight[];
  can_manage_space: boolean;
}

export interface Person {
  oid: string;
  name: string;
  upn: string;
  department: string;
}

export function pagePath(id: string): string {
  return `${DOKU_PATH}/seite/${id}`;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

/** Seite aus der Adresse, z. B. /doku/seite/<id>. */
export function parsePagePath(path: string): string | null {
  const match = new RegExp(`^${DOKU_PATH}/seite/(${UUID})$`).exec(path);
  return match ? (match[1] ?? null) : null;
}

export type AdminTab = "arbeitsbereiche" | "rechte" | "versionen" | "papierkorb";
export const ADMIN_TABS: readonly { id: AdminTab; label: string }[] = [
  { id: "arbeitsbereiche", label: "Arbeitsbereiche" },
  { id: "rechte", label: "Seiten mit eigenen Rechten" },
  { id: "versionen", label: "Versionen" },
  { id: "papierkorb", label: "Papierkorb" },
];

export function adminPath(tab: AdminTab): string {
  return tab === "arbeitsbereiche" ? DOKU_ADMIN_PATH : `${DOKU_ADMIN_PATH}/${tab}`;
}

export function parseAdminPath(path: string): AdminTab | null {
  if (path === DOKU_ADMIN_PATH) {
    return "arbeitsbereiche";
  }
  const tab = ADMIN_TABS.find((entry) => path === `${DOKU_ADMIN_PATH}/${entry.id}`);
  return tab ? tab.id : null;
}

/** Seitenbaum neu laden (Seitenmenü und Seite hören darauf). */
export const TREE_CHANGED = "werkbank:doku-baum";

export function notifyTreeChanged(): void {
  window.dispatchEvent(new Event(TREE_CHANGED));
}

export function fetchDokuMe(): Promise<DokuMe> {
  return getJson(`${BASE}/me`);
}

export function fetchTree(): Promise<TreeSpace[]> {
  return getJson(`${BASE}/tree`);
}

export function searchPages(q: string): Promise<SearchHit[]> {
  return getJson(`${BASE}/search?${new URLSearchParams({ q }).toString()}`);
}

export function fetchPage(id: string): Promise<DokuPageData> {
  return getJson(`${BASE}/pages/${id}`);
}

export function createPage(body: {
  space_id: number;
  parent_id: string | null;
  title: string;
  icon?: string;
}): Promise<DokuPageData> {
  return postJson(`${BASE}/pages`, body, QUIET);
}

export function setPageIcon(id: string, icon: string): Promise<DokuPageData> {
  return putJson(`${BASE}/pages/${id}/icon`, { icon }, QUIET);
}

export function savePage(
  id: string,
  body: { title: string; content?: DocJson; revision: number },
): Promise<DokuPageData> {
  return putJson(`${BASE}/pages/${id}`, body, QUIET);
}

export interface DokuImage {
  id: string;
  width: number;
  height: number;
}

/** Bilder gehören einer Seite und haben deren Rechte. */
export function imageUrl(pageId: string, imageId: string): string {
  return `${BASE}/pages/${encodeURIComponent(pageId)}/images/${encodeURIComponent(imageId)}`;
}

/** Der Inhalt der Anfrage ist das Bild selbst, wie beim Foto eines Rack-Modells. */
export async function uploadImage(pageId: string, data: Blob): Promise<DokuImage> {
  const response = await fetch(`${BASE}/pages/${encodeURIComponent(pageId)}/images`, {
    method: "POST",
    credentials: "same-origin",
    headers: { Accept: "application/json", "Content-Type": data.type },
    body: data,
  });
  const body = (await response.json().catch(() => null)) as unknown;
  if (!response.ok) {
    const detail = (body as { detail?: unknown } | null)?.detail;
    throw new ApiError(response.status, false, typeof detail === "string" ? detail : null);
  }
  return body as DokuImage;
}

/** Bild einer anderen Seite (`source`) als Kopie hierher übernehmen */
export function copyImage(pageId: string, source: string, imageId: string): Promise<DokuImage> {
  const body = { page_id: source, image_id: imageId };
  return postJson(`${BASE}/pages/${encodeURIComponent(pageId)}/images/copy`, body, QUIET);
}

/** Platz im Seitenbaum: Seite darüber (null: oben) und Seite danach (null: am Ende). */
export interface Place {
  parent_id: string | null;
  before_id: string | null;
}

/** Rechte am neuen Platz; „zuruecknehmen“ gibt es nur beim Rückgängigmachen. */
export type MoveRights = "neu" | "behalten" | "zuruecknehmen";

export interface MoveRequest extends Place {
  /** Platz, an dem die Person die Seite gesehen hat; stimmt er nicht mehr, kommt 409 */
  seen: Place | null;
  rights: MoveRights | null;
  /** Bei „neu“: Prüfsumme der bestätigten Änderungen aus der Vorschau */
  check: string | null;
}

export interface RightChange {
  oid: string;
  name: string;
  before: PageRole;
  after: PageRole;
}

export interface MovePreview {
  changes: RightChange[];
  /** Unterseiten, für die dasselbe gilt */
  subpages: number;
  check: string | null;
}

export interface MovedPage extends DokuPageData {
  /** Anfrage, die das Verschieben zurücknimmt; null, wenn die Person das nicht darf */
  undo: MoveRequest | null;
}

/** Für wen ändert sich am neuen Platz das Recht? */
export function previewMove(id: string, parentId: string | null): Promise<MovePreview> {
  const query = parentId ? `?parent_id=${encodeURIComponent(parentId)}` : "";
  return getJson(`${BASE}/pages/${id}/move${query}`);
}

export function movePage(id: string, body: MoveRequest): Promise<MovedPage> {
  return postJson(`${BASE}/pages/${id}/move`, body, QUIET);
}

/** Seiten haben einen neuen Platz: Die offene Seite lädt Pfad und Rechte neu. */
export const PAGES_MOVED = "werkbank:doku-verschoben";

export function notifyPagesMoved(): void {
  window.dispatchEvent(new Event(PAGES_MOVED));
  notifyTreeChanged();
}

export function deletePage(id: string): Promise<{ ok: boolean }> {
  return deleteJson(`${BASE}/pages/${id}`, QUIET);
}

export function lockPage(id: string, locked: boolean): Promise<DokuPageData> {
  return locked
    ? postJson(`${BASE}/pages/${id}/lock`, {}, QUIET)
    : deleteJson(`${BASE}/pages/${id}/lock`, QUIET);
}

export function fetchVersions(id: string): Promise<Version[]> {
  return getJson(`${BASE}/pages/${id}/versions`);
}

export function fetchVersion(id: string, version: number): Promise<VersionDetail> {
  return getJson(`${BASE}/pages/${id}/versions/${version}`);
}

export function nameVersion(id: string, name: string): Promise<Version> {
  return postJson(`${BASE}/pages/${id}/versions`, { name }, QUIET);
}

export function restoreVersion(id: string, version: number, reason: string): Promise<DokuPageData> {
  return postJson(`${BASE}/pages/${id}/versions/${version}/restore`, { reason }, QUIET);
}

export function fetchRights(id: string): Promise<Rights> {
  return getJson(`${BASE}/pages/${id}/rights`);
}

export function saveRights(
  id: string,
  body: { own_rights: boolean; entries: PersonRight[] },
): Promise<Rights> {
  return putJson(`${BASE}/pages/${id}/rights`, body, QUIET);
}

export function saveMembers(spaceId: number, members: PersonRight[]): Promise<PersonRight[]> {
  return putJson(`${BASE}/spaces/${spaceId}/members`, { members }, QUIET);
}

export function searchPeople(q: string): Promise<Person[]> {
  return getJson(`${BASE}/people?${new URLSearchParams({ q }).toString()}`);
}

// --- Verwaltung ---------------------------------------------------------------------------

export interface AdminSpace {
  id: number;
  name: string;
  icon: string;
  description: string;
  archived: boolean;
  people: number;
  pages: number;
  own_rights: number;
  updated_at: string;
  members: PersonRight[];
}

export interface SpaceInput {
  name: string;
  icon: string;
  description: string;
  archived: boolean;
  members: PersonRight[];
}

export interface OwnRightsPage {
  id: string;
  title: string;
  space: string;
  summary: string;
  changed_by_name: string;
  changed_by_oid?: string | null;
  changed_at: string | null;
}

export interface TrashItem {
  id: string;
  title: string;
  space: string;
  pages: number;
  deleted_by_name: string;
  deleted_by_oid?: string | null;
  deleted_at: string;
  purge_at: string;
}

export interface DokuSettings {
  version_minutes: 5 | 10 | 30;
  keep_auto: "1y" | "immer";
  vault_url: string;
}

const ADMIN = `${BASE}/admin`;

export function fetchAdminSpaces(): Promise<AdminSpace[]> {
  return getJson(`${ADMIN}/spaces`);
}

export function createSpace(body: SpaceInput): Promise<AdminSpace> {
  return postJson(`${ADMIN}/spaces`, body, QUIET);
}

export function updateSpace(id: number, body: SpaceInput): Promise<AdminSpace> {
  return putJson(`${ADMIN}/spaces/${id}`, body, QUIET);
}

export function deleteSpace(id: number): Promise<{ ok: boolean }> {
  return deleteJson(`${ADMIN}/spaces/${id}`, QUIET);
}

export function fetchOwnRights(): Promise<OwnRightsPage[]> {
  return getJson(`${ADMIN}/own-rights`);
}

export function resetRights(id: string): Promise<{ ok: boolean }> {
  return postJson(`${ADMIN}/pages/${id}/reset-rights`, {}, QUIET);
}

export function fetchDokuSettings(): Promise<DokuSettings> {
  return getJson(`${ADMIN}/settings`);
}

export function saveDokuSettings(body: DokuSettings): Promise<DokuSettings> {
  return putJson(`${ADMIN}/settings`, body, QUIET);
}

export function fetchTrash(): Promise<TrashItem[]> {
  return getJson(`${ADMIN}/trash`);
}

/** `rights_kept`: Die Seite steht jetzt oben und behält ihre Rechte als eigene. */
export function restoreTrash(id: string): Promise<{ ok: boolean; rights_kept: boolean }> {
  return postJson(`${ADMIN}/trash/${id}/restore`, {}, QUIET);
}

export function purgeTrash(id: string): Promise<{ ok: boolean }> {
  return deleteJson(`${ADMIN}/trash/${id}`, QUIET);
}

/** Seiten eines Arbeitsbereichs als Baum (Kinder nach Reihenfolge). */
export interface PageNode extends TreePage {
  children: PageNode[];
}

export function buildTree(pages: TreePage[]): PageNode[] {
  const nodes = new Map<string, PageNode>(pages.map((p) => [p.id, { ...p, children: [] }]));
  const roots: PageNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parent_id ? nodes.get(node.parent_id) : undefined;
    (parent ? parent.children : roots).push(node);
  }
  // Bei gleicher Position gilt die Reihenfolge des Servers, sonst passte „Rückgängig“ nicht dazu
  const sort = (list: PageNode[]) => {
    list.sort((a, b) => a.position - b.position);
    list.forEach((node) => sort(node.children));
  };
  sort(roots);
  return roots;
}

// --- Phase D3: Kommentare, Verweise, Live-Bausteine, Rückverweise -------------------------

export interface DokuComment {
  id: string;
  author_name: string;
  author_oid?: string | null;
  text: string;
  mentions: string[];
  created_at: string;
  own: boolean;
}

export interface DokuThread {
  id: string;
  /** Relative Positionen im gemeinsamen Dokument (Base64); fehlt die Stelle, nur das Zitat */
  anchor: { from: string; to: string } | null;
  quote: string;
  created_by_name: string;
  created_by_oid?: string | null;
  created_at: string;
  resolved_at: string | null;
  resolved_by_name: string;
  resolved_by_oid?: string | null;
  comments: DokuComment[];
}

export interface Mentionable {
  oid: string;
  name: string;
}

export function fetchThreads(pageId: string): Promise<DokuThread[]> {
  return getJson(`${BASE}/pages/${pageId}/threads`);
}

export function createThread(
  pageId: string,
  body: { anchor: { from: string; to: string }; quote: string; text: string; mentions: string[] },
): Promise<DokuThread> {
  return postJson(`${BASE}/pages/${pageId}/threads`, body);
}

export function replyThread(
  threadId: string,
  body: { text: string; mentions: string[] },
): Promise<DokuThread> {
  return postJson(`${BASE}/threads/${threadId}/comments`, body);
}

export function resolveThread(threadId: string, resolved: boolean): Promise<DokuThread> {
  return putJson(`${BASE}/threads/${threadId}/resolved`, { resolved });
}

export function deleteComment(commentId: string): Promise<{ ok: boolean }> {
  return deleteJson(`${BASE}/comments/${commentId}`);
}

export function fetchMentionable(pageId: string, q: string): Promise<Mentionable[]> {
  return getJson(`${BASE}/pages/${pageId}/mentionable?q=${encodeURIComponent(q)}`);
}

export type RefKind =
  | "ticket"
  | "hardware"
  | "stelle"
  | "arbeitsplatz"
  | "raum"
  | "projekt"
  | "vertrag"
  | "software"
  | "bestandteil"
  | "laufwerk"
  | "team"
  | "zone"
  | "dnseintrag"
  | "ip"
  | "abteilung";

export const REF_KIND_LABELS: Record<RefKind, string> = {
  ticket: "Ticket",
  hardware: "Gerät",
  stelle: "Stelle",
  arbeitsplatz: "Arbeitsplatz",
  raum: "Raum",
  projekt: "IT-Projekt",
  vertrag: "Vertrag",
  software: "Software",
  bestandteil: "Bestandteil einer Software",
  laufwerk: "Laufwerk",
  team: "Team",
  zone: "DNS-Zone",
  dnseintrag: "DNS-Eintrag",
  ip: "Öffentliche IP-Adresse",
  abteilung: "Abteilung",
};

export interface RefData {
  kind: RefKind;
  id: string;
  /** Rechte im Bereich; ohne Rechte keine Angaben zum Objekt */
  allowed: boolean;
  found: boolean;
  title: string;
  status: string;
  detail: string;
  href: string;
}

export function resolveRefs(refs: { kind: RefKind; id: string }[]): Promise<RefData[]> {
  return postJson(`${BASE}/refs/resolve`, { refs }, QUIET);
}

export function searchRefs(kind: RefKind, q: string): Promise<RefData[]> {
  return getJson(`${BASE}/refs/search?kind=${kind}&q=${encodeURIComponent(q)}`);
}

export type LiveKind =
  | "tickets"
  | "geraete"
  | "projekt"
  | "vertraege"
  | "zustaendigkeiten"
  | "dns"
  | "geraet"
  | "rack"
  | "netz"
  | "softwarekarte";

/** Typen, nach denen der Live-Baustein „DNS-Zone“ filtern kann */
export const LIVE_DNS_TYPES = [
  "A",
  "AAAA",
  "CNAME",
  "MX",
  "TXT",
  "SPF",
  "CAA",
  "NS",
  "SRV",
  "PTR",
  "SOA",
] as const;

export const LIVE_KIND_LABELS: Record<LiveKind, { label: string; hint: string }> = {
  tickets: { label: "Ticketliste", hint: "Bereich, Status, Stichwort" },
  geraete: { label: "Geräteliste", hint: "Etage oder Raum, Art" },
  projekt: { label: "Projektstand", hint: "Fortschritt und offene Aufgaben" },
  vertraege: { label: "Vertragsfristen", hint: "Kündigungstermine der nächsten Monate" },
  zustaendigkeiten: {
    label: "Ansprechpartner",
    hint: "Intern und extern, für eine Software, ein Laufwerk oder ein Team",
  },
  dns: { label: "DNS-Zone", hint: "Einträge einer Zone mit Stand aus dem DNS-Abgleich" },
  geraet: { label: "Gerätekarte", hint: "Platz, Adresse und Stack eines Geräts im Rack" },
  rack: { label: "Rackansicht", hint: "Ein Rack von vorn oder hinten" },
  netz: { label: "Netz", hint: "Freie und vergebene Adressen eines internen Netzes" },
  softwarekarte: {
    label: "Softwarekarte",
    hint: "Zuständige, Vertrag, Lizenzen und Entra-Gruppen einer Software",
  },
};

export interface LiveAttrs {
  kind: LiveKind;
  area?: number | null;
  status?: "offen" | "alle" | null;
  q?: string | null;
  floor?: number | null;
  room?: number | null;
  hwkind?: number | null;
  project?: number | null;
  months?: 3 | 6 | 12 | null;
  /** Ansprechpartner: Eintrag der Zuständigkeiten (Software, Laufwerk oder Team) */
  subject?: number | null;
  /** DNS-Zone: Zone und Typ (Name über `q`) */
  zone?: number | null;
  rtype?: (typeof LIVE_DNS_TYPES)[number] | null;
  /** Gerätekarte: Gerät aus „Racks & Kabel“ */
  device?: number | null;
  /** Rackansicht: Rack und die Seite, die zuerst zu sehen ist */
  rack?: number | null;
  side?: LiveSide | null;
  /** Netz: internes Netz und Filter nach Zweck */
  subnet?: number | null;
  purpose?: string | null;
  /** Softwarekarte: Software oder Paket */
  software?: number | null;
}

export type LiveSide = "vorn" | "hinten";

export interface LiveRow {
  number: string;
  title: string;
  status: string;
  who: string;
  /** Bei Tickets: Objekt-ID der zuständigen Person (Avatar, Profil) */
  who_oid?: string | null;
  /** Fester Wert zum Status (Tickets, DNS), bestimmt das Aussehen */
  state?: string;
  /** Vertragsfristen: Kündigung bis und Tage bis dahin */
  date?: string;
  days?: number;
  /** Ansprechpartner von außen (Kontakt aus dem IT-Budget) */
  who_external?: boolean;
  /** Ansprechpartner: Stelle ohne Person */
  vacant?: boolean;
  email?: string;
  phone?: string;
  function?: string;
  /** Wann erreichbar (Kontakt aus dem IT-Budget) */
  hours?: string;
  topics?: string[];
  /** Hauptkontakt des Partners */
  primary?: boolean;
  /** Im IT-Budget als früherer Ansprechpartner geführt */
  former?: boolean;
  href: string;
}

export interface LiveProjectData {
  status: string;
  /** Fester Wert zum Status */
  state?: string;
  done: number;
  total: number;
  meeting: string | null;
  href: string;
  tasks: { text: string; due: string | null; overdue?: boolean }[];
}

export interface LiveDeviceData {
  /** Ohne Platz im Rack: null */
  place: {
    room: string;
    /** Standort, Abschnitt und Etage */
    path: string;
    rack: string;
    /** null: sitzt seitlich (`edge`) */
    unit: number | null;
    units: number;
    edge: "links" | "rechts" | "";
    side: LiveSide;
    href: string;
  } | null;
  /** Ohne Rack in einem Raum; `spot`: wo darin */
  standing?: { room: string; path: string; spot: string } | null;
  /** Verwaltungsadresse; leer: keine, oder ohne Recht „Netz“ nicht zu sehen */
  address: string;
  stack: { name: string; number: number; master: boolean; others: string[] } | null;
  model: string;
  firmware: string;
  firmware_on: string | null;
  maintenance_until: string | null;
  /** Zuständige Abteilung */
  responsible: string;
  /** Farbe und Kürzel, leer bei älteren Einträgen mit Stelle */
  department: DepartmentRef | null;
}

export interface LiveRackDevice {
  id: number;
  name: string;
  kind: string;
  kind_text: string;
  active: boolean;
  /** Unterste Höheneinheit, in halben Schritten */
  unit: number;
  units: number;
  side: LiveSide;
  half_depth: boolean;
  /** „Stack 1 · 2“ */
  stack: string;
}

/** Senkrechte Steckdosenleiste neben den Höheneinheiten */
export interface LiveRackStrip {
  id: number;
  name: string;
  kind_text: string;
  active: boolean;
  side: LiveSide;
  edge: "links" | "rechts";
}

export interface LiveRackData {
  name: string;
  units: number;
  /** Höheneinheiten, in denen vorn und hinten nichts sitzt */
  free: number;
  devices: LiveRackDevice[];
  upright: LiveRackStrip[];
}

export interface LiveSubnetData {
  cidr: string;
  usable: number;
  used: number;
  /** Frei zum Vergeben, ohne den DHCP-Bereich */
  free: number;
  dhcp: number;
  dhcp_from: string;
  dhcp_to: string;
}

export interface LiveSoftwareRole {
  role: string;
  people: {
    name: string;
    oid: string | null;
    external: boolean;
    vacant: boolean;
    /** Nur bei Ansprechpartnern von außen */
    phone: string;
  }[];
}

export interface LiveSoftwareQuota {
  id: number;
  name: string;
  model: LicenseModel;
  /** Ohne feste Menge: null */
  quantity: number | null;
  /** Nach Zahl geführt und nicht eingetragen: null */
  assigned: number | null;
  valid_until: string | null;
}

export interface LiveSoftwareGroup {
  oid: string;
  name: string;
  purpose: GroupPurpose;
  /** Name des Kontingents, wenn es mehrere gibt */
  quota: string;
  members: number | null;
  synced_at: string | null;
  failed: boolean;
}

export interface LiveSoftwareData {
  kind: SoftwareKind;
  /** Zahl der Bestandteile bei einem Paket, sonst null */
  components: number | null;
  description: string;
  status: SoftwareStatus;
  retired_on: string | null;
  version: string;
  partner: string;
  roles: LiveSoftwareRole[];
  contract: {
    title: string;
    ends_on: string | null;
    cancelled: boolean;
    notice_deadline: string | null;
    days: number | null;
    days_text: string;
  } | null;
  quotas: LiveSoftwareQuota[];
  groups: LiveSoftwareGroup[];
}

export interface LiveData {
  kind: LiveKind;
  allowed: boolean;
  title: string;
  rows: LiveRow[] | null;
  project: LiveProjectData | null;
  device?: LiveDeviceData | null;
  rack?: LiveRackData | null;
  subnet?: LiveSubnetData | null;
  software?: LiveSoftwareData | null;
  note: string;
  /** Alle Treffer; `rows` enthält nur die ersten */
  total?: number;
  /** Seite des Bereichs, der Zone, des Projekts oder des Eintrags */
  href?: string;
}

export interface LiveOptions {
  areas: { id: number; name: string }[];
  floors: { id: number; name: string; rooms: { id: number; name: string }[] }[];
  kinds: { id: number; name: string }[];
  projects: { id: number; name: string }[];
  /** Einträge der Zuständigkeiten (nur für die IT) */
  subjects?: { id: number; name: string }[];
  /** DNS-Zonen (nur mit Recht „Netz“) */
  zones?: { id: number; name: string }[];
  /** Racks und Geräte darin (nur mit Recht „Racks & Kabel“) */
  racks?: { id: number; name: string }[];
  devices?: { id: number; name: string }[];
  /** Interne Netze mit ihren Zwecken (nur mit Recht „Netz“) */
  subnets?: { id: number; name: string; purposes: string[] }[];
  /** Software und Pakete (nur mit Recht „Software“) */
  software?: { id: number; name: string }[];
}

export function fetchLiveData(attrs: LiveAttrs): Promise<LiveData> {
  return postJson(`${BASE}/live-bausteine/daten`, attrs, QUIET);
}

export function fetchLiveOptions(): Promise<LiveOptions> {
  return getJson(`${BASE}/live-bausteine/optionen`);
}

export interface Backlink {
  id: string;
  title: string;
  path: string;
  updated_at: string;
  updated_by_name: string;
  updated_by_oid?: string | null;
  snippet: string;
}

export function fetchBacklinks(kind: RefKind, id: string): Promise<Backlink[]> {
  return getJson(`${BASE}/backlinks?kind=${kind}&id=${encodeURIComponent(id)}`);
}

// --- Übersicht ----------------------------------------------------------------------------

export interface DokuOverview {
  name: string;
  mentions: { page_id: string; page_title: string; by: string; at: string }[];
  open_threads: { count: number; pages: string[] };
  open_tasks: { count: number; pages: string[] };
  recent: { id: string; title: string; icon: string; path: string; by: string; at: string }[];
  recent_total: number;
  spaces: { id: number; pages: number; changed_at: string | null }[];
}

export type DokuChanges = "alle" | "ich" | "andere";

export function fetchDokuOverview(changes: DokuChanges, limit: number): Promise<DokuOverview> {
  return getJson(`${BASE}/overview?changes=${changes}&limit=${limit}`);
}
