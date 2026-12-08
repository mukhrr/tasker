import { describe, expect, it } from 'vitest';
import {
  owedPosts,
  statusesForRole,
  taskRole,
  turnOf,
  whoseTurn,
} from './role';

describe('taskRole', () => {
  it('treats only true as reviewer', () => {
    expect(taskRole({ is_reviewer: true })).toBe('reviewer');
    expect(taskRole({ is_reviewer: false })).toBe('contributor');
    expect(taskRole({ is_reviewer: null })).toBe('contributor');
  });
});

describe('whoseTurn', () => {
  it('reads the reviewer statuses', () => {
    expect(whoseTurn('assigned', 'reviewer')).toBe('me');
    expect(whoseTurn('review_due', 'reviewer')).toBe('me');
    expect(whoseTurn('waiting_on_author', 'reviewer')).toBe('author');
    expect(whoseTurn('approved', 'reviewer')).toBe('merge');
    expect(whoseTurn('paid', 'reviewer')).toBeNull();
  });

  it('makes an owed post my turn', () => {
    expect(
      whoseTurn('awaiting_payment', 'reviewer', { bz: true, price: false })
    ).toBe('me');
    expect(
      whoseTurn('waiting_on_author', 'reviewer', { bz: false, price: false })
    ).toBe('author');
  });

  it('has no turn for committer tasks', () => {
    expect(whoseTurn('review_due', 'contributor')).toBeNull();
  });
});

describe('statusesForRole', () => {
  const s = (key: string, role: 'both' | 'contributor' | 'reviewer') => ({
    key,
    role,
  });
  const all = [
    s('promising', 'contributor'),
    s('assigned', 'both'),
    s('review_due', 'reviewer'),
    s('paid', 'both'),
  ];

  it('lists a tab its own statuses and the shared ones', () => {
    expect(statusesForRole(all, 'contributor').map((x) => x.key)).toEqual([
      'promising',
      'assigned',
      'paid',
    ]);
    expect(statusesForRole(all, 'reviewer').map((x) => x.key)).toEqual([
      'assigned',
      'review_due',
      'paid',
    ]);
  });

  it('keeps the current status even when it belongs to the other tab', () => {
    expect(
      statusesForRole(all, 'reviewer', 'promising').map((x) => x.key)
    ).toContain('promising');
  });
});

describe('owedPosts', () => {
  const base = {
    status: 'awaiting_payment',
    additional_bugs_fixed: 0,
    payment_date: null,
    bz_posted_at: null,
    price_comment_posted_at: null,
  };
  const today = '2026-12-10';

  it('owes BZ on a reviewer row awaiting payment', () => {
    expect(owedPosts(base, 'reviewer', today)).toEqual({
      bz: true,
      price: false,
    });
  });

  it('owes nothing once BZ is posted or on other statuses', () => {
    expect(
      owedPosts(
        { ...base, bz_posted_at: '2026-12-01T00:00:00Z' },
        'reviewer',
        today
      ).bz
    ).toBe(false);
    expect(owedPosts({ ...base, status: 'paid' }, 'reviewer', today).bz).toBe(
      false
    );
  });

  it('owes the price comment from 2 days before the payment date', () => {
    const extra = { ...base, additional_bugs_fixed: 2 };
    expect(
      owedPosts({ ...extra, payment_date: '2026-12-13' }, 'reviewer', today)
        .price
    ).toBe(false);
    expect(
      owedPosts({ ...extra, payment_date: '2026-12-12' }, 'reviewer', today)
        .price
    ).toBe(true);
    expect(
      owedPosts(
        { ...extra, payment_date: '2027-01-01' },
        'reviewer',
        '2026-12-30'
      ).price
    ).toBe(true);
    expect(
      owedPosts({ ...extra, payment_date: '2026-12-05' }, 'reviewer', today)
        .price
    ).toBe(true);
    expect(
      owedPosts({ ...extra, payment_date: null }, 'reviewer', today).price
    ).toBe(false);
  });

  it('owes no price comment without extra bugs', () => {
    expect(
      owedPosts({ ...base, payment_date: '2026-12-01' }, 'reviewer', today)
        .price
    ).toBe(false);
  });

  it('owes nothing on contributor rows', () => {
    expect(
      owedPosts(
        { ...base, additional_bugs_fixed: 1, payment_date: '2026-12-01' },
        'contributor',
        today
      )
    ).toEqual({ bz: false, price: false });
  });
});

describe('turnOf', () => {
  const task = {
    is_reviewer: true,
    archived: false,
    status: 'awaiting_payment',
    additional_bugs_fixed: 0,
    payment_date: null,
    bz_posted_at: null,
    price_comment_posted_at: null,
  };

  it('counts an owed post as my turn, as the Your turn filter needs', () => {
    expect(turnOf(task, '2026-12-10')).toBe('me');
  });

  it('ignores owed posts on archived rows', () => {
    expect(turnOf({ ...task, archived: true }, '2026-12-10')).toBeNull();
  });
});
