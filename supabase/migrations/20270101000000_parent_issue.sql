ALTER TABLE public.tasks
  ADD COLUMN parent_issue text;

COMMENT ON COLUMN public.tasks.parent_issue IS
  'Parent issue as lowercase owner/repo#number. Null: unknown, the sync may fill it. Empty: detached by the user, the sync leaves it.';
