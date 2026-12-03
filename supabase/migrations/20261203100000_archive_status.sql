-- Moving a task to a status labelled "Archive" or "Archived" archives it, from
-- any writer (table, extension, sync). Matched by label because the key is the
-- user's own (here the renamed `wasted`).
-- Applied by hand through the Management API (never `supabase db push`).
begin;

create or replace function public.archive_on_archive_status()
returns trigger
language plpgsql
as $function$
begin
  if exists (
    select 1 from public.user_statuses s
    where s.user_id = new.user_id
      and s.key = new.status
      and lower(trim(s.label)) in ('archive', 'archived')
  ) then
    new.archived := true;
  end if;
  return new;
end;
$function$;

drop trigger if exists tasks_archive_on_archive_status on public.tasks;
create trigger tasks_archive_on_archive_status
  before insert or update of status on public.tasks
  for each row execute function public.archive_on_archive_status();

-- Tasks already sitting on such a status.
update public.tasks t set archived = true
from public.user_statuses s
where s.user_id = t.user_id and s.key = t.status
  and lower(trim(s.label)) in ('archive', 'archived')
  and not t.archived;

commit;
