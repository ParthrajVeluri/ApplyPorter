-- Job applications and the history of their status. Each user reaches only their own rows.
-- Nothing else about a user may be stored: no resume, facts, answers, letters or job descriptions.

create type public.application_status as enum ('applied', 'interviewing', 'offer', 'rejected', 'withdrawn');
create type public.change_source as enum ('manual', 'extension', 'gmail');

create table public.applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  company text not null check (char_length(btrim(company)) between 1 and 200),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  -- Shown as a link, so nothing but web addresses may get in, also when the server is bypassed.
  link text check (link ~* '^https?://' and char_length(link) <= 2000),
  applied_on date not null default current_date,
  status public.application_status not null default 'applied',
  source public.change_source not null default 'manual', -- who added it
  status_source public.change_source not null default 'manual', -- who set the current status
  created_at timestamptz not null default now()
);
create index applications_of_user on public.applications (user_id, applied_on desc, created_at desc);

create table public.status_changes (
  id bigint generated always as identity primary key,
  application_id uuid not null references public.applications on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  status public.application_status not null,
  source public.change_source not null,
  changed_at timestamptz not null default now()
);
create index status_changes_of_application on public.status_changes (application_id, id);
create index status_changes_of_user on public.status_changes (user_id);

-- The history writes itself, together with the change, so it cannot be forgotten or forged.
create function public.note_status_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.status_changes (application_id, user_id, status, source)
  values (new.id, new.user_id, new.status, new.status_source);
  return null;
end $$;
revoke execute on function public.note_status_change() from public, anon, authenticated;

create trigger application_added after insert on public.applications
  for each row execute function public.note_status_change();
create trigger status_changed after update of status on public.applications
  for each row when (old.status is distinct from new.status) execute function public.note_status_change();

alter table public.applications enable row level security;
alter table public.status_changes enable row level security;

create policy "own applications" on public.applications for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "own history" on public.status_changes for select to authenticated
  using ((select auth.uid()) = user_id);

revoke all on public.applications, public.status_changes from anon, authenticated;
grant select, delete on public.applications to authenticated;
grant insert (company, title, link, applied_on, status, source, status_source) on public.applications to authenticated;
grant update (company, title, link, applied_on, status, status_source) on public.applications to authenticated;
grant select on public.status_changes to authenticated;

-- Lets users delete their own account, with everything in it, without a secret key on the server.
create function public.delete_account() returns void
language sql security definer set search_path = '' as $$
  delete from auth.users where id = (select auth.uid());
$$;
revoke execute on function public.delete_account() from public, anon;
grant execute on function public.delete_account() to authenticated;
