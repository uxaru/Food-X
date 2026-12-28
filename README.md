# Food X

Food ordering PWA + ops console: phone-only login, daily menus (lunch, dinner, festival campaigns), thermal-printable bills, pincode delivery fees, rider app, payments and cash settlement.

Stack: Next.js (App Router), Supabase (Postgres), Tailwind.

## Setup
1. Create a Supabase project. In its SQL Editor, run `supabase/migrations/0001_schema.sql` (empty tables only; it refuses to run on a database that already has orders).
2. Optional demo data: run `supabase/seed.sql` (fake dishes, riders, customers, a campaign and orders).
3. In Storage, create a bucket named `payment-screenshots`.
4. Copy `.env.example` to `.env.local` and fill in the Supabase URL/keys, `SESSION_SECRET`, UPI and store details.
5. Set the admin phone number(s) in `ADMIN_PHONES` in the environment. Login is phone-only, so keep them out of the code.
6. `npm install && npm run dev`

## Scripts
`npm run dev` · `npm run build` · `npx vitest run` · `npx tsc --noEmit`
