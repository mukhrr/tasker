# PR groups

## Why

A reviewer gets several PRs of one project at once, each fixing its own private issue. GitHub names no
shared parent, so the sync cannot group them. Nesting them by hand worked, but the first PR then spoke for
the rest: once it merged, the PRs still waiting for a review left To-do with it.

## Decisions

- The first PR is the top row. There is no named group and no new column: `tasks.parent_issue` holds it.
- **Add under this** sits on every row that is not nested. It lists free tasks of the same role, similar
  titles first. Nothing is ticked until the user picks it. Adding can be undone from the toast.
- A family is a PR group when its top row links to a PR, or is titled as the payment issue of one.
- In a PR group every PR counts:
  - the tab is that of the PR furthest behind (To-do, In Progress, Pending, Complete);
  - the progress line counts the first PR too and says how many wait for a review;
  - while closed, Whose turn covers all of them, with the number of PRs it is about;
  - each keeps its own amount, and the first row also shows the sum;
  - open, the PRs to review come first, finished ones later, HOLD last and folded.
- A parent issue keeps its rules: its status decides, and it holds the money.
- The sync repoints the rows under a task before it swaps that task's link. If the swap then fails, the next
  sync repeats both.
- The sync does not suggest `reviewing` for a first PR because of the PRs under it.

## Approaches

- **First PR as the top row** (chosen): reuses nesting, no migration.
- **Named group row**: clearer label, but a new table or column and a row that is not a task.
- **Linked rows**: already there, but seven PRs still take seven rows.
