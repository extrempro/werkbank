import { describe, expect, it } from "vitest";
import {
  canOpen,
  extraFor,
  limitOf,
  pagesOnlyIn,
  previewMenu,
  previewPages,
  reasonsFor,
  type Grant,
  type PreviewSubject,
} from "./permissionPreview";
import type { ProfileArea } from "./PermissionProfiles";

const area = (key: string, ...roles: string[][]): ProfileArea => ({
  key,
  name: key,
  hint: "",
  section: "",
  levels: [
    { label: "Kein Zugriff", roles: [] },
    ...roles.map((r) => ({ label: "Stufe", roles: r })),
  ],
});
const AREAS = [
  area("budget", ["Budget.Reader"], ["Budget.Reader", "Budget.Manager"]),
  area("tickets", ["Tickets.Nutzer"], ["Tickets.Nutzer", "Tickets.Verwaltung"]),
  area("netz", ["Netz.Reader"], ["Netz.Reader", "Netz.Editor"]),
];
const grant = (more: Partial<Grant> = {}): Grant => ({
  count: 0,
  areas_exist: true,
  areas: [],
  ...more,
});
const PROFILE: PreviewSubject = { kind: "profile", admin: false, grants: null };
const person = (grants: Record<string, Grant>): PreviewSubject => ({
  kind: "person",
  admin: false,
  grants,
});
const ids = (levels: Record<string, number>, subject = PROFILE) =>
  previewMenu(AREAS, levels, subject).map((entry) => entry.id);

describe("Vorschau: Menü", () => {
  it("zeigt nur Bereiche mit einer Stufe, ohne Rechte nur den Start", () => {
    expect(ids({})).toHaveLength(1);
    expect(ids({ budget: 1 })).toContain("budget");
    expect(ids({ budget: 1 })).not.toContain("tickets");
  });

  it("zeigt nie die Verwaltung, auch nicht für die Admin-Gruppe", () => {
    expect(ids({ budget: 1 }, { ...PROFILE, admin: true })).not.toContain("verwaltung");
  });

  it("zeigt Tickets im Profil, bei Personen nur mit einer Rolle in einem Bereich", () => {
    expect(ids({ tickets: 1 })).toContain("tickets");
    expect(ids({ tickets: 1 }, person({ tickets: grant() }))).not.toContain("tickets");
    const member = person({ tickets: grant({ count: 1, manages: true }) });
    expect(ids({ tickets: 1 }, member)).toContain("tickets");
    // Die Rolle im Bereich reicht nicht ohne Stufe
    expect(ids({}, member)).not.toContain("tickets");
  });

  it("nennt neue Seiten und das Recht, das eine Seite sichtbar macht", () => {
    const pages = (levels: Record<string, number>) =>
      previewPages(previewMenu(AREAS, levels, PROFILE));
    const added = pagesOnlyIn(pages({ budget: 1 }), pages({}));
    expect(added.length).toBeGreaterThan(0);
    expect(added.every((page) => page.area.id === "budget")).toBe(true);
    const reasons = reasonsFor(added[0]!.path, AREAS, { budget: 1, netz: 1 }, PROFILE);
    expect(reasons.map((entry) => entry.key)).toEqual(["budget"]);
  });
});

describe("Hinweis an der Stufe", () => {
  it("nennt die Grenze nur bei Stufen, die für einen Teil gelten", () => {
    expect(limitOf("netbird", 1)).toEqual({
      limit: "Sieht nur freigegebene Bereiche, sobald es Bereiche gibt",
      page: { path: "/monitoring/netbird/bereiche", label: "NetBird › Bereiche" },
    });
    // „Pflegen“ gilt ohne Bereiche für alles, „Lesen“ ändert dann gar nichts
    expect(limitOf("racks", 1)?.limit).toBe("Ändert nur in freigegebenen Bereichen");
    expect(limitOf("racks", 2)?.limit).toBe(
      "Ändert nur in freigegebenen Bereichen, sobald es Bereiche gibt",
    );
    // „Kein Zugriff“, „Verwalten“ und Bereiche ohne Unterteilung
    expect(limitOf("netbird", 0)).toBeNull();
    expect(limitOf("netbird", 2)).toBeNull();
    expect(limitOf("budget", 1)).toBeNull();
  });

  it("verlinkt nur Seiten, die das Menü der eigenen Rollen kennt", () => {
    const path = "/monitoring/netbird/bereiche";
    expect(canOpen(path, ["Werkbank.Admin"])).toBe(false);
    expect(canOpen(path, ["Werkbank.Admin", "NetBird.Reader", "NetBird.Admin"])).toBe(true);
    expect(canOpen("/bestand/netz/bereiche", ["Netz.Reader", "Netz.Admin"])).toBe(true);
  });
});

describe("Vorschau: Freigaben", () => {
  it("warnt, wenn die Freigabe fehlt, und nennt sonst die Bereiche", () => {
    const missing = extraFor("netz", { netz: 1 }, person({ netz: grant() }));
    expect(missing?.state).toBe("fehlt");
    const areas = [{ name: "Bereich A", right: "Pflegen", profile: null, others: false }];
    const given = extraFor("netz", { netz: 1 }, person({ netz: grant({ count: 1, areas }) }));
    expect(given).toMatchObject({ state: "da", count: 1, areas });
  });

  it("sagt, wenn die Gruppen aus Entra nicht abrufbar sind", () => {
    const subject = person({ tickets: grant({ groups_missing: true }) });
    expect(extraFor("tickets", { tickets: 1 }, subject)?.groupsMissing).toBe(true);
  });

  it("warnt nicht ohne Netz-Bereiche, ohne Stufe oder solange nichts geladen ist", () => {
    const none = person({ netz: grant({ areas_exist: false }) });
    expect(extraFor("netz", { netz: 2 }, none)).toBeNull();
    expect(extraFor("netz", {}, person({ netz: grant() }))).toBeNull();
    expect(extraFor("netz", { netz: 1 }, PROFILE)).toBeNull();
    expect(extraFor("budget", { budget: 1 }, person({}))).toBeNull();
  });
});
