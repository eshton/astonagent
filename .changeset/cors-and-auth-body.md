---
"@astonagent/next": minor
---

Cross-origin support and a Turnstile-compatible auth hook, for embedding the chat in sites served from a different origin.

- **CORS**: new `cors` option on `createChatRoute` — an exact-match origin allowlist, a resolver for per-site lookups, or `"*"` for local dev. The route now also returns an `OPTIONS` handler for preflight. The matched origin is echoed rather than `*`, `Vary: Origin` is always set, and `X-Aston-Conversation-Id` is exposed so clients can read it cross-origin. An origin that isn't allowlisted is rejected with 403 rather than served without headers. Omitting `cors` keeps the previous behaviour: no CORS headers at all.
- **Auth hook sees the body**: on POST, `auth` now runs after the request body is parsed and receives it as `ctx.body`, so a token carried in the body (e.g. a Cloudflare Turnstile response) can be verified. Previously the hook could only read headers — reading the body consumed the stream and made the route fail with `400 Invalid JSON`.
- **`next` and `react` are now optional peer dependencies.** Nothing in the package imports Next.js; it only uses the standard Web `Request`/`Response` API, and React is needed only by the `./client` subpath. A server-only deployment (Astro API route, Cloudflare Worker) can now install the package without unmet peer warnings for frameworks it never loads.

Behaviour change worth noting: because the body is parsed first, a POST with malformed JSON now returns 400 before `auth` runs, where it previously returned 401 for an unauthenticated caller.
