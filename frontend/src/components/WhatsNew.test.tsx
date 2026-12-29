import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CURRENT_VERSION } from "../release-notes";
import { highlightsFor, slidesFor, WHATS_NEW, type WhatsNewRelease } from "../whats-new";
import { UpdateBanner } from "./UpdateBanner";
import { WhatsNewAfterLogin, WhatsNewDialog } from "./WhatsNew";
import { NEWS_PATH } from "../navigation";
import { UPDATE_EVENT, applyUpdate } from "../sw-register";

vi.mock("../sw-register", async (original) => ({
  ...(await original<typeof import("../sw-register")>()),
  applyUpdate: vi.fn(() => Promise.resolve()),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const RELEASE: WhatsNewRelease = {
  version: CURRENT_VERSION,
  date: "2026-12-09",
  slides: [
    {
      area: "IT-Bestand",
      title: "Software an einem Ort",
      text: "A.",
      art: "bestand",
      roles: ["Software."],
    },
    { area: "Werkbank", title: "Neue Version", text: "B.", art: "hinweis" },
  ],
};

function stubFetch(show: boolean) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({
        url,
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      return new Response(JSON.stringify({ enabled: true, show }), { status: 200 });
    }),
  );
  return calls;
}

describe("Was ist neu", () => {
  it("zeigt nur Folien zu den eigenen Rechten", () => {
    expect(slidesFor(RELEASE, ["Tools.User"]).map((s) => s.title)).toEqual(["Neue Version"]);
    expect(slidesFor(RELEASE, ["Software.Reader"])).toHaveLength(2);
    // Die Folien zum gemeinsamen Stellenplan sieht nur, wer IT-Bestand oder Lizenzen nutzt
    const stellenplan = highlightsFor("0.262.0")!;
    expect(slidesFor(stellenplan, [])).toHaveLength(0);
    expect(slidesFor(stellenplan, ["Bestand.Reader"]).length).toBeGreaterThan(0);
    // Die Aufgaben betreffen alle: jede Person sieht die Folien
    expect(slidesFor(highlightsFor("0.279.0")!, []).length).toBeGreaterThan(0);
    // Die Jahresplanung sieht nur, wer das IT-Budget nutzt
    const plan = highlightsFor("0.287.0")!;
    expect(slidesFor(plan, [])).toHaveLength(0);
    expect(slidesFor(plan, ["Budget.Reader"])).toHaveLength(3);
    // Die Zuständigkeiten sieht nur, wer IT-Bestand oder Software nutzt
    const zustaendig = highlightsFor("0.297.0")!;
    expect(slidesFor(zustaendig, ["Budget.Reader"])).toHaveLength(0);
    expect(slidesFor(zustaendig, ["Bestand.Reader"])).toHaveLength(3);
    expect(slidesFor(zustaendig, ["Software.Manager"])).toHaveLength(3);
    const austritte = highlightsFor("0.318.0")!;
    expect(slidesFor(austritte, ["Netz.Reader"])).toHaveLength(0);
    expect(slidesFor(austritte, ["Software.Reader"])).toHaveLength(2);
    expect(slidesFor(austritte, ["Bestand.Editor", "Werkbank.Admin"])).toHaveLength(3);
    // Racks, dazu ein Hinweis für alle, die Standorte pflegen
    const racks = highlightsFor("0.331.0")!;
    expect(slidesFor(racks, ["Standorte.Admin"])).toHaveLength(1);
    expect(slidesFor(racks, ["Racks.Reader"])).toHaveLength(2);
    const kabel = highlightsFor("0.332.0")!;
    expect(slidesFor(kabel, ["Netz.Reader"])).toHaveLength(0);
    expect(slidesFor(kabel, ["Racks.Reader"])).toHaveLength(2);
    // Eintritte; die Mails richtet nur der IT-Bestand ein
    const eintritte = highlightsFor("0.369.0")!;
    expect(slidesFor(eintritte, ["Racks.Reader"])).toHaveLength(0);
    expect(slidesFor(eintritte, ["Lizenzen.Verwaltung"])).toHaveLength(1);
    expect(slidesFor(eintritte, ["Bestand.Editor"])).toHaveLength(2);
    // Das neueste große Release: Topologie, nur mit „Racks & Kabel“
    expect(WHATS_NEW.version).toBe("0.410.0");
    expect(slidesFor(WHATS_NEW, ["Racks.Reader"])).toHaveLength(1);
    expect(slidesFor(WHATS_NEW, ["Bestand.Editor"])).toHaveLength(0);
  });

  it("blättert durch die Folien und schließt mit „Fertig“", () => {
    const done = vi.fn();
    render(<WhatsNewDialog release={RELEASE} roles={["Software.Manager"]} onDone={done} />);
    const dialog = screen.getByRole("dialog", { name: "Was ist neu in der Werkbank?" });
    expect(within(dialog).getByRole("heading", { name: "Software an einem Ort" })).toBeTruthy();
    expect(within(dialog).getByRole("img", { name: "Grafik: Software an einem Ort" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Weiter" }));
    expect(within(dialog).getByRole("heading", { name: "Neue Version" })).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Zurück" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /^Folie 2 von 2/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Fertig" }));
    expect(done).toHaveBeenCalled();
  });

  it("erscheint nach der Anmeldung nur, wenn der Server es sagt; „Später“ meldet es", async () => {
    const calls = stubFetch(true);
    render(<WhatsNewAfterLogin enabled roles={["Tools.User"]} release={RELEASE} />);
    const dialog = await screen.findByRole("dialog", { name: "Was ist neu in der Werkbank?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Später" }));
    await vi.waitFor(() => expect(calls.some((c) => c.url === "/api/whats-new/later")).toBe(true));
    expect(calls.find((c) => c.method === "POST")?.body).toEqual({ version: CURRENT_VERSION });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("fragt ohne Release Notes nicht einmal nach", async () => {
    const calls = stubFetch(true);
    render(<WhatsNewAfterLogin enabled={false} roles={["Tools.User"]} release={RELEASE} />);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toHaveLength(0);
  });
});

describe("Hinweis auf eine neue Version", () => {
  const announce = () => act(() => void window.dispatchEvent(new Event(UPDATE_EVENT)));
  afterEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  it("schwebt als Karte, „Später“ blendet sie aus", () => {
    render(<UpdateBanner releaseNotes />);
    announce();
    const card = screen.getByRole("status", { name: "Neue Version" });
    // Was neu ist, kennt erst die neue Version
    expect(within(card).queryByRole("button", { name: "Was ist neu?" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Neu laden" }));
    expect(applyUpdate).toHaveBeenCalledTimes(1);
    fireEvent.click(within(card).getByRole("button", { name: "Später" }));
    expect(screen.queryByRole("status", { name: "Neue Version" })).toBeNull();
    expect(Number(window.localStorage.getItem("werkbank-update-spaeter"))).toBeGreaterThan(
      Date.now(),
    );
  });

  it("bietet „Was ist neu?“ nach dem Wechsel an, einmal", () => {
    window.sessionStorage.setItem("werkbank-update-von", "0.0.1");
    render(<UpdateBanner releaseNotes />);
    const card = screen.getByRole("status", { name: "Aktualisiert" });
    fireEvent.click(within(card).getByRole("button", { name: "Was ist neu?" }));
    expect(window.location.pathname).toBe(NEWS_PATH);
    expect(screen.queryByRole("status", { name: "Aktualisiert" })).toBeNull();
    expect(window.sessionStorage.getItem("werkbank-update-von")).toBeNull();
  });

  it("bietet „Was ist neu?“ ohne Release Notes oder ohne Wechsel nicht an", () => {
    window.sessionStorage.setItem("werkbank-update-von", "0.0.1");
    const { unmount } = render(<UpdateBanner />);
    expect(screen.queryByRole("status")).toBeNull();
    unmount();
    window.sessionStorage.setItem("werkbank-update-von", CURRENT_VERSION);
    render(<UpdateBanner releaseNotes />);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
