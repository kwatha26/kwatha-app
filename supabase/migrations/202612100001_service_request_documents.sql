alter table public.service_requests
  add column if not exists document_storage_path text,
  add column if not exists document_file_name text,
  add column if not exists document_content_type text,
  add column if not exists document_size_bytes bigint;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.service_requests'::regclass
      and conname = 'service_requests_document_metadata_complete'
  ) then
    alter table public.service_requests
      add constraint service_requests_document_metadata_complete check (
        (document_storage_path is null and document_file_name is null and document_content_type is null and document_size_bytes is null)
        or
        (service_id = 'assignments'
          and document_storage_path is not null
          and document_storage_path like student_id::text || '/' || id::text || '/%'
          and document_file_name is not null
          and document_content_type is not null
          and document_size_bytes between 1 and 20971520)
      );
  end if;
end;
$$;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'service-request-documents',
  'service-request-documents',
  false,
  20971520,
  array['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.oasis.opendocument.text', 'text/plain']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Students upload own service request documents" on storage.objects;
create policy "Students upload own service request documents"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'service-request-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "Students and staff read service request documents" on storage.objects;
create policy "Students and staff read service request documents"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'service-request-documents'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or (select public.is_resource_manager())
    )
  );

drop policy if exists "Students delete own service request documents" on storage.objects;
create policy "Students delete own service request documents"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'service-request-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create or replace function public.touch_service_request_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (
    new.student_id <> old.student_id or new.service_id <> old.service_id or
    new.service_title <> old.service_title or new.details <> old.details or
    new.created_at <> old.created_at or
    new.document_storage_path is distinct from old.document_storage_path or
    new.document_file_name is distinct from old.document_file_name or
    new.document_content_type is distinct from old.document_content_type or
    new.document_size_bytes is distinct from old.document_size_bytes
  ) then
    raise exception 'Request identity, student details, and attachments cannot be changed';
  end if;
  if tg_op = 'UPDATE' and new.reviewed_by is distinct from auth.uid() then
    raise exception 'The reviewer must be the signed-in user';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
