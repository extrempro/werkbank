import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { initBranding } from "./branding";
import { watchColorTheme } from "./colorTheme";
import { watchBrowserErrors } from "./feedback";
import { applyMenuSize, applyMenuSpacing, watchMenuSize } from "./menuSize";
import { registerServiceWorker } from "./sw-register";
import { applyWidth, watchWidth } from "./layoutWidth";
import { applyTheme, watchTheme } from "./theme";
import "./styles.css";
import "./farbthemes.css";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
watchBrowserErrors();
registerServiceWorker();
applyTheme();
watchTheme();
applyMenuSize();
applyMenuSpacing();
watchMenuSize();
applyWidth();
watchWidth();
initBranding();
watchColorTheme();
