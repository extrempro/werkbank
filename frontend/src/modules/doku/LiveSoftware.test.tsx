import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { LiveSoftwareData } from "./api";
import { LiveSoftware } from "./LiveSoftware";

afterEach(cleanup);

const OID = "11111111-1111-1111-1111-11111111aaaa";

const card = (extra: Partial<LiveSoftwareData> = {}): LiveSoftwareData => ({
  kind: "cloud",
  components: null,
  description: "Zeichnungen freigeben",
  status: "betrieb",
  retired_on: null,
  version: "2026.2",
  partner: "Muster GmbH",
  roles: [],
  contract: null,
  quotas: [],
  groups: [],
  ...extra,
});

const quota = (extra: Partial<LiveSoftwareData["quotas"][number]> = {}) => ({
  id: 1,
  name: "Lizenz",
  model: "person" as const,
  quantity: 50,
  assigned: 42,
  valid_until: null,
  ...extra,
});

const person = (name: string, extra = {}) => ({
  name,
  oid: null,
  external: false,
  vacant: false,
  phone: "",
  ...extra,
});

const fact = (name: string) => screen.getByText(name, { selector: "dt" }).parentElement!;

describe("Softwarekarte", () => {
  it("zeigt Angaben, Zuständige und Vertrag mit Frist", () => {
    render(
      <LiveSoftware
        software={card({
          roles: [
            { role: "verantwortlich", people: [person("Ina Beispiel", { oid: "o-ina" })] },
            {
              role: "Hersteller-Support",
              people: [person("Support-Hotline", { external: true, phone: "030 000-000" })],
            },
            { role: "Vertretung", people: [person("", { vacant: true })] },
          ],
          contract: {
            title: "Wartung Beispiel",
            ends_on: "2027-03-31",
            cancelled: false,
            notice_deadline: "2026-12-31",
            days: 5,
            days_text: "in 5 Tagen",
          },
        })}
      />,
    );
    expect(screen.getByText("in Betrieb")).toHaveClass("pill-ok");
    expect(fact("Art")).toHaveTextContent("Cloud-Dienst");
    expect(within(fact("verantwortlich")).getByRole("link")).toHaveAttribute(
      "href",
      "/personen/o-ina",
    );
    expect(screen.getByRole("link", { name: "030 000-000" })).toHaveAttribute(
      "href",
      "tel:030000000",
    );
    expect(within(fact("Vertretung")).getByText("unbesetzt")).toBeInTheDocument();
    expect(fact("Vertrag")).toHaveTextContent("Wartung Beispiel bis 31.03.2027");
    expect(within(fact("Kündigen bis")).getByText("in 5 Tagen")).toHaveClass("pill-bad");
  });

  it("lässt weg, was nicht eingetragen ist", () => {
    render(<LiveSoftware software={card({ description: "", version: "", partner: "" })} />);
    expect(screen.getByText("Cloud-Dienst")).toBeInTheDocument();
    expect(screen.queryAllByRole("term")).toHaveLength(0);
    expect(screen.queryByText("Lizenzen")).toBeNull();
    expect(screen.queryByText(/Entra-Gruppen/)).toBeNull();
  });

  it("gekündigter Vertrag: Ende statt Frist; außer Betrieb mit Datum", () => {
    render(
      <LiveSoftware
        software={card({
          status: "ausser_betrieb",
          retired_on: "2026-11-30",
          contract: {
            title: "Wartung",
            ends_on: "2026-12-31",
            cancelled: true,
            notice_deadline: "2026-09-30",
            days: -87,
            days_text: "verstrichen",
          },
        })}
      />,
    );
    expect(screen.getByText("außer Betrieb seit 30.11.2026")).toBeInTheDocument();
    expect(fact("Vertrag")).toHaveTextContent("gekündigt zum 31.12.2026");
    expect(screen.queryByText("Kündigen bis")).toBeNull();
  });

  it("Lizenzen: frei, fast voll, voll, überbucht und ohne Zahl", () => {
    render(
      <LiveSoftware
        software={card({
          components: 3,
          quotas: [
            quota(),
            quota({ id: 2, name: "Fast", quantity: 100, assigned: 97 }),
            quota({ id: 3, name: "Voll", quantity: 20, assigned: 20 }),
            quota({ id: 4, name: "Über", quantity: 5, assigned: 7 }),
            quota({ id: 5, name: "Offen", model: "server", quantity: null, assigned: 3 }),
            quota({ id: 6, name: "Leer", model: "server", quantity: 4, assigned: null }),
          ],
        })}
      />,
    );
    expect(fact("Art")).toHaveTextContent("Paket mit 3 Bestandteilen");
    expect(screen.getByText("8 frei")).toHaveClass("pill-ok");
    expect(screen.getByText("3 frei")).toHaveClass("pill-todo");
    expect(screen.getByText("keine frei")).toHaveClass("pill-bad");
    expect(screen.getByText("2 zu viel vergeben")).toHaveClass("pill-bad");
    expect(screen.getByText("3 in Benutzung, ohne feste Menge")).toBeInTheDocument();
    expect(screen.getByText("4 vorhanden, Benutzung nicht eingetragen")).toBeInTheDocument();
    expect(screen.getAllByRole("progressbar")).toHaveLength(4);
    expect(screen.getByRole("progressbar", { name: "Lizenz: 42 von 50 vergeben" })).toHaveAttribute(
      "value",
      "42",
    );
  });

  it("Entra-Gruppen mit Zweck, Mitgliedern und Link nach Entra", () => {
    const group = {
      oid: OID,
      name: "Beispiel Nutzer",
      purpose: "lizenz" as const,
      quota: "Standard",
      members: 1,
      synced_at: "2026-12-26T20:00:00Z",
      failed: false,
    };
    render(
      <LiveSoftware
        software={card({
          groups: [
            group,
            { ...group, name: "", purpose: "sso", quota: "", members: null, failed: true },
            ...Array.from({ length: 8 }, (_, i) => ({ ...group, oid: `g-${i}`, name: `G ${i}` })),
          ],
        })}
      />,
    );
    const rows = within(screen.getByRole("table", { name: "Entra-Gruppen" })).getAllByRole("row");
    expect(rows).toHaveLength(9);
    expect(rows[1]).toHaveTextContent("Standard");
    expect(rows[1]).toHaveTextContent("1 Mitglied");
    expect(within(rows[1]!).getByRole("link", { name: "Beispiel Nutzer" })).toHaveAttribute(
      "href",
      expect.stringMatching(new RegExp(`^https://entra\\.microsoft\\.com/.*/${OID}$`)),
    );
    expect(rows[2]).toHaveTextContent(OID);
    expect(rows[2]).toHaveTextContent("noch nicht abgeglichen");
    expect(rows[2]).toHaveTextContent("Letzter Abgleich fehlgeschlagen");
    expect(screen.getByText("+ 2 weitere auf der Seite der Software")).toBeInTheDocument();
  });
});
