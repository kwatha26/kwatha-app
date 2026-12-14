# KWATHA

KWATHA is a browser-native HTML, CSS, and JavaScript application. It uses
Supabase for authentication, profiles, learning resources, and student loan
workflows. The page loads the Supabase JavaScript client from an import map; no
React, JSX, build step, or frontend bundler is required.

The Supabase client is loaded from `esm.sh`, so the browser needs internet
access for authenticated features.

## Local setup

1. Set `supabaseUrl` and `supabaseAnonKey` in [`supabase-config.js`](./supabase-config.js).
   These values are public and sent to the browser. Use only the Supabase
   publishable/anon key; never put a `service_role` key in this app.

2. Apply every SQL migration in `supabase/migrations/` to your Supabase
   project, one file at a time in timestamp order. This creates the profile,
   resource, loan, and service request tables and their access policies. The
   request queue and private assignment attachments require
   [`202612090001_service_requests.sql`](./supabase/migrations/202612090001_service_requests.sql)
   and [`202612100001_service_request_documents.sql`](./supabase/migrations/202612100001_service_request_documents.sql).
   Follow [`supabase/ADMIN_SETUP.md`](./supabase/ADMIN_SETUP.md) for initial
   administrator setup and [`supabase/LOAN_MANAGEMENT_SETUP.md`](./supabase/LOAN_MANAGEMENT_SETUP.md)
   for loan-specific setup.

3. In Supabase Authentication settings, enable the Email provider and set the
   Site URL and allowed redirect URLs to your app origin (for local
   development, `http://localhost:8000`). To enable Google sign-in, configure
   the Google provider in Supabase with your OAuth client details. Keep the
   Google client secret in Supabase, not in this app.

4. Serve the project root using any static HTTP server. For example:

   ```sh
   python -m http.server 8000
   ```

   Then open `http://localhost:8000`. Native browser ES modules require an HTTP
   origin; opening `index.html` directly as a `file://` URL is not supported.

## Checks

```sh
npm run test:loans
```

## Engineering curriculum catalogue

The Study Hub is structured for discipline, normal/extended programme,
academic-year, semester, and text search filters. Its module record shape is
defined in `src/data/studyModules.js`, including NQF details, prerequisites,
co-requisites, classifications, descriptions, learning outcomes, and a
prospectus reference. A `null` prerequisite or co-requisite value means the
source has not been verified; an empty array should only be used when the
prospectus explicitly lists none.

The 2026 UNAM School of Engineering and the Built Environment Prospectus was
not available when this scaffold was prepared, so no programme codes,
durations, or modules are presented as verified curriculum data. Add those
records only after checking them against the prospectus.

## Student loan management

The authenticated student and administrator dashboards include the loan
workflow. Follow [`supabase/LOAN_MANAGEMENT_SETUP.md`](./supabase/LOAN_MANAGEMENT_SETUP.md)
to apply the loan schema and one-time disbursement-lock removal migration in
order. After the migration is applied, administrators can record an approved
loan disbursement from the dashboard; no per-transaction SQL change is needed.
The app records the transaction and audit history but does not transfer funds.
Loan applications and private documents stay in Supabase and are not sent to
the supplied Formspree endpoint.
