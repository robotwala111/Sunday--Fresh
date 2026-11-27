# Sunday Fresh operations

## Customer storefront

Customers use https://sunday-fresh.vercel.app to choose vegetables, enter quantities and submit their requirements. Name and flat number are required; mobile number is optional. No automatic SMS or mobile notifications are sent. Customer communication happens through WhatsApp. Details can be remembered on the customer's device with their consent.

Submitting saves the order automatically before showing a confirmation and reference number. WhatsApp is an optional follow-up, not the order-recording mechanism. Connection-error retries reuse the same reference to prevent duplicate orders. Refreshing the tab preserves its latest receipt; choose Place another request for a new order.

Prices are optional. Where supplied, the basket shows an estimated total. Other requirements are recorded as notes and must be reviewed separately; unlisted vegetables in free-text notes do not create numeric stock bookings automatically. No payments are collected.

## Admin dashboard

Open https://sunday-fresh.vercel.app/admin.html or tap the storefront logo five times quickly. Enter the private edit code from the local `.env.owner-code` file. This code is stored in the production CATALOG_OWNER_CODE environment variable; it is never included in the deployed frontend. The browser tab remembers it until locked or closed.

- **Stock & catalog:** add/edit vegetables, units, available stock, optional prices and customer visibility. Stock can also be edited directly in the table. Changes save for all customers. Use search to find a vegetable quickly.
- **In stock** is the total quantity sourced for the delivery week, including quantities already delivered. When you buy more, increase this total; do not subtract it manually when an order arrives.
- **Booked** includes all non-cancelled orders for this week, including delivered orders.
- **Remaining** = max(total stock minus booked, 0).
- **To deliver** includes received, confirmed and packed quantities, excluding delivered/cancelled orders.
- **Buy more** = max(booked minus total stock, 0). Unconfirmed stock is displayed as Not set. Copy buying list includes these items for review.
- **Visibility** is separate from stock. Zero stock can still collect customer requirements. Hide an item to stop new orders for it. Vegetables with active orders can be hidden but cannot be deleted or have units changed until a new week.
- **Customer orders:** search by name/flat/reference, filter by status, contact customers on WhatsApp, update fulfillment status, and export CSV. Cancelling releases its booked quantities automatically.
- **Delivery settings:** set the delivery date, announcement and whether orders are accepted. Save the form to publish these settings.
- **Start new week:** complete/cancel all pending deliveries first. Previous orders remain stored but leave the current dashboard. Stock is retained, delivery details reset and ordering pauses. Update stock/date and reopen orders for the next week.

Dashboard data refreshes every 15 seconds while visible, pausing while editing stock, settings or the vegetable dialog. The storefront checks the published catalog every 30 seconds. Use Refresh for an immediate dashboard update.

## Storage and deployment

Vercel project: robotwala111/sunday-fresh. Private Blob store: sunday-fresh-catalog. The private weekly-catalog.json file contains a versioned catalog, delivery-week ID and order records. Existing catalog data migrates automatically on the first write, preserving all vegetables and stock.

Catalog updates, order submissions and status changes use conditional writes and retry conflicts, so simultaneous submissions do not overwrite each other. Catalog revisions are separate from order writes, so a new order does not invalidate a stock edit. Failed saves are clearly shown; do not assume an error means that an order was not received—retry the same request.

Public API responses exclude private stock amounts and all customer records. Admin reads/writes require the private edit code. BLOB_READ_WRITE_TOKEN is supplied by Vercel's connected private store. Keep environment files out of Git and deployment artifacts. Rotate the owner code through Vercel environment settings if needed and redeploy.

This is intended for the society's weekly ordering volume. Historical order records stay in the private store; for a larger store or long-running high-volume operations, move records to a transactional database and add stronger owner authentication and order abuse controls.

Run npm install and npm test. Deploy with vercel deploy --prod. Test customer submission, owner totals, duplicate retries, cancellation and mobile layout before a delivery round.

The old config.js/database.sql files are inactive Supabase preparation. No Supabase setup is needed for the current workflow.

Vercel references: [Private storage](https://vercel.com/docs/vercel-blob/private-storage), [Blob SDK and conditional writes](https://vercel.com/docs/vercel-blob/using-blob-sdk).
