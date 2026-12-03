import { describe, expect, it } from 'vitest';
import {
  bracketPart,
  groupAdjacent,
  hiddenPartners,
  linkPlan,
  unlinkPlan,
  type Linkable,
} from './link-groups';

const t = (id: string, link_group: string | null = null): Linkable => ({
  id,
  link_group,
});

describe('linkPlan', () => {
  it('uses the new id when no selected row is linked', () => {
    expect(linkPlan([t('a'), t('b')], ['a', 'b'], 'new')).toEqual({
      ids: ['a', 'b'],
      group: 'new',
    });
  });

  it('reuses an existing group', () => {
    const all = [t('a'), t('b', 'g1'), t('c', 'g1')];
    const plan = linkPlan(all, ['a', 'b'], 'new');
    expect(plan.group).toBe('g1');
    expect(plan.ids.sort()).toEqual(['a', 'b', 'c']);
  });

  it('merges two groups, including unselected members', () => {
    const all = [t('a', 'g1'), t('b', 'g1'), t('c', 'g2'), t('d', 'g2')];
    const plan = linkPlan(all, ['a', 'c'], 'new');
    expect(plan.group).toBe('g1');
    expect(plan.ids.sort()).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('unlinkPlan', () => {
  it('clears the partner left alone in a group of two', () => {
    const all = [t('a', 'g1'), t('b', 'g1'), t('c')];
    expect(unlinkPlan(all, ['a']).sort()).toEqual(['a', 'b']);
  });

  it('leaves a group that still has two members', () => {
    const all = [t('a', 'g1'), t('b', 'g1'), t('c', 'g1')];
    expect(unlinkPlan(all, ['a'])).toEqual(['a']);
  });

  it('skips selected rows that are not linked', () => {
    expect(unlinkPlan([t('a'), t('b', 'g1'), t('c', 'g1')], ['a'])).toEqual(
      []
    );
  });
});

describe('groupAdjacent', () => {
  it('pulls group members up to the first one, keeping order', () => {
    const rows = [t('a', 'g1'), t('b'), t('c', 'g2'), t('d', 'g1'), t('e', 'g2')];
    expect(groupAdjacent(rows).map((r) => r.id)).toEqual([
      'a',
      'd',
      'b',
      'c',
      'e',
    ]);
  });
});

describe('bracketPart', () => {
  const rows = [t('a', 'g1'), t('b', 'g1'), t('c', 'g1'), t('d'), t('e', 'g2')];

  it('marks first, middle and last of a run', () => {
    expect(bracketPart(rows, 0)).toBe('first');
    expect(bracketPart(rows, 1)).toBe('middle');
    expect(bracketPart(rows, 2)).toBe('last');
  });

  it('returns null for unlinked rows and lone visible members', () => {
    expect(bracketPart(rows, 3)).toBeNull();
    expect(bracketPart(rows, 4)).toBeNull();
  });
});

describe('hiddenPartners', () => {
  it('counts group members that are not visible', () => {
    const all = [t('a', 'g1'), t('b', 'g1'), t('c', 'g1'), t('d')];
    expect(hiddenPartners(all, new Set(['a', 'b']), all[0])).toBe(1);
    expect(hiddenPartners(all, new Set(['d']), all[3])).toBe(0);
  });
});
