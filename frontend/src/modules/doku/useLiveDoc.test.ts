import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AUTH_EVENT } from "../../api";
import { useLiveDoc } from "./useLiveDoc";

type Listener = (event: { code: number }) => void;
const fake = vi.hoisted(() => ({ close: null as Listener | null, disconnect: vi.fn() }));

vi.mock("y-websocket", () => ({
  WebsocketProvider: class {
    awareness = { on: vi.fn(), off: vi.fn(), getStates: () => new Map() };
    disconnect = fake.disconnect;
    destroy = vi.fn();
    off = vi.fn();
    on(name: string, listener: Listener) {
      if (name === "connection-close") {
        fake.close = listener;
      }
    }
  },
}));

const problems: unknown[] = [];
const collect = (event: Event) => problems.push((event as CustomEvent).detail);

beforeEach(() => {
  problems.length = 0;
  fake.disconnect.mockClear();
  window.addEventListener(AUTH_EVENT, collect);
});
afterEach(() => window.removeEventListener(AUTH_EVENT, collect));

test.each([
  [4401, ["abgemeldet"], 0],
  [4403, [], 0],
  [4001, [], 1],
])("Trennen mit %i", async (code, expected, reloads) => {
  const onReload = vi.fn();
  const { result } = renderHook(() => useLiveDoc("seite", 0, onReload));
  await waitFor(() => expect(result.current.live).not.toBeNull());
  act(() => fake.close?.({ code }));
  // Nie von selbst neu verbinden; bei 4401 erscheint die Anmeldeseite
  expect(fake.disconnect).toHaveBeenCalledOnce();
  expect(problems).toEqual(expected);
  expect(onReload).toHaveBeenCalledTimes(reloads);
});
