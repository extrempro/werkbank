/* Was ein DNS-Eintrag bedeutet, in einfachen Worten (RecordSheet, RecordMail). SPF, DMARC und
   DKIM zerlegt der Mail-Check der IT-Tools (tools/mail-check/records.ts). */
import { stripDot, txtContent } from "../../tools/dns-lookup/normalize";
import {
  activeTerms,
  analyzeDkim,
  LOOKUP_KINDS,
  validIp4,
  type Finding,
  type SpfNode,
  type SpfTerm,
} from "../../tools/mail-check/records";
import type { DnsRecord, Zone } from "./api";

export type MailKind = "SPF" | "DMARC" | "DKIM";
/** So viele DNS-Abfragen darf ein SPF-Eintrag beim Empfänger auslösen (RFC 7208, 4.6.4) */
export const SPF_LIMIT = 10;

const DKIM_NAME = "._domainkey.";

export function mailKind(record: Pick<DnsRecord, "type" | "value" | "fqdn">): MailKind | null {
  if (record.type !== "TXT") {
    return null;
  }
  const text = txtContent(record.value);
  if (/^v=spf1(\s|$)/i.test(text)) {
    return "SPF";
  }
  if (/^v=DMARC1\s*(;|$)/i.test(text)) {
    return "DMARC";
  }
  return record.fqdn.includes(DKIM_NAME) && analyzeDkim("", [text]) ? "DKIM" : null;
}

export const selectorOf = (record: DnsRecord) => record.fqdn.split(DKIM_NAME)[0]!;

/** Domain, um die es bei einem Mail-Eintrag geht: ohne „_dmarc“ und ohne Selektor */
export function mailDomain(record: DnsRecord): string {
  return record.fqdn.includes(DKIM_NAME)
    ? record.fqdn.split(DKIM_NAME)[1]!
    : record.fqdn.replace(/^_dmarc\./, "");
}

export function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString("de")} ${count === 1 ? one : many}`;
}

/** 3600 → „1 Stunde“; krumme Werte bleiben Sekunden */
export function duration(seconds: number): string {
  const units: [number, string, string][] = [
    [86400, "Tag", "Tage"],
    [3600, "Stunde", "Stunden"],
    [60, "Minute", "Minuten"],
  ];
  const unit = units.find(([size]) => seconds >= size && seconds % size === 0);
  return unit
    ? plural(seconds / unit[0], unit[1], unit[2])
    : plural(seconds, "Sekunde", "Sekunden");
}

/** Name im Wert ausgeschrieben: „mail“ und „mail.example.com.“ meinen in example.com dasselbe.
 *  Mit Punkten, aber ohne Punkt am Ende ist er mehrdeutig und bleibt, wie er ist. */
export function fullName(value: string, zone: Zone): string {
  if (value === "@") {
    return zone.name;
  }
  return value.includes(".") ? stripDot(value) : `${value.toLowerCase()}.${zone.name}`;
}

/** „192.0.2.0/27“ → „192.0.2.0 bis 192.0.2.31, das sind 32 Adressen“ */
export function ipRange(value: string): string | null {
  if (!validIp4(value)) {
    return null;
  }
  const [ip = "", bits = "32"] = value.split("/");
  const size = 2 ** (32 - Number(bits));
  if (size === 1) {
    return `Der Server ${ip}`;
  }
  const number = ip.split(".").reduce((sum, part) => sum * 256 + Number(part), 0);
  const start = Math.floor(number / size) * size;
  const text = (address: number) =>
    [24, 16, 8, 0].map((shift) => Math.floor(address / 2 ** shift) % 256).join(".");
  return `${text(start)} bis ${text(start + size - 1)}, das sind ${plural(size, "Adresse", "Adressen")}`;
}

const ALL_TEXT: Record<SpfTerm["qualifier"], string> = {
  "-": "Alle anderen Server dürfen nicht senden, Empfänger sollen ihre Mails ablehnen.",
  "~": "Alle anderen Server gelten als verdächtig. Ihre Mails kommen meist an, werden aber markiert.",
  "?": "Über alle anderen Server ist nichts gesagt. Das schützt praktisch nicht.",
  "+": "Jeder Server darf senden.",
};
/** „-“, „~“ und „?“ vor einem Bestandteil geben ihn nicht frei */
const NOT_ALLOWED: Record<SpfTerm["qualifier"], string> = {
  "+": "",
  "-": " Diese Server dürfen ausdrücklich nicht senden.",
  "~": " Diese Server gelten als verdächtig.",
  "?": " Über diese Server ist nichts festgelegt.",
};

/** Bedeutung eines SPF-Bestandteils; `nested`: Er steht im Eintrag eines eingebundenen Dienstes. */
export function spfMeaning(term: SpfTerm, domain: string, nested: boolean): string {
  if (term.kind === "all") {
    return nested && term.qualifier !== "+"
      ? "Hat hier keine Wirkung. Über alle anderen Server entscheidet das Ende deines eigenen Eintrags."
      : ALL_TEXT[term.qualifier];
  }
  return whoIs(term, domain) + NOT_ALLOWED[term.qualifier];
}

function whoIs(term: SpfTerm, domain: string): string {
  const value = term.value ?? "";
  const host = value === "" || value.startsWith("/") ? domain : value.split("/")[0]!;
  switch (term.kind) {
    case "ip4":
      return `${ipRange(value) ?? "Keine gültige IPv4-Adresse"}.`;
    case "ip6":
      return value.includes("/") && !value.endsWith("/128")
        ? `Alle Adressen im IPv6-Netz ${value}.`
        : `Der Server ${value.replace("/128", "")}.`;
    case "a":
      return `Die Adressen, auf die ${host} zeigt (A und AAAA).`;
    case "mx":
      return `Die Mailserver von ${host}, also was dort als MX eingetragen ist.`;
    case "include":
      return `Alle Server, die ${value} freigibt. Was das ist, bestimmt der andere Anbieter.`;
    case "ptr":
      return "Server, deren Rückwärtsname zur Domain passt. Das ist veraltet, manche Empfänger beachten es nicht.";
    case "exists":
      return `Freigegeben, wenn es zu ${value} einen Eintrag gibt.`;
    case "redirect":
      return `Es gilt der SPF-Eintrag von ${value}. Neben „all“ hat das keine Wirkung.`;
    default:
      return "Zusatzangabe, die nicht bestimmt, wer senden darf.";
  }
}

const OWN_KINDS = new Set(["ip4", "ip6", "a", "mx", "ptr", "exists"]);

/** Der ganze SPF-Eintrag in ein, zwei Sätzen */
export function spfSummary(node: SpfNode): string {
  const terms = activeTerms(node.terms);
  const allowed = terms.filter((term) => term.qualifier === "+");
  const all = terms.find((term) => term.kind === "all")?.qualifier;
  if (all === "+") {
    return `Für ${node.domain} darf jeder Server Mails senden.`;
  }
  const redirect = node.terms.find((term) => term.kind === "redirect");
  const own = allowed.filter((term) => OWN_KINDS.has(term.kind)).length;
  const services = allowed.filter((term) => term.kind === "include").length;
  const who = [
    own ? plural(own, "eigene Angabe", "eigene Angaben") : "",
    services ? plural(services, "eingebundener Dienst", "eingebundene Dienste") : "",
  ].filter(Boolean);
  if (!all && redirect) {
    return `Wer Mails von ${node.domain} senden darf, legt ${redirect.value} fest.`;
  }
  if (who.length === 0) {
    return all === "-"
      ? `Für ${node.domain} darf niemand Mails senden.`
      : `Für ${node.domain} ist kein Server freigegeben.`;
  }
  const rest =
    all === "-"
      ? "Alle anderen werden abgelehnt."
      : all === "~"
        ? "Alle anderen gelten als verdächtig."
        : "Für alle anderen ist nichts festgelegt.";
  return `Mails von ${node.domain} dürfen senden: ${who.join(" und ")}. ${rest}`;
}

/** DNS-Abfragen in einem Eintrag samt allem, was er einbindet */
export function nodeLookups(node: SpfNode): number {
  return node.lookups + node.children.reduce((sum, child) => sum + nodeLookups(child), 0);
}

/** Steht der Bestandteil hinter „all“? Dann beachtet ihn niemand. */
export const isIgnored = (term: SpfTerm, terms: readonly SpfTerm[]) =>
  term.kind !== "exp" && term.kind !== "redirect" && !activeTerms(terms).includes(term);

/** Kostet dieser Bestandteil eine Abfrage? redirect nur ohne „all“ */
export function costsLookup(term: SpfTerm, terms: readonly SpfTerm[]): boolean {
  return (
    LOOKUP_KINDS.has(term.kind) &&
    !isIgnored(term, terms) &&
    !(term.kind === "redirect" && terms.some((entry) => entry.kind === "all"))
  );
}

const POLICY = new Map([
  ["none", "trotzdem zustellen und nur berichten"],
  ["quarantine", "in den Spam-Ordner legen"],
  ["reject", "ablehnen"],
]);
const policy = (value: string) => POLICY.get(value.toLowerCase()) ?? `nach „${value}“ behandeln`;
const addresses = (value: string) =>
  value
    .split(",")
    .map((entry) => entry.trim().replace(/^mailto:/i, ""))
    .join(", ");

export function dmarcMeaning(key: string, value: string): string {
  switch (key) {
    case "v":
      return "Kennzeichen: Das ist ein DMARC-Eintrag.";
    case "p":
      return `Gefälschte Mails sollen Empfänger ${policy(value)}.`;
    case "sp":
      return `Gefälschte Mails von Unterdomains sollen Empfänger ${policy(value)}.`;
    case "rua":
      return `Sammelberichte gehen an ${addresses(value)}.`;
    case "ruf":
      return `Berichte zu einzelnen Mails gehen an ${addresses(value)}.`;
    case "adkim":
    case "aspf":
      return `${key === "adkim" ? "DKIM" : "SPF"}: Die Domain muss ${
        value.toLowerCase() === "s"
          ? "genau übereinstimmen"
          : "zur selben Hauptdomain gehören, eine Unterdomain genügt"
      }.`;
    case "pct":
      return `Die Regel gilt für ${value} % der Mails, die durchfallen.`;
    default:
      return "Weitere Angabe.";
  }
}

export function dmarcSummary(domain: string, tags: Record<string, string>): string {
  const share = tags.pct && tags.pct !== "100" ? `, aber nur bei ${tags.pct} % davon` : "";
  return tags.p
    ? `Mails, die sich zu Unrecht als ${domain} ausgeben, sollen Empfänger ${policy(tags.p)}${share}.`
    : `Für ${domain} fehlt, was Empfänger mit gefälschten Mails tun sollen.`;
}

export function dkimMeaning(key: string, value: string, bits: number | undefined): string {
  switch (key) {
    case "v":
      return "Kennzeichen: Das ist ein DKIM-Schlüssel.";
    case "k":
      return `Verfahren: ${value.toUpperCase()}.`;
    case "p":
      return value === ""
        ? "Kein Schlüssel mehr: Er ist zurückgezogen."
        : `Der öffentliche Schlüssel${bits ? `, ${bits} Bit lang` : ""}. Er darf öffentlich sein.`;
    case "t":
      return value.split(":").includes("y")
        ? "Testbetrieb: Empfänger sollen Fehler nicht werten. Entfern das nach dem Test."
        : "Einschränkung, für welche Absender der Schlüssel gilt.";
    default:
      return "Weitere Angabe.";
  }
}

/** „a=b; c=d“ → [["a", "b"], ["c", "d"]], in der Reihenfolge des Eintrags */
export function tagPairs(text: string): [string, string][] {
  return text
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.includes("="))
    .map((part) => {
      const at = part.indexOf("=");
      return [part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()];
    });
}

type Wording = [RegExp, (match: RegExpExecArray, finding: Finding) => Partial<Finding>];
/** Meldungen des Mail-Checks sind für Fachleute geschrieben; hier stehen sie in einfachen
 *  Worten. Was nicht in der Liste ist, bleibt, wie es ist. */
const WORDING: Wording[] = [
  [
    /^(\d+) DNS-Lookups – erlaubt/,
    ([, count]) => ({
      title: `${count} DNS-Abfragen, erlaubt sind ${SPF_LIMIT}`,
      detail:
        "Empfänger werten den Eintrag dann als fehlerhaft, auch für deine eigenen Server. Nimm einen Dienst heraus, den ihr nicht mehr nutzt, oder ersetze „a“ und „mx“ durch feste Adressen.",
    }),
  ],
  [
    /^(\d+) von 10 DNS-Lookups/,
    ([, count]) => ({
      title: `${count} von ${SPF_LIMIT} DNS-Abfragen`,
      detail: "Ein weiterer Dienst passt kaum noch hinein.",
    }),
  ],
  [
    /^(\S+) hat keinen SPF-Record/,
    ([, name]) => ({
      title: `${name} gibt niemanden frei`,
      detail:
        "Dort steht kein SPF-Eintrag. Empfänger werten dann den ganzen Eintrag als fehlerhaft. Nimm den Dienst heraus oder frag beim Anbieter nach.",
    }),
  ],
  [
    /^(\S+) hat (\d+) SPF-Records/,
    ([, name, count]) => ({
      title: `${name} hat ${count} SPF-Einträge`,
      detail: "Erlaubt ist genau einer. Fass sie zu einem zusammen.",
    }),
  ],
  [
    /ins Leere laufende Lookups/,
    () => ({
      title: "Mehrere Dienste gibt es im DNS nicht",
      detail: "Mehr als zwei davon machen den ganzen Eintrag fehlerhaft.",
    }),
  ],
  [/^„ptr“ ist veraltet/, () => ({ detail: "Ersetze es durch die Adressen der Server." })],
  [
    /^„\+all“/,
    () => ({
      title: "Jeder darf im Namen der Domain senden",
      detail: "Schuld ist „+all“ am Ende. Üblich ist „~all“ oder „-all“.",
    }),
  ],
  [
    /^Ungültiger SPF-Bestandteil/,
    () => ({ detail: "Empfänger werten den ganzen Eintrag dann als fehlerhaft." }),
  ],
  [
    /^p=none/,
    () => ({
      title: "DMARC beobachtet nur",
      detail:
        "Gefälschte Mails kommen an. Sind die Berichte unauffällig, stell auf „quarantine“ um.",
    }),
  ],
  [
    /^RSA (\d+) Bit/,
    ([, bits]) => ({
      title: `Schlüssel nur ${bits} Bit lang`,
      detail: "Empfohlen sind 2048 Bit. Lass auf dem Mailserver einen neuen erzeugen.",
    }),
  ],
];

/** Fehler und Warnungen in einfachen Worten, Fehler zuerst. Der Rest steht schon im Text. */
export function plainFindings(findings: readonly Finding[]): Finding[] {
  return findings
    .filter((finding) => finding.level === "error" || finding.level === "warn")
    .map((finding) => {
      for (const [pattern, change] of WORDING) {
        const match = pattern.exec(finding.title);
        if (match) {
          return { ...finding, ...change(match, finding) };
        }
      }
      return finding;
    })
    .sort((left, right) => Number(right.level === "error") - Number(left.level === "error"));
}
