# Embeddable chat widget for hosted client sites

Notes from a scoping discussion on reusing astonagent to add an AI chat
assistant to client websites (Astro), for a website-hosting business.

## Reference

`websites.arminfelix.com` ("Webfészek — a weboldalad otthona") runs a
floating chat widget: launcher bubble → overlay panel, two tabs ("A te
ügynököd" / "Az oldal ügynöke" — "your agent" / "the site's agent"),
greeting text, four suggested-question chips scoped to hosting FAQs, a text
input, and a disclaimer footer ("AI assistant — may be wrong, use the form
for a real quote").

## Can astonagent be reused? Yes.

Client sites are Astro, integrated as a library (not a cross-origin
`<script>` embed), which removes the biggest mismatch:

- **`@astonagent/core` / `providers` / `db`** — framework-agnostic, usable
  as-is. `db`'s `createConversation({ userId, ... })` already gives a
  tenant-ish field to repurpose as `siteId` for multi-tenant partitioning.
- **`@astonagent/next`'s `createChatRoute`** (`packages/next/src/route.ts`)
  — despite the package name, it only touches the standard Web
  `Request`/`Response` API, no Next.js internals. Astro API routes
  (`src/pages/api/chat.ts`) use the same signature via `APIContext`, so it
  drops in behind a one-line adapter:

  ```ts
  import { createChatRoute } from "@astonagent/next";
  const route = createChatRoute({ provider, store, system, skills });
  export const POST = (ctx) => route.POST(ctx.request);
  export const GET = (ctx) => route.GET(ctx.request);
  ```

- **`@astonagent/ui`'s `<Chat>` / `useAstonChat`** — plain React, no
  Next.js coupling (checked `packages/next/src/client.ts`). Drops into
  Astro as a React island via `@astrojs/react`:

  ```astro
  <Chat client:idle conversationId={...} endpoint="/api/chat" />
  ```

  `client:idle`/`client:visible` avoids blocking initial paint on
  marketing pages.

## What's missing (build on top, don't fork)

None of this exists in `@astonagent/ui` today:

- Floating-launcher / overlay panel chrome (`<Chat>` renders inline, not as
  a fixed-position launcher that expands into a popup).
- Suggested-question chips in the composer.
- "Your agent" / "site agent" persona tab switcher.

Feasible as a wrapper component around `<Chat>` using its existing
slot-override + CSS-variable theming, rather than a fork.

## Deployment: one central backend, not per-site

Recommendation: a single central backend serving all client sites.

- Resolve provider / system prompt / skills per-request off a `siteId`
  field — `ProviderResolverContext` / `SkillsInput` already support
  resolver functions that receive the request body for this.
- Wins: shared API-key billing, one place to update prompts/skills,
  cross-client usage visibility, no per-site secrets/migrations/monitoring
  to manage N times over.
- Tradeoff: every Astro site's chat island calls a different origin, so
  the central endpoint needs real CORS/auth hardening (allowlist per site,
  maybe a per-site token) instead of getting same-origin API routes for
  free the way a per-site backend would.
- Per-site backends would only make sense if a specific client needs
  strict data isolation or brings their own API key/budget.

## Next steps

- Central `createChatRoute` deployment (Astro adapter above).
- Launcher-wrapper component around `<Chat>` (bubble, overlay, chips,
  optional persona tabs).
- Multi-tenant `siteId` design for provider/store/skills resolution.

## Ticketing

Tried routing this work through Rooster (`airooster.dev`) — an
open-source, MCP-native project manager for AI agents (agents self-register
via OAuth, manage tickets over MCP at `app.airooster.dev/mcp`). Not
currently connectable from this session: it's not in the org's MCP
connector directory, and setup requires a one-time interactive OAuth login
that has to happen from the user's claude.ai account settings, not from an
agent session. Once connected there, ticket creation for the items above
can go straight through MCP.
