import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { notifyTreeChanged, type MovePreview, type TreePage, type TreeSpace } from "./api";
import { DokuMenuContent } from "./DokuMenu";
import { PageOrder } from "./treeOrder";

const p = (
  id: string,
  parent_id: string | null,
  position: number,
  rest: Partial<TreePage> = {},
): TreePage => ({
  id,
  parent_id,
  title: id.toUpperCase(),
  icon: "",
  position,
  own_rights: false,
  locked: false,
  can_edit: true,
  ...rest,
});

/** a(a1, a2(a21)), b, c (gesperrt), d (nur lesen) */
const space = (role: TreeSpace["role"] = "edit"): TreeSpace => ({
  id: 1,
  name: "IT",
  icon: "",
  description: "",
  role,
  archived: false,
  pages: [
    p("a", null, 1),
    p("a1", "a", 1),
    p("a2", "a", 2),
    p("a21", "a2", 1),
    p("b", null, 2),
    p("c", null, 3, { locked: true }),
    p("d", null, 4, { can_edit: false }),
  ],
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Plätze beim Ziehen", () => {
  const target = (
    moved: string,
    row: string,
    part: "before" | "inside" | "after",
    levels = 0,
    open: string[] = ["a", "a2"],
    role: TreeSpace["role"] = "edit",
  ) => {
    const order = new PageOrder(space(role));
    const page = order.page(moved);
    const over = order.page(row);
    if (!page || !over) {
      throw new Error("Seite fehlt");
    }
    const found = order.target(page, over, part, levels, (id) => open.includes(id));
    return found.kind === "none"
      ? found.reason
      : [found.kind, found.place.parent_id, found.place.before_id];
  };

  it("Rand heißt davor oder danach, Mitte als Unterseite", () => {
    expect(target("b", "a2", "before")).toEqual(["between", "a", "a2"]);
    expect(target("b", "a1", "after")).toEqual(["between", "a", "a2"]);
    expect(target("b", "a1", "inside")).toEqual(["inside", "a1", null]);
    // Unter einer aufgeklappten Seite: vor ihre erste Unterseite
    expect(target("b", "a", "after")).toEqual(["between", "a", "a1"]);
    // Zugeklappt: hinter die Seite, für „b“ ist das der alte Platz
    expect(target("a1", "a", "after", -1, [])).toEqual(["between", null, "b"]);
  });

  it("am Ende einer Ebene entscheidet waagerechtes Ziehen", () => {
    expect(target("a1", "a21", "after", 0)).toEqual(["between", "a", null]);
    expect(target("a1", "a21", "after", 1)).toEqual(["between", "a2", null]);
    expect(target("a1", "a21", "after", -1)).toEqual(["between", null, "b"]);
    expect(target("a1", "a21", "after", -9)).toEqual(["between", null, "b"]);
  });

  it("nennt den Grund, wenn es nicht geht", () => {
    expect(target("a", "a21", "inside")).toBe("Nicht unter sich selbst");
    expect(target("a", "a", "before")).toBe("Alter Platz");
    expect(target("a", "b", "before")).toBe("Alter Platz");
    expect(target("a2", "a", "inside")).toBe("Alter Platz");
    expect(target("a", "d", "inside")).toBe("Hier darfst du nichts ablegen");
    expect(target("a1", "b", "before", 0, [], "none")).toBe("Oben darfst du nichts ablegen");
  });

  it("beschreibt den Platz", () => {
    const order = new PageOrder(space());
    expect(order.describe({ parent_id: "a", before_id: "a2" })).toBe("Unter „A“, vor „A2“");
    expect(order.describe({ parent_id: null, before_id: null })).toBe("Oben in „IT“, am Ende");
  });
});

interface Call {
  url: string;
  body: unknown;
}

function stub(preview: MovePreview, move: () => Response) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        calls.push({ url, body: JSON.parse(String(init.body)) });
        return move();
      }
      if (url.includes("/move")) {
        calls.push({ url, body: null });
        return new Response(JSON.stringify(preview), { status: 200 });
      }
      const data = url.endsWith("/tree") ? [space()] : { is_admin: false, spaces: [] };
      return new Response(JSON.stringify(data), { status: 200 });
    }),
  );
  return calls;
}

const props = { pageId: null, adminOpen: false, onNavigate: () => undefined };
const undo = { parent_id: null, before_id: "c", seen: null, rights: null, check: null };
const ok = () => new Response(JSON.stringify({ id: "b", undo }), { status: 200 });

/** Ordnen einschalten und „B“ über den Griff unter „A“ schieben */
async function moveBelowA() {
  fireEvent.click(await screen.findByRole("button", { name: "Seiten ordnen" }));
  fireEvent.click(screen.getByRole("button", { name: "B verschieben" }));
  const place = await screen.findByRole("combobox", { name: /Neuer Platz/ });
  fireEvent.change(place, { target: { value: "a" } });
  fireEvent.click(screen.getByRole("button", { name: "Verschieben" }));
}

const seen = { parent_id: null, before_id: "c" };

describe("Seiten ordnen", () => {
  it("zeigt Griffe erst nach dem Einschalten und nur an beweglichen Seiten", async () => {
    stub({ changes: [], subpages: 0, check: null }, ok);
    render(<DokuMenuContent {...props} />);
    const begin = await screen.findByRole("button", { name: "Seiten ordnen" });
    expect(screen.queryByRole("button", { name: "A verschieben" })).toBeNull();
    fireEvent.click(begin);
    const done = screen.getByRole("button", { name: "Fertig" });
    expect(done).toHaveFocus();
    expect(screen.getByRole("button", { name: "A verschieben" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "C verschieben" })).toBeNull();
    expect(screen.getByText("gesperrt")).toBeInTheDocument();
    expect(screen.getByText("nur lesen")).toBeInTheDocument();
    // Solange geordnet wird, öffnet ein Klick keine Seite und es gibt kein Plus
    expect(screen.queryByRole("link", { name: "A" })).toBeNull();
    expect(screen.queryByRole("button", { name: /anlegen$/ })).toBeNull();
    fireEvent.keyDown(done, { key: "Escape" });
    expect(screen.getByRole("button", { name: "Seiten ordnen" })).toHaveFocus();
    expect(screen.getByRole("link", { name: "A" })).toBeInTheDocument();
  });

  it("verschiebt ohne Rückfrage, wenn sich keine Rechte ändern, und nimmt es zurück", async () => {
    const calls = stub({ changes: [], subpages: 0, check: null }, ok);
    render(<DokuMenuContent {...props} />);
    await moveBelowA();
    expect(await screen.findByText("„B“ verschoben. Unter „A“, am Ende.")).toBeInTheDocument();
    expect(calls).toEqual([
      { url: "/api/doku/pages/b/move?parent_id=a", body: null },
      {
        url: "/api/doku/pages/b/move",
        body: { parent_id: "a", before_id: null, seen, rights: null, check: null },
      },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Rückgängig" }));
    expect(await screen.findByText("„B“ ist wieder am alten Platz.")).toBeInTheDocument();
    expect(calls.at(-1)?.body).toEqual(undo);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "B verschieben" })).toHaveFocus(),
    );
  });

  it("behält den Fokus auf dem Griff, wenn der Baum gleich noch einmal lädt", async () => {
    stub({ changes: [], subpages: 0, check: null }, ok);
    const frames = new Map<number, FrameRequestCallback>();
    let last = 0;
    vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => {
      frames.set(++last, run);
      return last;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    render(<DokuMenuContent {...props} />);
    await moveBelowA();
    await waitFor(() => expect(frames.size).toBe(1));
    const first = last;
    act(() => notifyTreeChanged());
    await waitFor(() => expect(last).toBeGreaterThan(first));
    act(() => frames.forEach((run) => run(0)));
    expect(screen.getByRole("button", { name: "B verschieben" })).toHaveFocus();
  });

  it("fragt nach, wenn Personen andere Rechte bekämen", async () => {
    const preview: MovePreview = {
      changes: [
        { oid: "1", name: "Ina Beispiel", before: "none", after: "read" },
        { oid: "2", name: "Max Muster", before: "edit", after: "none" },
      ],
      subpages: 1,
      check: "abc",
    };
    const calls = stub(preview, ok);
    render(<DokuMenuContent {...props} />);
    await moveBelowA();
    const name = "Am neuen Platz gelten andere Rechte";
    const dialog = await screen.findByRole("dialog", { name });
    expect(
      within(dialog).getByText(/^Neuer Platz für „B“ und 1 Unterseite: Unter „A“/),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Sehen die Seite neu")).toBeInTheDocument();
    expect(within(dialog).getByText("Sehen die Seite nicht mehr")).toBeInTheDocument();
    expect(within(dialog).queryByText("Dürfen nur noch lesen")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    expect(calls).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Fertig" }));
    await moveBelowA();
    await screen.findByRole("dialog", { name });
    fireEvent.click(screen.getByRole("radio", { name: /Bisherige Rechte behalten/ }));
    fireEvent.click(screen.getByRole("button", { name: "Verschieben" }));
    await screen.findByText(/^„B“ verschoben/);
    expect(calls.at(-1)?.body).toEqual({
      parent_id: "a",
      before_id: null,
      seen,
      rights: "behalten",
      check: "abc",
    });
  });

  it("meldet, wenn jemand anderes schneller war", async () => {
    const detail = "Jemand anderes hat „B“ inzwischen verschoben.";
    stub(
      { changes: [], subpages: 0, check: null },
      () => new Response(JSON.stringify({ detail }), { status: 409 }),
    );
    render(<DokuMenuContent {...props} />);
    await moveBelowA();
    expect(await screen.findByRole("alert")).toHaveTextContent(detail);
    expect(screen.queryByRole("button", { name: "Rückgängig" })).toBeNull();
  });
});
