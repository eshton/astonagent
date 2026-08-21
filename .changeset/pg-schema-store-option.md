---
"@astonagent/db": patch
---

Fix `drizzleStore`'s `schema` option type so the exported `pgSchema` and `sqliteSchema` are assignable to it. The option was typed against the schema module namespace rather than the schema object, so passing the package's own `pgSchema` (required for Postgres) raised a type error.
