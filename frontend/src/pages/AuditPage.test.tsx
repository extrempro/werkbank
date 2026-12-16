import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuditPage, describeDetails, moduleLabel } from "./AuditPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AuditPage", () => {
  it("zeigt Einträge als Tabelle", async () => {
    const page = {
      entries: [
        {
          id: 1,
          occurred_at: "2026-11-14T08:00:00Z",
          user: "Ada Admin",
          module: "kern",
          action: "anmeldung.erfolgreich",
          object_type: null,
          object_id: null,
          result: "ok",
          origin: "203.0.113.0/24",
          details: { methode: "entra" },
        },
      ],
      has_more: false,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(page), { status: 200 })),
    );
    render(<AuditPage />);
    // Die Aktion bricht nur am Punkt um (<wbr>), der Text bleibt vollständig
    expect(
      await screen.findByText(
        (_, element) =>
          element?.classList.contains("audit-action-name") === true &&
          element.textContent === "anmeldung.erfolgreich",
      ),
    ).toBeVisible();
    expect(screen.getByText("Ada Admin")).toBeVisible();
    expect(screen.getByText("methode: entra")).toBeVisible();
    expect(screen.getByText("203.0.113.0/24")).toBeVisible();
    expect(screen.getByRole("link", { name: "Excel-Export" })).toHaveAttribute(
      "href",
      "/api/audit/export.xlsx?",
    );
  });

  it("sortiert und gruppiert über den Server", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        return new Response(
          JSON.stringify({
            entries: [
              {
                id: 2,
                occurred_at: "2026-11-14T08:00:00Z",
                user: null,
                module: "kern",
                action: "x",
                object_type: null,
                object_id: null,
                result: "ok",
                origin: null,
                details: null,
              },
            ],
            has_more: false,
            groups: [{ key: "kern", count: 12 }],
          }),
          { status: 200 },
        );
      }),
    );
    render(<AuditPage />);
    await screen.findByText("x");
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "modul" } });
    expect(await screen.findByRole("button", { name: /Anmeldung.*12 Einträge/ })).toBeVisible();
    expect(calls.at(-1)).toContain("group=modul");
    fireEvent.click(screen.getByRole("button", { name: /Aktion/ }));
    await screen.findByRole("columnheader", { name: /Aktion/ });
    expect(calls.at(-1)).toContain("sort=aktion-auf");
    window.localStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("zeigt ohne Berechtigung einen Hinweis", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 403 })),
    );
    render(<AuditPage />);
    expect(await screen.findByText(/Keine Berechtigung/)).toBeVisible();
  });

  it("zeigt Details lesbar und Listen mit Lücken", () => {
    expect(describeDetails({ admin: true, rollen: ["A.Leser", "B.Admin"], methode: "test" })).toBe(
      "admin: ja; rollen: A.Leser, B.Admin; methode: test",
    );
    expect(moduleLabel("budget")).toBe("IT-Budget");
    expect(moduleLabel("neu")).toBe("neu");
  });
});
