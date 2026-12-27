import { InfoTip } from "../../../components/InfoTip";
import { NAME_TABLE_LIMIT, NameList } from "../../../components/NameList";
import { LinkRow } from "../../../components/rowLink";
import { age } from "../zabbix/ZabbixPages";
import { SeverityPill } from "./FortigateFindingsPage";
import type { FgContents, FgPolicy, FgSeverity } from "./api";
import { actionText, protection } from "./policies";

/* Bausteine der Policy-Liste, die Tabelle und Detail gemeinsam nutzen. */

const NO_CONTENTS: FgContents = { addresses: {}, services: {} };

export function hits(value: number | null): string {
  return value === null ? "–" : value.toLocaleString("de-DE");
}

function lastUsed(value: string | null): string {
  return value ? `vor ${age(value)}`.replace("vor gerade eben", "gerade eben") : "nie";
}

const SEVERITY_ORDER: FgSeverity[] = ["hoch", "mittel", "hinweis"];

function worst(items: { severity: FgSeverity }[]): FgSeverity {
  return SEVERITY_ORDER.find((level) => items.some((item) => item.severity === level)) ?? "hinweis";
}

/** „Erlaubt“ oder „Gesperrt“ als Kennzeichen, nie nur über die Farbe. */
export function ActionPill({ action }: { action: string }) {
  return (
    <span className={action === "deny" ? "pill pill-bad" : "pill pill-ok"}>
      {actionText(action)}
    </span>
  );
}

/** Interface oder Zone über Quelle bzw. Ziel; „any“ ist als offen markiert. */
export function Interfaces({ names, open }: { names: string[]; open: boolean }) {
  return (
    <span className="fg-zone">
      <span className={open ? "fg-open" : undefined}>
        {names.join(", ") || "–"}
        {open && <span className="visually-hidden"> (offen)</span>}
      </span>
    </span>
  );
}

/** Quelle (`src`) oder Ziel (`dst`) einer Policy: Interface und Adressen. */
export function Side({
  row,
  side,
  limit,
  query,
  contents = NO_CONTENTS,
}: {
  row: FgPolicy;
  side: "src" | "dst";
  limit?: number;
  query?: string;
  contents?: FgContents;
}) {
  const source = side === "src";
  return (
    <>
      <Interfaces
        names={source ? row.srcintf : row.dstintf}
        open={source ? row.open.srcintf : row.open.dstintf}
      />
      <NameList
        label={source ? "Quelle" : "Ziel"}
        names={source ? row.srcaddr : row.dstaddr}
        extra={source ? [] : row.internet_service}
        open={source ? row.open.srcaddr : row.open.dstaddr}
        negate={source ? row.srcaddr_negate : row.dstaddr_negate}
        query={query}
        limit={limit}
        contents={contents.addresses}
      />
    </>
  );
}

export const PROFILE_LABELS: Record<string, string> = {
  av: "Virenschutz",
  web: "Web-Filter",
  ips: "IPS",
  app: "Anwendungen",
  dns: "DNS-Filter",
  ssl: "SSL-Prüfung",
  file: "Datei-Filter",
  group: "Profilgruppe",
};

const LOG_SHORT: Record<string, string> = {
  all: "Log: alles",
  utm: "Log: nur Ereignisse",
  disable: "Log: aus",
};

/** Profile und Protokoll in einer Zelle; fehlende Profile fallen auf. */
function Protection({ row }: { row: FgPolicy }) {
  const profiles = protection(row);
  return (
    <>
      {row.action === "deny" ? (
        <span className="fg-muted">entfällt</span>
      ) : profiles.length === 0 ? (
        <span className="fg-differs">keine Profile</span>
      ) : (
        <span>{profiles.map((key) => PROFILE_LABELS[key] ?? key).join(", ")}</span>
      )}
      <span className="fg-sub">{LOG_SHORT[row.log] ?? "Log: –"}</span>
    </>
  );
}

export function PolicyHead() {
  return (
    <thead>
      <tr>
        <th scope="col">
          Pos. <InfoTip term="fortigate.position" />
        </th>
        <th scope="col">Policy</th>
        <th scope="col">Von</th>
        <th scope="col">Nach</th>
        <th scope="col">Dienst</th>
        <th scope="col">Aktion</th>
        <th scope="col">Schutz</th>
        <th scope="col" className="fg-col-wide">
          Treffer
        </th>
      </tr>
    </thead>
  );
}

export function PolicyRow({
  row,
  q,
  selected,
  showGroup,
  contents,
  onPick,
}: {
  row: FgPolicy;
  q: string;
  selected: boolean;
  /** Gruppe unter dem Namen nennen, wenn die Ansicht nicht nach Gruppe gliedert */
  showGroup: boolean;
  /** IPs und Ports; ohne Angabe nur die Namen */
  contents?: FgContents;
  onPick: () => void;
}) {
  const used = row.hits
    ? `${hits(row.hits)} Treffer · ${lastUsed(row.last_used)}`
    : "keine Treffer";
  return (
    <LinkRow onOpen={onPick} selected={selected} className={row.status ? "" : "fg-disabled"}>
      <td data-label="Pos." className="fg-pos">
        <strong>{row.position}</strong>
        <span className="fg-sub">#{row.id}</span>
      </td>
      <th scope="row">
        <button
          type="button"
          className="button-link link-title fg-pick"
          aria-pressed={selected}
          onClick={onPick}
        >
          {row.name || "ohne Namen"}
        </button>
        {showGroup && row.group && <span className="fg-sub">Gruppe: {row.group}</span>}
        {row.comments && <span className="fg-sub fg-row-comment">{row.comments}</span>}
        {(!row.status || row.findings.length > 0) && (
          <span className="fg-findings">
            {!row.status && <span className="pill pill-neutral">Deaktiviert</span>}
            {row.findings.length > 0 && (
              <span>
                <SeverityPill severity={worst(row.findings)} />{" "}
                {row.findings.length === 1 ? "1 Befund" : `${row.findings.length} Befunde`}
              </span>
            )}
          </span>
        )}
        {row.match && row.match !== "Text" && <span className="fg-match">{row.match}</span>}
      </th>
      <td data-label="Von">
        <Side row={row} side="src" query={q} limit={NAME_TABLE_LIMIT} contents={contents} />
        {row.users.length > 0 && <span className="fg-sub">nur bestimmte Benutzer</span>}
      </td>
      <td data-label="Nach">
        <Side row={row} side="dst" query={q} limit={NAME_TABLE_LIMIT} contents={contents} />
      </td>
      <td data-label="Dienst">
        <NameList
          label="Dienst"
          names={row.service}
          open={row.open.service}
          negate={row.service_negate}
          query={q}
          limit={NAME_TABLE_LIMIT}
          contents={contents?.services}
        />
      </td>
      <td data-label="Aktion" className="fg-action">
        <ActionPill action={row.action} />
        {row.nat && <span className="fg-sub">{row.nat}</span>}
      </td>
      <td data-label="Schutz">
        <Protection row={row} />
        {/* Bei wenig Platz stehen die Treffer hier statt in einer eigenen Spalte */}
        <span className="fg-sub fg-when-narrow">{used}</span>
      </td>
      <td data-label="Treffer" className="fg-col-wide">
        {row.hits ? (
          <>
            {hits(row.hits)}
            <span className="fg-sub">{lastUsed(row.last_used)}</span>
          </>
        ) : (
          <span className="fg-muted">keine</span>
        )}
      </td>
    </LinkRow>
  );
}

/** Kopf einer Gruppe oder eines Interface-Paars; bleibt beim Scrollen stehen. */
export function PolicyGroupHead({
  title,
  info,
  rows,
  open,
  onToggle,
}: {
  title: string;
  info: string;
  rows: readonly FgPolicy[];
  open: boolean;
  onToggle: () => void;
}) {
  const findings = rows.filter((row) => row.findings.length > 0).length;
  const disabled = rows.filter((row) => !row.status).length;
  const total = rows.reduce((sum, row) => sum + (row.hits ?? 0), 0);
  const sums = [
    findings > 0 && `${findings} mit Befund`,
    disabled > 0 && `${disabled} deaktiviert`,
    `${hits(total)} Treffer`,
  ].filter(Boolean);
  return (
    <tr className="card-group fg-group-row">
      <th scope="rowgroup" colSpan={8}>
        <button type="button" className="fg-group-toggle" aria-expanded={open} onClick={onToggle}>
          <span className="fg-group-name">{title}</span>
          <span className="small">{info}</span>
          <span className="small fg-group-sums">{sums.join(" · ")}</span>
        </button>
      </th>
    </tr>
  );
}

/** Was die FortiGate macht, wenn keine Policy passt; steht so auf jedem Gerät. */
export function ImplicitDeny() {
  return (
    <tbody>
      <tr className="fg-implicit">
        <td className="fg-pos" />
        <th scope="row" colSpan={4}>
          Alles Übrige
          <span className="fg-sub">Was keine Policy trifft, sperrt die FortiGate von selbst.</span>
        </th>
        <td data-label="Aktion" className="fg-action">
          <ActionPill action="deny" />
        </td>
        <td />
        <td className="fg-col-wide" />
      </tr>
    </tbody>
  );
}
