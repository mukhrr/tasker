# Linked Tasks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user link tasks by hand and show each group as a bracket on the table's left edge.

**Architecture:** A nullable `tasks.link_group uuid`. Pure helpers in `src/lib/link-groups.ts` decide which rows a Link/Unlink touches, reorder sorted rows so groups are adjacent, and give each row its bracket part. The bulk bar gets Link/Unlink; the row draws its bracket segment in the checkbox cell.

**Tech Stack:** Next.js 16, Supabase, Vitest, Tailwind v4, lucide-react.

**Spec:** `docs/superpowers/specs/2026-12-03-linked-tasks-design.md`

## Global Constraints

- Never `supabase db push`. Apply SQL with the Management API `POST /v1/projects/sduxcgzwfhjvyofmoqdl/database/query`, only after the user confirms.
- The sync never reads or writes `link_group`.
- Base UI, not Radix (`render` prop).

## Review Focus

- Linking rows where two already sit in different groups: both groups merge into one.
- Unlinking one row of a two-row group: the partner is cleared too, no group of one is left.
- A group with only one visible row (other tab, filter, search): no bracket, chain icon with hidden count.
- Undo after Link/Unlink restores every touched row, including unselected partners.
- Sort by any column, asc or desc: group rows stay adjacent, anchored at the first member's position.

---

### Task 1: Pure link-group helpers

**Files:**
- Create: `src/lib/link-groups.ts`
- Test: `src/lib/link-groups.test.ts`

**Interfaces:**
- Produces:
  - `type Linkable = { id: string; link_group: string | null }`
  - `linkPlan(all: Linkable[], selected: string[], newId: string): { ids: string[]; group: string }` — group = first non-null `link_group` among `selected` (in `selected` order), else `newId`; ids = selected ∪ every member of any group any selected row had.
  - `unlinkPlan(all: Linkable[], selected: string[]): string[]` — selected ∪ members of a touched group left with exactly 1 member.
  - `groupAdjacent<T extends Linkable>(sorted: T[]): T[]` — stable; each group's rows follow its first occurrence.
  - `bracketPart(rows: Linkable[], index: number): 'first' | 'middle' | 'last' | null` — null when unlinked or the visible run has length 1.
  - `hiddenPartners(all: Linkable[], visibleIds: Set<string>, task: Linkable): number`

- [ ] **Step 1: Write failing tests** covering: new group uses `newId`; existing group reused; two groups merge (ids include unselected members of both); unlink of 1 from a 2-group returns both ids; unlink of 1 from a 3-group returns only it; `groupAdjacent([a(g1), b, c(g1)])` → `[a, c, b]`; `bracketPart` first/middle/last and null for a lone visible member; `hiddenPartners` counts members not in `visibleIds`.
- [ ] **Step 2:** `npx vitest run src/lib/link-groups.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit.

### Task 2: Column, type, ordering, bulk actions, bracket

**Files:**
- Create: `supabase/migrations/20261203000000_link_group.sql` (`add column link_group uuid`, index `(user_id, link_group) where link_group is not null`, comment)
- Modify: `src/types/database.ts` (`link_group: string | null` on `Task`)
- Modify: `src/components/task-table/use-task-table.ts` (apply `groupAdjacent` after sort; `handleBulkUpdate` takes optional `ids`; add `handleLink`, `handleUnlink`, `getBracket(index)`, `getHiddenPartners(task)`)
- Modify: `src/components/task-table/bulk-actions-bar.tsx` (Link / Unlink buttons, `Link2` / `Unlink2` icons)
- Modify: `src/components/task-table/task-table.tsx`, `task-row.tsx` (pass bracket part + hidden count; draw segment in the checkbox cell; chain icon with `title` tooltip)

- [ ] **Step 1:** Implement; Link needs 2+ selected (button disabled otherwise), Unlink enabled when any selected row has a group.
- [ ] **Step 2:** `npm test` and `npx tsc --noEmit` → pass.
- [ ] **Step 3:** Run the app, link the three rows from the screenshot, sort by Amount: bracket stays.
- [ ] **Step 4:** Commit.
