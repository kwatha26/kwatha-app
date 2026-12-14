-- One-time database upgrade: remove legacy legal/licensing configuration gates
-- from product activation and administrator-recorded disbursements. There is no
-- per-disbursement SQL change. Normal application approval and agreement
-- acknowledgement are still required before a disbursement can be recorded.

do $$
begin
  if exists (
    select 1
    from public.loan_products
    where minimum_amount < 50
       or maximum_amount > 400
       or maximum_amount < minimum_amount
  ) then
    raise exception 'Update existing loan product limits to N$50-N$400 before applying this migration. No product terms were changed.';
  end if;
end;
$$;

drop trigger if exists loan_products_activation_guard on public.loan_products;
drop function if exists public.loan_validate_product_activation();

do $$
begin
  -- Earlier builds did not always create this table. Make cleanup safe when
  -- the legacy settings object is absent, and remove only its lock settings.
  if to_regclass('public.loan_system_settings') is not null then
    execute 'drop trigger if exists loan_system_settings_audit on public.loan_system_settings';
    execute 'drop policy if exists "Administrators view loan system settings" on public.loan_system_settings';
    execute 'drop table public.loan_system_settings';
  end if;
  if to_regprocedure('public.loan_audit_settings_trigger()') is not null then
    execute 'drop function public.loan_audit_settings_trigger()';
  end if;
end;
$$;

alter table public.loan_products
  drop constraint if exists loan_products_minimum_amount_check,
  drop constraint if exists loan_products_maximum_amount_check,
  drop constraint if exists loan_products_lending_limits,
  drop column if exists licensing_confirmed,
  drop column if exists legal_requirements_confirmed,
  drop column if exists disclosure_review_confirmed,
  drop column if exists affordability_policy_confirmed,
  add constraint loan_products_lending_limits check (
    minimum_amount >= 50 and maximum_amount <= 400 and maximum_amount >= minimum_amount
  );

alter table public.loans
  add column if not exists disbursed_by uuid references public.profiles(id) on delete set null;

alter table public.loans
  drop constraint if exists loans_disbursed_by_fkey,
  add constraint loans_disbursed_by_fkey
    foreign key (disbursed_by) references public.profiles(id) on delete restrict;

update public.loans as loan
set disbursed_by = audit.actor_id
from (
  select distinct on (entity_id) entity_id, actor_id
  from public.loan_audit_logs
  where entity_table = 'loans'
    and entity_id is not null
    and (after_data ->> 'disbursed_amount') ~ '^[0-9]+(\.[0-9]+)?$'
    and (after_data ->> 'disbursed_amount')::numeric > 0
    and actor_id is not null
  order by entity_id, created_at desc
) as audit
where loan.id = audit.entity_id
  and loan.disbursed_amount > 0
  and loan.disbursed_by is null;

do $$
begin
  if exists (
    select 1 from public.loans
    where disbursed_amount > 0
      and (disbursed_at is null or disbursed_by is null
        or nullif(btrim(disbursement_reference), '') is null)
  ) then
    raise exception 'A historical disbursement is missing its date, administrator, or reference. Reconcile those loan records before applying this migration.';
  end if;
  if exists (
    select lower(btrim(disbursement_reference))
    from public.loans
    where disbursed_amount > 0
    group by lower(btrim(disbursement_reference))
    having count(*) > 1
  ) then
    raise exception 'Duplicate historical disbursement references exist. Reconcile them before applying this migration.';
  end if;
end;
$$;

alter table public.loans
  drop constraint if exists loans_disbursement_fields_consistent,
  add constraint loans_disbursement_fields_consistent check (
    (disbursed_amount = 0 and disbursed_at is null and disbursed_by is null
      and disbursement_reference is null)
    or (disbursed_amount > 0 and disbursed_at is not null and disbursed_by is not null
      and nullif(btrim(disbursement_reference), '') is not null)
  );

create unique index if not exists loans_disbursement_reference_unique_idx
  on public.loans (lower(btrim(disbursement_reference)))
  where disbursed_amount > 0;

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

  select * into v_loan
  from public.loans
  where id = p_loan_id
  for update;

  if not found or v_loan.status <> 'Ready for Disbursement'
    or v_loan.agreement_accepted_at is null then
    raise exception 'Only an approved loan with an acknowledged agreement can be disbursed.';
  end if;
  if p_amount is null or p_amount <> v_loan.principal
    or p_disbursed_at is null
    or nullif(btrim(p_reference), '') is null
    or nullif(btrim(p_method), '') is null then
    raise exception 'Record the full approved amount, date, transaction reference, and payment method.';
  end if;
  if exists (
    select 1 from public.loans
    where disbursed_amount > 0
      and lower(btrim(disbursement_reference)) = lower(btrim(p_reference))
  ) then
    raise exception 'This disbursement reference has already been recorded.';
  end if;

  update public.loans
  set disbursed_amount = p_amount,
      disbursed_at = p_disbursed_at,
      disbursed_by = auth.uid(),
      disbursement_reference = btrim(p_reference),
      disbursement_method = btrim(p_method),
      outstanding_balance = total_repayment,
      status = 'Disbursed'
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

revoke all on function public.review_loan_application(uuid, text, text, numeric, integer, boolean) from public, anon;
revoke all on function public.record_loan_disbursement(uuid, numeric, timestamptz, text, text) from public, anon;
grant execute on function public.review_loan_application(uuid, text, text, numeric, integer, boolean) to authenticated;
grant execute on function public.record_loan_disbursement(uuid, numeric, timestamptz, text, text) to authenticated;
