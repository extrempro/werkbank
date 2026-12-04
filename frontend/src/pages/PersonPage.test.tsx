import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PersonName } from "../components/PersonName";
import { PersonPage } from "./PersonPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const PROFILE = {
  oid: "test:olga",
  name: "Olga Ober",
  upn: "olga@example.com",
  mail: "olga@example.com",
  department: "IT",
  job_title: "Systemadministration",
  phone: "+49 40 000000-12",
  enabled: true,
  from_entra: true,
  werkbank_user: true,
  avatar_url: null,
  me: false,
};

function stub(routes: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const key = decodeURIComponent(url.split("?")[0] as string);
      return key in routes
        ? new Response(JSON.stringify(routes[key]), { status: 200 })
        : new Response(JSON.stringify({ detail: "Nicht gefunden." }), { status: 404 });
    }),
  );
}

describe("PersonPage", () => {
  it("zeigt Kontakt, gemeinsame Ticket-Bereiche und die Vitrine im eigenen Stil", async () => {
    stub({
      "/api/personen/test:olga": PROFILE,
      "/api/tickets/personen/test:olga": {
        areas: [{ id: 1, name: "IT", color: "blau", role: "Bearbeiten", open: 2 }],
      },
      "/api/tickets/erfolge/personen/test:olga": {
        total: 12,
        showcase: [{ id: "staffel", name: "Staffelläufer", level: 13 }],
      },
      "/api/tickets/erfolge": { style: "neon" },
    });
    render(<PersonPage oid="test:olga" tickets />);
    expect(await screen.findByRole("heading", { level: 1, name: "Olga Ober" })).toBeTruthy();
    expect(screen.getByText("Systemadministration · IT")).toBeTruthy();
    expect(screen.getByRole("link", { name: "+49 40 000000-12" })).toHaveAttribute(
      "href",
      "tel:+4940000000-12".replace("-", ""),
    );
    expect(await screen.findByText("2 offene Tickets")).toBeTruthy();
    // Glasvitrine: Schild mit Name und Stufe im eigenen Stil, Gravur mit Name und Gesamtstufe
    const plate = (await screen.findByText("Staffelläufer")).closest(".vitrine-schild");
    expect(plate).toHaveTextContent(/^Staffelläufer, ?Puls III$/);
    expect(screen.getByText(/· Gesamtstufe 12$/)).toBeTruthy();
    expect(screen.getByText("Gesamtstufe 12")).toBeTruthy();
  });

  it("lässt Tickets und Vitrine weg, wenn sie nicht freigegeben sind", async () => {
    stub({ "/api/personen/test:max": { ...PROFILE, oid: "test:max", name: "Max Muster" } });
    render(<PersonPage oid="test:max" tickets />);
    expect(await screen.findByRole("heading", { level: 1, name: "Max Muster" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Vitrine" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Tickets" })).toBeNull();
  });

  it("meldet unbekannte Personen", async () => {
    stub({});
    render(<PersonPage oid="test:niemand" tickets={false} />);
    expect(await screen.findByText("Diese Person gibt es nicht.")).toBeTruthy();
  });
});

describe("PersonName", () => {
  it("verlinkt Personen der Werkbank aufs Profil, externe nicht", () => {
    render(
      <>
        <PersonName oid="test:olga" name="Olga Ober" />
        <PersonName name="M. Muster" external />
        <PersonName name="Alt Eintrag" />
        <PersonName oid="test:max" name="Max Muster" link={false} />
      </>,
    );
    expect(screen.getByRole("link", { name: "Olga Ober" })).toHaveAttribute(
      "href",
      "/personen/test%3Aolga",
    );
    expect(screen.queryByRole("link", { name: /M\. Muster/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Max Muster/ })).toBeNull();
    // Ohne Objekt-ID (ältere Einträge): Initialen, aber kein Link
    expect(screen.getByText("AE")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Alt Eintrag/ })).toBeNull();
  });
});
