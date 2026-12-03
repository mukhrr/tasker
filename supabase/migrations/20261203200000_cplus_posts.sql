ALTER TABLE public.tasks
  ADD COLUMN bz_posted_at timestamptz,
  ADD COLUMN price_comment_posted_at timestamptz;

COMMENT ON COLUMN public.tasks.bz_posted_at IS
  'When the developer posted the BugZero checklist (or no-checklist note). Set by the sync from their comment or by the user; the sync never overwrites it.';

COMMENT ON COLUMN public.tasks.price_comment_posted_at IS
  'When the developer posted the price increase request. Set by the sync from their comment or by the user; the sync never overwrites it.';
