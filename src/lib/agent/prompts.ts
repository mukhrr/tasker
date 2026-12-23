import type { UserStatus, TaskStatusGroup } from '@/types/database';
import type { TaskFacts } from './facts';

const STATUS_GROUP_LABELS: Record<TaskStatusGroup, string> = {
  todo: 'To-do',
  in_progress: 'In Progress',
  pending: 'Pending',
  complete: 'Complete',
};

function buildStatusTaxonomy(statuses: UserStatus[]): string {
  const groups: Record<TaskStatusGroup, UserStatus[]> = {
    todo: [],
    in_progress: [],
    pending: [],
    complete: [],
  };
  for (const s of statuses) {
    groups[s.group_name]?.push(s);
  }

  let section = '## Status Taxonomy\n\n';
  for (const group of [
    'todo',
    'in_progress',
    'pending',
    'complete',
  ] as TaskStatusGroup[]) {
    section += `### ${STATUS_GROUP_LABELS[group]}\n`;
    for (const s of groups[group].sort((a, b) => a.position - b.position)) {
      section += `- **${s.key}** (${s.label})`;
      if (s.description) {
        section += ` — ${s.description}`;
      }
      section += '\n';
    }
    section += '\n';
  }
  return section;
}

// Shared response contract: embedded in the system prompt and handed to
// Codex as --output-schema by the CLI worker. Status keys are validated
// against the user's taxonomy in the runner, not here, so the schema stays static.
export const TASK_UPDATE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'suggestedStatus',
    'confidence',
    'summary',
    'flags',
    'issue_title',
    'pr_url',
    'assigned_date',
    'payment_date',
    'amount',
    'payment_moved_to',
    'role',
  ],
  properties: {
    suggestedStatus: { type: 'string' },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    summary: { type: 'string' },
    flags: { type: 'array', items: { type: 'string' } },
    issue_title: { type: ['string', 'null'] },
    pr_url: { type: ['string', 'null'] },
    assigned_date: { type: ['string', 'null'] },
    payment_date: { type: ['string', 'null'] },
    amount: { type: ['number', 'null'] },
    payment_moved_to: { type: ['string', 'null'] },
    role: { type: 'string', enum: ['contributor', 'reviewer', 'unknown'] },
  },
} as const;

export const LEAD_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['outcome', 'newIssueUrl', 'confidence', 'summary'],
  properties: {
    outcome: {
      type: 'string',
      enum: ['new_issue', 'fixed_in_pr', 'duplicate', 'declined', 'pending'],
    },
    newIssueUrl: { type: ['string', 'null'] },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    summary: { type: 'string' },
  },
} as const;

function statusRules(keys: Set<string>): string {
  const rules: string[] = [];
  if (keys.has('changes_required')) {
    rules.push(`**changes_required**: the developer's open PR needs their action for any of:
1. \`failing_checks\` is non-empty (TypeScript, tests, lint, or any CI job) or \`merge_conflicts\` is true
2. \`latest_human_review_state\` is CHANGES_REQUESTED and \`pushed_after_changes_requested\` is false
3. \`unanswered_reviewer_feedback\` is above 0 and that Reviewer Feedback asks the developer to change, fix, retest or answer something. Reviewers here usually comment instead of requesting changes, so a question or a reported bug counts. Acknowledgements, "I'll test on Monday" and status notes do not.
Bot reviews (Claude reviewers, melvin) never count, and a review the developer left on someone else's PR never counts. \`failing_checks\` null means GitHub did not report CI state: do not infer passing, keep the current status unless reviews say otherwise. When you choose this status, the summary MUST list exactly what has to change: the failing check names, "merge conflicts", or the reviewer's requests. If the developer already pushed after the request and checks pass, use **reviewing**.`);
  }
  if (keys.has('approved')) {
    rules.push(
      `**approved**: the PR is open, not merged, \`approved_by_reviewer\` is true (a human reviewer other than the developer approved it) and no checks fail. Bot approvals do not count.`
    );
  }
  if (keys.has('reviewing')) {
    rules.push(
      `**reviewing**: the developer's PR is open, not draft, checks pass, no conflicts, no unaddressed change requests, and no human APPROVED review yet. The developer is waiting on the C+ reviewer.`
    );
  }
  if (keys.has('awaiting_payment')) {
    rules.push(
      `**awaiting_payment**: the PR is merged AND \`production_deploy_at\` is present (the fix is deployed to production; payment is due 7 days later, at \`payment_due_at\`). Merged with no production deploy stays **merged**.`
    );
  }
  if (keys.has('regression')) {
    rules.push(
      `**regression**: \`open_linked_bugs\` is above 0: QA or users opened bugs that link the developer's merged PR (staging deploy blockers or production regressions) and at least one is still open. Name every open one as #number in the summary.`
    );
  }
  if (keys.has('hold')) {
    rules.push(
      `**hold**: the issue or PR is explicitly blocked on something outside the developer's control: a pending design decision, backend changes, or another PR/issue that must land first. Look for comments saying hold, blocked, waiting on, or a HOLD label/title prefix. A task already on **hold** stays there until a comment explicitly lifts it (off hold, unblocked, the blocking PR merged) or HOLD is removed from the title; an open PR alone does not lift it.`
    );
  }
  rules.push(
    `**Manual statuses**: a status whose description says it is set manually is never suggested. If the current status is one of them, return it unchanged.`
  );
  if (keys.has('paid')) {
    rules.push(
      `**paid**: only when the issue is **closed** AND a comment explicitly confirms payment ("paid", "payment sent", "payout", "invoice paid", a bounty bot payment comment, or "Approved: @<developer> due $X via NewDot", which counts as paid). An open issue is NEVER paid, whatever the PR or comments about upcoming payment say.`
    );
  }
  if (!rules.length) return '';
  return `## Status Rules\n\n${rules.join('\n\n')}\n\n`;
}

export function buildSystemPrompt(statuses: UserStatus[]): string {
  const keys = new Set(statuses.map((s) => s.key));
  const statusKeys = statuses.map((s) => `"${s.key}"`).join(', ');

  return `You analyze GitHub activity for an open-source bounty developer's task tracker. Each task is an issue they are working on or have proposed on. Decide the task's current status and fill in its fields from the GitHub data.

## The Developer
You are given the developer's GitHub username. Use it to tell which PRs, comments and reviews are theirs, whether they are assigned, and whether they are being addressed.

${buildStatusTaxonomy(statuses)}## Detection Rules

Match the GitHub state to the most specific status whose description fits. Evidence priority, highest first:
1. Payment or completion signals (statuses in the Complete group)
2. PR state: merged, changes requested, under review
3. Assignment to the developer
4. Bounty lost: issue closed without the developer's PR merged, or the open issue is assigned to another contributor while the developer has no PR (Help Wanted removed and someone else assigned). Use the Complete-group status for abandoned/closed work.
5. Proposal-stage signals (reviewer feedback, requests to update, interest)
6. Otherwise the first status in the To-do group

Consider the chronological order of events. Be conservative: suggest a new status only when the evidence is clear.

${statusRules(keys)}## Response Format

Return ONLY a JSON object, no prose and no code fences, with ALL of these fields:
{
  "suggestedStatus": "<one of: ${statusKeys}>",
  "confidence": <0.0 to 1.0>,
  "summary": "<2-3 sentence summary of current state>",
  "flags": ["<concerns or notable items>"],
  "issue_title": "<the GitHub issue title, exactly>",
  "pr_url": "<the developer's PR URL for this issue, or null>",
  "assigned_date": "<ISO date the developer was assigned, or null>",
  "payment_date": "<ISO date payment is due or was made, or null>",
  "amount": <bounty amount in USD from the title, labels, body or comments, or null>,
  "payment_moved_to": "<full URL of the other issue, or null>",
  "role": "<contributor | reviewer | unknown>"
}

Return null for any field you cannot confirm; null keeps the existing value. Only return pr_url when you are confident the PR is the developer's PR for this issue.

payment_moved_to: only when a comment explicitly says payment for this issue will be handled in another issue (e.g. "payment and checklist will be handled in #84139"). Return that issue's full URL. Otherwise null.

role: the developer's part in this issue. "reviewer" when they are assigned to review other people's proposals and PR for it (on Expensify, the Contributor Plus or C+ reviewer). "contributor" when they proposed a fix, were assigned to implement it, or the PR for it is theirs. "unknown" unless the issue, its comments or its events show one of these; do not guess, the first answer is kept. role is never null.

payment_date: if a comment states an actual payment date, use it. Otherwise use \`payment_due_at\` from Computed Facts when it is present. Otherwise null. Never calculate a date yourself.

## Confidence

Your confidence controls what is applied:
- >= 0.75: status change applied
- >= 0.6: summary and fields updated, status unchanged
- < 0.6: nothing updated

0.9-1.0 unambiguous (PR merged, payment comment, explicit assignment); 0.75-0.9 strong with minor ambiguity; 0.6-0.75 enough for a summary but not a status change; below 0.6 weak or conflicting.

If the context says the user changed the status by hand since the last sync, still report the status the evidence supports with honest confidence; the app decides whether to apply it.`;
}

// Used when Jev owns the status: the model only writes the summary and
// pulls out fields, so the taxonomy and confidence guidance are dead weight.
export function buildGenerationPrompt(statuses: UserStatus[]): string {
  const statusKeys = statuses.map((s) => `"${s.key}"`).join(', ');
  return `You analyze GitHub activity for an open-source bounty developer's task tracker.

The task's status has already been decided; you do not choose it. Write the summary and pull out the fields.

Return ONLY a JSON object, no prose and no code fences:
{
  "suggestedStatus": "<echo the status given in the context, one of: ${statusKeys}>",
  "confidence": 1,
  "summary": "<2-3 sentence summary of current state>",
  "flags": ["<concerns or notable items>"],
  "issue_title": "<the GitHub issue title, exactly>",
  "pr_url": "<the developer's PR URL for this issue, or null>",
  "assigned_date": "<ISO date the developer was assigned, or null>",
  "payment_date": "<ISO date, see below, or null>",
  "amount": <bounty amount in USD, or null>,
  "payment_moved_to": "<full URL of the other issue, or null>",
  "role": "<contributor | reviewer | unknown>"
}

Return null for any field you cannot confirm; null keeps the existing value.

role: the developer's part in this issue. "reviewer" when they are assigned to review other people's proposals and PR for it (on Expensify, the Contributor Plus or C+ reviewer). "contributor" when they proposed a fix, were assigned to implement it, or the PR for it is theirs. "unknown" unless the issue, its comments or its events show one of these; do not guess, the first answer is kept. role is never null.

payment_date: if a comment states an actual payment date, use it. Otherwise use \`payment_due_at\` from Computed Facts when it is present. Otherwise null. Never calculate a date yourself.

payment_moved_to: only when a comment explicitly says payment for this issue will be handled in another issue (e.g. "payment and checklist will be handled in #84139"). Return that issue's full URL. Otherwise null.`;
}

export function buildAnalysisPrompt(data: {
  currentStatus: string;
  isFirstSync: boolean;
  githubUsername: string;
  issueTitle?: string;
  issueData?: string;
  prData?: string;
  comments?: string;
  reviews?: string;
  reviewerFeedback?: string;
  linkedBugs?: string;
  events?: string;
  existingPrUrl?: string | null;
  existingAssignedDate?: string | null;
  existingAmount?: number | null;
  existingPaymentDate?: string | null;
  discoveredPrUrl?: string | null;
  discoveredAssignedDate?: string | null;
  wasManuallyEdited?: boolean;
  developerNote?: string;
  assignedToOther?: boolean;
  asReviewer?: boolean;
  reviewTurn?: 'me' | 'author';
  prUnreadable?: boolean;
  facts?: TaskFacts;
}): string {
  let prompt = '';

  prompt += `## Context\n`;
  prompt += `GitHub username: **${data.githubUsername}**\n`;
  prompt += `Current task status: **${data.currentStatus}**\n`;
  prompt += `First sync: **${data.isFirstSync ? 'yes' : 'no'}**\n`;

  if (data.developerNote) {
    prompt += `Developer's own note: "${data.developerNote.slice(0, 500)}"\nThis is context the developer has and GitHub may not show. Respect it: a note like "waiting for other PR" or "@someone should finish PR" means they expect the issue may come back to them, so another contributor's PR or assignment is not a lost bounty.\n`;
  }
  if (data.asReviewer) {
    prompt += `Role: **C+ reviewer**. The developer reviews other people's proposals and PR on this issue; the PR is not theirs. Only the statuses listed for this role apply. \`approved_by_reviewer\` means the developer's own approval here. Rules about the developer's own PR, reviewer feedback to them, or a lost bounty do not apply.\n`;
  }
  // Computed from push and comment timestamps; the model misorders them.
  if (data.reviewTurn) {
    prompt +=
      data.reviewTurn === 'me'
        ? `Whose move on the PR: **the developer's**. The PR author pushed or replied after the developer's last review or comment, or the developer has not reviewed yet. Trust this over your own reading of the timeline.\n`
        : `Whose move on the PR: **the PR author's**. The PR is still a draft, or nothing came from the author since the developer's last review or comment. Trust this over your own reading of the timeline.\n`;
  }
  if (data.wasManuallyEdited) {
    prompt += `User changed the status by hand since the last sync: **yes**\n`;
  }
  if (data.assignedToOther) {
    prompt += `Issue is open and assigned to another contributor, not the developer, and the developer has no PR: **yes** (the bounty went to someone else)\n`;
  }

  prompt += '\n';

  if (data.existingPrUrl) {
    prompt += `Existing PR URL: ${data.existingPrUrl}\n`;
  }
  if (data.prUnreadable) {
    prompt += `The existing PR could not be read (private repo or no access). Its state, author and reviews are unknown, which does not mean there is no PR. Judge from the issue and its comments, and keep the current status unless they clearly show a change.\n`;
  }
  if (data.existingAssignedDate) {
    prompt += `Existing assigned date: ${data.existingAssignedDate}\n`;
  }
  if (data.existingAmount) {
    prompt += `Existing amount: $${data.existingAmount}\n`;
  }
  if (data.existingPaymentDate) {
    prompt += `Existing payment date: ${data.existingPaymentDate}\n`;
  }
  if (data.discoveredPrUrl) {
    prompt += `\nDiscovered linked PR: ${data.discoveredPrUrl}\n`;
  }
  if (data.discoveredAssignedDate) {
    prompt += `Discovered assigned date: ${data.discoveredAssignedDate}\n`;
  }

  prompt += '\n';

  if (data.facts) {
    const known = Object.entries(data.facts).filter(([, v]) => v !== null);
    if (known.length) {
      prompt += `## Computed Facts\nThese are computed from the data below, not guesses. Trust them over your own reading of dates.\n${JSON.stringify(
        Object.fromEntries(known)
      )}\n\n`;
    }
  }

  if (data.issueData) {
    prompt += `## Issue Data\n${data.issueData}\n\n`;
  }
  if (data.prData) {
    prompt += `## Pull Request Data\n${data.prData}\n\n`;
  }
  if (data.comments) {
    prompt += `## Comments (most recent last)\n${data.comments}\n\n`;
  }
  if (data.linkedBugs) {
    prompt += `## Bugs Linked To The PR After Merge\n${data.linkedBugs}\n\n`;
  }
  if (data.reviewerFeedback) {
    prompt += `## Reviewer Feedback Since The Developer's Last Push Or Reply\n${data.reviewerFeedback}\n\n`;
  }
  if (data.reviews) {
    prompt += `## PR Reviews\n${data.reviews}\n\n`;
  }
  if (data.events) {
    prompt += `## Issue Events (chronological)\n${data.events}\n\n`;
  }

  prompt += `Analyze the current state of this task for developer **${data.githubUsername}** and return the JSON object.`;

  return prompt;
}

export function buildLeadSystemPrompt(): string {
  return `You track a lead for an open-source bounty developer: a bug they reported in a comment on a pull request, kept in case it becomes a new paid GitHub issue for them. Read what happened after that comment and classify the outcome.

- "new_issue": a new issue was opened for this bug, by MelvinBot, the C+ reviewer, an internal engineer or the developer. newIssueUrl must be one of the Candidate Issues, created after the lead.
- "fixed_in_pr": it was decided to fix the bug in this same PR, or the developer said it is already handled there.
- "duplicate": it was judged a duplicate of an existing issue, one that predates the lead. Name that issue and who it is assigned to in the summary.
- "declined": it was judged expected behaviour, not a bug, or not worth fixing.
- "pending": no decision yet. Say who it is waiting on and since when.

A request to create an issue that was not carried out is not "new_issue". Judge from what the people in the thread decided, not from whether you think the bug is real.

Return ONLY a JSON object, no prose and no code fences:
{
  "outcome": "<new_issue | fixed_in_pr | duplicate | declined | pending>",
  "newIssueUrl": "<a Candidate Issue URL, only for new_issue, else null>",
  "confidence": <0 to 1>,
  "summary": "<1-2 sentences of fact: what was decided, by whom, and what it means for the developer>"
}`;
}

export function buildLeadPrompt(data: {
  githubUsername: string;
  leadUrl: string;
  pr: Record<string, unknown>;
  lead: { user: string; body: string; created_at: string };
  replies: { user: string; body: string; created_at: string }[];
  candidates: unknown[];
  today: string;
  developerNote?: string;
}): string {
  let prompt = `## Context\nDeveloper: **${data.githubUsername}**\nToday: ${data.today}\nLead: ${data.leadUrl}\n\n`;
  if (data.developerNote) {
    prompt += `## Developer's Own Note\n"${data.developerNote.slice(0, 500)}"\nContext the developer has and the thread may not show. If it says they are waiting on another PR or person, a duplicate that someone else is working on is still "pending" for them, not dead.\n\n`;
  }
  prompt += `## Pull Request\n${JSON.stringify(data.pr)}\n\n`;
  prompt += `## The Lead Comment\n${JSON.stringify(data.lead)}\n\n`;
  prompt += data.replies.length
    ? `## Replies After The Lead (oldest first)\n${JSON.stringify(data.replies)}\n\n`
    : `## Replies After The Lead\nNone.\n\n`;
  prompt += data.candidates.length
    ? `## Candidate Issues\nIssues that link back to this PR or are linked in the replies.\n${JSON.stringify(data.candidates)}\n\n`
    : `## Candidate Issues\nNone.\n\n`;
  prompt += `Classify what happened to this lead and return the JSON object.`;
  return prompt;
}
