import { describe, expect, it } from 'vitest';
import type { Task, UserStatus } from '@/types/database';
import {
  familyRows,
  familySummary,
  filterFamilies,
  groupFamilies,
  matchedTasks,
  nestPlan,
  payableTasks,
  topLevelTasks,
  withSubIssues,
} from './families';

const statuses = [
  { key: 'assigned', label: 'Assigned', group_name: 'todo' },
  { key: 'changes_required', label: 'Changes Required', group_name: 'todo' },
  { key: 'hold', label: 'HOLD', group_name: 'todo' },
  { key: 'reviewing', label: 'On Review', group_name: 'in_progress' },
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
});

describe('what counts once', () => {
  const tasks = [issue(1, { amount: 1000 }), sub(2), sub(3, { amount: 50 })];

  it('counts a family as its parent', () => {
    expect(topLevelTasks(tasks).map((t) => t.id)).toEqual(['t1']);
  });

  it('keeps a sub-issue that carries its own money', () => {
    expect(payableTasks(tasks).map((t) => t.id)).toEqual(['t1', 't3']);
  });
});

describe('familySummary', () => {
  it('counts merged, pending and complete sub-issues as done', () => {
    const s = familySummary(
      [
        sub(2, { status: 'merged' }),
        sub(3, { status: 'awaiting_payment' }),
        sub(4, { status: 'paid' }),
        sub(5, { status: 'reviewing' }),
        sub(6, { status: 'hold' }),
        sub(7, { status: 'hold' }),
        sub(8),
      ],
      statuses
    );
    expect(s).toEqual({
      done: 3,
      total: 7,
      attention: [],
      rest: ['1 on review', '2 on HOLD'],
    });
  });

  it('flags sub-issues that need changes', () => {
    const one = [sub(2, { status: 'changes_required' })];
    expect(familySummary(one, statuses).attention).toEqual(['1 needs changes']);
    expect(
      familySummary([...one, sub(3, { status: 'changes_required' })], statuses)
        .attention
    ).toEqual(['2 need changes']);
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
