// Database wiring for the example app.
//
// - Production (e.g. Vercel + Neon): set DATABASE_URL to a Postgres connection
//   string and the app uses Postgres via postgres-js. Run the schema once with
//   `pnpm --filter @astonagent/db build && aston-db migrate --dialect pg --url "$DATABASE_URL"`.
// - Local dev: with no DATABASE_URL it falls back to a local SQLite file, which
//   self-initializes on first import (no migration step needed).

import { createRequire } from "node:module";
import type { ConversationStore } from "@astonagent/core";
import { drizzleStore, sqliteSchema, pgSchema } from "@astonagent/db";

// ESM-safe require so we can lazily load only the driver we need (the pg and
// sqlite drivers are mutually exclusive at runtime).
const require = createRequire(import.meta.url);

const DATABASE_URL = process.env.DATABASE_URL;

// Cache the connection across hot reloads (dev) and warm serverless invocations
// (prod) so we don't open a new pool/handle per request.
const globalForDb = globalThis as unknown as {
  __astonDb?: unknown;
  __astonStore?: ConversationStore;
};

function createPg() {
  // Lazily required so the better-sqlite3 path never loads the pg driver and
  // vice-versa. postgres-js + Neon's pooled endpoint: disable prepared
  // statements (PgBouncer transaction mode) and keep the pool small.
  const postgres = require("postgres") as typeof import("postgres");
  const { drizzle } = require("drizzle-orm/postgres-js") as typeof import("drizzle-orm/postgres-js");
  const client = postgres(DATABASE_URL!, { max: 1, idle_timeout: 20, prepare: false });
  const db = drizzle(client, { schema: pgSchema });
  return { db, store: drizzleStore(db, { schema: pgSchema }) };
}

function createSqlite() {
  const Database = require("better-sqlite3") as typeof import("better-sqlite3");
  const { drizzle } = require("drizzle-orm/better-sqlite3") as typeof import("drizzle-orm/better-sqlite3");

  const DB_PATH = process.env.ASTON_SQLITE_PATH ?? "./aston.sqlite";
  const INIT_SQL = `
CREATE TABLE IF NOT EXISTS aston_conversations (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT,
  user_id TEXT,
  system_prompt TEXT,
  metadata TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
CREATE TABLE IF NOT EXISTS aston_messages (
  id TEXT PRIMARY KEY NOT NULL,
  conversation_id TEXT NOT NULL REFERENCES aston_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  metadata TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
CREATE INDEX IF NOT EXISTS aston_messages_conv_idx ON aston_messages (conversation_id);
CREATE TABLE IF NOT EXISTS aston_runs (
  id TEXT PRIMARY KEY NOT NULL,
  conversation_id TEXT NOT NULL REFERENCES aston_conversations(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  cached_tokens INTEGER,
  error TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
CREATE INDEX IF NOT EXISTS aston_runs_conv_idx ON aston_runs (conversation_id);
`;

  const sqlite = new Database(DB_PATH);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(INIT_SQL);
  const db = drizzle(sqlite, { schema: sqliteSchema });
  return { db, store: drizzleStore(db, { schema: sqliteSchema }) };
}

const built =
  globalForDb.__astonStore && globalForDb.__astonDb
    ? { db: globalForDb.__astonDb, store: globalForDb.__astonStore }
    : DATABASE_URL
      ? createPg()
      : createSqlite();

globalForDb.__astonDb = built.db;
globalForDb.__astonStore = built.store;

export const db = built.db;
export const store = built.store;
