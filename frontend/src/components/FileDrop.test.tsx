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
});
