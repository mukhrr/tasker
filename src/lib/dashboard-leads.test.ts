import { describe, it, expect } from 'vitest';
import { dashboardLeads } from './dashboard-leads';

const issue = (number: number) => ({
  number,
  title: `Bug ${number}`,
  url: `https://github.com/Expensify/App/issues/${number}`,
  state: 'open',
});
const tasks = {
  a: {
    issue_url: 'https://github.com/Expensify/App/issues/110829',
    pr_url: 'https://github.com/Expensify/App/pull/110697',
  },
  b: {
    issue_url: 'https://github.com/Expensify/App/issues/111041',
    pr_url: 'https://github.com/Expensify/App/pull/109820',
  },
};

describe('dashboardLeads', () => {
  it('lists each lead with the PR it links', () => {
    expect(
      dashboardLeads([{ taskId: 'a', leads: [issue(111162)] }], tasks)
    ).toEqual([{ ...issue(111162), prUrl: tasks.a.pr_url }]);
  });

  it('drops issues that are already tasks and repeats across PRs', () => {
    const leads = dashboardLeads(
      [
        { taskId: 'a', leads: [issue(111041), issue(111047)] },
        { taskId: 'b', leads: [issue(111047)] },
      ],
      tasks
    );
    expect(leads.map((l) => l.number)).toEqual([111047]);
  });

  it('drops leads the user marked as done', () => {
    const leads = dashboardLeads(
      [{ taskId: 'a', leads: [issue(111162), issue(111047)] }],
      tasks,
      [issue(111162).url]
    );
    expect(leads.map((l) => l.number)).toEqual([111047]);
  });

  it('is empty for a run logged before leads existed', () => {
    expect(dashboardLeads([{ taskId: 'a' }], tasks)).toEqual([]);
  });
});
