import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isViewKey, loadViews, readView, saveView } from "./views";

const SORT = "werkbank-racks-ansicht";
const LOOK = "werkbank-rack-darstellung";
const NOTE = "werkbank-ansichten";
type Values = Record<string, string>;

let account: Values;
let sent: Values[];
let online: boolean;
/** Hält die Antwort auf das Laden fest, bis der Test sie freigibt */
let hold: Promise<void> | null;
let status: number;

const note = () => JSON.parse(readView(NOTE) ?? "null") as { konto: string; offen: string[] };

beforeEach(() => {
  account = {};
  sent = [];
  online = true;
  hold = null;
  status = 200;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (!online) {
        throw new TypeError("offline");
      }
      if (init?.method === "PUT") {
        const { werte } = JSON.parse(String(init.body)) as { werte: Values };
        sent.push(werte);
        if (status !== 200) {
          return new Response("{}", { status });
        }
        account = { ...account, ...werte };
      }
      const answer = JSON.stringify({ werte: account });
      if (!init?.method) {
        await hold;
      }
      return new Response(answer);
    }),
  );
});

afterEach(async () => {
  await loadViews(undefined);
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
    await vi.waitFor(() => expect(note()).toEqual({ konto: "a", offen: [], neu: false }));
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
    expect(note()).toEqual({ konto: "b", offen: [], neu: false });
  });

  it("überschreibt eine neue Wahl nicht mit einer späten Antwort", async () => {
    // Beim allerersten Laden und später
    for (let round = 0; round < 2; round++) {
      account = { [LOOK]: "fotos" };
      let release = () => {};
      hold = new Promise((resolve) => (release = resolve));
      const loading = loadViews("a");
      saveView(LOOK, "schema");
      await vi.waitFor(() => expect(account[LOOK]).toBe("schema"));
      release();
      await loading;
      expect(readView(LOOK)).toBe("schema");
      await vi.waitFor(() => expect(note().offen).toEqual([]));
    }
  });

  it("holt die Übernahme nach, wenn das erste Laden scheitert", async () => {
    window.localStorage.setItem(SORT, "browser");
    account = { [LOOK]: "fotos" };
    online = false;
    await loadViews("a");
    saveView(LOOK, "schema");
    online = true;
    await loadViews("a");
    await vi.waitFor(() => expect(account).toEqual({ [SORT]: "browser", [LOOK]: "schema" }));
  });

  it("speichert aus einem alten Tab nichts am Konto der nächsten Person", async () => {
    await loadViews("a");
    // Anderer Tab: Dort hat sich „b“ angemeldet
    window.localStorage.setItem(NOTE, JSON.stringify({ konto: "b", offen: [] }));
    saveView(LOOK, "schema");
    expect(readView(LOOK)).toBeNull();
    expect(sent).toEqual([]);
  });

  it("bleibt nicht an einem abgelehnten Wert hängen", async () => {
    window.localStorage.setItem(SORT, "a\u0000b");
    await loadViews("a");
    await vi.waitFor(() => expect(note().offen).toEqual([]));
    expect(sent).toEqual([]);
    status = 422;
    saveView(LOOK, "schema");
    await vi.waitFor(() => expect(note().offen).toEqual([]));
    status = 200;
    saveView(LOOK, "fotos");
    await vi.waitFor(() => expect(account).toEqual({ [LOOK]: "fotos" }));
  });

  it("sendet nicht endlos, wenn der Browser nichts mehr speichert", async () => {
    await loadViews("a");
    window.localStorage.setItem(NOTE, JSON.stringify({ konto: "a", offen: [LOOK] }));
    window.localStorage.setItem(LOOK, "schema");
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("voll", "QuotaExceededError");
    });
    saveView(LOOK, "fotos");
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await new Promise((resolve) => window.setTimeout(resolve, 20));
    full.mockRestore();
    expect(sent).toHaveLength(1);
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
