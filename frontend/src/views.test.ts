import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isViewKey, loadViews, readView, saveView } from "./views";

const SORT = "werkbank-racks-ansicht";
const LOOK = "werkbank-rack-darstellung";
const NOTE = "werkbank-ansichten";
type Values = Record<string, string>;

let account: Values;
let sent: Values[];
let online: boolean;

const note = () => JSON.parse(readView(NOTE) ?? "null") as { konto: string; offen: string[] };

beforeEach(() => {
  account = {};
  sent = [];
  online = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (!online) {
        throw new TypeError("offline");
      }
      if (init?.method === "PUT") {
        const { werte } = JSON.parse(String(init.body)) as { werte: Values };
        sent.push(werte);
        account = { ...account, ...werte };
      }
      return new Response(JSON.stringify({ werte: account }));
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  window.localStorage.clear();
});

describe("Ansichten am Konto", () => {
  it("nimmt nur Ansichten, keine Breiten, Größen oder Filter", () => {
    expect([SORT, `${SORT}-stacks`, LOOK, "werkbank-grundriss-plaetze"].every(isViewKey)).toBe(
      true,
    );
    for (const key of [
      NOTE,
      "werkbank-rack-groesse",
      "werkbank-vertraege-breite",
      "werkbank-darstellung",
      "werkbank-evergreen-info",
      "werkbank-access-point-bereich",
    ]) {
      expect(isViewKey(key)).toBe(false);
    }
  });

  it("übernimmt beim ersten Mal die Wahl aus dem Browser, das Konto geht vor", async () => {
    window.localStorage.setItem(SORT, "browser");
    window.localStorage.setItem(LOOK, "schema");
    window.localStorage.setItem("werkbank-rack-groesse", "gross");
    account = { [SORT]: "konto" };
    await loadViews("a");
    expect(readView(SORT)).toBe("konto");
    await vi.waitFor(() => expect(sent).toEqual([{ [LOOK]: "schema" }]));
    await vi.waitFor(() => expect(note()).toEqual({ konto: "a", offen: [] }));
    expect(account).toEqual({ [SORT]: "konto", [LOOK]: "schema" });
  });

  it("merkt eine neue Wahl am Konto und holt sie am zweiten Gerät", async () => {
    await loadViews("a");
    saveView(LOOK, "schema");
    await vi.waitFor(() => expect(account).toEqual({ [LOOK]: "schema" }));
    window.localStorage.clear();
    await loadViews("a");
    expect(readView(LOOK)).toBe("schema");
  });

  it("sendet die letzte von mehreren schnellen Änderungen zuletzt", async () => {
    await loadViews("a");
    ["1", "2", "3"].forEach((value) => saveView(SORT, value));
    await vi.waitFor(() => expect(note().offen).toEqual([]));
    expect(account[SORT]).toBe("3");
    expect(sent).toHaveLength(2);
  });

  it("holt ohne Netz Gemerktes beim nächsten Laden nach", async () => {
    account = { [LOOK]: "fotos" };
    await loadViews("a");
    online = false;
    saveView(LOOK, "schema");
    await vi.waitFor(() => expect(note().offen).toEqual([LOOK]));
    await loadViews("a");
    expect(readView(LOOK)).toBe("schema");
    online = true;
    await loadViews("a");
    expect(readView(LOOK)).toBe("schema");
    await vi.waitFor(() => expect(account[LOOK]).toBe("schema"));
  });

  it("zeigt und übernimmt nichts von einem anderen Konto im selben Browser", async () => {
    await loadViews("a");
    saveView(LOOK, "schema");
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    window.localStorage.setItem("werkbank-rack-groesse", "gross");
    account = {};
    sent = [];
    await loadViews("b");
    expect(readView(LOOK)).toBeNull();
    expect(readView("werkbank-rack-groesse")).toBe("gross");
    expect(sent).toEqual([]);
    expect(note()).toEqual({ konto: "b", offen: [] });
  });

  it("schreibt nichts Fremdes aus der Antwort in den Browser", async () => {
    account = { "werkbank-darstellung": "dunkel", [LOOK]: "schema" };
    await loadViews("a");
    expect(readView("werkbank-darstellung")).toBeNull();
    expect(readView(LOOK)).toBe("schema");
  });

  it("wartet beim Start nicht ewig auf den Server", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => undefined)),
    );
    const done = vi.fn();
    void loadViews("a").then(done);
    await vi.advanceTimersByTimeAsync(1500);
    expect(done).toHaveBeenCalled();
  });

  it("merkt ohne Anmeldung nur im Browser", async () => {
    await loadViews(undefined);
    saveView(LOOK, "schema");
    expect(readView(LOOK)).toBe("schema");
    expect(fetch).not.toHaveBeenCalled();
  });
});
