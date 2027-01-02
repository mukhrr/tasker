import { describe, expect, it } from 'vitest';
import type { Task, UserStatus } from '@/types/database';
import {
  COLOR_NAMES,
  STATUS_COLORS,
  countActiveIssues,
  getAttentionScore,
  getStaleRowBg,
  getStatusTotals,
  getTabCounts,
  getTabTotal,
  isPaymentOverdue,
  getReviewerTotal,
} from './status';

const now = new Date(2026, 10, 2, 15, 0);

describe('isPaymentOverdue', () => {
  it('flags an unpaid task whose payment date is before today', () => {
    expect(isPaymentOverdue('2026-10-27', 'pending', now)).toBe(true);
  });

  it('does not flag a payment due today or later', () => {
    expect(isPaymentOverdue('2026-11-02', 'pending', now)).toBe(false);
    expect(isPaymentOverdue('2026-11-05', 'pending', now)).toBe(false);
  });

  it('ignores completed tasks and missing dates', () => {
    expect(isPaymentOverdue('2026-10-27', 'complete', now)).toBe(false);
    expect(isPaymentOverdue(null, 'pending', now)).toBe(false);
  });
});

describe('getStatusTotals', () => {
  const status = (
    key: string,
    group_name: UserStatus['group_name'],
    position: number
  ) =>
    ({
      key,
      label: key.toUpperCase(),
      color: 'blue',
      group_name,
      position,
    }) as UserStatus;

  const statuses = [
    status('paid', 'complete', 0),
    status('review', 'pending', 1),
    status('awaiting', 'pending', 0),
    status('wip', 'in_progress', 0),
  ];

  it('sums per status in group and position order', () => {
    const totals = getStatusTotals(
      [
        { status: 'paid', amount: 250 },
        { status: 'review', amount: 100 },
        { status: 'awaiting', amount: 500 },
        { status: 'paid', amount: 750 },
      ],
      statuses
    );
    expect(totals.map((t) => [t.key, t.amount])).toEqual([
      ['awaiting', 500],
      ['review', 100],
      ['paid', 1000],
    ]);
  });

  it('skips statuses with no amount', () => {
    const totals = getStatusTotals(
      [
        { status: 'wip', amount: null },
        { status: 'paid', amount: 0 },
        { status: 'review', amount: 100 },
      ],
      statuses
    );
    expect(totals.map((t) => t.key)).toEqual(['review']);
  });

  it('keeps a status missing from the taxonomy so the parts add up', () => {
    const totals = getStatusTotals([{ status: 'gone', amount: 50 }], statuses);
    expect(totals).toEqual([
      { key: 'gone', label: 'gone', color: 'gray', amount: 50 },
    ]);
  });
});

describe('tab counts and totals', () => {
  const statuses = [
    { key: 'assigned', group_name: 'todo' },
    { key: 'review_due', group_name: 'todo' },
    { key: 'changes_required', group_name: 'todo' },
    { key: 'hold', group_name: 'todo' },
    { key: 'merged', group_name: 'in_progress' },
    { key: 'submit', group_name: 'pending' },
    { key: 'paid', group_name: 'complete' },
  ] as UserStatus[];
  const task = (
    status: string,
    over: Partial<
      Pick<Task, 'amount' | 'archived' | 'status_group' | 'issue_url'>
    > = {}
  ) => ({
    status,
    amount: 100,
    archived: false,
    status_group: 'todo' as const,
    issue_url: 'https://github.com/o/r/issues/1',
    ...over,
  });

  it('counts each tab, with archived tasks only under Archived', () => {
    expect(
      getTabCounts([
        'todo',
        'in_progress',
        'archived',
        'pending',
        'complete',
        'complete',
      ])
    ).toEqual({
      all: 5,
      todo: 1,
      in_progress: 1,
      pending: 1,
      complete: 2,
      archived: 1,
    });
  });

  it('counts paid tasks only where the tab is about them', () => {
    const tasks = [
      task('submit', { amount: 250 }),
      task('merged', { amount: null }),
      task('paid', { amount: 1000 }),
    ];
    expect(getTabTotal(tasks, statuses, 'all')).toBe(250);
    // A PR group waits in Pending until its last PR is paid.
    expect(getTabTotal(tasks, statuses, 'pending')).toBe(250);
    expect(getTabTotal([tasks[2]], statuses, 'complete')).toBe(1000);
    expect(getTabTotal(tasks, statuses, 'archived')).toBe(1250);
  });

  it('counts in-progress issues and the to-do ones that need work', () => {
    expect(
      countActiveIssues(
        [
          task('merged'),
          task('assigned'),
          task('review_due'),
          task('changes_required'),
          task('hold'),
          task('submit'),
          task('paid'),
          task('merged', { archived: true }),
          task('assigned', { archived: true }),
        ],
        statuses
      )
    ).toBe(4);
  });

  it('leaves PR and PR-comment rows out of the active issues', () => {
    const pr = 'https://github.com/o/r/pull/2';
    expect(
      countActiveIssues(
        [
          task('merged'),
          task('merged', { issue_url: pr }),
          task('assigned', { issue_url: `${pr}#issuecomment-3` }),
        ],
        statuses
      )
    ).toBe(1);
  });

  it('uses the stored group until the taxonomy has loaded', () => {
    expect(
      countActiveIssues([task('merged', { status_group: 'in_progress' })], [])
    ).toBe(1);
  });
});

describe('getStaleRowBg', () => {
  const statuses = [
    { key: 'wip', group_name: 'in_progress', color: 'blue' },
    { key: 'review', group_name: 'pending', color: 'blue' },
    { key: 'paid', group_name: 'complete', color: 'blue' },
  ] as UserStatus[];
  const longAgo = '2020-01-01T00:00:00Z';

  it('highlights a stale in-progress row', () => {
    expect(getStaleRowBg(statuses, 'wip', longAgo)).not.toBe('');
  });

  it('never highlights a pending row, however long it sat', () => {
    expect(getStaleRowBg(statuses, 'review', longAgo)).toBe('');
  });

  it('never highlights a completed row', () => {
    expect(getStaleRowBg(statuses, 'paid', longAgo)).toBe('');
  });
});

describe('getAttentionScore', () => {
  const longAgo = '2020-01-01T00:00:00Z';
  const row = (payment_date: string | null, status_changed_at = longAgo) => ({
    status: 'x',
    status_changed_at,
    payment_date,
  });

  it('ranks pending by missed payment date, not by time in status', () => {
    expect(
      getAttentionScore(row('2026-11-01'), 'pending', now)
    ).toBeGreaterThan(0);
    expect(getAttentionScore(row('2026-11-02'), 'pending', now)).toBeLessThan(
      0
    );
    expect(getAttentionScore(row(null), 'pending', now)).toBe(-Infinity);
  });

  it('ranks other groups by whichever is more overdue', () => {
    expect(getAttentionScore(row(null), 'todo', now)).toBeGreaterThan(0);
    expect(
      getAttentionScore(
        row('2026-10-01', new Date().toISOString()),
        'todo',
        now
      )
    ).toBeGreaterThan(0);
  });

  it('never ranks done tasks', () => {
    expect(getAttentionScore(row('2026-10-01'), 'complete', now)).toBe(
      -Infinity
    );
  });
});

describe('getReviewerTotal', () => {
  it('sums only tasks marked as a review', () => {
    expect(
      getReviewerTotal([
        { amount: 175, is_reviewer: true },
        { amount: 250, is_reviewer: false },
        { amount: 300, is_reviewer: null },
        { amount: null, is_reviewer: true },
        { amount: 125, is_reviewer: true },
      ])
    ).toBe(300);
  });
});

describe('STATUS_COLORS', () => {
  it('offers sixteen colours', () => {
    expect(COLOR_NAMES).toEqual([
      'gray',
      'yellow',
      'green',
      'red',
      'blue',
      'purple',
      'pink',
      'orange',
      'amber',
      'lime',
      'emerald',
      'teal',
      'cyan',
      'indigo',
      'fuchsia',
      'rose',
    ]);
  });

  it('gives every colour a dot, a badge and a row tint of its own hue', () => {
    for (const name of COLOR_NAMES) {
      const c = STATUS_COLORS[name];
      expect(c.dot).toBe(`bg-${name}-500`);
      expect(c.badge).toContain(`bg-${name}-100`);
      expect(c.rowBg).toContain(`bg-${name}-500/8`);
    }
  });
});
