# FreshClub community market

FreshClub serves SJR Parkway Homes on Saturdays and Sundays. Residents browse the weekly catalogue, choose quantities and a delivery day, and submit their name, mobile and flat number. Product prices and totals are not displayed. Orders are accepted anytime for active current and future weekend delivery dates. There is no customer order tracking.

Admin has three sections:

- Orders: pending, delivered and cancelled orders, customer/flat search, delivery-day filters and consolidated procurement quantities. Open an order and choose Calculate & record sale to load its quantities into billing.
- Weekly catalogue: select a weekend, add items with name, unit and price, change prices directly in the item list, and switch availability on or off. Each change updates Saturday and Sunday together. Prices for other weekends are preserved. Category is optional; no SKUs, variants or inventory forms are required. Weighted prices normally use ₹/kg; billing uses actual grams.
- Billing & sales: use a preorder or start a walk-up sale, enter actual grams or units, and view rounded line amounts and the total immediately. Save as cash received, UPI received or payment pending. Sales history shows item details and payment totals by date. Pending sales can be marked paid later.

Billing uses server-configured prices and integer paise calculations. It saves a sale record without generating an invoice or requiring inventory receipts. Billing a preorder completes it and releases its procurement reservation. Retries cannot duplicate a saved sale. Existing historical records remain intact.

The next four weeks of weekend dates are maintained automatically. Admin login uses existing Supabase authentication; sales and customer information are staff-only.

Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run check:edge` and `npm run build`. Apply versioned Supabase migrations before deployment; deploy with `npx vercel --prod --yes`.

New items require an explicit selling type: per kg, per piece, per bundle, fixed amount (portion), or pack. Leafy vegetables can use bundles or fixed amounts. Fixed amount billing offers ₹5/₹10 buttons and custom rupee amounts; other items retain configured rates. Residents order fixed-amount items as portions, with prices kept private.

The billing counter uses tap-to-add product tiles, search with Enter-to-add, category filters, and a separate current bill. Enter exact grams or use 250 g / 500 g / 1 kg shortcuts; piece and bundle items have +/− controls; fixed amounts have ₹5 / ₹10 / ₹20 shortcuts. Tap UPI received or Cash received to save and reset for the next customer. Customer details are optional and collapsed for walk-up sales. Sales history is a separate view that preserves the current draft. Weighted items require a weight before payment can be recorded. Failed saves retain the draft and retry key.

All launch products have representative photos in the public freshclub-products bucket. Image sources, authors and licenses are recorded in data/product-image-sources.json and displayed at /image-credits.html. scripts/import-product-photos.ts attaches photos with existing owner authentication, validates downloads, preserves existing images, and keeps a private backup. Product thumbnails appear in the shop, weekly catalogue and billing picker.

Selling type is editable from each catalogue row or the Edit dialog. A change requires a fresh price and creates a replacement selling variant for new orders; existing order quantities, original prices and units remain intact. Superseded variants stay available for pending-order billing and are hidden from the catalogue editor.
