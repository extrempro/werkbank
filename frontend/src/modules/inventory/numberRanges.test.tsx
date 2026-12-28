import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BulkPreview } from "../../components/Bulk";
import type { NumberRange } from "./api";
import { NumberRangesPanel } from "./NumberRanges";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const workplaces: NumberRange = {
  key: "arbeitsplatz",
  label: "Arbeitsplätze",
  prefix: "AP-",
  next_number: "AP-043",
  outdated: 0,
};
const loans: NumberRange = {
  key: "verleih",
  label: "Verleih",
  prefix: "L-",
  next_number: "L-004",
  outdated: 0,
};
const change: BulkPreview = {
  total: 2,
  affected: 2,
  groups: [{ kind: "aendern", count: 2, reason: "" }],
  samples: [{ id: 1, title: "Raum 2.14", before: "AP-017", after: "PLATZ-017" }],
};
const clash: BulkPreview = {
  total: 2,
  affected: 0,
  groups: [{ kind: "nicht_moeglich", count: 1, reason: "Nummer gibt es schon" }],
  samples: [{ id: 1, title: "Raum 2.14", before: "AP-017", after: "PLATZ-017" }],
  warning: "Schon vergeben: „PLATZ-017“.",
};
const empty: BulkPreview = { total: 0, affected: 0, groups: [], samples: [] };

function setup(entry: NumberRange, preview: BulkPreview, putStatus = 200, canEdit = true) {
  const puts: unknown[] = [];
  const onSaved = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        puts.push(JSON.parse(init.body as string));
        return new Response(
          JSON.stringify(putStatus === 200 ? [entry] : { detail: "Inzwischen geändert" }),
          { status: putStatus },
        );
      }
      return new Response(JSON.stringify(preview), { status: 200 });
    }),
  );
  render(<NumberRangesPanel ranges={[entry]} canEdit={canEdit} onSaved={onSaved} />);
  return { puts, onSaved };
}

function save(label: string, prefix: string) {
  fireEvent.change(screen.getByLabelText(`Präfix für ${label}`), { target: { value: prefix } });
  fireEvent.click(screen.getByRole("button", { name: "Präfix speichern" }));
}

describe("Nummernkreise", () => {
  it("fragt nach den vorhandenen; vorausgewählt ist „Nur für neue“", async () => {
    const { puts, onSaved } = setup(workplaces, change);
    save("Arbeitsplätze", "PLATZ-");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("radio", { name: /Nur für neue/ })).toHaveProperty(
      "checked",
      true,
    );
    expect(dialog.textContent).toContain("PLATZ-043");
    expect(puts).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Präfix speichern" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(puts).toEqual([{ prefix: "PLATZ-" }]);
  });

  it("stellt auf Wunsch die vorhandenen mit um, mit Vorschau", async () => {
    const { puts, onSaved } = setup(workplaces, change);
    save("Arbeitsplätze", "PLATZ-");
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /Auch für vorhandene/ }));
    expect(within(dialog).getByText("AP-017")).toBeTruthy();
    expect(within(dialog).getByText("PLATZ-017")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "2 Arbeitsplätze umstellen" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(puts).toEqual([{ prefix: "PLATZ-", renumber: 2 }]);
    expect(await screen.findByText("2 Arbeitsplätze auf „PLATZ-“ umgestellt.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("sperrt das Umstellen, wenn es eine neue Nummer schon gibt", async () => {
    setup(workplaces, clash);
    save("Arbeitsplätze", "PLATZ-");
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("radio", { name: /Auch für vorhandene/ }));
    expect(within(dialog).getByText(/Schon vergeben/)).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "Umstellen" })).toHaveProperty(
      "disabled",
      true,
    );
  });

  it("holt das Umstellen später nach, ohne Auswahl", async () => {
    const { puts } = setup({ ...workplaces, prefix: "PLATZ-", outdated: 2 }, change);
    expect(screen.getByText("2 Arbeitsplätze haben noch ein anderes Präfix.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Vorhandene umstellen" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("radio")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "2 Arbeitsplätze umstellen" }));
    await waitFor(() => expect(puts).toEqual([{ prefix: "PLATZ-", renumber: 2 }]));
  });

  it("bleibt bei einem Fehler offen und nennt ihn", async () => {
    const { onSaved } = setup(workplaces, change, 409);
    save("Arbeitsplätze", "PLATZ-");
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Präfix speichern" }));
    expect((await within(dialog).findByRole("alert")).textContent).toContain("Inzwischen");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("speichert ohne Nachfrage, wenn es nichts umzustellen gibt", async () => {
    const { puts } = setup(workplaces, empty);
    save("Arbeitsplätze", "PLATZ-");
    await waitFor(() => expect(puts).toEqual([{ prefix: "PLATZ-" }]));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("fragt bei Belegen nicht nach, sie behalten ihre Nummern", async () => {
    const { puts } = setup(loans, change);
    save("Verleih", "LX-");
    await waitFor(() => expect(puts).toEqual([{ prefix: "LX-" }]));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("zeigt Lesenden den Stand ohne Knöpfe", () => {
    setup({ ...workplaces, outdated: 1 }, change, 200, false);
    expect(screen.getByText("1 Arbeitsplatz hat noch ein anderes Präfix.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
