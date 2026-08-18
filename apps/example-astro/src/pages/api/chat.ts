import type { APIContext } from "astro";
import { corsForSites, createChatRoute, siteIdFromOrigin } from "@astonagent/next";
import { provider, SITES, skillsForPersona, store } from "../../lib/agent.js";

// This endpoint runs per request; the rest of the site stays prerendered.
export const prerender = false;

/**
 * `@astonagent/next` is named for Next.js but imports nothing from it — the
 * route is built on the standard Web `Request`/`Response` API, so an Astro
 * endpoint only needs to hand over `ctx.request`.
 */
const route = createChatRoute({
  provider,
  store,
  cors: corsForSites(SITES),
  siteId: siteIdFromOrigin(SITES),
  skills: ({ body }) => skillsForPersona(body.persona),
  limits: {
    requestsPerWindow: 20,
    messagesPerConversation: 40,
  },
});

export const POST = (ctx: APIContext) => route.POST(ctx.request);
export const GET = (ctx: APIContext) => route.GET(ctx.request);
export const OPTIONS = (ctx: APIContext) => route.OPTIONS(ctx.request);
