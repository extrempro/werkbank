import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScriptBlock } from "../../components/ScriptBlock";
import { MailboxAccess } from "./MailboxAccess";
import { NewAreaWizard } from "./NewAreaWizard";
import type { AreaSettings } from "./api";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stub(routes: Record<string, unknown>) {
  const calls: { method: string; url: string; body: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ method, url, body: String(init?.body ?? "") });
      const key = Object.keys(routes)
        .filter((prefix) => `${method} ${url}`.startsWith(prefix))
        .sort((a, b) => b.length - a.length)[0];
      if (!key) {
        return new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 });
      }
      return new Response(JSON.stringify(routes[key]), { status: 200 });
    }),
  );
  return calls;
}

const S = "/api/tickets/settings";
const created: AreaSettings = {
  id: 7,
  name: "Haustechnik",
  mailbox: "haustechnik@example.com",
  assignment: "first",
  active: true,
  color: "petrol",
  manage: true,
  grants: [],
};
const script = {
  script: "Connect-ExchangeOnline\nAdd-DistributionGroupMember -Identity 'Ticket-Postfaecher'",
  group_missing: false,
  app_missing: false,
  previous: "",
};

describe("Assistent für neue Ticket-Bereiche", () => {
  it("führt durch alle Schritte, zeigt die Befehle und legt an", async () => {
    const calls = stub({
      [`GET ${S}/mailbox-lookup`]: { status: "fehlt", name: "", used_by: "" },
      [`GET ${S}/groups`]: [{ oid: "g-1", name: "Haustechnik-Team", mail: "", detail: "" }],
      [`POST ${S}/mailbox-script`]: script,
      [`POST ${S}/areas`]: created,
      [`POST ${S}/areas/7/mailbox-check`]: { ok: true, error: "", checked_at: "" },
    });
    const onCreated = vi.fn();
    render(
      <NewAreaWizard areas={[]} onCreated={onCreated} onClose={vi.fn()} onMessage={vi.fn()} />,
    );
    const steps = screen.getByRole("list", { name: "Schritte" });
    expect(within(steps).getByText("Bereich").closest("li")).toHaveAttribute(
      "aria-current",
      "step",
    );
    fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
    expect(await screen.findByText("Gib dem Bereich einen Namen.")).toBeVisible();
    fireEvent.change(screen.getByRole("textbox", { name: /Name/ }), {
      target: { value: "Haustechnik" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Weiter" }));

    fireEvent.change(screen.getByRole("textbox", { name: /Postfach/ }), {
      target: { value: "haustechnik@example.com" },
    });
    expect(await screen.findByText(/gibt es in Entra nicht/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Weiter" }));

    fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
    expect(await screen.findByText("Wähle, wer den Bereich verwaltet.")).toBeVisible();
    const adminSearch = screen.getAllByRole("searchbox")[0]!;
    fireEvent.change(adminSearch, { target: { value: "Haus" } });
    fireEvent.click(await screen.findByRole("button", { name: /Haustechnik-Team/ }));
    fireEvent.click(screen.getByRole("button", { name: "Weiter" }));

    expect(await screen.findByText(/Add-DistributionGroupMember/)).toBeVisible();
    expect(JSON.parse(calls.find((c) => c.url.endsWith("/mailbox-script"))!.body)).toEqual({
      mailbox: "haustechnik@example.com",
      area_name: "Haustechnik",
    });
    fireEvent.click(screen.getByRole("button", { name: "Weiter" }));

    fireEvent.click(screen.getByRole("button", { name: "Bereich anlegen" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(created));
    const post = calls.find((c) => c.method === "POST" && c.url === `${S}/areas`)!;
    expect(JSON.parse(post.body)).toMatchObject({
      name: "Haustechnik",
      mailbox: "haustechnik@example.com",
      admin: { role: "admin", kind: "group", oid: "g-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verbindung prüfen" }));
    expect(await screen.findByText(/Bereit: Die Werkbank erreicht das Postfach/)).toBeVisible();
  });

  it("zeigt die Befehle eines Bereichs nach dem Wechsel des Postfachs", async () => {
    stub({
      [`GET ${S}/areas/7/mailbox-script`]: { ...script, previous: "alt@example.com" },
      [`POST ${S}/areas/7/mailbox-check`]: {
        ok: false,
        error: "Zugriff verweigert.",
        checked_at: "",
      },
    });
    render(<MailboxAccess area={created} manager />);
    fireEvent.click(screen.getByRole("button", { name: "Befehle anzeigen" }));
    expect(await screen.findByText(/das bisherige Postfach alt@example.com heraus/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Verbindung prüfen" }));
    expect(await screen.findByText(/Noch nicht freigegeben: Zugriff verweigert/)).toBeVisible();
  });

  it("Bereichsverwaltung sieht nur „Verbindung prüfen“", () => {
    stub({});
    render(<MailboxAccess area={created} manager={false} />);
    expect(screen.queryByRole("button", { name: "Befehle anzeigen" })).toBeNull();
    expect(screen.getByRole("button", { name: "Verbindung prüfen" })).toBeVisible();
  });

  it("ScriptBlock zeigt den Text und kopiert ihn", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<ScriptBlock script={"Connect-ExchangeOnline"} language="PowerShell" label="Befehle" />);
    expect(screen.getByLabelText("Befehle")).toHaveTextContent("Connect-ExchangeOnline");
    fireEvent.click(screen.getByRole("button", { name: "Kopieren" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Connect-ExchangeOnline"));
    expect(await screen.findByRole("button", { name: "Kopiert" })).toBeVisible();
  });
});
