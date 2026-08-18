import { drizzle } from "drizzle-orm/better-sqlite3";
import Database from "better-sqlite3";
import { describe, expect, it, beforeEach } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzleStore } from "./drizzle-store.js";
import { memoryStore } from "./memory-store.js";
import { astonSchema } from "./schema/sqlite.js";
import type { ConversationStore } from "@astonagent/core";

const __dirname = dirname(fileURLToPath(import.meta.url));
// Apply every migration in order, so the test schema matches what `aston-db
// migrate` actually produces rather than just the initial snapshot.
const migrationsDir = join(__dirname, "..", "migrations", "sqlite");
const initSql = readdirSync(migrationsDir)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => readFileSync(join(migrationsDir, f), "utf8"))
  .join("\n");

function makeSqliteStore(): ConversationStore {
  const sqlite = new Database(":memory:");
  sqlite.exec(initSql);
  const db = drizzle(sqlite, { schema: astonSchema });
  return drizzleStore(db);
}

const cases: [string, () => ConversationStore][] = [
  ["memoryStore", () => memoryStore()],
  ["drizzleStore(sqlite)", () => makeSqliteStore()],
];

for (const [name, factory] of cases) {
  describe(name, () => {
    let store: ConversationStore;
    beforeEach(() => {
      store = factory();
    });

    it("creates a conversation and retrieves it", async () => {
      const conv = await store.createConversation({
        title: "Hello",
        userId: "u1",
        system: "be brief",
      });
      const fetched = await store.getConversation(conv.id);
      expect(fetched?.title).toBe("Hello");
      expect(fetched?.userId).toBe("u1");
      expect(fetched?.systemPrompt).toBe("be brief");
    });

    it("appends and lists messages in order", async () => {
      const conv = await store.createConversation({});
      await store.saveMessage({
        id: "m1",
        conversationId: conv.id,
        role: "user",
        content: [{ type: "text", text: "hi" }],
        createdAt: new Date(2026, 0, 1),
      });
      await store.saveMessage({
        id: "m2",
        conversationId: conv.id,
        role: "assistant",
        content: [{ type: "text", text: "hello" }],
        createdAt: new Date(2026, 0, 2),
      });
      const msgs = await store.listMessages(conv.id);
      expect(msgs.map((m) => m.id)).toEqual(["m1", "m2"]);
      expect(msgs[1]!.content).toEqual([{ type: "text", text: "hello" }]);
    });

    it("starts and finishes a run with usage", async () => {
      const conv = await store.createConversation({});
      const run = await store.startRun({ conversationId: conv.id });
      expect(run.status).toBe("streaming");
      await store.finishRun(run.id, { status: "complete", promptTokens: 10, completionTokens: 20 });
    });

    it("lists conversations newest-first", async () => {
      const a = await store.createConversation({ title: "A" });
      await new Promise((r) => setTimeout(r, 5));
      const b = await store.createConversation({ title: "B" });
      const list = await store.listConversations({});
      expect(list.map((c) => c.id)).toEqual([b.id, a.id]);
    });
  });
}

// siteId partitioning, exercised against both store implementations.
for (const [name, factory] of cases) {
  describe(`${name} — siteId`, () => {
    let store: ConversationStore;
    beforeEach(() => {
      store = factory();
    });

    it("defaults siteId to null for single-tenant conversations", async () => {
      const conv = await store.createConversation({ title: "no site" });
      expect(conv.siteId).toBeNull();
      expect((await store.getConversation(conv.id))?.siteId).toBeNull();
    });

    it("round-trips siteId through create and get", async () => {
      const conv = await store.createConversation({ siteId: "site-a", title: "hi" });
      expect(conv.siteId).toBe("site-a");
      expect((await store.getConversation(conv.id))?.siteId).toBe("site-a");
    });

    it("lists only the requested site's conversations", async () => {
      await store.createConversation({ siteId: "site-a", title: "a1" });
      await store.createConversation({ siteId: "site-b", title: "b1" });
      await store.createConversation({ siteId: "site-a", title: "a2" });

      const a = await store.listConversations({ siteId: "site-a" });
      expect(a).toHaveLength(2);
      expect(a.every((c) => c.siteId === "site-a")).toBe(true);

      // No filter still returns everything, for single-tenant callers.
      expect(await store.listConversations({})).toHaveLength(3);
    });

    it("combines the siteId and userId filters", async () => {
      await store.createConversation({ siteId: "site-a", userId: "u1" });
      await store.createConversation({ siteId: "site-a", userId: "u2" });
      await store.createConversation({ siteId: "site-b", userId: "u1" });

      const rows = await store.listConversations({ siteId: "site-a", userId: "u1" });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.siteId).toBe("site-a");
      expect(rows[0]?.userId).toBe("u1");
    });
  });
}

// Token accounting, read back off the runs table.
for (const [name, factory] of cases) {
  describe(`${name} — sumTokenUsage`, () => {
    let store: ConversationStore;
    beforeEach(() => {
      store = factory();
    });

    async function recordRun(siteId: string | undefined, prompt: number, completion: number) {
      const conv = await store.createConversation({ siteId });
      const run = await store.startRun({ conversationId: conv.id });
      await store.finishRun(run.id, {
        status: "complete",
        promptTokens: prompt,
        completionTokens: completion,
      });
      return conv;
    }

    it("totals prompt and completion tokens across runs", async () => {
      await recordRun("site-a", 10, 5);
      await recordRun("site-a", 20, 7);

      const total = await store.sumTokenUsage!({ since: new Date(0) });
      expect(total.promptTokens).toBe(30);
      expect(total.completionTokens).toBe(12);
      expect(total.totalTokens).toBe(42);
    });

    it("attributes spend to the owning site", async () => {
      await recordRun("site-a", 10, 0);
      await recordRun("site-b", 99, 0);

      const a = await store.sumTokenUsage!({ siteId: "site-a", since: new Date(0) });
      expect(a.totalTokens).toBe(10);

      const b = await store.sumTokenUsage!({ siteId: "site-b", since: new Date(0) });
      expect(b.totalTokens).toBe(99);
    });

    it("ignores runs older than the window", async () => {
      await recordRun("site-a", 50, 0);

      const future = new Date(Date.now() + 60_000);
      expect((await store.sumTokenUsage!({ since: future })).totalTokens).toBe(0);
    });

    it("counts a run with no recorded usage as zero, not as missing", async () => {
      const conv = await store.createConversation({ siteId: "site-a" });
      await store.startRun({ conversationId: conv.id });

      expect((await store.sumTokenUsage!({ since: new Date(0) })).totalTokens).toBe(0);
    });
  });
}
