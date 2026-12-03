# C+ Owed Posts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the Reviewer tab, the Turn cell says "You · post BZ" / "You · post $ increase" / "You · post BZ, $" while those C+ comments are owed, cleared by the sync finding them or by a click.

**Architecture:** Two nullable timestamps on `tasks`. The sync detects the developer's own comments with pure regex helpers in `facts.ts` and writes each timestamp once, filtered on null (same pattern as `is_reviewer`). `role.ts` derives what is owed; `TurnCell` renders it as buttons that set the timestamp, with an Undo toast.

**Tech Stack:** Next.js 16, Supabase, Vitest, sonner, LangGraph.js sync agent.

**Spec:** `docs/superpowers/specs/2026-12-03-cplus-owed-posts-design.md`

## Global Constraints

- Columns: `bz_posted_at timestamptz`, `price_comment_posted_at timestamptz`, both nullable, null = not posted.
- Migration is applied through the Supabase Management API query endpoint on project `sduxcgzwfhjvyofmoqdl`, never `supabase db push`. Ask Mukher before applying it to prod.
- BZ owed: reviewer, `status === 'awaiting_payment'`, `bz_posted_at` null.
- Price owed: reviewer, `additional_bugs_fixed > 0`, `status === 'awaiting_payment'`, `payment_date` set and `<=` today (local `YYYY-MM-DD`), `price_comment_posted_at` null.
- BZ regexes: `/^#+\s*BugZero Checklist/im`, `/^#+\s*No checklist (is )?needed/im`.
- Price regexes: `/^#+\s*Price increase request/im`; fallback `/(increase|bump|raise)\b.{0,40}\b(bounty|price|amount)|(bounty|price|amount)\b.{0,40}\b(increase|bump|raise)/i`.
- Only comments whose `user.login` equals the developer's `github_username` (case-insensitive) count. The timestamp written is that comment's `created_at` (earliest match).
- The sync never overwrites a non-null value.
- Copy: `You · post BZ`, `You · post $ increase`, `You · post BZ, $`. Toast: `BZ marked posted` / `Price increase marked posted`, action `Undo`.
- Code comments: only what the code cannot say, one or two sentences, no em dashes.

## Review Focus

- A `payment_date` of today must count as owed (inclusive), and a row with no `payment_date` must not. Test in Task 4.
- A BugZero heading quoted inside someone else's comment, or the developer's comment by a different-case login (`Mukhrr`), must resolve correctly. Test in Task 2.
- Gate-skipped tasks (`JEV_MODE=on`) never reach `onUpdate`, so a comment posted before a skipped sync is only picked up on the next analysed sync. Acceptable: the click covers it. No test; note in the PR.
- The click and a sync writing in the same moment: the sync's `.is(col, null)` filter means the click wins. Covered by reusing the runner pattern in Task 3.
- Undo after the row left the "You" state must restore it: Undo sets the column to null. Manual check in Task 5.

---

### Task 1: Columns and types

**Files:**
- Create: `supabase/migrations/20261203200000_cplus_posts.sql`
- Modify: `src/types/database.ts` (`Task` interface)

**Interfaces:**
- Produces: `Task.bz_posted_at: string | null`, `Task.price_comment_posted_at: string | null`.

- [ ] **Step 1: Write the migration**

Two `ADD COLUMN ... timestamptz` on `public.tasks`, each with a `COMMENT ON COLUMN` in the style of `20261203000000_link_group.sql`: "When the developer posted the BugZero checklist (or no-checklist note). Set by the sync from their comment or by the user; the sync never overwrites it." and the price equivalent.

- [ ] **Step 2: Add both fields to `Task`** after `is_reviewer`.

- [ ] **Step 3: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 4: Apply to prod (after Mukher says ok)** via the Management API query endpoint, then confirm with `select column_name from information_schema.columns where table_name='tasks' and column_name like '%posted_at'` returning both.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20261203200000_cplus_posts.sql src/types/database.ts
git commit -m "Add columns for posted C+ checklist and price comments"
```

### Task 2: Detect the developer's posts

**Files:**
- Modify: `src/lib/agent/facts.ts`
- Test: `src/lib/agent/facts.test.ts`

**Interfaces:**
- Produces: `export function cplusPosts(comments: { body: string; created_at: string; user: { login: string } }[], username: string): { bz: string | null; price: string | null }`, each value the `created_at` of the earliest matching comment by `username`.

- [ ] **Step 1: Write the failing tests** in a `describe('cplusPosts')`:

```ts
const c = (login: string, body: string, created_at = '2026-12-01T10:00:00Z') => ({ user: { login }, body, created_at });

it('finds the BugZero checklist heading', () => {
  expect(cplusPosts([c('mukhrr', '# BugZero Checklist:\n- [x] ...')], 'mukhrr').bz).toBe('2026-12-01T10:00:00Z');
});
it('counts a no-checklist title in either wording', () => {
  expect(cplusPosts([c('mukhrr', '### No Checklist Needed\n\nPerformance issue')], 'mukhrr').bz).not.toBeNull();
  expect(cplusPosts([c('mukhrr', '## No checklist is needed\nreason')], 'mukhrr').bz).not.toBeNull();
});
it('ignores someone else and matches the login case-insensitively', () => {
  expect(cplusPosts([c('Eskalifer1', '### No Checklist Needed')], 'mukhrr').bz).toBeNull();
  expect(cplusPosts([c('Mukhrr', '# BugZero Checklist:')], 'mukhrr').bz).not.toBeNull();
});
it('needs the heading at line start', () => {
  expect(cplusPosts([c('mukhrr', 'did you post the # BugZero Checklist yet?')], 'mukhrr').bz).toBeNull();
});
it('finds the price increase template and free-text asks', () => {
  expect(cplusPosts([c('mukhrr', '<!-- template v1 -->\n## Price increase request\n### Mandatory')], 'mukhrr').price).not.toBeNull();
  expect(cplusPosts([c('mukhrr', 'Btw, can we increase bounty here?!')], 'mukhrr').price).not.toBeNull();
});
it('does not read a plain amount as a price ask', () => {
  expect(cplusPosts([c('mukhrr', 'well, original price was $250')], 'mukhrr').price).toBeNull();
});
it('returns the earliest match', () => {
  const r = cplusPosts([c('mukhrr', '# BugZero Checklist:', '2026-12-02T00:00:00Z'), c('mukhrr', '# BugZero Checklist:', '2026-12-01T00:00:00Z')], 'mukhrr');
  expect(r.bz).toBe('2026-12-01T00:00:00Z');
});
```

- [ ] **Step 2: Run to see them fail**

Run: `npx vitest run src/lib/agent/facts.test.ts -t cplusPosts`
Expected: FAIL, `cplusPosts` is not exported.

- [ ] **Step 3: Implement `cplusPosts`** next to `reviewerAssigned`, regexes as module constants from Global Constraints.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/lib/agent/facts.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/agent/facts.ts src/lib/agent/facts.test.ts
git commit -m "Detect posted BugZero checklist and price increase comments"
```

### Task 3: Sync writes them once

**Files:**
- Modify: `src/lib/agent/graph.ts` (`TaskUpdate`, the update built near line 675)
- Modify: `src/lib/agent/manual.ts`
- Modify: `src/lib/agent/runner.ts` (after the `isReviewer` write, ~line 437)
- Test: `src/lib/agent/manual.test.ts`

**Interfaces:**
- Consumes: `cplusPosts` (Task 2), `Task.bz_posted_at` / `price_comment_posted_at` (Task 1).
- Produces: `TaskUpdate.bz_posted_at?: string`, `TaskUpdate.price_comment_posted_at?: string`; `export function postedToWrite(current: string | null, found: string | null | undefined): string | null` in `manual.ts`.

- [ ] **Step 1: Write the failing tests** in `describe('postedToWrite')`:

```ts
it('writes a found post into an empty column', () => {
  expect(postedToWrite(null, '2026-12-01T10:00:00Z')).toBe('2026-12-01T10:00:00Z');
});
it('never overwrites a set value', () => {
  expect(postedToWrite('2026-11-30T00:00:00Z', '2026-12-01T10:00:00Z')).toBeNull();
});
it.each([null, undefined])('writes nothing when nothing was found (%s)', (found) => {
  expect(postedToWrite(null, found)).toBeNull();
});
```

- [ ] **Step 2: Run to see them fail**

Run: `npx vitest run src/lib/agent/manual.test.ts -t postedToWrite`
Expected: FAIL, not exported.

- [ ] **Step 3: Implement `postedToWrite`**, add the two optional fields to `TaskUpdate`, and in the issue-path update in `graph.ts` set them from `cplusPosts(comments, username)` only when `task.is_reviewer === true` (`?? undefined`).

- [ ] **Step 4: In `runner.ts`**, for each of the two columns, when `postedToWrite(currentTask[col], update[col])` is non-null, run its own `update({ [col]: value }).eq('id', update.taskId).is(col, null)`, pushing a `fieldErrors` entry on error, mirroring the `is_reviewer` block.

- [ ] **Step 5: Run the suite and typecheck**

Run: `npm test && npx tsc --noEmit`
Expected: all PASS, no type errors.

- [ ] **Step 6: Commit**

```bash
git add src/lib/agent/graph.ts src/lib/agent/manual.ts src/lib/agent/manual.test.ts src/lib/agent/runner.ts
git commit -m "Record posted C+ comments during sync"
```

### Task 4: What is owed

**Files:**
- Modify: `src/lib/role.ts`
- Test: `src/lib/role.test.ts`

**Interfaces:**
- Consumes: Task 1 fields.
- Produces: `export interface OwedPosts { bz: boolean; price: boolean }`; `export function owedPosts(task: Pick<Task, 'status' | 'additional_bugs_fixed' | 'payment_date' | 'bz_posted_at' | 'price_comment_posted_at'>, role: TaskRole, today: string): OwedPosts`; `whoseTurn(status, role, owed?: OwedPosts): Turn` returns `'me'` when `owed?.bz || owed?.price`.

- [ ] **Step 1: Write the failing tests** in `describe('owedPosts')` with a base task `{ status: 'awaiting_payment', additional_bugs_fixed: 0, payment_date: null, bz_posted_at: null, price_comment_posted_at: null }` and `today = '2026-12-10'`:

```ts
it('owes BZ on a reviewer row awaiting payment', () => {
  expect(owedPosts(base, 'reviewer', today)).toEqual({ bz: true, price: false });
});
it('owes nothing once BZ is posted or on other statuses', () => {
  expect(owedPosts({ ...base, bz_posted_at: '2026-12-01T00:00:00Z' }, 'reviewer', today).bz).toBe(false);
  expect(owedPosts({ ...base, status: 'paid' }, 'reviewer', today).bz).toBe(false);
});
it('owes the price comment from the payment date, inclusive', () => {
  const extra = { ...base, additional_bugs_fixed: 2 };
  expect(owedPosts({ ...extra, payment_date: '2026-12-11' }, 'reviewer', today).price).toBe(false);
  expect(owedPosts({ ...extra, payment_date: '2026-12-10' }, 'reviewer', today).price).toBe(true);
  expect(owedPosts({ ...extra, payment_date: null }, 'reviewer', today).price).toBe(false);
});
it('owes no price comment without extra bugs', () => {
  expect(owedPosts({ ...base, payment_date: '2026-12-01' }, 'reviewer', today).price).toBe(false);
});
it('owes nothing on contributor rows', () => {
  expect(owedPosts({ ...base, additional_bugs_fixed: 1, payment_date: '2026-12-01' }, 'contributor', today)).toEqual({ bz: false, price: false });
});
```

and in `describe('whoseTurn')`:

```ts
it('makes an owed post my turn', () => {
  expect(whoseTurn('awaiting_payment', 'reviewer', { bz: true, price: false })).toBe('me');
  expect(whoseTurn('waiting_on_author', 'reviewer', { bz: false, price: false })).toBe('author');
});
```

- [ ] **Step 2: Run to see them fail**

Run: `npx vitest run src/lib/role.test.ts`
Expected: FAIL, `owedPosts` not exported.

- [ ] **Step 3: Implement `owedPosts` and the `whoseTurn` parameter.** Compare `payment_date` as `YYYY-MM-DD` strings.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/lib/role.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/role.ts src/lib/role.test.ts
git commit -m "Treat owed C+ comments as my turn"
```

### Task 5: Turn cell buttons

**Files:**
- Modify: `src/components/task-table/cells/turn-cell.tsx`
- Modify: `src/components/task-table/task-row.tsx` (~line 80 and both `<TurnCell>` usages)

**Interfaces:**
- Consumes: `owedPosts`, `whoseTurn(status, role, owed)` (Task 4); `ctx.handleUpdateTask(id, Partial<Task>)`.
- Produces: `TurnCell({ turn, owed, onMarkPosted }: { turn: Turn; owed?: OwedPosts; onMarkPosted?: (which: 'bz' | 'price') => void })`.

- [ ] **Step 1: In `task-row.tsx`**, compute `today` as the local `YYYY-MM-DD`, `owed = owedPosts(task, role, today)` (all false when `task.archived`), and pass `owed` to `whoseTurn` and `TurnCell`. `onMarkPosted` calls `ctx.handleUpdateTask(task.id, { [col]: new Date().toISOString() })` and shows `toast('BZ marked posted' | 'Price increase marked posted', { action: { label: 'Undo', onClick: () => ctx.handleUpdateTask(task.id, { [col]: null }) } })` from `sonner`.

- [ ] **Step 2: In `TurnCell`**, when `turn === 'me'` and something is owed, keep the blue dot and "You", then ` · post ` followed by one `<button type="button">` per owed item: `BZ` and `$ increase`, or `BZ, $` as two buttons `BZ` and `$` when both are owed. Buttons are text-styled (`underline-offset-2 hover:underline`), `aria-label` `Mark BugZero checklist posted` / `Mark price increase posted`, `title` the same. Otherwise render as today.

- [ ] **Step 3: Typecheck and test**

Run: `npx tsc --noEmit && npm test`
Expected: no errors, all PASS.

- [ ] **Step 4: Manual check** with `npm run dev`, Reviewer tab: a C+ row in `awaiting_payment` shows "You · post BZ"; clicking BZ clears it and the toast's Undo brings it back; a row with the bugs badge and a past payment date shows "$ increase".

- [ ] **Step 5: Commit**

```bash
git add src/components/task-table/cells/turn-cell.tsx src/components/task-table/task-row.tsx
git commit -m "Show owed C+ comments in the Turn cell"
```
