import type {
  GitHubIssue,
  GitHubPullRequest,
  GitHubComment,
  GitHubReview,
  GitHubEvent,
  GitHubCheckRun,
} from '@/types/github';
import type { SearchHit } from '@/lib/agent/discover';
import type { TaskPr } from '@/types/database';

const GITHUB_API = 'https://api.github.com';

async function githubFetch<T>(path: string, token: string): Promise<T> {
  const res = await fetch(`${GITHUB_API}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github.v3+json',
    },
  });
  if (!res.ok) {
    throw new Error(
      `GitHub API error: ${res.status} ${res.statusText} for ${path}`
    );
  }
  return res.json() as Promise<T>;
}

export function parseIssueUrl(url: string): {
  owner: string;
  repo: string;
  number: number;
  commentId: number | null;
} | null {
  const match = url.match(/github\.com\/([^/]+)\/([^/]+)\/issues\/(\d+)/);
  if (!match) return null;
  const comment = url.match(/#issuecomment-(\d+)/);
  return {
    owner: match[1],
    repo: match[2],
    number: parseInt(match[3], 10),
    commentId: comment ? parseInt(comment[1], 10) : null,
  };
}

// A comment link is tracked separately from its issue, so the comment id is part
// of the identity: two rows for one issue only collide when both point at the same thing.
export function issueKey(t: {
  issue_url: string;
  repo_owner?: string | null;
  repo_name?: string | null;
  issue_number?: number | null;
}): string {
  const parsed = parseIssueUrl(t.issue_url);
  const owner = t.repo_owner ?? parsed?.owner;
  const repo = t.repo_name ?? parsed?.repo;
  const number = t.issue_number ?? parsed?.number;
  if (!owner || !repo || !number) return t.issue_url.toLowerCase();
  const base = `${owner}/${repo}#${number}`;
  return (
    parsed?.commentId ? `${base}#comment-${parsed.commentId}` : base
  ).toLowerCase();
}

// Unlike issueKey this ignores a comment id: a row linked to a comment on
// an issue is synced as that issue, so it already tracks it.
export function issueRef(t: {
  issue_url: string;
  repo_owner?: string | null;
  repo_name?: string | null;
  issue_number?: number | null;
}): string {
  const parsed = parseIssueUrl(t.issue_url);
  const owner = t.repo_owner ?? parsed?.owner;
  const repo = t.repo_name ?? parsed?.repo;
  const number = t.issue_number ?? parsed?.number;
  return (
    owner && repo && number ? `${owner}/${repo}#${number}` : t.issue_url
  ).toLowerCase();
}

// GitHub names the parent of a sub-issue by its API URL.
export function parentRef(apiUrl: string | null | undefined): string | null {
  const m = apiUrl?.match(/\/repos\/([^/]+)\/([^/]+)\/issues\/(\d+)$/);
  return m ? `${m[1]}/${m[2]}#${m[3]}`.toLowerCase() : null;
}

export interface PrCommentRef {
  owner: string;
  repo: string;
  number: number;
  commentId: number;
  kind: 'issue' | 'review';
}

// A comment on a pull request, kept as a lead for a possible new issue.
export function parsePrCommentUrl(url: string): PrCommentRef | null {
  const match = url.match(
    /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)[^#]*#(issuecomment-|discussion_r)(\d+)/
  );
  if (!match) return null;
  return {
    owner: match[1],
    repo: match[2],
    number: parseInt(match[3], 10),
    commentId: parseInt(match[5], 10),
    kind: match[4] === 'discussion_r' ? 'review' : 'issue',
  };
}

export async function fetchComment(
  ref: PrCommentRef,
  token: string
): Promise<GitHubComment> {
  const kind = ref.kind === 'review' ? 'pulls' : 'issues';
  return githubFetch<GitHubComment>(
    `/repos/${ref.owner}/${ref.repo}/${kind}/comments/${ref.commentId}`,
    token
  );
}

// Conversation and review-thread comments on a PR from `since` on. A long PR
// has more than a page of comments, and only the ones after the lead matter.
export async function fetchPRCommentsSince(
  owner: string,
  repo: string,
  number: number,
  since: string,
  token: string
): Promise<GitHubComment[]> {
  const q = `since=${encodeURIComponent(since)}&per_page=100`;
  const [issue, review] = await Promise.all([
    githubFetch<GitHubComment[]>(
      `/repos/${owner}/${repo}/issues/${number}/comments?${q}`,
      token
    ),
    githubFetch<GitHubComment[]>(
      `/repos/${owner}/${repo}/pulls/${number}/comments?${q}`,
      token
    ),
  ]);
  return [...issue, ...review].sort((a, b) =>
    a.created_at.localeCompare(b.created_at)
  );
}

export async function fetchCommitDate(
  owner: string,
  repo: string,
  sha: string,
  token: string
): Promise<string | null> {
  const commit = await githubFetch<{
    commit: { committer: { date: string } | null };
  }>(`/repos/${owner}/${repo}/commits/${sha}`, token);
  return commit.commit.committer?.date ?? null;
}

export function parsePrUrl(url: string): {
  owner: string;
  repo: string;
  number: number;
} | null {
  const match = url.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
  if (!match) return null;
  return { owner: match[1], repo: match[2], number: parseInt(match[3], 10) };
}

// A bare PR link is a task of its own. GitHub serves a PR's comments and
// events through the issues API under the same number.
export function parseTaskUrl(
  url: string
): { owner: string; repo: string; number: number; isPr: boolean } | null {
  const issue = parseIssueUrl(url);
  if (issue) {
    return {
      owner: issue.owner,
      repo: issue.repo,
      number: issue.number,
      isPr: false,
    };
  }
  if (parsePrCommentUrl(url)) return null;
  const pr = parsePrUrl(url);
  return pr ? { ...pr, isPr: true } : null;
}

export async function fetchIssue(
  owner: string,
  repo: string,
  number: number,
  token: string
): Promise<GitHubIssue> {
  return githubFetch<GitHubIssue>(
    `/repos/${owner}/${repo}/issues/${number}`,
    token
  );
}

export async function fetchPR(
  owner: string,
  repo: string,
  number: number,
  token: string
): Promise<GitHubPullRequest> {
  return githubFetch<GitHubPullRequest>(
    `/repos/${owner}/${repo}/pulls/${number}`,
    token
  );
}

export async function fetchIssueComments(
  owner: string,
  repo: string,
  number: number,
  token: string
): Promise<GitHubComment[]> {
  return githubFetch<GitHubComment[]>(
    `/repos/${owner}/${repo}/issues/${number}/comments?per_page=100`,
    token
  );
}

export async function fetchPRReviews(
  owner: string,
  repo: string,
  number: number,
  token: string
): Promise<GitHubReview[]> {
  return githubFetch<GitHubReview[]>(
    `/repos/${owner}/${repo}/pulls/${number}/reviews`,
    token
  );
}

// Empty while checks are still running; null when GitHub refused or failed
// the request, which callers must not treat as passing.
export async function fetchFailingChecks(
  owner: string,
  repo: string,
  sha: string,
  token: string
): Promise<string[] | null> {
  let checks: { check_runs: GitHubCheckRun[] };
  let status: { statuses: { context: string; state: string }[] };
  try {
    [checks, status] = await Promise.all([
      githubFetch<{ check_runs: GitHubCheckRun[] }>(
        `/repos/${owner}/${repo}/commits/${sha}/check-runs?per_page=100`,
        token
      ),
      githubFetch<{ statuses: { context: string; state: string }[] }>(
        `/repos/${owner}/${repo}/commits/${sha}/status`,
        token
      ),
    ]);
  } catch {
    return null;
  }
  const failed = new Set<string>();
  for (const c of checks.check_runs) {
    if (
      c.conclusion === 'failure' ||
      c.conclusion === 'timed_out' ||
      c.conclusion === 'action_required'
    ) {
      failed.add(c.name);
    }
  }
  for (const s of status.statuses) {
    if (s.state === 'failure' || s.state === 'error') failed.add(s.context);
  }
  return [...failed];
}

export async function fetchIssueEvents(
  owner: string,
  repo: string,
  number: number,
  token: string
): Promise<GitHubEvent[]> {
  return githubFetch<GitHubEvent[]>(
    `/repos/${owner}/${repo}/issues/${number}/events?per_page=100`,
    token
  );
}

const EVENTS_PAGE_SIZE = 100;
const EVENTS_MAX_PAGES = 10;

// Events come oldest first, so a recent assignment on a long-running issue
// sits on a later page.
export async function fetchAllIssueEvents(
  owner: string,
  repo: string,
  number: number,
  token: string
): Promise<GitHubEvent[]> {
  const all: GitHubEvent[] = [];
  for (let page = 1; page <= EVENTS_MAX_PAGES; page++) {
    const batch = await githubFetch<GitHubEvent[]>(
      `/repos/${owner}/${repo}/issues/${number}/events?per_page=${EVENTS_PAGE_SIZE}&page=${page}`,
      token
    );
    all.push(...batch);
    if (batch.length < EVENTS_PAGE_SIZE) break;
  }
  return all;
}

export async function searchAssignedIssues(
  username: string,
  since: string,
  token: string
): Promise<SearchHit[]> {
  const q = encodeURIComponent(
    `is:issue is:open assignee:${username} updated:>=${since}`
  );
  const { items } = await githubFetch<{ items: SearchHit[] }>(
    `/search/issues?q=${q}&sort=updated&order=desc&per_page=50`,
    token
  );
  return items;
}

// Two searches: review-requested stops matching once the user has reviewed.
export async function searchReviewRequests(
  username: string,
  since: string,
  token: string
): Promise<SearchHit[]> {
  const search = (qualifier: string) => {
    const q = encodeURIComponent(
      `is:pr is:open ${qualifier}:${username} -author:${username} updated:>=${since}`
    );
    return githubFetch<{ items: SearchHit[] }>(
      `/search/issues?q=${q}&sort=updated&order=desc&per_page=50`,
      token
    );
  };
  const [requested, reviewed] = await Promise.all([
    search('review-requested'),
    search('reviewed-by'),
  ]);
  return [...requested.items, ...reviewed.items];
}

export async function fetchIssueTimeline(
  owner: string,
  repo: string,
  number: number,
  token: string,
  page = 1
): Promise<Record<string, unknown>[]> {
  return githubFetch<Record<string, unknown>[]>(
    `/repos/${owner}/${repo}/issues/${number}/timeline?per_page=100&page=${page}`,
    token
  );
}

export interface LinkedPr extends TaskPr {
  repo: string;
  author: string | null;
  body: string | null;
}

interface PrNode {
  url?: string;
  title: string;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  createdAt: string;
  body: string | null;
  author: { login: string } | null;
}

const PR_STATES = { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' } as const;
const KNOWN_PRS_MAX = 20;

// Every PR that references the issue plus the ones already on the row, in one
// GraphQL call: REST needs a page per 100 timeline events and a call per PR.
export async function fetchIssuePrs(
  owner: string,
  repo: string,
  number: number,
  knownUrls: string[],
  token: string
): Promise<LinkedPr[]> {
  const known = knownUrls
    .map(parsePrUrl)
    .filter((p) => p !== null)
    .slice(0, KNOWN_PRS_MAX)
    .map((p) => `https://github.com/${p.owner}/${p.repo}/pull/${p.number}`);
  const fields =
    '... on PullRequest { url title state createdAt body author { login } }';
  const query = `query($owner: String!, $repo: String!, $number: Int!${known
    .map((_, i) => `, $pr${i}: URI!`)
    .join('')}) {
    repository(owner: $owner, name: $repo) {
      issue(number: $number) {
        timelineItems(last: 100, itemTypes: [CROSS_REFERENCED_EVENT]) {
          nodes { ... on CrossReferencedEvent { source { ${fields} } } }
        }
      }
    }
    ${known.map((_, i) => `pr${i}: resource(url: $pr${i}) { ${fields} }`).join('\n')}
  }`;
  const res = await fetch(`${GITHUB_API}/graphql`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query,
      variables: {
        owner,
        repo,
        number,
        ...Object.fromEntries(known.map((url, i) => [`pr${i}`, url])),
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`GitHub API error: ${res.status} for PRs of #${number}`);
  }
  // A PR the token cannot read comes back null beside an errors entry; the
  // rest of the data is still good.
  const { data } = (await res.json()) as {
    data?: Record<string, unknown> & {
      repository?: {
        issue?: {
          timelineItems?: { nodes?: ({ source?: PrNode } | null)[] };
        } | null;
      } | null;
    };
  };
  const nodes = [
    ...(data?.repository?.issue?.timelineItems?.nodes ?? []).map(
      (n) => n?.source
    ),
    ...known.map((_, i) => data?.[`pr${i}`] as PrNode | null | undefined),
  ];
  const byUrl = new Map<string, LinkedPr>();
  for (const node of nodes) {
    const parsed = node?.url ? parsePrUrl(node.url) : null;
    if (!node?.url || !parsed) continue;
    byUrl.set(node.url.toLowerCase(), {
      url: node.url,
      title: node.title,
      state: PR_STATES[node.state],
      created_at: node.createdAt,
      repo: `${parsed.owner}/${parsed.repo}`,
      author: node.author?.login ?? null,
      body: node.body,
    });
  }
  return [...byUrl.values()];
}

export async function findLinkedPR(
  owner: string,
  repo: string,
  issueNumber: number,
  githubUsername: string,
  token: string
): Promise<GitHubPullRequest | null> {
  // Collect all PR numbers by this developer linked to the issue
  const candidatePrNumbers: number[] = [];

  try {
    // Use timeline API to find cross-referenced PRs
    const timeline = await fetchIssueTimeline(owner, repo, issueNumber, token);
    for (const event of timeline) {
      if (
        event.event === 'cross-referenced' &&
        event.source &&
        typeof event.source === 'object'
      ) {
        const source = event.source as Record<string, unknown>;
        const issue = source.issue as Record<string, unknown> | undefined;
        if (
          issue?.pull_request &&
          (issue.user as Record<string, unknown>)?.login === githubUsername
        ) {
          candidatePrNumbers.push(issue.number as number);
        }
      }
    }
  } catch {
    // Timeline API may not be available; fall back to search
  }

  // Fallback: search for PRs by user mentioning the issue
  if (candidatePrNumbers.length === 0) {
    try {
      const searchResult = await githubFetch<{ items: GitHubPullRequest[] }>(
        `/search/issues?q=repo:${owner}/${repo}+is:pr+author:${githubUsername}+${issueNumber}&per_page=5&sort=created&order=desc`,
        token
      );
      if (searchResult.items?.length) {
        // Fetch full PR data for the latest match (sorted desc by created)
        return fetchPR(owner, repo, searchResult.items[0].number, token);
      }
    } catch {
      // Search may fail; that's okay
    }

    return null;
  }

  // Return the latest PR (highest number = most recently created)
  const latestPrNumber = Math.max(...candidatePrNumbers);
  return fetchPR(owner, repo, latestPrNumber, token);
}

// A C+ reviews someone else's PR, and unrelated PRs also cross-reference
// issues, so a candidate must be one the reviewer reviewed or one opened by
// an issue assignee. A closed, unmerged PR is an abandoned attempt.
export async function findReviewedPR(
  owner: string,
  repo: string,
  issueNumber: number,
  reviewer: string,
  issueAssignees: string[],
  token: string
): Promise<{ pr: GitHubPullRequest; reviews: GitHubReview[] } | null> {
  const me = reviewer.toLowerCase();
  const assignees = new Set(issueAssignees.map((a) => a.toLowerCase()));
  let candidates: number[] = [];
  try {
    const timeline = await fetchIssueTimeline(owner, repo, issueNumber, token);
    for (const event of timeline) {
      if (event.event !== 'cross-referenced' || !event.source) continue;
      const source = event.source as Record<string, unknown>;
      const issue = source.issue as Record<string, unknown> | undefined;
      const repoName = (
        issue?.repository as Record<string, unknown> | undefined
      )?.full_name;
      if (!issue?.pull_request) continue;
      if (repoName && repoName !== `${owner}/${repo}`) continue;
      const author = (issue.user as Record<string, unknown> | undefined)?.login;
      if (typeof author === 'string' && author.toLowerCase() === me) continue;
      candidates.push(issue.number as number);
    }
  } catch {
    return null;
  }
  candidates = [...new Set(candidates)].sort((a, b) => b - a).slice(0, 3);
  for (const number of candidates) {
    const [pr, reviews] = await Promise.all([
      fetchPR(owner, repo, number, token),
      fetchPRReviews(owner, repo, number, token),
    ]);
    if (pr.state === 'closed' && !pr.merged) continue;
    const reviewedByMe = reviews.some((r) => r.user.login.toLowerCase() === me);
    if (reviewedByMe || assignees.has(pr.user.login.toLowerCase())) {
      return { pr, reviews };
    }
  }
  return null;
}

export function normalizeUrl(url: string): string {
  // Strip markdown link format: [text](url) → url
  const mdMatch = url.match(/\[.*?\]\((.*?)\)/);
  const raw = mdMatch ? mdMatch[1] : url;
  try {
    return new URL(raw).href;
  } catch {
    return `https://${raw}`;
  }
}

/**
 * "#123", for places where the repo is clear. A link to another repo than
 * `besideUrl` keeps its repo name, since the number alone would mislead.
 */
export function shortRef(url: string, besideUrl?: string): string {
  const ref = parseIssueUrl(url) ?? parsePrUrl(url);
  if (!ref) return url;
  const home = besideUrl
    ? (parseIssueUrl(besideUrl) ?? parsePrUrl(besideUrl))
    : null;
  const elsewhere =
    home !== null &&
    `${home.owner}/${home.repo}`.toLowerCase() !==
      `${ref.owner}/${ref.repo}`.toLowerCase();
  const comment = /#(issuecomment-|discussion_r)\d+/.test(url)
    ? ' (comment)'
    : '';
  return `${elsewhere ? ref.repo : ''}#${ref.number}${comment}`;
}

export function shortenGitHubUrl(url: string): string {
  const issueMatch = url.match(/github\.com\/([^/]+)\/([^/]+)\/issues\/(\d+)/);
  if (issueMatch) {
    const short = `${issueMatch[1]}/${issueMatch[2]}#${issueMatch[3]}`;
    return /#issuecomment-\d+/.test(url) ? `${short} (comment)` : short;
  }

  const prMatch = url.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
  if (prMatch) return `${prMatch[1]}/${prMatch[2]}#${prMatch[3]}`;

  return url;
}
