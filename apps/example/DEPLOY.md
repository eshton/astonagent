# Deploying the example to Vercel + Neon

The example runs on SQLite locally (zero config) and on Postgres in production.
It switches automatically: if `DATABASE_URL` is set it uses Postgres
(`postgres-js`), otherwise it falls back to a local SQLite file. This guide
covers a Vercel deployment backed by [Neon](https://neon.tech) Postgres.

## 1. Create the Neon database

1. Create a project at https://neon.tech.
2. Copy the **pooled** connection string (the host contains `-pooler`). Pooling
   is required because Vercel runs many short-lived serverless instances. The
   app sets `prepare: false` for PgBouncer transaction-mode compatibility.
   It looks like:
   ```
   postgresql://user:password@ep-xxx-pooler.region.aws.neon.tech/dbname?sslmode=require
   ```

## 2. Create the schema (one time)

From the repo root, with `DATABASE_URL` pointing at the Neon database:

```bash
pnpm --filter @astonagent/db build      # builds the aston-db CLI + migrations
DATABASE_URL="postgresql://...-pooler.../dbname?sslmode=require" \
  pnpm --filter @astonagent/example db:migrate:pg
```

This applies `packages/db/migrations/pg/0000_init.sql` (idempotent — safe to
re-run). You can also point at Neon's **direct** (non-pooled) URL for migrations
if you prefer.

## 3. Configure the Vercel project

This is a pnpm + Turborepo monorepo, so the workspace packages must be built
before the Next.js app.

| Setting | Value |
| --- | --- |
| **Root Directory** | `apps/example` |
| **Framework Preset** | Next.js (auto-detected) |
| **Install Command** | `pnpm install` (run at the repo root automatically) |
| **Build Command** | `cd ../.. && pnpm turbo run build --filter=@astonagent/example...` |
| **Output Directory** | _(leave default — `.next`)_ |

The `--filter=@astonagent/example...` trailing `...` builds the example **and**
its workspace dependencies first (Turbo's `build` task has `dependsOn: ["^build"]`).

## 4. Environment variables (Vercel → Settings → Environment Variables)

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | ✅ | Neon pooled connection string from step 1. |
| `OLLAMA_API_KEY` | for Ollama Cloud + web search | Create at https://ollama.com/settings/keys. Omit if you rely on per-user BYOK via the Settings page. |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | optional | Only models whose key is present (server env or browser BYOK) are offered. |

## 5. Deploy & verify

1. Push the branch and import the repo in Vercel (or `vercel --prod`).
2. Open the deployment, pick **gpt-oss 120b (Ollama Cloud)**, toggle **Web
   Search**, and ask something current. You should see the `web_search` tool
   fire and a Sources list render.
3. Refresh — the conversation should persist (proves Neon is wired).

### Notes

- **Function duration:** the large Ollama Cloud models + a web-search tool loop
  can run for a while. If you hit a timeout, raise the function max duration in
  Vercel (Pro plans allow longer; the chat route already uses the Node runtime,
  not Edge).
- **Local dev** is unchanged: no `DATABASE_URL` → SQLite, `pnpm --filter
  @astonagent/example dev`.
