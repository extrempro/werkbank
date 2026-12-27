import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExportDialog } from "./ExportDialog";
import * as api from "./exportApi";

vi.mock("./exportApi", async (original) => ({
  ...(await original<typeof import("./exportApi")>()),
  fetchPreview: vi.fn(),
  downloadExport: vi.fn(),
  diagramPicture: vi.fn(),
}));

// Die Vorschau wartet nach jeder Eingabe eine halbe Sekunde
configure({ asyncUtilTimeout: 4000 });

const PREVIEW: api.ExportPreview = {
  sheets: ["QQ=="],
  total: 1,
  pages: 1,
  left_out: [],
  placeholders: [],
  has_live: false,
  diagrams: [],
};
const fetchPreview = vi.mocked(api.fetchPreview);
const downloadExport = vi.mocked(api.downloadExport);

function open() {
  const done = vi.fn();
  render(
    <ExportDialog pageId="p1" title="VPN" space="Anleitungen" onClose={vi.fn()} onDone={done} />,
  );
  return done;
}

afterEach(cleanup);

describe("Fenster „Exportieren“", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchPreview.mockResolvedValue(PREVIEW);
    downloadExport.mockResolvedValue(undefined);
  });

  it("zeigt Vorschau, Platzhalter und was draußen bleibt, und lädt mit den Angaben herunter", async () => {
    fetchPreview.mockResolvedValue({
      ...PREVIEW,
      placeholders: ["Vorname"],
      left_out: ["Bitwarden-Eintrag „Router“"],
    });
    const done = open();
    expect(await screen.findByAltText("Blatt 1 von 1")).toBeTruthy();
    expect(screen.getByText("Bitwarden-Eintrag „Router“")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Vorname"), { target: { value: "Ina" } });
    fireEvent.click(screen.getByRole("button", { name: "Word" }));
    await waitFor(() => expect(fetchPreview).toHaveBeenCalledTimes(2));
    await screen.findByText("Vorschau: ein Blatt");
    fireEvent.click(screen.getByRole("button", { name: "Herunterladen" }));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(downloadExport).toHaveBeenCalledWith("p1", "VPN", "docx", {
      scope: "seite",
      live: false,
      values: { Vorname: "Ina" },
      diagrams: [],
    });
  });

  it("zeichnet fehlende Diagramme einmal und fragt dann noch einmal", async () => {
    fetchPreview.mockResolvedValueOnce({ ...PREVIEW, diagrams: ["graph TD"] });
    vi.mocked(api.diagramPicture).mockResolvedValue({ code: "graph TD", png: "QQ==" });
    open();
    await screen.findByAltText("Blatt 1 von 1");
    expect(fetchPreview).toHaveBeenCalledTimes(2);
    expect(fetchPreview.mock.lastCall?.[1].diagrams).toEqual([{ code: "graph TD", png: "QQ==" }]);
  });

  it("holt nach einer Änderung während des Ladens genau die letzte Auswahl", async () => {
    let finish: (preview: api.ExportPreview) => void = () => undefined;
    fetchPreview.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    open();
    await waitFor(() => expect(fetchPreview).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Mit Unterseiten" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    fireEvent.click(screen.getByRole("button", { name: "Ganzer Arbeitsbereich" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    expect(fetchPreview).toHaveBeenCalledTimes(1);
    finish(PREVIEW);
    await waitFor(() => expect(fetchPreview).toHaveBeenCalledTimes(2));
    expect(fetchPreview.mock.lastCall?.[1].scope).toBe("bereich");
  });

  it("zeigt den Grund, wenn die Vorschau nicht geht", async () => {
    fetchPreview.mockRejectedValue(new Error("x"));
    open();
    expect((await screen.findByRole("alert")).textContent).toContain("Vorschau");
  });

  it("nennt bei langen Seiten keine Gesamtzahl", async () => {
    fetchPreview.mockResolvedValue({ ...PREVIEW, sheets: ["QQ==", "QQ=="], total: null });
    open();
    expect(await screen.findByText("Vorschau: die ersten 2 Blätter")).toBeTruthy();
  });
});

describe("Dateiname", () => {
  it("lässt Zeichen weg, die Windows nicht erlaubt", () => {
    expect(api.exportName('VPN: "neu" / alt', "pdf")).toBe("VPN neu alt.pdf");
    expect(api.exportName("...", "docx")).toBe("Dokumentation.docx");
  });
});
