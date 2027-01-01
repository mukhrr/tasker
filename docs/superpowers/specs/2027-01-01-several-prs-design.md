# Several PRs per issue

## Intent

An issue often takes more than one PR: a follow-up, a revert and reapply, a fix in two steps. A row held one PR, so later ones were missed or kept in the note.

## Design

- `tasks.prs`: a list of `{ url, title, state, created_at, removed? }`. `pr_url` stays the current PR, the one the sync reads for the status.
- Table: the PR column shows the current PR with its state and a `+N` button. The button opens the full list, where PRs can be added by link and removed.
- Which PRs count: same author as the tracked PR (the user, or the author they review), and the PR says it fixes the issue, under a "Fixed Issues" heading or with a closing keyword. A PR that only mentions the issue is left out.
- One GraphQL request per issue returns the cross-referenced PRs and refreshes the ones already listed.
- Current PR: kept while it is open. A merged one gives way to a newer open PR, a closed one to the newest open or merged PR. A merged PR never gives way to another merged PR, so payment dates do not move.
- A removed PR stays in the list with `removed`, so the sync does not add it back. Adding its link again restores it.

## Non-goals

- Filling the list for paid and archived rows, which the sync skips.
- Checks and reviews of PRs other than the current one.

## Approaches

1. **A JSON list on the row (picked).** Read and written with the row, and realtime and undo keep working.
2. A `task_prs` table. Another query, subscription and policy for a list of two or three.
3. A text array of links. No state or title without asking GitHub on every page load.
