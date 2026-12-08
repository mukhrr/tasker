import type { StatusRole, Task } from '@/types/database';

export type TaskRole = 'contributor' | 'reviewer';

// An undecided task (null) stays with the committer tasks until the sync
// or the user marks it as a review.
export function taskRole(task: Pick<Task, 'is_reviewer'>): TaskRole {
  return task.is_reviewer === true ? 'reviewer' : 'contributor';
}

export type Turn = 'me' | 'author' | 'merge' | null;

export interface OwedPosts {
  bz: boolean;
  price: boolean;
}

export const PRICE_POST_LEAD_DAYS = 2;

// Shown before payment_date so the request is in before the BZ pays.
function priceOwedFrom(paymentDate: string): string {
  const d = new Date(`${paymentDate.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - PRICE_POST_LEAD_DAYS);
  return d.toISOString().slice(0, 10);
}

export function owedPosts(
  task: Pick<
    Task,
    | 'status'
    | 'additional_bugs_fixed'
    | 'payment_date'
    | 'bz_posted_at'
    | 'price_comment_posted_at'
  >,
  role: TaskRole,
  today: string
): OwedPosts {
  const live = role === 'reviewer' && task.status === 'awaiting_payment';
  return {
    bz: live && !task.bz_posted_at,
    price:
      live &&
      task.additional_bugs_fixed > 0 &&
      task.payment_date !== null &&
      priceOwedFrom(task.payment_date) <= today &&
      !task.price_comment_posted_at,
  };
}

export function whoseTurn(
  status: string,
  role: TaskRole,
  owed?: OwedPosts
): Turn {
  if (role !== 'reviewer') return null;
  if (owed?.bz || owed?.price) return 'me';
  if (status === 'assigned' || status === 'review_due') return 'me';
  if (status === 'waiting_on_author') return 'author';
  if (status === 'approved') return 'merge';
  return null;
}

// keep: the task's current status stays listed even when it belongs to the
// other tab, so the trigger never shows a status the menu lacks.
export function statusesForRole<T extends { key: string; role?: StatusRole }>(
  statuses: T[],
  role: TaskRole,
  keep?: string
): T[] {
  return statuses.filter(
    (s) => s.key === keep || !s.role || s.role === 'both' || s.role === role
  );
}

export function localToday(now: Date = new Date()): string {
  return now.toLocaleDateString('en-CA');
}

const NOTHING_OWED: OwedPosts = { bz: false, price: false };

export function taskOwedPosts(
  task: Parameters<typeof owedPosts>[0] &
    Pick<Task, 'is_reviewer' | 'archived'>,
  today: string = localToday()
): OwedPosts {
  return task.archived ? NOTHING_OWED : owedPosts(task, taskRole(task), today);
}

export function turnOf(
  task: Parameters<typeof taskOwedPosts>[0],
  today: string = localToday()
): Turn {
  return whoseTurn(task.status, taskRole(task), taskOwedPosts(task, today));
}
