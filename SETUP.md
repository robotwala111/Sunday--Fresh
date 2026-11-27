# Sunday Fresh: shared vegetable list

The live website uses a private Vercel Blob file for its weekly catalog. Supabase is not required. Orders still go directly to WhatsApp; automatic order recording and stock totals remain on hold.

## Manage the list

1. Open https://sunday-fresh.vercel.app .
2. Tap the Sunday Fresh logo five times quickly.
3. Enter your private edit code. The code is in the local `.env.owner-code` file. It is not committed or included in the deployed website. This tab remembers it for the session.
4. Add, edit, or remove vegetables. Changes save automatically for everyone. Wait for **Saved. Every customer will see the updated list.**
5. Delivery date and announcement save when their fields lose focus after being changed.

Customer pages load the same shared catalog and check for updates every 30 seconds while visible, as well as when returning to the tab. Existing basket quantities are preserved for unchanged products. Sold-out items (stock zero) disappear from the customer catalog. Exact available stock stays in the owner view.

If a save fails, the manager clearly says it was **not saved for customers**. Use Retry saving after a temporary connection error. If another owner tab has changed the list, close and reopen the manager to load the latest version before editing again. Closing the manager waits for queued saves.

## Hosting

- Vercel project: `robotwala111/sunday-fresh`
- Private Blob store: `sunday-fresh-catalog`
- Catalog file: `weekly-catalog.json`
- The API uses `BLOB_READ_WRITE_TOKEN`, provisioned by connecting the store to the project.
- `CATALOG_OWNER_CODE` is a sensitive production environment variable. Keep it out of Git and frontend code. Rotate it in Vercel if it is shared accidentally, then redeploy.
- `data/default-catalog.json` is the initial catalog, used if the shared file is absent. After initialization, edits to this source file do not overwrite the live catalog.
- The API disables response caching and reads the latest private blob. Conditional writes protect against overwriting another session’s changes.
- `config.js`, `database.sql`, and the database tests are inactive preparation for possible future Supabase order tracking. The live page does not load that integration.

Run `npm install`, then `npm test`. Tests cover API authorization, quantity validation, concurrent updates, separate customer/owner browsers, failed saves, and the dormant database workflow.

Deploy with `vercel deploy --prod`. Production secrets and storage are already connected to the existing project.

Vercel references: [Private storage](https://vercel.com/docs/vercel-blob/private-storage), [Blob SDK](https://vercel.com/docs/vercel-blob/using-blob-sdk).
