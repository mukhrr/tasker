import { describe, it, expect } from 'vitest';
import {
  assignedDateToWrite,
  postedToWrite,
  reviewerToWrite,
  paymentDateToWrite,
  userSetStatus,
} from './manual';
import type { Task } from '@/types/database';

const task = (over: Partial<Task>) =>
  ({
    created_at: '2026-09-01T00:00:00Z',
    status_changed_at: '2026-09-01T00:00:00Z',
    updated_at: '2026-09-01T00:00:00Z',
    last_synced_at: null,
    ...over,
  }) as Task;

describe('userSetStatus', () => {
  it('ignores the trigger stamping updated_at just after the sync wrote', () => {
    expect(
      userSetStatus(
        task({
          last_synced_at: '2026-09-28T06:53:39.380Z',
          status_changed_at: '2026-05-15T17:28:12Z',
          updated_at: '2026-09-28T06:53:39.417Z',
        })
      )
    ).toBe(false);
  });

  it('treats a status the sync itself set as not manual', () => {
    const at = '2026-09-28T06:53:39.380Z';
    expect(
      userSetStatus(task({ last_synced_at: at, status_changed_at: at }))
    ).toBe(false);
  });

  it('sees a status changed by hand after the last sync', () => {
    expect(
      userSetStatus(
        task({
          last_synced_at: '2026-09-28T06:53:39Z',
          status_changed_at: '2026-09-28T09:00:00Z',
        })
      )
    ).toBe(true);
  });

  it('does not treat a note edit as a status edit', () => {
    expect(
      userSetStatus(
        task({
          last_synced_at: '2026-09-28T06:53:39Z',
          updated_at: '2026-09-28T09:00:00Z',
        })
      )
    ).toBe(false);
  });

  it('still protects a status set on a never-synced task', () => {
    expect(
      userSetStatus(task({ status_changed_at: '2026-09-02T00:00:00Z' }))
    ).toBe(true);
  });
});

describe('paymentDateToWrite', () => {
  it('keeps a date already on the task', () => {
    expect(
      paymentDateToWrite({ payment_date: '2026-11-20' }, '2026-05-15')
    ).toBeNull();
  });

  it('fills an empty date', () => {
    expect(paymentDateToWrite({ payment_date: null }, '2026-05-15')).toBe(
      '2026-05-15'
    );
  });

  it('writes nothing without a suggestion', () => {
    expect(paymentDateToWrite({ payment_date: null }, undefined)).toBeNull();
  });
});

describe('assignedDateToWrite', () => {
  it('keeps a date the row already has', () => {
    expect(
      assignedDateToWrite({ assigned_date: '2026-11-15' }, '2026-03-01')
    ).toBeNull();
  });

  it('fills an empty date', () => {
    expect(assignedDateToWrite({ assigned_date: null }, '2026-03-01')).toBe(
      '2026-03-01'
    );
  });
});

describe('reviewerToWrite', () => {
  const undecided = { is_reviewer: null };

  it('marks an undecided task the model calls a review', () => {
    expect(reviewerToWrite(undecided, 'reviewer')).toBe(true);
  });

  it('marks an undecided task the model calls a contribution', () => {
    expect(reviewerToWrite(undecided, 'contributor')).toBe(false);
  });

  it.each(['unknown', 'maintainer', '', null, undefined])(
    'writes nothing for the role %s',
    (role) => {
      expect(reviewerToWrite(undecided, role)).toBeNull();
    }
  );

  it('keeps a badge the user turned off', () => {
    expect(reviewerToWrite({ is_reviewer: false }, 'reviewer')).toBeNull();
  });

  it('keeps a badge that is already on', () => {
    expect(reviewerToWrite({ is_reviewer: true }, 'contributor')).toBeNull();
  });
});

describe('postedToWrite', () => {
  it('writes a found post into an empty column', () => {
    expect(postedToWrite(null, '2026-12-01T10:00:00Z')).toBe(
      '2026-12-01T10:00:00Z'
    );
  });

  it('never overwrites a set value', () => {
    expect(
      postedToWrite('2026-11-30T00:00:00Z', '2026-12-01T10:00:00Z')
    ).toBeNull();
  });

  it.each([null, undefined])(
    'writes nothing when nothing was found (%s)',
    (found) => {
      expect(postedToWrite(null, found)).toBeNull();
    }
  );
});
