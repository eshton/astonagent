# Runtime target: the central chat backend

**Status:** Decided — 2026-08-22
**Ticket:** ASA-20
**Decision:** Cloudflare Worker + D1. Golem is deferred, not chosen against.

## Decision

The central multi-tenant chat backend runs as a **Cloudflare Worker**, with
**D1** (Cloudflare's SQLite) as the conversation store. This matches the
Webfészek stack (Pages for the sites, Email Routing → Worker for the auto-update
pipeline), keeps everything in one Cloudflare account, and reuses the SQLite
schema and migrations that already exist in `@astonagent/db`.

Golem / Duraston (DUR) is **not** the target for this surface right now. The
durable-worker work stays a separate exploration for long-running autonomous
agent sessions — a different product surface, revisited later. Nothing here
forecloses it: `createChatRoute` is pure Web-standard `Request`/`Response`, so
the same handler can be lifted onto a Golem worker if and when that track
matures.

## Why D1 over Neon

Both work — `drizzleStore(db, { schema })` is driver-agnostic; the query surface
(insert/select/where/orderBy) is dialect-neutral for the operations astonagent
uses. For a small-business chat backend:

- **D1** is Cloudflare-native, needs no external service, and reuses the SQLite
  schema + migrations under `packages/db/migrations/sqlite/` verbatim. Wire it
  with `drizzle-orm/d1` and the existing `sqliteSchema`.
- **Neon** (Postgres-over-HTTP, named in DUR-4) is the escalation path if a site
  outgrows D1's limits or we want one shared Postgres across surfaces. The `pg`
  schema and migrations already exist, so switching later is a driver change,
  not a rewrite.

Start on D1. Keep Neon as the documented escape hatch.

## What this requires (portability gaps found)

The request path is almost Worker-clean today. Two real gaps:

1. **`packages/core/src/id.ts`** imports `randomUUID` from `node:crypto`.
   Workers expose `crypto.randomUUID()` as a Web Crypto global (also present on
   Node 20+), so switch to the global and drop the `node:` import. This makes
   `core` portable with no `nodejs_compat` dependency.
2. **`process.env.*` fallbacks** in `packages/providers/src/*` and
   `packages/rag/src/embedding.ts`. On a Worker, secrets arrive via `env`
   bindings, not `process.env`. Pass provider keys explicitly from `env` at the
   route boundary, and guard the `process.env` reads (`typeof process !== "undefined"`)
   so they don't throw when `process` is absent.

Not a gap, for the record:

- `createChatRoute` (`packages/next/src/route.ts`) — zero `next` imports, pure
  Web API. Portable as written.
- CORS / siteId / rate-limit / grounding — all fetch- and Web-API-based.
- `better-sqlite3` — Node-only, but an **optional** peer dep only used by the
  Node example path. The Worker never loads it.

## Storage layout

- **Conversations / messages / runs:** D1, via the existing `aston_*` tables and
  the `sqlite` migrations. Per-request binding: `drizzle(env.DB, { schema: sqliteSchema })`.
- **Grounding index:** ship it per-site as a small in-memory index built at
  deploy time (the corpora are tiny — a small-business site is a few dozen
  chunks). Revisit Cloudflare Vectorize only if a site's corpus outgrows that.
  Keep it out of D1 for now; grounding and conversation storage are independent.
- **Rate-limit / cost counters:** the pluggable store from ASA-13. On a Worker,
  back it with KV or a Durable Object rather than the in-memory default.

## Follow-up work

- Make `core` Worker-portable (id.ts + `process.env` guards). — ASA-28
- D1 store wiring + a Cloudflare Worker example (`apps/example-worker`) with
  `wrangler.jsonc`, D1 binding, and the migrations applied. — ASA-29
- KV/DO-backed rate-limit store for the Worker deploy. — folded into ASA-29 or a
  later ticket once the example is up.

## Coordinate with

DUR-5 (UI↔worker API boundary). The shared seam is `createChatRoute`'s
Web-standard contract — whichever runtime hosts it, the UI talks to the same
`POST`/`GET`/`OPTIONS` surface.
