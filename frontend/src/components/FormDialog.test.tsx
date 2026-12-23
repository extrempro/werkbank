import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ComboField } from "./ComboField";
import { FormDialog } from "./FormDialog";

function Mask({ onClose, busy = false }: { onClose: () => void; busy?: boolean }) {
  const [text, setText] = useState("");
  return (
    <FormDialog
      title="Eintrag anlegen"
      dirty={text !== ""}
      busy={busy}
      actions={<button type="submit">Anlegen</button>}
      onSubmit={(event) => event.preventDefault()}
      onClose={onClose}
    >
      <label>
        Name
        <input value={text} onChange={(event) => setText(event.target.value)} />
      </label>
    </FormDialog>
  );
}

const question = () => screen.queryByRole("alertdialog", { name: "Eingaben verwerfen?" });

describe("Maske im Dialog", () => {
  afterEach(cleanup);

  it("startet auf der Überschrift und schließt ohne Eingaben sofort", () => {
    const onClose = vi.fn();
    render(<Mask onClose={onClose} />);
    expect(screen.getByRole("heading", { name: "Eintrag anlegen" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(question()).toBeNull();
  });

  it("fragt mit Eingaben nach: Esc, Klick daneben, Schließen und Abbrechen", () => {
    const onClose = vi.fn();
    render(<Mask onClose={onClose} />);
    const mask = screen.getByRole("dialog", { name: "Eintrag anlegen" });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "x" } });
    const ways = [
      () => fireEvent.keyDown(document.body, { key: "Escape" }),
      () => fireEvent.mouseDown(mask.parentElement as HTMLElement),
      () => fireEvent.click(within(mask).getByRole("button", { name: "Maske schließen" })),
      () => fireEvent.click(within(mask).getByRole("button", { name: "Abbrechen" })),
    ];
    for (const way of ways) {
      way();
      const asked = question() as HTMLElement;
      expect(asked).toBeVisible();
      fireEvent.click(within(asked).getByRole("button", { name: "Abbrechen" }));
      expect(question()).toBeNull();
    }
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.click(within(question() as HTMLElement).getByRole("button", { name: "Verwerfen" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("bleibt offen, solange gespeichert wird", () => {
    const onClose = vi.fn();
    render(<Mask onClose={onClose} busy />);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("schließt mit Esc zuerst nur eine offene Trefferliste", async () => {
    const onClose = vi.fn();
    render(
      <FormDialog
        title="Eintrag anlegen"
        dirty={false}
        actions={null}
        onSubmit={() => undefined}
        onClose={onClose}
      >
        <ComboField
          label="Ort"
          value={null}
          onChange={() => undefined}
          search={() =>
            Promise.resolve({ items: [{ id: 1, label: "Gebäude A", detail: "" }], total: 1 })
          }
        />
      </FormDialog>,
    );
    const field = screen.getByRole("combobox", { name: "Ort" });
    fireEvent.focus(field);
    expect(await screen.findByRole("listbox")).toBeVisible();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
