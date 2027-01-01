import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveAttrs, LiveData } from "./api";
import { LiveBlockContent } from "./LiveContent";

const answer = vi.fn<(attrs: LiveAttrs) => Partial<LiveData> | null>();

beforeEach(() => {
  answer.mockReset();
  // Ohne Zwischenablage zeigt CopyButton keinen Knopf
  vi.stubGlobal("navigator", { ...window.navigator, clipboard: { writeText: vi.fn() } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      const attrs = JSON.parse(String(init?.body)) as LiveAttrs;
      const data = answer(attrs);
      if (!data) {
        throw new TypeError("offline");
      }
      return new Response(
        JSON.stringify({
          kind: attrs.kind,
          allowed: true,
          title: "",
          rows: null,
          project: null,
          note: "",
          total: data.rows?.length ?? 0,
          href: "",
          ...data,
        }),
      );
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const ticket = (n: number, state = "in_progress", status = "In Arbeit") => ({
  number: `T-${n}`,
  title: `Anliegen ${n}`,
  status,
  state,
  who: n % 2 ? "Ina Beispiel" : "",
  who_oid: n % 2 ? "o-ina" : null,
  href: `/tickets/${n}`,
});

describe("Live-Baustein im Rahmen", () => {
  it("Tickets: zuerst fünf, Rest aufklappen, Gesamtzahl und Link in den Bereich", async () => {
    answer.mockReturnValue({
      title: "Beispielbereich · offen",
      rows: Array.from({ length: 15 }, (_, i) => ticket(i + 1)),
      total: 42,
      href: "/tickets?ansicht=open",
    });
    render(<LiveBlockContent attrs={{ kind: "tickets" }} />);
    const block = await screen.findByRole("region", { name: "Live-Baustein: Ticketliste" });
    expect(await within(block).findByText("Anliegen 1")).toHaveAttribute("href", "/tickets/1");
    expect(within(block).getAllByRole("row")).toHaveLength(6);
    expect(within(block).getAllByText("In Arbeit")[0]).toHaveClass("pill-todo");
    expect(within(block).getAllByText("niemand")).toHaveLength(2);
    const more = within(block).getByRole("button", { name: "10 weitere zeigen" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    expect(within(block).getAllByRole("row")).toHaveLength(16);
    expect(within(block).getByText("15 von 42")).toBeInTheDocument();
    expect(within(block).getByRole("link", { name: "In Tickets öffnen" })).toHaveAttribute(
      "href",
      "/tickets?ansicht=open",
    );
    fireEvent.click(within(block).getByRole("button", { name: "Weniger zeigen" }));
    expect(within(block).getAllByRole("row")).toHaveLength(6);
  });

  it("zeigt im Druck alle geladenen Zeilen", async () => {
    answer.mockReturnValue({ rows: Array.from({ length: 9 }, (_, i) => ticket(i + 1)) });
    render(<LiveBlockContent attrs={{ kind: "tickets" }} />);
    await screen.findByText("Anliegen 1");
    act(() => void window.dispatchEvent(new Event("beforeprint")));
    expect(screen.getByText("Anliegen 9")).toBeInTheDocument();
    act(() => void window.dispatchEvent(new Event("afterprint")));
    expect(screen.queryByText("Anliegen 9")).not.toBeInTheDocument();
  });

  it("leer, ohne Rechte und ohne Auswahl: passender Satz, ohne Rechte kein Fuß", async () => {
    answer.mockReturnValue({ rows: [], href: "/bestand/hardware" });
    const { rerender } = render(<LiveBlockContent attrs={{ kind: "geraete" }} />);
    expect(await screen.findByText("Hier stehen keine Geräte.")).toBeInTheDocument();
    answer.mockReturnValue({ allowed: false });
    rerender(<LiveBlockContent attrs={{ kind: "dns", zone: 3 }} />);
    expect(await screen.findByText(/Du hast keine Rechte/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    answer.mockReturnValue({ note: "Keine Zone gewählt oder die Zone gibt es nicht." });
    rerender(<LiveBlockContent attrs={{ kind: "dns" }} />);
    expect(await screen.findByText(/Keine Zone gewählt/)).toBeInTheDocument();
  });

  it("behält bei abgebrochener Verbindung den letzten Stand und lädt auf Knopfdruck neu", async () => {
    answer.mockReturnValue({ rows: [ticket(1)] });
    render(<LiveBlockContent attrs={{ kind: "tickets" }} />);
    await screen.findByText("Anliegen 1");
    expect(screen.getByText(/^Live · Stand/)).toBeInTheDocument();
    answer.mockReturnValue(null);
    fireEvent.click(screen.getByRole("button", { name: "Ticketliste jetzt aktualisieren" }));
    expect(await screen.findByText(/Gerade nicht erreichbar/)).toBeInTheDocument();
    expect(screen.getByText("Anliegen 1")).toBeInTheDocument();
    expect(screen.getByText(/^Stand/)).toBeInTheDocument();
    answer.mockReturnValue({ rows: [ticket(2)] });
    fireEvent.click(screen.getByRole("button", { name: "Ticketliste jetzt aktualisieren" }));
    expect(await screen.findByText("Anliegen 2")).toBeInTheDocument();
    expect(screen.queryByText(/Gerade nicht erreichbar/)).not.toBeInTheDocument();
  });

  it("sagt beim ersten Fehler, dass nichts geladen ist", async () => {
    answer.mockReturnValue(null);
    render(<LiveBlockContent attrs={{ kind: "tickets" }} />);
    expect(await screen.findByText(/lässt sich gerade nicht laden/)).toBeInTheDocument();
    expect(screen.queryByText("Wird geladen …")).not.toBeInTheDocument();
  });
});

describe("Darstellung je Baustein", () => {
  it("Projektstand mit Fortschritt, Jour Fixe und überfälliger Aufgabe", async () => {
    answer.mockReturnValue({
      title: "Netz erneuern",
      href: "/projekte/7",
      project: {
        status: "aktiv",
        state: "aktiv",
        done: 7,
        total: 12,
        meeting: "2027-01-08",
        href: "/projekte/7",
        tasks: [
          { text: "Adressplan freigeben", due: "2026-12-19", overdue: true },
          { text: "Doku aktualisieren", due: null, overdue: false },
        ],
      },
    });
    render(<LiveBlockContent attrs={{ kind: "projekt", project: 7 }} />);
    expect(await screen.findByText("7 von 12 Aufgaben erledigt")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("value", "58");
    expect(screen.getByText(/Nächster Jour Fixe: 08\.01\.2027/)).toBeInTheDocument();
    expect(screen.getByText("überfällig")).toHaveClass("pill-bad");
    expect(screen.getByText("bis 19.12.2026")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Projekt öffnen" })).toHaveAttribute(
      "href",
      "/projekte/7",
    );
  });

  it("Vertragsfristen: Farbe nach Tagen, Datum auch für Screenreader", async () => {
    const contract = (days: number, date: string) => ({
      number: date.split("-").reverse().join("."),
      title: `Vertrag ${days}`,
      status: `in ${days} Tagen`,
      who: "Muster GmbH",
      date,
      days,
      href: `/budget/vertraege/${days}`,
    });
    answer.mockReturnValue({
      rows: [contract(17, "2027-01-12"), contract(36, "2027-01-31"), contract(171, "2027-06-15")],
    });
    render(<LiveBlockContent attrs={{ kind: "vertraege", months: 6 }} />);
    expect(await screen.findByText("in 17 Tagen")).toHaveClass("pill-bad");
    expect(screen.getByText("in 36 Tagen")).toHaveClass("pill-todo");
    expect(screen.getByText("in 171 Tagen")).toHaveClass("pill-neutral");
    expect(screen.getByText(/kündigen bis 12\.01\.2027/)).toBeInTheDocument();
  });

  it("DNS: Stand mit Farbe nach festem Wert, „bewusst so gelassen“ neutral", async () => {
    const record = (n: number, state: string, status: string) => ({
      number: `www${n}`,
      title: "192.0.2.10",
      status,
      state,
      who: "A",
      href: `/bestand/netz/dns/3?auswahl=${n}`,
    });
    answer.mockReturnValue({
      rows: [
        record(1, "ok", "stimmt"),
        record(2, "fehlt", "fehlt"),
        record(3, "akzeptiert", "fehlt (bewusst so gelassen)"),
      ],
    });
    render(<LiveBlockContent attrs={{ kind: "dns", zone: 3 }} />);
    expect(await screen.findByText("stimmt")).toHaveClass("pill-ok");
    expect(screen.getByText("fehlt")).toHaveClass("pill-bad");
    expect(screen.getByText("fehlt (bewusst so gelassen)")).toHaveClass("pill-neutral");
  });

  it("Ansprechpartner: intern und extern getrennt, unbesetzte Stelle, Kontaktwege", async () => {
    const href = "/bestand/zustaendigkeiten?auswahl=5";
    answer.mockReturnValue({
      title: "Software: Beispielprogramm",
      note: "Stelle unbesetzt: S-15 Vertretung",
      href,
      rows: [
        {
          number: "verantwortlich",
          title: "Stelle S-12 Netz",
          status: "",
          who: "Ina Beispiel",
          who_oid: "o-ina",
          email: "ina@example.com",
          phone: "030 000012",
          href,
        },
        {
          number: "Vertretung",
          title: "Stelle S-15 Vertretung",
          status: "",
          who: "unbesetzt",
          vacant: true,
          href,
        },
        {
          number: "Hersteller-Support",
          title: "Muster GmbH",
          status: "support@example.com · 030 000000",
          who: "Support-Hotline",
          who_external: true,
          function: "Störungen melden",
          topics: ["Support"],
          primary: true,
          hours: "Mo bis Fr 8 bis 17 Uhr",
          email: "support@example.com",
          phone: "030 000000",
          href,
        },
      ],
    });
    render(<LiveBlockContent attrs={{ kind: "zustaendigkeiten", subject: 5 }} />);
    const inside = await screen.findByRole("list", { name: "Intern" });
    expect(within(inside).getAllByRole("listitem")).toHaveLength(2);
    expect(within(inside).getByRole("link", { name: "Ina Beispiel" })).toHaveAttribute(
      "href",
      "/personen/o-ina",
    );
    expect(within(inside).getByText("unbesetzt")).toHaveClass("pill-todo");
    expect(within(inside).getByRole("link", { name: "030 000012" })).toHaveAttribute(
      "href",
      "tel:030000012",
    );
    const outside = screen.getByRole("list", { name: "Extern" });
    expect(within(outside).getByText("Störungen melden · Muster GmbH")).toBeInTheDocument();
    expect(within(outside).getByText("Hauptkontakt")).toBeInTheDocument();
    expect(within(outside).getByText("Mo bis Fr 8 bis 17 Uhr")).toHaveTextContent(
      "Erreichbar: Mo bis Fr 8 bis 17 Uhr",
    );
    expect(within(inside).queryByText(/Erreichbar/)).toBeNull();
    expect(within(outside).getByRole("link", { name: "support@example.com" })).toHaveAttribute(
      "href",
      "mailto:support@example.com",
    );
    expect(screen.getByText("Stelle unbesetzt: S-15 Vertretung")).toBeInTheDocument();
  });

  const device = {
    place: {
      room: "Technikraum",
      path: "Haus 1 › Gebäude A › EG",
      rack: "Rack 1",
      unit: 23,
      units: 1,
      side: "vorn" as const,
      edge: "" as const,
      href: "/bestand/racks/raum/5?geraet=7",
    },
    address: "10.0.20.9",
    stack: { name: "Stack 1", number: 1, master: true, others: ["Switch 10"] },
    model: "Beispielmodell 48",
    firmware: "1.2.3",
    firmware_on: "2026-12-02",
    maintenance_until: "2028-12-31",
    responsible: "IT",
    department: { id: 1, name: "IT", color: "rot", short: "IT" },
  };

  it("Gerätekarte: Angaben mit Link zum Platz; Leeres entfällt", async () => {
    answer.mockReturnValue({ total: 1, title: "Switch 9 · Switch", href: "/x", device });
    const { unmount } = render(<LiveBlockContent attrs={{ kind: "geraet", device: 7 }} />);
    expect(await screen.findByRole("link", { name: "Rack 1, HE 23" })).toHaveAttribute(
      "href",
      "/bestand/racks/raum/5?geraet=7",
    );
    expect(screen.getByText("Nummer 1, Master, mit Switch 10")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Verwaltungsadresse kopieren" })).toBeInTheDocument();
    expect(screen.getByText("31.12.2028")).toBeInTheDocument();
    // Keine Liste, also auch keine Zahl der Treffer
    expect(screen.queryByText("0 von 1")).toBeNull();
    unmount();

    answer.mockReturnValue({
      device: { ...device, place: null, address: "", stack: null, firmware: "", model: "" },
    });
    render(<LiveBlockContent attrs={{ kind: "geraet", device: 8 }} />);
    expect(await screen.findByText("nicht eingebaut")).toBeInTheDocument();
    for (const name of ["Platz", "Verwaltungsadresse", "Stack", "Firmware", "Modell"]) {
      expect(screen.queryByText(name)).toBeNull();
    }
  });

  it("Rackansicht: große Lücken in einer Zeile, Seite umschalten", async () => {
    const mounted = (id: number, name: string, unit: number, units: number, more = {}) => ({
      id,
      name,
      kind: "server",
      kind_text: "Server",
      active: true,
      unit,
      units,
      side: "vorn" as const,
      half_depth: false,
      stack: "",
      ...more,
    });
    answer.mockReturnValue({
      rack: {
        name: "Rack 1",
        units: 12,
        free: 6.5,
        devices: [
          mounted(1, "Switch 9", 12, 1, {
            kind: "switch",
            kind_text: "Switch",
            stack: "Stack · 1",
          }),
          mounted(2, "Speicher", 9.5, 1.5),
          mounted(3, "Leiste", 3, 1, { kind: "leiste", side: "hinten", half_depth: true }),
          mounted(4, "Server 1", 1, 2),
        ],
        upright: [],
      },
    });
    render(<LiveBlockContent attrs={{ kind: "rack", rack: 4 }} />);
    const front = await screen.findByRole("list", { name: "Rack 1 von vorn, von oben nach unten" });
    expect(screen.getByText("12 HE, davon 6,5 frei")).toBeInTheDocument();
    expect(
      within(front)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Switch 9Stack · 1Switch, HE 12",
      "HE 11 frei",
      "SpeicherServer, HE 9,5 bis 10 (1,5 HE)",
      "HE 4 bis 9 (5,5 HE) frei",
      "HE 3 frei, hinten Leiste",
      "Server 1Server, HE 1 bis 2",
    ]);
    // Jede Höheneinheit einmal am Rand, die Lücke als eine Zeile
    const numbers = front.parentElement!.querySelectorAll(".live-rack-units");
    expect([...numbers].map((entry) => entry.textContent)).toEqual([
      "12",
      "11",
      "109",
      "⋮",
      "3",
      "21",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Hinten" }));
    const back = screen.getByRole("list", { name: "Rack 1 von hinten, von oben nach unten" });
    expect(within(back).getByRole("link", { name: /^Leiste/ })).toHaveAttribute(
      "href",
      "/bestand/racks/geraete/3",
    );
    expect(within(back).getAllByText("Rückseite")).toHaveLength(3);
  });

  it("Rackansicht: beginnt mit der eingestellten Seite, leeres Rack mit Satz", async () => {
    const rack = { name: "Rack 1", units: 12, free: 12, devices: [], upright: [] };
    answer.mockReturnValue({ rack });
    const { unmount } = render(<LiveBlockContent attrs={{ kind: "rack", rack: 4 }} />);
    expect(
      await screen.findByText("In diesem Rack ist noch nichts eingebaut."),
    ).toBeInTheDocument();
    unmount();
    const server = {
      id: 1,
      name: "S",
      kind: "server",
      kind_text: "Server",
      active: true,
      unit: 1,
      units: 1,
    };
    answer.mockReturnValue({
      rack: { ...rack, devices: [{ ...server, side: "vorn", half_depth: true, stack: "" }] },
    });
    render(<LiveBlockContent attrs={{ kind: "rack", rack: 4, side: "hinten" }} />);
    expect(await screen.findByRole("button", { name: "Hinten" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByRole("link", { name: /^S/ })).toBeNull();
  });

  it("Netz: Zahlen, DHCP und Adressen; bei sehr großen Netzen nur die vergebenen", async () => {
    const subnet = {
      cidr: "10.0.20.0/24",
      usable: 254,
      used: 1,
      free: 153,
      dhcp: 100,
      dhcp_from: "10.0.20.100",
      dhcp_to: "10.0.20.199",
    };
    const rows = [
      {
        number: "10.0.20.1",
        title: "firewall-1",
        status: "Gateway",
        state: "gateway",
        who: "",
        href: "/bestand/netz/netze/4?auswahl=10.0.20.1",
      },
    ];
    answer.mockReturnValue({ rows, subnet });
    const { unmount } = render(<LiveBlockContent attrs={{ kind: "netz", subnet: 4 }} />);
    expect(await screen.findByRole("link", { name: "firewall-1" })).toHaveAttribute(
      "href",
      "/bestand/netz/netze/4?auswahl=10.0.20.1",
    );
    expect(screen.getByText("von 254 Adressen")).toBeInTheDocument();
    expect(screen.getByText("100 für DHCP (10.0.20.100 bis 10.0.20.199)")).toBeInTheDocument();
    expect(screen.getByText("Gateway")).toHaveClass("pill-info");
    expect(screen.getByRole("button", { name: "10.0.20.1 kopieren" })).toBeInTheDocument();
    unmount();

    answer.mockReturnValue({
      rows: [],
      subnet: { ...subnet, cidr: "fd00::/64", usable: 2 ** 64, free: 2 ** 64, dhcp: 0, used: 0 },
    });
    render(<LiveBlockContent attrs={{ kind: "netz", subnet: 5 }} />);
    expect(await screen.findByText("0 vergeben")).toBeInTheDocument();
    expect(screen.queryByText(/frei/)).toBeNull();
    expect(
      screen.getByText("In diesem Netz ist noch keine passende Adresse vergeben."),
    ).toBeInTheDocument();
  });
});
