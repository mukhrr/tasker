import { describe, it, expect } from 'vitest';
import {
  discoverAssigned,
  linkedIssueNumbers,
  newHits,
  newReviewHits,
  recentAssignment,
  recentReviewRequest,
  searchCutoff,
  type DiscoveryDeps,
  type NewTask,
} from './discover';
import type { GitHubEvent } from '@/types/github';

const hit = (number: number, over = {}) => ({
  html_url: `https://github.com/Expensify/App/issues/${number}`,
  title: `Issue ${number}`,
  number,
  ...over,
});

const row = (over = {}) => ({
  id: 'task-1',
  archived: false,
  issue_url: 'https://github.com/Expensify/App/issues/1',
  repo_owner: 'Expensify',
  repo_name: 'App',
  issue_number: 1,
  ...over,
});

const assigned = (login: string, created_at: string) =>
  ({ event: 'assigned', created_at, assignee: { login } }) as GitHubEvent;

const NOW = new Date('2026-11-18T10:00:00Z');

describe('newHits', () => {
  it('keeps an issue that has no row', () => {
    expect(newHits([hit(2)], [row()])).toEqual([hit(2)]);
  });

  it('drops an issue already tracked by its columns', () => {
    expect(newHits([hit(1)], [row()])).toEqual([]);
  });

  it('drops an issue tracked only by a markdown link with empty columns', () => {
    const existing = row({
      issue_url:
        '[https://github.com/Expensify/App/issues/1](https://github.com/Expensify/App/issues/1)',
      repo_owner: null,
      repo_name: null,
      issue_number: null,
    });
    expect(newHits([hit(1)], [existing])).toEqual([]);
  });

  it('matches owner and repo case-insensitively', () => {
    const existing = row({ repo_owner: 'expensify', repo_name: 'app' });
    expect(newHits([hit(1)], [existing])).toEqual([]);
  });

  it('drops pull requests', () => {
    expect(newHits([hit(2, { pull_request: {} })], [])).toEqual([]);
  });

  it('drops an issue when a comment on it is the tracked link', () => {
    const viaComment = row({
      issue_url: 'https://github.com/Expensify/App/issues/1#issuecomment-555',
    });
    expect(newHits([hit(1)], [viaComment])).toEqual([]);
  });

  it('drops an issue an earlier sync already added', () => {
    expect(
      newHits([hit(2)], [], ['https://github.com/expensify/app/issues/2'])
    ).toEqual([]);
  });
});

describe('recentAssignment', () => {
  it('returns the latest assignment of the user', () => {
    const events = [
      assigned('mukhrr', '2026-11-06T00:00:00Z'),
      assigned('mukhrr', '2026-11-15T00:00:00Z'),
    ];
    expect(recentAssignment(events, 'mukhrr', NOW)).toBe(
      '2026-11-15T00:00:00Z'
    );
  });

  it('is null when the latest assignment is older than 14 days', () => {
    const events = [assigned('mukhrr', '2026-11-03T00:00:00Z')];
    expect(recentAssignment(events, 'mukhrr', NOW)).toBeNull();
  });

  it("ignores someone else's assignment", () => {
    const events = [assigned('other', '2026-11-15T00:00:00Z')];
    expect(recentAssignment(events, 'mukhrr', NOW)).toBeNull();
  });

  it('matches the username case-insensitively', () => {
    const events = [assigned('Mukhrr', '2026-11-15T00:00:00Z')];
    expect(recentAssignment(events, 'mukhrr', NOW)).toBe(
      '2026-11-15T00:00:00Z'
    );
  });
});

describe('searchCutoff', () => {
  it('is the date 14 days back', () => {
    expect(searchCutoff(NOW)).toBe('2026-11-04');
  });
});

describe('discoverAssigned', () => {
  const status = { key: 'assigned', group_name: 'todo' as const };
  const setup = (over: Partial<DiscoveryDeps> = {}) => {
    const inserted: NewTask[] = [];
    const deps: DiscoveryDeps = {
      search: async () => [hit(2), hit(3)],
      searchReviews: async () => [],
      assignees: async () => [],
      relink: async () => {},
      moveSubs: async () => {},
      events: async () => [assigned('mukhrr', '2026-11-15T00:00:00Z')],
      trackedRows: async () => [row()],
      offeredUrls: async () => [],
      insert: async (task) => {
        inserted.push(task);
        return `id-${task.issue_number}`;
      },
      ...over,
    };
    return { deps, inserted };
  };
  const run = (
    deps: DiscoveryDeps,
    assignedStatus: typeof status | undefined
  ) => discoverAssigned(deps, { username: 'mukhrr', assignedStatus, now: NOW });

  it('inserts each new issue as assigned with its assignment date', async () => {
    const { deps, inserted } = setup({ search: async () => [hit(2)] });

    const result = await run(deps, status);

    expect(inserted).toEqual([
      {
        issue_url: 'https://github.com/Expensify/App/issues/2',
        issue_title: 'Issue 2',
        repo_owner: 'Expensify',
        repo_name: 'App',
        issue_number: 2,
        status: 'assigned',
        status_group: 'todo',
        assigned_date: '2026-11-15T00:00:00Z',
        note: 'Added by sync',
      },
    ]);
    expect(result).toEqual({
      discovered: [
        {
          taskId: 'id-2',
          issue_url: 'https://github.com/Expensify/App/issues/2',
          issue_title: 'Issue 2',
        },
      ],
      errors: [],
    });
  });

  it('stores the parent of a new sub-issue', async () => {
    const { deps, inserted } = setup({
      search: async () => [
        hit(2, {
          parent_issue_url:
            'https://api.github.com/repos/Expensify/App/issues/1',
        }),
      ],
    });

    await run(deps, status);

    expect(inserted[0].parent_issue).toBe('expensify/app#1');
  });

  it('adds nothing and reports once when there is no assigned status', async () => {
    const { deps, inserted } = setup();

    const result = await run(deps, undefined);

    expect(inserted).toEqual([]);
    expect(result.errors).toHaveLength(1);
  });

  it('still adds the other issues when one of them cannot be read', async () => {
    const { deps, inserted } = setup({
      events: async (_owner, _repo, number) => {
        if (number === 2) throw new Error('GitHub API error: 502');
        return [assigned('mukhrr', '2026-11-15T00:00:00Z')];
      },
    });

    const result = await run(deps, status);

    expect(inserted.map((t) => t.issue_number)).toEqual([3]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain('issues/2');
  });

  it('reports a failed search instead of throwing', async () => {
    const { deps, inserted } = setup({
      search: async () => {
        throw new Error('rate limited');
      },
    });

    const result = await run(deps, status);

    expect(inserted).toEqual([]);
    expect(result.errors[0]).toContain('rate limited');
  });

  it('skips an issue assigned more than 14 days ago', async () => {
    const { deps, inserted } = setup({
      events: async () => [assigned('mukhrr', '2026-10-01T00:00:00Z')],
    });

    await run(deps, status);

    expect(inserted).toEqual([]);
  });
});

const pr = (number: number, over = {}) => ({
  html_url: `https://github.com/Expensify/App/pull/${number}`,
  title: `PR ${number}`,
  number,
  pull_request: {},
  ...over,
});

const requested = (login: string, created_at: string) =>
  ({
    event: 'review_requested',
    created_at,
    requested_reviewer: { login },
  }) as GitHubEvent;

describe('newReviewHits', () => {
  it('drops a PR listed on an issue row', () => {
    const listed = row({
      prs: [{ url: 'https://github.com/Expensify/App/pull/7' }],
    });
    expect(newReviewHits([pr(7)], [listed])).toEqual([]);
  });

  it('keeps a PR that has no row', () => {
    expect(newReviewHits([pr(7)], [row()])).toEqual([pr(7)]);
  });

  it('drops a PR that is a row of its own', () => {
    const own = row({ issue_url: 'https://github.com/expensify/app/pull/7' });
    expect(newReviewHits([pr(7)], [own])).toEqual([]);
  });

  it('drops a PR that is the pr_url of an issue row', () => {
    const issue = row({ pr_url: 'https://github.com/Expensify/App/pull/7' });
    expect(newReviewHits([pr(7)], [issue])).toEqual([]);
  });

  it('keeps a PR when only a comment on it is tracked', () => {
    const lead = row({
      issue_url: 'https://github.com/Expensify/App/pull/7#issuecomment-5',
    });
    expect(newReviewHits([pr(7)], [lead])).toEqual([pr(7)]);
  });

  it('drops a PR an earlier sync already added and a repeated hit', () => {
    expect(
      newReviewHits(
        [pr(7), pr(8), pr(8)],
        [],
        ['https://github.com/Expensify/App/pull/7']
      )
    ).toEqual([pr(8)]);
  });
});

describe('recentReviewRequest', () => {
  it('returns the latest request for the user', () => {
    const events = [
      requested('mukhrr', '2026-11-10T00:00:00Z'),
      requested('other', '2026-11-16T00:00:00Z'),
      requested('Mukhrr', '2026-11-15T00:00:00Z'),
    ];
    expect(recentReviewRequest(events, 'mukhrr', NOW)).toBe(
      '2026-11-15T00:00:00Z'
    );
  });

  it('is null when the request is older than 14 days', () => {
    const events = [requested('mukhrr', '2026-11-01T00:00:00Z')];
    expect(recentReviewRequest(events, 'mukhrr', NOW)).toBeNull();
  });
});

describe('linkedIssueNumbers', () => {
  it('lists each issue of the same repo once', () => {
    const body =
      '$ https://github.com/Expensify/App/issues/50\n' +
      'PROPOSAL: https://github.com/Expensify/App/issues/50#issuecomment-1\n' +
      'https://github.com/Expensify/Expensify/issues/9';
    expect(linkedIssueNumbers(body, 'expensify', 'app')).toEqual([50]);
  });

  it('is empty without a body', () => {
    expect(linkedIssueNumbers(null, 'Expensify', 'App')).toEqual([]);
  });
});

describe('discoverAssigned, review requests', () => {
  const status = { key: 'assigned', group_name: 'in_progress' as const };
  const setup = (over: Partial<DiscoveryDeps> = {}) => {
    const inserted: NewTask[] = [];
    const relinked: unknown[] = [];
    const regrouped: string[] = [];
    const deps: DiscoveryDeps = {
      search: async () => [],
      searchReviews: async () => [pr(7)],
      assignees: async () => [],
      relink: async (id, to) => {
        relinked.push({ id, ...to });
      },
      moveSubs: async (from, to) => {
        regrouped.push(`${from} -> ${to}`);
      },
      events: async () => [requested('mukhrr', '2026-11-15T00:00:00Z')],
      trackedRows: async () => [],
      offeredUrls: async () => [],
      insert: async (task) => {
        inserted.push(task);
        return `id-${task.issue_number}`;
      },
      ...over,
    };
    return { deps, inserted, relinked, regrouped };
  };
  const run = (deps: DiscoveryDeps) =>
    discoverAssigned(deps, {
      username: 'mukhrr',
      assignedStatus: status,
      now: NOW,
    });

  it('adds a requested PR as a reviewer task dated at the request', async () => {
    const { deps, inserted } = setup();

    const result = await run(deps);

    expect(inserted).toEqual([
      {
        issue_url: 'https://github.com/Expensify/App/pull/7',
        issue_title: 'PR 7',
        repo_owner: 'Expensify',
        repo_name: 'App',
        issue_number: 7,
        status: 'assigned',
        status_group: 'in_progress',
        assigned_date: '2026-11-15T00:00:00Z',
        note: 'Added by sync: review requested',
        is_reviewer: true,
      },
    ]);
    expect(result.discovered.map((d) => d.taskId)).toEqual(['id-7']);
  });

  it('skips a PR whose linked issue is assigned to the user', async () => {
    const { deps, inserted } = setup({
      searchReviews: async () => [
        pr(7, { body: '$ https://github.com/Expensify/App/issues/50' }),
      ],
      assignees: async () => ['Mukhrr'],
    });

    await run(deps);

    expect(inserted).toEqual([]);
  });

  it('adds a PR whose linked issue is assigned to someone else', async () => {
    const { deps, inserted } = setup({
      searchReviews: async () => [
        pr(7, { body: '$ https://github.com/Expensify/App/issues/50' }),
      ],
      assignees: async () => ['author'],
    });

    await run(deps);

    expect(inserted).toHaveLength(1);
  });

  it('skips a PR the user reviewed without being asked', async () => {
    const { deps, inserted } = setup({ events: async () => [] });

    await run(deps);

    expect(inserted).toEqual([]);
  });

  it('still adds assigned issues when the review search fails', async () => {
    const { deps, inserted } = setup({
      search: async () => [hit(2)],
      events: async () => [assigned('mukhrr', '2026-11-15T00:00:00Z')],
      searchReviews: async () => {
        throw new Error('rate limited');
      },
    });

    const result = await run(deps);

    expect(inserted.map((t) => t.issue_number)).toEqual([2]);
    expect(result.errors[0]).toContain('rate limited');
  });

  const paymentHit = hit(900, {
    title: '[Due for payment 2026-12-16] Payment issue for E/App PR#7',
  });
  const reviewRow = (over = {}) =>
    row({
      id: 'task-7',
      issue_url: 'https://github.com/Expensify/App/pull/7',
      issue_number: 7,
      pr_url: null,
      archived: false,
      note: 'Added by sync: review requested',
      ...over,
    });

  it('moves the review row to its payment issue instead of adding one', async () => {
    const { deps, inserted, relinked } = setup({
      search: async () => [paymentHit],
      searchReviews: async () => [pr(7)],
      trackedRows: async () => [reviewRow()],
    });

    const result = await run(deps);

    expect(inserted).toEqual([]);
    expect(relinked).toEqual([
      {
        id: 'task-7',
        issue_url: 'https://github.com/Expensify/App/issues/900',
        issue_title: paymentHit.title,
        repo_owner: 'Expensify',
        repo_name: 'App',
        issue_number: 900,
        pr_url: 'https://github.com/Expensify/App/pull/7',
        note: 'Added by sync: review requested\nFrom PR review: https://github.com/Expensify/App/pull/7',
      },
    ]);
    expect(result.discovered.map((d) => d.taskId)).toEqual(['task-7']);
  });

  it('moves the PRs under a review row along with it', async () => {
    const { deps, regrouped } = setup({
      search: async () => [paymentHit],
      trackedRows: async () => [reviewRow()],
    });

    await run(deps);

    expect(regrouped).toEqual(['expensify/app#7 -> expensify/app#900']);
  });

  it('never relinks a row for an ordinary assigned issue', async () => {
    const { deps, inserted, relinked } = setup({
      search: async () => [hit(2)],
      searchReviews: async () => [],
      events: async () => [assigned('mukhrr', '2026-11-15T00:00:00Z')],
      trackedRows: async () => [row(), reviewRow()],
    });

    await run(deps);

    expect(relinked).toEqual([]);
    expect(inserted.map((t) => t.issue_number)).toEqual([2]);
  });

  it('adds the payment issue as usual when the review row is archived', async () => {
    const { deps, inserted, relinked } = setup({
      search: async () => [paymentHit],
      searchReviews: async () => [],
      events: async () => [assigned('mukhrr', '2026-11-15T00:00:00Z')],
      trackedRows: async () => [reviewRow({ archived: true })],
    });

    await run(deps);

    expect(relinked).toEqual([]);
    expect(inserted.map((t) => t.issue_number)).toEqual([900]);
  });
});
