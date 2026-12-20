import { readFileSync } from "node:fs";
import type { Reporter, TestCase, TestResult } from "@playwright/test/reporter";

const MAX_LINES = 150;

/**
 * Schreibt bei einem fehlgeschlagenen Test den Zustand der Seite (Playwrights „error-context“:
 * Barrierefreiheitsbaum der Seite) ins Log. Die Berichte der CI lassen sich nicht immer
 * herunterladen; so ist wenigstens im Log zu sehen, was auf der Seite stand.
 * Die Seite enthält nur erfundene Testdaten.
 */
export default class Fehlerkontext implements Reporter {
  onTestEnd(test: TestCase, result: TestResult) {
    if (result.status === "passed" || result.status === "skipped") {
      return;
    }
    const context = result.attachments.find(
      (attachment) => attachment.name === "error-context",
    );
    let text = "";
    try {
      text = context?.path
        ? readFileSync(context.path, "utf8")
        : (context?.body?.toString("utf8") ?? "");
    } catch {
      return;
    }
    if (!text) {
      return;
    }
    // Nur Fehler mit Verlauf und Seitenzustand, ohne die Hinweise davor und den Testcode danach
    const start = text.indexOf("# Error details");
    const end = text.indexOf("# Test source");
    const part = text.slice(Math.max(start, 0), end > start ? end : undefined);
    const lines = part.trimEnd().split("\n");
    const shown = lines.slice(0, MAX_LINES).join("\n");
    const more =
      lines.length > MAX_LINES
        ? `\n… ${lines.length - MAX_LINES} Zeilen mehr`
        : "";
    process.stdout.write(
      `\n--- Seite beim Fehler: ${test.titlePath().slice(1).join(" › ")} (Versuch ${result.retry + 1}) ---\n${shown}${more}\n--- Ende ---\n`,
    );
  }

  printsToStdio() {
    return false;
  }
}
