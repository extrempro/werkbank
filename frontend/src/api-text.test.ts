import { afterEach, describe, expect, it, vi } from "vitest";
import { jsonBody, postJson } from "./api";

afterEach(() => vi.unstubAllGlobals());

describe("Zeichen, die die Schreibrichtung ändern", () => {
  it("entfernt sie überall aus der Anfrage, der übrige Text bleibt", () => {
    const body = {
      name: "\u200eRechnung\u202e",
      list: ["a\u2066b\u2069", "Größe 👩\u200d💻"],
      code: "\\u202e",
    };
    expect(JSON.parse(jsonBody(body))).toEqual({
      name: "Rechnung",
      list: ["ab", "Größe 👩\u200d💻"],
      code: "\\u202e",
    });
    expect(jsonBody(undefined)).toBe("{}");
  });

  it("gilt beim Speichern", async () => {
    const send = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", send);
    await postJson("/api/x", { text: "a\u202eb" });
    expect(send).toHaveBeenCalledWith("/api/x", expect.objectContaining({ body: '{"text":"ab"}' }));
  });
});
