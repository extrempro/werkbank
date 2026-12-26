import { Component, type ReactNode } from "react";
import { withLeaveGuard } from "../router";
import { applyUpdate } from "../sw-register";

/** Meldungen von Chrome/Edge, Firefox, Safari und Vite, wenn eine nachgeladene Datei fehlt */
const LOAD_ERROR =
  /dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

export function isLoadError(error: unknown): boolean {
  return error instanceof Error && LOAD_ERROR.test(error.message);
}

interface Props {
  /** Ändert sich der Wert (Pfad der Seite), wird der Inhalt neu versucht. */
  resetKey: string;
  children: ReactNode;
}

/**
 * Teile der Werkbank laden erst beim Öffnen. Nach dem Ausrollen einer neuen Version gibt es ihre
 * alten Dateien nicht mehr; ohne diese Grenze würde die ganze Werkbank weiß. Von selbst lädt
 * nichts neu, das entscheidet die Person. Andere Fehler gehen unverändert weiter.
 */
export class LoadErrorBoundary extends Component<Props, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override componentDidUpdate(previous: Props) {
    if (this.state.error !== null && previous.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  override render() {
    const { error } = this.state;
    if (error === null) {
      return this.props.children;
    }
    if (!isLoadError(error)) {
      throw error;
    }
    return (
      <div className="page-message" role="alert">
        <h1>Diese Seite ließ sich nicht laden</h1>
        <p>
          Meist gibt es dann eine neue Version der Werkbank. Lade neu, danach geht es hier weiter.
        </p>
        <button
          type="button"
          className="button button-primary"
          onClick={() => withLeaveGuard(() => void applyUpdate())}
        >
          Neu laden
        </button>
      </div>
    );
  }
}
