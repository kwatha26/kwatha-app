do $$
begin
  if to_regclass('public.profiles') is null then
    raise exception 'public.profiles does not exist. Apply supabase/migrations/202612060001_create_profiles.sql through 202612060004_add_student_year_programme.sql first, in order.';
  end if;
  if exists (
    select required.column_name
    from unnest(array['id', 'full_name', 'phone_number', 'discipline', 'academic_year', 'programme_type', 'email', 'avatar_path', 'role', 'created_at', 'updated_at']) as required(column_name)
    where not exists (
      select 1 from information_schema.columns as present
      where present.table_schema = 'public'
        and present.table_name = 'profiles'
        and present.column_name = required.column_name
    )
  ) then
    raise exception 'public.profiles is missing required columns. Apply and verify profile migrations 001 through 004 before migration 005.';
  end if;
end;
$$;

alter table public.profiles
  add column if not exists email text,
  add column if not exists avatar_path text,
  add column if not exists role text not null default 'student';

update public.profiles set role = 'student' where role is null;
alter table public.profiles alter column role set default 'student';
alter table public.profiles alter column role set not null;

do $$
begin
  alter table public.profiles
    add constraint profiles_role_allowed
    check (role in ('student', 'manager', 'admin'));
exception
  when duplicate_object then null;
end;
$$;

update public.profiles as profile
set email = auth_user.email
from auth.users as auth_user
where auth_user.id = profile.id
  and profile.email is null
  and auth_user.email is not null;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin'
  );
$$;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

create or replace function public.is_resource_manager()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('manager', 'admin')
  );
$$;
revoke all on function public.is_resource_manager() from public, anon;
grant execute on function public.is_resource_manager() to authenticated;

drop policy if exists "Admins can view student profiles" on public.profiles;
create policy "Admins can view student profiles"
  on public.profiles for select to authenticated
  using ((select public.is_admin()));

revoke all on table public.profiles from public, anon;
revoke update on table public.profiles from authenticated;
revoke update (id, full_name, phone_number, discipline, academic_year, programme_type, email, avatar_path, role, created_at, updated_at)
  on table public.profiles from authenticated;
grant select on table public.profiles to authenticated;
grant update (full_name, phone_number, discipline, academic_year, programme_type, avatar_path)
  on table public.profiles to authenticated;

create or replace function public.set_student_manager(p_student_id uuid, p_make_manager boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can change manager access';
  end if;

  update public.profiles
  set role = case when p_make_manager then 'manager' else 'student' end
  where id = p_student_id and role in ('student', 'manager');

  if not found then
    raise exception 'Student profile was not found or cannot be changed';
  end if;
end;
$$;

revoke all on function public.set_student_manager(uuid, boolean) from public, anon;
grant execute on function public.set_student_manager(uuid, boolean) to authenticated;

create table if not exists public.module_resources (
  id uuid primary key default gen_random_uuid(),
  discipline text not null,
  module_name text not null,
  module_code text,
  category text not null check (category in ('past_papers', 'lecture_notes', 'videos', 'textbooks', 'study_guides', 'lab_manuals', 'other')),
  title text not null,
  description text,
  storage_path text not null,
  file_name text not null,
  content_type text,
  uploaded_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create index if not exists module_resources_lookup_idx
  on public.module_resources (discipline, module_name, category, created_at desc);

alter table public.module_resources enable row level security;
revoke all on table public.module_resources from public, anon;
grant select, insert, delete on public.module_resources to authenticated;

drop policy if exists "Authenticated users can view module resources" on public.module_resources;
create policy "Authenticated users can view module resources"
  on public.module_resources for select to authenticated using (true);

drop policy if exists "Managers can add module resources" on public.module_resources;
create policy "Managers can add module resources"
  on public.module_resources for insert to authenticated
  with check ((select public.is_resource_manager()) and uploaded_by = (select auth.uid()));

drop policy if exists "Managers can remove module resources" on public.module_resources;
create policy "Managers can remove module resources"
  on public.module_resources for delete to authenticated
  using ((select public.is_resource_manager()));

create table if not exists public.engineering_updates (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null,
  discipline text,
  posted_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);

create index if not exists engineering_updates_created_idx
  on public.engineering_updates (created_at desc);

alter table public.engineering_updates enable row level security;
revoke all on table public.engineering_updates from public, anon;
grant select, insert, delete on public.engineering_updates to authenticated;

drop policy if exists "Authenticated users can view engineering updates" on public.engineering_updates;
create policy "Authenticated users can view engineering updates"
  on public.engineering_updates for select to authenticated using (true);

drop policy if exists "Managers can post engineering updates" on public.engineering_updates;
create policy "Managers can post engineering updates"
  on public.engineering_updates for insert to authenticated
  with check ((select public.is_resource_manager()) and posted_by = (select auth.uid()));

drop policy if exists "Managers can remove engineering updates" on public.engineering_updates;
create policy "Managers can remove engineering updates"
  on public.engineering_updates for delete to authenticated
  using ((select public.is_resource_manager()));

insert into storage.buckets (id, name, public)
values ('engineering-resources', 'engineering-resources', false)
on conflict (id) do update set public = false;

drop policy if exists "Authenticated users can read engineering resource files" on storage.objects;
create policy "Authenticated users can read engineering resource files"
  on storage.objects for select to authenticated
  using (bucket_id = 'engineering-resources');

drop policy if exists "Managers can upload engineering resource files" on storage.objects;
create policy "Managers can upload engineering resource files"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'engineering-resources' and (select public.is_resource_manager()));

drop policy if exists "Managers can delete engineering resource files" on storage.objects;
create policy "Managers can delete engineering resource files"
  on storage.objects for delete to authenticated
  using (bucket_id = 'engineering-resources' and (select public.is_resource_manager()));

-- Keep profile photos private and scoped to a user's own UUID folder.
do $$
begin
  if exists (
    select 1 from storage.buckets
    where id = 'profile-avatars' and public
  ) then
    raise exception 'The profile-avatars bucket already exists as public. Review its current use and make it private manually before applying this migration.';
  end if;
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'profile-avatars', 'profile-avatars', false, 5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
set public = false,
    file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

drop policy if exists "Users can read profile avatars" on storage.objects;
create policy "Users can read profile avatars"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'profile-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users can upload profile avatars" on storage.objects;
create policy "Users can upload profile avatars"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'profile-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users can replace profile avatars" on storage.objects;
create policy "Users can replace profile avatars"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'profile-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'profile-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Users can remove profile avatars" on storage.objects;
create policy "Users can remove profile avatars"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'profile-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (
    id, full_name, phone_number, discipline, academic_year, programme_type, email, role
  )
  values (
    new.id,
    coalesce(nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''), 'KWATHA user'),
    nullif(btrim(new.raw_user_meta_data ->> 'phone_number'), ''),
    case
      when new.raw_user_meta_data ->> 'discipline' in (
        'Civil Engineering', 'Electronics and Computer Engineering',
        'Electronics & Computer Engineering', 'Electrical Engineering',
        'Mechanical Engineering', 'Metallurgical Engineering',
        'Mining Engineering', 'Agricultural Engineering'
      ) then new.raw_user_meta_data ->> 'discipline'
      else null
    end,
    case when new.raw_user_meta_data ->> 'academic_year' ~ '^[1-5]$'
      then (new.raw_user_meta_data ->> 'academic_year')::smallint else null end,
    case when new.raw_user_meta_data ->> 'programme_type' in ('normal', 'extended')
      then new.raw_user_meta_data ->> 'programme_type' else null end,
    new.email,
    'student'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

create or replace function public.sync_profile_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end;
$$;

drop trigger if exists on_auth_user_email_updated on auth.users;
create trigger on_auth_user_email_updated
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute procedure public.sync_profile_email();
