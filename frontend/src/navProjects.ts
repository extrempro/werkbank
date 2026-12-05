import { useEffect, useState } from "react";
import { getJson } from "./api";
import type { NavProject } from "./navigation";

/** Ereignis nach Änderungen an Projekten (anlegen, umbenennen, Status, Mitglieder, löschen). */
export const PROJECTS_CHANGED = "werkbank:projekte-geaendert";

export function announceProjectsChanged(): void {
  window.dispatchEvent(new Event(PROJECTS_CHANGED));
}

/**
 * Projekte für das Menü: nur die, die die Person sieht (der Server filtert). Lädt neu, wenn
 * sich Projekte ändern. Ohne Recht auf IT-Projekte wird nichts abgefragt.
 */
export function useNavProjects(enabled: boolean): NavProject[] {
  const [projects, setProjects] = useState<NavProject[]>([]);
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let active = true;
    const load = () =>
      getJson<NavProject[]>("/api/projects").then(
        (rows) => {
          if (active) {
            setProjects(rows.map(({ id, name, status }) => ({ id, name, status })));
          }
        },
        () => undefined,
      );
    void load();
    window.addEventListener(PROJECTS_CHANGED, load);
    return () => {
      active = false;
      window.removeEventListener(PROJECTS_CHANGED, load);
    };
  }, [enabled]);
  return enabled ? projects : [];
}
