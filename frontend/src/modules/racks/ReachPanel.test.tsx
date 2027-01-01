import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Reach, ReachState, Run, RunDetail, RunTest, WayStop } from "./api";
import { ReachLine, ReachPill, RunReach, WayReach } from "./ReachPanel";

const MULTI = ["1000BASE-SX", "10GBASE-SR", "25GBASE-SR", "40G BiDi", "100G BiDi (SR1.2)"];
const SINGLE = ["1000BASE-LX", "10GBASE-LR", "25GBASE-LR", "40GBASE-LR4", "100GBASE-LR4"];

function reach(states: ReachState[], more: Partial<Reach> = {}): Reach {
  const fiber = more.fiber ?? "om4";
  const multi = fiber.startsWith("om");
  return {
    levels: [1, 10, 25, 40, 100].map((speed, at) => ({
      speed,
      state: states[at] ?? "offen",
      module: (multi ? MULTI : SINGLE)[at] ?? "",
      special: multi && speed >= 40,
      limit_m: 100,
      limit_db: 1.9,
      why: `Grund ${speed}`,
    })),
    top: 25,
    open: "",
    stop: "",
    meters: 70,
    measured: 0.2,
    plugs: 2,
    fiber,
    failed: false,
    days: ["2026-05-04"],
    ...more,
  };
}
const GOOD = reach(["ja", "ja", "ja", "ja", "ja"]);
const OPEN = reach([], { top: null, open: "Zu S1, Nr. 1 gibt es keine Messwerte.", days: [] });

function detail(reaches: Reach[], run: Partial<Run> = {}, tests: Partial<RunTest>[] = []) {
  const port = (connected: string) => ({ port_id: 1, name: "1", label: "", connected });
  return {
    run: {
      name: "S1",
      kind: "lwl",
      fiber: "om4",
      count: reaches.length,
      reach: 25,
      reach_count: 1,
      can_edit: true,
      ...run,
    },
    lines: reaches.map((_, at) => ({
      no: at + 1,
      a: port(at === 0 ? "SW-1, SFP 1" : ""),
      b: port(""),
    })),
    tests: tests.map((test) => ({ numbers: [], readings: null, ...test })),
    reaches,
  } as unknown as RunDetail;
}
const step = (speed: number) =>
  within(screen.getByText(`${speed} Gbit/s`, { selector: ".reach-ladder strong" }).closest("li")!);

afterEach(cleanup);

describe("Was die Leitung schafft", () => {
  it("nennt an Multimode SR und führt 40 und 100 Gbit/s getrennt", () => {
    render(<RunReach detail={detail([GOOD, GOOD, GOOD])} onEdit={vi.fn()} />);
    expect(screen.getByText(/Dazu passen SR-Module/)).toBeVisible();
    expect(step(25).getByText("voraussichtlich")).toBeVisible();
    expect(step(25).getByText("3 von 3 Paaren")).toBeVisible();
    expect(step(25).getByText("25GBASE-SR")).toBeVisible();
    for (const speed of [40, 100]) {
      expect(step(speed).getByText("nur mit anderen Modulen")).toBeVisible();
      expect(step(speed).getByText(/SR4 braucht 8 Fasern/)).toBeVisible();
    }
    // Nr. 1 ist belegt
    expect(screen.getByText("Noch frei bis 25 Gbit/s:").parentElement).toHaveTextContent("Nr. 2-3");
  });

  it("sagt an Singlemode, dass SR nicht geht", () => {
    const single = reach(["ja", "ja", "ja", "ja", "ja"], { fiber: "os2", top: 100 });
    render(<RunReach detail={detail([single], { fiber: "os2", reach: 100 })} onEdit={vi.fn()} />);
    expect(screen.getByText(/Dazu passen LR-Module/)).toHaveTextContent(
      "SR-Module funktionieren hier nicht",
    );
    expect(step(100).getByText("voraussichtlich")).toBeVisible();
    expect(screen.queryByText("nur mit anderen Modulen")).toBeNull();
  });

  it("nennt, was zu reparieren, schwächer oder nicht gemessen ist", () => {
    const bad = reach(["knapp", "knapp", "knapp"], { top: null, failed: true, stop: "maengel" });
    const weak = reach(["ja", "ja", "knapp"], { top: 10, stop: "daempfung" });
    const readings = {
      fibers: [
        { no: 2, hint: "" },
        { no: 2, hint: "Bruch bei 31 m" },
      ],
    };
    render(
      <RunReach
        detail={detail([GOOD, bad, weak, OPEN], {}, [{ readings } as unknown as RunTest])}
        onEdit={vi.fn()}
      />,
    );
    const notes = (text: string) => screen.getByText(text).parentElement;
    expect(notes("Nr. 2 reparieren:")).toHaveTextContent(/Bruch bei 31 m\. Andere Paare/);
    expect(notes("Nr. 3 schwächer:")).toHaveTextContent("Grund 25. Stecker reinigen");
    expect(notes("Nr. 4:")).toHaveTextContent("Messwerte fehlen");
  });

  it("erklärt bei zu großer Länge, dass nur ein anderes Kabel hilft", () => {
    const long = reach(["ja", "ja", "nein", "nein", "nein"], { top: 10, stop: "laenge" });
    render(<RunReach detail={detail([long], { reach: 10 })} onEdit={vi.fn()} />);
    expect(screen.getByText(/Grund 25/)).toHaveTextContent("ein anderes Kabel");
    expect(step(40).getByText("nicht vorgesehen")).toBeVisible();
  });

  it("führt zum fehlenden Fasertyp, aber nur, wer bearbeiten darf", () => {
    const onEdit = vi.fn();
    const tests = [{ readings: { waves: [850, 1300], fibers: [] } } as unknown as RunTest];
    const view = render(
      <RunReach detail={detail([OPEN], { fiber: "", reach: null }, tests)} onEdit={onEdit} />,
    );
    expect(screen.getByText(/das spricht für Multimode/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Fasertyp eintragen" }));
    expect(onEdit).toHaveBeenCalledOnce();
    view.rerender(
      <RunReach
        detail={detail([OPEN], { fiber: "", reach: null, can_edit: false }, tests)}
        onEdit={onEdit}
      />,
    );
    expect(screen.queryByRole("button", { name: "Fasertyp eintragen" })).toBeNull();
  });

  it("sagt ohne Messwerte und bei Kupfer, woran es fehlt", () => {
    const view = render(<RunReach detail={detail([OPEN], { reach: null })} onEdit={vi.fn()} />);
    expect(screen.getByText(/Lade es unten hoch/)).toBeVisible();
    view.rerender(<RunReach detail={detail([OPEN], { reach: null }, [{}])} onEdit={vi.fn()} />);
    expect(screen.getByText(/enthält keine Messwerte/)).toBeVisible();
    view.rerender(<RunReach detail={detail([], { kind: "rj45" })} onEdit={vi.fn()} />);
    expect(screen.getByText(/Bei Kupfer hängt es an der Kategorie/)).toBeVisible();
    view.rerender(<RunReach detail={detail([], { kind: "strom" })} onEdit={vi.fn()} />);
    expect(screen.queryByRole("heading")).toBeNull();
  });
});

describe("Kurze Angaben", () => {
  it("nennt in der Liste Geschwindigkeit und Zahl der Nummern", () => {
    const { run } = detail([GOOD, GOOD]);
    const view = render(<ReachLine run={run} />);
    expect(view.container).toHaveTextContent("voraussichtlich bis 25 Gbit/s (1 von 2)");
    view.rerender(<ReachLine run={{ ...run, reach: null }} />);
    expect(view.container).toHaveTextContent("Geschwindigkeit nicht beurteilbar");
    view.rerender(<ReachLine run={{ ...run, kind: "rj45" }} />);
    expect(view.container).toBeEmptyDOMElement();
  });

  it.each([
    [GOOD, "voraussichtlich bis 25 Gbit/s"],
    [OPEN, "nicht beurteilbar"],
    [reach(["knapp"], { top: null, failed: true }), "erst reparieren"],
    [reach(["knapp"], { top: null }), "unsicher"],
  ])("fasst eine Nummer zusammen (%#)", (value, text) => {
    const view = render(<ReachPill reach={value} />);
    expect(view.container).toHaveTextContent(text);
  });
});

describe("Was diese Verbindung schafft", () => {
  it("zeigt den ganzen Weg und nennt fehlende Fasertypen der Patchkabel", () => {
    const stops = [{ via: null }, { via: { type: "kabel", fiber: "" } }] as unknown as WayStop[];
    const view = render(<WayReach reach={GOOD} stops={stops} />);
    expect(screen.getByText("Grund 10 · 10GBASE-SR")).toBeVisible();
    expect(screen.getAllByText("nur mit anderen Modulen")).toHaveLength(2);
    expect(view.container).toHaveTextContent("Fasertyp mancher Patchkabel");
    view.rerender(<WayReach reach={OPEN} stops={[]} />);
    expect(screen.getByText(/gibt es keine Messwerte/)).toBeVisible();
  });
});
