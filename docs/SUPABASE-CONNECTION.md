# FreshClub database connection and implementation

Project: `ijsdcjcihqzhieyaxhyk` — `https://ijsdcjcihqzhieyaxhyk.supabase.co`.
The Supabase display name is currently `sunday-fresh`; the CLI identifies its main branch
as production. This is the explicitly approved new target, not the unrelated Finance
project. Do not use another project reference for these scripts.

## Applied schema

Remote inspection confirmed an empty application schema and no migration history before
changes. The migration dry run listed six new migrations and no seeds or roles. Those
were applied, followed by a separately dry-run seventh migration for the hosted
rate-limit fix. All seven are applied.

| Migration | Contents |
| --- | --- |
| `202612110001` | Normalized catalogue, weekly rounds, customers, stock, orders, purchasing, invoicing, payments, staff and settings |
| `202612110002` | Transactional checkout, reservations, cancellation, packing, payments and inventory functions; explicit RPC grants |
| `202612110003` | Owner configuration, staff roles and expenses |
| `202612110004` | Product photograph bucket and Storage policies |
| `202612110005` | Development-only legacy import and reconciliation; no import was performed |
| `202612110006` | Order-status history, independent payment-summary view, owner partial-update fix, indexes and stronger UPI constraint |
| `202612110007` | Atomic IP, capability-token and project-wide rate-limit budgets |

The schema has 25 application tables, one payment-summary view, 24 foreign keys between
public tables, additional Auth foreign keys, and 25 functions including three triggers.
The existing purchasing, expense and invoicing tables remain because they are part of the
approved business-management scope. No duplicate product, customer or weekly-session
tables were introduced.

Weekly sales sessions are `fc_delivery_rounds`; round listings/prices are
`fc_round_products`. Configurable count units and integer grams live in product variants.
The existing inventory modes map to the requested terminology:

- `available_stock` = limited ordering capacity; available stock is reduced atomically
  by reservations as soon as checkout succeeds.
- `preorder` = unlimited ordering capacity; orders can exceed on-hand stock and create
  purchase shortages. Physical fulfilment still requires receiving stock before packing.

This preserves the approved preorder model and a single inventory ledger. Cancellation
releases reservations exactly once. Packing deducts physical stock and consumes the
reservation atomically; marking delivered never deducts stock a second time. Prices are
snapshotted, quantities are integers, and monetary values are integer INR paise. An
actual-weight variant typically prices integer grams against a 1,000-gram basis.

Payment state is derived as `unbilled`, `unpaid`, `partially_paid` or `paid`. It does not
change the order's delivery state. Status-history rows preserve the previous/new state,
actor and timestamp independently of the broader audit log.

## Access and authentication

All 25 application tables enable RLS. Anonymous users can execute only `fc_catalogue`
among the `fc_*` functions; they cannot query customer, staff, order or payment tables.
Guest mutation functions are service-role-only and reached through the existing
`commerce` Edge gateway. The gateway provides token-protected tracking/cancellation,
input limits, exact-origin CORS and persistent rate limits. Proxy-address variation was
observed in hosted tests, so IP is only an advisory signal. Independent token budgets
(10 checkout/minute, 30 tracking/cancellation per minute) and project-wide ceilings
(120 checkout/minute, 300 tracking/cancellation per minute) remain effective if callers
or proxies vary the IP. Public signup is disabled;
staff use Supabase Auth with owner/staff roles stored in `fc_staff_profiles`.

The payment-summary view uses `security_invoker=true`, so its underlying table policies
remain effective. New order receipts include payment state and status history without
exposing staff IDs, token hashes or customer telephone numbers to guest tracking.

Auth configuration was inspected before applying only three declared changes: disabled
signup, local Vite site URL and local redirect URL. Undeclared remote settings were left
unchanged. Add the future approved frontend origin before a frontend deployment.

The owner account requires actual user identity, not synthetic users on the remote
project. To provision it without sending an email, copy `supabase/.env.owner.example` to
ignored `supabase/.env.owner.local`, fill the real email/password privately, then run:

```powershell
npm run db:owner
```

This verifies an existing user's password or creates a confirmed Auth user without an
invitation email, grants owner access, and checks password sign-in, role and RLS. Existing
passwords are not reset. Server keys are fetched into memory only and are not printed or
written. A user already created in Auth can instead be assigned via:

```powershell
npm run db:owner -- --existing-user AUTH-USER-UUID
```

The UUID path verifies existence and grants the role; password sign-in still requires
the user's actual credentials. Never use `.env.owner-code` as a Supabase password.

## Application integration and type generation

`frontend/.env.local` is configured with this project's URL and public key. The ignored
file contains no server key. `.env.example` files document private/public variables;
the Vite build rejects privileged keys. No frontend screens were redesigned.

`frontend/src/services/commerce.ts` supplies catalogue and guest APIs;
`frontend/src/services/admin.ts` supplies typed order, payment, invoice and owner APIs.
`frontend/src/types/database.generated.ts` now comes from the actual remote PostgreSQL
schema, including relationships and view types.

```powershell
npm run db:connect        # Configure public environment and verify public access/RLS
npm run db:types          # Regenerate canonical types from the specified remote project
npm run db:types:offline  # Offline fallback: regenerates from local migrations instead
```

CI does not need remote credentials. It checks the versioned types, applies all migrations
to disposable local PostgreSQL, and runs the offline business/security tests. The offline
type generator is an optional fallback; use remote generation for the canonical file
after any remote migration.

## Validation and remaining deployment gates

Public SDK connectivity and catalogue access were verified against the new project.
Protected-table queries and direct guest writes were denied, and the public Auth settings
endpoint confirmed signup is disabled. `supabase/verify-remote.sql` inspects schema, ACLs,
policies, function paths, Storage configuration and aggregate record counts without
returning personal records.

```powershell
npx supabase db query --read-only --remote=ijsdcjcihqzhieyaxhyk --file supabase/verify-remote.sql
npm test
npm run test:postgres
npm run format:check
npm run lint
npm run typecheck
npm run check:edge
npm run build
```

`test:postgres` creates and removes only its own disposable, loopback-bound local
PostgreSQL 17 Docker container. It uses synthetic records, independent connections and
Auth/Storage schema stand-ins. It verifies last-stock contention, concurrent duplicate
orders, cancellation versus packing, competing payments and opposing-basket lock order.
It also runs the actual guest handler against PostgreSQL for checkout, tracking and
cancellation. It does not connect to the remote database or another Docker application's
database. A PostgreSQL image is required (`postgres:17-alpine`).

All remote customer, order and payment tables were left empty. Seed SQL contains only
category examples and was not pushed remotely. Existing data/resources were not deleted.
The FreshClub frontend is now deployed at `https://sunday-fresh.vercel.app`; its production
Vercel environment contains only the Supabase URL and public publishable key.

Backend-only deployment was explicitly approved and `commerce` is now ACTIVE. Its
server-only rate-limit salt and allowed-origin list were set without logging secret
values; the temporary secret file was removed. Allowed frontend origins are
`http://localhost:5173`, `http://127.0.0.1:5173` and
`https://sunday-fresh.vercel.app`. Hosted method/CORS checks, invalid-token and
absent-order checks, service-area validation and rate-limit enforcement passed without
creating fake customers or orders.

`npm run backend:verify` repeats these non-order-creating checks. `npm run backend:deploy`
is an explicitly authorized deployment operation, not a routine build check; it also
rotates the rate-limit salt. Do not invoke it without deployment authorization.

Owner provisioning is still pending because the requested `supabase/.env.owner.local`
file was absent when setup was attempted. The account bootstrap script is ready and the
file is Git-ignored. After a successful setup, remove the exact temporary credentials
file as requested by the owner. No schema redesign is needed for frontend development.
