import { getSchema } from "@tiptap/core";
import { expect, it } from "vitest";
import { extensions } from "./DokuEditor";

/**
 * Der Server kennt die Eigenschaften jedes Bausteins (backend/werkbank/modules/doku/content.py:
 * `_NODES`, `_MARKS`, `_EDITOR_ONLY`). Was im gemeinsamen Dokument der Live-Bearbeitung sonst
 * auftaucht, gilt als veränderter Client: Der Raum lädt neu und der Stand wird bereinigt.
 * Kommt hier eine Eigenschaft dazu, muss sie deshalb auch dort eingetragen werden.
 */
it("Schema des Editors: Eigenschaften wie auf dem Server bekannt", () => {
  const schema = getSchema(extensions("x"));
  const attrs = (types: Record<string, { spec: { attrs?: object | null } }>) =>
    Object.fromEntries(
      Object.entries(types)
        .map(([name, type]) => [name, Object.keys(type.spec.attrs ?? {}).sort()] as const)
        .filter(([, keys]) => keys.length > 0)
        .sort(([a], [b]) => a.localeCompare(b)),
    );
  expect(attrs(schema.nodes)).toEqual({
    bitwarden: ["items"],
    callout: ["kind"],
    codeBlock: ["language"],
    date: ["day"],
    heading: ["level"],
    image: ["alt", "caption", "height", "id", "percent", "width"],
    liveBlock: [
      "area",
      "device",
      "floor",
      "hwkind",
      "kind",
      "months",
      "project",
      "purpose",
      "q",
      "rack",
      "room",
      "rtype",
      "side",
      "software",
      "status",
      "subject",
      "subnet",
      "zone",
    ],
    orderedList: ["start", "type"],
    tableCell: ["align", "colspan", "colwidth", "rowspan"],
    tableHeader: ["align", "colspan", "colwidth", "rowspan"],
    taskItem: ["checked"],
    toc: ["levels", "numbered"],
    werkbankRef: ["id", "kind"],
  });
  expect(attrs(schema.marks)).toEqual({ link: ["class", "href", "rel", "target", "title"] });
});
