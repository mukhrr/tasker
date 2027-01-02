import { describe, expect, it } from 'vitest';
import type { Task, UserStatus } from '@/types/database';
import {
  addCandidates,
  familyRows,
  familySummary,
  familyTab,
  familyTurn,
  filterFamilies,
  groupAmount,
  groupFamilies,
  matchedTasks,
  nestPlan,
  payableTasks,
  taskNoun,
  topLevelTasks,
  withSubIssues,
} from './families';

const statuses = [
  { key: 'assigned', label: 'Assigned', group_name: 'todo' },
  { key: 'changes_required', label: 'Changes Required', group_name: 'todo' },
  { key: 'hold', label: 'HOLD', group_name: 'todo' },
  { key: 'review_due', label: 'Review due', group_name: 'todo' },
  { key: 'regression', label: 'Regression', group_name: 'todo' },
  { key: 'reviewing', label: 'On Review', group_name: 'in_progress' },
  {
    key: 'waiting_on_author',
    label: 'Waiting on author',
    group_name: 'in_progress',
  },
  { key: 'approved', label: 'Approved', group_name: 'in_progress' },
  { key: 'merged', label: 'Merged', group_name: 'in_progress' },
  { key: 'awaiting_payment', label: 'Awaiting Payment', group_name: 'pending' },
  { key: 'paid', label: 'Paid', group_name: 'complete' },
] as UserStatus[];

const issue = (number: number, over: Partial<Task> = {}) =>
  ({
    id: `t${number}`,
    issue_url: `https://github.com/Acme/App/issues/${number}`,
    repo_owner: 'Acme',
    repo_name: 'App',
    issue_number: number,
    parent_issue: null,
    archived: false,
    status: 'assigned',
    amount: null,
    pr_url: null,
    ...over,
  }) as Task;

const sub = (number: number, over: Partial<Task> = {}) =>
  issue(number, { parent_issue: 'acme/app#1', ...over });

const pr = (number: number, over: Partial<Task> = {}) =>
  issue(number, {
    issue_url: `https://github.com/Acme/App/pull/${number}`,
    is_reviewer: true,
    ...over,
  });

const subPr = (number: number, over: Partial<Task> = {}) =>
  pr(number, { parent_issue: 'acme/app#1', ...over });

const shape = (tasks: Task[]) =>
  groupFamilies(tasks).map((f) => [f.root.id, f.subs.map((s) => s.id)]);

describe('groupFamilies', () => {
  it('nests sub-issues under their parent, whichever row comes first', () => {
    expect(shape([sub(2), issue(1), sub(3), issue(9)])).toEqual([
      ['t1', ['t2', 't3']],
      ['t9', []],
    ]);
  });

  it('leaves a row alone when its parent is not a row', () => {
    expect(shape([sub(2)])).toEqual([['t2', []]]);
  });

  it('leaves a detached row alone', () => {
    expect(shape([issue(1), sub(2, { parent_issue: '' })])).toEqual([
      ['t1', []],
      ['t2', []],
    ]);
  });

  it('flattens deeper levels under the top parent', () => {
    expect(
      shape([issue(1), sub(2), issue(3, { parent_issue: 'acme/app#2' })])
    ).toEqual([['t1', ['t2', 't3']]]);
  });

  it('keeps archived and live rows apart', () => {
    expect(shape([issue(1), sub(2, { archived: true })])).toEqual([
      ['t1', []],
      ['t2', []],
    ]);
  });

  it('keeps every row of a cycle visible', () => {
    expect(shape([issue(1, { parent_issue: 'acme/app#2' }), sub(2)])).toEqual([
      ['t1', []],
      ['t2', []],
    ]);
  });

  it('ignores a row that names itself as its parent', () => {
    expect(
      shape([issue(1, { parent_issue: 'acme/app#1' }), sub(2), sub(3)])
    ).toEqual([['t1', ['t2', 't3']]]);
  });

  it('nests under a PR whose row has no number of its own', () => {
    const bare = { repo_owner: null, repo_name: null, issue_number: null };
    expect(shape([pr(1, bare), subPr(2)])).toEqual([['t1', ['t2']]]);
  });
});

describe('what counts once', () => {
  const tasks = [issue(1, { amount: 1000 }), sub(2), sub(3, { amount: 50 })];

  it('counts a family as its parent', () => {
    expect(topLevelTasks(tasks).map((t) => t.id)).toEqual(['t1']);
  });

  it('keeps a sub-issue that carries its own money', () => {
    expect(payableTasks(tasks).map((t) => t.id)).toEqual(['t1', 't3']);
  });

  it('keeps every PR of a PR group, since each is paid on its own', () => {
    expect(payableTasks([pr(1), subPr(2)]).map((t) => t.id)).toEqual([
      't1',
      't2',
    ]);
  });
});

describe('PR groups', () => {
  const family = (root: Task, subs: Task[] = []) => ({ root, subs });
  const paymentIssue = (over: Partial<Task> = {}) =>
    issue(900, {
      is_reviewer: true,
      issue_title:
        '[Due for payment 2027-01-18] Payment issue for E/App PR#111300',
      status: 'awaiting_payment',
      bz_posted_at: '2027-01-10T00:00:00Z',
      ...over,
    });

  describe('familyTab', () => {
    it('stays with the PR that is furthest behind', () => {
      const merged = pr(1, { status: 'merged' });
      expect(
        familyTab(
          family(merged, [subPr(2, { status: 'approved' }), subPr(3)]),
          statuses
        )
      ).toBe('todo');
      expect(
        familyTab(
          family(merged, [subPr(2, { status: 'awaiting_payment' })]),
          statuses
        )
      ).toBe('in_progress');
    });

    it('keeps the rule once the first PR became its payment issue', () => {
      expect(
        familyTab(
          family(paymentIssue(), [subPr(2, { status: 'approved' })]),
          statuses
        )
      ).toBe('in_progress');
    });

    it('leaves the tab of a parent issue to the parent', () => {
      expect(
        familyTab(family(issue(1, { status: 'reviewing' }), [sub(2)]), statuses)
      ).toBe('in_progress');
    });

    it('puts an archived family under Archived', () => {
      expect(familyTab(family(pr(1, { archived: true })), statuses)).toBe(
        'archived'
      );
    });
  });

  describe('familySummary', () => {
    it('counts the first PR too and says what is left to review', () => {
      expect(
        familySummary(
          family(pr(1, { status: 'merged' }), [
            subPr(2, { status: 'review_due' }),
            subPr(3),
            subPr(4, { status: 'approved' }),
            subPr(5, { status: 'waiting_on_author' }),
            subPr(6, { status: 'hold' }),
            subPr(7, { status: 'hold' }),
          ]),
          statuses
        )
      ).toEqual({
        done: 1,
        total: 7,
        toReview: 2,
        attention: [],
        rest: ['1 approved', '1 waiting on author', '2 on HOLD'],
      });
    });

    it('has nothing to review in a group of own PRs', () => {
      const own = { is_reviewer: false };
      expect(
        familySummary(family(pr(1, own), [subPr(2, own)]), statuses).toReview
      ).toBe(0);
    });
  });

  describe('familyTurn', () => {
    const turnIds = (f: ReturnType<typeof family>) => {
      const { turn, tasks } = familyTurn(f);
      return [turn, tasks.map((t) => t.id)];
    };

    it('is mine while any PR waits for me, and names those', () => {
      expect(
        turnIds(
          family(pr(1, { status: 'merged' }), [
            subPr(2, { status: 'review_due' }),
            subPr(3),
            subPr(4, { status: 'approved' }),
          ])
        )
      ).toEqual(['me', ['t2', 't3']]);
    });

    it('falls back to the author, then to the merge', () => {
      const merged = pr(1, { status: 'merged' });
      const approved = subPr(2, { status: 'approved' });
      const waiting = subPr(3, { status: 'waiting_on_author' });
      expect(familyTurn(family(merged, [approved, waiting])).turn).toBe(
        'author'
      );
      expect(familyTurn(family(merged, [approved])).turn).toBe('merge');
      expect(turnIds(family(merged))).toEqual([null, []]);
    });

    it('is the turn of the parent alone for a parent issue', () => {
      const parent = issue(1, { is_reviewer: true, status: 'approved' });
      expect(turnIds(family(parent, [sub(2, { is_reviewer: true })]))).toEqual([
        'merge',
        ['t1'],
      ]);
    });
  });

  describe('groupAmount', () => {
    it('adds up the PRs once one under the first has an amount', () => {
      expect(
        groupAmount(
          family(pr(1, { amount: 175 }), [subPr(2, { amount: 250 }), subPr(3)])
        )
      ).toBe(425);
      expect(
        groupAmount(family(pr(1, { amount: 175 }), [subPr(2)]))
      ).toBeNull();
    });

    it('is not shown for a parent issue', () => {
      expect(
        groupAmount(family(issue(1), [sub(2, { amount: 50 })]))
      ).toBeNull();
    });
  });

  it('lists what to review first, then from furthest behind, HOLD last', () => {
    const rows = familyRows(
      filterFamilies(
        groupFamilies([
          pr(1, { status: 'merged' }),
          subPr(2, { status: 'merged' }),
          subPr(3, { status: 'approved' }),
          subPr(4),
          subPr(5, { status: 'hold' }),
          subPr(6, { status: 'hold' }),
          subPr(7, { status: 'review_due' }),
          subPr(8, { status: 'regression' }),
        ]),
        null
      ),
      new Set(['t1']),
      new Set(),
      statuses
    );
    expect(rows.map((r) => (r.kind === 'hold' ? 'hold' : r.task.id))).toEqual([
      't1',
      't8',
      't4',
      't7',
      't3',
      't2',
      'hold',
    ]);
  });

  it('names rows by what they are', () => {
    expect(taskNoun([pr(1)])).toBe('PR');
    expect(taskNoun([pr(1), paymentIssue()])).toBe('PRs');
    expect(taskNoun([issue(1), issue(2)])).toBe('issues');
    expect(taskNoun([issue(1), pr(2)])).toBe('tasks');
  });
});

describe('addCandidates', () => {
  const ids = (tasks: Task[], root: Task) => {
    const found = addCandidates(tasks, root);
    return {
      similar: found.similar.map((t) => t.id),
      others: found.others.map((t) => t.id),
    };
  };
  const first = pr(1, {
    issue_title: 'Send one request when approving selected reports',
  });

  it('puts rows with a similar title first', () => {
    const tasks = [
      pr(4, { issue_title: "Reveal Concierge drafts with the server's HTML" }),
      pr(3, {
        issue_title:
          '[HOLD Auth PR 28570, Web-E PRs 60277 and 60269] Send one request when rejecting selected expenses or reports',
      }),
      pr(2, {
        issue_title: 'Send one request when unholding selected expenses',
      }),
      first,
    ];
    expect(ids(tasks, first)).toEqual({
      similar: ['t3', 't2'],
      others: ['t4'],
    });
  });

  it('offers only free, live rows of the same role', () => {
    const tasks = [
      first,
      subPr(2),
      pr(3, { archived: true }),
      issue(4),
      pr(5, { status_group: 'complete' }),
      pr(6, { issue_title: null }),
    ];
    expect(ids(tasks, first)).toEqual({ similar: [], others: ['t6'] });
  });

  it('does not call payment issues similar for sharing their wording', () => {
    const title = (n: number) => `Payment issue for E/App PR#${n}`;
    const root = pr(1, { issue_title: title(7) });
    expect(ids([root, pr(2, { issue_title: title(8) })], root).similar).toEqual(
      []
    );
  });
});

describe('familySummary', () => {
  it('counts merged, pending and complete sub-issues as done', () => {
    const s = familySummary(
      {
        root: issue(1),
        subs: [
          sub(2, { status: 'merged' }),
          sub(3, { status: 'awaiting_payment' }),
          sub(4, { status: 'paid' }),
          sub(5, { status: 'reviewing' }),
          sub(6, { status: 'hold' }),
          sub(7, { status: 'hold' }),
          sub(8),
        ],
      },
      statuses
    );
    expect(s).toEqual({
      done: 3,
      total: 7,
      toReview: 0,
      attention: [],
      rest: ['1 on review', '2 on HOLD'],
    });
  });

  it('flags sub-issues that need changes', () => {
    const attention = (subs: Task[]) =>
      familySummary({ root: issue(1), subs }, statuses).attention;
    const one = [sub(2, { status: 'changes_required' })];
    expect(attention(one)).toEqual(['1 needs changes']);
    expect(attention([...one, sub(3, { status: 'changes_required' })])).toEqual(
      ['2 need changes']
    );
  });
});

describe('filterFamilies', () => {
  const families = groupFamilies([
    issue(1, { amount: 1000, issue_title: 'Swipe' }),
    sub(2, { issue_title: 'Spend tabs' }),
    sub(3, { issue_title: 'Inbox' }),
    issue(9, { issue_title: 'Other' }),
  ]);
  const has = (q: string) => (t: Task) => !!t.issue_title?.includes(q);

  it('keeps everything when nothing is filtered', () => {
    const views = filterFamilies(families, null);
    expect(views.map((v) => [v.root.id, v.matched])).toEqual([
      ['t1', null],
      ['t9', null],
    ]);
    expect(matchedTasks(views, null).map((t) => t.id)).toEqual([
      't1',
      't2',
      't3',
      't9',
    ]);
  });

  it('shows the parent with only the sub-issues that match', () => {
    const views = filterFamilies(families, has('Spend'));
    expect(views).toHaveLength(1);
    expect(views[0].matched?.map((t) => t.id)).toEqual(['t2']);
  });

  it('does not count a parent that is only there for context', () => {
    const views = filterFamilies(families, has('Spend'));
    expect(matchedTasks(views, has('Spend')).map((t) => t.id)).toEqual(['t2']);
  });

  it('keeps a family whose parent alone matches closed', () => {
    const views = filterFamilies(families, has('Swipe'));
    expect(views[0].matched).toBeNull();
  });

  it('says whether the parent matched along with its sub-issues', () => {
    const [both] = filterFamilies(families, (t) => t.id !== 't3');
    const [subOnly] = filterFamilies(families, has('Spend'));
    expect([both.rootMatched, subOnly.rootMatched]).toEqual([true, false]);
  });
});

describe('familyRows', () => {
  const tasks = [
    issue(1),
    sub(7, { status: 'hold' }),
    sub(6, { status: 'hold' }),
    sub(5),
    sub(4, { status: 'reviewing' }),
    sub(3, { status: 'merged' }),
    sub(2, { status: 'changes_required' }),
    issue(9),
  ];
  const rows = (
    open: string[],
    hold: string[] = [],
    filter: ((t: Task) => boolean) | null = null
  ) =>
    familyRows(
      filterFamilies(groupFamilies(tasks), filter),
      new Set(open),
      new Set(hold),
      statuses
    ).map((r) =>
      r.kind === 'hold' ? `hold:${r.count}` : `${r.kind}:${r.task.id}`
    );

  it('shows only parents while closed', () => {
    expect(rows([])).toEqual(['task:t1', 'task:t9']);
  });

  it('orders by attention, then progress, and folds HOLD', () => {
    expect(rows(['t1'])).toEqual([
      'task:t1',
      'sub:t2',
      'sub:t3',
      'sub:t4',
      'sub:t5',
      'hold:2',
      'task:t9',
    ]);
  });

  it('lists HOLD rows under the button once opened', () => {
    expect(rows(['t1'], ['t1']).slice(5, 8)).toEqual([
      'hold:2',
      'sub:t6',
      'sub:t7',
    ]);
  });

  it('opens a filtered family without folding its matches', () => {
    expect(rows([], [], (t) => t.status === 'hold')).toEqual([
      'task:t1',
      'sub:t6',
      'sub:t7',
    ]);
  });

  it('marks the last line of a family', () => {
    const list = familyRows(
      filterFamilies(groupFamilies(tasks), null),
      new Set(['t1']),
      new Set(),
      statuses
    );
    expect(list.map((r) => r.kind !== 'task' && r.last)).toEqual([
      false,
      false,
      false,
      false,
      false,
      true,
      false,
    ]);
  });

  it('does not fold when every sub-issue is on HOLD', () => {
    const all = familyRows(
      filterFamilies(
        groupFamilies([
          issue(1),
          sub(2, { status: 'hold' }),
          sub(3, { status: 'hold' }),
        ]),
        null
      ),
      new Set(['t1']),
      new Set(),
      statuses
    );
    expect(all.map((r) => r.kind)).toEqual(['task', 'sub', 'sub']);
  });
});

describe('editing a family', () => {
  const tasks = [issue(1), sub(2), sub(3), issue(9)];

  it('adds the sub-issues of a parent to an archive', () => {
    expect(withSubIssues(tasks, ['t1', 't9'])).toEqual([
      't1',
      't9',
      't2',
      't3',
    ]);
    expect(withSubIssues(tasks, ['t2'])).toEqual(['t2']);
  });

  it('nests the other selected rows under the chosen parent', () => {
    expect(nestPlan(tasks, ['t1', 't9'], 't1')).toEqual({
      ids: ['t9'],
      parent: 'acme/app#1',
    });
  });

  it('refuses a parent that sits under one of the selected rows', () => {
    expect(nestPlan(tasks, ['t1', 't2'], 't2')).toBeNull();
  });
});
