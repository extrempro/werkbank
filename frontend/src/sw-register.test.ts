import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { navigate } from "./router";
import {
  RELOAD_FALLBACK_MS,
  UPDATE_CHECK_INTERVAL_MS,
  UPDATE_CHECK_MIN_MS,
  applyUpdate,
  isPageOutdated,
  watchForUpdates,
} from "./sw-register";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.head.innerHTML = "";
});

describe("watchForUpdates", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("fragt im festen Abstand und beim Zurückkehren nach, aber nicht zu oft", () => {
    const update = vi.fn(() => Promise.resolve());
    watchForUpdates({ update });
    expect(update).not.toHaveBeenCalled();

    // Kurz nach dem Laden hat der Browser gerade erst geprüft.
    document.dispatchEvent(new Event("visibilitychange"));
    expect(update).not.toHaveBeenCalled();

    vi.advanceTimersByTime(UPDATE_CHECK_MIN_MS + 1000);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(update).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("online"));
    expect(update).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(UPDATE_CHECK_INTERVAL_MS);
    expect(update).toHaveBeenCalledTimes(2);
  });

  it("fragt auch beim Seitenwechsel und wenn das Fenster nach vorn kommt", () => {
    const update = vi.fn(() => Promise.resolve());
    watchForUpdates({ update });
    vi.advanceTimersByTime(UPDATE_CHECK_MIN_MS);
    navigate("/it-tools");
    expect(update).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(UPDATE_CHECK_MIN_MS);
    window.dispatchEvent(new Event("focus"));
    expect(update).toHaveBeenCalledTimes(2);
  });

  it("verkraftet eine fehlgeschlagene Anfrage", async () => {
    const update = vi.fn(() => Promise.reject(new Error("offline")));
    watchForUpdates({ update });
    vi.advanceTimersByTime(UPDATE_CHECK_INTERVAL_MS);
    expect(update).toHaveBeenCalledTimes(1);
    await Promise.resolve();
  });
});

describe("isPageOutdated", () => {
  const page = (script: string) =>
    `<html><head><script type="module" crossorigin src="${script}"></script></head></html>`;
  const serve = (answer: () => Promise<Response>) => vi.stubGlobal("fetch", vi.fn(answer));

  beforeEach(() => {
    const script = document.createElement("script");
    script.type = "module";
    script.setAttribute("src", "/assets/index-alt.js");
    document.head.append(script);
  });

  it("vergleicht das eigene Hauptskript mit dem des Servers", async () => {
    serve(async () => new Response(page("/assets/index-alt.js")));
    expect(await isPageOutdated()).toBe(false);
    serve(async () => new Response(page("/assets/index-neu.js")));
    expect(await isPageOutdated()).toBe(true);
  });

  it("legt sich ohne brauchbare Antwort nicht fest", async () => {
    serve(async () => new Response("", { status: 502 }));
    expect(await isPageOutdated()).toBeNull();
    serve(() => Promise.reject(new TypeError("offline")));
    expect(await isPageOutdated()).toBeNull();
  });
});

describe("applyUpdate", () => {
  const reload = vi.fn();
  const register = (waiting: { postMessage: () => void } | null) => {
    vi.stubGlobal("location", { reload });
    vi.stubGlobal("navigator", {
      serviceWorker: { getRegistration: () => Promise.resolve({ waiting }) },
    });
  };
  beforeEach(() => {
    vi.useFakeTimers();
    reload.mockClear();
  });

  it("lädt sofort neu, wenn ein anderes Fenster schon gewechselt hat", async () => {
    register(null);
    await applyUpdate();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("lässt den wartenden Service Worker übernehmen und lädt spätestens danach neu", async () => {
    const postMessage = vi.fn();
    register({ postMessage });
    await applyUpdate();
    expect(postMessage).toHaveBeenCalledWith("SKIP_WAITING");
    expect(reload).not.toHaveBeenCalled();
    vi.advanceTimersByTime(RELOAD_FALLBACK_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
