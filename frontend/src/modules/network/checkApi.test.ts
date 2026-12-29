import { describe, expect, it } from "vitest";
import { bulkText, changeText, dailyHistory, type AdoptResult, type DnsRow } from "./checkApi";
import {
  inView,
  isOpen,
  kindOf,
  searchRows,
  sentence,
  ttlText,
  ttlValid,
  viewFrom,
  type DnsView,
} from "./checkRows";
import { canShorten, isLong, linesOf, parts, shorten } from "./valueDiff";

function row(fqdn: string, status: DnsRow["status"], extra: Partial<DnsRow> = {}): DnsRow {
  return {
    key: `${fqdn}|A`,
    fqdn,
    type: "A",
    zone: fqdn.split(".").slice(-2).join("."),
    status,
    new: false,
    expected: ["192.0.2.1"],
    inactive: [],
    public: [],
    missing: [],
    extra: [],
    notes: [],
    link: null,
    ...extra,
  };
}

const nothing: AdoptResult = {
  added: 0,
  removed: 0,
  deactivated: 0,
  rechecked: 0,
  ttl: null,
  cname: null,
  recheck: true,
};

describe("DNS-Abgleich: Ansichten", () => {
  const ttl = { can_adopt: true, public_ttl: 300, zone_ttl: 3600, ttl_server: "ns1.example.net" };
  const rows = [
    row("www.example.com", "ok"),
    row("mail.example.com", "abweichend", { new: true, can_adopt: true, extra: ["192.0.2.9"] }),
    row("ttl.example.com", "abweichend", ttl),
    row("alt.example.org", "fehlt", { can_adopt: true }),
    row("aus.example.org", "fehler"),
    row("x.example.org", "inaktiv"),
    row("so.example.org", "abweichend", { accepted: true, new: true }),
    row("neu.example.org", "uebernommen"),
  ];
  const names = (view: DnsView) =>
    rows.filter((item) => inView(item, view)).map((item) => item.fqdn.split(".")[0]);

  it("teilt jeden offenen Eintrag genau einer Art zu", () => {
    expect(names("offen")).toEqual(["mail", "ttl", "alt", "aus"]);
    expect([names("werte"), names("ttl"), names("fehlt"), names("unklar")]).toEqual([
      ["mail"],
      ["ttl"],
      ["alt"],
      ["aus"],
    ]);
    expect(names("neu")).toEqual(["mail"]);
    expect(names("ok")).toEqual(["www", "x"]);
    expect(names("gelassen")).toEqual(["so"]);
    expect(names("alle")).toHaveLength(rows.length);
    expect(rows.filter(isOpen).map(kindOf)).toEqual(["werte", "ttl", "fehlt", "unklar"]);
  });

  it("sucht in Name, Zone, Typ und Werten nach allen Wörtern", () => {
    expect(searchRows(rows, "example.org")).toHaveLength(5);
    expect(searchRows(rows, "192.0.2.1 www").map((item) => item.fqdn)).toEqual(["www.example.com"]);
    expect(searchRows(rows, "  ")).toBe(rows);
  });

  it("liest die Ansicht aus der Adresse, auch aus älteren Links", () => {
    expect(viewFrom("neu")).toBe("neu");
    expect(viewFrom("alle")).toBe("alle");
    expect(viewFrom("abweichend")).toBe("werte");
    expect(viewFrom("fehler")).toBe("unklar");
    expect(viewFrom("probleme")).toBe("offen");
    expect(viewFrom("quatsch")).toBe("offen");
    expect(viewFrom("")).toBe("offen");
  });

  it("nennt den Unterschied in einem Satz", () => {
    expect(sentence(rows[2]!)).toBe("Die TTL in der Zone ist zu hoch.");
    expect(sentence({ ...rows[2]!, public_ttl: 7200 })).toBe("Die TTL in der Zone ist zu niedrig.");
    expect(sentence({ ...rows[1]!, missing: ["192.0.2.1"], public_ttl: 60 })).toBe(
      "1 nur im DNS, 1 nur in der Zone, auch die TTL ist anders.",
    );
    expect(sentence({ ...rows[1]!, can_adopt: false, second: [] })).toMatch(/zweite DNS-Server/);
    expect(sentence({ ...rows[3]!, cname: "ziel.example.net" })).toMatch(/CNAME/);
  });

  it("verlangt nur bei geschätzter TTL eine Zahl ab dem gemessenen Wert", () => {
    expect(ttlValid(rows[2]!, "")).toBe(true);
    const guessed = { ...rows[2]!, ttl_server: null };
    expect(["300", "3600"].every((text) => ttlValid(guessed, text))).toBe(true);
    expect(["", "299", "1.5", "2147483648"].some((text) => ttlValid(guessed, text))).toBe(false);
    expect(ttlText(3600)).toBe("3.600 s (1 Stunde)");
    expect(ttlText(172800)).toBe("172.800 s (2 Tage)");
    expect(ttlText(61)).toBe("61 s");
  });
});

describe("DNS-Abgleich: lange Werte", () => {
  const spf = "v=spf1 ip4:192.0.2.0/24 include:_spf.example.net -all";
  const newSpf = "v=spf1 ip4:198.51.100.0/24 include:_spf.example.net -all";
  const txt = (missing: string[], extra: string[], both: string[] = []) =>
    row("example.com", "abweichend", {
      type: "TXT",
      expected: [...both, ...missing],
      public: [...both, ...extra],
      missing,
      extra,
    });

  it("markiert nur die Stelle, die anders ist", () => {
    expect(parts(spf, newSpf).filter((part) => part.other)).toEqual([
      { text: "ip4:192.0.2.0/24 ", other: true },
    ]);
    expect(
      parts(spf, newSpf)
        .map((part) => part.text)
        .join(""),
    ).toBe(spf);
    const key = "p=" + "A".repeat(60);
    expect(parts(`${key}X${"B".repeat(30)}`, `${key}Y${"B".repeat(30)}`)).toEqual([
      { text: key, other: false },
      { text: "X", other: true },
      { text: "B".repeat(30), other: false },
    ]);
    // Gleicher Anfang und gleiches Ende überlappen nicht
    const long = "a".repeat(50);
    expect(
      parts(long, `${long}a`)
        .map((part) => part.text)
        .join(""),
    ).toBe(long);
  });

  it("stellt zusammengehörige Werte untereinander, gleiche nur einmal", () => {
    expect(linesOf(txt([spf], ["x=1", newSpf], ["gleich"]))).toEqual([
      { value: "gleich", partner: undefined, side: "beide" },
      { value: spf, partner: newSpf, side: "zone" },
      { value: newSpf, partner: spf, side: "dns" },
      { value: "x=1", partner: undefined, side: "dns" },
    ]);
    expect(isLong(txt([spf], [newSpf]))).toBe(true);
    expect(isLong(row("www.example.com", "ok"))).toBe(false);
  });

  it("vergleicht riesige fremde Werte nicht Wort für Wort", () => {
    const huge = "a ".repeat(30_000);
    const started = performance.now();
    expect(parts(huge, `${huge}b`)).toEqual([{ text: huge, other: true }]);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("kürzt lange Werte, zeigt aber Anfang und Ende", () => {
    const value = `v=DKIM1; k=rsa; p=${"A".repeat(300)}`;
    const short = shorten({ text: value, other: false }, 0, false);
    expect(short?.start.startsWith("v=DKIM1")).toBe(true);
    expect((short?.start.length ?? 0) + (short?.omitted ?? 0) + (short?.end.length ?? 0)).toBe(
      value.length,
    );
    expect(canShorten({ value, partner: undefined, side: "dns" })).toBe(true);
    expect(canShorten({ value: spf, partner: undefined, side: "dns" })).toBe(false);
  });
});

describe("DNS-Abgleich: Rückmeldungen und Verlauf", () => {
  it("nennt nur, was sich geändert hat", () => {
    expect(changeText(nothing)).toBe("In der Zone stand schon alles so wie im DNS.");
    expect(
      changeText({ ...nothing, deactivated: 1, rechecked: 2, cname: "ziel.example.net." }),
    ).toBe(
      "Übernommen: 1 Eintrag jetzt nicht aktiv, CNAME auf ziel.example.net. eingetragen, „Im Abgleich prüfen“ bei 2 Einträgen wieder eingeschaltet.",
    );
  });

  it("sagt, was bei mehreren nicht ging", () => {
    const done = { done: ["a.example.com|A"], skipped: [], recheck: true };
    expect(bulkText(done, "übernommen")).toBe("1 Eintrag übernommen.");
    const skipped = ["b", "c", "d", "e"].map((key) => ({ key: `${key}|A`, reason: "Weg." }));
    expect(bulkText({ ...done, skipped }, "übernommen")).toBe(
      "1 Eintrag übernommen, 4 übersprungen. b A: Weg. c A: Weg. d A: Weg. + 1 weitere",
    );
  });

  it("nimmt je Tag den letzten erfolgreichen Lauf", () => {
    const days = dailyHistory([
      { started_at: "2026-11-15T08:00:00Z", status: "ok", counts: { abweichend: 1 } },
      { started_at: "2026-11-15T12:00:00Z", status: "ok", counts: { abweichend: 3 } },
      { started_at: "2026-11-15T16:00:00Z", status: "fehlgeschlagen", counts: {} },
      { started_at: "2026-11-16T00:00:00Z", status: "ok", counts: { fehlt: 2 } },
    ]);
    expect(days).toEqual([
      { day: "2026-11-15", counts: { abweichend: 3 } },
      { day: "2026-11-16", counts: { fehlt: 2 } },
    ]);
  });
});
