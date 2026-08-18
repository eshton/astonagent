import {
  composeSkills,
  newId,
  runAgent,
  type AgentHooks,
  type AstonMessage,
  type ConversationStore,
  type Provider,
  type ServerTool,
  type Skill,
  type StreamEvent,
  type ToolDef,
} from "@astonagent/core";
import {
  corsPreflightHeaders,
  corsResponseHeaders,
  isOriginAllowed,
  type CorsOptions,
} from "./cors.js";
import {
  defaultLimitText,
  limitWindowSeconds,
  memoryRateLimitStore,
  tokenWindowStart,
  type LimitExceeded,
  type LimitOptions,
  type RateLimitStore,
} from "./limits.js";
import { sseStream } from "./sse.js";

export interface ChatRouteAuthContext {
  request: Request;
  /**
   * The parsed POST body, so the hook can verify a token carried in it (e.g.
   * a Cloudflare Turnstile response). Undefined on GET, which has no body.
   */
  body?: ChatRoutePostBody;
}

export interface ProviderResolverContext {
  request: Request;
  body: ChatRoutePostBody;
}

export interface SiteIdResolverContext {
  request: Request;
  /** Parsed POST body. Undefined on GET, which has no body. */
  body?: ChatRoutePostBody;
}

/**
 * Identify which tenant a request belongs to. Derive it from something the
 * caller cannot choose — the `Origin` header, a hostname, a per-site token —
 * rather than from a field in the request body, which any caller can set to
 * another site's id.
 */
export type SiteIdResolver = (
  ctx: SiteIdResolverContext,
) => string | undefined | Promise<string | undefined>;

/** A fixed site id, or a resolver that derives one per request. */
export type SiteIdInput = string | SiteIdResolver;

/**
 * Either a fixed Provider, or a function that picks one per request (e.g. to
 * support model switching from the client). The resolver receives the parsed
 * request body, so the client can send a `model` field and the server can map
 * it to the right provider.
 */
export type ProviderInput =
  | Provider
  | ((ctx: ProviderResolverContext) => Provider | Promise<Provider>);

/**
 * Skills to enable for the request — a fixed list, or a resolver that picks
 * them from the request body (e.g. a client-sent `skills` array of names).
 */
export type SkillsInput = Skill[] | ((ctx: ProviderResolverContext) => Skill[] | Promise<Skill[]>);

export interface ChatRouteOptions {
  provider: ProviderInput;
  store: ConversationStore;
  system?: string | ((ctx: { conversationId: string }) => Promise<string> | string);
  tools?: ToolDef[];
  /** Provider-native tools (e.g. web search) to enable for every request. */
  serverTools?: ServerTool[];
  /** Skills to compose into the system prompt and tool set. */
  skills?: SkillsInput;
  hooks?: AgentHooks;
  maxSteps?: number;
  /**
   * Optional auth hook. Return `null` to reject with 401, or a context object
   * (currently just `{ userId }`) to allow. If omitted, all requests pass.
   *
   * On POST this runs after the body is parsed, so `ctx.body` is available for
   * verifying a token sent in the request body.
   */
  auth?: (
    ctx: ChatRouteAuthContext,
  ) => Promise<{ userId: string } | null> | { userId: string } | null;
  /**
   * Cross-origin access. Omit to send no CORS headers at all (same-origin
   * deployments). Required when client sites call a central backend from a
   * different origin.
   */
  cors?: CorsOptions;
  /**
   * Tenant identity, for one backend serving many client sites. Omit for a
   * single-tenant deployment: conversations are stored with a null `siteId`
   * and nothing is filtered, exactly as before.
   *
   * When set, the resolved value is authoritative — a `siteId` in the request
   * body is ignored, so a caller cannot claim another site. Conversations are
   * created against it, and reads of a conversation belonging to a different
   * site return 404. A resolver returning `undefined` rejects the request:
   * a multi-tenant deployment that cannot identify the tenant must not serve.
   */
  siteId?: SiteIdInput;
  /**
   * Abuse and spend ceilings for a public endpoint. Omit for no limits, which
   * is only appropriate behind auth.
   */
  limits?: LimitOptions;
  /** Default model parameters. */
  temperature?: number;
  maxTokens?: number;
}

export interface ChatRoutePostBody {
  conversationId?: string;
  message: { content: AstonMessage["content"] };
  /** Optional: override the system prompt for this conversation on first message. */
  system?: string;
  /** Optional: title for a freshly created conversation. */
  title?: string;
  /** Arbitrary extra fields forwarded by the client `body` option (e.g. `model`). */
  [key: string]: unknown;
}

export interface ChatRoute {
  POST: (req: Request) => Promise<Response>;
  GET: (req: Request) => Promise<Response>;
  /** CORS preflight. Returns 204 with no CORS headers when `cors` is unset. */
  OPTIONS: (req: Request) => Promise<Response>;
}

const JSON_HEADERS = { "Content-Type": "application/json" };
const SSE_HEADERS = {
  "Content-Type": "text/event-stream",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

/**
 * Build a Next.js route handler (POST + GET) for an astonagent chat endpoint.
 *
 * POST body shape: { conversationId?, message: { content }, system?, title? }
 * GET ?conversationId=... → { messages: AstonMessage[] }
 * GET (no params) → { conversations: Conversation[] }
 * OPTIONS → CORS preflight (204), when `cors` is configured.
 */
export function createChatRoute(opts: ChatRouteOptions): ChatRoute {
  /**
   * Enforce the origin allowlist and compute the CORS headers every response
   * to this request must carry. Rejects outright rather than quietly serving
   * an unlisted origin without headers.
   */
  const gateOrigin = async (
    req: Request,
  ): Promise<{ rejected: Response } | { headers: Record<string, string> }> => {
    if (!opts.cors) return { headers: {} };
    const origin = req.headers.get("Origin");
    // No Origin means a same-origin or non-browser caller; nothing to echo,
    // but the response still varies by origin for cache correctness.
    if (!origin) return { headers: { Vary: "Origin" } };
    if (!(await isOriginAllowed(origin, opts.cors, req))) {
      return {
        rejected: new Response(JSON.stringify({ error: "Origin not allowed" }), {
          status: 403,
          headers: { ...JSON_HEADERS, Vary: "Origin" },
        }),
      };
    }
    return { headers: corsResponseHeaders(origin, opts.cors) };
  };

  /**
   * Resolve the tenant for this request. `undefined` siteId means the route is
   * single-tenant; a configured resolver that yields nothing is a rejection,
   * never a fallthrough to unscoped access.
   */
  const resolveSiteId = async (
    ctx: SiteIdResolverContext,
    cors: Record<string, string>,
  ): Promise<{ rejected: Response } | { siteId: string | undefined }> => {
    if (opts.siteId === undefined) return { siteId: undefined };
    const siteId = typeof opts.siteId === "function" ? await opts.siteId(ctx) : opts.siteId;
    if (!siteId) {
      return {
        rejected: new Response(JSON.stringify({ error: "Unknown site" }), {
          status: 403,
          headers: { ...JSON_HEADERS, ...cors },
        }),
      };
    }
    return { siteId };
  };

  // One shared counter per route, so the default in-process store isn't
  // rebuilt (and reset) on every request.
  const rateStore: RateLimitStore = opts.limits?.store ?? memoryRateLimitStore();

  /**
   * Answer a request that crossed a ceiling. The default is a normal SSE
   * stream carrying a plain-language reply: the widget sits on a client's
   * marketing page, where a raw error reads as broken software. The agent
   * never runs, so this costs no provider tokens either way.
   */
  const limitResponse = (info: LimitExceeded, cors: Record<string, string>): Response => {
    const limits = opts.limits ?? {};
    const headers: Record<string, string> = { ...cors, "X-Aston-Limit-Exceeded": info.kind };
    if (info.resetAt) {
      headers["Retry-After"] = String(Math.max(1, Math.ceil((info.resetAt - Date.now()) / 1000)));
    }

    if (limits.mode === "status") {
      return new Response(JSON.stringify({ error: "Limit exceeded", limit: info.kind }), {
        status: 429,
        headers: { ...JSON_HEADERS, ...headers },
      });
    }

    const text = (limits.text ?? defaultLimitText)(info);
    async function* fallback(): AsyncIterable<StreamEvent> {
      yield { type: "message-start", messageId: newId("msg") };
      yield { type: "text-delta", delta: text };
      yield {
        type: "message-stop",
        stopReason: "end_turn",
        usage: { promptTokens: 0, completionTokens: 0 },
      };
    }
    return new Response(sseStream(fallback()), { headers: { ...SSE_HEADERS, ...headers } });
  };

  /**
   * Ceilings that can be judged before any conversation exists: request rate
   * and the tenant's token budget. Checked early so a blocked request never
   * reaches the provider.
   */
  const checkPreflightLimits = async (
    req: Request,
    siteId: string | undefined,
  ): Promise<LimitExceeded | null> => {
    const limits = opts.limits;
    if (!limits) return null;

    if (limits.requestsPerWindow !== undefined) {
      const key = limits.key ? limits.key({ request: req, siteId }) : (siteId ?? "global");
      const window = limitWindowSeconds(limits);
      const { count, resetAt } = await rateStore.hit(`req:${key}`, window);
      if (count > limits.requestsPerWindow) {
        return {
          kind: "requests",
          limit: limits.requestsPerWindow,
          observed: count,
          resetAt,
          siteId,
        };
      }
    }

    if (limits.tokensPerWindow !== undefined) {
      // Fail closed: a store that cannot report spend must not be treated as
      // a store reporting zero spend.
      if (!opts.store.sumTokenUsage) {
        return { kind: "tokens", limit: limits.tokensPerWindow, observed: Infinity, siteId };
      }
      const { totalTokens } = await opts.store.sumTokenUsage({
        siteId,
        since: tokenWindowStart(limits, Date.now()),
      });
      if (totalTokens >= limits.tokensPerWindow) {
        return { kind: "tokens", limit: limits.tokensPerWindow, observed: totalTokens, siteId };
      }
    }

    return null;
  };

  const POST = async (req: Request): Promise<Response> => {
    const gate = await gateOrigin(req);
    if ("rejected" in gate) return gate.rejected;
    const cors = gate.headers;

    // The body is parsed before auth so the hook can verify a token carried
    // in it (Turnstile), which is impossible once the stream is consumed.
    let body: ChatRoutePostBody;
    try {
      body = (await req.json()) as ChatRoutePostBody;
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON" }), {
        status: 400,
        headers: { ...JSON_HEADERS, ...cors },
      });
    }

    let authCtx: { userId: string } | null = null;
    if (opts.auth) {
      authCtx = await opts.auth({ request: req, body });
      if (!authCtx) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { ...JSON_HEADERS, ...cors },
        });
      }
    }

    const site = await resolveSiteId({ request: req, body }, cors);
    if ("rejected" in site) return site.rejected;
    const siteId = site.siteId;

    if (!body?.message?.content || !Array.isArray(body.message.content)) {
      return new Response(JSON.stringify({ error: "message.content is required" }), {
        status: 400,
        headers: { ...JSON_HEADERS, ...cors },
      });
    }

    // Before the provider, so a throttled request costs nothing to serve.
    const preflight = await checkPreflightLimits(req, siteId);
    if (preflight) return limitResponse(preflight, cors);

    let provider: Provider;
    try {
      provider =
        typeof opts.provider === "function"
          ? await opts.provider({ request: req, body })
          : opts.provider;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to resolve provider";
      return new Response(JSON.stringify({ error: message }), {
        status: 400,
        headers: { ...JSON_HEADERS, ...cors },
      });
    }

    let resolvedSkills: Skill[] = [];
    try {
      resolvedSkills =
        typeof opts.skills === "function"
          ? await opts.skills({ request: req, body })
          : (opts.skills ?? []);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to resolve skills";
      return new Response(JSON.stringify({ error: message }), {
        status: 400,
        headers: { ...JSON_HEADERS, ...cors },
      });
    }

    // Resolve conversation: either existing or create one.
    let conversationId = body.conversationId;
    if (!conversationId) {
      const conv = await opts.store.createConversation({
        userId: authCtx?.userId,
        siteId,
        title: body.title,
        system: body.system,
      });
      conversationId = conv.id;
    } else {
      const existing = await opts.store.getConversation(conversationId);
      if (!existing) {
        // Auto-create with this id (idempotent)
        await opts.store.createConversation({
          id: conversationId,
          userId: authCtx?.userId,
          siteId,
          title: body.title,
          system: body.system,
        });
      } else if (siteId !== undefined && existing.siteId !== siteId) {
        // Another tenant's conversation. 404 rather than 403: a distinct status
        // would confirm the id exists, which is itself a cross-site leak.
        return new Response(JSON.stringify({ error: "Not found" }), {
          status: 404,
          headers: { ...JSON_HEADERS, ...cors },
        });
      }
    }

    // Judged after the conversation is resolved (and site-checked, so the
    // count can't be probed across tenants) but before anything is written.
    const messageCap = opts.limits?.messagesPerConversation;
    if (messageCap !== undefined) {
      const existingCount = (await opts.store.listMessages(conversationId)).filter(
        (m) => m.role === "user",
      ).length;
      if (existingCount >= messageCap) {
        return limitResponse(
          { kind: "messages", limit: messageCap, observed: existingCount, siteId },
          cors,
        );
      }
    }

    const conv = await opts.store.getConversation(conversationId);
    const baseSystem =
      conv?.systemPrompt ??
      (typeof opts.system === "function" ? await opts.system({ conversationId }) : opts.system);

    // Fold any enabled skills into the system prompt, tools, and server tools.
    const composed = composeSkills({
      system: baseSystem ?? undefined,
      tools: opts.tools,
      serverTools: opts.serverTools,
      skills: resolvedSkills,
    });

    const userMessage: AstonMessage & { conversationId: string } = {
      id: newId("msg"),
      conversationId,
      role: "user",
      content: body.message.content,
      createdAt: new Date(),
    };
    await opts.store.saveMessage(userMessage);

    const history = await opts.store.listMessages(conversationId);
    const run = await opts.store.startRun({ conversationId });

    // Compose user hooks with persistence side effects
    const persistHooks: AgentHooks = {
      ...opts.hooks,
      onMessageComplete: async (msg, ctx) => {
        await opts.store.saveMessage({ ...msg, conversationId });
        await opts.hooks?.onMessageComplete?.(msg, ctx);
      },
    };

    const cid = conversationId;
    const finalUsage = { promptTokens: 0, completionTokens: 0, cachedTokens: 0 };
    let errored: Error | null = null;

    async function* withFinish(): AsyncIterable<StreamEvent> {
      try {
        // Send the conversation id as the very first frame so clients can grab it
        // when they created a new conversation server-side. This is a small
        // out-of-band annotation that the loop never emits itself.
        yield { type: "message-start", messageId: `conv:${cid}` } as StreamEvent;

        for await (const ev of runAgent({
          conversationId: cid,
          provider,
          messages: history,
          system: composed.system,
          tools: composed.tools,
          serverTools: composed.serverTools,
          hooks: persistHooks,
          maxSteps: opts.maxSteps,
          temperature: opts.temperature,
          maxTokens: opts.maxTokens,
          abortSignal: req.signal,
        })) {
          if (ev.type === "message-stop") {
            finalUsage.promptTokens += ev.usage.promptTokens;
            finalUsage.completionTokens += ev.usage.completionTokens;
            finalUsage.cachedTokens = (finalUsage.cachedTokens ?? 0) + (ev.usage.cachedTokens ?? 0);
          } else if (ev.type === "error") {
            errored = new Error(ev.error.message);
          }
          yield ev;
        }
      } finally {
        await opts.store.finishRun(run.id, {
          status: errored ? "error" : "complete",
          promptTokens: finalUsage.promptTokens,
          completionTokens: finalUsage.completionTokens,
          cachedTokens: finalUsage.cachedTokens,
          error: errored?.message ?? null,
        });
      }
    }

    return new Response(sseStream(withFinish()), {
      headers: { ...SSE_HEADERS, ...cors, "X-Aston-Conversation-Id": cid },
    });
  };

  const GET = async (req: Request): Promise<Response> => {
    const gate = await gateOrigin(req);
    if ("rejected" in gate) return gate.rejected;
    const cors = gate.headers;

    if (opts.auth) {
      const ok = await opts.auth({ request: req });
      if (!ok) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { ...JSON_HEADERS, ...cors },
        });
      }
    }
    const site = await resolveSiteId({ request: req }, cors);
    if ("rejected" in site) return site.rejected;
    const siteId = site.siteId;

    const url = new URL(req.url);
    const conversationId = url.searchParams.get("conversationId");
    if (conversationId) {
      const conv = await opts.store.getConversation(conversationId);
      // A conversation owned by another site is reported as missing, so the
      // response cannot be used to probe for ids across tenants.
      if (!conv || (siteId !== undefined && conv.siteId !== siteId)) {
        return new Response(JSON.stringify({ error: "Not found" }), {
          status: 404,
          headers: { ...JSON_HEADERS, ...cors },
        });
      }
      const messages = await opts.store.listMessages(conversationId);
      return Response.json({ conversation: conv, messages }, { headers: cors });
    }
    const userId = url.searchParams.get("userId") ?? undefined;
    const limit = Number(url.searchParams.get("limit") ?? "50");
    const conversations = await opts.store.listConversations({ userId, siteId, limit });
    return Response.json({ conversations }, { headers: cors });
  };

  const OPTIONS = async (req: Request): Promise<Response> => {
    if (!opts.cors) return new Response(null, { status: 204 });
    const origin = req.headers.get("Origin");
    if (!origin) return new Response(null, { status: 204, headers: { Vary: "Origin" } });
    if (!(await isOriginAllowed(origin, opts.cors, req))) {
      return new Response(null, { status: 403, headers: { Vary: "Origin" } });
    }
    return new Response(null, { status: 204, headers: corsPreflightHeaders(origin, opts.cors) });
  };

  return { POST, GET, OPTIONS };
}
