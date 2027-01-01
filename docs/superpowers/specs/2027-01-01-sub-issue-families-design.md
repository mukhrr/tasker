# Sub-issue families

## Intent

One paid job can be a parent issue with several sub-issues. The sync adds each as its own row, so one job reads as nine. The user wants it to read as one job, with the family together in one tab.

## Goals

- Sub-issues nest under their parent row and can be collapsed.
- The parent's status picks the tab for the whole family.
- A collapsed parent shows progress and flags a sub-issue that needs changes.
- Tab counts, role counts and Active Issues count a family once.

## Non-goals

- Several PRs per issue (separate change).
- Adding sub-issues that are not assigned to the user.
- Nesting under a parent that is not a row (a tracking issue stays out).

## Approaches

1. **`tasks.parent_issue` holding `owner/repo#number` (picked).** The family forms when both rows exist, in any order, and no lookup is needed when writing.
2. `parent_id` referencing `tasks.id`. Needs the parent row to exist first, and a deleted and re-added parent loses its sub-issues.
3. Reuse `link_group`. It has no parent, so it cannot collapse or count once.
4. A checklist inside the parent row. Sub-issues would lose their own status and PR.

## Design

- `parent_issue`: null means unknown and the sync may fill it, `''` means the user detached the row and the sync leaves it alone. GitHub sends `parent_issue_url` with every issue and search hit, so there are no extra requests.
- Grouping (`src/lib/families.ts`): deeper levels flatten under the top parent. Rows group only when both are archived or both are not. A cycle leaves its rows ungrouped.
- Order inside a family: needs attention, then furthest along, HOLD last. Two or more HOLD rows fold behind one button while others are active.
- Search and status filters open a family and show only the sub-issues that match.
- Archiving a parent archives its sub-issues. Deleting a parent deletes only that row.
- Money stays per row: a sub-issue with its own amount still counts in totals and payouts. One without an amount is left out of dashboard lists.
- By hand: select rows and choose **Nest under** in the bulk bar; **Detach** on a sub-issue row.
- Sync: a parent has no PR, so the model keeps answering `assigned`. Once a sub-issue has started, an `assigned` parent is suggested `reviewing`, and a parent already past `assigned` is never suggested back.
