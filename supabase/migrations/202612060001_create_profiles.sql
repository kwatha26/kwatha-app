-- Foundational Kwatha profile table. Run before migrations 002 through 005.
-- If an existing public.profiles table is present, retain it and add any
-- missing application columns; never create a second profile table.

do $$
begin
  if to_regclass('public.profiles') is not null
     and not exists (
       select 1 from information_schema.columns
       where table_schema = 'public'
         and table_name = 'profiles'
         and column_name = 'id'
     ) then
    raise exception 'public.profiles already exists without an id column; inspect and migrate that table before continuing.';
  end if;
end;
$$;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default 'KWATHA user',
  phone_number text,
  discipline text,
  academic_year smallint,
  programme_type text,
  email text,
  avatar_path text,
  role text not null default 'student'
    constraint profiles_role_allowed check (role in ('student', 'manager', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists full_name text not null default 'KWATHA user',
  add column if not exists phone_number text,
  add column if not exists discipline text,
  add column if not exists academic_year smallint,
  add column if not exists programme_type text,
  add column if not exists email text,
  add column if not exists avatar_path text,
  add column if not exists role text not null default 'student',
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

do $$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles'
      and (
        (column_name in ('full_name', 'phone_number', 'discipline', 'programme_type', 'email', 'avatar_path', 'role')
          and data_type not in ('text', 'character varying'))
        or (column_name = 'academic_year' and data_type not in ('smallint', 'integer'))
        or (column_name in ('created_at', 'updated_at') and data_type <> 'timestamp with time zone')
      )
  ) then
    raise exception 'public.profiles has incompatible column types. Inspect the existing profile schema and safely reconcile it before continuing.';
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles'
      and column_name = 'id' and data_type = 'uuid'
  ) then
    raise exception 'public.profiles.id must be UUID to link profiles safely to auth.users.';
  end if;
  if exists (select 1 from public.profiles where id is null)
     or exists (select id from public.profiles group by id having count(*) > 1) then
    raise exception 'public.profiles has missing or duplicate IDs; resolve those rows before adding the Auth user relationship.';
  end if;
  if exists (
    select 1 from public.profiles as profile
    left join auth.users as auth_user on auth_user.id = profile.id
    where auth_user.id is null
  ) then
    raise exception 'public.profiles contains IDs without a matching auth.users account; reconcile them before adding the Auth user relationship.';
  end if;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_avatar_path_owner_check'
  ) then
    alter table public.profiles
      add constraint profiles_avatar_path_owner_check
      check (
        avatar_path is null or (
          split_part(avatar_path, '/', 1) = id::text
          and position('/' in avatar_path) > 0
        )
      );
  end if;
end;
$$;

alter table public.profiles alter column id set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and contype in ('p', 'u')
      and conkey = array[(select attnum from pg_attribute where attrelid = 'public.profiles'::regclass and attname = 'id')]
  ) then
    alter table public.profiles add constraint profiles_id_unique unique (id);
  end if;
end;
$$;

update public.profiles set full_name = 'KWATHA user' where full_name is null;
alter table public.profiles alter column full_name set default 'KWATHA user';
alter table public.profiles alter column full_name set not null;
update public.profiles set role = 'student' where role is null;
alter table public.profiles alter column role set default 'student';
alter table public.profiles alter column role set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and contype = 'f'
      and confrelid = 'auth.users'::regclass
      and conkey = array[(select attnum from pg_attribute where attrelid = 'public.profiles'::regclass and attname = 'id')]
      and confkey = array[(select attnum from pg_attribute where attrelid = 'auth.users'::regclass and attname = 'id')]
  ) then
    alter table public.profiles
      add constraint profiles_id_auth_user_fkey
      foreign key (id) references auth.users (id) on delete cascade;
  end if;
end;
$$;

update public.profiles as profile
set email = auth_user.email
from auth.users as auth_user
where auth_user.id = profile.id
  and profile.email is null
  and auth_user.email is not null;

alter table public.profiles enable row level security;
revoke all on table public.profiles from public, anon;
revoke update on table public.profiles from authenticated;
revoke update (id, full_name, phone_number, discipline, academic_year, programme_type, email, avatar_path, role, created_at, updated_at)
  on table public.profiles from authenticated;
grant select on table public.profiles to authenticated;
grant update (full_name, phone_number, discipline, academic_year, programme_type, avatar_path)
  on table public.profiles to authenticated;

drop policy if exists "Users can view their own profile" on public.profiles;
create policy "Users can view their own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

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

drop trigger if exists on_auth_user_created_create_profile on auth.users;
create trigger on_auth_user_created_create_profile
  after insert on auth.users
  for each row execute procedure public.create_profile_for_new_user();

-- Backfill only users with no profile. ON CONFLICT protects against concurrent
-- signups and never changes existing profile fields or roles.
insert into public.profiles (
  id, full_name, phone_number, discipline, academic_year,
  programme_type, email, role
)
select
  auth_user.id,
  coalesce(nullif(btrim(auth_user.raw_user_meta_data ->> 'full_name'), ''), 'KWATHA user'),
  nullif(btrim(auth_user.raw_user_meta_data ->> 'phone_number'), ''),
  case
    when auth_user.raw_user_meta_data ->> 'discipline' in (
      'Civil Engineering', 'Electronics and Computer Engineering',
      'Electronics & Computer Engineering', 'Electrical Engineering',
      'Mechanical Engineering', 'Metallurgical Engineering',
      'Mining Engineering', 'Agricultural Engineering'
    ) then auth_user.raw_user_meta_data ->> 'discipline'
    else null
  end,
  case
    when auth_user.raw_user_meta_data ->> 'academic_year' ~ '^[1-5]$'
      then (auth_user.raw_user_meta_data ->> 'academic_year')::smallint
    else null
  end,
  case
    when auth_user.raw_user_meta_data ->> 'programme_type' in ('normal', 'extended')
      then auth_user.raw_user_meta_data ->> 'programme_type'
    else null
  end,
  auth_user.email,
  'student'
from auth.users as auth_user
where not exists (
  select 1 from public.profiles as profile where profile.id = auth_user.id
)
on conflict (id) do nothing;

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

create or replace function public.set_profile_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_profile_updated_at on public.profiles;
create trigger set_profile_updated_at
  before update on public.profiles
  for each row execute procedure public.set_profile_updated_at();
