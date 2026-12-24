-- Leads are recomputed by every sync, so hiding one has to be stored apart
-- from the sync log.
create table public.dismissed_leads (
  user_id uuid not null references auth.users(id) on delete cascade,
  issue_url text not null,
  dismissed_at timestamptz not null default now(),
  primary key (user_id, issue_url)
);

alter table public.dismissed_leads enable row level security;

create policy "Users can manage own dismissed leads"
  on public.dismissed_leads for all
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, delete on public.dismissed_leads to authenticated;
