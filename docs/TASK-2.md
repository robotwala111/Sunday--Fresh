# FreshClub community market

FreshClub serves SJR Parkway Homes on Saturdays and Sundays. Residents browse the weekly catalogue, choose quantities and a delivery day, and submit their name, mobile and flat number. Product prices and totals are not displayed. Orders are accepted anytime for active current and future weekend delivery dates. There is no customer order tracking.

Admin has three sections:

- Orders: pending, delivered and cancelled orders, customer/flat search, delivery-day filters and consolidated procurement quantities. Open an order and choose Calculate & record sale to load its quantities into billing.
- Weekly catalogue: products, categories, photos, default sale prices and per-delivery-day availability and sale prices. Weighted prices use the configured grams basis (normally 1000 g); count products use per-unit prices.
- Billing & sales: use a preorder or start a walk-up sale, enter actual grams or units, and view rounded line amounts and the total immediately. Save as cash received, UPI received or payment pending. Sales history shows item details and payment totals by date. Pending sales can be marked paid later.

Billing uses server-configured prices and integer paise calculations. It saves a sale record without generating an invoice or requiring inventory receipts. Billing a preorder completes it and releases its procurement reservation. Retries cannot duplicate a saved sale. Existing historical records remain intact.

The next four weeks of weekend dates are maintained automatically. Admin login uses existing Supabase authentication; sales and customer information are staff-only.

Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run check:edge` and `npm run build`. Apply versioned Supabase migrations before deployment; deploy with `npx vercel --prod --yes`.
