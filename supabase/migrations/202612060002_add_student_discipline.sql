alter table public.profiles
  add column if not exists discipline text;

do $$
begin
  alter table public.profiles
    add constraint profiles_discipline_allowed
    check (
      discipline is null or discipline in (
        'Civil Engineering',
        'Electronics and Computer Engineering',
        'Electronics & Computer Engineering',
        'Electrical Engineering',
        'Mechanical Engineering',
        'Metallurgical Engineering',
        'Mining Engineering',
        'Agricultural Engineering'
      )
    );
exception
  when duplicate_object then null;
end;
$$;

update public.profiles as profile
set discipline = nullif(btrim(auth_user.raw_user_meta_data ->> 'discipline'), '')
from auth.users as auth_user
where auth_user.id = profile.id
  and profile.discipline is null
  and auth_user.raw_user_meta_data ->> 'discipline' in (
    'Civil Engineering',
    'Electronics and Computer Engineering',
    'Electronics & Computer Engineering',
    'Electrical Engineering',
    'Mechanical Engineering',
    'Metallurgical Engineering',
    'Mining Engineering',
    'Agricultural Engineering'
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
    coalesce(
      nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
      'KWATHA user'
    ),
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
