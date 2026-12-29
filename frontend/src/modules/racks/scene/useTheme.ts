import { useEffect, useState } from "react";
import type { Theme } from "./build";

const themeNow = (): Theme =>
  document.documentElement.dataset.theme === "dunkel" ? "dunkel" : "hell";

/** Hell oder dunkel, auch wenn man es bei offener Ansicht umstellt */
export function useTheme(): Theme {
  const [theme, setTheme] = useState(themeNow);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(themeNow()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);
  return theme;
}
