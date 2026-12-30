import type { Task, TaskStatusGroup, UserStatus } from '@/types/database';
import { parseIssueUrl } from '@/lib/github';

export interface StatusColorConfig {
  dot: string;
  badge: string;
  rowBg: string;
}

export const STATUS_COLORS: Record<string, StatusColorConfig> = {
  gray: {
    dot: 'bg-gray-500',
    badge: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300',
    rowBg: 'bg-gray-500/8 dark:bg-gray-500/10',
  },
  yellow: {
    dot: 'bg-yellow-500',
    badge:
      'bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-300',
    rowBg: 'bg-yellow-500/8 dark:bg-yellow-500/10',
  },
  green: {
    dot: 'bg-green-500',
    badge: 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300',
    rowBg: 'bg-green-500/8 dark:bg-green-500/10',
  },
  red: {
    dot: 'bg-red-500',
    badge: 'bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-300',
    rowBg: 'bg-red-500/8 dark:bg-red-500/10',
  },
  blue: {
    dot: 'bg-blue-500',
    badge: 'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300',
    rowBg: 'bg-blue-500/8 dark:bg-blue-500/10',
  },
  purple: {
    dot: 'bg-purple-500',
    badge:
      'bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300',
    rowBg: 'bg-purple-500/8 dark:bg-purple-500/10',
  },
  pink: {
    dot: 'bg-pink-500',
    badge: 'bg-pink-100 text-pink-700 dark:bg-pink-900 dark:text-pink-300',
    rowBg: 'bg-pink-500/8 dark:bg-pink-500/10',
  },
  orange: {
    dot: 'bg-orange-500',
    badge:
      'bg-orange-100 text-orange-700 dark:bg-orange-900 dark:text-orange-300',
    rowBg: 'bg-orange-500/8 dark:bg-orange-500/10',
  },
  amber: {
    dot: 'bg-amber-500',
    badge: 'bg-amber-100 text-amber-700 dark:bg-amber-900 dark:text-amber-300',
    rowBg: 'bg-amber-500/8 dark:bg-amber-500/10',
  },
  lime: {
    dot: 'bg-lime-500',
    badge: 'bg-lime-100 text-lime-700 dark:bg-lime-900 dark:text-lime-300',
    rowBg: 'bg-lime-500/8 dark:bg-lime-500/10',
  },
  emerald: {
    dot: 'bg-emerald-500',
    badge:
      'bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300',
    rowBg: 'bg-emerald-500/8 dark:bg-emerald-500/10',
  },
  teal: {
    dot: 'bg-teal-500',
    badge: 'bg-teal-100 text-teal-700 dark:bg-teal-900 dark:text-teal-300',
    rowBg: 'bg-teal-500/8 dark:bg-teal-500/10',
  },
  cyan: {
    dot: 'bg-cyan-500',
    badge: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900 dark:text-cyan-300',
    rowBg: 'bg-cyan-500/8 dark:bg-cyan-500/10',
  },
  indigo: {
    dot: 'bg-indigo-500',
    badge:
      'bg-indigo-100 text-indigo-700 dark:bg-indigo-900 dark:text-indigo-300',
    rowBg: 'bg-indigo-500/8 dark:bg-indigo-500/10',
  },
  fuchsia: {
    dot: 'bg-fuchsia-500',
    badge:
      'bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-900 dark:text-fuchsia-300',
    rowBg: 'bg-fuchsia-500/8 dark:bg-fuchsia-500/10',
  },
  rose: {
    dot: 'bg-rose-500',
    badge: 'bg-rose-100 text-rose-700 dark:bg-rose-900 dark:text-rose-300',
    rowBg: 'bg-rose-500/8 dark:bg-rose-500/10',
  },
};

export const COLOR_NAMES = Object.keys(STATUS_COLORS);

export const STATUS_GROUP_LABELS: Record<TaskStatusGroup, string> = {
  todo: 'To-do',
  in_progress: 'In Progress',
  pending: 'Pending',
  complete: 'Complete',
};

export const STATUS_GROUP_ORDER: TaskStatusGroup[] = [
  'todo',
  'in_progress',
  'pending',
  'complete',
];

export function getStatusColor(colorName: string): StatusColorConfig {
  return STATUS_COLORS[colorName] ?? STATUS_COLORS.gray;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_STALE_DAYS = 3;

/**
 * Statuses where sitting still is expected for longer than the default, so
 * highlighting at 3 days would just be noise. Payouts routinely take about a
 * week, so awaiting_payment only counts as stale after 7.
 */
const STALE_DAYS_BY_STATUS: Record<string, number> = {
  awaiting_payment: 7,
};

/** Days a status may sit unchanged before its row gets highlighted. */
export function getStaleDays(statusKey: string): number {
  return STALE_DAYS_BY_STATUS[statusKey] ?? DEFAULT_STALE_DAYS;
}

/** Ms past (positive) or until (negative) the status's stale window. */
export function getStaleOverdueMs(
  statusKey: string,
  statusChangedAt: string | null | undefined
): number | null {
  if (!statusChangedAt) return null;
  const elapsed = Date.now() - new Date(statusChangedAt).getTime();
  return elapsed - getStaleDays(statusKey) * DAY_MS;
}

/** Returns a row background class if status hasn't changed for its stale window */
export function getStaleRowBg(
  statuses: UserStatus[],
  statusKey: string,
  statusChangedAt: string | null | undefined
): string {
  const overdue = getStaleOverdueMs(statusKey, statusChangedAt);
  if (overdue == null || overdue < 0) return '';
  const status = getStatusByKey(statuses, statusKey);
  // Sitting still is normal once pending or done; only a missed payment date
  // flags pending rows.
  if (
    !status ||
    status.group_name === 'pending' ||
    status.group_name === 'complete'
  )
    return '';
  return getStatusColor(status.color).rowBg;
}

/** True when an unpaid task's payment date (a local YYYY-MM-DD) is before today. */
export function isPaymentOverdue(
  paymentDate: string | null | undefined,
  statusGroup: TaskStatusGroup,
  now: Date = new Date()
): boolean {
  if (!paymentDate || statusGroup === 'complete') return false;
  const today = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
  return paymentDate.slice(0, 10) < today;
}

/**
 * Sort score mirroring the row highlights: positive when highlighted, larger
 * when more overdue. Done tasks and pending tasks with no date never rank.
 */
export function getAttentionScore(
  task: {
    status: string;
    status_changed_at: string | null | undefined;
    payment_date: string | null | undefined;
  },
  statusGroup: TaskStatusGroup,
  now: Date = new Date()
): number {
  if (statusGroup === 'complete') return -Infinity;
  // A date stays on time through the whole due day, as in isPaymentOverdue.
  const paymentOverdue = task.payment_date
    ? now.getTime() -
      new Date(`${task.payment_date.slice(0, 10)}T00:00:00`).getTime() -
      DAY_MS
    : -Infinity;
  if (statusGroup === 'pending') return paymentOverdue;
  return Math.max(
    paymentOverdue,
    getStaleOverdueMs(task.status, task.status_changed_at) ?? -Infinity
  );
}

export const PAYMENT_OVERDUE_ROW_BG = 'bg-red-500/10 dark:bg-red-500/15';

export function getStatusByKey(
  statuses: UserStatus[],
  key: string
): UserStatus | undefined {
  return statuses.find((s) => s.key === key);
}

export function getStatusGroup(
  statuses: UserStatus[],
  statusKey: string
): TaskStatusGroup {
  const status = getStatusByKey(statuses, statusKey);
  return status?.group_name ?? 'todo';
}

// The part of a total that came from tasks reviewed as C+.
export function getReviewerTotal(
  tasks: { amount: number | null; is_reviewer: boolean | null }[]
): number {
  return tasks.reduce(
    (sum, t) => sum + (t.is_reviewer === true ? (t.amount ?? 0) : 0),
    0
  );
}

export interface StatusTotal {
  key: string;
  label: string;
  color: string;
  amount: number;
}

/**
 * Amount per status, in taxonomy order, skipping statuses that sum to zero.
 * A key missing from the taxonomy is kept last so the parts still add up to
 * the overall total.
 */
export function getStatusTotals(
  tasks: { status: string; amount: number | null }[],
  statuses: UserStatus[]
): StatusTotal[] {
  const amounts = new Map<string, number>();
  for (const task of tasks) {
    amounts.set(
      task.status,
      (amounts.get(task.status) ?? 0) + (task.amount ?? 0)
    );
  }
  const byGroup = getStatusesByGroup(statuses);
  const ordered = STATUS_GROUP_ORDER.flatMap((group) => byGroup[group]);
  const known = new Set(ordered.map((s) => s.key));
  const totals: StatusTotal[] = ordered.map((s) => ({
    key: s.key,
    label: s.label,
    color: s.color,
    amount: amounts.get(s.key) ?? 0,
  }));
  for (const [key, amount] of amounts) {
    if (!known.has(key))
      totals.push({ key, label: key, color: 'gray', amount });
  }
  return totals.filter((t) => t.amount !== 0);
}

export type TaskTab = 'all' | TaskStatusGroup | 'archived';

/** Tasks under each table tab, before search and filters. */
export function getTabCounts(
  tasks: Pick<Task, 'status' | 'archived'>[],
  statuses: UserStatus[]
): Record<TaskTab, number> {
  const counts: Record<TaskTab, number> = {
    all: 0,
    todo: 0,
    in_progress: 0,
    pending: 0,
    complete: 0,
    archived: 0,
  };
  for (const t of tasks) {
    if (t.archived) {
      counts.archived += 1;
      continue;
    }
    counts.all += 1;
    counts[getStatusGroup(statuses, t.status)] += 1;
  }
  return counts;
}

/**
 * Sum shown under the table. The All tab leaves completed tasks out, so it
 * reads as money still to come.
 */
export function getTabTotal(
  tasks: Pick<Task, 'status' | 'amount'>[],
  statuses: UserStatus[],
  tab: string
): number {
  return tasks.reduce(
    (sum, t) =>
      tab === 'all' && getStatusGroup(statuses, t.status) === 'complete'
        ? sum
        : sum + (t.amount ?? 0),
    0
  );
}

const ACTIVE_TODO_STATUSES = new Set([
  'assigned',
  'review_due',
  'changes_required',
]);

/**
 * In-progress issues plus the to-do ones already waiting on the user's work.
 * Rows that link to a PR or a PR comment are not issues.
 */
export function countActiveIssues(
  tasks: Pick<Task, 'status' | 'status_group' | 'archived' | 'issue_url'>[],
  statuses: UserStatus[]
): number {
  return tasks.filter((t) => {
    if (t.archived || !parseIssueUrl(t.issue_url)) return false;
    const group =
      getStatusByKey(statuses, t.status)?.group_name ?? t.status_group;
    return (
      group === 'in_progress' ||
      (group === 'todo' && ACTIVE_TODO_STATUSES.has(t.status))
    );
  }).length;
}

export function getStatusesByGroup(
  statuses: UserStatus[]
): Record<TaskStatusGroup, UserStatus[]> {
  const groups: Record<TaskStatusGroup, UserStatus[]> = {
    todo: [],
    in_progress: [],
    pending: [],
    complete: [],
  };
  for (const s of statuses) {
    groups[s.group_name]?.push(s);
  }
  // Sort by position within each group
  for (const group of STATUS_GROUP_ORDER) {
    groups[group].sort((a, b) => a.position - b.position);
  }
  return groups;
}
