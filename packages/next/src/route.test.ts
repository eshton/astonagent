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

/** Minimal in-memory store so the route can run without @astonagent/db. */
function fakeStore(): ConversationStore & { conversations: Conversation[] } {
  const conversations: Conversation[] = [];
  const messages = new Map<string, AstonMessage[]>();
  let seq = 0;
  return {
    conversations,
    async createConversation(input) {
      const conv: Conversation = {
        id: input.id ?? `conv_${++seq}`,
        title: input.title ?? null,
        userId: input.userId ?? null,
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
    async listConversations() {
      return conversations;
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
