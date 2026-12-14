# Kwatha loan management database setup

The student loan feature uses `public.profiles` for identity and role checks. Apply SQL migrations in Supabase SQL Editor in this order, running one file at a time and confirming it succeeds before moving on:

1. `migrations/202612060001_create_profiles.sql`
2. `migrations/202612060002_add_student_discipline.sql`
3. `migrations/202612060003_update_engineering_disciplines.sql`
4. `migrations/202612060004_add_student_year_programme.sql`
5. `migrations/202612060005_add_resource_management.sql`
6. `migrations/202612070001_student_loan_management.sql`
7. `migrations/202612080001_remove_loan_disbursement_lock.sql`
8. `migrations/202612090001_service_requests.sql`
9. `migrations/202612100001_service_request_documents.sql`

If the profile and resource migrations have already been applied, do not re-run them just for loans; apply the loan migrations in order. Apply migrations 008 and 009 after the loan migrations to enable enquiry tracking and private assignment attachments. Do not apply these files to a different Supabase project than the one configured for the app.

## What migration 007 changes

Migration `202612080001_remove_loan_disbursement_lock.sql` is a one-time schema upgrade that removes the legacy product activation/disbursement gates and their settings. It also ensures the database records the administrator on each disbursement, validates required transaction details, prevents duplicate references, and keeps transaction and status audit history.

The migration removes the legacy `loan_system_settings` table, if present, and the product columns `licensing_confirmed`, `legal_requirements_confirmed`, `disclosure_review_confirmed`, and `affordability_policy_confirmed`. This intentionally removes that old gate configuration; it does not delete loan applications, loans, payments, repayment schedules, documents, profiles, or stored files. Product minimum/maximum amounts must already fit within N$50–N$400; the migration stops with an explanatory error if existing products fall outside those limits, so their terms can be reviewed rather than silently changed.

After migration 007 succeeds, administrators record each disbursement in **Admin → Loans → Loan operations**. There is no separate SQL action before individual disbursements. The database function accepts only a loan whose application was approved and whose actual written agreement was acknowledged. It records the full approved amount, transaction date, unique reference, payment method, student, and administrator. The transaction is protected by a row lock, a consistency check, and a unique reference index. Its database transaction also writes audit/status history and creates the repayment schedule. If any step fails, PostgreSQL rolls back the whole operation.

Only a profile with role `admin` may call the recording function. Managers and students cannot record disbursements. The app records the administrator's entry; it does not initiate or verify a bank transfer, so administrators should enter a real transaction reference after arranging the payment through their normal payment method.

## Verify setup

- Confirm all seven migrations succeeded in timestamp order.
- Confirm a product can be created or activated with limits inside N$50–N$400.
- Submit a test application, review and approve it, upload the actual agreement, and have the student acknowledge it.
- Confirm the approved loan appears in the administrator's ready-for-disbursement selector.
- Record a disbursement using a test reference. Confirm the loan shows the amount, date, reference, payment method, student, and administrator in the transaction history.
- Confirm the student's loan page shows the recorded transaction and repayment schedule.
- Try the same reference on a different test loan and confirm the database rejects it.
- Confirm a student and a manager cannot record a disbursement, and an unapproved or agreement-pending loan cannot be disbursed.
- Confirm the loan audit log and status history contain the operation, and confirm a failed schedule creation leaves no partial disbursement record.

The migration is not applied by this application or by Vite. Apply it manually through Supabase SQL Editor and verify the result there.
