export type Linkable = { id: string; link_group: string | null };

export type BracketPart = 'first' | 'middle' | 'last';

function membersOf(all: Linkable[], groups: Set<string>): string[] {
  return all
    .filter((t) => t.link_group && groups.has(t.link_group))
    .map((t) => t.id);
}

// Linking rows from different groups merges those groups whole, so a task
// never ends up split from partners the user linked earlier.
export function linkPlan(
  all: Linkable[],
  selected: string[],
  newId: string
): { ids: string[]; group: string } {
  const byId = new Map(all.map((t) => [t.id, t]));
  const groups = new Set<string>();
  for (const id of selected) {
    const g = byId.get(id)?.link_group;
    if (g) groups.add(g);
  }
  const group = groups.values().next().value ?? newId;
  const ids = new Set([...selected, ...membersOf(all, groups)]);
  return { ids: [...ids], group };
}

// A group left with one member is cleared too: a bracket of one means nothing.
export function unlinkPlan(all: Linkable[], selected: string[]): string[] {
  const chosen = new Set(selected);
  const ids = all.filter((t) => chosen.has(t.id) && t.link_group);
  const groups = new Set(ids.map((t) => t.link_group as string));
  const leftovers = new Map<string, string[]>();
  for (const t of all) {
    if (t.link_group && groups.has(t.link_group) && !chosen.has(t.id)) {
      leftovers.set(t.link_group, [...(leftovers.get(t.link_group) ?? []), t.id]);
    }
  }
  const lone = [...leftovers.values()].filter((m) => m.length === 1).flat();
  return [...ids.map((t) => t.id), ...lone];
}

export function groupAdjacent<T extends Linkable>(sorted: T[]): T[] {
  const byGroup = new Map<string, T[]>();
  for (const t of sorted) {
    if (t.link_group) {
      byGroup.set(t.link_group, [...(byGroup.get(t.link_group) ?? []), t]);
    }
  }
  const out: T[] = [];
  const placed = new Set<string>();
  for (const t of sorted) {
    if (!t.link_group) out.push(t);
    else if (!placed.has(t.link_group)) {
      placed.add(t.link_group);
      out.push(...(byGroup.get(t.link_group) ?? []));
    }
  }
  return out;
}

export function bracketPart(
  rows: Linkable[],
  index: number
): BracketPart | null {
  const g = rows[index]?.link_group;
  if (!g) return null;
  const prev = rows[index - 1]?.link_group === g;
  const next = rows[index + 1]?.link_group === g;
  if (prev && next) return 'middle';
  if (next) return 'first';
  if (prev) return 'last';
  return null;
}

export function hiddenPartners(
  all: Linkable[],
  visibleIds: Set<string>,
  task: Linkable
): number {
  if (!task.link_group) return 0;
  return all.filter(
    (t) => t.link_group === task.link_group && !visibleIds.has(t.id)
  ).length;
}
