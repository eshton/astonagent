import { describe, expect, it } from "vitest";
import type {
  AstonMessage,
  Conversation,
  ConversationStore,
  Provider,
  Run,
  StreamEvent,
} from "@astonagent/core";
import { createChatRoute, type ChatRoutePostBody } from "./route.js";
import { corsForSites, siteIdFromOrigin } from "./site.js";

/** Minimal in-memory store so the route can run without @astonagent/db. */
function fakeStore(): ConversationStore & { conversations: Conversation[]; tokensUsed: number } {
  const conversations: Conversation[] = [];
  const messages = new Map<string, AstonMessage[]>();
  let seq = 0;
  return {
    conversations,
    tokensUsed: 0,
    async sumTokenUsage() {
      const used = (this as { tokensUsed: number }).tokensUsed;
      return { promptTokens: used, completionTokens: 0, totalTokens: used };
    },
    async createConversation(input) {
      const conv: Conversation = {
        id: input.id ?? `conv_${++seq}`,
        title: input.title ?? null,
        userId: input.userId ?? null,
        siteId: input.siteId ?? null,
        systemPrompt: input.system ?? null,
        metadata: input.metadata ?? null,
        createdAt: new Date(0),
        updatedAt: new Date(0),
      };
      conversations.push(conv);
      return conv;
    },
    async getConversation(id) {
      return conversations.find((c) => c.id === id) ?? null;
    },
    async listConversations(opts) {
      return conversations.filter((c) => !opts.siteId || c.siteId === opts.siteId);
    },
    async saveMessage(msg) {
      const list = messages.get(msg.conversationId) ?? [];
      list.push(msg);
      messages.set(msg.conversationId, list);
    },
    async listMessages(conversationId) {
      return messages.get(conversationId) ?? [];
    },
    async startRun({ conversationId }): Promise<Run> {
      return {
        id: `run_${++seq}`,
        conversationId,
        status: "streaming",
        promptTokens: null,
        completionTokens: null,
        cachedTokens: null,
        error: null,
        createdAt: new Date(0),
      };
    },
    async finishRun() {},
  };
}

const fakeProvider: Provider = {
  id: "fake",
  modelId: "fake-1",
  async *stream(): AsyncIterable<StreamEvent> {
    yield { type: "text-delta", delta: "hi" };
    yield {
      type: "message-stop",
      stopReason: "end_turn",
      usage: { promptTokens: 1, completionTokens: 1 },
    };
  },
};

function postRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("https://api.example.com/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

const validBody = { message: { content: [{ type: "text", text: "hello" }] } };

describe("createChatRoute — auth hook", () => {
  it("passes the parsed body to the auth hook so body-borne tokens can be verified", async () => {
    let seen: ChatRoutePostBody | undefined;
    const route = createChatRoute({
      provider: fakeProvider,
      store: fakeStore(),
      auth: ({ body }) => {
        seen = body;
        // Stand-in for a Turnstile site-verify call.
        return body?.turnstileToken === "good" ? { userId: "u1" } : null;
      },
    });

    const res = await route.POST(postRequest({ ...validBody, turnstileToken: "good" }));

    expect(res.status).toBe(200);
    expect(seen?.turnstileToken).toBe("good");
  });

  it("rejects with 401 and creates no conversation when the body token is bad", async () => {
    const store = fakeStore();
    const route = createChatRoute({
      provider: fakeProvider,
      store,
      auth: ({ body }) => (body?.turnstileToken === "good" ? { userId: "u1" } : null),
    });

    const res = await route.POST(postRequest({ ...validBody, turnstileToken: "bad" }));

    expect(res.status).toBe(401);
    expect(store.conversations).toHaveLength(0);
  });

  it("still returns 400 for malformed JSON, without calling auth", async () => {
    let called = false;
    const route = createChatRoute({
      provider: fakeProvider,
      store: fakeStore(),
      auth: () => {
        called = true;
        return { userId: "u1" };
      },
    });

    const req = new Request("https://api.example.com/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    });
    const res = await route.POST(req);

    expect(res.status).toBe(400);
    expect(called).toBe(false);
  });
});

describe("createChatRoute — CORS", () => {
  const allowed = "https://villanyozzunk.hu";
  const corsOpts = { origins: [allowed] };

  it("sends no CORS headers when cors is not configured", async () => {
    const route = createChatRoute({ provider: fakeProvider, store: fakeStore() });
    const res = await route.POST(postRequest(validBody, { Origin: allowed }));

    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("echoes the matched origin on the SSE response and exposes the conversation id header", async () => {
    const route = createChatRoute({
      provider: fakeProvider,
      store: fakeStore(),
      cors: corsOpts,
    });
    const res = await route.POST(postRequest(validBody, { Origin: allowed }));

    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(allowed);
    expect(res.headers.get("Vary")).toBe("Origin");
    expect(res.headers.get("Access-Control-Expose-Headers")).toContain("X-Aston-Conversation-Id");
  });

  it("rejects an unlisted origin with 403 instead of serving it", async () => {
    const store = fakeStore();
    const route = createChatRoute({ provider: fakeProvider, store, cors: corsOpts });
    const res = await route.POST(postRequest(validBody, { Origin: "https://evil.example" }));

    expect(res.status).toBe(403);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(store.conversations).toHaveLength(0);
  });

  it("allows a same-origin request that sends no Origin header", async () => {
    const route = createChatRoute({ provider: fakeProvider, store: fakeStore(), cors: corsOpts });
    const res = await route.POST(postRequest(validBody));

    expect(res.status).toBe(200);
    expect(res.headers.get("Vary")).toBe("Origin");
  });

  it("supports a resolver allowlist for per-site lookups", async () => {
    const route = createChatRoute({
      provider: fakeProvider,
      store: fakeStore(),
      cors: { origins: (origin) => origin.endsWith(".webfeszek.hu") },
    });

    const ok = await route.POST(postRequest(validBody, { Origin: "https://a.webfeszek.hu" }));
    const no = await route.POST(postRequest(validBody, { Origin: "https://a.other.hu" }));

    expect(ok.status).toBe(200);
    expect(no.status).toBe(403);
  });

  it("answers preflight with 204, allowed methods, and a max-age", async () => {
    const route = createChatRoute({ provider: fakeProvider, store: fakeStore(), cors: corsOpts });
    const req = new Request("https://api.example.com/api/chat", {
      method: "OPTIONS",
      headers: { Origin: allowed },
    });
    const res = await route.OPTIONS(req);

    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(allowed);
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("Content-Type");
    expect(res.headers.get("Access-Control-Max-Age")).toBe("86400");
  });

  it("refuses preflight from an unlisted origin", async () => {
    const route = createChatRoute({ provider: fakeProvider, store: fakeStore(), cors: corsOpts });
    const req = new Request("https://api.example.com/api/chat", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });

    expect((await route.OPTIONS(req)).status).toBe(403);
  });

  it("applies the allowlist to GET as well", async () => {
    const route = createChatRoute({ provider: fakeProvider, store: fakeStore(), cors: corsOpts });
    const url = "https://api.example.com/api/chat";

    const ok = await route.GET(new Request(url, { headers: { Origin: allowed } }));
    const no = await route.GET(new Request(url, { headers: { Origin: "https://evil.example" } }));

    expect(ok.status).toBe(200);
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe(allowed);
    expect(no.status).toBe(403);
  });

  it("omits credentials headers under a wildcard origin", async () => {
    const route = createChatRoute({
      provider: fakeProvider,
      store: fakeStore(),
      cors: { origins: "*", credentials: true },
    });
    const res = await route.POST(postRequest(validBody, { Origin: allowed }));

    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Credentials")).toBeNull();
  });
});

describe("createChatRoute — siteId multi-tenancy", () => {
  const SITES = {
    "https://site-a.example": "site-a",
    "https://site-b.example": "site-b",
  };

  function multiTenantRoute(store = fakeStore()) {
    return {
      store,
      route: createChatRoute({
        provider: fakeProvider,
        store,
        cors: corsForSites(SITES),
        siteId: siteIdFromOrigin(SITES),
      }),
    };
  }

  it("stamps new conversations with the resolved site", async () => {
    const { store, route } = multiTenantRoute();
    await route.POST(postRequest(validBody, { Origin: "https://site-a.example" }));

    expect(store.conversations).toHaveLength(1);
    expect(store.conversations[0]?.siteId).toBe("site-a");
  });

  it("ignores a siteId in the request body — the resolver is authoritative", async () => {
    const { store, route } = multiTenantRoute();
    await route.POST(
      postRequest({ ...validBody, siteId: "site-b" }, { Origin: "https://site-a.example" }),
    );

    expect(store.conversations[0]?.siteId).toBe("site-a");
  });

  it("returns 404 when one site posts to another site's conversation", async () => {
    const { store, route } = multiTenantRoute();
    await route.POST(postRequest(validBody, { Origin: "https://site-a.example" }));
    const victimId = store.conversations[0]!.id;

    const res = await route.POST(
      postRequest({ ...validBody, conversationId: victimId }, { Origin: "https://site-b.example" }),
    );

    // 404 not 403 — a distinct status would confirm the id exists.
    expect(res.status).toBe(404);
  });

  it("returns 404 when one site reads another site's conversation over GET", async () => {
    const { store, route } = multiTenantRoute();
    await route.POST(postRequest(validBody, { Origin: "https://site-a.example" }));
    const victimId = store.conversations[0]!.id;
    const url = `https://api.example.com/api/chat?conversationId=${victimId}`;

    const owner = await route.GET(
      new Request(url, { headers: { Origin: "https://site-a.example" } }),
    );
    const other = await route.GET(
      new Request(url, { headers: { Origin: "https://site-b.example" } }),
    );

    expect(owner.status).toBe(200);
    expect(other.status).toBe(404);
  });

  it("scopes the conversation listing to the requesting site", async () => {
    const { route } = multiTenantRoute();
    await route.POST(postRequest(validBody, { Origin: "https://site-a.example" }));
    await route.POST(postRequest(validBody, { Origin: "https://site-b.example" }));

    const res = await route.GET(
      new Request("https://api.example.com/api/chat", {
        headers: { Origin: "https://site-a.example" },
      }),
    );
    const listed = (await res.json()) as { conversations: { siteId: string | null }[] };

    expect(listed.conversations).toHaveLength(1);
    expect(listed.conversations[0]?.siteId).toBe("site-a");
  });

  it("rejects with 403 when the tenant cannot be identified", async () => {
    const store = fakeStore();
    const route = createChatRoute({
      provider: fakeProvider,
      store,
      // No cors gate, so an unmapped origin reaches the siteId resolver.
      siteId: siteIdFromOrigin(SITES),
    });

    const res = await route.POST(postRequest(validBody, { Origin: "https://unmapped.example" }));

    expect(res.status).toBe(403);
    expect(store.conversations).toHaveLength(0);
  });

  it("stays unscoped and backwards compatible when siteId is not configured", async () => {
    const store = fakeStore();
    const route = createChatRoute({ provider: fakeProvider, store });
    await route.POST(postRequest(validBody));

    expect(store.conversations[0]?.siteId).toBeNull();

    const res = await route.GET(new Request("https://api.example.com/api/chat"));
    const listed = (await res.json()) as { conversations: unknown[] };
    expect(listed.conversations).toHaveLength(1);
  });

  it("accepts a fixed site id for a single-site deployment", async () => {
    const store = fakeStore();
    const route = createChatRoute({ provider: fakeProvider, store, siteId: "only-site" });
    await route.POST(postRequest(validBody));

    expect(store.conversations[0]?.siteId).toBe("only-site");
  });
});

describe("createChatRoute — limits", () => {
  /** Reads the streamed text out of a fallback SSE response. */
  async function streamText(res: Response): Promise<string> {
    return (await res.text())
      .split("\n")
      .filter((l) => l.startsWith("data: "))
      .map((l) => JSON.parse(l.slice(6)) as StreamEvent)
      .filter((e): e is Extract<StreamEvent, { type: "text-delta" }> => e.type === "text-delta")
      .map((e) => e.delta)
      .join("");
  }

  it("allows requests up to the rate limit and degrades after it", async () => {
    const route = createChatRoute({
      provider: fakeProvider,
      store: fakeStore(),
      limits: { requestsPerWindow: 2 },
    });

    expect((await route.POST(postRequest(validBody))).status).toBe(200);
    expect((await route.POST(postRequest(validBody))).status).toBe(200);

    const third = await route.POST(postRequest(validBody));
    // Still 200: the widget shows a polite reply rather than looking broken.
    expect(third.status).toBe(200);
    expect(third.headers.get("X-Aston-Limit-Exceeded")).toBe("requests");
    expect(await streamText(third)).toMatch(/try again/i);
  });

  it("returns 429 with Retry-After in status mode", async () => {
    const route = createChatRoute({
      provider: fakeProvider,
      store: fakeStore(),
      limits: { requestsPerWindow: 1, mode: "status" },
    });

    await route.POST(postRequest(validBody));
    const blocked = await route.POST(postRequest(validBody));

    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("counts the rate limit per site, so one tenant cannot exhaust another", async () => {
    const SITES = { "https://a.example": "a", "https://b.example": "b" };
    const route = createChatRoute({
      provider: fakeProvider,
      store: fakeStore(),
      siteId: siteIdFromOrigin(SITES),
      limits: { requestsPerWindow: 1 },
    });

    await route.POST(postRequest(validBody, { Origin: "https://a.example" }));
    const aBlocked = await route.POST(postRequest(validBody, { Origin: "https://a.example" }));
    const bStillOk = await route.POST(postRequest(validBody, { Origin: "https://b.example" }));

    expect(aBlocked.headers.get("X-Aston-Limit-Exceeded")).toBe("requests");
    expect(bStillOk.headers.get("X-Aston-Limit-Exceeded")).toBeNull();
  });

  it("caps the number of user messages in one conversation", async () => {
    const store = fakeStore();
    const route = createChatRoute({
      provider: fakeProvider,
      store,
      limits: { messagesPerConversation: 2 },
    });

    const first = await route.POST(postRequest(validBody));
    await first.text();
    const conversationId = store.conversations[0]!.id;
    const send = () => route.POST(postRequest({ ...validBody, conversationId }));

    const second = await send();
    await second.text();
    const third = await send();

    expect(second.headers.get("X-Aston-Limit-Exceeded")).toBeNull();
    expect(third.headers.get("X-Aston-Limit-Exceeded")).toBe("messages");
    expect(await streamText(third)).toMatch(/new one|email/i);
  });

  it("blocks once the tenant's token budget is spent", async () => {
    const store = fakeStore();
    const route = createChatRoute({
      provider: fakeProvider,
      store,
      // The fake store reports 1000 tokens already spent this window.
      limits: { tokensPerWindow: 1000 },
    });
    store.tokensUsed = 1000;

    const res = await route.POST(postRequest(validBody));

    expect(res.headers.get("X-Aston-Limit-Exceeded")).toBe("tokens");
    expect(store.conversations).toHaveLength(0);
  });

  it("still serves while the tenant is under budget", async () => {
    const store = fakeStore();
    const route = createChatRoute({
      provider: fakeProvider,
      store,
      limits: { tokensPerWindow: 1000 },
    });
    store.tokensUsed = 999;

    const res = await route.POST(postRequest(validBody));

    expect(res.headers.get("X-Aston-Limit-Exceeded")).toBeNull();
  });

  it("fails closed when a token budget is set but the store cannot report usage", async () => {
    const store = fakeStore();
    delete (store as { sumTokenUsage?: unknown }).sumTokenUsage;
    const route = createChatRoute({
      provider: fakeProvider,
      store,
      limits: { tokensPerWindow: 1000 },
    });

    const res = await route.POST(postRequest(validBody));

    // Unknown spend is treated as over budget, never as zero.
    expect(res.headers.get("X-Aston-Limit-Exceeded")).toBe("tokens");
  });

  it("supports a custom key so limits can count per visitor instead of per site", async () => {
    const route = createChatRoute({
      provider: fakeProvider,
      store: fakeStore(),
      limits: {
        requestsPerWindow: 1,
        key: ({ request }) => request.headers.get("CF-Connecting-IP") ?? "unknown",
      },
    });

    await route.POST(postRequest(validBody, { "CF-Connecting-IP": "1.1.1.1" }));
    const sameIp = await route.POST(postRequest(validBody, { "CF-Connecting-IP": "1.1.1.1" }));
    const otherIp = await route.POST(postRequest(validBody, { "CF-Connecting-IP": "2.2.2.2" }));

    expect(sameIp.headers.get("X-Aston-Limit-Exceeded")).toBe("requests");
    expect(otherIp.headers.get("X-Aston-Limit-Exceeded")).toBeNull();
  });

  it("applies no ceilings when limits are not configured", async () => {
    const route = createChatRoute({ provider: fakeProvider, store: fakeStore() });
    for (let i = 0; i < 5; i++) {
      const res = await route.POST(postRequest(validBody));
      expect(res.headers.get("X-Aston-Limit-Exceeded")).toBeNull();
    }
  });
});
