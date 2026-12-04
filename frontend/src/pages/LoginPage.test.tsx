import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { LoginPage } from "./LoginPage";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("LoginPage", () => {
  it("zeigt die Anmeldung mit Knopf zu Microsoft", () => {
    render(<LoginPage />);
    expect(screen.getByRole("heading", { level: 1 })).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: "Anmelden" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Mit Microsoft anmelden" })).toHaveAttribute(
      "href",
      "/auth/login",
    );
    expect(screen.getByText("Arbeitswerkzeug der IT")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("weist auf die abgelaufene Sitzung hin und führt zur Seite zurück", () => {
    window.history.replaceState(null, "", "/m365/aenderungen");
    render(<LoginPage expired />);
    expect(screen.getByRole("heading", { level: 2, name: "Erneut anmelden" })).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Deine Sitzung ist abgelaufen.");
    expect(screen.getByRole("link", { name: "Mit Microsoft anmelden" })).toHaveAttribute(
      "href",
      "/auth/login?return_to=%2Fm365%2Faenderungen",
    );
  });

  it("bestätigt das Abmelden und nimmt den Hinweis aus der Adresse", () => {
    window.history.replaceState(null, "", "/?abgemeldet=1");
    render(<LoginPage />);
    expect(screen.getByRole("heading", { level: 2, name: "Du bist abgemeldet" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Deine Sitzung in der Werkbank ist beendet.",
    );
    expect(screen.getByRole("link", { name: "Wieder anmelden" })).toHaveAttribute(
      "href",
      "/auth/login",
    );
    expect(window.location.search).toBe("");
  });
});
