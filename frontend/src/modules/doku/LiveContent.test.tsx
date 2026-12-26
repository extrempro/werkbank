import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveAttrs, LiveData } from "./api";
import { LiveBlockContent } from "./LiveContent";

const answer = vi.fn<(attrs: LiveAttrs) => Partial<LiveData> | null>();

beforeEach(() => {
  answer.mockReset();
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
    expect(within(outside).getByRole("link", { name: "support@example.com" })).toHaveAttribute(
      "href",
      "mailto:support@example.com",
    );
    expect(screen.getByText("Stelle unbesetzt: S-15 Vertretung")).toBeInTheDocument();
  });
});
