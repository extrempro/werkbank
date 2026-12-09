import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReviewSheet, useReviewSelection, type ReviewKeep } from "./ReviewSheet";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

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

describe("ReviewSheet", () => {
  it("hat den festen Aufbau und blättert mit Knopf und Pfeiltaste", () => {
    const onPrev = vi.fn();
    const onNext = vi.fn();
    render(
      <ReviewSheet
        label="Abweichung: Paket fehlt"
        badges={<span>Warnung</span>}
        title="Paket fehlt"
        summary="Geplant ist E3, in Entra nichts."
        position={2}
        total={3}
        onPrev={onPrev}
        onNext={onNext}
        onClose={vi.fn()}
        compare={{
          left: { title: "Geplant", body: <p>E3</p> },
          right: { title: "In Entra", body: <p>keins</p> },
        }}
        facts={
          <>
            <dt>Stelle</dt>
            <dd>Sachbearbeitung</dd>
          </>
        }
        actions={<button type="button">Plan anpassen</button>}
        history={<p>Seit gestern</p>}
      />,
    );
    const sheet = screen.getByRole("dialog", { name: "Abweichung: Paket fehlt" });
    expect(sheet).toHaveTextContent("2 von 3");
    expect(screen.getByRole("region", { name: "Geplant" })).toHaveTextContent("E3");
    expect(screen.getByRole("region", { name: "In Entra" })).toHaveTextContent("keins");
    expect(screen.getByRole("region", { name: "Was du tun kannst" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Verlauf" })).toHaveTextContent("Seit gestern");
    fireEvent.click(screen.getByRole("button", { name: "Nächste" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Plan anpassen" }), { key: "ArrowUp" });
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onPrev).toHaveBeenCalledTimes(1);
  });

  it("blättert nicht aus Eingabefeldern und sperrt Knöpfe am Rand", () => {
    const onNext = vi.fn();
    render(
      <ReviewSheet
        label="Vorgang"
        title="Vorgang"
        position={1}
        total={1}
        onPrev={null}
        onNext={null}
        onClose={vi.fn()}
        actions={<input aria-label="Notiz" />}
      />,
    );
    fireEvent.keyDown(screen.getByLabelText("Notiz"), { key: "ArrowDown" });
    expect(onNext).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Vorige" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Nächste" })).toBeDisabled();
  });

  it("bietet den Lesemodus; er endet, wenn das Blatt schließt", () => {
    const { unmount } = render(
      <ReviewSheet
        label="Vorgang"
        title="Vorgang"
        position={1}
        total={1}
        onPrev={null}
        onNext={null}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Lesemodus" }));
    expect(document.documentElement.dataset.lesemodus).toBe("an");
    unmount();
    expect(document.documentElement.dataset.lesemodus).toBeUndefined();
  });

  it("„Bewusst so lassen“ nur mit Grund, danach „Wieder öffnen“", async () => {
    const onAccept = vi.fn();
    const { rerender } = render(
      <ReviewSheet
        label="Abweichung"
        title="Abweichung"
        position={1}
        total={1}
        onPrev={null}
        onNext={null}
        onClose={vi.fn()}
        keep={keep({ onAccept })}
      />,
    );
    const button = screen.getByRole("button", { name: "So lassen" });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Grund"), { target: { value: " gewollt " } });
    fireEvent.click(button);
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(
      Array.from(dialog.querySelectorAll("button")).find(
        (item) => item.textContent === "So lassen",
      ) as HTMLButtonElement,
    );
    expect(onAccept).toHaveBeenCalledWith("gewollt");

    rerender(
      <ReviewSheet
        label="Abweichung"
        title="Abweichung"
        position={1}
        total={1}
        onPrev={null}
        onNext={null}
        onClose={vi.fn()}
        actions={<button type="button">Plan anpassen</button>}
        keep={keep({ accepted: true, reason: "gewollt", by: "Ina Beispiel" })}
      />,
    );
    expect(screen.getByText("bewusst so gelassen")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Bewusst so gelassen" })).toHaveTextContent(
      "Ina Beispiel",
    );
    // Gelassene Einträge bieten keine Aktionen, nur „Wieder öffnen“
    expect(screen.queryByRole("button", { name: "Plan anpassen" })).toBeNull();
    expect(screen.getByRole("button", { name: "Wieder öffnen" })).toBeTruthy();
  });
});

describe("useReviewSelection", () => {
  function Probe({ items }: { items: string[] }) {
    const review = useReviewSelection(items, (item) => item);
    return (
      <div>
        <span data-testid="current">{review.current ?? "-"}</span>
        <span data-testid="position">
          {review.position}/{review.total}
        </span>
        <button type="button" onClick={() => review.open("b")}>
          b öffnen
        </button>
        <button type="button" onClick={review.advance}>
          weiter
        </button>
        <button type="button" onClick={review.close}>
          schließen
        </button>
      </div>
    );
  }

  it("hält die Auswahl in der Adresse und springt nach einer Entscheidung weiter", () => {
    window.history.replaceState(null, "", "/liste?filter=x");
    render(<Probe items={["a", "b", "c"]} />);
    expect(screen.getByTestId("current")).toHaveTextContent("-");
    fireEvent.click(screen.getByRole("button", { name: "b öffnen" }));
    expect(window.location.search).toBe("?filter=x&auswahl=b");
    expect(screen.getByTestId("position")).toHaveTextContent("2/3");
    fireEvent.click(screen.getByRole("button", { name: "weiter" }));
    expect(screen.getByTestId("current")).toHaveTextContent("c");
    // Am Ende: zum vorigen
    fireEvent.click(screen.getByRole("button", { name: "weiter" }));
    expect(screen.getByTestId("current")).toHaveTextContent("b");
    fireEvent.click(screen.getByRole("button", { name: "schließen" }));
    expect(window.location.search).toBe("?filter=x");
  });
});
