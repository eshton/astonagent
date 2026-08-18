# @astonagent/next

Next.js helpers for astonagent: a route-handler factory that streams the agent loop over SSE, plus a `useAstonChat` client hook that consumes it.

## Install

```bash
npm install @astonagent/next @astonagent/core
```

## Server — `createChatRoute`

```ts
// app/api/chat/route.ts
import { createChatRoute } from "@astonagent/next";
import { anthropic } from "@astonagent/providers/anthropic";
import { drizzleStore } from "@astonagent/db";
import { db } from "@/lib/db";

export const { POST, GET } = createChatRoute({
  provider: anthropic({ model: "claude-sonnet-4-5", apiKey: process.env.ANTHROPIC_API_KEY! }),
  store: drizzleStore(db),
  system: "You are a helpful assistant.",
});
```

## Cross-origin embedding — `cors`

The package imports nothing from Next.js — it only uses the standard Web
`Request`/`Response` API — so the same route runs on any host that speaks that
API (Astro, Cloudflare Workers, Deno). `next` is an optional peer dependency.

When client sites call a central backend on a different origin, allowlist those
origins. Without `cors` set, no CORS headers are sent at all.

```ts
export const { POST, GET, OPTIONS } = createChatRoute({
  provider,
  store,
  cors: {
    // Exact-match list, a resolver for per-site lookups, or "*" for local dev.
    origins: ["https://client-a.example", "https://client-b.example"],
  },
  // The auth hook receives the parsed POST body, so a token carried in it
  // (e.g. a Cloudflare Turnstile response) can be verified here.
  auth: async ({ body }) =>
    (await verifyTurnstile(body?.turnstileToken)) ? { userId: "anon" } : null,
});
```

The matched origin is echoed back rather than `*`, and `X-Aston-Conversation-Id`
is added to `Access-Control-Expose-Headers` so the client can read it. A request
from an origin that isn't allowlisted is rejected with 403.

## Multi-tenancy — `siteId`

One backend can serve many client sites. Set `siteId` and the route partitions
conversations by tenant; omit it and the route stays single-tenant, exactly as
before.

```ts
import { createChatRoute, corsForSites, siteIdFromOrigin } from "@astonagent/next";

const SITES = {
  "https://client-a.example": "client-a",
  "https://client-b.example": "client-b",
};

export const { POST, GET, OPTIONS } = createChatRoute({
  store,
  cors: corsForSites(SITES),
  siteId: siteIdFromOrigin(SITES),
  // Per-tenant provider, prompt, and skills — the resolvers already receive
  // the request body, so they can branch on the site.
  provider: ({ body }) => providerForSite(body),
});
```

The resolved site id is **authoritative**: a `siteId` in the request body is
ignored, so a caller cannot claim another site's identity. Derive it from
something the caller doesn't control — the `Origin` header, a hostname, or a
per-site token.

Given that, the route guarantees:

- New conversations are stamped with the resolved site.
- Reading or posting to another site's conversation returns **404**, not 403 —
  a distinct status would confirm the id exists.
- `GET` with no `conversationId` lists only that site's conversations.
- A resolver that cannot identify the tenant rejects with 403, rather than
  falling through to unscoped access.

Requires the `0001_site_id` migration (`aston-db migrate`).

## Limits — abuse and spend

A public widget is unauthenticated by design: anyone on a client's page can
spend provider tokens. Three independent ceilings, all off by default.

```ts
createChatRoute({
  store,
  siteId: siteIdFromOrigin(SITES),
  limits: {
    requestsPerWindow: 20, // per tenant, per windowSeconds (default 60)
    messagesPerConversation: 40,
    tokensPerWindow: 500_000, // per tenant, per tokenBudgetWindowHours (default 24)
  },
});
```

A request that crosses a ceiling gets a normal 200 SSE stream carrying a
plain-language reply, not an error — on a marketing page a raw error reads as
broken software. The agent never runs, so a blocked request costs nothing.
Every such response carries `X-Aston-Limit-Exceeded: requests | messages |
tokens`.

- `mode: "status"` → 429 with `Retry-After` instead.
- `text: (info) => "..."` → customise the wording per site and language.
- `key: ({ request }) => ...` → count per visitor (e.g. `CF-Connecting-IP`)
  rather than per site.

Spend comes from the `aston_runs` table via `sumTokenUsage`, so there's no
second ledger to keep in sync. If `tokensPerWindow` is set but the store can't
report usage, the route **fails closed** — unknown spend counts as over budget.

`memoryRateLimitStore()` is the default counter and is per-process: fine for one
long-lived server, wrong across isolates, where each keeps its own count. Supply
a shared `RateLimitStore` (KV, Durable Object, Redis) for anything
multi-instance.

## Client — `useAstonChat`

```tsx
"use client";
import { useAstonChat } from "@astonagent/next/client";

export function MyChat({ id }: { id?: string }) {
  const { messages, send, isStreaming, stop } = useAstonChat({
    conversationId: id,
    endpoint: "/api/chat",
  });
  // ... render messages, composer, etc.
}
```

## Wire format

The route streams [Server-Sent Events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events). Each frame is a `StreamEvent` from `@astonagent/core` encoded as a single `data: ` line. Use `sseEncodeEvent` / `sseDecode` to interop manually.

The `X-Aston-Conversation-Id` response header on POST tells you the conversation id that was used (created if not provided). Reading it from a cross-origin caller requires `cors` to be configured — see above.
