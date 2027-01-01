import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSyncGraph, type TaskUpdate } from './graph';
import type { Task, TaskPr, UserStatus } from '@/types/database';

const ISSUE = '/repos/acme/app/issues/1';
const PR = '/repos/acme/private/pulls/2';
const FOLLOW_UP = '/repos/acme/private/pulls/3';
const FOLLOW_UP_URL = 'https://github.com/acme/private/pull/3';

const statuses = [
  { key: 'assigned', label: 'Assigned', group_name: 'todo' },
  { key: 'in_review', label: 'In review', group_name: 'in_progress' },
  { key: 'wasted', label: 'Wasted', group_name: 'complete' },
  { key: 'review_due', group_name: 'in_progress', role: 'reviewer' },
  { key: 'waiting_on_author', group_name: 'in_progress', role: 'reviewer' },
] as unknown as UserStatus[];

const task = (over: Partial<Task> = {}) =>
  ({
    id: 't1',
    issue_url: 'https://github.com/acme/app/issues/1',
    pr_url: 'https://github.com/acme/private/pull/2',
    status: 'in_review',
    is_reviewer: null,
    last_synced_at: null,
    status_changed_at: '2026-01-01T00:00:00Z',
    ...over,
  }) as Task;

const issue = {
  number: 1,
  title: 'Bug',
  state: 'open',
  labels: [],
  assignees: [{ login: 'someone' }],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z',
  closed_at: null,
  body: 'Broken',
};

// Help Wanted removed with someone else assigned is the lost-bounty signal.
const events = [
  {
    event: 'unlabeled',
    label: { name: 'Help Wanted' },
    actor: { login: 'bot' },
    created_at: '2026-01-02T00:00:00Z',
  },
];

const openPr = {
  number: 2,
  title: 'Fix',
  state: 'open',
  html_url: 'https://github.com/acme/private/pull/2',
  user: { login: 'author' },
  merged: false,
  merged_at: null,
  draft: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-02T00:00:00Z',
  head: { sha: 'abc' },
  mergeable: true,
  mergeable_state: 'clean',
};

function stubGithub(
  prStatus: number,
  pr: object = {},
  issueExtra: object = {},
  crossReferenced: object[] = []
) {
  vi.stubGlobal('fetch', async (url: string) => {
    const path = url.replace('https://api.github.com', '').split('?')[0];
    if (path === '/graphql') {
      return Response.json({
        data: {
          repository: {
            issue: {
              timelineItems: {
                nodes: crossReferenced.map((source) => ({ source })),
              },
            },
          },
        },
      });
    }
    if (path === FOLLOW_UP) {
      return Response.json({ ...openPr, number: 3, html_url: FOLLOW_UP_URL });
    }
    if (path === PR || (prStatus !== 200 && path.startsWith(PR))) {
      return Response.json(pr, { status: prStatus });
    }
    if (path.includes('/commits/')) {
      return Response.json({ commit: {}, check_runs: [], statuses: [] });
    }
    if (path === ISSUE) return Response.json({ ...issue, ...issueExtra });
    if (path === `${ISSUE}/events`) return Response.json(events);
    return Response.json([]);
  });
}

async function sync(
  t: Task,
  answer: Record<string, unknown> = {},
  onParent?: (taskId: string, parent: string) => Promise<void>,
  onPrs?: (taskId: string, prs: TaskPr[]) => Promise<void>
) {
  const updates: TaskUpdate[] = [];
  const prompts: string[] = [];
  const result = await createSyncGraph().invoke({
    tasks: [t],
    githubToken: 'token',
    analyze: async (_system: string, user: string) => {
      prompts.push(user);
      return JSON.stringify({
        suggestedStatus: 'in_review',
        confidence: 0.9,
        summary: 'Waiting',
        ...answer,
      });
    },
    onUpdate: async (u: TaskUpdate) => {
      updates.push(u);
    },
    onProgress: async () => {},
    onParent,
    onPrs,
    decide: null,
    jevMode: 'off',
    gateThreshold: 0.3,
    onJev: () => {},
    skipped: [],
    githubUsername: 'dev',
    userStatuses: statuses,
    currentIndex: 0,
    updates: [],
    errors: [],
  });
  return { updates, prompts, errors: result.errors };
}

describe('a linked PR the token cannot read', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('syncs the task from its issue', async () => {
    stubGithub(404);
    const { updates, errors } = await sync(task());
    expect(errors).toEqual([]);
    expect(updates).toHaveLength(1);
  });

  it('tells the model the PR is unreadable, not missing', async () => {
    stubGithub(404);
    const { prompts } = await sync(task());
    expect(prompts[0]).toContain('could not be read');
    expect(prompts[0]).not.toContain('the developer has no PR');
  });

  it('leaves the role undecided, since the PR author is unknown', async () => {
    stubGithub(404);
    const { updates } = await sync(task(), { role: 'reviewer' });
    expect(updates[0].role).toBeUndefined();
  });

  it('does not move a reviewed task back to assigned', async () => {
    stubGithub(404);
    const { updates } = await sync(task({ is_reviewer: true }));
    expect(updates[0].suggestedStatus).toBe('in_review');
  });

  it('still reports other GitHub failures', async () => {
    stubGithub(500);
    const { updates, errors } = await sync(task());
    expect(updates).toEqual([]);
    expect(errors[0]).toContain('GitHub API error: 500');
  });
});

describe('whose move a PR under review is', () => {
  afterEach(() => vi.unstubAllGlobals());
  const reviewing = task({ is_reviewer: true, status: 'waiting_on_author' });

  it('is mine on a ready PR I have not reviewed', async () => {
    stubGithub(200, openPr);
    const { updates } = await sync(reviewing);
    expect(updates[0].suggestedStatus).toBe('review_due');
  });

  it("stays the author's while the PR is a draft", async () => {
    stubGithub(200, { ...openPr, draft: true });
    const { updates, prompts } = await sync(reviewing);
    expect(updates[0].suggestedStatus).toBe('waiting_on_author');
    expect(prompts[0]).toContain("Whose move on the PR: **the PR author's**");
    expect(prompts[0]).toContain('still a draft');
  });
});

describe('the parent of a sub-issue', () => {
  afterEach(() => vi.unstubAllGlobals());

  const parentsOf = async (t: Task, extra: object) => {
    stubGithub(200, openPr, extra);
    const parents: [string, string][] = [];
    await sync(t, {}, async (id, parent) => {
      parents.push([id, parent]);
    });
    return parents;
  };
  const parent_issue_url = 'https://api.github.com/repos/Acme/App/issues/7';

  it('is reported when the row has none yet', async () => {
    expect(await parentsOf(task(), { parent_issue_url })).toEqual([
      ['t1', 'acme/app#7'],
    ]);
  });

  it('is left alone on a row the user detached', async () => {
    expect(
      await parentsOf(task({ parent_issue: '' }), { parent_issue_url })
    ).toEqual([]);
  });

  it('is not reported for an issue without one', async () => {
    expect(await parentsOf(task(), { parent_issue_url: null })).toEqual([]);
  });
});

describe('several PRs for one issue', () => {
  afterEach(() => vi.unstubAllGlobals());

  const FIXES = 'Fixes https://github.com/acme/app/issues/1';
  const ref = (number: number, over: object = {}) => ({
    url: `https://github.com/acme/private/pull/${number}`,
    title: `PR ${number}`,
    state: 'MERGED',
    createdAt: `2026-01-0${number}T00:00:00Z`,
    body: FIXES,
    author: { login: 'author' },
    ...over,
  });

  const run = async (refs: object[], pr: object = openPr, t = task()) => {
    stubGithub(200, pr, {}, refs);
    const lists: TaskPr[][] = [];
    const { updates } = await sync(t, {}, undefined, async (_id, prs) => {
      lists.push(prs);
    });
    return { prs: lists[0]?.map((p) => [p.url.at(-1), p.state]), updates };
  };

  it('lists the PRs by the same author that fix the issue', async () => {
    const { prs } = await run([
      ref(2, { state: 'OPEN' }),
      ref(4),
      ref(5, { body: 'Related to https://github.com/acme/app/issues/1' }),
      ref(6, { author: { login: 'someone-else' } }),
    ]);
    expect(prs).toEqual([
      ['2', 'open'],
      ['4', 'merged'],
    ]);
  });

  it('follows a newer open PR once the tracked one is merged', async () => {
    const merged = { ...openPr, state: 'closed', merged: true };
    const { updates } = await run([ref(2), ref(3, { state: 'OPEN' })], merged);
    expect(updates[0].pr_url).toBe(FOLLOW_UP_URL);
  });

  it('stays on the tracked PR when the newer one is merged too', async () => {
    const { updates } = await run([ref(2), ref(3)]);
    expect(updates[0].pr_url).not.toBe(FOLLOW_UP_URL);
  });
});
