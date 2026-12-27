-- STEP 1. READ ONLY, changes nothing. Shows who has a login, whose leads are whose,
-- and the current rules on the CRM's shared table. Run in Supabase > SQL Editor.
select '1 login' as section, au.email::text as item,
       concat('manager role: ', coalesce(u.role::text, 'none'), ' | last sign-in: ', coalesce(au.last_sign_in_at::date::text, 'never')) as detail
from auth.users au left join public.users u on u.id = au.id
union all
select '2 leads by rep', coalesce(nullif(e->>'loggedBy', ''), '(blank)'),
       concat(count(*), ' leads | linked login: ', coalesce(max(au.email::text), 'NONE'))
from public.dashboard_state d
cross join lateral jsonb_array_elements(d.value::jsonb->'entries') e
left join auth.users au on au.id::text = e->>'assignedToId'
where d.key = 'marketing-dashboard'
group by e->>'loggedBy', e->>'assignedToId'
union all
select '3 rows in table', key::text, 'updated ' || updated_at::text from public.dashboard_state
union all
select '4 rule', policyname::text, concat(cmd, ' | to ', roles::text, ' | using ', qual, ' | check ', with_check)
from pg_policies where schemaname = 'public' and tablename = 'dashboard_state'
union all
select '5 rules switched on', relname::text, relrowsecurity::text
from pg_class where oid = 'public.dashboard_state'::regclass
order by 1, 2;
