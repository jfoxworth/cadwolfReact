// Which systems and parts are ticked for a build run. The ticks are always ONE connected branch:
// ticking an item ticks everything beneath it, unticking an item unticks everything beneath it,
// and items outside the branch cannot be ticked until the selection is cleared. Browser-safe.

export interface SelectionNode {
  id: number;
  parentId: number | null;
}

function childrenOf(nodes: SelectionNode[]): Map<number, number[]> {
  const kids = new Map<number, number[]>();
  for (const n of nodes) {
    if (n.parentId === null) continue;
    kids.set(n.parentId, [...(kids.get(n.parentId) ?? []), n.id]);
  }
  return kids;
}

function beneath(id: number, kids: Map<number, number[]>): number[] {
  const out: number[] = [];
  const stack = [...(kids.get(id) ?? [])];
  while (stack.length) {
    const next = stack.pop()!;
    out.push(next);
    stack.push(...(kids.get(next) ?? []));
  }
  return out;
}

function ancestorsOf(id: number, parent: Map<number, number | null>): number[] {
  const out: number[] = [];
  for (let p = parent.get(id) ?? null; p !== null; p = parent.get(p) ?? null) out.push(p);
  return out;
}

/** The top of the ticked branch: the ticked item whose parent is not ticked. */
export function selectionHead(nodes: SelectionNode[], checked: number[]): number | null {
  const set = new Set(checked);
  const parent = new Map(nodes.map((n) => [n.id, n.parentId]));
  return checked.find((id) => !set.has(parent.get(id) ?? -1)) ?? null;
}

/** Items that cannot be ticked right now: with something ticked, only the item above the top of
 *  the branch (any ancestor of it) and the unticked children of a ticked system can be. */
export function disabledForSelection(nodes: SelectionNode[], checked: number[]): Set<number> {
  const out = new Set<number>();
  const head = selectionHead(nodes, checked);
  if (head === null) return out;
  const set = new Set(checked);
  const parent = new Map(nodes.map((n) => [n.id, n.parentId]));
  const above = new Set(ancestorsOf(head, parent));
  for (const n of nodes) {
    if (set.has(n.id) || above.has(n.id)) continue;
    if (n.parentId !== null && set.has(n.parentId)) continue;
    out.add(n.id);
  }
  return out;
}

/** The ticked ids after the user clicks the box of `id`. */
export function toggleSelection(nodes: SelectionNode[], checked: number[], id: number): number[] {
  const kids = childrenOf(nodes);
  const set = new Set(checked);
  if (set.has(id)) {
    for (const d of [id, ...beneath(id, kids)]) set.delete(d);
    return [...set];
  }
  if (disabledForSelection(nodes, checked).has(id)) return checked;
  for (const d of [id, ...beneath(id, kids)]) set.add(d);
  return [...set];
}
