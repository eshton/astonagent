---
"@astonagent/next": patch
---

Document running the chat route on non-Next hosts, and add `apps/example-astro` — a static Astro page with the widget as a React island, an Astro endpoint forwarding `ctx.request` to `createChatRoute`, origin-derived multi-tenancy, personas, and limits.

The example doubles as the end-to-end check that the route really is framework-agnostic: it installs with no Next.js present, builds, and serves preflight, tenant-scoped reads, and origin rejection from a real server.
