import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { HeadCard, HeadFacts, HeadFigure, HeadFigures } from "./HeadCard";

afterEach(cleanup);
const north = { name: "Haus Nord, Musterstadt", short: "Haus Nord", color: "petrol" };
const names = (selector: string) =>
  [...document.querySelectorAll(`${selector} dt`)].map((entry) => entry.textContent);

describe("Kopf der Detailseiten", () => {
  it("nennt Art, Kennzahlen und Verwaltung immer in derselben Reihenfolge", () => {
    render(
      <HeadCard icon="netzwerk" title={<h1>Netz 1</h1>} sub="Server" actions={<button>Los</button>}>
        <HeadFigures>
          <HeadFigure label="Frei">12</HeadFigure>
        </HeadFigures>
        <HeadFacts
          note="Nur Drucker"
          changed={{
            updated_by: "Ina Beispiel",
            updated_by_oid: null,
            updated_at: "2026-12-20T09:00:00Z",
          }}
          facts={[{ label: "DHCP", value: "kein Bereich" }, null, false]}
          area={{ name: "Netz" }}
          owner="IT"
          at="Rack A1"
          sites={[north]}
        />
      </HeadCard>,
    );
    expect(screen.getByRole("heading", { name: "Netz 1" })).toBeVisible();
    expect(names(".head-figures")).toEqual(["Frei"]);
    expect(names(".head-facts")).toEqual([
      "Standort",
      "Zuständig",
      "Bereich",
      "DHCP",
      "Geändert",
      "Notiz",
    ]);
    expect(screen.getByText("Haus Nord").closest(".site-tag")).toHaveClass("bereich-petrol");
    expect(screen.getByText("20.12.2026")).toBeVisible();
  });

  it("lässt weg, was die Seite nicht kennt, und sagt, wenn nichts eingetragen ist", () => {
    const { rerender } = render(<HeadFacts department="Einkauf" />);
    expect(names(".head-facts")).toEqual(["Abteilung"]);
    rerender(<HeadFacts sites={[]} noSite="überall" area={null} />);
    expect(names(".head-facts")).toEqual(["Standort", "Bereich"]);
    expect(screen.getByText("überall")).toHaveClass("is-none");
    // Ein Ort ohne Standort sagt genug
    rerender(<HeadFacts sites={[]} at="Raum 2.14" />);
    expect(document.querySelector(".site-tag")).toBeNull();
  });
});
