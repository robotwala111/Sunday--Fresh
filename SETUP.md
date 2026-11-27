# Current mode: WhatsApp ordering

Database integration is on hold. Keep both values in `config.js` empty for the current release.

- Customers build a basket and send it through WhatsApp without a database.
- Tap the Sunday Fresh logo five times quickly to manage the weekly list. No owner code is required in this mode.
- Changes save in this browser. The manager has no group sharing panel. Other visitors to the website still see the deployed default catalog until a shared database is connected or the default list is updated in the source and redeployed.
- Stock and order tracking are not automatic in this mode. Receive and manage orders in WhatsApp.

The database setup below is future work and is not required for this week's release.

# Connect automatic orders

The website is static. Automatic orders need a Supabase project; they do not work until these steps are completed.

1. Create a Supabase project at https://supabase.com/dashboard .
2. Open its SQL Editor and run `database.sql`.
3. Generate a random private owner code of at least 32 characters (a password manager can generate one). In the SQL Editor, run the commented `update public.sf_settings ...` statement at the bottom of `database.sql`, replacing the placeholder with that code. Keep the changed statement private; do not commit it. The database stores a hash of the code.
4. Copy the project URL and **publishable** API key into `config.js`. These are public configuration. Never use a secret or service-role key in this file.
5. Deploy `index.html` and `config.js` together with the existing poster to your HTTPS website.
6. Tap the Sunday Fresh logo five times quickly. Enter the private owner code when prompted. Add your vegetables, available stock, and delivery date, then click **Publish weekly list**. Local drafts are not public until published.
7. Open the site on a second phone and place a small test order. The site saves the order first and then opens WhatsApp. Verify that the order and quantities appear in the manager. Cancel the test order there afterward.

There is no account signup or login screen. The five-tap gesture hides the manager; the private owner code protects database reads and changes. It stays in memory while the manager is open and is cleared by Close manager or a page refresh. Do not share it with customers.

## How orders work

- Customer quantities and delivery details are validated and stored by the database, before WhatsApp opens. Orders count even if the customer does not send the WhatsApp draft. The website cannot observe WhatsApp sends.
- Submitting the same basket again in the same page session uses the same order reference, preventing duplicates after a network timeout. Refreshing the page starts a new submission; customers should avoid placing the same order twice. There is no customer authentication, so review suspicious/duplicate orders and cancel them in the manager.
- Stock totals show ordered, remaining, and extra to buy. Weight is stored in kg; pieces, bunches, and eggs use whole numbers. Total stock is the quantity available for the week, not a number to decrement yourself. Update total stock when buying more.
- Demand may exceed available stock; the manager shows the shortfall. Explicitly setting stock to zero makes an item unavailable for new orders.
- Orders refresh every 15 seconds while the manager is visible. Use Refresh orders for an immediate update. Failed refreshes display an error; do not assume stale totals are current.
- Cancel order removes its quantities from totals. Start a new week archives the previous week through a new week ID. Historical orders remain in the database. Update and publish stock for the new week.
- Public catalog requests exclude stock quantities and all customer/order records. Shared links use the live catalog once connected, so customers see the latest published list.
- Without a configured, reachable database, checkout displays an error and does not silently open WhatsApp with an unrecorded order.

## Verification before sharing

Test two customers ordering the same vegetable; e.g. 1 kg and 2 kg against 2 kg stock should show 3 kg ordered, 0 kg remaining, and 1 kg to buy. Verify cancellation, retrying after a connection error, a new week, and a failed/wrong owner code. Verify that an anonymous request cannot select `sf_orders` or `sf_settings` directly.

## Developer checks

The tests use `@electric-sql/pglite` and `jsdom` as development dependencies (no browser runtime dependencies). Install them in a temporary directory and set `PGLITE_PATH` and `JSDOM_PATH` to their module directories, then run `node --test tests/*.test.cjs`. Database checks run the real SQL against embedded PostgreSQL; UI checks mock the HTTP responses. A live Supabase smoke test is still required after setup.

Supabase references: [Database functions](https://supabase.com/docs/guides/database/functions), [API keys](https://supabase.com/docs/guides/getting-started/api-keys), [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security).
