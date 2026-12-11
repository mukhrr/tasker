import { parseIssueUrl, parsePrCommentUrl, parsePrUrl } from '@/lib/github';
import type { Task, TaskStatusGroup } from '@/types/database';
import type { GitHubEvent } from '@/types/github';

export const DISCOVERY_WINDOW_DAYS = 14;
const WINDOW_MS = DISCOVERY_WINDOW_DAYS * 24 * 60 * 60 * 1000;

export interface SearchHit {
  html_url: string;
  title: string;
  number: number;
  body?: string | null;
  pull_request?: unknown;
}

export interface DiscoveredTask {
  taskId: string;
  issue_url: string;
  issue_title: string;
}

type TrackedRow = Pick<
  Task,
  'issue_url' | 'repo_owner' | 'repo_name' | 'issue_number'
> &
  Partial<Pick<Task, 'id' | 'pr_url' | 'archived' | 'note'>>;

export function searchCutoff(now: Date): string {
  return new Date(now.getTime() - WINDOW_MS).toISOString().slice(0, 10);
}

// Unlike issueKey this ignores a comment id: a row linked to a comment on
// an issue is synced as that issue, so it already tracks it.
function issueRef(t: Partial<TrackedRow> & { issue_url: string }): string {
  const parsed = parseIssueUrl(t.issue_url);
  const owner = t.repo_owner ?? parsed?.owner;
  const repo = t.repo_name ?? parsed?.repo;
  const number = t.issue_number ?? parsed?.number;
  return (
    owner && repo && number ? `${owner}/${repo}#${number}` : t.issue_url
  ).toLowerCase();
}

// alreadyAdded holds issues earlier syncs inserted, so a row the user
// deleted since is not added again.
export function newHits(
  hits: SearchHit[],
  existing: TrackedRow[],
  alreadyAdded: string[] = []
): SearchHit[] {
  const tracked = new Set([
    ...existing.map(issueRef),
    ...alreadyAdded.map((issue_url) => issueRef({ issue_url })),
  ]);
  return hits.filter(
    (h) => !h.pull_request && !tracked.has(issueRef({ issue_url: h.html_url }))
  );
}

function prRef(url: string | null | undefined): string | null {
  if (!url || parsePrCommentUrl(url)) return null;
  const pr = parsePrUrl(url);
  return pr ? `${pr.owner}/${pr.repo}/pull/${pr.number}`.toLowerCase() : null;
}

// A PR counts as tracked when it is a row's own link or the PR of an issue row.
export function newReviewHits(
  hits: SearchHit[],
  existing: TrackedRow[],
  alreadyAdded: string[] = []
): SearchHit[] {
  const tracked = new Set(
    [...existing.flatMap((r) => [r.issue_url, r.pr_url]), ...alreadyAdded].map(
      prRef
    )
  );
  return hits.filter((h) => {
    const ref = prRef(h.html_url);
    if (!h.pull_request || !ref || tracked.has(ref)) return false;
    tracked.add(ref);
    return true;
  });
}

function latestWithin(dates: string[], now: Date): string | null {
  const latest = dates.sort().at(-1);
  if (!latest) return null;
  return now.getTime() - new Date(latest).getTime() <= WINDOW_MS
    ? latest
    : null;
}

// The latest assignment decides, not the first: someone unassigned months
// ago and assigned again this week is a new task.
export function recentAssignment(
  events: GitHubEvent[],
  username: string,
  now: Date
): string | null {
  const login = username.toLowerCase();
  return latestWithin(
    events
      .filter(
        (e) =>
          e.event === 'assigned' && e.assignee?.login?.toLowerCase() === login
      )
      .map((e) => e.created_at),
    now
  );
}

export function recentReviewRequest(
  events: GitHubEvent[],
  username: string,
  now: Date
): string | null {
  const login = username.toLowerCase();
  return latestWithin(
    events
      .filter(
        (e) =>
          e.event === 'review_requested' &&
          e.requested_reviewer?.login?.toLowerCase() === login
      )
      .map((e) => e.created_at),
    now
  );
}

// Expensify pays a review of a PR without a payable issue on a new one,
// titled "[Due for payment 2026-12-16] Payment issue for E/App PR#108585".
export function paymentIssuePr(title: string): number | null {
  const m = title.match(/Payment issue for \S+ PR\s*#(\d+)/i);
  return m ? parseInt(m[1], 10) : null;
}

const LINKED_ISSUES_MAX = 3;

export function linkedIssueNumbers(
  body: string | null | undefined,
  owner: string,
  repo: string
): number[] {
  const re = new RegExp(`github\\.com/${owner}/${repo}/issues/(\\d+)`, 'gi');
  const numbers = [...(body ?? '').matchAll(re)].map((m) => parseInt(m[1], 10));
  return [...new Set(numbers)].slice(0, LINKED_ISSUES_MAX);
}

export interface NewTask {
  issue_url: string;
  issue_title: string;
  repo_owner: string;
  repo_name: string;
  issue_number: number;
  status: string;
  status_group: TaskStatusGroup;
  assigned_date: string;
  note: string;
  is_reviewer?: boolean;
}

export interface Relink {
  issue_url: string;
  issue_title: string;
  repo_owner: string;
  repo_name: string;
  issue_number: number;
  pr_url: string;
  note: string;
}

export interface DiscoveryDeps {
  search(since: string): Promise<SearchHit[]>;
  // Open PRs by someone else where the user was asked for a review.
  searchReviews(since: string): Promise<SearchHit[]>;
  assignees(owner: string, repo: string, number: number): Promise<string[]>;
  relink(taskId: string, to: Relink): Promise<void>;
  events(owner: string, repo: string, number: number): Promise<GitHubEvent[]>;
  trackedRows(): Promise<TrackedRow[]>;
  // Issue URLs that syncs since the given date inserted.
  offeredUrls(since: string): Promise<string[]>;
  insert(task: NewTask): Promise<string>;
}

const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

// Never throws: a search rate limit must not cost the user their sync.
export async function discoverAssigned(
  deps: DiscoveryDeps,
  opts: {
    username: string;
    assignedStatus: { key: string; group_name: TaskStatusGroup } | undefined;
    now: Date;
  }
): Promise<{ discovered: DiscoveredTask[]; errors: string[] }> {
  const { username, assignedStatus, now } = opts;
  const discovered: DiscoveredTask[] = [];
  const errors: string[] = [];
  if (!assignedStatus) {
    return {
      discovered,
      errors: ['New assigned issues were not added: no "assigned" status.'],
    };
  }

  const since = searchCutoff(now);
  let existing: TrackedRow[];
  let offered: string[];
  let fresh: SearchHit[];
  try {
    const hits = await deps.search(since);
    existing = await deps.trackedRows();
    offered = await deps.offeredUrls(since);
    fresh = newHits(hits, existing, offered);
  } catch (err) {
    return {
      discovered,
      errors: [`Looking for newly assigned issues failed: ${message(err)}`],
    };
  }

  for (const hit of fresh) {
    const target = parseIssueUrl(hit.html_url);
    if (!target) continue;
    try {
      const prNumber = paymentIssuePr(hit.title);
      const reviewed = prNumber
        ? `${target.owner}/${target.repo}/pull/${prNumber}`.toLowerCase()
        : null;
      const reviewRow = reviewed
        ? existing.find(
            (r) => r.id && !r.archived && prRef(r.issue_url) === reviewed
          )
        : undefined;
      if (reviewRow?.id) {
        const origin = `From PR review: ${reviewRow.issue_url}`;
        await deps.relink(reviewRow.id, {
          issue_url: hit.html_url,
          issue_title: hit.title,
          repo_owner: target.owner,
          repo_name: target.repo,
          issue_number: target.number,
          pr_url: reviewRow.issue_url,
          note: reviewRow.note ? `${reviewRow.note}\n${origin}` : origin,
        });
        reviewRow.pr_url = reviewRow.issue_url;
        reviewRow.issue_url = hit.html_url;
        discovered.push({
          taskId: reviewRow.id,
          issue_url: hit.html_url,
          issue_title: hit.title,
        });
        continue;
      }
      const events = await deps.events(
        target.owner,
        target.repo,
        target.number
      );
      const assignedAt = recentAssignment(events, username, now);
      if (!assignedAt) continue;
      const taskId = await deps.insert({
        issue_url: hit.html_url,
        issue_title: hit.title,
        repo_owner: target.owner,
        repo_name: target.repo,
        issue_number: target.number,
        status: assignedStatus.key,
        status_group: assignedStatus.group_name,
        assigned_date: assignedAt,
        note: 'Added by sync',
      });
      discovered.push({
        taskId,
        issue_url: hit.html_url,
        issue_title: hit.title,
      });
    } catch (err) {
      errors.push(`Could not add ${hit.html_url}: ${message(err)}`);
    }
  }

  let reviews: SearchHit[];
  try {
    reviews = newReviewHits(await deps.searchReviews(since), existing, offered);
  } catch (err) {
    errors.push(`Looking for review requests failed: ${message(err)}`);
    return { discovered, errors };
  }

  const login = username.toLowerCase();
  for (const hit of reviews) {
    const target = parsePrUrl(hit.html_url);
    if (!target) continue;
    try {
      const requestedAt = recentReviewRequest(
        await deps.events(target.owner, target.repo, target.number),
        username,
        now
      );
      if (!requestedAt) continue;
      // An issue the user is assigned to is its own row, and this PR
      // becomes that row's pr_url.
      let ownIssue = false;
      for (const number of linkedIssueNumbers(
        hit.body,
        target.owner,
        target.repo
      )) {
        const assignees = await deps.assignees(
          target.owner,
          target.repo,
          number
        );
        if (assignees.some((a) => a.toLowerCase() === login)) {
          ownIssue = true;
          break;
        }
      }
      if (ownIssue) continue;
      const taskId = await deps.insert({
        issue_url: hit.html_url,
        issue_title: hit.title,
        repo_owner: target.owner,
        repo_name: target.repo,
        issue_number: target.number,
        status: assignedStatus.key,
        status_group: assignedStatus.group_name,
        assigned_date: requestedAt,
        note: 'Added by sync: review requested',
        is_reviewer: true,
      });
      discovered.push({
        taskId,
        issue_url: hit.html_url,
        issue_title: hit.title,
      });
    } catch (err) {
      errors.push(`Could not add ${hit.html_url}: ${message(err)}`);
    }
  }
  return { discovered, errors };
}
