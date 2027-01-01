import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DeptTag } from "./DeptTag";

afterEach(cleanup);

describe("DeptTag", () => {
  it("zeigt Kürzel, Name und Farbe; vorgelesen wird nur der Name", () => {
    render(
      <button type="button">
        <DeptTag department={{ name: "Technik", color: "petrol", short: "TE" }} />
      </button>,
    );
    expect(screen.getByRole("button", { name: "Technik" })).toHaveTextContent("TETechnik");
    expect(screen.getByText("Technik").closest(".dept-tag")).toHaveClass("bereich-petrol");
  });

  it("nennt eine Abteilung, die wie ihr Kürzel heißt, nur einmal", () => {
    render(
      <button type="button">
        <DeptTag department={{ name: "IT", color: "blau", short: "IT" }} />
      </button>,
    );
    expect(screen.getByRole("button", { name: "IT" })).toHaveTextContent(/^IT$/);
  });

  it("sagt, wenn es keine gibt", () => {
    render(
      <>
        <DeptTag department={null} />
        <DeptTag department={undefined} none="ohne Abteilung" small />
      </>,
    );
    expect(screen.getByText("niemand")).toHaveClass("is-none");
    expect(screen.getByText("ohne Abteilung")).toHaveClass("is-none", "is-small");
  });
});
