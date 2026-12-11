# Legacy migration, backup and recovery

No live data has been exported, imported or changed by Task 2. Use synthetic inputs until
an approved migration rehearsal. The utility defaults to offline dry-run and never
prints customer rows, credentials or tracking tokens.

## Prepare and validate

1. During an approved future migration, obtain a private export of `weekly-catalog.json`
   using the existing Vercel Blob access, and store it in encrypted private storage.
   Keep a checksum and original copy. Do not put it in Git or public asset storage.
2. Place the working copy under ignored `local-backups/`. Run:

```powershell
npm run migration:dry-run -- --input local-backups/weekly-catalog.json
npm run migration:dry-run -- --input local-backups/weekly-catalog.json --write-plan local-backups/import-plan.json
```

The utility validates the version-2 Blob format, reuses the legacy catalogue validator,
converts kilograms to integer grams and rupees to paise, and refuses duplicate references
or lossy quantities. Product/variant/item IDs are deterministic. Order IDs, original
references, timestamps and full historical records are retained. Deleted historical
products remain represented by order-item snapshots. Original totals remain authoritative;
per-line rounding differences are reported, never silently corrected.

Historical orders are read-only. They create **no** active reservations, invoices or
payments. Original weekly stock is not automatically treated as current on-hand stock:
legacy stock represents total weekly procurement, including delivered quantities. Its
original value remains in the import plan/catalogue snapshot. Unknown prices remain
unknown in the preserved historical record; the historical item placeholder is zero
and must never be used to create a new bill. Active orders and stock require a separate
operational reconciliation before production cutover. Legacy service-area labels remain
explicitly unverified rather than silently rewritten as SJR Parkway Homes.

## Isolated rehearsal only

The future apply path requires server-only environment variables:
`FRESHCLUB_MIGRATION_URL`, `FRESHCLUB_MIGRATION_SERVICE_KEY`,
`FRESHCLUB_DEV_PROJECT_REF`, and `FRESHCLUB_ALLOW_LEGACY_IMPORT=development-only`.
URL/ref must match, and the destination settings must say `development`. Never supply
these through `VITE_` variables or commit them. No such credentials are configured yet.

```powershell
npm run migration:dry-run -- --input local-backups/weekly-catalog.json --apply-development
```

The database import is transactional, checks counts/totals and records its source hash.
Repeating the same import returns its reconciliation result without duplicating records.
A changed historical record with the same ID fails. Reconcile product/item counts,
references, original totals, cancelled/delivered states and original week IDs against the
export. A failed transaction rolls back; do not bypass a discrepancy by deleting records.
Production importing is intentionally disabled in this utility/database function.

## Backups and restore

- Supabase Free has no automatic backups. Establish encrypted database dumps and a
  separate object-storage backup before accepting real customer orders.
- With a **verified development** database connection, use the installed Supabase CLI
  `db dump` commands to export schema, roles and data to private files. Check the CLI's
  current flags; protect passwords through environment/credential handling. Do not log
  connection strings. Retain application SQL migrations separately in Git.
- Include Auth data/role mappings and product image objects in the recovery plan; a
  database dump alone is not an image backup. Document Auth recovery procedures for
  the actual hosting plan.
- Restore into a new empty development project first, never over an unrelated database.
  Apply migrations and restore data in dependency order, resolving Auth UUID references.
  Run count, money, inventory-ledger, reservation and access-policy reconciliations.
  Verify that old guest capabilities remain valid only if their hashes were restored.
- Rehearse a restore and record elapsed recovery time. Select backup frequency and
  retention based on acceptable order loss; a CSV export is not a full database backup.

Future cutover requires separate approval: pause legacy writes, take a final backup,
reconcile/import, verify the new app, then change traffic. Keep the old application and
original Blob backup available for rollback. New-system orders must be reconciled before
any rollback to the old writable system; avoid two simultaneously writable production
stores.
