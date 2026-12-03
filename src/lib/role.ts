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

// The C+ process doc says to ask for more only after the 7-day regression
// period, which ends on payment_date.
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
    bz: live && task.bz_posted_at === null,
    price:
      live &&
      task.additional_bugs_fixed > 0 &&
      task.payment_date !== null &&
      task.payment_date.slice(0, 10) <= today &&
      task.price_comment_posted_at === null,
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
