import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FortigateRuleEntriesPage } from "./FortigateRuleEntriesPage";
import { forbiddenPaths, FortigateRulebookPage, words } from "./FortigateRulebookPage";
import { FortigateRulesPage } from "./FortigateRulesPage";
import type { Rulebook, RulebookSettings, RuleEntry, RuleOverview } from "./rulesApi";

const entry = (values: Partial<RuleEntry> & { key: string; title: string }): RuleEntry => ({
  version: "v1",
  device: "fw-rand",
  template: "Rand",
  policy_id: 7,
  group: "30_VON-AUSSEN",
  status: "jetzt",
  why: "geaendert",
  issues: [
    { code: "name", title: "Namensschema", actual: "Webserver", target: "Nummer_Quelle-Ziel" },
  ],
  since: "2026-12-20T10:00:00Z",
  changed_at: "2026-12-20T10:00:00Z",
  owner: null,
  due_on: null,
  kept: null,
  suggestion: "",
  link: "/monitoring/fortigate/policies?geraet=fw-rand",
  history: [],
  ...values,
});

const overview: RuleOverview = {
  configured: true,
  separate_legacy: true,
  devices: [
    { name: "fw-rand", template: "Rand", policies: 8, fine: 5, data_at: "2026-12-20T10:00:00Z" },
    { name: "fw-innen", template: "Innen", policies: 4, fine: 4, data_at: null },
  ],
  without_template: ["fw-test"],
  rules: [
    { code: "name", title: "Namensschema", description: "So heißt eine Policy." },
    { code: "review", title: "Review", description: "Nicht in der Vergangenheit." },
  ],
  rows: [
    entry({
      key: "1:7",
      title: "Webserver",
      suggestion: 'config firewall policy\n  edit 7\n    set name "30_WAN-WEB_HTTPS"',
    }),
    entry({
      key: "1:9",
      title: "30_WAN-WEB02_HTTPS",
      policy_id: 9,
      why: "review",
      issues: [{ code: "review", title: "Review", actual: "fällig", target: "prüfen" }],
      since: "2026-12-01T10:00:00Z",
      owner: { oid: "oid-ina", name: "Ina Beispiel" },
      due_on: "2026-01-08",
    }),
    entry({ key: "1:12", title: "Alte Policy", policy_id: 12, status: "altbestand" }),
    entry({
      key: "1:15",
      title: "Gewollte Policy",
      policy_id: 15,
      status: "gelassen",
      kept: { reason: "CHG-0101", until: "2027-06-01", at: "2026-12-01T10:00:00Z", by: null },
    }),
  ],
  can_edit: true,
  me: "oid-ina",
};

const book: Rulebook = {
  format: "werkbank-fortigate-regelwerk",
  version: 1,
  disabled: [],
  separate_legacy: true,
  naming: {
    max_length: 35,
    sources: ["CLT"],
    suffixes: [],
    deny_suffix: "DENY",
    transit_suffix: "Transit",
    temporary_prefix: "TMP_",
  },
  prefixes: {
    host: "H_",
    network: "N_",
    range: "",
    fqdn: "",
    address_group: "G_",
    service: "S_",
    service_group: "SG_",
    builtin_services_allowed: true,
  },
  description: {
    required: ["Zweck"],
    review_field: "Review",
    expiry_field: "",
    permanent: "permanent",
    profile_reason_field: "UTM",
    transit_field: "",
  },
  templates: [
    {
      name: "Rand",
      groups: ["10_SPERREN", "90_ABSCHLUSS"].map((name) => ({
        name,
        kind: "verbot",
        any_allowed: true,
        loopback_allowed: false,
        nat_allowed: true,
        closing: name.startsWith("90"),
        profiles: [],
      })),
      forbidden: [{ source: "GAST", target: "SERVER" }],
    },
  ],
};
const settings: RulebookSettings = {
  book,
  version: "stand-1",
  saved: true,
  devices: [{ id: 1, name: "fw-rand", enabled: true, template: "Rand" }],
  rules: overview.rules,
  profiles: { ips: "IPS", ssl: "SSL-Prüfung" },
};

type Call = { method: string; url: string; body: unknown };
let calls: Call[] = [];

/** Antworten je „METHODE Pfad“; alles andere ist ein Fehler im Test. */
function serve(answers: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const path = url
        .replace("/api/monitoring/fortigate/rules", "R")
        .replace(/^\/api\/.*book/, "B");
      calls.push({ method, url: path, body: init?.body ? JSON.parse(String(init.body)) : null });
      const found = answers[`${method} ${path}`];
      if (found instanceof Response) {
        return Promise.resolve(found.clone());
      }
      return Promise.resolve(
        found === undefined
          ? new Response(null, { status: 500 })
          : new Response(JSON.stringify(found), { status: 200 }),
      );
    }),
  );
}
const sent = (method: string, url: string) =>
  calls.filter((call) => call.method === method && call.url === url).map((call) => call.body);

beforeEach(() => {
  calls = [];
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const list = {
  "GET R": overview,
  "GET R/people": [
    { oid: "oid-ina", name: "Ina Beispiel" },
    { oid: "oid-max", name: "Max Muster" },
  ],
};
const titles = () =>
  within(screen.getByRole("table"))
    .getAllByRole("rowheader")
    .map((cell) => within(cell).getByRole("button").textContent);

describe("Regelwerk: Übersicht", () => {
  it("zeigt Zahlen, Geräte und je Vorgabe einen Verweis in die Liste", async () => {
    serve({ "GET R": overview });
    render(<FortigateRulesPage admin={false} />);
    expect(await screen.findByText("9 von 12")).toBeTruthy();
    expect(screen.getByText("5 von 8 passen")).toBeTruthy();
    expect(screen.getByText(/keine Vorlage zugeordnet ist: fw-test/)).toBeTruthy();
    // Bewusst so gelassene zählen nicht mit, Altbestand schon
    const link = screen.getByRole("link", { name: "Namensschema, fw-rand: 2 offen" });
    expect(link.getAttribute("href")).toBe(
      "/monitoring/fortigate/regelwerk/punkte?stand=alle&geraet=fw-rand&vorgabe=name",
    );
    expect(screen.getAllByText("passt")).toHaveLength(2);
  });

  it("sagt ohne Vorgaben, wer sie pflegt", async () => {
    serve({ "GET R": { ...overview, configured: false, devices: [], rows: [] } });
    const { unmount } = render(<FortigateRulesPage admin={false} />);
    expect(await screen.findByText(/macht ein Admin/)).toBeTruthy();
    unmount();
    render(<FortigateRulesPage admin />);
    expect(await screen.findByRole("link", { name: "Vorgaben pflegen" })).toBeTruthy();
  });
});

describe("Regelwerk: Offene Punkte", () => {
  it("zeigt zuerst, was jetzt zu erledigen ist, neuestes oben", async () => {
    serve(list);
    render(<FortigateRuleEntriesPage admin={false} />);
    await screen.findByRole("table");
    expect(titles()).toEqual(["Webserver", "30_WAN-WEB02_HTTPS"]);
    expect(screen.getByText("08.01.2026").parentElement?.textContent).toBe("08.01.2026 überfällig");
    fireEvent.click(screen.getByRole("button", { name: /^Altbestand/ }));
    expect(titles()).toEqual(["Alte Policy"]);
    fireEvent.click(screen.getByRole("button", { name: /^Bewusst so gelassen/ }));
    expect(titles()).toEqual(["Gewollte Policy"]);
    expect(screen.getByText("01.06.2027")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("filtert über die Adresse nach Vorgabe und eigener Zuständigkeit", async () => {
    window.history.replaceState(null, "", "/?stand=alle&zustaendig=ich");
    serve(list);
    render(<FortigateRuleEntriesPage admin={false} />);
    await screen.findByRole("table");
    expect(titles()).toEqual(["30_WAN-WEB02_HTTPS"]);
    fireEvent.change(screen.getByLabelText("Zuständig"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Vorgabe"), { target: { value: "name" } });
    expect(titles()).toEqual(["Webserver", "Alte Policy"]);
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "alte" } });
    expect(titles()).toEqual(["Alte Policy"]);
  });

  it("öffnet das Fenster mit Ist, Soll und Vorschlag und speichert die Zuständigkeit", async () => {
    serve({ ...list, "PUT R/entries/1%3A7": { key: "1:7" } });
    render(<FortigateRuleEntriesPage admin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Webserver" }));
    const dialog = screen.getByRole("dialog", { name: "Offene Punkte: Webserver" });
    expect(within(dialog).getByText("Nummer_Quelle-Ziel")).toBeTruthy();
    expect(within(dialog).getByLabelText("Befehle für das Gerät").textContent).toContain("edit 7");
    fireEvent.click(within(dialog).getByRole("radio", { name: /Am Gerät beheben/ }));
    const save = within(dialog).getByRole("button", { name: "Speichern" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    // Die Personen lädt die Seite nach; vorher lässt sich niemand wählen
    await within(dialog).findByRole("option", { name: "Max Muster" });
    fireEvent.change(within(dialog).getByLabelText("Zuständig"), { target: { value: "oid-max" } });
    fireEvent.change(within(dialog).getByLabelText("Frist"), { target: { value: "2027-01-31" } });
    fireEvent.click(save);
    expect(await screen.findByText("Zuständigkeit und Frist sind gespeichert.")).toBeTruthy();
    expect(sent("PUT", "R/entries/1%3A7")).toEqual([
      { owner_oid: "oid-max", due_on: "2027-01-31" },
    ]);
  });

  it("lässt eine Policy bewusst so und springt zum nächsten Eintrag", async () => {
    serve({ ...list, "POST R/entries/1%3A7/keep": { key: "1:7" } });
    render(<FortigateRuleEntriesPage admin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Webserver" }));
    fireEvent.click(screen.getByRole("radio", { name: /Bewusst so lassen/ }));
    fireEvent.change(screen.getByLabelText(/^Grund/), { target: { value: "CHG-0102" } });
    fireEvent.click(screen.getByRole("radio", { name: /6 Monate/ }));
    fireEvent.click(screen.getByRole("button", { name: "So lassen" }));
    expect(
      await screen.findByRole("dialog", { name: "Offene Punkte: 30_WAN-WEB02_HTTPS" }),
    ).toBeTruthy();
    expect(sent("POST", "R/entries/1%3A7/keep")).toEqual([
      { reason: "CHG-0102", months: 6, version: "v1" },
    ]);
  });

  it("bietet ohne Recht zum Bearbeiten nur das Lesen an", async () => {
    serve({ "GET R": { ...overview, can_edit: false } });
    render(<FortigateRuleEntriesPage admin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Webserver" }));
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(sent("GET", "R/people")).toEqual([]);
  });

  it("ändert mehrere Einträge nach der Vorschau des Servers", async () => {
    const preview = {
      total: 2,
      affected: 2,
      groups: [{ kind: "aendern", count: 2, reason: "" }],
      samples: [],
    };
    serve({
      ...list,
      "POST R/bulk/preview": preview,
      "POST R/bulk/apply": { affected: 2, unchanged: 0, skipped: 0 },
    });
    render(<FortigateRuleEntriesPage admin={false} />);
    fireEvent.click(await screen.findByRole("button", { name: "Angezeigte wählen" }));
    fireEvent.click(screen.getByRole("button", { name: "Bearbeiten" }));
    const dialog = screen.getByRole("dialog", { name: "2 Policies bearbeiten" });
    fireEvent.change(within(dialog).getByLabelText(/Was möchtest du ändern/), {
      target: { value: "owner" },
    });
    fireEvent.change(within(dialog).getByLabelText(/^Zuständig/), { target: { value: "niemand" } });
    fireEvent.click(await within(dialog).findByRole("button", { name: "2 Policies ändern" }));
    expect(await screen.findByText("2 Policies geändert.")).toBeTruthy();
    const body = { field: "owner", value: "", months: 12 };
    expect(sent("POST", "R/bulk/apply")).toEqual([{ keys: ["1:7", "1:9"], ...body }]);
  });
});

describe("Verwaltung: FortiGate-Regelwerk", () => {
  const admin = { "GET B": settings, "POST B/preview": { book, policies: 8, open: 3 } };

  it("zerlegt Kürzel und verbotene Wege", () => {
    expect(words(" CLT, SRV\nCLT;DMZ ")).toEqual(["CLT", "SRV", "DMZ"]);
    expect(forbiddenPaths("A > B\n\nC>D")).toEqual([
      { source: "A", target: "B" },
      { source: "C", target: "D" },
    ]);
    expect(forbiddenPaths("A > ")).toBeNull();
    expect(forbiddenPaths("A > B > C")).toBeNull();
  });

  it("speichert erst nach der Vorschau mit der Zahl der offenen Punkte", async () => {
    serve({ ...admin, "PUT B": settings });
    render(<FortigateRulebookPage />);
    const save = await screen.findByRole("button", { name: "Vorgaben speichern" });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: /^Review/ }));
    fireEvent.change(screen.getByLabelText("Kürzel für die Quelle"), {
      target: { value: "CLT, SRV" },
    });
    fireEvent.click(save);
    expect(await screen.findByText(/3 von 8 Policies offene Punkte/)).toBeTruthy();
    expect(sent("PUT", "B")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    expect(await screen.findByText("Die Vorgaben sind gespeichert.")).toBeTruthy();
    const [body] = sent("PUT", "B") as { book: Rulebook; devices: Record<string, string> }[];
    expect(body).toMatchObject({ devices: { "1": "Rand" }, version: "stand-1" });
    expect(body?.book.disabled).toEqual(["review"]);
    expect(body?.book.naming.sources).toEqual(["CLT", "SRV"]);
  });

  it("liest eine Datei nur in den Entwurf ein", async () => {
    const other: Rulebook = {
      ...book,
      templates: [{ name: "Zentrale", groups: book.templates[0]?.groups ?? [], forbidden: [] }],
    };
    serve({ ...admin, "POST B/preview": { book: other, policies: 0, open: 0 } });
    render(<FortigateRulebookPage />);
    const input = await screen.findByLabelText(/Vorgaben einlesen/);
    fireEvent.change(input, { target: { files: [new File(["kein json"], "a.json")] } });
    expect(await screen.findByText("Die Datei ist kein gültiges JSON.")).toBeTruthy();
    fireEvent.change(input, { target: { files: [new File(["{}"], "a.txt")] } });
    expect(await screen.findByText(/mit der Endung .json/)).toBeTruthy();
    fireEvent.change(input, {
      target: { files: [new File([JSON.stringify(other)], "vorgaben.json")] },
    });
    expect(await screen.findByText(/1 Vorlage mit 2 Gruppen gelesen/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Vorlage „Zentrale“" })).toBeTruthy();
    // Die Vorlage „Rand“ gibt es nicht mehr: Das Gerät ist nicht mehr zugeordnet
    expect((screen.getByLabelText("fw-rand") as HTMLSelectElement).value).toBe("");
    expect(sent("PUT", "B")).toEqual([]);
  });

  it("nennt, was an einer Datei nicht passt", async () => {
    const detail = "Die Vorgaben sind nicht lesbar: „templates, 1, name“ passt nicht.";
    serve({
      ...admin,
      "POST B/preview": new Response(JSON.stringify({ detail }), { status: 422 }),
    });
    render(<FortigateRulebookPage />);
    fireEvent.change(await screen.findByLabelText(/Vorgaben einlesen/), {
      target: { files: [new File(['{"templates":[{}]}'], "vorgaben.json")] },
    });
    expect(await screen.findByText(detail)).toBeTruthy();
  });

  it("trägt Gruppen ein, prüft doppelte Namen und nimmt eine Umbenennung mit", async () => {
    serve({ ...admin, "PUT B": settings });
    render(<FortigateRulebookPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Gruppe eintragen" }));
    let dialog = screen.getByRole("dialog", { name: "Gruppe eintragen" });
    const name = within(dialog).getByLabelText(/^Name/);
    fireEvent.change(name, { target: { value: "10_sperren" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    expect(within(dialog).getByText("Diesen Namen gibt es schon.")).toBeTruthy();
    fireEvent.change(name, { target: { value: "50_INTERNET" } });
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "IPS" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    fireEvent.click(screen.getByRole("button", { name: "50_INTERNET nach oben" }));
    fireEvent.click(screen.getByRole("button", { name: "Vorlage „Rand“ bearbeiten" }));
    dialog = screen.getByRole("dialog", { name: "Vorlage bearbeiten" });
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: "Außen" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Übernehmen" }));
    fireEvent.click(screen.getByRole("button", { name: "Vorgaben speichern" }));
    await waitFor(() => expect(sent("POST", "B/preview")).toHaveLength(1));
    const [body] = sent("POST", "B/preview") as { book: Rulebook; devices: object }[];
    expect(body?.devices).toEqual({ "1": "Außen" });
    expect(body?.book.templates[0]?.groups.map((group) => group.name)).toEqual([
      "10_SPERREN",
      "50_INTERNET",
      "90_ABSCHLUSS",
    ]);
    expect(body?.book.templates[0]?.groups[1]?.profiles).toEqual(["ips"]);
  });
});
