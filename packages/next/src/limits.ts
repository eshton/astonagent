/**
 * Abuse and spend limits for a public chat endpoint.
 *
 * The widget is unauthenticated by design: an anonymous visitor on a client's
 * marketing site can send messages that cost real provider tokens. On a flat
 * monthly hosting fee, an abused endpoint eats the margin on the account, so
 * the ceilings below are per-tenant rather than global.
 */

export interface RateLimitHit {
  /** Requests counted in the current window, including this one. */
  count: number;
  /** Unix ms at which the window rolls over. */
  resetAt: number;
}

/**
 * Counter backing the request-rate limit. Deliberately tiny so a Cloudflare
 * deployment can back it with KV or a Durable Object, and a test can back it
 * with a Map, without pulling in a dependency.
 */
export interface RateLimitStore {
  /** Count one request against `key` and return the running total. */
  hit(key: string, windowSeconds: number): Promise<RateLimitHit>;
}

/**
 * In-process counter. Fine for a single long-lived server; useless across
 * isolates or instances, where each would keep its own count — supply a shared
 * store for anything multi-instance.
 */
export function memoryRateLimitStore(): RateLimitStore {
  const windows = new Map<string, { count: number; resetAt: number }>();
  return {
    async hit(key, windowSeconds) {
      const now = Date.now();
      const existing = windows.get(key);
      if (!existing || existing.resetAt <= now) {
        const fresh = { count: 1, resetAt: now + windowSeconds * 1000 };
        windows.set(key, fresh);
        return fresh;
      }
      existing.count += 1;
      return existing;
    },
  };
}

/** Which ceiling a request ran into. */
export type LimitKind = "requests" | "messages" | "tokens";

export interface LimitExceeded {
  kind: LimitKind;
  /** The configured ceiling that was crossed. */
  limit: number;
  /** Observed value that crossed it. */
  observed: number;
  /** Unix ms when a rate-limited caller may retry. Absent for other kinds. */
  resetAt?: number;
  siteId?: string;
}

export interface LimitOptions {
  /** Counter for the request-rate limit. Defaults to an in-process store. */
  store?: RateLimitStore;
  /** Max POSTs per tenant per window. Omit to disable. */
  requestsPerWindow?: number;
  /** Rate-limit window in seconds. Default 60. */
  windowSeconds?: number;
  /** Max user messages in a single conversation. Omit to disable. */
  messagesPerConversation?: number;
  /**
   * Max tokens a tenant may spend within `tokenBudgetWindowHours`. Requires a
   * store implementing `sumTokenUsage`; without one the limit cannot be
   * enforced and the route fails closed rather than allowing unlimited spend.
   */
  tokensPerWindow?: number;
  /** Token budget window in hours. Default 24. */
  tokenBudgetWindowHours?: number;
  /**
   * Key requests are counted against. Defaults to the resolved `siteId`, or
   * `"global"` in a single-tenant deployment. Override to count per visitor
   * (e.g. by `CF-Connecting-IP`) instead of per site.
   */
  key?: (ctx: { request: Request; siteId?: string }) => string;
  /**
   * How to answer a request that crossed a limit.
   *
   * - `"message"` (default): a normal 200 SSE stream carrying `text`, so the
   *   widget shows a polite reply instead of looking broken. Costs no provider
   *   tokens — the agent never runs.
   * - `"status"`: 429 with a JSON error, for callers that would rather handle
   *   it themselves.
   */
  mode?: "message" | "status";
  /**
   * Text streamed back in `"message"` mode. Receives the limit that tripped so
   * a spend cap and a burst can say different things. Defaults to a generic
   * "try again later, or email us" line — override it per site and language.
   */
  text?: (info: LimitExceeded) => string;
}

const DEFAULT_WINDOW_SECONDS = 60;
const DEFAULT_TOKEN_WINDOW_HOURS = 24;

export function defaultLimitText(info: LimitExceeded): string {
  if (info.kind === "messages") {
    return "This conversation has reached its length limit. Please start a new one, or send us an email and a person will pick it up.";
  }
  return "The assistant is temporarily unavailable. Please try again shortly, or send us an email and a person will get back to you.";
}

export function limitWindowSeconds(limits: LimitOptions): number {
  return limits.windowSeconds ?? DEFAULT_WINDOW_SECONDS;
}

export function tokenWindowStart(limits: LimitOptions, now: number): Date {
  const hours = limits.tokenBudgetWindowHours ?? DEFAULT_TOKEN_WINDOW_HOURS;
  return new Date(now - hours * 3600 * 1000);
}
