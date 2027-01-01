import type { IconName } from "../../components/Icon";
import type { DnsRecord } from "./api";
import { mailKind, type MailKind } from "./recordText";

/** Was eine Marke über einen Eintrag wissen muss */
export type RecordLook = Pick<DnsRecord, "type" | "value" | "fqdn">;
export type RecordArt = "adresse" | "verweis" | "mail" | "dienst" | "sonst";

/** DNS-Typen nach ihrer Aufgabe. Ohne Grün, Gelb und Rot: Die sagen in „Stand“ etwas über den
 * Zustand. `color` ist ein Schlüssel aus palette.ts. */
export const ARTS: readonly {
  key: RecordArt;
  label: string;
  color: string;
  icon: IconName;
  types: string;
}[] = [
  { key: "adresse", label: "Adressen", color: "blau", icon: "netzwerk", types: "A, AAAA, PTR" },
  {
    key: "verweis",
    label: "Verweise",
    color: "violett",
    icon: "weiterleiten",
    types: "CNAME, DNAME",
  },
  { key: "mail", label: "Mail", color: "pink", icon: "brief", types: "MX, SPF, DKIM, DMARC" },
  {
    key: "dienst",
    label: "Server und Dienste",
    color: "petrol",
    icon: "stapel",
    types: "NS, SRV",
  },
  { key: "sonst", label: "Sonstige", color: "grau", icon: "text", types: "TXT, CAA und andere" },
];

const TYPES = new Map<string, { art: RecordArt; icon: IconName }>([
  ["A", { art: "adresse", icon: "netzwerk" }],
  ["AAAA", { art: "adresse", icon: "netzwerk" }],
  ["PTR", { art: "adresse", icon: "aenderungen" }],
  ["CNAME", { art: "verweis", icon: "weiterleiten" }],
  ["DNAME", { art: "verweis", icon: "weiterleiten" }],
  ["MX", { art: "mail", icon: "brief" }],
  ["SPF", { art: "mail", icon: "empfehlungen" }],
  ["DMARC", { art: "mail", icon: "empfehlungen" }],
  ["DKIM", { art: "mail", icon: "schluessel" }],
  ["NS", { art: "dienst", icon: "stapel" }],
  ["SRV", { art: "dienst", icon: "stapel" }],
  ["CAA", { art: "sonst", icon: "zertifikate" }],
]);

/** Name, Symbol und Farbe eines Eintrags; bei Mail-Texten zählt, was sie bedeuten, nicht „TXT“ */
export function lookOfRecord(record: RecordLook) {
  const mail: MailKind | null = mailKind(record);
  const name = mail ?? record.type;
  const { art, icon } = TYPES.get(name) ?? { art: "sonst" as const, icon: "text" as const };
  return { mail, name, art, icon, color: ARTS.find((one) => one.key === art)!.color };
}
export const artOfRecord = (record: RecordLook) => lookOfRecord(record).art;
