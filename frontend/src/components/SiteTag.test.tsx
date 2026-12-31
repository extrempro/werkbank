import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { countedSites, SiteBar, siteMark, SiteTag, type SiteOption } from "./SiteTag";

afterEach(cleanup);

const sites: SiteOption[] = [
  { id: 1, name: "Standort A, Musterstadt", short: "Standort A", color: "petrol" },
  { id: 2, name: "Standort B, Musterstadt", short: "Standort B", color: "orange" },
];
const counted = sites.map((site) => ({ ...site, count: site.id }));

describe("SiteTag", () => {
  it("zeigt Kurzname und Farbe des Standorts", () => {
    render(<SiteTag site={siteMark(sites, { id: 1, name: "Standort A, Musterstadt" })} />);
    const tag = screen.getByText("Standort A").closest(".site-tag");
    expect(tag?.className).toContain("bereich-petrol");
  });

  it("nennt einen Standort, der nicht in der Liste steht, trotzdem", () => {
    render(<SiteTag site={siteMark(sites, { id: 9, name: "Standort C" })} />);
    expect(screen.getByText("Standort C").closest(".site-tag")?.className).toContain(
      "bereich-grau",
    );
  });

  it("sagt, wenn es keinen gibt", () => {
    render(
      <>
        <SiteTag site={siteMark(sites, null)} />
        <SiteTag site={null} none="überall" />
      </>,
    );
    expect(screen.getByText("ohne Standort")).toBeVisible();
    expect(screen.getByText("überall")).toBeVisible();
  });
});

describe("SiteBar", () => {
  it("wählt einen Standort und hebt ihn mit demselben Knopf wieder auf", () => {
    const onChange = vi.fn();
    const bar = (value: string) => (
      <SiteBar value={value} onChange={onChange} sites={counted} total={4} none={1} />
    );
    const { rerender } = render(bar(""));
    expect(screen.getByRole("button", { name: "Alle 4" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Standort B 2" }));
    expect(onChange).toHaveBeenLastCalledWith("2");
    rerender(bar("2"));
    fireEvent.click(screen.getByRole("button", { name: "Standort B 2" }));
    expect(onChange).toHaveBeenLastCalledWith("");
    fireEvent.click(screen.getByRole("button", { name: "Ohne Standort 1" }));
    expect(onChange).toHaveBeenLastCalledWith("ohne");
  });

  it("wird bei vielen Standorten zur Auswahl", () => {
    const many = Array.from({ length: 7 }, (_, index) => ({
      ...counted[0]!,
      id: index + 1,
      short: `Standort ${index + 1}`,
    }));
    const onChange = vi.fn();
    render(<SiteBar value="" onChange={onChange} sites={many} total={7} />);
    expect(screen.queryByRole("button")).toBeNull();
    fireEvent.change(screen.getByLabelText("Standort"), { target: { value: "7" } });
    expect(onChange).toHaveBeenLastCalledWith("7");
  });

  it("zeigt einen Standort aus einem Link, den es hier nicht gibt", () => {
    render(<SiteBar value="99" onChange={() => undefined} sites={counted} total={4} />);
    expect(screen.getByLabelText("Standort")).toHaveValue("99");
  });

  it("fehlt, solange kein Eintrag einen Standort hat", () => {
    const { container } = render(
      <SiteBar value="" onChange={() => undefined} sites={[]} total={4} none={4} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("lässt Standorte ohne Einträge weg, außer dem gewählten", () => {
    const count = (id: number) => (id === 1 ? 3 : 0);
    expect(countedSites(sites, "", count).map((site) => site.id)).toEqual([1]);
    expect(countedSites(sites, "2", count).map((site) => site.id)).toEqual([1, 2]);
  });
});
