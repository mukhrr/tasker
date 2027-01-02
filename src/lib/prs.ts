import { parsePrUrl, parseTaskUrl } from '@/lib/github';
import type { Task, TaskPr } from '@/types/database';

type PrTask = Pick<Task, 'pr_url' | 'prs'>;

// Expensify pays a review of a PR without a payable issue on a new one,
// titled "[Due for payment 2026-12-16] Payment issue for E/App PR#108585".
export function paymentIssuePr(title: string): number | null {
  const m = title.match(/Payment issue for \S+ PR\s*#(\d+)/i);
  return m ? parseInt(m[1], 10) : null;
}

/** A row about one PR. The sync later swaps its link for the payment issue. */
export function isPrTask(
  task: Pick<Task, 'issue_url' | 'issue_title'>
): boolean {
  return (
    parseTaskUrl(task.issue_url)?.isPr === true ||
    paymentIssuePr(task.issue_title ?? '') !== null
  );
}

function prKey(url: string): string {
  const pr = parsePrUrl(url);
  return pr
    ? `${pr.owner}/${pr.repo}/${pr.number}`.toLowerCase()
    : url.toLowerCase();
}

export function samePr(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  return Boolean(a && b) && prKey(a!) === prKey(b!);
}

/** Positive when `a` is the newer PR; 0 when there is no way to tell. */
function compareAge(a: TaskPr, b: TaskPr): number {
  if (a.created_at && b.created_at) {
    return a.created_at.localeCompare(b.created_at);
  }
  const x = parsePrUrl(a.url);
  const y = parsePrUrl(b.url);
  if (!x || !y) return 0;
  const sameRepo =
    `${x.owner}/${x.repo}`.toLowerCase() ===
    `${y.owner}/${y.repo}`.toLowerCase();
  return sameRepo ? x.number - y.number : 0;
}

const newest = (prs: TaskPr[]): TaskPr | undefined =>
  [...prs].sort((a, b) => compareAge(b, a))[0];

const unlisted = (url: string): TaskPr => ({
  url,
  title: null,
  state: null,
  created_at: null,
});

/** What the table shows: the current PR, then the rest from newest to oldest. */
export function prList(task: PrTask): TaskPr[] {
  // Rows loaded before the column existed have no list.
  const live = (task.prs ?? []).filter((p) => !p.removed);
  const current = task.pr_url
    ? (live.find((p) => samePr(p.url, task.pr_url)) ?? unlisted(task.pr_url))
    : null;
  const rest = live
    .filter((p) => p !== current)
    .sort((a, b) => compareAge(b, a));
  return current ? [current, ...rest] : rest;
}

// A PR that only mentions the issue is not work on it. Expensify PRs name what
// they fix under a heading; elsewhere a closing keyword does it.
export function fixesIssue(
  body: string | null,
  prRepo: string,
  issue: { owner: string; repo: string; number: number }
): boolean {
  const text = (body ?? '').replace(/<!--[\s\S]*?-->/g, '');
  const repo = `${issue.owner}/${issue.repo}`;
  const refs = [
    `https://github\\.com/${repo}/issues/${issue.number}`,
    `${repo}#${issue.number}`,
  ];
  if (prRepo.toLowerCase() === repo.toLowerCase()) {
    refs.push(`(?<![\\w/])#${issue.number}`);
  }
  const ref = `(?:${refs.join('|')})(?!\\d)`;

  const section = text.match(
    /^#+[ \t]*Fixed Issues[^\n]*\n([\s\S]*?)(?=^#+[ \t]|$(?![\s\S]))/im
  );
  if (section) {
    const fixed = section[1]
      .split('\n')
      .filter((line) => !/^\s*PROPOSAL/i.test(line))
      .join('\n');
    return new RegExp(ref, 'i').test(fixed);
  }
  return new RegExp(
    `\\b(?:fix(?:e[sd])?|close[sd]?|resolve[sd]?)\\b:?\\s+${ref}`,
    'i'
  ).test(text);
}

/**
 * The PR the sync reads the status from. It stays put while open, and a merged
 * one never gives way to another merged one, so payment dates do not move.
 */
export function currentPr(
  prs: TaskPr[],
  current: string | null
): string | null {
  const live = prs.filter((p) => !p.removed);
  const inState = (state: TaskPr['state']) =>
    live.filter((p) => p.state === state);
  const now = live.find((p) => samePr(p.url, current));

  if (current && !now) return current;
  if (!now || now.state === 'closed') {
    const next =
      newest(inState('open')) ??
      newest(inState('merged')) ??
      now ??
      newest(live);
    return next?.url ?? null;
  }
  if (now.state !== 'merged') return current;
  const resumed = newest(inState('open').filter((p) => compareAge(p, now) > 0));
  return resumed?.url ?? current;
}

/** Returns `stored` itself when GitHub had nothing new. */
export function mergePrs(stored: TaskPr[], found: TaskPr[]): TaskPr[] {
  const fresh = new Map(found.map((p) => [prKey(p.url), p]));
  const merged = stored.map((old) => {
    const key = prKey(old.url);
    const now = fresh.get(key);
    fresh.delete(key);
    if (!now) return old;
    const same =
      now.url === old.url &&
      now.title === old.title &&
      now.state === old.state &&
      now.created_at === old.created_at;
    if (same) return old;
    return old.removed ? { ...now, removed: true } : now;
  });
  const unchanged = fresh.size === 0 && merged.every((p, i) => p === stored[i]);
  return unchanged ? stored : [...merged, ...fresh.values()];
}

export function isRemovedPr(
  prs: TaskPr[] | undefined,
  url: string | null | undefined
): boolean {
  return (prs ?? []).some((p) => p.removed && samePr(p.url, url));
}

/** Null when the link is not a pull request. */
export function addPr(task: PrTask, link: string): PrTask | null {
  const parsed = parsePrUrl(link);
  if (!parsed) return null;
  const url = `https://github.com/${parsed.owner}/${parsed.repo}/pull/${parsed.number}`;
  const stored = task.prs ?? [];
  const old = stored.find((p) => samePr(p.url, url));
  const added: TaskPr = old
    ? {
        url: old.url,
        title: old.title,
        state: old.state,
        created_at: old.created_at,
      }
    : unlisted(url);
  const prs = old
    ? stored.map((p) => (p === old ? added : p))
    : [...stored, added];
  const current = prList(task).find((p) => samePr(p.url, task.pr_url));
  const takesOver =
    !current || (added.state !== 'closed' && compareAge(added, current) > 0);
  return { prs, pr_url: takesOver ? added.url : task.pr_url };
}

export function removePr(task: PrTask, url: string): PrTask {
  const stored = task.prs ?? [];
  const listed = stored.some((p) => samePr(p.url, url));
  // Kept in the list, or the next sync would find the PR and add it back.
  const prs: TaskPr[] = listed
    ? stored.map((p) => (samePr(p.url, url) ? { ...p, removed: true } : p))
    : [...stored, { ...unlisted(url), removed: true }];
  return {
    prs,
    pr_url: samePr(task.pr_url, url) ? currentPr(prs, null) : task.pr_url,
  };
}
