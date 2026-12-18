type HierarchyItem = { id: string; parentId: string | null };

export function taskHierarchy<T extends HierarchyItem>(items: T[], collapsed: ReadonlySet<string> = new Set()) {
  const ids = new Set(items.map(item => item.id));
  const children = new Map<string | null, T[]>();
  for (const item of items) {
    const parent = item.parentId && ids.has(item.parentId) ? item.parentId : null;
    const siblings = children.get(parent) ?? [];
    siblings.push(item);
    children.set(parent, siblings);
  }

  const rows: { item: T; depth: number; childCount: number }[] = [];
  const stack = (children.get(null) ?? []).slice().reverse().map(item => ({ item, depth: 0 }));
  while (stack.length) {
    const { item, depth } = stack.pop()!;
    const descendants = children.get(item.id) ?? [];
    rows.push({ item, depth, childCount: descendants.length });
    if (collapsed.has(item.id)) continue;
    for (const child of descendants.slice().reverse()) stack.push({ item: child, depth: depth + 1 });
  }
  return rows;
}
