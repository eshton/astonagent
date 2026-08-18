import type { CorsOptions } from "./cors.js";
import type { SiteIdResolver } from "./route.js";

/**
 * Helpers for the common multi-tenant setup: one backend, a fixed set of
 * client sites, each identified by the origin its widget is served from.
 *
 * The origin is the right key because the browser sets it, not the page — a
 * script on another domain cannot forge it, so it identifies the tenant more
 * reliably than any value the client puts in the request body.
 */

/**
 * Build a `siteId` resolver from an origin → site id map.
 *
 * ```ts
 * const SITES = {
 *   "https://villanyozzunk.hu": "villanyozzunk",
 *   "https://kliens-b.hu": "kliens-b",
 * };
 *
 * createChatRoute({
 *   cors: { origins: Object.keys(SITES) },
 *   siteId: siteIdFromOrigin(SITES),
 *   provider: ({ body }) => providerForSite(body),
 * });
 * ```
 *
 * An unmapped or absent origin resolves to `undefined`, which the route
 * rejects with 403 rather than serving unscoped.
 */
export function siteIdFromOrigin(map: Record<string, string>): SiteIdResolver {
  return ({ request }) => {
    const origin = request.headers.get("Origin");
    return origin ? map[origin] : undefined;
  };
}

/**
 * Derive the CORS allowlist from the same origin → site id map, so the set of
 * origins that may call the route and the set that maps to a tenant cannot
 * drift apart.
 */
export function corsForSites(
  map: Record<string, string>,
  rest: Omit<CorsOptions, "origins"> = {},
): CorsOptions {
  return { ...rest, origins: Object.keys(map) };
}
