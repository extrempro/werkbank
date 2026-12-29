import { describe, expect, it } from "vitest";
import { analyzeSpf, parseSpf } from "../../tools/mail-check/records";
import type { DnsRecord, Zone } from "./api";
import {
  costsLookup,
  dkimMeaning,
  dmarcMeaning,
  dmarcSummary,
  duration,
  fullName,
  ipRange,
  mailDomain,
  mailKind,
  plainFindings,
  selectorOf,
  spfMeaning,
  spfSummary,
  tagPairs,
} from "./recordText";

const zone = { name: "example.com" } as Zone;
const txt = (fqdn: string, value: string, type = "TXT") => ({ fqdn, value, type }) as DnsRecord;
const spf = (text: string) =>
  analyzeSpf("example.com", async (n) => (n === "example.com" ? [text] : null));

describe("Art eines Eintrags", () => {
  it("erkennt SPF, DMARC und DKIM, auch in Anführungszeichen und geteilt", () => {
    expect(mailKind(txt("example.com", '"v=spf1 -all"'))).toBe("SPF");
    expect(mailKind(txt("_dmarc.example.com", '"v=DMARC1; " "p=none"'))).toBe("DMARC");
    const dkim = txt("s1._domainkey.example.com", "v=DKIM1; k=rsa; p=");
    expect(mailKind(dkim)).toBe("DKIM");
    expect(selectorOf(dkim)).toBe("s1");
    expect(mailDomain(dkim)).toBe("example.com");
    expect(mailDomain(txt("_dmarc.shop.example.com", ""))).toBe("shop.example.com");
  });
  it("lässt anderen Text in Ruhe", () => {
    expect(mailKind(txt("example.com", "v=spf10 x"))).toBeNull();
    expect(mailKind(txt("example.com", "192.0.2.1", "A"))).toBeNull();
    expect(mailKind(txt("s1._domainkey.example.com", "irgendwas"))).toBeNull();
  });
});

describe("Namen, Zeiten, Netze", () => {
  it("schreibt Namen aus", () => {
    expect(fullName("mail", zone)).toBe("mail.example.com");
    expect(fullName("@", zone)).toBe("example.com");
    expect(fullName("Mail.example.net.", zone)).toBe("mail.example.net");
  });
  it("nennt die TTL in Worten", () => {
    expect([3600, 7200, 300, 86400, 90, 1, 0].map(duration)).toEqual([
      "1 Stunde",
      "2 Stunden",
      "5 Minuten",
      "1 Tag",
      "90 Sekunden",
      "1 Sekunde",
      "0 Sekunden",
    ]);
  });
  it("rechnet Netze aus", () => {
    expect(ipRange("192.0.2.40/27")).toBe("192.0.2.32 bis 192.0.2.63, das sind 32 Adressen");
    expect(ipRange("192.0.2.5")).toBe("Der Server 192.0.2.5");
    expect(ipRange("0.0.0.0/0")).toMatch(/^0\.0\.0\.0 bis 255\.255\.255\.255/);
    expect(ipRange("999.0.2.1")).toBeNull();
  });
});

describe("SPF in Worten", () => {
  const meaning = (raw: string, nested = false) =>
    spfMeaning(parseSpf(`v=spf1 ${raw}`).terms[0]!, "example.com", nested);
  it("erklärt jeden Bestandteil", () => {
    expect(meaning("mx")).toContain("Mailserver von example.com");
    expect(meaning("a:x.example.net/24")).toContain("auf die x.example.net zeigt");
    expect(meaning("-ip4:192.0.2.1")).toContain("ausdrücklich nicht senden");
    expect(meaning("ip6:2001:db8::/32")).toContain("IPv6-Netz 2001:db8::/32");
    expect(meaning("~all")).toContain("verdächtig");
    expect(meaning("-all", true)).toContain("keine Wirkung");
    expect(meaning("+all", true)).toBe("Jeder Server darf senden.");
  });
  it("fasst den Eintrag zusammen", async () => {
    const summary = async (text: string) => spfSummary((await spf(text)).tree!);
    expect(await summary("v=spf1 -all")).toBe("Für example.com darf niemand Mails senden.");
    expect(await summary("v=spf1 a ?all")).toContain(
      "1 eigene Angabe. Für alle anderen ist nichts",
    );
    expect(await summary("v=spf1 mx include:x.example -all")).toBe(
      "Mails von example.com dürfen senden: 1 eigene Angabe und 1 eingebundener Dienst. Alle anderen werden abgelehnt.",
    );
    expect(await summary("v=spf1 redirect=x.example")).toContain("legt x.example fest");
    expect(await summary("v=spf1 +all")).toContain("jeder Server");
  });
  it("zählt redirect neben all nicht", () => {
    const { terms } = parseSpf("v=spf1 redirect=x.example -all");
    expect(costsLookup(terms[0]!, terms)).toBe(false);
  });
  it("schreibt Meldungen einfach und Fehler zuerst", async () => {
    const found = plainFindings((await spf("v=spf1 ptr include:weg.example +all")).findings);
    expect(found.map((entry) => entry.title)).toEqual([
      "weg.example gibt niemanden frei",
      "Jeder darf im Namen der Domain senden",
      "„ptr“ ist veraltet",
    ]);
    const many = plainFindings((await spf(`v=spf1 ${"a ".repeat(11)}-all`)).findings);
    expect(many[0]!.title).toBe("11 DNS-Abfragen, erlaubt sind 10");
    const text = JSON.stringify([found, many]);
    expect(text).not.toMatch(/permerror|Record|Lookup/);
  });
});

describe("DMARC und DKIM in Worten", () => {
  it("erklärt die Angaben", () => {
    expect(tagPairs("v=DMARC1; p=reject;rua=mailto:a@example.com; ")).toEqual([
      ["v", "DMARC1"],
      ["p", "reject"],
      ["rua", "mailto:a@example.com"],
    ]);
    expect(dmarcMeaning("rua", "mailto:a@example.com, mailto:b@example.com")).toBe(
      "Sammelberichte gehen an a@example.com, b@example.com.",
    );
    expect(dmarcMeaning("aspf", "s")).toContain("genau übereinstimmen");
    expect(dmarcSummary("example.com", { p: "quarantine", pct: "50" })).toContain(
      "in den Spam-Ordner legen, aber nur bei 50 % davon",
    );
    expect(dmarcSummary("example.com", {})).toContain("fehlt");
    expect(dmarcMeaning("p", "constructor")).toContain("nach „constructor“ behandeln");
    expect(dkimMeaning("p", "abc", 2048)).toContain("2048 Bit");
    expect(dkimMeaning("p", "", undefined)).toContain("zurückgezogen");
    expect(dkimMeaning("t", "y:s", undefined)).toContain("Testbetrieb");
  });
});
