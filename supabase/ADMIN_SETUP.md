# Supabase setup and initial administrator

## Why the earlier SQL failed

The statement that grants the first administrator only updates `public.profiles`; it does not create the table. The foundational profile table is created by migration `202612060001_create_profiles.sql`. Supabase SQL Editor does not apply files from this repository automatically. The reported `42P01` means `public.profiles` was absent in the selected project/schema when the bootstrap statement ran.

The application uses Supabase Auth's `auth.users` for identity and credentials and one app profile table, `public.profiles`, keyed by the same Auth UUID. Migration 001 retains that table if it already exists; it does not create a second profile system. It backfills only Auth users without a matching profile and never overwrites existing profile fields or roles.

## 1. Inspect existing tables first

Run this read-only query in Supabase SQL Editor:

```sql
select table_schema, table_name
from information_schema.tables
where table_schema = 'public'
  and table_type = 'BASE TABLE'
order by table_name;
```

If a different table already stores Kwatha profiles, stop and reconcile it before applying these migrations. If `public.profiles` already exists, migration 001 expects a UUID `id` column whose values correspond to `auth.users.id`. It stops with an error if existing IDs cannot safely support that relationship. Resolve any reported orphaned or duplicate IDs before continuing.

## 2. Apply the five migrations in order

In Supabase SQL Editor, execute the complete contents of one file at a time. Confirm success before moving to the next:

1. `202612060001_create_profiles.sql` — profile schema, RLS, signup/email triggers, existing-user backfill, and avatar path.
2. `202612060002_add_student_discipline.sql` — discipline constraint and safe metadata backfill.
3. `202612060003_update_engineering_disciplines.sql` — canonical discipline name.
4. `202612060004_add_student_year_programme.sql` — year/programme fields, constraints, and safe backfill.
5. `202612060005_add_resource_management.sql` — roles, resource/update tables, and private Storage buckets and policies.

Do not run the administrator bootstrap below until all five migrations succeed. These files have timestamp order 001 through 005 and later files depend on earlier profile columns and functions. The scripts have some idempotent operations, but execute them once in order; if a statement fails, inspect the database state before retrying the whole file.

Migration 003 changes existing `Electronics & Computer Engineering` values in both `public.profiles` and `auth.users.raw_user_meta_data` to the canonical name `Electronics and Computer Engineering`. Review this targeted normalization if you need to preserve the original metadata wording exactly.

## 3. Grant the first administrator using the Auth UUID

In Supabase Dashboard, open **Authentication → Users**, locate the already registered account that should administer the project, and copy its **UID**. Do not use an email, password, or a user-supplied profile field to identify the account.

Verify the UUID by replacing the placeholder below:

```sql
select auth_user.id, profile.email, profile.role
from auth.users as auth_user
join public.profiles as profile on profile.id = auth_user.id
where auth_user.id = 'PASTE-AUTH-USER-UUID-HERE'::uuid;
```

Confirm the row belongs to the intended registered account. Then run this one-time bootstrap statement with the same UUID:

```sql
update public.profiles as profile
set role = 'admin'
from auth.users as auth_user
where profile.id = auth_user.id
  and auth_user.id = 'PASTE-AUTH-USER-UUID-HERE'::uuid
  and profile.role = 'student'
  and not exists (
    select 1
    from public.profiles as existing_admin
    where existing_admin.role = 'admin'
  )
returning profile.id, profile.email, profile.role;
```

Replace the placeholder with the verified Auth UUID. One returned row confirms the initial grant. Zero rows means the UUID did not identify a student profile or an administrator already exists. Once an administrator exists, use the app's manager controls for later role assignments.

This bootstrap is intended to be run by the project owner in SQL Editor. Ordinary app users cannot update `profiles.role`; the migration grants them update access only to their own editable profile columns. `set_student_manager()` separately checks `public.is_admin()` and can change only student/manager roles.

## 4. Roles, files, and access

- New registrations and backfilled profiles without an existing profile receive the `student` role. Existing profile roles are left untouched.
- The login Student/Admin choice is checked against `public.profiles.role`; selecting Admin does not grant administrator access.
- Administrators can promote or demote student accounts through the app. Managers cannot grant roles.
- Managers and administrators can upload module resources and publish engineering updates. RLS policies enforce these permissions.
- Authenticated students can read shared resource records, download resource files through signed URLs, and read engineering updates.
- User profile pictures are stored in the private `profile-avatars` bucket under each user's UUID folder. Each user can read, upload, replace, and remove objects only in their own folder. The profile's `avatar_path` is limited to that user's folder. Each new picture is saved under a new unique path, and the profile points to the latest one; previous image files are retained.
- Profile email is copied from Auth at registration and during the profile backfill only where a new profile is inserted. The email-sync trigger updates the profile email when the Auth email changes.
- `public.profiles`, `public.module_resources`, and `public.engineering_updates` have RLS enabled. Migrations create private `engineering-resources` and `profile-avatars` buckets.

## 5. Dashboard configuration

Never put a service-role key or database password in frontend code. This browser-native app reads the Supabase URL and public anon/publishable key from `supabase-config.js`; it does not load `.env.local`. Migrations 005 and 010 create the private buckets and policies; no separate bucket creation is needed in the Dashboard. Confirm the Email Auth provider is enabled in Supabase Authentication settings and configure the intended email-confirmation policy there.

If `profile-avatars` already exists and is public, migration 005 stops with an error so its current use can be reviewed before making it private. The migration does not delete stored objects.

## 6. Verification checklist

- [ ] `public.profiles` exists with `id`, `full_name`, `phone_number`, `discipline`, `academic_year`, `programme_type`, `email`, `avatar_path`, `role`, `created_at`, and `updated_at`.
- [ ] `public.profiles.id` is UUID, uniquely identifies the profile, references `auth.users.id`, and RLS is enabled.
- [ ] Existing Auth users lacking a profile now have one, while existing profiles and elevated roles remain unchanged.
- [ ] Register a test account. Its profile has the same UUID and role `student`.
- [ ] Sign in as Student and confirm study modules use the chosen discipline, year, and programme.
- [ ] Sign in to the bootstrapped account as Admin and confirm the Admin console can list student accounts.
- [ ] Promote a test student to Manager. Confirm manager tools appear; confirm ordinary students cannot use them.
- [ ] As Manager, upload a resource and post an update. Confirm a student can see the update and open the resource.
- [ ] As an ordinary student, try to invoke `set_student_manager()` or insert a resource/update directly; confirm the database rejects the operation.
- [ ] As a student, try to update `profiles.role`; confirm the database rejects it.
- [ ] Change an Auth email and confirm the profile email synchronizes.
- [ ] Upload a profile picture and confirm it remains after reload. Replace it and confirm the displayed image changes.
- [ ] Try to save an avatar object under another user's UUID folder; confirm Storage rejects it.
