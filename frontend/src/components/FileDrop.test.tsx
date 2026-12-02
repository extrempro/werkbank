import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FileDrop } from "./FileDrop";

afterEach(cleanup);

describe("FileDrop", () => {
  it("nimmt eine Datei per Auswahl oder Ablegen an und zeigt sie als Karte", () => {
    const onFile = vi.fn();
    const { rerender } = render(
      <FileDrop label="Excel-Datei (.xlsx, bis 10 MB)" file={null} onFile={onFile} />,
    );
    const file = new File(["x"], "liste.xlsx");
    fireEvent.change(screen.getByLabelText("Excel-Datei (.xlsx, bis 10 MB)"), {
      target: { files: [file] },
    });
    fireEvent.drop(screen.getByText("Datei hierher ziehen").parentElement as HTMLElement, {
      dataTransfer: { files: [file] },
    });
    expect(onFile).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Datei auswählen" })).toBeTruthy();

    const onClear = vi.fn();
    rerender(
      <FileDrop
        label="Excel-Datei (.xlsx, bis 10 MB)"
        file={{ name: "liste.xlsx", size: 2048 }}
        detail="2 Blätter gelesen"
        onFile={onFile}
        onClear={onClear}
      />,
    );
    expect(screen.getByText("2 KB · 2 Blätter gelesen")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "liste.xlsx entfernen" }));
    expect(onClear).toHaveBeenCalled();
  });

  it("nimmt mehrere Dateien an und zeigt Fehler an der Fläche", () => {
    const onFiles = vi.fn();
    render(
      <FileDrop label="Zertifikate" multiple error="Diese Datei ist zu groß." onFiles={onFiles} />,
    );
    const files = [new File(["a"], "a.pem"), new File(["b"], "b.pem")];
    fireEvent.change(screen.getByLabelText("Zertifikate"), { target: { files } });
    expect(onFiles).toHaveBeenCalledWith(files);
    expect(screen.getByRole("button", { name: "Dateien auswählen" })).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Diese Datei ist zu groß.");
  });
});
