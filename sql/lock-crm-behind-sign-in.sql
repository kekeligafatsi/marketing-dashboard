-- STEP 2. Locks the CRM's shared data to an approved list of logins.
-- Run only AFTER the sign-in version of the CRM is live. All or nothing: any error changes nothing.
-- Put the approved emails in the list below. Don't commit real emails: this folder is on a public website.
-- Known limits: every approved login can technically read and change all leads (the app hides other
-- reps' leads, the database does not), and the authenticator code is only enforced for ad campaigns.
begin;

create table if not exists public.crm_access (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.crm_access enable row level security;  -- no rules on purpose: only the SQL Editor can change the list
revoke all on public.crm_access from anon, authenticated;

do $$
declare
  approved text[] := array['owner@example.com', 'rep@example.com'];
  missing text;
begin
  select string_agg(e, ', ') into missing from unnest(approved) e
  where not exists (select 1 from auth.users au where lower(au.email) = lower(e));
  if missing is not null then raise exception 'No login exists for: %', missing; end if;
  if not exists (select 1 from auth.users au join public.users u on u.id = au.id
                 where u.role = 'admin' and lower(au.email) in (select lower(e) from unnest(approved) e)) then
    raise exception 'The list needs at least one Manager admin, or nobody will have the owner view.';
  end if;
  -- The list is the whole truth: re-running with someone left out removes their access.
  delete from public.crm_access c where not exists (
    select 1 from auth.users au where au.id = c.user_id and lower(au.email) in (select lower(e) from unnest(approved) e));
  insert into public.crm_access (user_id)
  select au.id from auth.users au where lower(au.email) in (select lower(e) from unnest(approved) e)
  on conflict do nothing;
end $$;

create or replace function public.has_crm_access() returns boolean
language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.crm_access where user_id = (select auth.uid())) $$;
revoke all on function public.has_crm_access() from public, anon;
grant execute on function public.has_crm_access() to authenticated;

-- Rules add up, so every old open one has to go, whatever it is called.
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'dashboard_state' loop
    execute format('drop policy %I on public.dashboard_state', p.policyname);
  end loop;
end $$;
alter table public.dashboard_state enable row level security;
revoke all on public.dashboard_state from anon;
revoke all on public.dashboard_state from authenticated;
grant select, insert, update on public.dashboard_state to authenticated;
create policy crm_read on public.dashboard_state for select to authenticated using ((select public.has_crm_access()));
create policy crm_insert on public.dashboard_state for insert to authenticated with check ((select public.has_crm_access()));
create policy crm_update on public.dashboard_state for update to authenticated
  using ((select public.has_crm_access())) with check ((select public.has_crm_access()));

commit;

select au.email as can_open_the_crm from public.crm_access c join auth.users au on au.id = c.user_id order by 1;
