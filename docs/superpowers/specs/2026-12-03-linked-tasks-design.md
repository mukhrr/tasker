# Linked tasks

## Intent

The user knows some tasks belong together (same PR or underlying issue) when GitHub shows no connection. They want to link them by hand and see the group as a bracket on the table's left edge.

## Goals

- Select 2+ rows, click **Link** in the bulk actions bar: they share a group.
- **Unlink** removes the selected rows from their group.
- Linked rows stay adjacent under any sort, with a bracket spanning them.
- Partners in another tab: a chain icon on the visible row, tooltip "linked with N tasks in other tabs".

## Non-goals

- No automatic linking by the sync. The sync never reads or writes the field.
- A task belongs to at most one group.

## Approaches

1. **`tasks.link_group uuid` column (picked).** One migration, realtime and optimistic updates work as for any field.
2. `task_links` pair table. Allows multiple groups per task, which a bracket cannot show; more code for no gain.
3. localStorage only. Links would not follow the user across devices.

## Design

- Migration: `alter table tasks add column link_group uuid` + index on `(user_id, link_group)`. Apply via the Management API query endpoint (never `supabase db push`).
- Link: if any selected row already has a group, reuse the first one found; otherwise `crypto.randomUUID()`. Rows whose old group is merged away keep nothing stale, since every member of the merged groups gets the new id.
- Unlink: set `link_group = null` on the selected rows. A group left with one member anywhere is cleared too.
- Ordering (`use-task-table.ts`): after the existing sort, each group's visible rows move up to the position of its first visible member, keeping their sorted order. Pure function in `src/lib/link-groups.ts`, unit-tested.
- Bracket: a narrow gutter in the checkbox cell. Each linked row knows whether it is first, middle, or last of its visible run and draws its part of the bracket.
- Rows of a group of one visible member with partners elsewhere show the chain icon only.

## Left to the builder

Bracket colour and exact gutter width, matching the existing dark theme.
