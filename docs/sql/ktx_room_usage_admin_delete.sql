-- QLKTX: Admin may remove empty-room inventory records.
-- This permission applies ONLY to public.ktx_room_usage.
-- It does NOT grant DELETE on public.ktx_workers or worker history.
begin;
grant delete on table public.ktx_room_usage to authenticated;
drop policy if exists ktx_room_usage_admin_delete on public.ktx_room_usage;
create policy ktx_room_usage_admin_delete
  on public.ktx_room_usage for delete to authenticated
  using (public.ktx_room_usage_is_admin());
commit;
