/** Höhe der Werkzeugleiste, solange sie oben über dem Text stehen bleibt, sonst 0 (styles.css). */
export function stickyBarHeight(): number {
  const bar = document.querySelector<HTMLElement>(".doku-editing .doku-toolbar-wrap");
  return bar && getComputedStyle(bar).position === "sticky" ? bar.offsetHeight : 0;
}
