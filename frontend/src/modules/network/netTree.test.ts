import { expect, it } from "vitest";
import { arrange } from "./netTree";

interface Node {
  name: string;
  id: number | null;
  within: number[];
}

const rows: Node[] = [
  { name: "z ohne", id: null, within: [] },
  { name: "b Netz", id: null, within: [1, 2] },
  { name: "a Netz", id: null, within: [1, 2] },
  { name: "Etage", id: 2, within: [1] },
  { name: "Gebäude", id: 1, within: [] },
  { name: "c Netz", id: null, within: [1] },
];

function tree(isOpen: (id: number) => boolean, down = false): string[] {
  const sign = down ? -1 : 1;
  return arrange(rows, {
    parentId: (row) => row.id,
    within: (row) => row.within,
    compare: (left, right) => sign * left.name.localeCompare(right.name, "de"),
    isOpen,
  }).map(({ row, depth }) => `${depth} ${row.name}`);
}

it("ordnet Netze unter ihre übergeordneten, je Stufe sortiert", () => {
  expect(tree(() => true)).toEqual([
    "0 Gebäude",
    "1 c Netz",
    "1 Etage",
    "2 a Netz",
    "2 b Netz",
    "0 z ohne",
  ]);
  expect(tree(() => true, true)).toEqual([
    "0 z ohne",
    "0 Gebäude",
    "1 Etage",
    "2 b Netz",
    "2 a Netz",
    "1 c Netz",
  ]);
});

it("blendet aus, was in einem zugeklappten Netz liegt", () => {
  expect(tree((id) => id !== 2)).toEqual(["0 Gebäude", "1 c Netz", "1 Etage", "0 z ohne"]);
  expect(tree(() => false)).toEqual(["0 Gebäude", "0 z ohne"]);
});
