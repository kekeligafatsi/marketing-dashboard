-- Gives every CRM lead its own row, visible only to its rep and to admins who have entered
-- their authenticator code. Copies everything from the old shared document, which stays as a
-- read-only fallback. Run AFTER lock-crm-behind-sign-in.sql and the Dekells Manager update, and
-- put the matching CRM page live straight after. All or nothing: any error changes nothing.
begin;

do $$
declare missing text;
begin
  select string_agg(au.email::text, ', ') into missing
  from public.crm_access a join auth.users au on au.id = a.user_id join public.users u on u.id = a.user_id
  where u.role = 'admin' and not exists (select 1 from auth.mfa_factors f where f.user_id = a.user_id and f.status = 'verified');
  if missing is not null then
    raise exception 'These admins must set up their authenticator in Dekells Manager first: %. Nothing was changed.', missing;
  end if;
end $$;

-- ── Who is asking ───────────────────────────────────────────────────────────
create or replace function public.is_crm_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select auth.jwt())->>'aal', '') = 'aal2' and exists (
    select 1 from public.crm_access a join public.users u on u.id = a.user_id
    where a.user_id = (select auth.uid()) and u.role = 'admin')
$$;

-- Same rules as whatsAppNumber() in index.html (tests/sql-rules.test.js compares the two).
create or replace function public.crm_phone_key(phone text) returns text
language plpgsql immutable set search_path = '' as $$
declare d text;
begin
  select regexp_replace(p, '[^0-9]', '', 'g') into d
  from unnest(regexp_split_to_array(coalesce(phone, ''), '[/,;|&\n]|\yor\y', 'i')) with ordinality t(p, o)
  where p ~ '[0-9]' order by o limit 1;
  d := coalesce(d, '');
  if d like '00%' then d := substr(d, 3); end if;
  if d ~ '^0[0-9]{9}(0[0-9]{9})*$' then d := '233' || substr(d, 2, 9);
  elsif d ~ '^2330[0-9]{9}$' then d := '233' || substr(d, 5);
  elsif d ~ '^[2-5][0-9]{8}$' then d := '233' || d;
  end if;
  return case when d ~ '^[1-9][0-9]{9,14}$' then d else '' end;
end $$;

-- ── Tables ──────────────────────────────────────────────────────────────────
create table public.crm_leads (
  id text primary key,
  assigned_to uuid references auth.users(id) on delete set null,
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  phone_key text not null default '',
  broadcast_sent_at timestamptz,
  deleted_at timestamptz,               -- set = in the Trash
  version bigint not null default 1,    -- a save only goes through if this hasn't moved
  updated_at timestamptz not null default now()
);
create index crm_leads_assigned_to on public.crm_leads (assigned_to);
create index crm_leads_phone_key on public.crm_leads (phone_key) where phone_key <> '';

create table public.crm_activity (
  id uuid primary key default gen_random_uuid(),
  assigned_to uuid references auth.users(id) on delete set null,
  text text not null check (length(text) <= 500),
  created_at timestamptz not null default now()
);
create index crm_activity_recent on public.crm_activity (created_at desc);

create table public.crm_settings (
  key text primary key check (key in ('shared', 'admin')),
  value jsonb not null check (jsonb_typeof(value) = 'object'),
  version bigint not null default 1
);

create or replace function public.crm_leads_before_save() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.phone_key := public.crm_phone_key(new.data->>'phone');
  if tg_op = 'INSERT' then new.version := 1;
  -- A broadcast tick alone is not an edit, so it must not make someone's open edit a conflict.
  elsif (new.data, new.assigned_to, new.deleted_at) is distinct from (old.data, old.assigned_to, old.deleted_at) then
    new.version := old.version + 1; new.updated_at := clock_timestamp();
  else new.version := old.version; new.updated_at := old.updated_at;
  end if;
  return new;
end $$;
create trigger crm_leads_before_save before insert or update on public.crm_leads
  for each row execute function public.crm_leads_before_save();

create or replace function public.crm_settings_before_save() returns trigger
language plpgsql set search_path = '' as $$ begin new.version := old.version + 1; return new; end $$;
create trigger crm_settings_before_save before update on public.crm_settings
  for each row execute function public.crm_settings_before_save();

-- ── Rules ───────────────────────────────────────────────────────────────────
alter table public.crm_leads enable row level security;
alter table public.crm_activity enable row level security;
alter table public.crm_settings enable row level security;
revoke all on public.crm_leads, public.crm_activity, public.crm_settings from public, anon, authenticated;
grant select, delete on public.crm_leads to authenticated;
grant insert (id, assigned_to, data, deleted_at), update (assigned_to, data, deleted_at) on public.crm_leads to authenticated;
grant select, insert (id, assigned_to, text) on public.crm_activity to authenticated;
grant select, update (value) on public.crm_settings to authenticated;

create policy leads_read on public.crm_leads for select to authenticated
  using ((select public.is_crm_admin()) or (assigned_to = (select auth.uid()) and (select public.has_crm_access())));
create policy leads_add on public.crm_leads for insert to authenticated
  with check ((select public.is_crm_admin()) or (assigned_to = (select auth.uid()) and (select public.has_crm_access())));
create policy leads_edit on public.crm_leads for update to authenticated
  using ((select public.is_crm_admin()) or (assigned_to = (select auth.uid()) and (select public.has_crm_access())))
  with check ((select public.is_crm_admin()) or (assigned_to = (select auth.uid()) and (select public.has_crm_access())));
create policy leads_remove on public.crm_leads for delete to authenticated using ((select public.is_crm_admin()));

create policy activity_read on public.crm_activity for select to authenticated
  using ((select public.is_crm_admin()) or (assigned_to = (select auth.uid()) and (select public.has_crm_access())));
create policy activity_add on public.crm_activity for insert to authenticated
  with check ((select public.is_crm_admin()) or (assigned_to = (select auth.uid()) and (select public.has_crm_access())));

create policy settings_read on public.crm_settings for select to authenticated
  using ((select public.is_crm_admin()) or (key = 'shared' and (select public.has_crm_access())));
create policy settings_edit on public.crm_settings for update to authenticated
  using ((select public.is_crm_admin())) with check ((select public.is_crm_admin()));

-- ── Actions that reach beyond the caller's own rows ─────────────────────────
-- Ticks every lead with the same number, so a client saved by two reps is messaged once.
create or replace function public.crm_mark_broadcast(p_lead text, p_sent boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  select phone_key into k from public.crm_leads
  where id = p_lead and (public.is_crm_admin() or (assigned_to = auth.uid() and public.has_crm_access()));
  if k is null then raise exception 'You do not have access to that lead.'; end if;
  update public.crm_leads set broadcast_sent_at = case when p_sent then now() end
  where id = p_lead or (k <> '' and phone_key = k);
end $$;

create or replace function public.crm_reset_broadcast() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_crm_admin() then raise exception 'Admins only.'; end if;
  update public.crm_leads set broadcast_sent_at = null where broadcast_sent_at is not null;
end $$;

create or replace function public.crm_members() returns table (user_id uuid, label text, is_admin boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_crm_admin() then raise exception 'Admins only.'; end if;
  return query select a.user_id, coalesce(nullif(trim(au.raw_user_meta_data->>'full_name'), ''), au.email::text), coalesce(u.role::text = 'admin', false)
  from public.crm_access a join auth.users au on au.id = a.user_id left join public.users u on u.id = a.user_id order by 2;
end $$;

-- Moves every lead (Trash included) from one person to another; p_from null = leads with no rep.
create or replace function public.crm_move_leads(p_from uuid, p_to uuid) returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer; name text;
begin
  select m.label into name from public.crm_members() m where m.user_id = p_to;  -- also refuses non-admins
  if name is null then raise exception 'That person is not on the CRM access list.'; end if;
  update public.crm_leads set assigned_to = p_to, data = data || jsonb_build_object('loggedBy', name)
  where assigned_to is not distinct from p_from;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.is_crm_admin(), public.crm_mark_broadcast(text, boolean), public.crm_reset_broadcast(),
  public.crm_members(), public.crm_move_leads(uuid, uuid) from public, anon;
grant execute on function public.is_crm_admin(), public.crm_mark_broadcast(text, boolean), public.crm_reset_broadcast(),
  public.crm_members(), public.crm_move_leads(uuid, uuid) to authenticated;

-- ── Copy the old document ───────────────────────────────────────────────────
do $$
declare doc jsonb; expected int; copied int;
begin
  select value into doc from public.dashboard_state where key = 'marketing-dashboard' for update;
  if doc is null or jsonb_typeof(doc->'entries') is distinct from 'array' then raise exception 'The old CRM data was not found. Nothing was changed.'; end if;

  insert into public.crm_leads (id, assigned_to, data, deleted_at, broadcast_sent_at)
  select coalesce(nullif(x.e->>'id', ''), gen_random_uuid()::text), au.id, x.e - 'assignedToId' - 'deletedAt',
         case when x.trashed then coalesce(nullif(x.e->>'deletedAt', '')::timestamptz, now()) end,
         nullif(doc->'broadcastSent'->>(x.e->>'id'), '')::timestamptz
  from (select e, false as trashed from jsonb_array_elements(doc->'entries') e
        union all select e, true from jsonb_array_elements(case when jsonb_typeof(doc->'trash') = 'array' then doc->'trash' else '[]' end) e) x
  left join auth.users au on au.id::text = x.e->>'assignedToId';
  get diagnostics copied = row_count;
  expected := jsonb_array_length(doc->'entries') + case when jsonb_typeof(doc->'trash') = 'array' then jsonb_array_length(doc->'trash') else 0 end;
  if copied <> expected then raise exception 'Copied % leads but expected %. Nothing was changed.', copied, expected; end if;

  -- Old activity lines don't say whose lead they are about, so only admins see them.
  insert into public.crm_activity (text, created_at)
  select left(a->>'text', 500), coalesce(nullif(a->>'createdAt', '')::timestamptz, now())
  from jsonb_array_elements(case when jsonb_typeof(doc->'activity') = 'array' then doc->'activity' else '[]' end) a
  where coalesce(a->>'text', '') <> '';

  insert into public.crm_settings (key, value) values
    ('shared', jsonb_strip_nulls(jsonb_build_object('targets', doc->'targets', 'revenueTarget', doc->'revenueTarget', 'leadTarget', doc->'leadTarget',
      'repRoles', doc->'repRoles', 'whatsappMessage', doc->'whatsappMessage'))),
    ('admin', jsonb_build_object('history', coalesce(doc->'history', '[]'), 'adBroadcast',
      (select coalesce(jsonb_object_agg(k, v), '{}') from jsonb_each(case when jsonb_typeof(doc->'broadcastSent') = 'object' then doc->'broadcastSent' else '{}' end) b(k, v) where k like 'ad:%')));
end $$;

-- The old document becomes a read-only fallback for admins.
drop policy if exists crm_read on public.dashboard_state;
drop policy if exists crm_insert on public.dashboard_state;
drop policy if exists crm_update on public.dashboard_state;
revoke all on public.dashboard_state from authenticated;
grant select on public.dashboard_state to authenticated;
create policy crm_old_copy_admin_read on public.dashboard_state for select to authenticated using ((select public.is_crm_admin()));

commit;

select coalesce(au.email::text, '(no rep)') as rep, count(*) filter (where l.deleted_at is null) as leads, count(*) filter (where l.deleted_at is not null) as in_trash
from public.crm_leads l left join auth.users au on au.id = l.assigned_to group by 1 order by 1;
