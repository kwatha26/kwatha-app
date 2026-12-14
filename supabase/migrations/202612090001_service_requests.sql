create table if not exists public.service_requests (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete cascade,
  service_id text not null check (service_id in ('assignments', 'apps', 'websites', 'jobs')),
  service_title text not null,
  details text not null check (char_length(trim(details)) between 10 and 3000),
  status text not null default 'Received' check (status in ('Received', 'In Progress', 'Completed', 'Declined')),
  admin_response text,
  reviewed_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists service_requests_student_created_idx
  on public.service_requests (student_id, created_at desc);
create index if not exists service_requests_created_idx
  on public.service_requests (created_at desc);

alter table public.service_requests enable row level security;

drop policy if exists "Students create own service requests" on public.service_requests;
create policy "Students create own service requests"
  on public.service_requests for insert to authenticated
  with check (student_id = (select auth.uid()) and status = 'Received' and reviewed_by is null and admin_response is null);

drop policy if exists "Students read own service requests" on public.service_requests;
create policy "Students read own service requests"
  on public.service_requests for select to authenticated
  using (student_id = (select auth.uid()) or (select public.is_resource_manager()));

drop policy if exists "Managers update service requests" on public.service_requests;
create policy "Managers update service requests"
  on public.service_requests for update to authenticated
  using ((select public.is_resource_manager()))
  with check ((select public.is_resource_manager()));

grant select, insert, update on public.service_requests to authenticated;

create or replace function public.touch_service_request_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (
    new.student_id <> old.student_id or new.service_id <> old.service_id or
    new.service_title <> old.service_title or new.details <> old.details or
    new.created_at <> old.created_at
  ) then
    raise exception 'Request identity and student-submitted details cannot be changed';
  end if;
  if tg_op = 'UPDATE' and new.reviewed_by is distinct from auth.uid() then
    raise exception 'The reviewer must be the signed-in user';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists service_requests_touch_updated_at on public.service_requests;
create trigger service_requests_touch_updated_at
  before update on public.service_requests
  for each row execute function public.touch_service_request_updated_at();
