import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CableNumbers } from "./api";
import { CableNumbersSection } from "./CableNumbers";

const row = (kind: string, kind_text: string, prefix: string, on = true) => ({
  kind,
  kind_text,
  on,
  prefix,
  digits: 4,
  next: 12,
  example: `${prefix}0012`,
});
const numbers: CableNumbers = {
  ranges: [
    row("kupfer", "Kupfer (RJ45)", "CU-"),
    row("lwl", "LWL", "LWL-"),
    row("strom", "Strom", "ST-", false),
  ],
  can_edit: true,
};

function show(data: CableNumbers = numbers) {
  const sent: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        sent.push(JSON.parse(String(init.body)));
      }
      return Promise.resolve(new Response(JSON.stringify(data), { status: 200 }));
    }),
  );
  const onSaved = vi.fn();
  render(
    <CableNumbersSection
      editing
      onEdit={() => undefined}
      onClose={() => undefined}
      onSaved={onSaved}
    />,
  );
  return { sent, onSaved };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Kabelnummern", () => {
  it("zeigt je Art, wie das nächste Kabel heißt", async () => {
    show({ ...numbers, can_edit: false });
    expect(await screen.findByText("Das nächste Kabel heißt CU-0012.")).toBeInTheDocument();
    expect(screen.getByText("Das nächste Kabel heißt LWL-0012.")).toBeInTheDocument();
    expect(screen.getByText("Ohne Nummer")).toBeInTheDocument();
    // Ohne „Verwalten“ nur ansehen
    expect(screen.queryByRole("button", { name: "Kabelnummern ändern" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("prüft Präfix und Zähler und schickt den Zähler nur, wenn er geändert ist", async () => {
    const { sent, onSaved } = show();
    const dialog = await screen.findByRole("dialog", { name: "Kabelnummern ändern" });
    const save = () => fireEvent.click(within(dialog).getByRole("button", { name: /speichern/ }));
    const type = (name: RegExp, value: string) =>
      fireEvent.change(within(dialog).getByRole("textbox", { name }), { target: { value } });
    type(/^Präfix von Kupfer/, "lwl-");
    save();
    expect(within(dialog).getAllByText(/Das Präfix hat schon LWL/).length).toBeGreaterThan(0);
    type(/^Präfix von Kupfer/, "K/");
    type(/^Nächste Nummer von LWL/, "0");
    save();
    expect(within(dialog).getAllByText(/Zahl von 1 bis 999999/).length).toBeGreaterThan(0);
    expect(sent).toEqual([]);
    type(/^Nächste Nummer von LWL/, "200");
    expect(within(dialog).getByText("K/0012")).toBeInTheDocument();
    expect(within(dialog).getByText("LWL-0200")).toBeInTheDocument();
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("Die Kabelnummern sind gespeichert."));
    expect(sent).toEqual([
      {
        ranges: [
          { kind: "kupfer", on: true, prefix: "K/", digits: 4, next: null },
          { kind: "lwl", on: true, prefix: "LWL-", digits: 4, next: 200 },
          { kind: "strom", on: false, prefix: "ST-", digits: 4, next: null },
        ],
      },
    ]);
  });

  it("schaltet eine Art ab, auch wenn ihr Präfix gerade unbrauchbar ist", async () => {
    const { sent, onSaved } = show();
    const dialog = await screen.findByRole("dialog", { name: "Kabelnummern ändern" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: /^Präfix von LWL/ }), {
      target: { value: "" },
    });
    fireEvent.click(
      within(within(dialog).getByRole("group", { name: "LWL" })).getByRole("checkbox"),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: /speichern/ }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent[0]).toMatchObject({ ranges: [{}, { on: false, prefix: "LWL-" }, {}] });
  });
});
