#!/usr/bin/env node
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_ROOT = join(__dirname, "..", "migrations");

function usage() {
  console.log(`aston-db — astonagent migration helper

Usage:
  aston-db migrate [--dialect sqlite|pg] [--url <connection-string>]

Examples:
  aston-db migrate --dialect sqlite --url ./aston.sqlite
  aston-db migrate --dialect pg --url postgres://...

Env fallbacks:
  ASTON_DB_DIALECT (sqlite | pg)
  DATABASE_URL
`);
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      args[a.slice(2)] = argv[i + 1];
      i++;
    } else {
      args._.push(a);
    }
  }
  return args;
}

function listMigrations(dialect) {
  const dir = join(MIGRATIONS_ROOT, dialect);
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => ({ name: f, sql: readFileSync(join(dir, f), "utf8") }));
}

// Applied migrations are recorded so each file runs exactly once. Not every
// statement can be written idempotently — SQLite has no
// "ALTER TABLE ... ADD COLUMN IF NOT EXISTS" — so re-running a migration is an
// error rather than a no-op.
const LEDGER = "aston_migrations";

async function migrateSqlite(url) {
  const { default: Database } = await import("better-sqlite3");
  const db = new Database(url);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(
    `CREATE TABLE IF NOT EXISTS \`${LEDGER}\` (
      \`name\` TEXT PRIMARY KEY NOT NULL,
      \`applied_at\` INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
    );`,
  );
  const applied = new Set(db.prepare(`SELECT name FROM \`${LEDGER}\``).all().map((r) => r.name));
  const record = db.prepare(`INSERT INTO \`${LEDGER}\` (\`name\`) VALUES (?)`);
  for (const m of listMigrations("sqlite")) {
    if (applied.has(m.name)) {
      console.log(`· ${m.name} (already applied)`);
      continue;
    }
    console.log(`→ ${m.name}`);
    db.transaction(() => {
      db.exec(m.sql);
      record.run(m.name);
    })();
  }
  db.close();
}

async function migratePg(url) {
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, { max: 1 });
  try {
    await sql.unsafe(
      `CREATE TABLE IF NOT EXISTS "${LEDGER}" (
        "name" TEXT PRIMARY KEY NOT NULL,
        "applied_at" TIMESTAMPTZ NOT NULL DEFAULT now()
      );`,
    );
    const rows = await sql.unsafe(`SELECT name FROM "${LEDGER}"`);
    const applied = new Set(rows.map((r) => r.name));
    for (const m of listMigrations("pg")) {
      if (applied.has(m.name)) {
        console.log(`· ${m.name} (already applied)`);
        continue;
      }
      console.log(`→ ${m.name}`);
      await sql.begin(async (tx) => {
        await tx.unsafe(m.sql);
        await tx.unsafe(`INSERT INTO "${LEDGER}" ("name") VALUES ($1)`, [m.name]);
      });
    }
  } finally {
    await sql.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  if (!cmd || cmd === "help" || args.help) {
    usage();
    return;
  }
  if (cmd !== "migrate") {
    console.error(`Unknown command: ${cmd}`);
    usage();
    process.exit(1);
  }
  const dialect = args.dialect || process.env.ASTON_DB_DIALECT || "sqlite";
  const url = args.url || process.env.DATABASE_URL || "./aston.sqlite";
  console.log(`Running ${dialect} migrations against ${url}`);
  if (dialect === "sqlite") await migrateSqlite(url);
  else if (dialect === "pg") await migratePg(url);
  else {
    console.error(`Unknown dialect: ${dialect}`);
    process.exit(1);
  }
  console.log("✓ Migrations complete");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
