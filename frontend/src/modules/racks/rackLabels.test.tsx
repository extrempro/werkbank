import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { Medium, Mounted, RackView } from "./api";
import { bodyOf, FIBRE_BODY, fibrePair, fibreStrip } from "./deviceFace";
import { RackDrawing } from "./RackDrawing";
import { NamesToggle } from "./RackLabels";
import { cutMiddle, showNames } from "./rackNames";

const LONG = "geb1-raum001-schrank02-pf-42";
const mounted = (id: number, name: string, media: Medium[]): Mounted => ({
  id,
  name,
  kind: "patchfeld",
  kind_text: "Patchfeld",
  active: false,
  model: "",
  unit: id,
  units: 1,
  side: "vorn",
  half_depth: true,
  can_edit: false,
  photos: { vorn: null, hinten: null },
  stack: null,
  media,
});
const show = (...devices: Mounted[]) =>
  render(
    <>
      <NamesToggle />
      <RackDrawing
        view={
          { rack: { id: 1, name: "A1", units: 4 }, devices, upright: [] } as unknown as RackView
        }
        side="vorn"
        highlighted={null}
      />
    </>,
  );
const slots = () => document.querySelector<HTMLElement>(".rack-slots")!;

afterEach(() => {
  cleanup();
  showNames(true);
  window.localStorage.clear();
});

describe("Schilder am Patchfeld", () => {
  it("nennen Kupfer, LWL oder beides, ohne Anschlüsse nichts", () => {
    show(
      mounted(4, "pf-4", ["lwl"]),
      mounted(3, "pf-3", ["kupfer"]),
      mounted(2, "pf-2", ["kupfer", "lwl"]),
      mounted(1, "pf-1", []),
    );
    const texts = [...document.querySelectorAll("li[data-geraet]")].map((row) => [
      row.getAttribute("data-medium"),
      ...[...row.querySelectorAll(".rack-medium-long")].map((tag) => tag.textContent),
    ]);
    expect(texts).toEqual([
      ["lwl", "LWL"],
      ["kupfer", "Kupfer"],
      ["kupfer-lwl", "Kupfer", "LWL"],
      [null],
    ]);
    // Das Kürzel für schmale Racks wird nicht ein zweites Mal vorgelesen
    expect(screen.getByRole("link", { name: /pf-3/ })).toHaveAccessibleName(
      "pf-3KupferPatchfeld, HE 3",
    );
  });
});

describe("Lange Namen", () => {
  it("bleiben ganz im Text und als Hinweis, das Ende steht für sich", () => {
    show(mounted(1, LONG, []));
    const name = document.querySelector(".rack-device-name")!;
    expect(name.firstElementChild).toHaveTextContent(LONG);
    expect(screen.getByRole("link", { name: new RegExp(LONG) })).toBeInTheDocument();
    expect(name.lastElementChild).toHaveTextContent("k02-pf-42");
    expect(name).toHaveAttribute("title", LONG);
    expect(slots()).toHaveAttribute("data-lange-namen");
  });

  it("lassen kurze, wie sie sind", () => {
    show(mounted(1, "pf-1", []));
    expect(document.querySelector(".rack-name-long")).toBeNull();
    expect(slots()).not.toHaveAttribute("data-lange-namen");
  });

  it("bekommen neben Schildern schon früher Platz als ohne", () => {
    show(mounted(1, "schrank02-31", ["kupfer", "lwl"]));
    expect(slots()).toHaveAttribute("data-lange-namen");
    cleanup();
    show(mounted(1, "schrank02-31", []));
    expect(slots()).not.toHaveAttribute("data-lange-namen");
  });

  it("verlieren in der Zeichnung die Mitte, nie das Ende", () => {
    expect(cutMiddle("kurz", 10)).toBe("kurz");
    expect(cutMiddle(LONG, 16)).toBe("geb1-ra…02-pf-42");
    for (const length of [3, 4, 8, 12, 20]) {
      const text = cutMiddle(LONG, length);
      expect(text.length).toBeLessThanOrEqual(length);
      expect(text.at(-1)).toBe("2");
    }
  });
});

describe("Schalter „Namen“", () => {
  it("blendet aus, liest aber weiter vor und merkt es sich", () => {
    show(mounted(1, "pf-1", ["lwl"]));
    fireEvent.click(screen.getByRole("button", { name: "Namen", pressed: true }));
    expect(screen.getByRole("button", { name: "Namen", pressed: false })).toBeVisible();
    expect(slots()).toHaveAttribute("data-namen", "aus");
    expect(screen.getByRole("link", { name: /pf-1/ })).toBeInTheDocument();
    expect(window.localStorage.getItem("werkbank-rack-namen")).toBe("aus");
  });
});

describe("Gezeichnete Patchfelder", () => {
  it("haben nur mit LWL allein ein eigenes Gehäuse", () => {
    expect(bodyOf("patchfeld", ["lwl"])).toBe(FIBRE_BODY);
    expect(bodyOf("patchfeld", ["kupfer", "lwl"])).toBe(bodyOf("patchfeld"));
  });

  it("zeichnen LWL einreihig als Paar", () => {
    const pair = fibrePair("lwl", 6, 10)!;
    expect(pair.r).toBeLessThan(pair.dy);
    expect(fibrePair("lwl", 6, 9)).toBeNull();
    expect(fibrePair("kupfer", 6, 10)).toBeNull();
  });

  it("hinterlegen bei beidem nur die LWL-Anschlüsse", () => {
    const at = (kind: string, x: number) => ({ kind, spot: { x, w: 6 } });
    const spots = [at("kupfer", 10), at("lwl", 30), at("lwl", 40)];
    expect(fibreStrip(["kupfer", "lwl"], spots)).toEqual({ x: 25, w: 20 });
    expect(fibreStrip(["lwl"], spots)).toBeNull();
    expect(fibreStrip(["kupfer", "lwl"], spots.slice(0, 1))).toBeNull();
  });
});
