import type { Task } from '@/types/database';

// The user chose this status by hand: after the last sync, or, on a task
// never synced, any time after it was created (a HOLD set on a new row is
// a judgement the model cannot see). Not updated_at: the trigger stamps it a
// few ms after the sync's own last_synced_at, so every synced row looked edited.
export function userSetStatus(task: Task): boolean {
  if (task.last_synced_at) {
    return new Date(task.status_changed_at) > new Date(task.last_synced_at);
  }
  return (
    new Date(task.status_changed_at).getTime() >
    new Date(task.created_at).getTime() + 60_000
  );
}

// The sync only fills an empty date. payment_due_at is recomputed from the
// deploy comment on every run, so writing it back would undo a date the user moved.
export function paymentDateToWrite(
  task: Pick<Task, 'payment_date'>,
  suggested: string | null | undefined
): string | null {
  return task.payment_date ? null : (suggested ?? null);
}

// Same rule for the assignment date: discovery stores the latest assignment,
// and the per-task sync reads the first one, which can be months older.
export function assignedDateToWrite(
  task: Pick<Task, 'assigned_date'>,
  suggested: string | null | undefined
): string | null {
  return task.assigned_date ? null : (suggested ?? null);
}

// A set value came from an earlier sync or the user's click; either wins.
export function postedToWrite(
  current: string | null,
  found: string | null | undefined
): string | null {
  return current === null && found ? found : null;
}

// null means nobody has decided yet. The sync fills that once and never
// changes a decided value, so a badge the user turned off stays off.
export function reviewerToWrite(
  task: Pick<Task, 'is_reviewer'>,
  role: string | null | undefined
): boolean | null {
  if (task.is_reviewer !== null) return null;
  if (role === 'reviewer') return true;
  if (role === 'contributor') return false;
  return null;
}

const REGRESSION_NOTE_PREFIX = 'Regression post owed before payment';

// The C+ process doc cuts pay for every reviewer of the offending PR when
// nobody says on the issue, before the payment date, whether a linked bug
// was a regression. Closed bugs count too: the post is owed either way.
export function regressionNoteToWrite(
  task: {
    is_reviewer: boolean | null;
    status: string;
    payment_date: string | null;
  },
  note: string | null,
  linkedBugs: { number: number }[] | undefined
): string | null {
  if (task.is_reviewer !== true || !linkedBugs?.length) return null;
  if (task.status === 'paid' || task.status === 'wasted') return null;
  const noted = new Set(
    (note ?? '')
      .split('\n')
      .filter((line) => line.startsWith(REGRESSION_NOTE_PREFIX))
      .flatMap((line) => [...line.matchAll(/#(\d+)/g)].map((m) => Number(m[1])))
  );
  const fresh = linkedBugs.map((b) => b.number).filter((n) => !noted.has(n));
  if (!fresh.length) return null;
  const when = task.payment_date
    ? ` date ${task.payment_date.slice(0, 10)}`
    : '';
  const which =
    fresh.length === 1
      ? `#${fresh[0]} is a regression`
      : `${fresh.map((n) => `#${n}`).join(', ')} are regressions`;
  const line = `${REGRESSION_NOTE_PREFIX}${when}: say on the issue whether ${which} from this PR, with proof.`;
  return note ? `${note}\n${line}` : line;
}
