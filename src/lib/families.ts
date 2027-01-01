import { issueRef } from '@/lib/github';
import { getStatusByKey, STATUS_GROUP_ORDER } from '@/lib/status';
import type { Task, UserStatus } from '@/types/database';

type FamilyTask = Pick<
  Task,
  | 'id'
  | 'issue_url'
  | 'repo_owner'
  | 'repo_name'
  | 'issue_number'
  | 'parent_issue'
  | 'archived'
>;

export interface Family<T> {
  root: T;
  subs: T[];
}

export interface FamilyView<T> extends Family<T> {
  /** The sub-issues a search or filter matched; null shows the family as usual. */
  matched: T[] | null;
}

export type FamilyRow<T> =
  | { kind: 'task'; task: T; family: FamilyView<T>; open: boolean }
  | { kind: 'sub'; task: T; root: T; last: boolean }
  | { kind: 'hold'; root: T; count: number; open: boolean; last: boolean };

const HOLD = 'hold';
const ATTENTION_STATUSES = ['changes_required', 'regression'];

export function groupFamilies<T extends FamilyTask>(tasks: T[]): Family<T>[] {
  const byRef = new Map<string, T>();
  for (const t of tasks) {
    const ref = issueRef(t);
    if (!byRef.has(ref)) byRef.set(ref, t);
  }
  const parentOf = (t: T): T | undefined => {
    const parent = t.parent_issue ? byRef.get(t.parent_issue) : undefined;
    return parent && parent.archived === t.archived ? parent : undefined;
  };
  const rootOf = (t: T): T => {
    const seen = new Set([t.id]);
    let current = t;
    for (;;) {
      const parent = parentOf(current);
      if (!parent) return current;
      if (seen.has(parent.id)) return t;
      seen.add(parent.id);
      current = parent;
    }
  };

  const families = new Map<string, Family<T>>();
  for (const t of tasks) {
    const root = rootOf(t);
    const family = families.get(root.id) ?? { root, subs: [] };
    if (root.id !== t.id) family.subs.push(t);
    families.set(root.id, family);
  }
  return [...families.values()];
}

/** One row per family: what the tabs and Active Issues count. */
export function topLevelTasks<T extends FamilyTask>(tasks: T[]): T[] {
  return groupFamilies(tasks).map((f) => f.root);
}

/** Drops sub-issues without money of their own, which the parent pays for. */
export function payableTasks<T extends FamilyTask & Pick<Task, 'amount'>>(
  tasks: T[]
): T[] {
  return groupFamilies(tasks).flatMap((f) => [
    f.root,
    ...f.subs.filter((t) => t.amount),
  ]);
}

function isDone(task: Pick<Task, 'status'>, statuses: UserStatus[]): boolean {
  const group = getStatusByKey(statuses, task.status)?.group_name;
  return (
    task.status === 'merged' || group === 'pending' || group === 'complete'
  );
}

// An all-caps label (HOLD) is the user's own emphasis, so it stays.
function inSentence(label: string): string {
  return label === label.toUpperCase() ? label : label.toLowerCase();
}

export function familySummary(
  subs: Pick<Task, 'status'>[],
  statuses: UserStatus[]
): { done: number; total: number; attention: string[]; rest: string[] } {
  const open = subs.filter((t) => !isDone(t, statuses));
  const attention: string[] = [];
  const rest: string[] = [];
  for (const key of new Set(open.map((t) => t.status))) {
    if (key === 'assigned') continue;
    const count = open.filter((t) => t.status === key).length;
    const label = inSentence(getStatusByKey(statuses, key)?.label ?? key);
    if (key === 'changes_required') {
      attention.push(`${count} ${count === 1 ? 'needs' : 'need'} changes`);
    } else if (ATTENTION_STATUSES.includes(key)) {
      attention.push(`${count} ${label}`);
    } else {
      rest.push(`${count} ${key === HOLD ? 'on ' : ''}${label}`);
    }
  }
  return {
    done: subs.length - open.length,
    total: subs.length,
    attention,
    rest,
  };
}

function orderSubs<T extends Pick<Task, 'status' | 'issue_number'>>(
  subs: T[],
  statuses: UserStatus[]
): T[] {
  const rank = (t: T): number => {
    if (ATTENTION_STATUSES.includes(t.status)) return -1;
    if (t.status === HOLD) return STATUS_GROUP_ORDER.length;
    const group = getStatusByKey(statuses, t.status)?.group_name ?? 'todo';
    return STATUS_GROUP_ORDER.length - 1 - STATUS_GROUP_ORDER.indexOf(group);
  };
  return [...subs].sort(
    (a, b) => rank(a) - rank(b) || (a.issue_number ?? 0) - (b.issue_number ?? 0)
  );
}

export function filterFamilies<T>(
  families: Family<T>[],
  matches: ((task: T) => boolean) | null
): FamilyView<T>[] {
  if (!matches) return families.map((f) => ({ ...f, matched: null }));
  return families.flatMap((f): FamilyView<T>[] => {
    const matched = f.subs.filter(matches);
    if (matched.length > 0) return [{ ...f, matched }];
    return matches(f.root) ? [{ ...f, matched: null }] : [];
  });
}

/** Rows that passed the filter, without a parent shown only for context. */
export function matchedTasks<T>(
  views: FamilyView<T>[],
  matches: ((task: T) => boolean) | null
): T[] {
  return views.flatMap((v) =>
    matches ? [v.root, ...v.subs].filter(matches) : [v.root, ...v.subs]
  );
}

export function familyRows<
  T extends Pick<Task, 'id' | 'status' | 'issue_number'>,
>(
  views: FamilyView<T>[],
  openIds: Set<string>,
  holdOpenIds: Set<string>,
  statuses: UserStatus[]
): FamilyRow<T>[] {
  return views.flatMap((family) => {
    const { root, subs, matched } = family;
    const open = subs.length > 0 && (matched !== null || openIds.has(root.id));
    const rows: FamilyRow<T>[] = [{ kind: 'task', task: root, family, open }];
    if (!open) return rows;

    const ordered = orderSubs(matched ?? subs, statuses);
    const held = ordered.filter((t) => t.status === HOLD);
    const fold =
      matched === null && held.length > 1 && held.length < ordered.length;
    const asSub = (task: T): FamilyRow<T> => ({
      kind: 'sub',
      task,
      root,
      last: false,
    });
    if (fold) {
      const holdOpen = holdOpenIds.has(root.id);
      rows.push(
        ...ordered.filter((t) => t.status !== HOLD).map(asSub),
        { kind: 'hold', root, count: held.length, open: holdOpen, last: false },
        ...(holdOpen ? held.map(asSub) : [])
      );
    } else {
      rows.push(...ordered.map(asSub));
    }
    const last = rows[rows.length - 1];
    if (last.kind !== 'task') last.last = true;
    return rows;
  });
}

export function withSubIssues<T extends FamilyTask>(
  tasks: T[],
  ids: string[]
): string[] {
  const chosen = new Set(ids);
  const subs = groupFamilies(tasks)
    .filter((f) => chosen.has(f.root.id))
    .flatMap((f) => f.subs.map((t) => t.id));
  return [...new Set([...ids, ...subs])];
}

/** Null when the chosen parent already sits under one of the other rows. */
export function nestPlan<T extends FamilyTask>(
  tasks: T[],
  selected: string[],
  parentId: string
): { ids: string[]; parent: string } | null {
  const family = groupFamilies(tasks).find((f) => f.root.id === parentId);
  if (!family) return null;
  return {
    ids: selected.filter((id) => id !== parentId),
    parent: issueRef(family.root),
  };
}
