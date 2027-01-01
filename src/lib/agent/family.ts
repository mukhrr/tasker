import type { Task, UserStatus } from '@/types/database';

export type SubIssueState = Pick<Task, 'status' | 'pr_url'>;

// A parent issue has no PR of its own, so the model answers "assigned" for it
// however far its sub-issues are.
export function parentSuggestion(
  current: string,
  suggested: string,
  subs: SubIssueState[],
  statuses: Pick<UserStatus, 'key' | 'group_name'>[]
): string {
  if (suggested !== 'assigned') return suggested;
  const started = subs.some((s) => {
    const group = statuses.find((u) => u.key === s.status)?.group_name;
    return Boolean(s.pr_url) || (group !== undefined && group !== 'todo');
  });
  if (!started) return suggested;
  if (current !== 'assigned') return current;
  return statuses.some((s) => s.key === 'reviewing') ? 'reviewing' : suggested;
}
