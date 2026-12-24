import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { navigate, setLeaveGuard } from "../router";
import { Field } from "./Field";
import { ReviewDialog, useWindowSaved, WindowActions } from "./ReviewDialog";
import type { ReviewKeep } from "./ReviewSheet";

afterEach(() => {
  cleanup();
  setLeaveGuard(null);
  window.history.replaceState(null, "", "/");
});

function NameForm() {
  const [name, setName] = useState("");
  return (
    <>
      <Field label="Name">
        {(control) => (
          <input {...control} value={name} onChange={(event) => setName(event.target.value)} />
        )}
      </Field>
      <WindowActions>
        <button type="button">Speichern</button>
      </WindowActions>
    </>
  );
}

const keep = (patch: Partial<ReviewKeep> = {}): ReviewKeep => ({
  accepted: false,
  reason: "",
  by: "",
  at: "",
  canEdit: true,
  busy: false,
  onAccept: vi.fn(),
  onReopen: vi.fn(),
  ...patch,
});

function show(patch: Partial<ComponentProps<typeof ReviewDialog>> = {}) {
  const props = { onPrev: vi.fn(), onNext: vi.fn(), onClose: vi.fn() };
  render(
    <ReviewDialog
      label="Abweichung: Paket fehlt"
      title="Paket fehlt"
      summary="Geplant ist E3, in Entra nichts."
      position={2}
      total={3}
      choices={[
        { value: "name", label: "Name eintragen", hint: "Neu", body: <NameForm /> },
        { value: "nichts", label: "Nichts tun", body: <p>Bleibt so.</p> },
      ]}
      {...props}
      {...patch}
    />,
  );
  return { ...props, window: screen.getByRole("dialog", { name: "Abweichung: Paket fehlt" }) };
}

const choose = (name: RegExp) => fireEvent.click(screen.getByRole("radio", { name }));
const type = (value: string) =>
  fireEvent.change(screen.getByLabelText("Name"), { target: { value } });

describe("ReviewDialog", () => {
  it("wählt nichts vor und zeigt die Knöpfe der gewählten Möglichkeit unten", () => {
    const { window: box } = show();
    expect(box).toHaveTextContent("2 von 3");
    expect(within(box).getByText("Wähl zuerst, was gelten soll.")).toBeTruthy();
    expect(within(box).queryByRole("button", { name: "Speichern" })).toBeNull();
    choose(/Name eintragen/);
    const save = within(box).getByRole("button", { name: "Speichern" });
    expect(save.closest(".form-dialog-foot")).not.toBeNull();
    expect(within(box).queryByText("Wähl zuerst, was gelten soll.")).toBeNull();
    choose(/Nichts tun/);
    expect(within(box).queryByRole("button", { name: "Speichern" })).toBeNull();
  });

  it("schließt und blättert ohne Eingaben sofort, auch mit Pfeiltaste und Esc", () => {
    const { onPrev, onNext, onClose, window: box } = show();
    choose(/Name eintragen/);
    fireEvent.click(within(box).getByRole("button", { name: "Nächste" }));
    fireEvent.keyDown(within(box).getByRole("heading", { level: 2 }), { key: "ArrowUp" });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("fragt mit Eingaben vor dem Blättern, Schließen und Verlassen", async () => {
    const { onNext, onClose, window: box } = show();
    choose(/Name eintragen/);
    type("Ina");
    fireEvent.click(within(box).getByRole("button", { name: "Nächste" }));
    let ask = await screen.findByRole("alertdialog", { name: "Eingaben verwerfen?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Abbrechen" }));
    expect(onNext).not.toHaveBeenCalled();
    navigate("/andere-seite");
    ask = await screen.findByRole("alertdialog", { name: "Seite verlassen?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Abbrechen" }));
    expect(window.location.pathname).toBe("/");
    fireEvent.click(within(box).getByRole("button", { name: "Fenster schließen" }));
    ask = await screen.findByRole("alertdialog", { name: "Eingaben verwerfen?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Verwerfen" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("fragt nach einer anderen Wahl oder nach dem Speichern nicht mehr", async () => {
    function Note() {
      const saved = useWindowSaved();
      return (
        <button type="button" onClick={saved}>
          Notiz speichern
        </button>
      );
    }
    const { onClose, window: box } = show({ history: <Note /> });
    choose(/Name eintragen/);
    type("Ina");
    choose(/Nichts tun/);
    fireEvent.click(within(box).getByRole("button", { name: "Schließen" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    choose(/Name eintragen/);
    type("Ina");
    fireEvent.click(within(box).getByRole("button", { name: "Notiz speichern" }));
    fireEvent.click(within(box).getByRole("button", { name: "Schließen" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  });

  it("bleibt offen, solange gespeichert wird", () => {
    const { onClose, onNext, window: box } = show({ busy: true });
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(within(box).getByRole("button", { name: "Nächste" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(onNext).not.toHaveBeenCalled();
    expect(within(box).getByRole("button", { name: "Schließen" })).toBeDisabled();
  });

  it("lässt bewusst so, nur mit Grund; endgültig erst nach Rückfrage", async () => {
    const onAccept = vi.fn();
    show({ keep: keep({ onAccept }) });
    choose(/Bewusst so lassen/);
    const button = screen.getByRole("button", { name: "So lassen" });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^Grund/), { target: { value: " gewollt " } });
    fireEvent.click(button);
    expect(onAccept).toHaveBeenCalledWith("gewollt");
    cleanup();
    const final = vi.fn();
    show({ keep: keep({ onAccept: final, final: true }) });
    choose(/Bewusst so lassen/);
    fireEvent.change(screen.getByLabelText(/^Grund/), { target: { value: "gewollt" } });
    fireEvent.click(screen.getByRole("button", { name: "So lassen" }));
    expect(final).not.toHaveBeenCalled();
    const ask = await screen.findByRole("alertdialog");
    fireEvent.click(within(ask).getByRole("button", { name: "So lassen" }));
    expect(final).toHaveBeenCalledWith("gewollt");
  });

  it("zeigt Gelassenes mit Grund, für Lesende ohne Entscheidung", () => {
    show({
      choices: [],
      keep: keep({ accepted: true, reason: "Bald besetzt", by: "Lena", canEdit: false }),
    });
    expect(screen.getByRole("region", { name: "Bewusst so gelassen" })).toHaveTextContent(
      "Bald besetzt",
    );
    expect(screen.queryByRole("button", { name: "Wieder öffnen" })).toBeNull();
    expect(screen.queryByRole("radio")).toBeNull();
    cleanup();
    show({ choices: [], keep: keep({ canEdit: false }) });
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByText("Was soll gelten?")).toBeNull();
  });
});
