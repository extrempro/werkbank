import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LeavingSoftware } from "./LeavingSoftware";

const PIA = { person_oid: "aaaaaaaa-2222-3333-4444-555555555555", person_name: "Pia Beispiel" };

function answer(body: unknown, status = 200) {
  const fetch = vi.fn(async (...request: [string, RequestInit?]) => {
    void request;
    return new Response(JSON.stringify(body), { status });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Software-Zugänge beim Personenwechsel", () => {
  it("nennt die Zugänge mit Link in einem neuen Tab", async () => {
    const fetch = answer([
      {
        ...PIA,
        hidden: false,
        software: [
          { id: 5, name: "Planung", quota_id: 6, quota_name: "Standard", follows: false },
          { id: 7, name: "Ablage", quota_id: 8, quota_name: "Alle", follows: true },
        ],
      },
    ]);
    render(<LeavingSoftware source={{ area: "lizenz", ids: [4, 9] }} />);
    const link = await screen.findByRole("link", { name: /^Planung\s*\(neuer Tab\)$/ });
    expect(link.getAttribute("href")).toBe("/bestand/software/5/nutzer");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(screen.getByText(/nur über die Gruppe in Entra/)).toBeTruthy();
    const [url, request] = fetch.mock.calls[0] ?? [];
    expect(url).toBe("/api/inventory/exits/leaving/software");
    expect(JSON.parse(String(request?.body))).toEqual({ area: "lizenz", ids: [4, 9] });
  });

  it("sagt ohne Recht nur, dass jemand prüfen soll", async () => {
    answer([{ ...PIA, hidden: true, software: [] }]);
    render(<LeavingSoftware source={{ area: "bestand", ids: [4] }} />);
    expect(await screen.findByText(/ohne Leserecht für Software/)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("bleibt still, wenn niemand geht oder nichts zu prüfen ist", async () => {
    const fetch = answer([]);
    const { container, rerender } = render(<LeavingSoftware source={null} />);
    expect(fetch).not.toHaveBeenCalled();
    rerender(<LeavingSoftware source={{ area: "bestand", ids: [4] }} />);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(container.textContent).toBe("");
  });

  it("sagt, wenn sich die Zugänge nicht prüfen ließen", async () => {
    answer({ detail: "Fehler" }, 500);
    render(<LeavingSoftware source={{ area: "bestand", ids: [4] }} />);
    expect((await screen.findByRole("status")).textContent).toContain("nicht prüfen");
  });
});
