import { issueRef } from '@/lib/github';
import { isPrTask, paymentIssuePr } from '@/lib/prs';
import { taskRole, turnOf, type Turn } from '@/lib/role';
import {
  getStatusByKey,
  getStatusGroup,
  STATUS_GROUP_ORDER,
  type TaskTab,
} from '@/lib/status';
import type { Task, UserStatus } from '@/types/database';

type FamilyTask = Pick<
  Task,
  | 'id'
  | 'issue_url'
  | 'issue_title'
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
  rootMatched: boolean;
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
    return parent && parent.id !== t.id && parent.archived === t.archived
      ? parent
      : undefined;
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

type LinkedTask = Pick<Task, 'issue_url' | 'issue_title'>;

/** PRs the user put under a first PR. Each is its own work with its own pay. */
export function isPrGroup(family: Family<LinkedTask>): boolean {
  return isPrTask(family.root);
}

// A parent issue speaks for its sub-issues. The first PR of a group does not.
function speakers<T extends LinkedTask>({ root, subs }: Family<T>): T[] {
  return isPrGroup({ root, subs }) ? [root, ...subs] : [root];
}

/** A PR group stays in the tab of the PR that is furthest behind. */
export function familyTab<
  T extends LinkedTask & Pick<Task, 'status' | 'archived'>,
>(family: Family<T>, statuses: UserStatus[]): Exclude<TaskTab, 'all'> {
  if (family.root.archived) return 'archived';
  const groups = new Set(
    speakers(family).map((t) => getStatusGroup(statuses, t.status))
  );
  return STATUS_GROUP_ORDER.find((g) => groups.has(g)) ?? 'todo';
}

const TURN_ORDER: Turn[] = ['me', 'author', 'merge'];

/** Whose turn it is, and the rows it is about. */
export function familyTurn<T extends LinkedTask & Parameters<typeof turnOf>[0]>(
  family: Family<T>
): { turn: Turn; tasks: T[] } {
  const tasks = speakers(family);
  for (const turn of TURN_ORDER) {
    const waiting = tasks.filter((t) => turnOf(t) === turn);
    if (waiting.length > 0) return { turn, tasks: waiting };
  }
  return { turn: null, tasks: [] };
}

/** What a PR group pays in all, once a PR under the first has an amount. */
export function groupAmount<T extends LinkedTask & Pick<Task, 'amount'>>(
  family: Family<T>
): number | null {
  if (!isPrGroup(family) || !family.subs.some((t) => t.amount)) return null;
  return speakers(family).reduce((sum, t) => sum + (t.amount ?? 0), 0);
}

export function taskNoun(tasks: LinkedTask[]): string {
  const prs = tasks.filter(isPrTask).length;
  const noun = prs === tasks.length ? 'PR' : prs === 0 ? 'issue' : 'task';
  return tasks.length === 1 ? noun : `${noun}s`;
}

/** One row per family: what the tabs and Active Issues count. */
export function topLevelTasks<T extends FamilyTask>(tasks: T[]): T[] {
  return groupFamilies(tasks).map((f) => f.root);
}

/**
 * Drops sub-issues without money of their own, which the parent pays for.
 * In a PR group every PR is paid, so all of them stay.
 */
export function payableTasks<T extends FamilyTask & Pick<Task, 'amount'>>(
  tasks: T[]
): T[] {
  return groupFamilies(tasks).flatMap((f) => [
    f.root,
    ...f.subs.filter((t) => t.amount || isPrGroup(f)),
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

type ReviewTask = Pick<Task, 'status' | 'is_reviewer'>;

function needsReview(task: ReviewTask): boolean {
  return (
    taskRole(task) === 'reviewer' &&
    (task.status === 'assigned' || task.status === 'review_due')
  );
}

export function familySummary(
  family: Family<LinkedTask & ReviewTask>,
  statuses: UserStatus[]
): {
  done: number;
  total: number;
  /** PRs of a group that wait for the user's review. */
  toReview: number;
  attention: string[];
  rest: string[];
} {
  const ofPrs = isPrGroup(family);
  const tasks = ofPrs ? speakers(family) : family.subs;
  const unfinished = tasks.filter((t) => !isDone(t, statuses));
  const review = ofPrs ? unfinished.filter(needsReview) : [];
  const open = unfinished.filter((t) => !review.includes(t));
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
    done: tasks.length - unfinished.length,
    total: tasks.length,
    toReview: review.length,
    attention,
    rest,
  };
}

// Sub-issues read as progress on the parent, done ones first. In a PR group
// the next PR to review comes first instead.
function orderSubs<T extends ReviewTask & Pick<Task, 'issue_number'>>(
  subs: T[],
  ofPrs: boolean,
  statuses: UserStatus[]
): T[] {
  const rank = (t: T): number => {
    if (ATTENTION_STATUSES.includes(t.status)) return -2;
    if (ofPrs && needsReview(t)) return -1;
    if (t.status === HOLD) return STATUS_GROUP_ORDER.length;
    if (ofPrs && isDone(t, statuses)) return STATUS_GROUP_ORDER.length - 1;
    const progress = STATUS_GROUP_ORDER.indexOf(
      getStatusGroup(statuses, t.status)
    );
    return ofPrs ? progress : STATUS_GROUP_ORDER.length - 1 - progress;
  };
  return [...subs].sort(
    (a, b) => rank(a) - rank(b) || (a.issue_number ?? 0) - (b.issue_number ?? 0)
  );
}

export function filterFamilies<T>(
  families: Family<T>[],
  matches: ((task: T) => boolean) | null
): FamilyView<T>[] {
  if (!matches) {
    return families.map((f) => ({ ...f, matched: null, rootMatched: false }));
  }
  return families.flatMap((f): FamilyView<T>[] => {
    const matched = f.subs.filter(matches);
    const rootMatched = matches(f.root);
    if (matched.length > 0) return [{ ...f, matched, rootMatched }];
    return rootMatched ? [{ ...f, matched: null, rootMatched }] : [];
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
  T extends LinkedTask & ReviewTask & Pick<Task, 'id' | 'issue_number'>,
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

    const ordered = orderSubs(matched ?? subs, isPrGroup(family), statuses);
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

const FILLER_WORDS = new Set(
  'an and for from in of on or the to when with'.split(' ')
);

// Tags like [$175] and [HOLD ...] say nothing about what the work is.
function titleWords(title: string | null): string[] {
  if (!title || paymentIssuePr(title) !== null) return [];
  const words = title
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .match(/[a-z]{2,}/g);
  return [...new Set(words)].filter((w) => !FILLER_WORDS.has(w));
}

function similarTitles(a: string | null, b: string | null): boolean {
  const x = titleWords(a);
  const y = new Set(titleWords(b));
  const shared = x.filter((w) => y.has(w)).length;
  return shared >= 3 && shared / Math.min(x.length, y.size) >= 0.6;
}

/** Rows that can go under `root`: not nested yet and under the same role. */
export function addCandidates<
  T extends FamilyTask & Pick<Task, 'is_reviewer' | 'status_group'>,
>(tasks: T[], root: T): { similar: T[]; others: T[] } {
  const free = topLevelTasks(tasks).filter(
    (t) => t.id !== root.id && !t.archived && taskRole(t) === taskRole(root)
  );
  const similar = free.filter((t) =>
    similarTitles(root.issue_title, t.issue_title)
  );
  return {
    similar,
    others: free.filter(
      (t) => !similar.includes(t) && t.status_group !== 'complete'
    ),
  };
}
