import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { EntrySheet, sheetPaging } from "./EntrySheet";

const ROWS = ["a", "b", "c"];

test("blättert in der Reihenfolge der Liste und hört an den Enden auf", () => {
  const open = vi.fn();
  const middle = sheetPaging(ROWS, (row) => row === "b", open);
  expect([middle.position, middle.total]).toEqual([2, 3]);
  middle.onPrev?.();
  middle.onNext?.();
  expect(open.mock.calls).toEqual([["a"], ["c"]]);
  expect(sheetPaging(ROWS, (row) => row === "a", open).onPrev).toBeNull();
  expect(sheetPaging(ROWS, (row) => row === "c", open).onNext).toBeNull();
});

test("ein Eintrag außerhalb der Liste hat keine Nachbarn", () => {
  const paging = sheetPaging(ROWS, (row) => row === "x", vi.fn());
  expect([paging.position, paging.onPrev, paging.onNext]).toEqual([0, null, null]);
});

test("zeigt Kopf, Kennzahlen, Hinweise und setzt den Fokus beim Blättern auf den Namen", () => {
  const open = vi.fn();
  const sheet = (row: string, hints: { key: string; text: string }[]) => (
    <EntrySheet
      id={row}
      label="Eintrag"
      title={`Eintrag ${row}`}
      sub="Art"
      onClose={vi.fn()}
      paging={sheetPaging(ROWS, (one) => one === row, open)}
      figures={[{ label: "Soll", value: "10 €" }, null, false]}
      hints={hints}
    >
      <p>Inhalt</p>
    </EntrySheet>
  );
  const { rerender } = render(sheet("a", [{ key: "x", text: "Angabe fehlt" }]));
  expect(screen.getByRole("heading", { name: "Eintrag a" })).toHaveFocus();
  expect(screen.getByText("Soll")).toBeInTheDocument();
  expect(screen.getByText("Zu klären")).toBeInTheDocument();
  expect(screen.getByText("Angabe fehlt")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Nächste/ }));
  expect(open).toHaveBeenCalledWith("b");
  rerender(sheet("b", []));
  expect(screen.getByRole("heading", { name: "Eintrag b" })).toHaveFocus();
  expect(screen.queryByText("Zu klären")).not.toBeInTheDocument();
});

test("gibt den Fokus beim Schließen an die Zeile zurück", async () => {
  function List() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Zeile
        </button>
        {open && (
          <EntrySheet
            id="a"
            label="Eintrag"
            title="Eintrag a"
            sub="Art"
            onClose={() => setOpen(false)}
            paging={sheetPaging(ROWS, (row) => row === "a", vi.fn())}
          />
        )}
      </>
    );
  }
  render(<List />);
  const row = screen.getByRole("button", { name: "Zeile" });
  row.focus();
  fireEvent.click(row);
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(row).toHaveFocus());
});
