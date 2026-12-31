import { createContext, useContext } from "react";
import type { NavItem } from "../navigation";
import { Link } from "./Link";

export interface PageTab {
  path: string;
  label: string;
  /** Offene Aufgaben auf der Seite; 0 zeigt keine Zahl. */
  count: number;
}

/** Reiter der gerade offenen Seite; das Layout füllt sie aus der Navigation. */
export const PageTabsContext = createContext<{ path: string; tabs: readonly PageTab[] }>({
  path: "",
  tabs: [],
});

/** Reiter zu einem Pfad: der Menüpunkt mit `tab`, zu dem er gehört, und dessen Seiten. */
export function pageTabs(
  items: readonly NavItem[],
  path: string,
  countFor: (path: string) => number,
): PageTab[] {
  const owner = items.find(
    (item) =>
      item.tab !== undefined &&
      (item.path === path || item.pages?.some((page) => page.path === path)),
  );
  if (!owner?.tab) {
    return [];
  }
  return [
    { path: owner.path, label: owner.tab, count: countFor(owner.path) },
    ...(owner.pages ?? [])
      .map((page) => ({ page, count: countFor(page.path) }))
      .filter(({ page, count }) => !page.whenOpen || count > 0 || page.path === path)
      .map(({ page, count }) => ({ path: page.path, label: page.tabLabel ?? page.label, count })),
  ];
}

/**
 * Reiter zwischen zusammengehörenden Seiten (design.md): Links mit eigener Adresse, deshalb
 * eine Navigation und kein `tablist`. Bei nur einer Seite steht hier nichts.
 */
export function PageTabs({
  label,
  counts = {},
}: {
  label: string;
  /** Offenes je Pfad, wo die Seite es selbst kennt (statt der Zahl aus den Aufgaben) */
  counts?: Readonly<Record<string, number>>;
}) {
  const { path, tabs } = useContext(PageTabsContext);
  if (tabs.length < 2) {
    return null;
  }
  return (
    <nav className="page-tabs no-print" aria-label={label}>
      <ul>
        {tabs.map((tab) => {
          const count = counts[tab.path] ?? tab.count;
          return (
            <li key={tab.path}>
              <Link
                to={tab.path}
                className="page-tab"
                aria-current={tab.path === path ? "page" : undefined}
              >
                {tab.label}
                {count > 0 && (
                  <>
                    {" "}
                    <span className="nav-count">
                      {count} <span className="visually-hidden">offen</span>
                    </span>
                  </>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
