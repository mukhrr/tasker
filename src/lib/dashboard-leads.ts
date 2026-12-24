export interface LinkedIssue {
  number: number;
  title: string;
  url: string;
  state: string;
}

export interface DashboardLead extends LinkedIssue {
  prUrl: string | null;
}

const issuePath = (url: string) =>
  url.match(/github\.com\/([^/]+\/[^/]+\/issues\/\d+)/)?.[1].toLowerCase();

// Leads across the run's tasks, minus issues that are already tasks or that
// the user marked as done.
export function dashboardLeads(
  updates: { taskId: string; leads?: LinkedIssue[] }[],
  tasks: Record<string, { issue_url: string; pr_url: string | null }>,
  dismissedUrls: string[] = []
): DashboardLead[] {
  const seen = new Set(
    [...Object.values(tasks).map((t) => t.issue_url), ...dismissedUrls].map(
      issuePath
    )
  );
  const out: DashboardLead[] = [];
  for (const u of updates) {
    for (const issue of u.leads ?? []) {
      const path = issuePath(issue.url);
      if (seen.has(path)) continue;
      seen.add(path);
      out.push({ ...issue, prUrl: tasks[u.taskId]?.pr_url ?? null });
    }
  }
  return out;
}
