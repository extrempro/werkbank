import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Feedback,
  FEEDBACK_ACTION_SECONDS,
  FEEDBACK_SECONDS,
  liftAboveBars,
  type FeedbackMessage,
} from "./Feedback";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Host({ initial }: { initial: FeedbackMessage | null }) {
  const [message, setMessage] = useState(initial);
  return (
    <main>
      <p>Seite</p>
      <Feedback message={message} onClose={() => setMessage(null)} />
    </main>
  );
}

describe("Feedback", () => {
  it("zeigt Erfolg außerhalb der Seite und blendet ihn von selbst aus", () => {
    vi.useFakeTimers();
    render(<Host initial={{ kind: "status", text: "Gespeichert." }} />);
    const toast = screen.getByRole("status");
    expect(toast).toHaveTextContent("Gespeichert.");
    expect(toast.closest(".feedback-region")).not.toBeNull();
    expect(toast.closest("main")).toBeNull();
    act(() => vi.advanceTimersByTime(FEEDBACK_SECONDS * 1000));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("rückt über eine unten haftende Leiste und verdeckt ihre Knöpfe nicht", () => {
    const bar = document.createElement("div");
    bar.className = "form-actions";
    document.body.appendChild(bar);
    const height = window.innerHeight;
    vi.spyOn(bar, "getBoundingClientRect").mockReturnValue({
      top: height - 60,
      bottom: height,
      height: 60,
      left: 0,
      right: 800,
      width: 800,
      x: 0,
      y: height - 60,
      toJSON: () => ({}),
    });
    expect(liftAboveBars()).toBe(68);
    render(<Host initial={{ kind: "status", text: "Gespeichert." }} />);
    const region = screen.getByRole("status").closest<HTMLElement>(".feedback-region");
    expect(region?.style.bottom).toBe("68px");
    // Leiste weiter oben (nicht am Rand): kein Abstand
    vi.spyOn(bar, "getBoundingClientRect").mockReturnValue({
      top: 100,
      bottom: 160,
      height: 60,
      left: 0,
      right: 800,
      width: 800,
      x: 0,
      y: 100,
      toJSON: () => ({}),
    });
    expect(liftAboveBars()).toBe(0);
    cleanup();
    expect(region?.style.bottom).toBe("");
    bar.remove();
  });

  it("rückt auch über eine Leiste, die erst nach der Meldung erscheint", async () => {
    render(<Host initial={{ kind: "status", text: "Gespeichert." }} />);
    const region = screen.getByRole("status").closest<HTMLElement>(".feedback-region");
    expect(region?.style.bottom).toBe("");
    const bar = document.createElement("div");
    bar.setAttribute("data-leiste-unten", "");
    const height = window.innerHeight;
    vi.spyOn(bar, "getBoundingClientRect").mockReturnValue(new DOMRect(0, height - 60, 800, 60));
    document.body.appendChild(bar);
    await vi.waitFor(() => expect(region?.style.bottom).toBe("68px"));
    bar.remove();
  });

  it("pausiert, solange die Maus darauf steht", () => {
    vi.useFakeTimers();
    render(<Host initial={{ kind: "status", text: "Gespeichert." }} />);
    fireEvent.mouseEnter(screen.getByRole("status"));
    act(() => vi.advanceTimersByTime(FEEDBACK_SECONDS * 2000));
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("lässt Fehler stehen, bis man sie schließt", () => {
    vi.useFakeTimers();
    render(<Host initial={{ kind: "alert", text: "Konnte nicht gespeichert werden." }} />);
    act(() => vi.advanceTimersByTime(FEEDBACK_SECONDS * 5000));
    expect(screen.getByRole("alert")).toHaveTextContent("Konnte nicht gespeichert werden.");
    fireEvent.click(screen.getByRole("button", { name: "Meldung schließen" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("bietet einen Knopf an und lässt dafür mehr Zeit", () => {
    vi.useFakeTimers();
    const undo = vi.fn();
    const action = { label: "Rückgängig", onClick: undo };
    render(<Host initial={{ kind: "status", text: "Umgesetzt.", action }} />);
    act(() => vi.advanceTimersByTime(FEEDBACK_SECONDS * 1000));
    fireEvent.click(screen.getByRole("button", { name: "Rückgängig" }));
    expect(undo).toHaveBeenCalledOnce();
    act(() => vi.advanceTimersByTime(FEEDBACK_ACTION_SECONDS * 1000));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("zeigt nichts ohne Meldung", () => {
    render(<Host initial={null} />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

it("stellt „Rückgängig“ und den Weg zum Eintrag nebeneinander unter den Text", () => {
  const back = vi.fn();
  render(
    <Host
      initial={{
        kind: "status",
        text: "Ausgebaut.",
        action: { label: "Wieder einbauen", onClick: back },
        link: { label: "Gerät öffnen", to: "/geraet" },
      }}
    />,
  );
  const link = screen.getByRole("link", { name: "Gerät öffnen" });
  expect(link).toHaveAttribute("href", "/geraet");
  expect(link.parentElement).toHaveClass("feedback-both");
  fireEvent.click(screen.getByRole("button", { name: "Wieder einbauen" }));
  expect(back).toHaveBeenCalledOnce();
});
