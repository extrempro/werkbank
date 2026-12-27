import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DokuPageData, TreeSpace } from "./api";
import { MovePageDialog } from "./MovePageDialog";

const page = { id: "b", space_id: 1, parent_id: "a", title: "Drucker" } as DokuPageData;

function tree(role: TreeSpace["role"] = "edit"): TreeSpace[] {
  const p = (id: string, parent: string | null, title: string, position: number, edit = true) => ({
    id,
    parent_id: parent,
    title,
    icon: "",
    position,
    own_rights: false,
    locked: false,
    can_edit: edit,
  });
  return [
    {
      id: 1,
      name: "IT",
      icon: "",
      description: "",
      role,
      archived: false,
      pages: [
        p("a", null, "Geräte", 1),
        p("b", "a", "Drucker", 1),
        p("c", "b", "Toner", 1),
        p("d", "a", "Scanner", 2),
        p("e", null, "Netz", 2),
        p("f", null, "Geheim", 3, false),
      ],
    },
  ];
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MovePageDialog", () => {
  it("bietet nur erlaubte Plätze an, ohne die Seite selbst und ihre Unterseiten", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(tree()), { status: 200 })),
    );
    const selected = vi.fn();
    render(<MovePageDialog page={page} onClose={vi.fn()} onSelect={selected} />);
    const place = await screen.findByRole("combobox", { name: /Neuer Platz/ });
    const labels = within(place)
      .getAllByRole("option")
      .map((option) => option.textContent?.trim());
    expect(labels).toEqual([
      "Oben im Arbeitsbereich",
      "Unter: Geräte",
      // eingerückt: Unterseite von „Geräte“
      "Unter: \u2003Scanner",
      "Unter: Netz",
    ]);
    // Am bisherigen Platz: Reihenfolge zeigt die Geschwister, gewählt ist die Seite danach
    const order = screen.getByRole("combobox", { name: "Reihenfolge" });
    expect(order).toHaveValue("d");
    expect(
      within(order)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Am Ende", "Vor „Scanner“"]);
    fireEvent.change(place, { target: { value: "e" } });
    fireEvent.click(screen.getByRole("button", { name: "Verschieben" }));
    expect(selected).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1 }),
      expect.objectContaining({ id: "b" }),
      { parent_id: "e", before_id: null },
    );
  });

  it("verschiebt nichts, wenn der Platz gleich bleibt", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(tree()), { status: 200 })),
    );
    const selected = vi.fn();
    const close = vi.fn();
    render(<MovePageDialog page={page} onClose={close} onSelect={selected} />);
    await screen.findByRole("combobox", { name: /Neuer Platz/ });
    fireEvent.click(screen.getByRole("button", { name: "Verschieben" }));
    expect(close).toHaveBeenCalled();
    expect(selected).not.toHaveBeenCalled();
  });

  it("ohne Bearbeiten im Arbeitsbereich nicht nach oben", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(tree("none")), { status: 200 })),
    );
    render(<MovePageDialog page={page} onClose={vi.fn()} onSelect={vi.fn()} />);
    const place = await screen.findByRole("combobox", { name: /Neuer Platz/ });
    expect(within(place).queryByRole("option", { name: "Oben im Arbeitsbereich" })).toBeNull();
  });
});
