# FreshClub operations

FreshClub uses the existing Supabase authentication and commerce backend, deployed at
https://sunday-fresh.vercel.app through the existing Vercel project.

Customers choose a Saturday or Sunday delivery day, browse categories, choose quantities
and check out as guests with name, mobile and flat number. Prices and estimates are hidden.
A basket belongs to one delivery date; switching dates asks before replacing its contents.

Staff can manage products, categories and delivery availability. Orders can be filtered by
delivery day, customer, mobile and flat number. Procurement totals exclude delivered and
cancelled orders. Receive purchased stock in Inventory, then enter actual prices and delivered
quantities in Orders to finalise a bill. Record cash or UPI payments and mark the order delivered.
UPI payments require a reference, and payment retries are protected against duplicate receipts.

Manage future weekends under Delivery days, and list products under Products & categories.
All times use India Standard Time. The launch catalogue importer copies only the existing
public product list and prepares the coming weekend; it retains existing records and never
fetches customer data. The legacy Blob backend and its records remain intact.

## Development and verification

- `npm run dev`: local frontend
- `npm test`: legacy and FreshClub SQL/API tests
- `npm run typecheck`, `npm run lint`, `npm run format:check`
- `npm run check:edge`, `npm run build`
- `npm run test:postgres`: optional PostgreSQL concurrency suite, requires Docker
- `npm run backend:verify`: hosted endpoint security checks, creates no customer orders

Deploy with `vercel --prod --yes`; build settings and SPA routes are in vercel.json.
Apply versioned migrations with Supabase CLI before deploying a frontend that needs them.
Environment files, import snapshots, generated build output and credentials are Git-ignored.

## Custom quantities and photos

Customers can enter custom grams or decimal kilograms (to the nearest gram) and whole
piece/pack quantities on product cards or update them in the basket. Configured minimums
and increments are enforced. Migration 010 changes the initial 250 g increments to 1 g.

Owners upload JPG, PNG or WebP photos up to 2 MB under Products & categories. Preview the
photo and save the product to publish it. Existing photos can be replaced or removed.
Uploads use the existing public product-image bucket and owner-only write policies.

## Weekend calendar and tracking

The catalogue maintains the next four weeks of Saturday and Sunday deliveries automatically.
Existing staff closures and availability settings are preserved. Customers can open Track order
from navigation or confirmation without signing in. Private tracking details are saved on the
device and can be copied from confirmation for use on another device. Tracking remains
available after ordering closes and after delivery.

Active current and future weekend delivery dates accept orders anytime, including on the delivery day. There is no ordering cutoff. Staff can deactivate a delivery day explicitly.
