ALTER TABLE public.tasks
  ADD COLUMN prs jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.tasks.prs IS
  'Every PR for the issue: [{url, title, state, created_at, removed?}]. pr_url is the current one.';
