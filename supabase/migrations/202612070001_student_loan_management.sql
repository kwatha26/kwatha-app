-- Student loan records are isolated from resource-manager permissions.
-- Apply after migrations 001 through 005.

create table if not exists public.loan_products (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text not null,
  eligibility_requirements text not null,
  required_documents text[] not null default array['identity_document', 'enrollment_proof', 'income_proof']::text[],
  minimum_amount numeric(12, 2) not null,
  maximum_amount numeric(12, 2) not null,
  annual_rate_percent numeric(7, 4) not null check (annual_rate_percent >= 0),
  fixed_fee numeric(12, 2) not null default 0 check (fixed_fee >= 0),
  minimum_repayment_months integer not null check (minimum_repayment_months > 0),
  maximum_repayment_months integer not null check (maximum_repayment_months >= minimum_repayment_months and maximum_repayment_months <= 600),
  is_active boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint loan_products_required_documents_allowed check (
    required_documents <@ array['identity_document', 'enrollment_proof', 'income_proof', 'other']::text[]
  ),
  constraint loan_products_lending_limits check (
    minimum_amount >= 50 and maximum_amount <= 400 and maximum_amount >= minimum_amount
  )
);

create table if not exists public.loan_applications (
  id uuid primary key default gen_random_uuid(),
  application_number text not null unique default (
    'KWL-' || to_char(now(), 'YYYY') || '-' ||
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))
  ),
  student_id uuid not null references public.profiles(id) on delete restrict,
  product_id uuid not null references public.loan_products(id) on delete restrict,
  applicant_name text,
  applicant_email text,
  applicant_phone text,
  contact_phone text,
  institution text not null,
  student_number text not null,
  discipline text not null,
  academic_year smallint not null check (academic_year between 1 and 5),
  programme_type text not null check (programme_type in ('normal', 'extended')),
  requested_amount numeric(12, 2) not null check (requested_amount > 0),
  purpose text not null,
  repayment_months integer not null check (repayment_months between 1 and 600),
  employment_status text not null check (employment_status in ('employed', 'self-employed', 'unemployed', 'part-time', 'other')),
  monthly_income numeric(12, 2) not null check (monthly_income >= 0),
  other_monthly_income numeric(12, 2) not null default 0 check (other_monthly_income >= 0),
  monthly_expenses numeric(12, 2) not null check (monthly_expenses >= 0),
  existing_monthly_obligations numeric(12, 2) not null check (existing_monthly_obligations >= 0),
  affordability_assessed boolean not null default false,
  status text not null default 'Draft' check (status in (
    'Draft', 'Submitted', 'Under Review', 'Additional Information Required',
    'Approved', 'Declined', 'Agreement Pending', 'Ready for Disbursement',
    'Disbursed', 'Active', 'Fully Repaid', 'Defaulted', 'Cancelled'
  )),
  decision text check (decision in ('Approved', 'Declined')),
  decision_reason text,
  additional_information_request text,
  additional_information_response text,
  reviewed_by uuid references public.profiles(id) on delete set null,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists loan_applications_student_created_idx
  on public.loan_applications (student_id, created_at desc);
create index if not exists loan_applications_status_created_idx
  on public.loan_applications (status, created_at desc);

create table if not exists public.loans (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null unique references public.loan_applications(id) on delete restrict,
  student_id uuid not null references public.profiles(id) on delete restrict,
  product_id uuid not null references public.loan_products(id) on delete restrict,
  status text not null default 'Agreement Pending' check (status in (
    'Agreement Pending', 'Ready for Disbursement', 'Disbursed', 'Active',
    'Fully Repaid', 'Defaulted', 'Cancelled'
  )),
  status_reason text,
  principal numeric(12, 2) not null check (principal > 0),
  annual_rate_percent_snapshot numeric(7, 4) not null check (annual_rate_percent_snapshot >= 0),
  fixed_fee_snapshot numeric(12, 2) not null check (fixed_fee_snapshot >= 0),
  repayment_months_snapshot integer not null check (repayment_months_snapshot between 1 and 600),
  finance_charge numeric(12, 2) not null check (finance_charge >= 0),
  total_repayment numeric(12, 2) not null check (total_repayment >= principal),
  instalment_amount numeric(12, 2) not null check (instalment_amount > 0),
  calculation_method text not null default 'fixed_monthly_amortization_v1',
  agreement_accepted_at timestamptz,
  disbursed_amount numeric(12, 2) not null default 0 check (disbursed_amount >= 0),
  disbursed_at timestamptz,
  disbursed_by uuid references public.profiles(id) on delete restrict,
  disbursement_reference text,
  disbursement_method text,
  outstanding_balance numeric(12, 2) not null default 0 check (outstanding_balance >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint loans_disbursement_fields_consistent check (
    (disbursed_amount = 0 and disbursed_at is null and disbursed_by is null and disbursement_reference is null)
    or (disbursed_amount > 0 and disbursed_at is not null and disbursed_by is not null and nullif(btrim(disbursement_reference), '') is not null)
  )
);

create index if not exists loans_student_created_idx on public.loans (student_id, created_at desc);
create index if not exists loans_status_idx on public.loans (status);
create unique index if not exists loans_disbursement_reference_unique_idx
  on public.loans (lower(btrim(disbursement_reference)))
  where disbursed_amount > 0;

create table if not exists public.loan_documents (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete restrict,
  application_id uuid references public.loan_applications(id) on delete restrict,
  loan_id uuid references public.loans(id) on delete restrict,
  document_type text not null check (document_type in (
    'identity_document', 'enrollment_proof', 'income_proof', 'other', 'agreement'
  )),
  storage_path text not null unique,
  file_name text not null,
  content_type text not null check (content_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  file_size_bytes bigint not null check (file_size_bytes > 0 and file_size_bytes <= 10485760),
  student_visible boolean not null default false,
  reviewed_by uuid references public.profiles(id) on delete set null,
  review_status text not null default 'Pending' check (review_status in ('Pending', 'Accepted', 'Rejected')),
  review_note text,
  uploaded_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint loan_documents_parent_required check (application_id is not null or loan_id is not null)
);

create index if not exists loan_documents_student_idx on public.loan_documents (student_id, created_at desc);
create index if not exists loan_documents_application_idx on public.loan_documents (application_id);
create index if not exists loan_documents_loan_idx on public.loan_documents (loan_id);

create table if not exists public.loan_repayment_schedules (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.loans(id) on delete restrict,
  instalment_number integer not null check (instalment_number > 0),
  due_date date not null,
  amount_due numeric(12, 2) not null check (amount_due > 0),
  amount_paid numeric(12, 2) not null default 0 check (amount_paid >= 0 and amount_paid <= amount_due),
  status text not null default 'Due' check (status in ('Due', 'Partially Paid', 'Paid', 'Overdue')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (loan_id, instalment_number)
);

create index if not exists loan_repayment_schedules_due_idx
  on public.loan_repayment_schedules (due_date, status);
create index if not exists loan_repayment_schedules_loan_idx
  on public.loan_repayment_schedules (loan_id, instalment_number);

create table if not exists public.loan_repayments (
  id uuid primary key default gen_random_uuid(),
  loan_id uuid not null references public.loans(id) on delete restrict,
  schedule_id uuid not null references public.loan_repayment_schedules(id) on delete restrict,
  student_id uuid not null references public.profiles(id) on delete restrict,
  amount numeric(12, 2) not null check (amount > 0),
  paid_at timestamptz not null,
  payment_reference text not null,
  payment_method text not null,
  recorded_by uuid not null references public.profiles(id) on delete restrict,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists loan_repayments_loan_paid_idx on public.loan_repayments (loan_id, paid_at desc);

create table if not exists public.loan_status_history (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles(id) on delete restrict,
  application_id uuid references public.loan_applications(id) on delete restrict,
  loan_id uuid references public.loans(id) on delete restrict,
  previous_status text,
  new_status text not null,
  reason text,
  changed_by uuid references public.profiles(id) on delete set null,
  changed_at timestamptz not null default now(),
  constraint loan_status_history_parent_required check (application_id is not null or loan_id is not null)
);

create index if not exists loan_status_history_student_idx on public.loan_status_history (student_id, changed_at desc);
create index if not exists loan_status_history_application_idx on public.loan_status_history (application_id, changed_at);
create index if not exists loan_status_history_loan_idx on public.loan_status_history (loan_id, changed_at);

create table if not exists public.loan_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  entity_table text not null,
  entity_id uuid,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);

create index if not exists loan_audit_logs_entity_idx on public.loan_audit_logs (entity_table, entity_id, created_at desc);

alter table public.loan_products enable row level security;
alter table public.loan_applications enable row level security;
alter table public.loan_documents enable row level security;
alter table public.loans enable row level security;
alter table public.loan_repayment_schedules enable row level security;
alter table public.loan_repayments enable row level security;
alter table public.loan_status_history enable row level security;
alter table public.loan_audit_logs enable row level security;

revoke all on public.loan_products, public.loan_applications, public.loan_documents,
  public.loans, public.loan_repayment_schedules, public.loan_repayments,
  public.loan_status_history, public.loan_audit_logs
  from public, anon;

grant select on public.loan_products to authenticated;
grant insert, update on public.loan_products to authenticated;
grant select on public.loan_applications to authenticated;
grant select on public.loan_documents to authenticated;
grant select on public.loans, public.loan_repayment_schedules,
  public.loan_repayments, public.loan_status_history,
  public.loan_audit_logs to authenticated;

create policy "Students and administrators can view loan products"
  on public.loan_products for select to authenticated
  using (is_active or (select public.is_admin()));
create policy "Administrators manage loan products"
  on public.loan_products for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Students view their own applications and administrators view all"
  on public.loan_applications for select to authenticated
  using (student_id = (select auth.uid()) or (select public.is_admin()));
create policy "Students create their own draft applications"
  on public.loan_applications for insert to authenticated
  with check (
    student_id = (select auth.uid())
    and status = 'Draft'
    and decision is null
    and reviewed_by is null
    and submitted_at is null
  );
create policy "Students update their own draft applications"
  on public.loan_applications for update to authenticated
  using (student_id = (select auth.uid()) and status in ('Draft', 'Additional Information Required'))
  with check (student_id = (select auth.uid()) and status in ('Draft', 'Additional Information Required'));
create policy "Administrators manage loan applications"
  on public.loan_applications for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Students view their own loan documents and administrators view all"
  on public.loan_documents for select to authenticated
  using (
    (student_id = (select auth.uid()) and (
      document_type <> 'agreement' or (student_visible and review_status = 'Accepted')
    ))
    or (select public.is_admin())
  );
create policy "Students add supporting documents to their own applications"
  on public.loan_documents for insert to authenticated
  with check (
    student_id = (select auth.uid())
    and uploaded_by = (select auth.uid())
    and document_type <> 'agreement'
    and application_id is not null
    and loan_id is null
    and exists (
      select 1 from public.loan_applications as application
      where application.id = loan_documents.application_id
        and application.student_id = (select auth.uid())
        and application.status in ('Draft', 'Additional Information Required')
    )
  );
create policy "Administrators manage loan documents"
  on public.loan_documents for all to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

create policy "Students view their own loans and administrators view all"
  on public.loans for select to authenticated
  using (student_id = (select auth.uid()) or (select public.is_admin()));
create policy "Students view their own repayment schedules and administrators view all"
  on public.loan_repayment_schedules for select to authenticated
  using (
    exists (
      select 1 from public.loans as loan
      where loan.id = loan_repayment_schedules.loan_id
        and loan.student_id = (select auth.uid())
    )
    or (select public.is_admin())
  );
create policy "Students view their own repayments and administrators view all"
  on public.loan_repayments for select to authenticated
  using (student_id = (select auth.uid()) or (select public.is_admin()));
create policy "Students view their own status history and administrators view all"
  on public.loan_status_history for select to authenticated
  using (student_id = (select auth.uid()) or (select public.is_admin()));
create policy "Administrators view loan audit logs"
  on public.loan_audit_logs for select to authenticated
  using ((select public.is_admin()));

grant insert (student_id, product_id, contact_phone, institution, student_number, discipline,
  academic_year, programme_type, requested_amount, purpose, repayment_months,
  employment_status, monthly_income, other_monthly_income, monthly_expenses,
  existing_monthly_obligations)
  on public.loan_applications to authenticated;
revoke insert, update, delete on public.loan_products from authenticated;
grant insert, update on public.loan_products to authenticated;
revoke insert, update, delete on public.loan_documents from authenticated;
grant insert (student_id, application_id, loan_id, document_type, storage_path,
  file_name, content_type, file_size_bytes, uploaded_by)
  on public.loan_documents to authenticated;
grant update (student_visible, review_status, review_note, reviewed_by)
  on public.loan_documents to authenticated;
revoke insert, update on public.loan_applications from authenticated;
grant insert (student_id, product_id, contact_phone, institution, student_number, discipline,
  academic_year, programme_type, requested_amount, purpose, repayment_months,
  employment_status, monthly_income, other_monthly_income, monthly_expenses,
  existing_monthly_obligations)
  on public.loan_applications to authenticated;
grant update (contact_phone, institution, student_number, discipline, academic_year, programme_type,
  requested_amount, purpose, repayment_months, employment_status, monthly_income,
  other_monthly_income, monthly_expenses, existing_monthly_obligations, additional_information_response)
  on public.loan_applications to authenticated;

create or replace function public.loan_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists loan_products_touch_updated_at on public.loan_products;
create trigger loan_products_touch_updated_at
  before update on public.loan_products
  for each row execute procedure public.loan_touch_updated_at();
drop trigger if exists loan_applications_touch_updated_at on public.loan_applications;
create trigger loan_applications_touch_updated_at
  before update on public.loan_applications
  for each row execute procedure public.loan_touch_updated_at();
drop trigger if exists loans_touch_updated_at on public.loans;
create trigger loans_touch_updated_at
  before update on public.loans
  for each row execute procedure public.loan_touch_updated_at();
drop trigger if exists loan_schedules_touch_updated_at on public.loan_repayment_schedules;
create trigger loan_schedules_touch_updated_at
  before update on public.loan_repayment_schedules
  for each row execute procedure public.loan_touch_updated_at();

create or replace function public.loan_write_status_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old_status text;
  v_student_id uuid;
  v_application_id uuid;
  v_loan_id uuid;
  v_reason text;
begin
  if tg_op = 'UPDATE' then
    if old.status is not distinct from new.status then
      return new;
    end if;
  end if;

  if tg_table_name = 'loan_applications' then
    v_student_id := new.student_id;
    v_application_id := new.id;
    v_old_status := case when tg_op = 'INSERT' then null else old.status end;
    v_reason := case
      when new.status = 'Additional Information Required' then new.additional_information_request
      when new.status = 'Submitted' then new.additional_information_response
      else new.decision_reason
    end;
  else
    v_student_id := new.student_id;
    v_loan_id := new.id;
    v_application_id := new.application_id;
    v_old_status := case when tg_op = 'INSERT' then null else old.status end;
    v_reason := new.status_reason;
  end if;

  insert into public.loan_status_history (
    student_id, application_id, loan_id, previous_status, new_status, reason, changed_by
  ) values (
    v_student_id, v_application_id, v_loan_id, v_old_status, new.status, v_reason, auth.uid()
  );
  return new;
end;
$$;

drop trigger if exists loan_applications_status_history on public.loan_applications;
create trigger loan_applications_status_history
  after insert or update of status on public.loan_applications
  for each row execute procedure public.loan_write_status_history();
drop trigger if exists loans_status_history on public.loans;
create trigger loans_status_history
  after insert or update of status on public.loans
  for each row execute procedure public.loan_write_status_history();

create or replace function public.loan_calculate_terms(
  p_principal numeric,
  p_annual_rate_percent numeric,
  p_fixed_fee numeric,
  p_months integer
)
returns table (finance_charge numeric, total_repayment numeric, instalment_amount numeric)
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_monthly_rate numeric;
  v_base_instalment numeric;
begin
  if p_principal is null or p_principal <= 0
    or p_annual_rate_percent is null or p_annual_rate_percent < 0
    or p_fixed_fee is null or p_fixed_fee < 0
    or p_months is null or p_months < 1 then
    raise exception 'Principal, rate, fixed fee, and repayment period are invalid.';
  end if;

  v_monthly_rate := p_annual_rate_percent / 1200;
  if v_monthly_rate = 0 then
    v_base_instalment := p_principal / p_months;
  else
    v_base_instalment := p_principal * v_monthly_rate
      / (1 - power(1 + v_monthly_rate, -p_months));
  end if;

  total_repayment := round(v_base_instalment * p_months + p_fixed_fee, 2);
  finance_charge := round(total_repayment - p_principal, 2);
  instalment_amount := round(total_repayment / p_months, 2);
  return next;
end;
$$;

create or replace function public.submit_loan_application(p_application_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_application public.loan_applications%rowtype;
  v_product public.loan_products%rowtype;
  v_profile public.profiles%rowtype;
  v_user_email text;
begin
  select * into v_application
  from public.loan_applications
  where id = p_application_id and student_id = auth.uid()
  for update;
  if not found or v_application.status <> 'Draft' then
    raise exception 'This draft application is not available for submission.';
  end if;

  select * into v_product from public.loan_products where id = v_application.product_id;
  if not found or not v_product.is_active then
    raise exception 'This loan product is no longer available.';
  end if;
  if v_application.requested_amount < v_product.minimum_amount
    or v_application.requested_amount > v_product.maximum_amount
    or v_application.repayment_months < v_product.minimum_repayment_months
    or v_application.repayment_months > v_product.maximum_repayment_months then
    raise exception 'Requested amount or repayment period is outside the product terms.';
  end if;

  if exists (
    select 1 from unnest(v_product.required_documents) as required(document_type)
    where not exists (
      select 1 from public.loan_documents as document
      where document.application_id = v_application.id
        and document.student_id = auth.uid()
        and document.document_type = required.document_type
    )
  ) then
    raise exception 'Upload all required supporting documents before submitting.';
  end if;

  select * into v_profile from public.profiles where id = auth.uid();
  select email into v_user_email from auth.users where id = auth.uid();
  if v_profile.id is null or v_user_email is null then
    raise exception 'Your authenticated profile is incomplete. Contact support before applying.';
  end if;
  if nullif(btrim(coalesce(v_profile.phone_number, v_application.contact_phone)), '') is null then
    raise exception 'Add a phone number to your profile or application before submitting.';
  end if;
  if (v_profile.discipline is not null and v_application.discipline <> v_profile.discipline)
    or (v_profile.academic_year is not null and v_application.academic_year <> v_profile.academic_year)
    or (v_profile.programme_type is not null and v_application.programme_type <> v_profile.programme_type) then
    raise exception 'The application study details must match your saved student profile.';
  end if;

  update public.loan_applications
  set applicant_name = v_profile.full_name,
      applicant_email = v_user_email,
      applicant_phone = coalesce(v_profile.phone_number, v_application.contact_phone),
      submitted_at = now(),
      status = 'Submitted'
  where id = v_application.id;
end;
$$;

create or replace function public.cancel_loan_application(p_application_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.loan_applications
  set status = 'Cancelled'
  where id = p_application_id
    and student_id = auth.uid()
    and status in ('Draft', 'Submitted');
  if not found then
    raise exception 'Only your draft or submitted application can be cancelled.';
  end if;
end;
$$;

create or replace function public.resubmit_loan_application(p_application_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_application public.loan_applications%rowtype;
  v_product public.loan_products%rowtype;
  v_profile public.profiles%rowtype;
begin
  select * into v_application
  from public.loan_applications
  where id = p_application_id and student_id = auth.uid()
  for update;
  if not found or v_application.status <> 'Additional Information Required' then
    raise exception 'This application is not awaiting additional information.';
  end if;
  if nullif(btrim(v_application.additional_information_response), '') is null then
    raise exception 'Provide a response to the administrator’s request before resubmitting.';
  end if;
  select * into v_product from public.loan_products where id = v_application.product_id;
  if not found then
    raise exception 'The loan product associated with this application could not be found.';
  end if;
  if v_application.requested_amount < v_product.minimum_amount
    or v_application.requested_amount > v_product.maximum_amount
    or v_application.repayment_months < v_product.minimum_repayment_months
    or v_application.repayment_months > v_product.maximum_repayment_months then
    raise exception 'Requested amount or repayment period is outside the product terms.';
  end if;
  select * into v_profile from public.profiles where id = auth.uid();
  if (v_profile.discipline is not null and v_application.discipline <> v_profile.discipline)
    or (v_profile.academic_year is not null and v_application.academic_year <> v_profile.academic_year)
    or (v_profile.programme_type is not null and v_application.programme_type <> v_profile.programme_type) then
    raise exception 'The application study details must match your saved student profile.';
  end if;
  if exists (
    select 1 from unnest(v_product.required_documents) as required(document_type)
    where not exists (
      select 1 from public.loan_documents as document
      where document.application_id = v_application.id
        and document.student_id = auth.uid()
        and document.document_type = required.document_type
    )
  ) then
    raise exception 'Upload all product-required supporting documents before resubmitting.';
  end if;
  update public.loan_applications
  set status = 'Submitted', submitted_at = now()
  where id = v_application.id;
end;
$$;

create or replace function public.review_loan_application(
  p_application_id uuid,
  p_action text,
  p_reason text,
  p_approved_amount numeric default null,
  p_repayment_months integer default null,
  p_affordability_assessed boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_application public.loan_applications%rowtype;
  v_product public.loan_products%rowtype;
  v_terms record;
  v_loan_id uuid;
  v_amount numeric(12, 2);
  v_months integer;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can review loan applications.';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'A decision or review reason is required.';
  end if;

  select * into v_application
  from public.loan_applications where id = p_application_id for update;
  if not found or v_application.status not in (
    'Submitted', 'Under Review', 'Additional Information Required'
  ) then
    raise exception 'This application is not available for review.';
  end if;

  if p_action = 'Under Review' then
    update public.loan_applications
    set status = 'Under Review', decision_reason = btrim(p_reason),
        reviewed_by = auth.uid(), reviewed_at = now()
    where id = v_application.id;
    return null;
  elsif p_action = 'Additional Information Required' then
    update public.loan_applications
    set status = 'Additional Information Required',
        additional_information_request = btrim(p_reason),
        reviewed_by = auth.uid(), reviewed_at = now()
    where id = v_application.id;
    return null;
  elsif p_action = 'Declined' then
    update public.loan_applications
    set status = 'Declined', decision = 'Declined', decision_reason = btrim(p_reason),
        reviewed_by = auth.uid(), reviewed_at = now()
    where id = v_application.id;
    return null;
  elsif p_action <> 'Approved' then
    raise exception 'Unsupported application review action.';
  end if;

  if not p_affordability_assessed then
    raise exception 'Complete and record the affordability assessment before approval.';
  end if;
  select * into v_product from public.loan_products where id = v_application.product_id for update;
  if not found or not v_product.is_active then
    raise exception 'The selected product is not active.';
  end if;
  v_amount := coalesce(p_approved_amount, v_application.requested_amount);
  v_months := coalesce(p_repayment_months, v_application.repayment_months);
  if v_amount < v_product.minimum_amount or v_amount > v_product.maximum_amount
    or v_months < v_product.minimum_repayment_months
    or v_months > v_product.maximum_repayment_months then
    raise exception 'Approved amount or repayment period is outside the configured product terms.';
  end if;

  select * into v_terms
  from public.loan_calculate_terms(v_amount, v_product.annual_rate_percent, v_product.fixed_fee, v_months);

  update public.loan_applications
  set requested_amount = v_amount, repayment_months = v_months,
      affordability_assessed = true, decision = 'Approved',
      decision_reason = btrim(p_reason), reviewed_by = auth.uid(),
      reviewed_at = now(), status = 'Approved'
  where id = v_application.id;

  insert into public.loans (
    application_id, student_id, product_id, principal,
    annual_rate_percent_snapshot, fixed_fee_snapshot, repayment_months_snapshot,
    finance_charge, total_repayment, instalment_amount, outstanding_balance, status_reason
  ) values (
    v_application.id, v_application.student_id, v_application.product_id, v_amount,
    v_product.annual_rate_percent, v_product.fixed_fee, v_months,
    v_terms.finance_charge, v_terms.total_repayment, v_terms.instalment_amount, 0, btrim(p_reason)
  ) returning id into v_loan_id;

  update public.loan_applications
  set status = 'Agreement Pending'
  where id = v_application.id;
  return v_loan_id;
end;
$$;

create or replace function public.accept_loan_agreement(p_loan_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_loan public.loans%rowtype;
begin
  select * into v_loan from public.loans
  where id = p_loan_id and student_id = auth.uid()
  for update;
  if not found or v_loan.status <> 'Agreement Pending' then
    raise exception 'This loan is not awaiting your agreement acknowledgement.';
  end if;
  if not exists (
    select 1 from public.loan_documents
    where loan_id = v_loan.id and document_type = 'agreement'
      and student_visible and review_status = 'Accepted'
  ) then
    raise exception 'A reviewed written agreement is not available yet.';
  end if;
  update public.loans
  set agreement_accepted_at = now(), status = 'Ready for Disbursement'
  where id = v_loan.id;
  update public.loan_applications
  set status = 'Ready for Disbursement'
  where id = v_loan.application_id;
end;
$$;

create or replace function public.record_loan_disbursement(
  p_loan_id uuid,
  p_amount numeric,
  p_disbursed_at timestamptz,
  p_reference text,
  p_method text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_loan public.loans%rowtype;
  v_index integer;
  v_amount_due numeric(12, 2);
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can record a disbursement.';
  end if;
  select * into v_loan from public.loans where id = p_loan_id for update;
  if not found or v_loan.status <> 'Ready for Disbursement'
    or v_loan.agreement_accepted_at is null then
    raise exception 'This loan is not ready for disbursement.';
  end if;
  if p_amount is null or p_amount <> v_loan.principal
    or p_disbursed_at is null or nullif(btrim(p_reference), '') is null
    or nullif(btrim(p_method), '') is null then
    raise exception 'Record the full approved amount, date, reference, and payment method.';
  end if;

  update public.loans
  set disbursed_amount = p_amount, disbursed_at = p_disbursed_at,
      disbursed_by = auth.uid(),
      disbursement_reference = btrim(p_reference), disbursement_method = btrim(p_method),
      outstanding_balance = total_repayment, status = 'Disbursed'
  where id = v_loan.id;

  for v_index in 1..v_loan.repayment_months_snapshot loop
    v_amount_due := trunc(v_loan.total_repayment / v_loan.repayment_months_snapshot, 2);
    if v_amount_due < 0.01 then
      raise exception 'The configured term creates instalments below the minimum currency unit.';
    end if;
    if v_index = v_loan.repayment_months_snapshot then
      v_amount_due := v_loan.total_repayment
        - (trunc(v_loan.total_repayment / v_loan.repayment_months_snapshot, 2)
          * (v_loan.repayment_months_snapshot - 1));
    end if;
    insert into public.loan_repayment_schedules (loan_id, instalment_number, due_date, amount_due)
    values (
      v_loan.id, v_index,
      (p_disbursed_at::date + make_interval(months => v_index))::date,
      v_amount_due
    );
  end loop;

  update public.loans set status = 'Active' where id = v_loan.id;
  update public.loan_applications
  set status = 'Active'
  where id = v_loan.application_id;
end;
$$;

create or replace function public.record_loan_repayment(
  p_schedule_id uuid,
  p_amount numeric,
  p_paid_at timestamptz,
  p_reference text,
  p_method text,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_schedule public.loan_repayment_schedules%rowtype;
  v_loan public.loans%rowtype;
  v_repayment_id uuid;
  v_remaining numeric(12, 2);
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can record a repayment.';
  end if;
  select loan.* into v_loan
  from public.loans as loan
  join public.loan_repayment_schedules as schedule on schedule.loan_id = loan.id
  where schedule.id = p_schedule_id
  for update of loan;
  if not found or v_loan.status <> 'Active' then
    raise exception 'The selected loan is not active.';
  end if;
  select * into v_schedule from public.loan_repayment_schedules
  where id = p_schedule_id and loan_id = v_loan.id
  for update;
  if not found then
    raise exception 'The selected repayment schedule was not found.';
  end if;
  if p_amount is null or p_amount <= 0
    or p_amount > v_schedule.amount_due - v_schedule.amount_paid
    or p_paid_at is null or nullif(btrim(p_reference), '') is null
    or nullif(btrim(p_method), '') is null then
    raise exception 'Payment amount, date, reference, or method is invalid for this instalment.';
  end if;

  insert into public.loan_repayments (
    loan_id, schedule_id, student_id, amount, paid_at,
    payment_reference, payment_method, recorded_by, notes
  ) values (
    v_loan.id, v_schedule.id, v_loan.student_id, p_amount, p_paid_at,
    btrim(p_reference), btrim(p_method), auth.uid(), nullif(btrim(p_notes), '')
  ) returning id into v_repayment_id;

  update public.loan_repayment_schedules
  set amount_paid = amount_paid + p_amount,
      status = case
        when amount_paid + p_amount >= amount_due then 'Paid'
        else 'Partially Paid'
      end
  where id = v_schedule.id;

  select coalesce(sum(amount_due - amount_paid), 0) into v_remaining
  from public.loan_repayment_schedules where loan_id = v_loan.id;
  update public.loans
  set outstanding_balance = v_remaining,
      status = case when v_remaining = 0 then 'Fully Repaid' else status end
  where id = v_loan.id;
  if v_remaining = 0 then
    update public.loan_applications
    set status = 'Fully Repaid'
    where id = v_loan.application_id;
  end if;
  return v_repayment_id;
end;
$$;

create or replace function public.mark_loan_defaulted(p_loan_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_application_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can mark a loan as defaulted.';
  end if;
  if nullif(btrim(p_reason), '') is null then
    raise exception 'A reason is required to mark a loan as defaulted.';
  end if;
  update public.loans
  set status = 'Defaulted', status_reason = btrim(p_reason)
  where id = p_loan_id and status = 'Active'
  returning application_id into v_application_id;
  if not found then
    raise exception 'Only an active loan can be marked as defaulted.';
  end if;
  update public.loan_applications
  set status = 'Defaulted', decision_reason = btrim(p_reason)
  where id = v_application_id;
end;
$$;

create or replace function public.loan_write_audit_log_trigger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_id uuid;
begin
  if tg_op <> 'INSERT' then v_before := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then v_after := to_jsonb(new); end if;
  v_id := coalesce((v_after ->> 'id')::uuid, (v_before ->> 'id')::uuid);
  insert into public.loan_audit_logs (
    actor_id, action, entity_table, entity_id, before_data, after_data
  ) values (auth.uid(), tg_op, tg_table_name, v_id, v_before, v_after);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists loan_products_audit on public.loan_products;
create trigger loan_products_audit after insert or update or delete on public.loan_products
  for each row execute procedure public.loan_write_audit_log_trigger();
drop trigger if exists loan_applications_audit on public.loan_applications;
create trigger loan_applications_audit after insert or update or delete on public.loan_applications
  for each row execute procedure public.loan_write_audit_log_trigger();
drop trigger if exists loans_audit on public.loans;
create trigger loans_audit after insert or update or delete on public.loans
  for each row execute procedure public.loan_write_audit_log_trigger();
drop trigger if exists loan_documents_audit on public.loan_documents;
create trigger loan_documents_audit after insert or update or delete on public.loan_documents
  for each row execute procedure public.loan_write_audit_log_trigger();
drop trigger if exists loan_schedules_audit on public.loan_repayment_schedules;
create trigger loan_schedules_audit after insert or update or delete on public.loan_repayment_schedules
  for each row execute procedure public.loan_write_audit_log_trigger();
drop trigger if exists loan_repayments_audit on public.loan_repayments;
create trigger loan_repayments_audit after insert or update or delete on public.loan_repayments
  for each row execute procedure public.loan_write_audit_log_trigger();
revoke all on function public.loan_touch_updated_at() from public, anon, authenticated;
revoke all on function public.loan_write_status_history() from public, anon, authenticated;
revoke all on function public.loan_write_audit_log_trigger() from public, anon, authenticated;
revoke all on function public.loan_calculate_terms(numeric, numeric, numeric, integer) from public, anon;
revoke all on function public.submit_loan_application(uuid) from public, anon;
revoke all on function public.cancel_loan_application(uuid) from public, anon;
revoke all on function public.resubmit_loan_application(uuid) from public, anon;
revoke all on function public.review_loan_application(uuid, text, text, numeric, integer, boolean) from public, anon;
revoke all on function public.accept_loan_agreement(uuid) from public, anon;
revoke all on function public.record_loan_disbursement(uuid, numeric, timestamptz, text, text) from public, anon;
revoke all on function public.record_loan_repayment(uuid, numeric, timestamptz, text, text, text) from public, anon;
revoke all on function public.mark_loan_defaulted(uuid, text) from public, anon;

grant execute on function public.loan_calculate_terms(numeric, numeric, numeric, integer) to authenticated;
grant execute on function public.submit_loan_application(uuid) to authenticated;
grant execute on function public.cancel_loan_application(uuid) to authenticated;
grant execute on function public.resubmit_loan_application(uuid) to authenticated;
grant execute on function public.review_loan_application(uuid, text, text, numeric, integer, boolean) to authenticated;
grant execute on function public.accept_loan_agreement(uuid) to authenticated;
grant execute on function public.record_loan_disbursement(uuid, numeric, timestamptz, text, text) to authenticated;
grant execute on function public.record_loan_repayment(uuid, numeric, timestamptz, text, text, text) to authenticated;
grant execute on function public.mark_loan_defaulted(uuid, text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'loan-documents', 'loan-documents', false, 10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "Students and administrators can read loan documents" on storage.objects;
create policy "Students and administrators can read loan documents"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'loan-documents'
    and (
      (select public.is_admin())
      or (
        (storage.foldername(name))[1] = (select auth.uid())::text
        and exists (
          select 1 from public.loan_documents as document
          where document.storage_path = name
            and document.student_id = (select auth.uid())
            and (
              document.document_type <> 'agreement'
              or (document.student_visible and document.review_status = 'Accepted')
            )
        )
      )
    )
  );
drop policy if exists "Students upload loan documents to their own folder" on storage.objects;
create policy "Students upload loan documents to their own folder"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'loan-documents'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
drop policy if exists "Administrators upload loan documents" on storage.objects;
create policy "Administrators upload loan documents"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'loan-documents' and (select public.is_admin()));
