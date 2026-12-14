alter table public.profiles
  add column if not exists academic_year smallint,
  add column if not exists programme_type text;

do $$
begin
  alter table public.profiles
    add constraint profiles_academic_year_allowed
    check (academic_year is null or academic_year between 1 and 5);
exception
  when duplicate_object then null;
end;
$$;

do $$
begin
  alter table public.profiles
    add constraint profiles_programme_type_allowed
    check (programme_type is null or programme_type in ('normal', 'extended'));
exception
  when duplicate_object then null;
end;
$$;

update public.profiles as profile
set academic_year = coalesce(
      profile.academic_year,
      case
        when auth_user.raw_user_meta_data ->> 'academic_year' ~ '^[1-5]$'
          then (auth_user.raw_user_meta_data ->> 'academic_year')::smallint
        else null
      end
    ),
    programme_type = coalesce(
      profile.programme_type,
      case
        when auth_user.raw_user_meta_data ->> 'programme_type' in ('normal', 'extended')
          then auth_user.raw_user_meta_data ->> 'programme_type'
        else null
      end
    )
from auth.users as auth_user
where auth_user.id = profile.id
  and (profile.academic_year is null or profile.programme_type is null);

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
    case
      when new.raw_user_meta_data ->> 'academic_year' ~ '^[1-5]$'
        then (new.raw_user_meta_data ->> 'academic_year')::smallint
      else null
    end,
    case
      when new.raw_user_meta_data ->> 'programme_type' in ('normal', 'extended')
        then new.raw_user_meta_data ->> 'programme_type'
      else null
    end,
    new.email,
    'student'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;
