/** Mitgeliefertes Beispiel „Ablage mit Schreibschutz“ (nicht änderbar, nur als Kopie speicherbar). */

import {
  DEFAULT_SETTINGS,
  RIGHT_SETS,
  SCHEMA_VERSION,
  type Ace,
  type LinuxNode,
  type PosixAcl,
  type Right,
  type Scenario,
  type ScenarioNode,
} from "./model";

export const EXAMPLE_ID = "beispiel-ablage";

const IT_ADMINS = "g-it-admins";
const DOMAIN_USERS = "g-domaenen-benutzer";
const READERS = "g-einkauf-lesen";
const EDITORS = "g-einkauf-bearbeiten";
const ROOT = "u-root";

function ace(
  id: string,
  type: Ace["type"],
  principal: string,
  rights: readonly Right[],
  flags: Partial<Pick<Ace, "oi" | "ci" | "io" | "np">> = {},
): Ace {
  return {
    id,
    type,
    principal,
    rights: [...rights],
    oi: false,
    ci: false,
    io: false,
    np: false,
    ...flags,
  };
}

const ALL = { oi: true, ci: true };

function acl(
  user: string,
  group: string,
  other: string,
  mask: string | null,
  readers: string | null,
): PosixAcl {
  return {
    user_obj: user,
    group_obj: group,
    other,
    mask,
    entries: readers
      ? [{ id: `${readers}-lesen`, tag: "group", principal: READERS, perm: readers }]
      : [],
  };
}

const PURCHASE_DEFAULT = acl("rwx", "rwx", "---", "rwx", "r-x");

function linux(group: string, access: PosixAcl, options: Partial<LinuxNode> = {}): LinuxNode {
  return { owner: ROOT, group, setgid: false, sticky: false, access, default: null, ...options };
}

function folder(
  id: string,
  parent: string | null,
  name: string,
  aces: Ace[],
  l: LinuxNode,
  extra: Partial<ScenarioNode> = {},
): ScenarioNode {
  return {
    id,
    parent,
    kind: "folder",
    name,
    owner: IT_ADMINS,
    inherit: true,
    aces,
    linux: l,
    ...extra,
  };
}

function file(id: string, parent: string, name: string, access: PosixAcl): ScenarioNode {
  return {
    id,
    parent,
    kind: "file",
    name,
    owner: IT_ADMINS,
    inherit: true,
    aces: [],
    linux: linux(EDITORS, access),
  };
}

const purchaseFolder = (access: PosixAcl = PURCHASE_DEFAULT) =>
  linux(EDITORS, access, {
    setgid: true,
    default: { ...PURCHASE_DEFAULT, entries: PURCHASE_DEFAULT.entries.map((e) => ({ ...e })) },
  });

const purchaseFile = (mask = "rw-") => acl("rw-", "rw-", "---", mask, "r-x");

/** Ein frisches Beispiel (jedes Mal ein neues Objekt). */
export function exampleScenario(): Scenario {
  return {
    schema: SCHEMA_VERSION,
    name: "Ablage mit Schreibschutz",
    platform: "windows",
    settings: { ...DEFAULT_SETTINGS },
    principals: [
      { id: IT_ADMINS, kind: "group", name: "IT-Admins", member_of: [], linux_name: "it-admins" },
      {
        id: DOMAIN_USERS,
        kind: "group",
        name: "Domänen-Benutzer",
        member_of: [],
        linux_name: "domaenen-benutzer",
      },
      {
        id: READERS,
        kind: "group",
        name: "Einkauf-Lesen",
        member_of: [],
        linux_name: "einkauf-lesen",
      },
      {
        id: EDITORS,
        kind: "group",
        name: "Einkauf-Bearbeiten",
        member_of: [],
        linux_name: "einkauf-bearbeiten",
      },
      {
        id: "u-ina",
        kind: "user",
        name: "Ina Beispiel",
        member_of: [EDITORS, DOMAIN_USERS],
        linux_name: "ina",
        primary_group: DOMAIN_USERS,
      },
      {
        id: "u-max",
        kind: "user",
        name: "Max Muster",
        member_of: [READERS, DOMAIN_USERS],
        linux_name: "max",
        primary_group: DOMAIN_USERS,
      },
      {
        id: "u-ben",
        kind: "user",
        name: "Ben Beispiel",
        member_of: [DOMAIN_USERS],
        linux_name: "ben",
        primary_group: DOMAIN_USERS,
      },
      { id: ROOT, kind: "user", name: "root", member_of: [], linux_name: "root", root: true },
    ],
    nodes: [
      folder(
        "n-ablage",
        null,
        "Ablage",
        [
          ace("a-ablage-admins", "allow", IT_ADMINS, RIGHT_SETS.full.rights, ALL),
          ace("a-ablage-durchsuchen", "allow", DOMAIN_USERS, ["traverse", "list"]),
        ],
        linux(IT_ADMINS, acl("rwx", "r-x", "r-x", null, null)),
        {
          share: [
            { id: "f-admins", type: "allow", principal: IT_ADMINS, level: "full" },
            { id: "f-benutzer", type: "allow", principal: DOMAIN_USERS, level: "change" },
          ],
        },
      ),
      folder(
        "n-einkauf",
        "n-ablage",
        "Einkauf",
        [
          ace("a-einkauf-schreibschutz", "deny", DOMAIN_USERS, RIGHT_SETS.write.rights, ALL),
          ace("a-einkauf-lesen", "allow", READERS, RIGHT_SETS.read_execute.rights, ALL),
          ace("a-einkauf-bearbeiten", "allow", EDITORS, RIGHT_SETS.modify.rights, {
            ...ALL,
            io: true,
          }),
        ],
        purchaseFolder(),
      ),
      folder(
        "n-angebote",
        "n-einkauf",
        "Angebote",
        [ace("a-angebote-bearbeiten", "allow", EDITORS, RIGHT_SETS.modify.rights, ALL)],
        purchaseFolder(),
      ),
      folder("n-archiv", "n-angebote", "Archiv", [], purchaseFolder()),
      file("n-archiv-datei", "n-archiv", "Angebot-alt.pdf", purchaseFile()),
      file("n-angebot-a", "n-angebote", "Angebot-A.pdf", purchaseFile()),
      file("n-angebot-b", "n-angebote", "Angebot-B.pdf", purchaseFile()),
      folder(
        "n-vertraege",
        "n-einkauf",
        "Verträge",
        [
          ace("a-vertraege-admins", "allow", IT_ADMINS, RIGHT_SETS.full.rights, ALL),
          ace("a-vertraege-bearbeiten", "allow", EDITORS, RIGHT_SETS.modify.rights, ALL),
        ],
        purchaseFolder(acl("rwx", "rwx", "---", "r-x", "r-x")),
        { inherit: false },
      ),
      file("n-rahmenvertrag", "n-vertraege", "Rahmenvertrag.pdf", purchaseFile("r--")),
      folder(
        "n-technik",
        "n-ablage",
        "Technik",
        [],
        linux(IT_ADMINS, acl("rwx", "rwx", "---", null, null), { setgid: true }),
      ),
    ],
    dsm_apps: [],
  };
}
