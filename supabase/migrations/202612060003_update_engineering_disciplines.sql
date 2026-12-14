alter table public.profiles
  drop constraint if exists profiles_discipline_allowed;

update public.profiles
set discipline = 'Electronics and Computer Engineering'
where discipline = 'Electronics & Computer Engineering';

update auth.users
set raw_user_meta_data = jsonb_set(
  raw_user_meta_data,
  '{discipline}',
  to_jsonb('Electronics and Computer Engineering'::text)
)
where raw_user_meta_data ->> 'discipline' = 'Electronics & Computer Engineering';

alter table public.profiles
  add constraint profiles_discipline_allowed
  check (
    discipline is null or discipline in (
      'Civil Engineering',
      'Electronics and Computer Engineering',
      'Electrical Engineering',
      'Mechanical Engineering',
      'Metallurgical Engineering',
      'Mining Engineering',
      'Agricultural Engineering'
    )
  );
