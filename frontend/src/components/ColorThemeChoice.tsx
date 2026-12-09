import { useState } from "react";
import { errorText, putJson } from "../api";
import { useBranding } from "../branding";
import {
  COLOR_THEME_HINTS,
  COLOR_THEME_LABELS,
  COLOR_THEMES,
  effectiveColorTheme,
  personalColorTheme,
  setPersonalColorTheme,
  type ColorTheme,
} from "../colorTheme";
import { Feedback, type FeedbackMessage } from "./Feedback";
import { ChoiceCards } from "./Field";
import { InfoTip } from "./InfoTip";

/** Kleine Vorschau eines Themes in hell und dunkel (Farben aus farbthemes.css). */
function ThemePreview({ theme }: { theme: ColorTheme }) {
  return (
    <span className={`theme-preview theme-preview-${theme}`}>
      {(["hell", "dunkel"] as const).map((mode) => (
        <span key={mode} className={`theme-preview-pane theme-preview-${mode}`}>
          <span className="theme-preview-head" />
          <span className="theme-preview-line" />
          <span className="theme-preview-link" />
          <span className="theme-preview-actions">
            <span className="theme-preview-button" />
            <span className="theme-preview-dot" />
          </span>
        </span>
      ))}
    </span>
  );
}

/**
 * Auswahl des Farbthemes (Konto › Darstellung). Gilt für das Konto, also auf allen Geräten;
 * fehlt, wenn die Verwaltung die Wahl abgeschaltet hat.
 */
export function ColorThemeChoice() {
  const branding = useBranding();
  const fallback = effectiveColorTheme(null, branding);
  const [value, setValue] = useState<ColorTheme>(personalColorTheme() ?? fallback);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  if (branding.color_theme_choice === false) {
    return (
      <p className="small">
        Farben: {COLOR_THEME_LABELS[fallback]}. Die Verwaltung hat die Auswahl der Farben für alle
        festgelegt.
      </p>
    );
  }
  const pick = (theme: ColorTheme) => {
    const before = value;
    setValue(theme);
    // Der Standard wird nicht gespeichert: Ändert die Verwaltung ihn, gilt der neue.
    const stored = theme === fallback ? null : theme;
    setPersonalColorTheme(stored);
    putJson<{ color_theme: string | null }>("/api/me/color-theme", { color_theme: stored })
      .then(() =>
        setMessage({ kind: "status", text: `Farben: ${COLOR_THEME_LABELS[theme]}. Gespeichert.` }),
      )
      .catch((problem: unknown) => {
        setValue(before);
        setPersonalColorTheme(before === fallback ? null : before);
        setMessage({
          kind: "alert",
          text: errorText(problem, "Die Farben konnten nicht gespeichert werden."),
        });
      });
  };
  return (
    <>
      <ChoiceCards<ColorTheme>
        legend="Farben"
        value={value}
        onChange={pick}
        hint={
          <>
            Gilt für dein Konto auf allen Geräten. Standard ist „{COLOR_THEME_LABELS[fallback]}“.{" "}
            <InfoTip term="konto.farbthemes" />
          </>
        }
        options={COLOR_THEMES.map((theme) => ({
          value: theme,
          label:
            theme === fallback
              ? `${COLOR_THEME_LABELS[theme]} (Standard)`
              : COLOR_THEME_LABELS[theme],
          hint: COLOR_THEME_HINTS[theme],
          preview: <ThemePreview theme={theme} />,
        }))}
      />
      <Feedback message={message} onClose={() => setMessage(null)} />
    </>
  );
}
