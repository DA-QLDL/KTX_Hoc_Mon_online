-- Run in Supabase SQL Editor, role postgres. Preserve worker data.
-- Room metadata is independent from resident records.
begin;
create table if not exists public.ktx_room_usage (
  ktx text not null,
  day text not null,
  room text not null,
  kind text not null default 'unused',
  label text not null default '',
  note text not null default '',
  updated_by uuid,
  updated_at timestamptz not null default now(),
  constraint ktx_room_usage_pk primary key (ktx,day,room),
  constraint ktx_room_usage_kind_chk check(kind in ('unused','warehouse','medical','isolation','other'))
);
create index if not exists ktx_room_usage_ktx_day_idx on public.ktx_room_usage(ktx,day);
-- SECURITY DEFINER avoids requiring direct read permissions to app_accounts in RLS.
create or replace function public.ktx_room_usage_is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
 select auth.uid() is not null and exists (
   select 1 from public.app_accounts a
   where a.user_id=auth.uid() and a.role='admin' and a.enabled is true
 );
$$;
revoke all on function public.ktx_room_usage_is_admin() from public;
grant execute on function public.ktx_room_usage_is_admin() to authenticated;
alter table public.ktx_room_usage enable row level security;
drop policy if exists ktx_room_usage_read on public.ktx_room_usage;
create policy ktx_room_usage_read on public.ktx_room_usage for select to authenticated using (true);
drop policy if exists ktx_room_usage_admin_insert on public.ktx_room_usage;
create policy ktx_room_usage_admin_insert on public.ktx_room_usage for insert to authenticated
 with check(public.ktx_room_usage_is_admin());
drop policy if exists ktx_room_usage_admin_update on public.ktx_room_usage;
create policy ktx_room_usage_admin_update on public.ktx_room_usage for update to authenticated
 using(public.ktx_room_usage_is_admin())
 with check(public.ktx_room_usage_is_admin());
grant select,insert,update on public.ktx_room_usage to authenticated;
commit;
