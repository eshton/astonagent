# @astonagent/example-astro

A stand-in for a hosted client site: a static Astro marketing page with the
astonagent chat widget mounted as a React island.

```bash
pnpm --filter @astonagent/example-astro dev   # http://localhost:4321
```

Set `OLLAMA_API_KEY` (and optionally `OLLAMA_MODEL`, default `gpt-oss:20b`) for
replies. Everything else — the widget, CORS, tenant scoping, limits — works
without a key; only the model call fails.

## What it demonstrates

**`@astonagent/next` on a non-Next host.** The package imports nothing from
Next.js; it's built on the standard Web `Request`/`Response` API, so the Astro
endpoint in `src/pages/api/chat.ts` just forwards `ctx.request`:

```ts
const route = createChatRoute({ provider, store, ... });
export const POST = (ctx: APIContext) => route.POST(ctx.request);
export const GET = (ctx: APIContext) => route.GET(ctx.request);
export const OPTIONS = (ctx: APIContext) => route.OPTIONS(ctx.request);
```

**The widget as an island.** `<ChatWidget client:idle />` in `index.astro`, so
the page paints before the chat costs anything. The page itself stays
prerendered; only `/api/chat` runs per request (`export const prerender = false`).

**Multi-tenancy.** `SITES` in `src/lib/agent.ts` maps origin → site id.
`corsForSites(SITES)` and `siteIdFromOrigin(SITES)` are built from that one map,
so the origins allowed to call the endpoint and the origins that resolve to a
tenant can't drift apart.

**Personas.** The widget's two tabs send `persona` with each request;
`skillsForPersona` maps that to a skill set, giving the site agent its
"don't invent prices, point at the contact form" instructions.

**Limits.** 20 requests per minute per site and 40 messages per conversation.
Crossing either returns a polite reply rather than an error.

## Differences from a real deployment

- `memoryStore()` — history is lost on restart. Use `drizzleStore(db)` (see
  `apps/example`) for anything real.
- The default in-process rate-limit counter is per-process, so it is wrong
  across Cloudflare isolates. Supply a shared `RateLimitStore` there.
- No Turnstile. A public endpoint on a real client site wants one; the `auth`
  hook receives the parsed body for exactly that.
