-- Goes back to the shared document. Also put the previous CRM page version back.
-- The new tables are kept, because leads added or edited after the switch exist only there.
begin;
drop policy if exists crm_old_copy_admin_read on public.dashboard_state;
grant select, insert, update on public.dashboard_state to authenticated;
create policy crm_read on public.dashboard_state for select to authenticated using ((select public.has_crm_access()));
create policy crm_insert on public.dashboard_state for insert to authenticated with check ((select public.has_crm_access()));
create policy crm_update on public.dashboard_state for update to authenticated
  using ((select public.has_crm_access())) with check ((select public.has_crm_access()));
commit;
