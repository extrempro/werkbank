import { cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { createPortal } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useModal } from "./useModal";

function Dialog() {
  const ref = useRef<HTMLDivElement>(null);
  useModal(ref, true, () => undefined);
  return createPortal(
    <div ref={ref} role="dialog" aria-label="Test">
      <button type="button">OK</button>
    </div>,
    document.body,
  );
}

afterEach(() => {
  cleanup();
  document.getElementById("root")?.remove();
});

describe("useModal", () => {
  it("macht die App dahinter inert, solange ein Dialog im Body offen ist", () => {
    const app = document.createElement("div");
    app.id = "root";
    document.body.append(app);
    const view = render(<Dialog />, { container: app });
    expect(app.inert).toBe(true);
    view.unmount();
    expect(app.inert).toBe(false);
  });

  it("gibt den Fokus zurück, ohne die Seite zu bewegen", () => {
    const app = document.createElement("div");
    app.id = "root";
    const frame = document.createElement("div");
    frame.tabIndex = 0;
    document.body.append(app, frame);
    frame.focus();
    const view = render(<Dialog />, { container: app });
    expect(document.activeElement).not.toBe(frame);
    const focus = vi.spyOn(frame, "focus");
    view.unmount();
    expect(document.activeElement).toBe(frame);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    frame.remove();
  });
});
