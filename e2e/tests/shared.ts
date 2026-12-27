import { createServer, type Server } from "node:net";
import { test as base } from "@playwright/test";
import { usePersonScope } from "./helpers";

/**
 * Zustand, den es in der Werkbank nur einmal gibt und den Tests umstellen. Solche Tests laufen
 * auch bei mehreren Workern nacheinander: `test` aus dieser Datei einbinden und oben in der
 * Testdatei `test.use({ shared: "netbird" })` setzen.
 *
 * Die Sperre ist ein belegter lokaler Port. Endet ein Worker unerwartet, gibt ihn das
 * Betriebssystem frei; es bleibt nie eine alte Sperre liegen.
 */
// Unterhalb der Ports, die Betriebssysteme für ausgehende Verbindungen vergeben
const LOCK_PORTS = {
  // Rahmen je Geschäftsjahr
  "budget-rahmen": 27811,
  // Erfundene FortiGate-Daten (test/sample)
  fortigate: 27812,
  // Erfundene NetBird-Daten (test/sample) und NetBird-Bereiche
  netbird: 27813,
  // Zabbix-Bereiche: Sobald es einen gibt, sehen Personen ohne Freigabe nichts mehr
  zabbix: 27814,
  // Schema der internen Rechnungsnummer
  "budget-rechnungen": 27815,
  // Bereiche in Netz und Racks: Sobald es einen gibt, ist er Pflicht
  "netz-bereiche": 27816,
} as const;

type Shared = keyof typeof LOCK_PORTS;

const LOCK_TIMEOUT = 15 * 60_000;

function listen(port: number): Promise<Server | null> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "EADDRINUSE") {
        resolve(null);
      } else {
        reject(error);
      }
    });
    server.listen({ port, host: "127.0.0.1", exclusive: true }, () =>
      resolve(server),
    );
  });
}

async function lock(shared: Shared): Promise<Server> {
  for (;;) {
    const server = await listen(LOCK_PORTS[shared]);
    if (server) {
      return server;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

export const test = base.extend<{ shared: Shared | null; sharedLock: void }>({
  shared: [null, { option: true }],
  // Eigene Zeitgrenze: Das Warten zählt nicht zur Zeit des Tests.
  sharedLock: [
    async ({ shared }, use) => {
      if (!shared) {
        await use();
        return;
      }
      const server = await lock(shared);
      usePersonScope(shared);
      try {
        await use();
      } finally {
        usePersonScope(null);
        await new Promise((resolve) => server.close(resolve));
      }
    },
    { auto: true, timeout: LOCK_TIMEOUT },
  ],
});
