import { describe, it, expect } from "vitest";
import { disabledForSelection, selectionHead, toggleSelection } from "../buildSelection";

// root(1) -> A(2) -> B(3) -> b1(5); A -> a1(4); root -> C(6) -> c1(7)
const nodes = [
  { id: 1, parentId: null }, { id: 2, parentId: 1 }, { id: 3, parentId: 2 }, { id: 4, parentId: 2 },
  { id: 5, parentId: 3 }, { id: 6, parentId: 1 }, { id: 7, parentId: 6 },
];
const sorted = (a: number[]) => [...a].sort((x, y) => x - y);

describe("build selection", () => {
  it("PT-40 ticking a system ticks everything beneath it", () => {
    expect(sorted(toggleSelection(nodes, [], 2))).toEqual([2, 3, 4, 5]);
    expect(selectionHead(nodes, toggleSelection(nodes, [], 2))).toBe(2);
  });

  it("PT-41 unticking an item unticks everything beneath it", () => {
    expect(sorted(toggleSelection(nodes, [2, 3, 4, 5], 3))).toEqual([2, 4]);
  });

  it("PT-42 with a branch ticked, items outside it cannot be ticked", () => {
    const checked = toggleSelection(nodes, [], 3);
    expect(sorted([...disabledForSelection(nodes, checked)])).toEqual([4, 6, 7]);
    expect(toggleSelection(nodes, checked, 7)).toEqual(checked);
  });

  it("PT-43 ticking the item above the top of the branch makes it the new top, with everything beneath ticked", () => {
    const checked = toggleSelection(nodes, [], 3);
    expect(sorted(toggleSelection(nodes, checked, 2))).toEqual([2, 3, 4, 5]);
    expect(sorted(toggleSelection(nodes, checked, 1))).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("PT-44 a child that was unticked can be ticked again while its parent is ticked, but not once the parent is not", () => {
    const checked = toggleSelection(nodes, [2, 3, 4, 5], 4);
    expect(sorted(toggleSelection(nodes, checked, 4))).toEqual([2, 3, 4, 5]);
    const noParent = toggleSelection(nodes, [2, 3, 4, 5], 3);
    expect(toggleSelection(nodes, noParent, 5)).toEqual(noParent);
  });

  it("PT-45 clearing the last tick frees every item", () => {
    expect(toggleSelection(nodes, [5], 5)).toEqual([]);
    expect(disabledForSelection(nodes, []).size).toBe(0);
  });
});
