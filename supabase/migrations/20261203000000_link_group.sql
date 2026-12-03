ALTER TABLE public.tasks
  ADD COLUMN link_group uuid;

CREATE INDEX tasks_user_link_group_idx
  ON public.tasks (user_id, link_group)
  WHERE link_group IS NOT NULL;

COMMENT ON COLUMN public.tasks.link_group IS
  'Tasks the user linked by hand share this id. Never set by the sync.';
