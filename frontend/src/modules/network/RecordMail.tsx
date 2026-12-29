import { useEffect, useState, type ReactNode } from "react";
import { InfoTip } from "../../components/InfoTip";
import { stripDot, txtContent } from "../../tools/dns-lookup/normalize";
import {
  analyzeDkim,
  analyzeDmarc,
  analyzeSpf,
  parseSpf,
  spfTarget,
  type Finding,
  type SpfNode,
  type SpfResult,
  type SpfTerm,
} from "../../tools/mail-check/records";
import { fetchSpf, type DnsRecord, type SpfTexts } from "./api";
import {
  costsLookup,
  dkimMeaning,
  dmarcMeaning,
  dmarcSummary,
  isIgnored,
  mailDomain,
  nodeLookups,
  plainFindings,
  plural,
  selectorOf,
  SPF_LIMIT,
  spfMeaning,
  spfSummary,
  tagPairs,
  type MailKind,
} from "./recordText";

/* SPF, DMARC und DKIM in ihre Bestandteile zerlegt, jeder mit einer Erklärung. */

/** Fremde Einträge können beliebig lang sein; so viel zeigt das Blatt davon */
const MAX_PARTS = 100;
const MAX_NOTES = 20;

function Part({
  code,
  queries = 0,
  children,
  inside,
}: {
  code: string;
  /** DNS-Abfragen, die dieser Bestandteil beim Empfänger kostet */
  queries?: number;
  children: ReactNode;
  inside?: ReactNode;
}) {
  return (
    <li>
      <div className="mail-part-head">
        <code>{code}</code>
        {queries > 0 && <span className="small">{plural(queries, "Abfrage", "Abfragen")}</span>}
      </div>
      <p>{children}</p>
      {inside}
    </li>
  );
}

function Notes({ findings }: { findings: readonly Finding[] }) {
  const plain = plainFindings(findings);
  return (
    <>
      {plain.slice(0, MAX_NOTES).map((finding) => (
        <div
          key={finding.title}
          className={`hint-box ${finding.level === "error" ? "hint-bad" : "hint-warn"}`}
        >
          <p className="hint-title">{finding.title}</p>
          {finding.detail && <p>{finding.detail}</p>}
        </div>
      ))}
      {plain.length > MAX_NOTES && (
        <p className="small">+ {plain.length - MAX_NOTES} weitere Hinweise</p>
      )}
    </>
  );
}

function childOf(node: SpfNode, term: SpfTerm): SpfNode | undefined {
  return (term.kind === "include" || term.kind === "redirect") && term.value
    ? node.children.find((child) => child.domain === spfTarget(term.value!))
    : undefined;
}

/** Inhalt eines eingebundenen Dienstes; entsteht erst beim Aufklappen */
function Inside({ node }: { node: SpfNode }) {
  const [open, setOpen] = useState(false);
  const count = node.terms.filter((entry) => entry.kind !== "all").length;
  return (
    <details
      className="budget-more mail-inside"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{plural(count, "Bestandteil", "Bestandteile")} darin ansehen</summary>
      {open && <SpfParts node={node} nested />}
    </details>
  );
}

function SpfParts({ node, nested = false }: { node: SpfNode; nested?: boolean }) {
  return (
    <ul className="mail-parts">
      {node.terms.slice(0, MAX_PARTS).map((term, index) => {
        const child = childOf(node, term);
        const queries = costsLookup(term, node.terms) ? 1 + (child ? nodeLookups(child) : 0) : 0;
        return (
          <Part
            key={index}
            code={term.raw}
            queries={queries}
            inside={child?.record && <Inside node={child} />}
          >
            {isIgnored(term, node.terms)
              ? "Steht hinter „all“ und wird deshalb nie beachtet."
              : spfMeaning(term, node.domain, nested)}
            {child?.unknown && " Der Inhalt ließ sich gerade nicht abrufen."}
          </Part>
        );
      })}
      {node.terms.length > MAX_PARTS && (
        <li className="small">+ {node.terms.length - MAX_PARTS} weitere Bestandteile</li>
      )}
    </ul>
  );
}

function LookupMeter({ count, atLeast }: { count: number; atLeast: boolean }) {
  const state = count > SPF_LIMIT ? "zu-viel" : count >= SPF_LIMIT - 1 ? "knapp" : "ok";
  // Bei sehr vielen Abfragen wird der Balken nicht länger, die Zahl steht daneben
  const cells = Math.min(Math.max(SPF_LIMIT, count), 2 * SPF_LIMIT);
  return (
    <div className="spf-meter">
      <span className="spf-meter-bar" data-stand={state} aria-hidden="true">
        {Array.from({ length: cells }, (_, index) => (
          <i
            key={index}
            data-an={index < count ? "" : undefined}
            data-ueber={index >= SPF_LIMIT ? "" : undefined}
          />
        ))}
      </span>
      <span>
        {atLeast && "mindestens "}
        <strong>{count}</strong> von {SPF_LIMIT} erlaubten DNS-Abfragen{" "}
        <InfoTip term="netz.spf_abfragen" />
      </span>
    </div>
  );
}

const NO_TEXTS: SpfTexts = { available: false, texts: {} };

/** Zerlegt den Eintrag, wie er in der Werkbank steht; nur die eingebundenen kommen vom Server. */
async function readSpf(record: DnsRecord, all: readonly DnsRecord[]) {
  const text = txtContent(record.value);
  // Mehrere SPF-Einträge unter einem Namen sind ein Fehler, den der Zerleger meldet
  const others = all
    .filter(
      (entry) =>
        entry.id !== record.id &&
        entry.active &&
        entry.type === "TXT" &&
        stripDot(entry.fqdn) === stripDot(record.fqdn),
    )
    .map((entry) => txtContent(entry.value));
  const remote = parseSpf(text).terms.some(
    (term) => term.kind === "include" || term.kind === "redirect",
  );
  const found = remote ? await fetchSpf(record.id).catch(() => NO_TEXTS) : NO_TEXTS;
  const own = record.fqdn;
  const spf = await analyzeSpf(own, (name) =>
    Promise.resolve(
      name === own
        ? [text, ...others]
        : // Object.hasOwn: Der Name stammt aus dem Eintrag und kann auch „constructor“ lauten
          ((Object.hasOwn(found.texts, name) ? found.texts[name] : undefined) ?? undefined),
    ),
  );
  return { spf, available: found.available };
}

function Spf({ record, all }: { record: DnsRecord; all: readonly DnsRecord[] }) {
  const [result, setResult] = useState<{ spf: SpfResult; available: boolean } | null>(null);
  useEffect(() => {
    let active = true;
    void readSpf(record, all).then((next) => active && setResult(next));
    return () => {
      active = false;
    };
  }, [record, all]);
  if (!result?.spf.tree) {
    return <p role="status">Der Eintrag wird zerlegt …</p>;
  }
  const { spf, available } = result;
  return (
    <>
      <p>{spfSummary(spf.tree!)}</p>
      <LookupMeter count={spf.lookups} atLeast={spf.incomplete} />
      {spf.incomplete && (
        <div className="hint-box">
          <p className="hint-title">Nicht alle Dienste abgerufen</p>
          <p>
            {available
              ? "Mindestens ein eingebundener Dienst hat nicht geantwortet."
              : "Die Werkbank fragt dafür gerade nicht das öffentliche DNS, etwa weil der DNS-Abgleich ausgeschaltet ist oder die Zone intern oder ohne Prüfung ist."}{" "}
            Die Zahl der Abfragen ist wahrscheinlich höher.
          </p>
        </div>
      )}
      <Notes findings={spf.findings} />
      <SpfParts node={spf.tree!} />
    </>
  );
}

function Dmarc({ record }: { record: DnsRecord }) {
  const text = txtContent(record.value);
  const { tags, findings } = analyzeDmarc([text]);
  return (
    <>
      <p>{dmarcSummary(mailDomain(record), tags)}</p>
      <Notes findings={findings} />
      <ul className="mail-parts">
        {tagPairs(text).map(([key, value], index) => (
          <Part key={index} code={`${key}=${value}`}>
            {dmarcMeaning(key, value)}
          </Part>
        ))}
      </ul>
    </>
  );
}

const shorten = (value: string) =>
  value.length > 48 ? `${value.slice(0, 24)}…${value.slice(-12)}` : value;

function Dkim({ record }: { record: DnsRecord }) {
  const text = txtContent(record.value);
  const selector = selectorOf(record);
  const key = analyzeDkim(selector, [text]);
  return (
    <>
      <p>
        Mit diesem Schlüssel prüfen Empfänger die Unterschrift von Mails mit dem Selektor „
        {selector}“.
      </p>
      <Notes findings={key?.findings ?? []} />
      <ul className="mail-parts">
        {tagPairs(text).map(([name, value], index) => (
          <Part key={index} code={`${name}=${shorten(value)}`}>
            {dkimMeaning(name, value, key?.bits)}
          </Part>
        ))}
      </ul>
    </>
  );
}

export function RecordMail({
  kind,
  record,
  all,
}: {
  kind: MailKind;
  record: DnsRecord;
  /** Alle Einträge der Zone */
  all: readonly DnsRecord[];
}) {
  switch (kind) {
    case "SPF":
      return <Spf record={record} all={all} />;
    case "DMARC":
      return <Dmarc record={record} />;
    case "DKIM":
      return <Dkim record={record} />;
  }
}
