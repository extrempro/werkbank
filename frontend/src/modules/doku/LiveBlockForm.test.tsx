import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LiveBlockForm } from "./DokuNodes";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Live-Baustein einfügen", () => {
  it("zeigt eine Vorschau, die beim Ändern neu lädt", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/optionen")) {
          return new Response(JSON.stringify({ areas: [], floors: [], kinds: [], projects: [] }));
        }
        const body = JSON.parse(String(init?.body)) as { q?: string };
        bodies.push(body);
        return new Response(
          JSON.stringify({
            kind: "tickets",
            allowed: true,
            title: "",
            rows: [
              {
                number: "T-1",
                title: body.q ? `Drucker ${body.q}` : "Drucker",
                status: "offen",
                who: "",
                href: "/tickets/1",
              },
            ],
            project: null,
          }),
        );
      }),
    );
    render(<LiveBlockForm initial={null} onSubmit={() => undefined} onCancel={() => undefined} />);
    expect(await screen.findByText("Drucker")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Stichwort im Betreff" }), {
      target: { value: "Toner" },
    });
    expect(await screen.findByText("Drucker Toner")).toBeTruthy();
    expect(bodies.at(-1)).toMatchObject({ kind: "tickets", q: "Toner" });
  });

  it("Ansprechpartner: Auswahl Pflicht, Vorschau mit Rolle, Person und Hinweis", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/optionen")) {
          return new Response(
            JSON.stringify({
              areas: [],
              floors: [],
              kinds: [],
              projects: [],
              subjects: [{ id: 5, name: "Laufwerk: Planung" }],
            }),
          );
        }
        return new Response(
          JSON.stringify({
            kind: "zustaendigkeiten",
            allowed: true,
            title: "Laufwerk: Planung",
            rows: [
              {
                number: "verantwortlich",
                title: "",
                status: "",
                who: "Tom Muster",
                who_oid: "o-tom",
                href: "/bestand/zustaendigkeiten?auswahl=5",
              },
              {
                number: "Hersteller-Support",
                title: "Firma A",
                status: "support@example.com",
                who: "Kai Weber",
                who_oid: null,
                who_external: true,
                email: "support@example.com",
                href: "/bestand/zustaendigkeiten?auswahl=5",
              },
            ],
            project: null,
            note: "fehlt: Vertretung",
          }),
        );
      }),
    );
    const onSubmit = vi.fn();
    const { unmount } = render(
      <LiveBlockForm
        initial={{ kind: "zustaendigkeiten" }}
        onSubmit={onSubmit}
        onCancel={() => undefined}
      />,
    );
    expect(screen.getByText("Wähle einen Eintrag, dann erscheint die Vorschau.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Übernehmen" }));
    expect(
      await screen.findByText("Wähle eine Software, ein Laufwerk oder ein Team."),
    ).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
    unmount();
    render(
      <LiveBlockForm
        initial={{ kind: "zustaendigkeiten", subject: 5 }}
        onSubmit={onSubmit}
        onCancel={() => undefined}
      />,
    );
    expect(await screen.findByText("Tom Muster")).toBeTruthy();
    expect(screen.getByText("fehlt: Vertretung")).toBeTruthy();
    expect(
      within(screen.getByRole("list", { name: "Intern" })).getByText("verantwortlich"),
    ).toBeTruthy();
    expect(
      within(screen.getByRole("list", { name: "Extern" })).getByText("Hersteller-Support"),
    ).toBeTruthy();
    expect(screen.getByText("support@example.com")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Übernehmen" }));
    expect(onSubmit).toHaveBeenCalledWith({ kind: "zustaendigkeiten", subject: 5 });
  });
});
