/**
 * CORS support for the chat route.
 *
 * The widget deployment model is one central backend serving many client
 * sites, so every browser call is cross-origin. Origins are allowlisted
 * explicitly — the matched origin is echoed back rather than `*`, because
 * per-site tokens and credentials are in play.
 */

export interface CorsOriginResolverContext {
  request: Request;
}

/**
 * Decide whether a single origin may call the route. Use this when the
 * allowlist lives in a database keyed by site, rather than in config.
 */
export type CorsOriginResolver = (
  origin: string,
  ctx: CorsOriginResolverContext,
) => boolean | Promise<boolean>;

export interface CorsOptions {
  /**
   * Allowed origins: an exact-match list, a resolver, or `"*"` to allow any.
   * `"*"` is intended for local development — it cannot be combined with
   * `credentials`, since browsers reject that pairing.
   */
  origins: string[] | "*" | CorsOriginResolver;
  /** Send `Access-Control-Allow-Credentials: true`. Incompatible with `"*"`. */
  credentials?: boolean;
  /** Request headers the browser may send. Default: `Content-Type`. */
  allowHeaders?: string[];
  /**
   * Response headers scripts may read. `X-Aston-Conversation-Id` is always
   * included — clients need it to pick up a server-created conversation.
   */
  exposeHeaders?: string[];
  /** Preflight cache lifetime in seconds. Default: 86400 (24h). */
  maxAge?: number;
}

const DEFAULT_ALLOW_HEADERS = ["Content-Type"];
const CONVERSATION_ID_HEADER = "X-Aston-Conversation-Id";
const DEFAULT_MAX_AGE = 86400;

export function isWildcard(cors: CorsOptions): boolean {
  return cors.origins === "*";
}

/** Resolve whether `origin` is allowed under `cors`. */
export async function isOriginAllowed(
  origin: string,
  cors: CorsOptions,
  request: Request,
): Promise<boolean> {
  const { origins } = cors;
  if (origins === "*") return true;
  if (typeof origins === "function") return await origins(origin, { request });
  return origins.includes(origin);
}

/**
 * Headers attached to an actual (non-preflight) response for an allowed
 * origin. `Vary: Origin` is set unconditionally by the caller so that a
 * shared cache never serves one site's response to another.
 */
export function corsResponseHeaders(origin: string, cors: CorsOptions): Record<string, string> {
  const exposed = [CONVERSATION_ID_HEADER, ...(cors.exposeHeaders ?? [])];
  const headers: Record<string, string> = {
    "Access-Control-Allow-Origin": isWildcard(cors) ? "*" : origin,
    "Access-Control-Expose-Headers": dedupe(exposed).join(", "),
    Vary: "Origin",
  };
  if (cors.credentials && !isWildcard(cors)) {
    headers["Access-Control-Allow-Credentials"] = "true";
  }
  return headers;
}

/** Headers for a successful preflight response. */
export function corsPreflightHeaders(origin: string, cors: CorsOptions): Record<string, string> {
  return {
    ...corsResponseHeaders(origin, cors),
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": dedupe(cors.allowHeaders ?? DEFAULT_ALLOW_HEADERS).join(", "),
    "Access-Control-Max-Age": String(cors.maxAge ?? DEFAULT_MAX_AGE),
  };
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)];
}
