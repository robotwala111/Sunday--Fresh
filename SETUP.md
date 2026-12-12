# FreshClub setup and operations

FreshClub serves SJR Parkway Homes on Saturdays and Sundays.

Customer site: https://sunday-fresh.vercel.app
Admin sign-in: https://sunday-fresh.vercel.app/admin

Customers browse categories, choose custom quantities and a delivery day, then check out with name, mobile and flat number. No product prices or estimated totals are displayed. Staff configure sale prices and use Billing & sales for quick grams/unit calculations and cash, UPI or pending payment records. No invoices or customer tracking are needed.

See [operations](docs/TASK-2.md) for catalogue management, procurement, inventory and billing, and [Supabase connection](docs/SUPABASE-CONNECTION.md) for backend setup.

Admin access uses Supabase email/password authentication and an active owner profile. Private local credentials belong in the Git-ignored `supabase/.env.owner.local`. Run `npm run db:owner` to provision and verify access. An intentional password reset uses `npm run db:owner -- --reset-password`.

Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run check:edge` and `npm run build` before deploying. Apply database migrations through the linked Supabase CLI, then deploy with `npx vercel --prod --yes`. Secrets must never be committed.

The older Blob APIs remain available for historical compatibility. The customer storefront and new admin dashboard use Supabase.
