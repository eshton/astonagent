---
"@astonagent/core": minor
"@astonagent/db": minor
"@astonagent/next": minor
---

First-class `siteId` for multi-tenant deployments — one backend serving many client sites.

- **Schema**: `aston_conversations` gains a nullable `site_id` column plus an index, in both the SQLite and Postgres schemas (migration `0001_site_id.sql`). `Conversation`, `CreateConversationInput`, and `ListConversationsOptions` in `@astonagent/core` gain the matching field, and both `drizzleStore` and `memoryStore` read, write, and filter on it. Existing rows keep `siteId: null` and behave exactly as before.
- **Route**: new `siteId` option on `createChatRoute` — a fixed string, or a resolver that derives the tenant per request. When set, the resolved value is **authoritative**: a `siteId` sent in the request body is ignored, so a caller cannot claim another site. Conversations are created against it, reads of another site's conversation return 404 (not 403 — a distinct status would confirm the id exists), and the conversation listing is filtered. A resolver that cannot identify the tenant rejects with 403 rather than falling through to unscoped access. Omitting the option leaves the route single-tenant and unchanged.
- **Helpers**: `siteIdFromOrigin(map)` derives the tenant from the `Origin` header, which the browser sets and a page cannot forge. `corsForSites(map)` builds the CORS allowlist from the same map, so the origins allowed to call the route and the origins that map to a tenant cannot drift apart.
- **Migration runner**: `aston-db migrate` now records applied migrations in an `aston_migrations` table and skips them on re-run. Previously it re-executed every file each time, which was survivable only because every statement was `IF NOT EXISTS`; SQLite has no `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, so `0001` would have failed on a second run.

Breaking for custom `ConversationStore` implementations: `Conversation` now requires a `siteId` field.
