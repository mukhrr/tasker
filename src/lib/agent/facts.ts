import type {
  GitHubComment,
  GitHubEvent,
  GitHubPullRequest,
  GitHubReview,
} from '@/types/github';

// Broad: keeps any deploy comment inside the prompt window.
export const DEPLOY_COMMENT_RE = /deployed to (production|staging)|🚀.*deploy/i;
// Narrow: only a production deploy starts Expensify's payment clock.
export const PRODUCTION_DEPLOY_RE = /deployed to production/i;
export const PAYMENT_DELAY_DAYS = 7;

const DAY_MS = 86_400_000;

export interface TaskFacts {
  production_deploy_at: string | null;
  days_since_production_deploy: number | null;
  payment_due_at: string | null;
  payment_overdue_days: number | null;
  pushed_after_changes_requested: boolean | null;
  latest_human_review_state: GitHubReview['state'] | null;
  days_since_merge: number | null;
  days_since_assigned: number | null;
  days_since_last_activity: number | null;
  unanswered_reviewer_feedback: number | null;
  approved_by_reviewer: boolean | null;
  open_linked_bugs: number | null;
}

export interface TaskFactsInput {
  comments: GitHubComment[];
  pr: GitHubPullRequest | null;
  humanReviews: GitHubReview[];
  assignedDate: string | null;
  issueUpdatedAt: string | null;
}

function time(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? null : t;
}

function daysSince(iso: string | null | undefined, now: Date): number | null {
  const t = time(iso);
  return t === null ? null : Math.floor((now.getTime() - t) / DAY_MS);
}

function newest<T>(items: T[], at: (item: T) => string | null): T | null {
  let best: T | null = null;
  let bestAt = -Infinity;
  for (const item of items) {
    const t = time(at(item));
    if (t !== null && t >= bestAt) {
      best = item;
      bestAt = t;
    }
  }
  return best;
}

export function computeTaskFacts(input: TaskFactsInput, now: Date): TaskFacts {
  const deploy = newest(
    input.comments.filter((c) => PRODUCTION_DEPLOY_RE.test(c.body)),
    (c) => c.created_at
  );
  const deployAt = time(deploy?.created_at);
  const dueAt =
    deployAt === null ? null : new Date(deployAt + PAYMENT_DELAY_DAYS * DAY_MS);

  const latestReview = newest(input.humanReviews, (r) => r.submitted_at);
  const latestChangesRequested = newest(
    input.humanReviews.filter((r) => r.state === 'CHANGES_REQUESTED'),
    (r) => r.submitted_at
  );

  // updated_at is the closest signal to "pushed" without another API call:
  // it moves on a push, and also on edits the developer made anyway.
  const prUpdated = time(input.pr?.updated_at);
  const requestedAt = time(latestChangesRequested?.submitted_at);

  return {
    production_deploy_at: deploy?.created_at ?? null,
    days_since_production_deploy: daysSince(deploy?.created_at, now),
    payment_due_at: dueAt?.toISOString() ?? null,
    payment_overdue_days:
      dueAt === null
        ? null
        : Math.floor((now.getTime() - dueAt.getTime()) / DAY_MS),
    pushed_after_changes_requested:
      prUpdated === null || requestedAt === null
        ? null
        : prUpdated > requestedAt,
    latest_human_review_state: latestReview?.state ?? null,
    days_since_merge: daysSince(input.pr?.merged_at, now),
    days_since_assigned: daysSince(input.assignedDate, now),
    days_since_last_activity: daysSince(input.issueUpdatedAt, now),
    unanswered_reviewer_feedback: null,
    approved_by_reviewer: null,
    open_linked_bugs: null,
  };
}

// A production deploy is what makes a merged PR awaiting payment (due 7 days
// later); without one, awaiting_payment would claim money that is not owed.
export function paymentStatus(
  status: string,
  facts: TaskFacts,
  statusKeys: Set<string>,
  currentStatus: string
): string {
  const deployed = facts.production_deploy_at !== null;
  if (status === 'awaiting_payment' && !deployed) {
    return statusKeys.has('merged') ? 'merged' : currentStatus;
  }
  if (status === 'merged' && deployed && statusKeys.has('awaiting_payment')) {
    return 'awaiting_payment';
  }
  return status;
}

export interface ReviewerNote {
  user: string;
  body: string;
  created_at: string;
}

// Expensify's C+ reviewers rarely use "Request changes": they leave a
// COMMENTED review, inline comments or a PR comment. Feedback counts as open
// until the developer pushes or replies after it.
export function unansweredReviewerFeedback(input: {
  comments: GitHubComment[];
  reviews: GitHubReview[];
  developer: string;
  lastPushAt: string;
  isBot: (user: GitHubComment['user']) => boolean;
}): ReviewerNote[] {
  const dev = input.developer.toLowerCase();
  const notes = [
    ...input.comments.map((c) => ({
      user: c.user,
      body: c.body,
      at: c.created_at,
    })),
    ...input.reviews
      .filter((r) => r.body?.trim() && r.submitted_at)
      .map((r) => ({ user: r.user, body: r.body ?? '', at: r.submitted_at })),
  ];
  let cutoff = input.lastPushAt;
  for (const n of notes) {
    if (n.user.login.toLowerCase() === dev && n.at > cutoff) cutoff = n.at;
  }
  return notes
    .filter(
      (n) =>
        n.at > cutoff &&
        n.user.login.toLowerCase() !== dev &&
        !input.isBot(n.user)
    )
    .sort((a, b) => a.at.localeCompare(b.at))
    .map((n) => ({ user: n.user.login, body: n.body, created_at: n.at }));
}

const HOLD_LIFTED_RE =
  /\b(off hold|unhold|un-hold|no longer (on )?hold|remov(e|ed|ing) (the )?hold|taking (this|it) off hold|unblocked|no longer blocked)\b/i;
const HOLD_TITLE_RE = /\bhold\b/i;

// HOLD is set from context the sync often cannot see (Slack, a blocking PR),
// so leaving it needs explicit evidence after it was set, not an open PR.
export function holdLifted(input: {
  since: string;
  comments: GitHubComment[];
  events: GitHubEvent[];
}): boolean {
  return (
    input.comments.some(
      (c) => c.created_at > input.since && HOLD_LIFTED_RE.test(c.body)
    ) ||
    input.events.some(
      (e) =>
        e.event === 'renamed' &&
        e.created_at > input.since &&
        !!e.rename &&
        HOLD_TITLE_RE.test(e.rename.from) &&
        !HOLD_TITLE_RE.test(e.rename.to)
    )
  );
}

// A task in the Pending group (awaiting payment, submitted) has finished its
// work; the only way back into To do / In progress is a regression.
export function keepPending(
  current: string,
  suggested: string,
  groupOf: (key: string) => string | undefined
): string {
  if (groupOf(current) !== 'pending' || suggested === 'regression') {
    return suggested;
  }
  const to = groupOf(suggested);
  return to === 'todo' || to === 'in_progress' ? current : suggested;
}

// Any human reviewer other than the developer whose latest decisive review
// is APPROVED; a later COMMENTED review does not undo it.
export function approvedByReviewer(
  reviews: GitHubReview[],
  developer: string
): boolean {
  const dev = developer.toLowerCase();
  const latest = new Map<string, GitHubReview>();
  for (const r of reviews) {
    const who = r.user.login.toLowerCase();
    if (who === dev || r.state === 'COMMENTED') continue;
    const prev = latest.get(who);
    if (!prev || r.submitted_at > prev.submitted_at) latest.set(who, r);
  }
  return [...latest.values()].some((r) => r.state === 'APPROVED');
}

// An open bug QA filed against the merged PR outranks every in-flight status;
// a finished one (paid, wasted) stays finished.
export function regressionFromLinkedBugs(
  status: string,
  facts: TaskFacts,
  statusKeys: Set<string>,
  isComplete: (key: string) => boolean
): string {
  if (!facts.open_linked_bugs || !statusKeys.has('regression')) return status;
  return isComplete(status) ? status : 'regression';
}

// Expensify's bot names the C+ in an early comment ("Triggered auto
// assignment to Contributor-plus team member ... - @login"), which is
// usually outside the comment window the model is shown.
const CPLUS_ASSIGNMENT_RE =
  /contributor[- ]plus team member[^\n@]*@([a-z\d-]+)/gi;

export function reviewerAssigned(
  comments: { body: string }[],
  username: string
): boolean {
  const login = username.toLowerCase();
  return comments.some((c) =>
    [...c.body.matchAll(CPLUS_ASSIGNMENT_RE)].some(
      (m) => m[1].toLowerCase() === login
    )
  );
}

const BZ_POST_RES = [
  /^#+\s*BugZero Checklist/im,
  /^#+\s*No checklist (is )?needed/im,
];
const PRICE_TEMPLATE_RE = /^#+\s*Price increase request/im;
// Older free-text asks, before the C+ process doc's template. "amount" is left
// out: Expensify test steps say "increase the amount" all the time.
const PRICE_FREE_TEXT_RE =
  /(increase|bump|raise)\b.{0,40}\b(bounty|price|compensation)|(bounty|price|compensation)\b.{0,40}\b(increase|bump|raise)/i;

// freeTextSince is the production deploy: a free-text ask before it is about
// something else (no proposals yet, scope), not the post-regression request.
export function cplusPosts(
  comments: { body: string; created_at: string; user: { login: string } }[],
  username: string,
  freeTextSince: string | null = null
): { bz: string | null; price: string | null } {
  const login = username.toLowerCase();
  const own = comments
    .filter((c) => c.user.login.toLowerCase() === login)
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const isBz = (body: string) => BZ_POST_RES.some((re) => re.test(body));
  const isPrice = (c: { body: string; created_at: string }) =>
    PRICE_TEMPLATE_RE.test(c.body) ||
    (freeTextSince !== null &&
      c.created_at >= freeTextSince &&
      !isBz(c.body) &&
      PRICE_FREE_TEXT_RE.test(c.body));
  return {
    bz: own.find((c) => isBz(c.body))?.created_at ?? null,
    price: own.find(isPrice)?.created_at ?? null,
  };
}

// The answer is stored once, so only decide on positive evidence. A model
// "contributor" without the developer's own PR is usually "assigned, no PR
// visible", which is also what a review looks like.
export function decideRole(input: {
  reviewerAssigned: boolean;
  hasOwnPr: boolean;
  modelRole: string | undefined;
}): 'reviewer' | 'contributor' | undefined {
  if (input.reviewerAssigned && input.hasOwnPr) return undefined;
  if (input.reviewerAssigned) return 'reviewer';
  if (input.hasOwnPr) return 'contributor';
  return input.modelRole === 'reviewer' ? 'reviewer' : undefined;
}

// The reviewer's own latest decisive review. A later COMMENTED review is a
// note, not a change of mind, so it does not undo an approval.
export function myDecisiveReview(
  reviews: GitHubReview[],
  me: string
): 'APPROVED' | 'CHANGES_REQUESTED' | null {
  const login = me.toLowerCase();
  const mine = newest(
    reviews.filter(
      (r) =>
        r.user.login.toLowerCase() === login &&
        (r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED')
    ),
    (r) => r.submitted_at
  );
  return (mine?.state as 'APPROVED' | 'CHANGES_REQUESTED' | undefined) ?? null;
}

// The ball is with the reviewer when the author pushed or replied after the
// reviewer last spoke, or the reviewer has not said anything yet.
export function authorMovedSinceMyReview(input: {
  me: string;
  author: string;
  reviews: GitHubReview[];
  comments: GitHubComment[];
  lastPushAt: string | null;
}): boolean {
  const me = input.me.toLowerCase();
  const author = input.author.toLowerCase();
  const mineAt = [
    ...input.reviews
      .filter((r) => r.user.login.toLowerCase() === me)
      .map((r) => r.submitted_at),
    ...input.comments
      .filter((c) => c.user.login.toLowerCase() === me)
      .map((c) => c.created_at),
  ].filter(Boolean);
  if (mineAt.length === 0) return true;
  const myLast = mineAt.sort().at(-1)!;
  if (input.lastPushAt && input.lastPushAt > myLast) return true;
  return input.comments.some(
    (c) => c.user.login.toLowerCase() === author && c.created_at > myLast
  );
}

// Being named as someone else's replacement is not enough: a false wasted
// hides a task that still pays, so only the user's own unassign counts.
export function unassignedFrom(events: GitHubEvent[], me: string): boolean {
  const login = me.toLowerCase();
  let last: 'assigned' | 'unassigned' | null = null;
  let lastAt = '';
  for (const e of events) {
    if (e.event !== 'assigned' && e.event !== 'unassigned') continue;
    if (e.assignee?.login?.toLowerCase() !== login) continue;
    if (e.created_at >= lastAt) {
      last = e.event;
      lastAt = e.created_at;
    }
  }
  return last === 'unassigned';
}

// The C+ side of the flow. null leaves the model's answer standing.
export function reviewerStatus(
  input: {
    pr: { state: 'open' | 'closed'; merged: boolean } | null;
    issueOpen: boolean;
    unassigned: boolean;
    myReview: 'APPROVED' | 'CHANGES_REQUESTED' | null;
    authorMoved: boolean;
    openLinkedBugs: number | null;
    // A reviewer status the user added (e.g. Selected) says more about a
    // PR-less issue than Assigned does, so it stays until a PR appears.
    customStatus?: string;
  },
  statusKeys: Set<string>
): string | null {
  const pick = (key: string) => (statusKeys.has(key) ? key : null);
  if (input.unassigned) return pick('wasted');
  const pr =
    input.pr && (input.pr.merged || input.pr.state === 'open')
      ? input.pr
      : null;
  if (!pr) {
    return input.issueOpen ? (input.customStatus ?? pick('assigned')) : null;
  }
  if (pr.merged) {
    return input.openLinkedBugs ? pick('regression') : pick('merged');
  }
  if (input.myReview === 'APPROVED') return pick('approved');
  return input.authorMoved ? pick('review_due') : pick('waiting_on_author');
}
