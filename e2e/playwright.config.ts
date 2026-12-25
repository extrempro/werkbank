import {
  defineConfig,
  devices,
  type ReporterDescription,
} from "@playwright/test";

const baseURL = process.env.BASE_URL ?? "http://localhost:8080";

// In der CI zusätzlich den Seitenzustand fehlgeschlagener Tests ins Log (reporters/fehlerkontext.ts)
const reporter: ReporterDescription[] = [["list"], ["html", { open: "never" }]];
if (process.env.CI) {
  reporter.push(["./reporters/fehlerkontext.ts"]);
}

// Geräteprofile nach docs/spec.md, Kapitel 13. Tablet und Handy laufen vorerst mit
// Chromium-Emulation (Bildschirm, Touch, User-Agent); echte WebKit-Tests folgen mit HTTPS.
export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  workers: 1,
  // Ein vergessenes test.only ließe in der CI fast alle Tests aus, ohne dass es auffällt.
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter,
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    {
      name: "tablet",
      use: { ...devices["iPad (gen 7)"], browserName: "chromium" },
    },
    {
      name: "handy",
      use: { ...devices["iPhone 13"], browserName: "chromium" },
    },
  ],
});
