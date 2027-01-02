import { describe, expect, it } from 'vitest';
import type { UserStatus } from '@/types/database';
import { parentSuggestion } from './family';

const statuses = [
  { key: 'assigned', group_name: 'todo' },
  { key: 'hold', group_name: 'todo' },
  { key: 'reviewing', group_name: 'in_progress' },
  { key: 'awaiting_payment', group_name: 'pending' },
] as UserStatus[];

const PR = 'https://github.com/acme/app/pull/5';
const idle = { status: 'assigned', pr_url: null };
const withPr = { status: 'assigned', pr_url: PR };
const parent = (status: string, issue_url?: string) => ({
  status,
  issue_url: issue_url ?? 'https://github.com/acme/app/issues/1',
  issue_title: null,
});

describe('parentSuggestion', () => {
  it('moves an assigned parent to review once a sub-issue has a PR', () => {
    expect(
      parentSuggestion(parent('assigned'), 'assigned', [idle, withPr], statuses)
    ).toBe('reviewing');
  });

  it('counts a sub-issue that is already in progress', () => {
    expect(
      parentSuggestion(
        parent('assigned'),
        'assigned',
        [{ status: 'reviewing', pr_url: null }],
        statuses
      )
    ).toBe('reviewing');
  });

  it('leaves the parent while no sub-issue has started', () => {
    expect(
      parentSuggestion(
        parent('assigned'),
        'assigned',
        [idle, { status: 'hold', pr_url: null }],
        statuses
      )
    ).toBe('assigned');
  });

  it('never sends a started parent back to assigned', () => {
    expect(
      parentSuggestion(parent('reviewing'), 'assigned', [withPr], statuses)
    ).toBe('reviewing');
  });

  it('keeps any other suggestion', () => {
    expect(
      parentSuggestion(
        parent('reviewing'),
        'awaiting_payment',
        [withPr],
        statuses
      )
    ).toBe('awaiting_payment');
  });

  it('does nothing for a task without sub-issues', () => {
    expect(
      parentSuggestion(parent('reviewing'), 'assigned', [], statuses)
    ).toBe('assigned');
  });

  it('does nothing when the taxonomy has no reviewing status', () => {
    expect(
      parentSuggestion(
        parent('assigned'),
        'assigned',
        [withPr],
        statuses.slice(0, 2)
      )
    ).toBe('assigned');
  });

  it('reads the status of a PR from the PR itself', () => {
    const first = parent('assigned', 'https://github.com/acme/app/pull/1');
    expect(parentSuggestion(first, 'assigned', [withPr], statuses)).toBe(
      'assigned'
    );
  });
});
