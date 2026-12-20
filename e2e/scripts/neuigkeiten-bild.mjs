// Bild für die Neuigkeiten aus der Testumgebung (nur erfundene Daten, nie aus einer echten
// Instanz): meldet sich mit Testrollen an, öffnet eine Seite und nimmt den oberen Teil des
// Inhalts auf (2-fach, hell). Danach als WebP nach frontend/src/assets/neuigkeiten
// (höchstens 150 KB), z. B. mit `python3 -c "from PIL import Image; …"` oder cwebp.
//
// node scripts/neuigkeiten-bild.mjs --base http://localhost:8000 --path /tickets/einstellungen \
//   --roles Tickets.Verwaltung --out /tmp/nachher.png [--height 300] [--width 760] [--viewport 1100]

import { chromium } from "@playwright/test";

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(" ")
    .split("--")
    .filter(Boolean)
    .map((part) => {
      const [key, ...rest] = part.trim().split(" ");
      return [key, rest.join(" ")];
    }),
);
for (const key of ["base", "path", "out"]) {
  if (!args[key]) {
    console.error(`--${key} fehlt`);
    process.exit(2);
  }
}
const base = args.base.replace(/\/$/, "");
const roles = (args.roles ?? "").split(",").filter(Boolean);
const browser = await chromium.launch();
const context = await browser.newContext({
  // Breiter (z. B. 1440), wenn eine Tabelle sonst als Karten erscheint
  viewport: { width: Number(args.viewport ?? 1100), height: 800 },
  deviceScaleFactor: 2,
  colorScheme: "light",
  reducedMotion: "reduce",
});
await context.request.post(`${base}/auth/test-login`, {
  data: { oid: "ina-beispiel", name: "Ina Beispiel", roles },
  headers: { Origin: base },
  maxRedirects: 0,
});
const page = await context.newPage();
await page.goto(base + args.path);
await page.locator("#inhalt h1").first().waitFor();
await page.waitForTimeout(500);
const box = await page.locator("#inhalt").boundingBox();
await page.screenshot({
  path: args.out,
  clip: {
    x: box.x,
    y: box.y,
    width: Math.min(box.width, Number(args.width ?? 760)),
    height: Number(args.height ?? 300),
  },
});
await browser.close();
console.log(`gespeichert: ${args.out}`);
