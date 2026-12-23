import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openPdf, renderPage } from "../tools/image-convert/pdfread";
import { PdfPreview } from "./PdfPreview";

vi.mock("../tools/image-convert/pdfread", () => ({
  openPdf: vi.fn(),
  renderPage: vi.fn(),
}));

const file = new File(["%PDF-1.4"], "beleg.pdf", { type: "application/pdf" });

describe("Vorschau einer PDF", () => {
  afterEach(cleanup);

  it("zeigt die Seiten, blättert, vergrößert und lässt sich ausblenden", async () => {
    const close = vi.fn();
    vi.mocked(openPdf).mockResolvedValue({
      document: {} as never,
      pages: 2,
      width: 595,
      height: 842,
      close,
    });
    vi.mocked(renderPage).mockImplementation(() =>
      Promise.resolve(document.createElement("canvas")),
    );
    render(<PdfPreview source={file} name="beleg.pdf" />);
    expect(
      await screen.findByRole("img", { name: "beleg.pdf, Seite 1 von 2" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Vorige Seite" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Nächste Seite" }));
    expect(
      await screen.findByRole("img", { name: "beleg.pdf, Seite 2 von 2" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Vorschau vergrößern" }));
    expect(screen.getByRole("button", { name: "Vorschau verkleinern" })).toBeEnabled();
    const toggle = screen.getByRole("button", { name: "Vorschau" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("img")).toBeNull();
    expect(close).toHaveBeenCalled();
  });

  it("sagt, warum es keine Vorschau gibt", async () => {
    vi.mocked(openPdf).mockRejectedValue(new Error("Die PDF hat ein Kennwort."));
    render(<PdfPreview source={file} name="beleg.pdf" />);
    expect(await screen.findByText("Keine Vorschau: Die PDF hat ein Kennwort.")).toBeVisible();
  });
});
