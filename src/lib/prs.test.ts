import { describe, expect, it } from 'vitest';
import type { TaskPr } from '@/types/database';
import {
  addPr,
  currentPr,
  fixesIssue,
  isPrTask,
  mergePrs,
  paymentIssuePr,
  prList,
  removePr,
} from './prs';

const url = (n: number, repo = 'acme/app') =>
  `https://github.com/${repo}/pull/${n}`;
const pr = (n: number, state: TaskPr['state'], over = {}): TaskPr => ({
  url: url(n),
  title: `PR ${n}`,
  state,
  created_at: `2026-01-${String(n).padStart(2, '0')}T00:00:00Z`,
  ...over,
});
const urls = (list: TaskPr[]) => list.map((p) => p.url);

describe('fixesIssue', () => {
  const issue = { owner: 'Acme', repo: 'App', number: 12 };
  const template = (lines: string) =>
    `### Explanation of Change\nFollow-up to #12\n\n### Fixed Issues\n<!-- $ https://github.com/acme/app/issues/12 -->\n${lines}\n\n### Tests\n1. Open #12`;

  it('reads the Fixed Issues section', () => {
    expect(
      fixesIssue(
        template('$ https://github.com/acme/app/issues/12'),
        'acme/app',
        issue
      )
    ).toBe(true);
  });

  it('ignores a mention anywhere else in the template', () => {
    expect(
      fixesIssue(
        template('$ https://github.com/acme/app/issues/99'),
        'acme/app',
        issue
      )
    ).toBe(false);
  });

  it('ignores the proposal link inside the section', () => {
    expect(
      fixesIssue(
        template(
          '$ https://github.com/acme/app/issues/99\nPROPOSAL: https://github.com/acme/app/issues/12#issuecomment-1'
        ),
        'acme/app',
        issue
      )
    ).toBe(false);
  });

  it('does not take a longer number for the issue', () => {
    expect(
      fixesIssue(
        template('$ https://github.com/acme/app/issues/123'),
        'acme/app',
        issue
      )
    ).toBe(false);
  });

  it('falls back to closing keywords without the section', () => {
    expect(fixesIssue('Fixes #12', 'acme/app', issue)).toBe(true);
    expect(fixesIssue('Closes acme/app#12', 'acme/lib', issue)).toBe(true);
    expect(fixesIssue('See #12', 'acme/app', issue)).toBe(false);
    expect(fixesIssue(null, 'acme/app', issue)).toBe(false);
  });

  it('reads a bare number as the PR’s own repo', () => {
    expect(fixesIssue('Fixes #12', 'acme/lib', issue)).toBe(false);
  });
});

describe('currentPr', () => {
  it('starts with the newest open PR, then merged, then closed', () => {
    const all = [pr(1, 'merged'), pr(2, 'open'), pr(3, 'closed')];
    expect(currentPr(all, null)).toBe(url(2));
    expect(currentPr([all[0], all[2]], null)).toBe(url(1));
    expect(currentPr([all[2]], null)).toBe(url(3));
    expect(currentPr([], null)).toBeNull();
  });

  it('keeps an open PR when a newer one is open too', () => {
    expect(currentPr([pr(1, 'open'), pr(2, 'open')], url(1))).toBe(url(1));
  });

  it('moves from a merged PR to a newer open one only', () => {
    expect(currentPr([pr(2, 'merged'), pr(3, 'open')], url(2))).toBe(url(3));
    expect(currentPr([pr(2, 'merged'), pr(1, 'open')], url(2))).toBe(url(2));
    expect(currentPr([pr(2, 'merged'), pr(3, 'merged')], url(2))).toBe(url(2));
  });

  it('leaves a closed PR for one that is not', () => {
    expect(currentPr([pr(1, 'merged'), pr(2, 'closed')], url(2))).toBe(url(1));
    expect(currentPr([pr(2, 'closed')], url(2))).toBe(url(2));
  });

  it('never picks a removed PR', () => {
    expect(
      currentPr([pr(1, 'merged'), pr(2, 'open', { removed: true })], url(1))
    ).toBe(url(1));
  });

  it('keeps a PR the list does not know', () => {
    expect(currentPr([pr(1, 'open')], url(9))).toBe(url(9));
  });
});

describe('mergePrs', () => {
  it('updates states, keeps hand-added PRs and adds new ones', () => {
    const byHand = pr(5, null, { title: null, created_at: null });
    const merged = mergePrs(
      [pr(1, 'open'), byHand],
      [pr(1, 'merged'), pr(2, 'open')]
    );
    expect(merged).toEqual([pr(1, 'merged'), byHand, pr(2, 'open')]);
  });

  it('keeps a PR removed', () => {
    expect(
      mergePrs([pr(1, 'open', { removed: true })], [pr(1, 'merged')])
    ).toEqual([pr(1, 'merged', { removed: true })]);
  });

  it('matches links whatever their case or suffix', () => {
    const stored = pr(1, 'open', {
      url: 'https://github.com/Acme/App/pull/1/files',
    });
    expect(mergePrs([stored], [pr(1, 'merged')])).toHaveLength(1);
  });
});

describe('prList', () => {
  it('puts the current PR first and the rest newest first', () => {
    const prs = [pr(1, 'merged'), pr(3, 'closed'), pr(2, 'merged')];
    expect(urls(prList({ pr_url: url(2), prs }))).toEqual([
      url(2),
      url(3),
      url(1),
    ]);
  });

  it('shows the current PR before the sync has listed any', () => {
    expect(prList({ pr_url: url(2), prs: [] })).toEqual([
      { url: url(2), title: null, state: null, created_at: null },
    ]);
    expect(prList({ pr_url: null, prs: [] })).toEqual([]);
  });

  it('works on a row without the column', () => {
    expect(
      prList({ pr_url: null, prs: undefined as unknown as TaskPr[] })
    ).toEqual([]);
  });

  it('hides removed PRs', () => {
    expect(
      prList({ pr_url: null, prs: [pr(1, 'merged', { removed: true })] })
    ).toEqual([]);
  });
});

describe('editing the list', () => {
  const task = { pr_url: url(2), prs: [pr(1, 'merged'), pr(2, 'merged')] };

  it('makes a newer added PR the current one', () => {
    const next = addPr(task, url(7));
    expect(next?.pr_url).toBe(url(7));
    expect(next?.prs).toHaveLength(3);
  });

  it('keeps the current PR when an older one is added', () => {
    expect(addPr({ ...task, prs: [pr(2, 'merged')] }, url(1))?.pr_url).toBe(
      url(2)
    );
  });

  it('restores a removed PR', () => {
    const removed = removePr(task, url(1));
    expect(urls(prList(removed))).toEqual([url(2)]);
    expect(urls(prList(addPr(removed, url(1))!))).toEqual([url(2), url(1)]);
  });

  it('moves to another PR when the current one is removed', () => {
    expect(removePr(task, url(2)).pr_url).toBe(url(1));
    expect(removePr({ pr_url: url(2), prs: [] }, url(2)).pr_url).toBeNull();
  });

  it('rejects a link that is not a PR', () => {
    expect(addPr(task, 'https://github.com/acme/app/issues/3')).toBeNull();
  });
});

describe('paymentIssuePr', () => {
  it('reads the PR number with and without the due date', () => {
    expect(
      paymentIssuePr(
        '[Due for payment 2026-12-16] Payment issue for E/App PR#108585'
      )
    ).toBe(108585);
    expect(paymentIssuePr('Payment issue for E/App PR#104074')).toBe(104074);
  });

  it('is null for any other title', () => {
    expect(paymentIssuePr('[$250] Fix PR#12 crash')).toBeNull();
  });
});

describe('isPrTask', () => {
  const task = (issue_url: string, issue_title: string | null = null) => ({
    issue_url,
    issue_title,
  });

  it('is a row linked to a PR, or to the payment issue that replaced it', () => {
    expect(isPrTask(task(url(7)))).toBe(true);
    expect(
      isPrTask(
        task(
          'https://github.com/acme/app/issues/900',
          'Payment issue for E/App PR#7'
        )
      )
    ).toBe(true);
  });

  it('is not an issue, nor a comment on a PR', () => {
    expect(isPrTask(task('https://github.com/acme/app/issues/7'))).toBe(false);
    expect(isPrTask(task(`${url(7)}#issuecomment-3`))).toBe(false);
  });
});
