---
"@astonagent/core": minor
"@astonagent/db": minor
"@astonagent/next": minor
---

Per-tenant rate limits and spend caps, so a public chat endpoint can't be run up as a bill.

- **`limits` option on `createChatRoute`** with three independent ceilings, each off by default: `requestsPerWindow` (per tenant per `windowSeconds`, default 60), `messagesPerConversation`, and `tokensPerWindow` (per tenant per `tokenBudgetWindowHours`, default 24).
- **Graceful by default.** A request that crosses a ceiling gets a normal 200 SSE stream carrying a plain-language reply ("try again shortly, or send us an email") rather than a raw error — the widget sits on a client's marketing page, where an error reads as broken software. The agent never runs, so a blocked request costs no provider tokens. Set `mode: "status"` for a 429 with `Retry-After` instead, and `text` to customise the wording per site and language. Either way the response carries `X-Aston-Limit-Exceeded`.
- **Spend is read from `aston_runs`, not a parallel ledger.** New optional `sumTokenUsage({ siteId, since })` on `ConversationStore`, implemented by `drizzleStore` (joining runs to conversations to attribute spend to the owning site) and `memoryStore`. If a token budget is configured but the store can't report usage, the route **fails closed** — unknown spend is treated as over budget, never as zero.
- **Pluggable counter.** `RateLimitStore` is a one-method interface so a Cloudflare deployment can back it with KV or a Durable Object. `memoryRateLimitStore()` is the default and is per-process — fine for a single long-lived server, wrong for multiple isolates, where each would keep its own count.
- Limits key off the resolved `siteId` by default, so one tenant can't exhaust another's allowance. Pass `key` to count per visitor (e.g. `CF-Connecting-IP`) instead.
