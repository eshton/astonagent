-- Multi-tenancy: which site a conversation belongs to.
-- Nullable, so existing single-tenant rows stay valid.
ALTER TABLE "aston_conversations" ADD COLUMN IF NOT EXISTS "site_id" TEXT;

CREATE INDEX IF NOT EXISTS "aston_conversations_site_idx" ON "aston_conversations" ("site_id");
