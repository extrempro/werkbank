/** Von selbst vorgeschlagen: Dafür ist praktisch nie jemand eigens zuständig */
const PRESET: readonly string[] = ["blende", "kabelfuehrung", "fachboden"];
const ALLOWED: readonly string[] = [...PRESET, "patchfeld", "kassettenrahmen"];

/** Dieselbe Regel wie am Server (shared.py): nur passive, keine Steckdosenleisten */
export const canShare = (kind: string, passive: boolean) =>
  ALLOWED.includes(kind) || (kind === "sonstiges" && passive);

/** Was gilt: die Wahl der Person, sonst der Vorschlag nach der Art */
export const isShared = (
  { shared }: { shared?: boolean | undefined },
  kind: string,
  passive: boolean,
) => canShare(kind, passive) && (shared ?? PRESET.includes(kind));
