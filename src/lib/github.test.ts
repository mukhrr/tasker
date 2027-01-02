import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchAllIssueEvents,
  issueRef,
  parseTaskUrl,
  searchAssignedIssues,
  shortRef,
} from './github';

const respond = (body: unknown) =>
  Promise.resolve({ ok: true, json: () => Promise.resolve(body) });

const page = (n: number, event = 'labeled') =>
  Array.from({ length: n }, (_, i) => ({ id: i, event }));

afterEach(() => vi.unstubAllGlobals());

describe('fetchAllIssueEvents', () => {
  it('reads past the first 100 events', async () => {
    const late = { id: 999, event: 'assigned', assignee: { login: 'mukhrr' } };
    const fetchMock = vi.fn((url: string) =>
      respond(url.includes('page=2') ? [late] : page(100))
    );
    vi.stubGlobal('fetch', fetchMock);

    const events = await fetchAllIssueEvents('Expensify', 'App', 1, 't');

    expect(events).toHaveLength(101);
    expect(events.at(-1)).toEqual(late);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('stops after a short first page', async () => {
    const fetchMock = vi.fn(() => respond(page(3)));
    vi.stubGlobal('fetch', fetchMock);

    await fetchAllIssueEvents('Expensify', 'App', 1, 't');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('searchAssignedIssues', () => {
  it('searches open issues assigned to the user since the cutoff', async () => {
    const items = [{ html_url: 'u', title: 't', number: 1 }];
    const fetchMock = vi.fn<(url: string) => ReturnType<typeof respond>>(() =>
      respond({ items })
    );
    vi.stubGlobal('fetch', fetchMock);

    const hits = await searchAssignedIssues('mukhrr', '2026-11-04', 't');

    expect(hits).toEqual(items);
    const url = decodeURIComponent(fetchMock.mock.calls[0][0]);
    expect(url).toContain(
      'is:issue is:open assignee:mukhrr updated:>=2026-11-04'
    );
    expect(url).toContain('sort=updated');
    expect(url).toContain('per_page=50');
  });
});

describe('parseTaskUrl', () => {
  it('reads an issue link', () => {
    expect(
      parseTaskUrl('https://github.com/Expensify/App/issues/106007')
    ).toEqual({ owner: 'Expensify', repo: 'App', number: 106007, isPr: false });
  });

  it('reads a bare PR link as a PR task', () => {
    expect(
      parseTaskUrl('https://github.com/Expensify/App/pull/104756/files')
    ).toEqual({ owner: 'Expensify', repo: 'App', number: 104756, isPr: true });
  });

  it('leaves a PR comment link to the lead path', () => {
    expect(
      parseTaskUrl(
        'https://github.com/Expensify/App/pull/104756#issuecomment-123'
      )
    ).toBeNull();
  });
});

describe('shortRef', () => {
  const issue = 'https://github.com/Expensify/App/issues/111391';

  it('is the bare number for an issue and its PR', () => {
    expect(shortRef(issue)).toBe('#111391');
    expect(
      shortRef('https://github.com/expensify/app/pull/111175/files', issue)
    ).toBe('#111175');
  });

  it('names the repo when the PR lives in another one', () => {
    expect(
      shortRef('https://github.com/Expensify/react-native-onyx/pull/912', issue)
    ).toBe('react-native-onyx#912');
  });

  it('marks a comment link', () => {
    expect(shortRef(`${issue}#issuecomment-5`)).toBe('#111391 (comment)');
  });

  it('reads a markdown link and leaves anything else as is', () => {
    expect(shortRef(`[${issue}](${issue})`)).toBe('#111391');
    expect(shortRef('https://example.com/a')).toBe('https://example.com/a');
  });
});

describe('issueRef', () => {
  const ref = (issue_url: string) => issueRef({ issue_url });

  it('names an issue and a PR by number, also without the columns', () => {
    expect(ref('https://github.com/Acme/App/issues/7')).toBe('acme/app#7');
    expect(ref('https://github.com/Acme/App/pull/8')).toBe('acme/app#8');
  });

  it('keeps a comment on a PR apart from the PR', () => {
    const lead = 'https://github.com/Acme/App/pull/8#issuecomment-3';
    expect(ref(lead)).toBe(lead.toLowerCase());
  });
});
