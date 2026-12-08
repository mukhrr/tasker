# C+ owed posts in the Turn column

## Why

As C+ I owe two comments on an Expensify issue: the BugZero checklist once the fix is on prod, and a
price increase comment when the PR fixed additional bugs (the count badge on the status pill). Nothing
on the row says whether I posted them, so they slip.

## Goals

- On the Reviewer tab, a row whose posts are owed reads as my move: "You · post BZ", "You · post $
  increase", or "You · post BZ, $".
- Once posted, the row goes back to whatever `whoseTurn` says today.
- The sync clears an item when it finds my comment; a click clears it at once.

## Non-goals

- No record of posted items on the row (option C was picked over visible chips).
- Contributor rows and non-Expensify issues get nothing.
- Drafting or posting the comments (the bugzero-checklist skill does that).

## Approaches

Picked on the design canvas (https://claude.ai/artifact/Dnvt5EVHMEEjJ1UH8xKfMU):

- A. Green/amber chips beside the status pill. Readable, widest.
- B. A "C+ posts" icon column. Clean status, needs tooltips.
- **C. Owed only, folded into Turn.** Least noise, no record of what is done. **Chosen.**

How a row learns I posted: sync detection only, manual click only, or **both (chosen)**. Detection
alone lags until a sync and misses free-text wording; a click alone depends on remembering.

## Design

**Data.** Two nullable columns on `tasks`: `bz_posted_at timestamptz`, `price_comment_posted_at
timestamptz`. Null means not posted. New migration, applied through the Management API (never
`supabase db push`).

**When owed** (in `lib/role.ts`, next to `whoseTurn`):

- BZ: role is reviewer, `status === 'awaiting_payment'` (the sync sets it after a production deploy,
  `facts.ts` `paymentStatus`), `bz_posted_at` null.
- Price: role is reviewer, `additional_bugs_fixed > 0`, `status === 'awaiting_payment'`, the 7-day
  owed from 2 days before `payment_date` (no date yet means not owed), `price_comment_posted_at`
  null. Early so the request lands before the BZ pays (changed 2026-12-08, was on `payment_date`).

Either owed makes the turn `me`, so the row also gets the existing blue tint.

**Sync detection** (`facts.ts`, pure and tested; written by the runner only into a null column):

- BZ: a comment by the developer whose body matches `/^#+\s*BugZero Checklist/im`, or a "no checklist"
  title: `/^#+\s*No checklist (is )?needed/im` (body under it is free text, e.g. "### No Checklist
  Needed" on #107549). Only the developer's own comment counts; one by someone else is cleared by a click.
- Price: a comment by the developer with the template heading `/^#+\s*Price increase request/im`
  (the C+ process doc template, `<!-- template v1 -->`). Fallback for older free-text asks:
  `/(increase|bump|raise)\b.{0,40}\b(bounty|price|amount)|(bounty|price|amount)\b.{0,40}\b(increase|bump|raise)/i`.
  Kept strict: a miss costs one click, a false match hides something owed.
- The timestamp written is the comment's `created_at`.

**Click.** "post BZ" and "$ increase" in the Turn cell are buttons. Clicking one sets its column to
now, optimistic through `useTasks`. A toast offers Undo, which sets it back to null. The sync never
overwrites a non-null value, so the user's click wins.

## Left to the builder

- Exact Turn cell copy and spacing, matching `turn-cell.tsx`.
- Whether `whoseTurn` takes the task or extra args.
- Fixtures for the two regexes from real comments (`gh api` on Expensify/App).
