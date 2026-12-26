import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { navigate, withLeaveGuard } from "../router";
import { useLeaveGuard } from "./LeaveGuard";

function Page({ dirty }: { dirty: boolean }) {
  const dialog = useLeaveGuard(dirty);
  return <>{dialog}</>;
}

afterEach(() => window.history.replaceState(null, "", "/"));

describe("useLeaveGuard", () => {
  it("lässt ohne Änderungen sofort wechseln", () => {
    render(<Page dirty={false} />);
    act(() => navigate("/woanders"));
    expect(window.location.pathname).toBe("/woanders");
  });

  it("fragt mit Änderungen und wechselt erst nach „Verlassen“", () => {
    window.history.replaceState(null, "", "/start");
    const { unmount } = render(<Page dirty />);
    act(() => navigate("/ziel"));
    expect(window.location.pathname).toBe("/start");
    expect(screen.getByRole("alertdialog", { name: "Seite verlassen?" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Verlassen" }));
    expect(window.location.pathname).toBe("/ziel");
    unmount();
  });

  it("bleibt bei „Abbrechen“ auf der Seite", () => {
    window.history.replaceState(null, "", "/start");
    const { unmount } = render(<Page dirty />);
    act(() => navigate("/ziel"));
    fireEvent.click(screen.getByRole("button", { name: "Abbrechen" }));
    expect(window.location.pathname).toBe("/start");
    unmount();
  });

  it("fragt beim Schließen des Fensters", () => {
    const { unmount } = render(<Page dirty />);
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    unmount();
  });

  it("fragt nach „Verlassen“ nicht noch einmal über den Browser", () => {
    const { unmount } = render(<Page dirty />);
    const proceed = vi.fn();
    act(() => withLeaveGuard(proceed));
    fireEvent.click(screen.getByRole("button", { name: "Verlassen" }));
    expect(proceed).toHaveBeenCalledTimes(1);
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    unmount();
  });
});
